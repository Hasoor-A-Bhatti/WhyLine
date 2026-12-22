/// <reference path="./nodeBuiltins.d.ts" />
// ============================================================================
// WhyLine Server Route: Meeting Slides Step B Shorten Endpoint
// POST /api/whyline/slides/generate
//
// Runs ONE fast LLM call (18s timeout) strictly to shorten/polish pre-filtered
// buyer-safe fields to Spec 18 character limits and pick 1-3 highlight words.
//   - NEVER receives or modifies verbatim quotes or Section 5 excluded data
//   - STRICTLY forbids adding facts or mentioning seller product on slides 4-7
//   - Gracefully falls back to { mode: 'deterministic', shortened: draftFields }
//     whenever no LLM key is configured or on any timeout/error
// ============================================================================

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RouteContext, RouteResult } from './hubspot';

type LlmProvider = 'gemini' | 'anthropic' | 'openai';

const SHORTEN_TIMEOUT_MS = 14000;

const CHAR_LIMITS = {
  factTileNumber: 10,
  factTileLine: 50,
  statedPriority: 70,
  eventLine: 75,
  objectiveLine: 40,
  functionLine: 40,
  initiative: 40,
  question: 70,
} as const;

let cachedLocalEnv: Record<string, string> | null = null;
let localEnvLoadedAt = 0;

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

function parseDotEnvText(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIdx = cleaned.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = cleaned.slice(0, eqIdx).trim();
    let val = cleaned.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

function loadLocalEnvFallback(): Record<string, string> {
  const now = Date.now();
  if (cachedLocalEnv && now - localEnvLoadedAt < 15000) {
    return cachedLocalEnv;
  }
  const merged: Record<string, string> = {};
  try {
    const proc = (globalThis as { process?: { cwd?: () => string } }).process;
    const cwd = proc?.cwd?.() || '.';
    for (const filename of ['.env', '.env.local']) {
      const fullPath = resolve(cwd, filename);
      if (existsSync(fullPath)) {
        Object.assign(merged, parseDotEnvText(readFileSync(fullPath, 'utf8')));
      }
    }
  } catch {
    // No-op in serverless environments
  }
  cachedLocalEnv = merged;
  localEnvLoadedAt = now;
  return merged;
}

function getEnv(key: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const fromProcess = (env?.[key] || '').trim();
  if (fromProcess) return fromProcess;
  return (loadLocalEnvFallback()[key] || '').trim();
}

function resolveLlmCredentials(headers: Record<string, string | string[] | undefined>): {
  provider: LlmProvider;
  apiKey: string;
} | null {
  const rawProv = (
    getHeader(headers, 'x-llm-provider') ||
    getEnv('WHYLINE_LLM_PROVIDER') ||
    'gemini'
  ).toLowerCase();
  const preferred: LlmProvider =
    rawProv === 'anthropic' || rawProv === 'openai' ? rawProv : 'gemini';

  const headerKey = getHeader(headers, 'x-llm-key');
  if (headerKey) {
    return { provider: preferred, apiKey: headerKey };
  }

  const keyByProvider: Record<LlmProvider, string> = {
    gemini: getEnv('GEMINI_API_KEY'),
    anthropic: getEnv('ANTHROPIC_API_KEY'),
    openai: getEnv('OPENAI_API_KEY'),
  };

  if (keyByProvider[preferred]) {
    return { provider: preferred, apiKey: keyByProvider[preferred] };
  }

  // Fallback to any configured server LLM key
  for (const prov of ['gemini', 'anthropic', 'openai'] as LlmProvider[]) {
    if (keyByProvider[prov]) {
      return { provider: prov, apiKey: keyByProvider[prov] };
    }
  }
  return null;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch {
    // continue
  }
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch && fenceMatch[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      // continue
    }
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  }
  throw new Error('Shorten response was not valid JSON.');
}

async function callFastLlm(
  provider: LlmProvider,
  apiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  const deadlineAt = Date.now() + SHORTEN_TIMEOUT_MS;

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-3-5-haiku-latest',
        max_tokens: 1800,
        temperature: 0.15,
        system: systemPrompt,
        messages: [{ role: 'user', content: `${userPrompt}\n\nReturn ONLY raw valid JSON.` }],
      }),
      signal: AbortSignal.timeout(SHORTEN_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Anthropic (${res.status})`);
    const json = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
    const text = (json.content || [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text || '')
      .join('\n')
      .trim();
    if (!text) throw new Error('Anthropic returned empty content');
    return text;
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.15,
        max_tokens: 1800,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(SHORTEN_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`OpenAI (${res.status})`);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = (json.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('OpenAI returned empty content');
    return text;
  }

  // Gemini fast models (zero grounding, strict JSON)
  const geminiModels = ['gemini-3.1-flash-lite-preview', 'gemini-2.5-flash', 'gemini-2.0-flash'];
  for (const model of geminiModels) {
    const remaining = deadlineAt - Date.now();
    if (remaining < 3500) break;
    const isGemini3 = /gemini-3/i.test(model);
    const isGemini25 = /gemini-2\.5/i.test(model);
    const thinkingOverride = isGemini3
      ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } }
      : isGemini25
        ? { thinkingConfig: { thinkingBudget: 0 } }
        : {};

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const body = {
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.15,
        maxOutputTokens: 2048,
        responseMimeType: 'application/json',
        ...thinkingOverride,
      },
    };

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(remaining, 15000)),
      });
      if (res.status === 404 || res.status === 429 || res.status === 503) {
        continue;
      }
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();
      if (text) return text;
    } catch {
      continue;
    }
  }
  throw new Error('Gemini fast shorten exhausted');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripForbiddenKeysForPrompt(rawDraft: Record<string, unknown>): Record<string, unknown> {
  // Never pass quotes or Section 5 excluded keys to the LLM
  const safe: Record<string, unknown> = {};
  if (rawDraft.slide4 && typeof rawDraft.slide4 === 'object') {
    safe.slide4 = rawDraft.slide4;
  }
  if (rawDraft.slide5 && typeof rawDraft.slide5 === 'object') {
    const s5 = { ...(rawDraft.slide5 as Record<string, unknown>) };
    delete s5.quote;
    safe.slide5 = s5;
  }
  if (rawDraft.slide6 && typeof rawDraft.slide6 === 'object') {
    safe.slide6 = rawDraft.slide6;
  }
  if (rawDraft.slide7 && typeof rawDraft.slide7 === 'object') {
    safe.slide7 = rawDraft.slide7;
  }
  return safe;
}

function containsBlockedContent(
  text: string,
  sellerCompanyName: string,
  doNotRaiseTerms: string[],
  sellerProductTerms: string[] = []
): boolean {
  if (!text) return false;
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) return true;
  if (/\b(?:meddpicc|meddic|lusha|apollo\.io|zoominfo|seller\s+says|do\s+not\s+raise)\b/i.test(text)) {
    return true;
  }
  const seller = sellerCompanyName.trim();
  if (seller.length >= 2) {
    if (new RegExp(`\\b${escapeRegExp(seller)}\\b`, 'i').test(text)) return true;
    const firstWord = seller.split(/\s+/)[0];
    if (
      firstWord &&
      firstWord.length >= 4 &&
      !/^(?:the|group|global|enterprise|digital|cloud|data|tech)$/i.test(firstWord) &&
      new RegExp(`\\b${escapeRegExp(firstWord)}\\b`, 'i').test(text)
    ) {
      return true;
    }
  }
  for (const term of [...doNotRaiseTerms, ...sellerProductTerms]) {
    const t = term.trim();
    if (t.length >= 4 && new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(text)) {
      return true;
    }
  }
  return false;
}

function acceptShortenedString(
  candidate: unknown,
  fallback: unknown,
  maxLen: number,
  sellerCompanyName: string,
  doNotRaiseTerms: string[],
  ensureQuestion = false,
  sellerProductTerms: string[] = []
): string {
  const fb = typeof fallback === 'string' ? fallback.trim() : '';
  if (typeof candidate !== 'string') return fb;
  let val = candidate
    .replace(/^\s*(?:critical|high|medium|low|urgent|p[0-3])\s*:\s*/i, '')
    .replace(/^\s*(?:group\s+)?(?:ceo|cfo|cio|cto|ciso|coo|cdo|exco|board)(?:\s*[/&+]\s*(?:ceo|cfo|cio|cto|ciso|coo|cdo|exco|board))?\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!val) return fb;
  if (ensureQuestion && !val.endsWith('?')) {
    val = val.replace(/[.!;:]+$/, '').trim() + '?';
  }
  if (val.length > maxLen) return fb;
  if (containsBlockedContent(val, sellerCompanyName, doNotRaiseTerms, sellerProductTerms)) return fb;
  // Never allow LLM shortening to introduce or alter numbers not present in the original field
  const origNums = new Set((fb.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(/,/g, '')));
  const candNums = (val.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(/,/g, ''));
  if (!candNums.every((n) => origNums.has(n))) return fb;
  return val;
}

function acceptHighlight(candidate: unknown, containerText: string, fallback: unknown): string {
  const fb = typeof fallback === 'string' ? fallback.trim() : '';
  if (typeof candidate !== 'string') return fb;
  const val = candidate.replace(/\s+/g, ' ').trim();
  if (!val || val.split(/\s+/).length > 4) return fb;
  if (containerText.toLowerCase().includes(val.toLowerCase())) {
    const idx = containerText.toLowerCase().indexOf(val.toLowerCase());
    return containerText.slice(idx, idx + val.length);
  }
  return fb;
}

function sanitizeShortenedOutput(
  parsed: Record<string, unknown>,
  original: Record<string, unknown>,
  sellerCompanyName: string,
  doNotRaiseTerms: string[],
  sellerProductTerms: string[] = []
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  // Slide 4
  const orig4 = original.slide4 as Record<string, unknown> | undefined;
  const llm4 = (parsed.slide4 as Record<string, unknown> | undefined) || {};
  if (orig4) {
    const origTiles = Array.isArray(orig4.factTiles) ? orig4.factTiles : [];
    const llmTiles = Array.isArray(llm4.factTiles) ? llm4.factTiles : [];
    const factTiles = origTiles.map((ot, idx) => {
      const oObj = (ot || {}) as Record<string, unknown>;
      const lObj = (llmTiles[idx] || {}) as Record<string, unknown>;
      return {
        number: acceptShortenedString(
          lObj.number,
          oObj.number,
          CHAR_LIMITS.factTileNumber,
          sellerCompanyName,
          doNotRaiseTerms,
          false,
          sellerProductTerms
        ),
        line: acceptShortenedString(
          lObj.line,
          oObj.line,
          CHAR_LIMITS.factTileLine,
          sellerCompanyName,
          doNotRaiseTerms,
          false,
          sellerProductTerms
        ),
      };
    });
    const statedPriority = acceptShortenedString(
      llm4.statedPriority,
      orig4.statedPriority,
      CHAR_LIMITS.statedPriority,
      sellerCompanyName,
      doNotRaiseTerms,
      false,
      sellerProductTerms
    );
    out.slide4 = {
      factTiles,
      statedPriority,
      statedPriorityHighlight: acceptHighlight(
        llm4.statedPriorityHighlight,
        statedPriority,
        orig4.statedPriorityHighlight
      ),
      question: acceptShortenedString(
        llm4.question,
        orig4.question,
        CHAR_LIMITS.question,
        sellerCompanyName,
        doNotRaiseTerms,
        true,
        sellerProductTerms
      ),
    };
  }

  // Slide 5 (events & question only — NEVER quote)
  const orig5 = original.slide5 as Record<string, unknown> | undefined;
  const llm5 = (parsed.slide5 as Record<string, unknown> | undefined) || {};
  if (orig5) {
    const origEvents = Array.isArray(orig5.events) ? orig5.events : [];
    const llmEvents = Array.isArray(llm5.events) ? llm5.events : [];
    const events = origEvents.map((oe, idx) => {
      const oObj = (oe || {}) as Record<string, unknown>;
      const lObj = (llmEvents[idx] || {}) as Record<string, unknown>;
      const text = acceptShortenedString(
        lObj.text,
        oObj.text,
        CHAR_LIMITS.eventLine,
        sellerCompanyName,
        doNotRaiseTerms,
        false,
        sellerProductTerms
      );
      return {
        date: typeof oObj.date === 'string' ? oObj.date : '',
        text,
        highlight: acceptHighlight(lObj.highlight, text, oObj.highlight),
      };
    });
    out.slide5 = {
      events,
      question: acceptShortenedString(
        llm5.question,
        orig5.question,
        CHAR_LIMITS.question,
        sellerCompanyName,
        doNotRaiseTerms,
        true,
        sellerProductTerms
      ),
    };
  }

  // Slide 6 & Slide 7
  const processUnderstanding = (key: 'slide6' | 'slide7') => {
    const origU = original[key] as Record<string, unknown> | undefined;
    if (!origU) return;
    const llmU = (parsed[key] as Record<string, unknown> | undefined) || {};

    const origObj = Array.isArray(origU.objectiveLines) ? origU.objectiveLines : ['', ''];
    const llmObj = Array.isArray(llmU.objectiveLines) ? llmU.objectiveLines : [];
    const objectiveLines = [
      acceptShortenedString(llmObj[0], origObj[0], CHAR_LIMITS.objectiveLine, sellerCompanyName, doNotRaiseTerms, false, sellerProductTerms),
      acceptShortenedString(llmObj[1], origObj[1], CHAR_LIMITS.objectiveLine, sellerCompanyName, doNotRaiseTerms, false, sellerProductTerms),
    ];

    const origFn = Array.isArray(origU.functionLines) ? origU.functionLines : ['', ''];
    const llmFn = Array.isArray(llmU.functionLines) ? llmU.functionLines : [];
    const functionLines = [
      acceptShortenedString(llmFn[0], origFn[0], CHAR_LIMITS.functionLine, sellerCompanyName, doNotRaiseTerms, false, sellerProductTerms),
      acceptShortenedString(llmFn[1], origFn[1], CHAR_LIMITS.functionLine, sellerCompanyName, doNotRaiseTerms, false, sellerProductTerms),
    ];

    const origInits = Array.isArray(origU.initiatives) ? origU.initiatives : [];
    const llmInits = Array.isArray(llmU.initiatives) ? llmU.initiatives : [];
    const initiatives = origInits.map((oi, idx) =>
      acceptShortenedString(
        llmInits[idx],
        oi,
        CHAR_LIMITS.initiative,
        sellerCompanyName,
        doNotRaiseTerms,
        false,
        sellerProductTerms
      )
    );

    out[key] = {
      objectiveLines,
      functionLines,
      initiatives,
      question: acceptShortenedString(
        llmU.question,
        origU.question,
        CHAR_LIMITS.question,
        sellerCompanyName,
        doNotRaiseTerms,
        true,
        sellerProductTerms
      ),
    };
  };

  processUnderstanding('slide6');
  processUnderstanding('slide7');

  return out;
}

export async function handleGenerateMeetingSlides(ctx: RouteContext): Promise<RouteResult> {
  const body = ctx.body || {};
  const draftFields = body.draftFields as Record<string, unknown> | undefined;
  const accountName = String(body.accountName || '').trim();
  const sellerCompanyName = String(body.sellerCompanyName || '').trim();
  const doNotRaiseTerms = Array.isArray(body.doNotRaiseTerms)
    ? body.doNotRaiseTerms.map((t) => String(t || '').trim()).filter(Boolean)
    : [];
  const sellerProductTerms = Array.isArray(body.sellerProductTerms)
    ? body.sellerProductTerms.map((t) => String(t || '').trim()).filter(Boolean)
    : [];

  if (!draftFields || typeof draftFields !== 'object') {
    return {
      status: 400,
      data: { error: 'Missing required draftFields object.' },
    };
  }

  const safeDraft = stripForbiddenKeysForPrompt(draftFields);
  const creds = resolveLlmCredentials(ctx.headers);
  if (!creds) {
    return {
      status: 200,
      data: {
        mode: 'deterministic',
        shortened: safeDraft,
      },
    };
  }

  const systemPrompt = [
    'You are an executive slide copy editor preparing buyer-facing meeting slides.',
    'TASK: Shorten and polish ONLY the supplied JSON fields so every field is a complete, crisp executive phrase within its strict character limit, and choose 1 to 3 exact verbatim highlight words for slide4.statedPriorityHighlight and each slide5.events[].highlight.',
    'STRICT CHARACTER LIMITS (NEVER EXCEED):',
    `- slide4.factTiles[].number: <= ${CHAR_LIMITS.factTileNumber} chars`,
    `- slide4.factTiles[].line: <= ${CHAR_LIMITS.factTileLine} chars`,
    `- slide4.statedPriority: <= ${CHAR_LIMITS.statedPriority} chars`,
    `- slide4.question, slide5.question, slide6.question, slide7.question: <= ${CHAR_LIMITS.question} chars (must end with "?")`,
    `- slide5.events[].text: <= ${CHAR_LIMITS.eventLine} chars`,
    `- slide6/slide7 objectiveLines[0..1] and functionLines[0..1]: <= ${CHAR_LIMITS.objectiveLine} chars EACH — write two distinct, complete bullet phrases (never split one sentence mid-phrase across lines)`,
    `- slide6/slide7 initiatives[]: <= ${CHAR_LIMITS.initiative} chars EACH (preserve exact count and order; action-oriented executive phrasing, no mid-phrase cutoffs)`,
    'HARD RULES:',
    '1. NEVER add any new fact, metric, date, person name, or claim not present in the input, and NEVER round or alter exact figures (e.g. keep AED 71.1B as AED 71.1B, never round to AED 71B).',
    `2. NEVER mention the seller company ("${sellerCompanyName || 'seller'}") or any seller product on slides 4 to 7.`,
    '3. NEVER include MEDDPICC, sales qualification terms, pricing, emails, phone numbers, internal priority/role prefixes like "Critical:", "High:", "Medium:", "CIO:", or "CIO/ExCo:", or sensitive topics.',
    '4. Every phrase MUST be grammatically complete (no dangling adjectives/prepositions like "reducing manual" or "global efficiency and employee").',
    '5. Every question MUST be complete and directly anchored to what appears on that specific slide.',
    '6. Every highlight string MUST appear verbatim (exact substring) inside its corresponding text field.',
    '7. Return ONLY a valid JSON object with the exact same keys and array lengths as the input.',
  ].join('\n');

  const userPrompt = [
    `Buyer organisation: ${accountName || 'Buyer'}`,
    doNotRaiseTerms.length > 0
      ? `Topics strictly forbidden to mention: ${doNotRaiseTerms.slice(0, 15).join(', ')}`
      : '',
    sellerProductTerms.length > 0
      ? `Seller product terms strictly forbidden on slides 4-7: ${sellerProductTerms.slice(0, 15).join(', ')}`
      : '',
    'Input JSON to shorten:',
    JSON.stringify(safeDraft, null, 2),
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const raw = await callFastLlm(creds.provider, creds.apiKey, systemPrompt, userPrompt);
    const parsed = extractJsonObject(raw);
    const sanitized = sanitizeShortenedOutput(
      parsed,
      safeDraft,
      sellerCompanyName,
      doNotRaiseTerms,
      sellerProductTerms
    );
    return {
      status: 200,
      data: {
        mode: 'llm_shortened',
        shortened: sanitized,
      },
    };
  } catch {
    return {
      status: 200,
      data: {
        mode: 'deterministic',
        shortened: safeDraft,
      },
    };
  }
}
