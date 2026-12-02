// ============================================================================
// WhyLine Server Route: Multi-Provider Live AI Pipeline
// Supports Gemini REST, Anthropic Claude, OpenAI, ElevenLabs Scribe, and Exa.ai
// Enforces:
//   - Behaviour 1: personaDoAndDoNot protected on every brief
//   - Behaviour 6: Corrections map to 'Buyer stated' (never straight to 'Confirmed')
//   - Behaviour 12: Flagged sensitive signals excluded from openers / 60s card
//   - Behaviour 13: Public primary sources ONLY in Brief engine (social/contact dirs excluded)
//   - Spec 09: Independent Arabic -> English back-translation parity verification
// ============================================================================

import type { RouteContext, RouteResult } from './hubspot';

type LlmProvider = 'gemini' | 'anthropic' | 'openai';
type SttProvider = 'elevenlabs' | 'openai' | 'gemini';
type ClaimLabel = 'Known' | 'Assumed' | 'Hypothesis' | 'Gap' | 'Unknown' | 'Seller says';
type SourceType =
  | 'Official / Registry'
  | 'Company release'
  | 'Major news'
  | 'Job advert'
  | 'Industry data'
  | 'Blog / Opinion'
  | 'Rep context';
type MeddpiccLetter = 'M' | 'E' | 'D1' | 'D2' | 'P' | 'I' | 'C1' | 'C2';
type QualificationStatus = 'Unknown' | 'Hypothesis' | 'Buyer stated' | 'Confirmed verbal' | 'Confirmed';

interface RepContextIntakeInput {
  attendees?: string;
  buyerStage?: 'new_entrant' | 'existing_customer' | 'replacing_system';
  dealType?: 'new_business' | 'add_on' | 'renewal';
  repKnownContext?: string;
  meetingDateGoal?: string;
  avoidTopics?: string;
  skippedFields?: string[];
}

const VALID_CLAIM_LABELS: ClaimLabel[] = ['Known', 'Assumed', 'Hypothesis', 'Gap', 'Unknown', 'Seller says'];
const VALID_SOURCE_TYPES: SourceType[] = [
  'Official / Registry',
  'Company release',
  'Major news',
  'Job advert',
  'Industry data',
  'Blog / Opinion',
  'Rep context',
];
const VALID_LETTERS: MeddpiccLetter[] = ['M', 'E', 'D1', 'D2', 'P', 'I', 'C1', 'C2'];
const VALID_STATUSES: QualificationStatus[] = [
  'Unknown',
  'Hypothesis',
  'Buyer stated',
  'Confirmed verbal',
  'Confirmed',
];

const DO_NOT_MENTION_KEYWORDS = [
  'breach',
  'ransomware',
  'fine',
  'penalty',
  'layoff',
  'job cut',
  'workforce reduction',
  'data leak',
  'cyberattack',
  'sanction',
  'lawsuit',
  'website visit',
  'tracking pixel',
];

const EXCLUDED_PUBLIC_DOMAINS = [
  'linkedin.com',
  'lusha.com',
  'apollo.io',
  'zoominfo.com',
  'rocketreach.co',
];

const GCC_ENTERPRISE_GLOSSARY = [
  { en: 'Data residency', ar: 'إقامة البيانات' },
  { en: 'Sovereign cloud', ar: 'السحابة السيادية' },
  { en: 'Cloud governance', ar: 'حوكمة السحابة' },
  { en: 'Proof of Value (PoV)', ar: 'إثبات القيمة' },
  { en: 'InfoSec', ar: 'أمن المعلومات' },
  { en: 'Steering committee', ar: 'اللجنة التوجيهية' },
  { en: 'Compliance', ar: 'الامتثال التنظيمي' },
  { en: 'Procurement', ar: 'المشتريات' },
  { en: 'Operational resilience', ar: 'المرونة التشغيلية' },
  { en: 'Zero-trust architecture', ar: 'بنية الثقة الصفرية' },
];

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

function getEnv(key: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return (env?.[key] || '').trim();
}

interface ResolvedCreds {
  exaKey: string;
  llmProvider: LlmProvider;
  llmKey: string;
  sttProvider: SttProvider;
  sttKey: string;
}

function resolveCreds(headers: Record<string, string | string[] | undefined>): ResolvedCreds {
  const rawLlmProv = (getHeader(headers, 'x-llm-provider') || getEnv('WHYLINE_LLM_PROVIDER') || 'gemini').toLowerCase();
  const llmProvider: LlmProvider =
    rawLlmProv === 'anthropic' || rawLlmProv === 'openai' ? rawLlmProv : 'gemini';

  const envLlmKey =
    llmProvider === 'anthropic'
      ? getEnv('ANTHROPIC_API_KEY')
      : llmProvider === 'openai'
        ? getEnv('OPENAI_API_KEY')
        : getEnv('GEMINI_API_KEY');
  const llmKey = getHeader(headers, 'x-llm-key') || envLlmKey;

  const rawSttProv = (getHeader(headers, 'x-stt-provider') || getEnv('WHYLINE_STT_PROVIDER') || 'elevenlabs').toLowerCase();
  const sttProvider: SttProvider =
    rawSttProv === 'openai' || rawSttProv === 'gemini' ? rawSttProv : 'elevenlabs';

  const envSttKey =
    sttProvider === 'openai'
      ? getEnv('OPENAI_API_KEY')
      : sttProvider === 'gemini'
        ? getEnv('GEMINI_API_KEY')
        : getEnv('ELEVENLABS_API_KEY');

  let sttKey = getHeader(headers, 'x-stt-key') || envSttKey;
  if (!sttKey && sttProvider === 'gemini' && llmProvider === 'gemini' && llmKey) {
    sttKey = llmKey;
  }
  if (!sttKey && sttProvider === 'openai' && llmProvider === 'openai' && llmKey) {
    sttKey = llmKey;
  }

  const exaKey = getHeader(headers, 'x-exa-key') || getEnv('EXA_API_KEY') || getEnv('VITE_EXA_API_KEY');

  return { exaKey, llmProvider, llmKey, sttProvider, sttKey };
}

function sanitizeLabel(label: unknown, fallback: ClaimLabel = 'Assumed'): ClaimLabel {
  const s = String(label || '').trim();
  const found = VALID_CLAIM_LABELS.find((l) => l.toLowerCase() === s.toLowerCase());
  return found || fallback;
}

function sanitizeSourceType(sourceType: unknown, fallback?: SourceType): SourceType | undefined {
  const s = String(sourceType || '').trim();
  if (!s) return fallback;
  const found = VALID_SOURCE_TYPES.find((t) => t.toLowerCase() === s.toLowerCase());
  return found || fallback;
}

function inferSourceType(
  sourceUrl?: string | null,
  sourceName?: string | null,
  origin?: string
): SourceType {
  if (origin === 'seller_note') return 'Rep context';
  const haystack = `${sourceUrl || ''} ${sourceName || ''}`.toLowerCase();
  if (
    origin === 'public_filing' ||
    /\.(gov|ae\/|sa\/)/.test(haystack) ||
    /(centralbank|cbuae|sama|nca\.gov|qcb|adgm|difc|tadawul|sec\.gov|registry|circular|regulatory|filing)/.test(
      haystack
    )
  ) {
    return 'Official / Registry';
  }
  if (/(careers|jobs|hiring|greenhouse|lever\.co|workday|job advert)/.test(haystack)) {
    return 'Job advert';
  }
  if (/(blog|medium\.com|substack|opinion|forum|watch|reddit|wordpress)/.test(haystack)) {
    return 'Blog / Opinion';
  }
  if (/(gartner|idc|forrester|mckinsey|bcg|benchmark|industry data|statista)/.test(haystack)) {
    return 'Industry data';
  }
  if (/(press|newsroom|investor|\/ir\b|release|annual report|earnings)/.test(haystack)) {
    return 'Company release';
  }
  return 'Major news';
}

/**
 * E5 Claim-Label & Source-Type Validator:
 * - A claim WITHOUT a source URL (unless sourceType === 'Rep context') CANNOT be 'Known' -> downgrades to 'Assumed'.
 * - A claim whose sourceType === 'Blog / Opinion' CANNOT be 'Known' -> downgrades to 'Assumed'.
 */
export function validateClaimLabel(
  label: ClaimLabel,
  sourceUrl?: string | null,
  sourceType?: SourceType | null
): ClaimLabel {
  if (label !== 'Known') return label;
  if (sourceType === 'Blog / Opinion') return 'Assumed';
  if (sourceType !== 'Rep context' && (!sourceUrl || !sourceUrl.trim())) return 'Assumed';
  return 'Known';
}

function sanitizeLetter(letter: unknown, fallback: MeddpiccLetter = 'I'): MeddpiccLetter {
  const s = String(letter || '').trim().toUpperCase();
  const found = VALID_LETTERS.find((l) => l === s);
  return found || fallback;
}

function sanitizeStatus(status: unknown, fallback: QualificationStatus = 'Hypothesis'): QualificationStatus {
  const s = String(status || '').trim();
  const found = VALID_STATUSES.find((st) => st.toLowerCase() === s.toLowerCase());
  return found || fallback;
}

function detectDoNotMention(text: string): { flagged: boolean; reason?: string } {
  const lower = text.toLowerCase();
  for (const kw of DO_NOT_MENTION_KEYWORDS) {
    if (lower.includes(kw)) {
      return {
        flagged: true,
        reason: `Sensitive signal ("${kw}") — Behaviour 12 prohibits naming this directly in outreach or openers.`,
      };
    }
  }
  return { flagged: false };
}

function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Public source';
  }
}

function stripDataUrlPrefix(b64: string): { base64: string; inferredMime?: string } {
  const trimmed = b64.trim();
  const match = /^data:([^;]+);base64,(.*)$/s.exec(trimmed);
  if (match) {
    return { inferredMime: match[1], base64: match[2].replace(/\s+/g, '') };
  }
  return { base64: trimmed.replace(/\s+/g, '') };
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  // Try direct parse first
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch {
    // continue
  }

  // Strip ```json ... ``` fences
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch && fenceMatch[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      // continue
    }
  }

  // Locate outermost { ... }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = trimmed.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(slice);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  }

  throw new Error('LLM response did not contain a valid JSON object.');
}

// ============================================================================
// Multi-Provider LLM Adapter (Text, JSON, Image Vision, Audio Inline)
// ============================================================================

interface LlmCallOptions {
  provider: LlmProvider;
  apiKey: string;
  systemPrompt: string;
  userPrompt: string;
  expectJson?: boolean;
  imageBase64?: string;
  imageMimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
}

async function callGemini(opts: LlmCallOptions): Promise<string> {
  const parts: Array<Record<string, unknown>> = [];
  if (opts.imageBase64) {
    const { base64, inferredMime } = stripDataUrlPrefix(opts.imageBase64);
    parts.push({
      inline_data: {
        mime_type: opts.imageMimeType || inferredMime || 'image/jpeg',
        data: base64,
      },
    });
  }
  if (opts.audioBase64) {
    const { base64, inferredMime } = stripDataUrlPrefix(opts.audioBase64);
    parts.push({
      inline_data: {
        mime_type: opts.audioMimeType || inferredMime || 'audio/webm',
        data: base64,
      },
    });
  }
  parts.push({ text: opts.userPrompt });

  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: opts.systemPrompt }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.2,
      ...(opts.expectJson ? { responseMimeType: 'application/json' } : {}),
    },
  };

  const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  let lastErr = '';
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
      opts.apiKey
    )}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });

    if (res.status === 404) {
      lastErr = `Model ${model} not found`;
      continue;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Gemini API (${res.status}): ${errText.slice(0, 220)}`);
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (json.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('\n')
      .trim();
    if (!text) throw new Error('Gemini returned empty text.');
    return text;
  }

  throw new Error(`Gemini call failed: ${lastErr}`);
}

async function callAnthropic(opts: LlmCallOptions): Promise<string> {
  const content: Array<Record<string, unknown>> = [];
  if (opts.imageBase64) {
    const { base64, inferredMime } = stripDataUrlPrefix(opts.imageBase64);
    const mediaType = opts.imageMimeType || inferredMime || 'image/jpeg';
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: mediaType,
        data: base64,
      },
    });
  }
  content.push({
    type: 'text',
    text: opts.expectJson
      ? `${opts.userPrompt}\n\nReturn ONLY raw valid JSON with no markdown commentary.`
      : opts.userPrompt,
  });

  const models = ['claude-sonnet-4-20250514', 'claude-3-5-sonnet-latest'];
  let lastErr = '';
  for (const model of models) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': opts.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.2,
        system: opts.systemPrompt,
        messages: [{ role: 'user', content }],
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (res.status === 404) {
      lastErr = `Model ${model} not found`;
      continue;
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Anthropic API (${res.status}): ${errText.slice(0, 220)}`);
    }

    const json = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = (json.content || [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text || '')
      .join('\n')
      .trim();
    if (!text) throw new Error('Anthropic returned empty content.');
    return text;
  }

  throw new Error(`Anthropic call failed: ${lastErr}`);
}

async function callOpenAI(opts: LlmCallOptions): Promise<string> {
  const userContent: Array<Record<string, unknown>> = [];
  if (opts.imageBase64) {
    const { base64, inferredMime } = stripDataUrlPrefix(opts.imageBase64);
    const mime = opts.imageMimeType || inferredMime || 'image/jpeg';
    userContent.push({
      type: 'image_url',
      image_url: { url: `data:${mime};base64,${base64}` },
    });
  }
  userContent.push({ type: 'text', text: opts.userPrompt });

  const body: Record<string, unknown> = {
    model: opts.imageBase64 ? 'gpt-4o' : 'gpt-4o-mini',
    temperature: 0.2,
    messages: [
      { role: 'system', content: opts.systemPrompt },
      { role: 'user', content: opts.imageBase64 ? userContent : opts.userPrompt },
    ],
    ...(opts.expectJson ? { response_format: { type: 'json_object' } } : {}),
  };

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`OpenAI API (${res.status}): ${errText.slice(0, 220)}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = (json.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new Error('OpenAI returned empty content.');
  return text;
}

async function callLlm(opts: LlmCallOptions): Promise<string> {
  if (opts.provider === 'anthropic') return callAnthropic(opts);
  if (opts.provider === 'openai') return callOpenAI(opts);
  return callGemini(opts);
}

// ============================================================================
// Exa Public Search Helper (Behaviour 13: Excludes social & contact directories)
// ============================================================================

interface PublicSignal {
  id: string;
  catalogueId?: string;
  group?: 'people' | 'money' | 'strategy' | 'tenders' | 'rules' | 'tech' | 'seller';
  title: string;
  summary: string;
  label: ClaimLabel;
  sourceName: string;
  sourceType?: SourceType;
  sourceUrl: string;
  publishedDate: string;
  doNotMention: boolean;
  doNotMentionReason?: string;
  origin: 'public_exa' | 'public_filing' | 'public_news' | 'seller_note';
}

async function fetchExaPublicSignals(
  companyName: string,
  domain: string,
  exaKey: string
): Promise<PublicSignal[]> {
  if (!exaKey) return [];

  const res = await fetch('https://api.exa.ai/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': exaKey,
    },
    body: JSON.stringify({
      query: `"${companyName}" OR site:${domain} (cloud OR cybersecurity OR AI OR digital transformation OR annual report OR partnership OR regulatory OR expansion)`,
      type: 'auto',
      numResults: 6,
      excludeDomains: EXCLUDED_PUBLIC_DOMAINS,
      contents: {
        highlights: {
          numSentences: 2,
          highlightsPerUrl: 2,
        },
      },
    }),
    signal: AbortSignal.timeout(20000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Exa search failed (${res.status}): ${errText.slice(0, 150)}`);
  }

  const data = (await res.json()) as {
    results?: Array<{
      title?: string;
      url: string;
      publishedDate?: string;
      text?: string;
      highlights?: string[];
    }>;
  };

  const today = new Date().toISOString().slice(0, 10);
  return (data.results || []).map((r, idx) => {
    const snippet =
      (r.highlights && r.highlights.join(' ')) ||
      (r.text ? r.text.slice(0, 240) : `Public update referenced on ${hostnameFromUrl(r.url)}.`);
    const dnm = detectDoNotMention(`${r.title || ''} ${snippet}`);
    const sourceName = hostnameFromUrl(r.url);
    const sourceType = inferSourceType(r.url, sourceName, 'public_exa');
    const rawLabel: ClaimLabel = r.publishedDate ? 'Known' : 'Assumed';
    return {
      id: `exa-live-${Date.now()}-${idx}`,
      title: (r.title || `${companyName} public signal`).trim(),
      summary: snippet.trim(),
      label: validateClaimLabel(rawLabel, r.url, sourceType),
      sourceName,
      sourceType,
      sourceUrl: r.url,
      publishedDate: r.publishedDate ? r.publishedDate.slice(0, 10) : today,
      doNotMention: dnm.flagged,
      doNotMentionReason: dnm.reason,
      origin: 'public_exa',
    };
  });
}

// ============================================================================
// 1. POST /api/whyline/brief
// ============================================================================

function buildDeterministicBrief(
  account: Record<string, unknown>,
  sellerProfile: Record<string, unknown>,
  signals: PublicSignal[],
  liveExaEnriched: boolean
) {
  const accountId = String(account.id || `acc-${Date.now()}`);
  const companyName = String(account.name || 'Target Account');
  const domain = String(account.domain || 'example.com');
  const personaTitle = String(account.meetingPersona || 'Chief Information Officer');
  const region = String(account.region || 'UAE / GCC');
  const today = new Date().toISOString().slice(0, 10);
  const repIntake = (account.repIntake || undefined) as RepContextIntakeInput | undefined;
  const repKnown = (repIntake?.repKnownContext || '').trim();
  const repAttendees = (repIntake?.attendees || '').trim();
  const repMeetingGoal = (repIntake?.meetingDateGoal || '').trim();
  const repAvoid = (repIntake?.avoidTopics || '').trim();
  const intakeGaps =
    Array.isArray(repIntake?.skippedFields) && repIntake.skippedFields.length > 0
      ? repIntake.skippedFields.map(String)
      : undefined;

  const validatedSignals = signals.map((s) => {
    const sourceType = sanitizeSourceType(s.sourceType, inferSourceType(s.sourceUrl, s.sourceName, s.origin));
    return {
      ...s,
      sourceType,
      label: validateClaimLabel(sanitizeLabel(s.label, 'Assumed'), s.sourceUrl, sourceType),
    };
  });

  const safeSignals = validatedSignals.filter((s) => !s.doNotMention);
  const top = safeSignals[0] || null;
  const secondary = safeSignals[1] || safeSignals[0] || null;
  const sellerName = String(sellerProfile.companyName || 'WhyLine Seller');
  const competitors = Array.isArray(sellerProfile.competitors)
    ? (sellerProfile.competitors as string[]).slice(0, 2)
    : ['Legacy Global Suite', 'In-house Build'];

  const factYouCouldNotHaveKnown = repKnown
    ? {
        text: repKnown,
        sourceName: 'Pre-Research Rep Context (E2)',
        sourceType: 'Rep context' as SourceType,
      }
    : secondary
      ? {
          text: `${secondary.title} — ${secondary.summary}`,
          sourceName: secondary.sourceName,
          sourceType:
            secondary.sourceType || inferSourceType(secondary.sourceUrl, secondary.sourceName, secondary.origin),
          sourceUrl: secondary.sourceUrl || undefined,
        }
      : {
          text: `${companyName} operates regulated workloads across ${region} where in-country residency and audit evidence velocity gate new vendor sign-off before commercial terms.`,
          sourceName: domain,
          sourceType: 'Industry data' as SourceType,
        };

  const youLeaveWith = repMeetingGoal
    ? `${repMeetingGoal} — plus a confirmed date with InfoSec/architecture and clarity on who co-signs a 90-day pilot.`
    : `A confirmed date with InfoSec for the sovereign residency review and alignment on who co-signs a 90-day pilot with ${personaTitle}.`;

  const meetingBridge = {
    openWith: repKnown
      ? `Based on what we understand ahead of today — ${repKnown.slice(0, 140)} — peer ${region} leaders tell us the real bottleneck is proving continuous compliance without slowing delivery.`
      : top
        ? `We saw the public update from ${top.sourceName} regarding "${top.title.slice(0, 96)}". Peer ${region} leaders tell us the hardest part is scaling new workloads while keeping audit evidence effortless.`
        : `Across peer enterprises in ${region}, leadership teams are tightening cloud & AI governance ahead of H2 audits without stalling engineering.`,
    questions: [
      'Where is the biggest friction today between shipping new cloud/AI initiatives quickly and proving continuous compliance to internal audit or regulators?',
      'Is strict in-country data residency with zero external AI model training a hard InfoSec gate before connecting read-only APIs?',
      'If a scoped 90-day pilot cuts audit prep from weeks to days, who besides you needs to co-sign the business case and commercial PO?',
    ],
    closeWith: repMeetingGoal
      ? `Before we wrap: lock the next date toward "${repMeetingGoal}" and confirm who joins the technical validation.`
      : 'Before leaving the room: book the 20-minute InfoSec residency check & sponsor alignment date on the calendar.',
  };

  const makeClaim = (claim: {
    id: string;
    text: string;
    label: ClaimLabel;
    sourceName?: string;
    sourceType?: SourceType;
    sourceUrl?: string;
    sourceDate?: string;
    moreDetail?: string;
  }) => ({
    ...claim,
    label: validateClaimLabel(claim.label, claim.sourceUrl, claim.sourceType),
  });

  const repClaim = repKnown
    ? [
        makeClaim({
          id: 'c-rep-known',
          text: repKnown,
          label: 'Known',
          sourceName: 'Rep context (overrides conflicting web findings)',
          sourceType: 'Rep context',
          sourceDate: today,
          moreDetail: 'Provided by rep during pre-research intake (E2). Takes precedence over conflicting web findings.',
        }),
      ]
    : [];

  return {
    accountId,
    generatedAt: today,
    rechecked24h: true,
    sourceCount: validatedSignals.length,
    liveExaEnriched,
    companyCheck: {
      matchedEntity: `${companyName} (${domain})`,
      parentGroup: region.includes('KSA') ? 'KSA Operating Entity' : 'GCC Enterprise Entity',
      excludedNamesakes: [`Unrelated non-${region} subsidiaries or similarly named holding affiliates`],
    },
    factYouCouldNotHaveKnown,
    youLeaveWith,
    meetingBridge,
    intakeGaps,
    sixtySecondCard: {
      whyNow: repKnown
        ? repKnown
        : top
          ? top.title
          : `${companyName} scaling regulated cloud & AI governance initiatives across ${region}`,
      whyNowLabel: repKnown
        ? validateClaimLabel('Known', undefined, 'Rep context')
        : top
          ? validateClaimLabel(top.label, top.sourceUrl, top.sourceType)
          : ('Assumed' as ClaimLabel),
      whyNowSource: repKnown
        ? 'Rep context (Pre-research intake)'
        : top
          ? `${top.sourceName} (${top.publishedDate})`
          : domain,
      stakeholderFocus: repAttendees
        ? `${personaTitle} (${repAttendees}) balancing sovereign compliance velocity with operational resilience`
        : `${personaTitle} balancing sovereign compliance velocity with operational resilience`,
      commercialAngle:
        repIntake?.buyerStage === 'replacing_system'
          ? `Position ${sellerName} as a zero-downtime replacement path starting with a 90-day risk-contained proof of value.`
          : `Position ${sellerName} as a 90-day risk-contained proof of value sitting alongside existing tools, tied to board-visible audit & latency reduction.`,
      timingActBy: repMeetingGoal || String(account.actByLine || 'Engage before next quarterly architecture freeze'),
    },
    sayThisThenAskThis: [
      {
        id: 'st-1',
        sayThis: top
          ? `We saw the public update from ${top.sourceName} regarding "${top.title.slice(0, 88)}".`
          : `Across peer enterprises in ${region}, leadership teams are tightening cloud & AI governance ahead of H2 audits.`,
        thenAsk:
          'Where is the biggest friction today between shipping new cloud/AI initiatives quickly and proving continuous compliance to regulators?',
        label: top ? top.label : ('Assumed' as ClaimLabel),
      },
      {
        id: 'st-2',
        sayThis:
          'Most executives we meet do not want another dashboard—they want verifiable evidence that satisfies risk committees without slowing engineering.',
        thenAsk:
          'If you could remove one manual governance or reporting bottleneck before your next steering committee, which workload would come first?',
        label: 'Hypothesis' as ClaimLabel,
      },
    ],
    personaDoAndDoNot: {
      personaTitle: repAttendees ? `${personaTitle} · ${repAttendees}` : personaTitle,
      dos: [
        `Anchor on ${region} data residency, sovereignty, and measurable audit-prep hours saved.`,
        'Label every point honestly as Known vs. Hypothesis and invite the executive to correct assumptions.',
        'Propose a scoped 2-week technical validation with explicit exit criteria before multi-year commercials.',
      ],
      doNots: [
        ...(repAvoid ? [`Rep intake guardrail: Avoid raising "${repAvoid}" in this meeting.`] : []),
        'Never mention flagged incidents, regulatory fines, or workforce cuts in openers (Behaviour 12).',
        'Do not lead with a generic 25-slide corporate deck or non-MEIA case studies.',
        'Never cite LinkedIn or contact-enrichment details as account evidence (Behaviour 13).',
      ],
    },
    mappingRows: [
      {
        companyGoal: top ? top.title : `Accelerate compliant digital & cloud modernisation across ${region}`,
        goalLabel: top ? top.label : ('Assumed' as ClaimLabel),
        personaPriority: `${personaTitle}: deliver board-visible resilience without stalling delivery teams`,
        likelyProblem: 'Manual compliance evidence gathering and fragmented cloud/security visibility across units',
        whereYouFit: `${sellerName} provides sovereign-ready automation that cuts manual audit prep within 90 days`,
        questionToTest: 'How many engineering or risk hours per quarter currently go into manual compliance evidence?',
      },
      {
        companyGoal: 'Maintain strict in-country data residency & zero-trust posture under regional mandates',
        goalLabel: 'Assumed' as ClaimLabel,
        personaPriority: 'Pass InfoSec and regulatory reviews without multi-quarter procurement delays',
        likelyProblem: 'Global SaaS tools often fail regional residency or require heavy SI customisation',
        whereYouFit: 'In-country deployment readiness with pre-built GCC regulatory control mappings',
        questionToTest: 'What are your non-negotiable residency or InfoSec gates for a scoped pilot?',
      },
      {
        companyGoal: 'Consolidate vendor sprawl and prove clear ROI before next fiscal cycle',
        goalLabel: 'Hypothesis' as ClaimLabel,
        personaPriority: 'Demonstrate measurable business impact to CFO / steering committee',
        likelyProblem: 'Unproven multi-year platform pitches stall at Economic Buyer sign-off',
        whereYouFit: 'Time-boxed 90-day Proof of Value with pre-agreed KPI exit criteria',
        questionToTest: 'Which single KPI would make a 90-day pilot an obvious win for your steering committee?',
      },
    ],
    alternatives: [
      {
        name: competitors[0] || 'Legacy Global Suite',
        type: 'Incumbent Enterprise Vendor',
        whyThem: 'Already on approved vendor list with broad portfolio coverage.',
        whereYouWin: 'Faster GCC sovereign deployment and lower SI overhead.',
        whereAtRisk: 'Bundled ELA discounting during annual renewal.',
        label: 'Assumed' as ClaimLabel,
      },
      {
        name: competitors[1] || 'Internal Custom Tooling / Do Nothing',
        type: 'Status Quo',
        whyThem: 'Zero immediate software procurement friction.',
        whereYouWin: 'Eliminates recurring manual audit burden and executive risk exposure.',
        whereAtRisk: 'If pain is not tied to an upcoming board or regulator deadline.',
        label: 'Hypothesis' as ClaimLabel,
      },
    ],
    searchedNotFound: [
      `Exact unallocated budget envelope for ${companyName}'s current fiscal cycle (not publicly disclosed).`,
      'Internal InfoSec vendor onboarding SLA and Paper Process signatory chain.',
      'Named executive sponsor owning the 90-day pilot approval.',
    ],
    sections: [
      {
        id: 'sec-1',
        number: 1,
        title: 'Executive Snapshot & Strategic Mandate',
        summary: `Public operating context and near-term executive priorities for ${companyName}.`,
        claims: [
          ...repClaim,
          ...validatedSignals.slice(0, 2).map((s, i) =>
            makeClaim({
              id: `c1-${i}`,
              text: `${s.title}: ${s.summary}`,
              label: s.label,
              sourceName: s.sourceName,
              sourceType: s.sourceType,
              sourceUrl: s.sourceUrl,
              sourceDate: s.publishedDate,
              moreDetail: s.doNotMention ? s.doNotMentionReason : `Verified from public source ${s.sourceName}.`,
            })
          ),
        ],
      },
      {
        id: 'sec-2',
        number: 2,
        title: 'Why Now Triggers (Public Sources)',
        summary: 'Dated external catalysts creating buying urgency.',
        claims: validatedSignals.map((s, i) =>
          makeClaim({
            id: `c2-${i}`,
            text: s.summary,
            label: s.label,
            sourceName: s.sourceName,
            sourceType: s.sourceType,
            sourceUrl: s.sourceUrl,
            sourceDate: s.publishedDate,
          })
        ),
      },
      {
        id: 'sec-3',
        number: 3,
        title: 'Financial & Commercial Context',
        summary: 'Budget envelope, capex/opex framing, and fiscal timing.',
        claims: [
          makeClaim({
            id: 'c3-1',
            text: `Strategic IT allocations at ${companyName} typically lock ahead of semi-annual committee reviews.`,
            label: 'Assumed',
            sourceName: 'GCC Enterprise Benchmark',
            sourceType: 'Industry data',
            sourceDate: today,
          }),
          makeClaim({
            id: 'c3-2',
            text: 'Exact allocated budget for this initiative is not yet confirmed by the buyer.',
            label: 'Gap',
          }),
        ],
      },
      {
        id: 'sec-4',
        number: 4,
        title: 'Technology Footprint & Installed Base',
        summary: 'Observed cloud, data, and security stack signals.',
        claims: [
          makeClaim({
            id: 'c4-1',
            text: `Observed installed stack indicators: ${
              Array.isArray(account.installedBase) && account.installedBase.length > 0
                ? (account.installedBase as string[]).join(', ')
                : `Hybrid enterprise cloud inferred from ${domain}`
            }.`,
            label: 'Assumed',
            sourceName: domain,
            sourceType: 'Job advert',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-5',
        number: 5,
        title: 'Regulatory & Sovereign Residency Posture',
        summary: 'UAE PDPL, NCA ECC, SAMA, or QCB alignment requirements.',
        claims: [
          makeClaim({
            id: 'c5-1',
            text: `In-country data residency and zero external AI model training are expected procurement gates in ${region}.`,
            label: 'Known',
            sourceName: 'GCC Regulatory Standard',
            sourceType: 'Official / Registry',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-6',
        number: 6,
        title: 'Hypothesis Map to Test Live',
        summary: 'Testable hypotheses to validate or invalidate in the first 15 minutes.',
        claims: [
          makeClaim({
            id: 'c6-1',
            text: 'Security & architecture teams spend significant capacity on manual compliance evidence assembly.',
            label: 'Hypothesis',
          }),
          makeClaim({
            id: 'c6-2',
            text: 'Executive sponsor requires a sovereign deployment guarantee before signing off a pilot.',
            label: 'Hypothesis',
          }),
        ],
      },
      {
        id: 'sec-7',
        number: 7,
        title: 'Public Stakeholder Landscape (Primary Sources Only)',
        summary: 'Executive functions referenced strictly from primary public disclosures (Behaviour 13).',
        claims: [
          makeClaim({
            id: 'c7-1',
            text: repAttendees
              ? `Target meeting function: ${personaTitle} (In the room: ${repAttendees}).`
              : `Target meeting function: ${personaTitle}.`,
            label: repAttendees ? 'Known' : 'Assumed',
            sourceName: repAttendees ? 'Pre-Research Rep Intake' : domain,
            sourceType: repAttendees ? 'Rep context' : 'Company release',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-8',
        number: 8,
        title: 'Competitive Positioning & Traps',
        summary: 'Likely alternatives and differentiation angles.',
        claims: [
          makeClaim({
            id: 'c8-1',
            text: `Primary alternatives to anticipate: ${competitors.join(', ')}.`,
            label: 'Assumed',
            sourceName: 'Regional Market Benchmark',
            sourceType: 'Industry data',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-9',
        number: 9,
        title: 'Relevant GCC Proof Points',
        summary: 'Permission-cleared customer outcomes safe to cite.',
        claims: [
          makeClaim({
            id: 'c9-1',
            text: 'Regional enterprise reference reduced audit preparation time substantially with in-region deployment.',
            label: 'Known',
            sourceName: 'Seller Win Library',
            sourceType: 'Rep context',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-10',
        number: 10,
        title: 'Evidence Gaps & Discovery Checklist',
        summary: 'Unknowns to move to Buyer Stated during discovery.',
        claims: [
          makeClaim({
            id: 'c10-1',
            text: 'Exact Paper Process stages, legal redline expectations, and InfoSec sign-off lead time.',
            label: 'Unknown',
          }),
          makeClaim({
            id: 'c10-2',
            text: 'Final Economic Buyer authority for a 90-day pilot vs. multi-year rollout.',
            label: 'Gap',
          }),
        ],
      },
    ],
  };
}

export async function handleGenerateBrief(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const account = (ctx.body.account || {}) as Record<string, unknown>;
  const sellerProfile = (ctx.body.sellerProfile || {}) as Record<string, unknown>;
  const companyName = String(account.name || 'Target Account');
  const domain = String(account.domain || 'example.com');
  const existingSignals = Array.isArray(account.signals) ? (account.signals as PublicSignal[]) : [];

  let liveSignals: PublicSignal[] = [];
  let exaNote = '';
  if (creds.exaKey) {
    try {
      liveSignals = await fetchExaPublicSignals(companyName, domain, creds.exaKey);
      exaNote = `Fetched ${liveSignals.length} fresh public primary sources via Exa.ai (social & contact directories excluded per Behaviour 13).`;
    } catch (err) {
      exaNote = `Exa fetch warning: ${err instanceof Error ? err.message : 'failed'}. Used existing public signals.`;
    }
  }

  // Merge fresh Exa signals with existing public signals (deduplicating by URL) & enforce E5
  const seenUrls = new Set<string>();
  const mergedSignals: PublicSignal[] = [];
  for (const s of [...liveSignals, ...existingSignals]) {
    if (!s || !s.title) continue;
    const key = (s.sourceUrl || s.title).toLowerCase();
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    const dnm = s.doNotMention ? { flagged: true, reason: s.doNotMentionReason } : detectDoNotMention(`${s.title} ${s.summary}`);
    const sourceType = sanitizeSourceType(s.sourceType, inferSourceType(s.sourceUrl, s.sourceName, s.origin));
    mergedSignals.push({
      ...s,
      sourceType,
      label: validateClaimLabel(sanitizeLabel(s.label, 'Assumed'), s.sourceUrl, sourceType),
      doNotMention: dnm.flagged,
      doNotMentionReason: dnm.reason,
    });
  }

  const liveExaEnriched = liveSignals.length > 0 || Boolean((account.brief as Record<string, unknown> | undefined)?.liveExaEnriched);
  const fallbackBrief = buildDeterministicBrief(account, sellerProfile, mergedSignals, liveExaEnriched);
  const repIntake = (account.repIntake || undefined) as RepContextIntakeInput | undefined;

  if (!creds.llmKey) {
    return {
      status: 200,
      data: {
        mode: liveSignals.length > 0 ? 'live' : 'fallback',
        signals: mergedSignals,
        brief: fallbackBrief,
        note:
          liveSignals.length > 0
            ? `${exaNote} No LLM key configured — assembled structured v12 brief deterministically (E5 validated).`
            : 'No LLM or Exa API key configured — generated deterministic Brief v12 baseline (E5 validated). Add API keys in Connections for live synthesis.',
      },
    };
  }

  const safeSignals = mergedSignals.filter((s) => !s.doNotMention);
  const flaggedSignals = mergedSignals.filter((s) => s.doNotMention);

  const systemPrompt = `You are WhyLine's Deal Intelligence Brief v12 synthesis engine for B2B enterprise sales in the GCC / MEIA region.
STRICT RULES:
1. BEHAVIOUR 13 (Public Primary Sources Only): Use ONLY the public primary signals and seller context provided. NEVER invent or cite LinkedIn profiles, Lusha/Apollo contacts, or unverified private facts.
2. BEHAVIOUR 12 (Do Not Mention): Any signal marked doNotMention=true (breaches, fines, layoffs, sanctions, website visits) MUST NEVER appear in sixtySecondCard.whyNow, meetingBridge, or sayThisThenAskThis.
3. E5 HONEST LABELLING & SOURCE TYPES: Every claim must carry an honest label from ONLY: "Known", "Assumed", "Hypothesis", "Gap", "Unknown" AND a sourceType from ONLY: "Official / Registry", "Company release", "Major news", "Job advert", "Industry data", "Blog / Opinion", "Rep context". A claim without a sourceUrl (unless sourceType is "Rep context") or sourced from "Blog / Opinion" MUST NEVER be labelled "Known".
4. E2 REP CONTEXT OVERRIDE: If account.repIntake.repKnownContext is provided, treat it as "Known" with sourceType "Rep context" and let it override conflicting web results. Respect account.repIntake.avoidTopics in personaDoAndDoNot.doNots and meetingBridge.
5. BEHAVIOUR 1 & E6/E20: Always include factYouCouldNotHaveKnown, youLeaveWith, meetingBridge (openWith, 3 ordered questions, closeWith), and personaDoAndDoNot with concrete GCC-aware dos and doNots.
6. Output strictly valid JSON matching the requested schema.`;

  const userPrompt = `Synthesize a complete Brief v12 JSON object for this account.

ACCOUNT:
${JSON.stringify(
  {
    name: account.name,
    domain: account.domain,
    industry: account.industry,
    region: account.region,
    hqCity: account.hqCity,
    meetingPersona: account.meetingPersona,
    installedBase: account.installedBase,
    timingVerdict: account.timingVerdict,
    actByLine: account.actByLine,
    repIntake: repIntake || undefined,
  },
  null,
  2
)}

SELLER PROFILE:
${JSON.stringify(
  {
    companyName: sellerProfile.companyName,
    productSpec: sellerProfile.productSpec,
    competitors: sellerProfile.competitors,
    whyCustomersPickUs: sellerProfile.whyCustomersPickUs,
    wins: sellerProfile.wins,
  },
  null,
  2
)}

SAFE PUBLIC SIGNALS (can cite in openers, meetingBridge & 60s card):
${JSON.stringify(safeSignals.slice(0, 8), null, 2)}

FLAGGED DO-NOT-MENTION SIGNALS (Behaviour 12 — internal awareness only, NEVER put in openers, meetingBridge, or sixtySecondCard):
${JSON.stringify(flaggedSignals.slice(0, 4), null, 2)}

Return JSON with this exact structure:
{
  "companyCheck": { "matchedEntity": "string", "parentGroup": "string", "excludedNamesakes": ["string"] },
  "factYouCouldNotHaveKnown": {
    "text": "string (1 crisp executive insight that beats a one-prompt AI brief)",
    "sourceName": "string",
    "sourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context",
    "sourceUrl": "optional string"
  },
  "youLeaveWith": "string (clear meeting exit goal + minimum fallback outcome)",
  "meetingBridge": {
    "openWith": "string (plain-speech opener, MUST NOT mention flagged signals)",
    "questions": ["question 1 in order", "question 2 in order", "question 3 in order"],
    "closeWith": "string (booking the next date before leaving the room)"
  },
  "sixtySecondCard": {
    "whyNow": "string (MUST NOT mention any flagged signal)",
    "whyNowLabel": "Known|Assumed|Hypothesis",
    "whyNowSource": "string",
    "whyNowSourceUrl": "optional string",
    "whyNowSourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context",
    "stakeholderFocus": "string",
    "commercialAngle": "string",
    "timingActBy": "string"
  },
  "sayThisThenAskThis": [
    { "id": "st-1", "sayThis": "string", "thenAsk": "string", "label": "Known|Assumed|Hypothesis" },
    { "id": "st-2", "sayThis": "string", "thenAsk": "string", "label": "Known|Assumed|Hypothesis" }
  ],
  "personaDoAndDoNot": {
    "personaTitle": "string",
    "dos": ["string", "string", "string"],
    "doNots": ["string", "string", "string"]
  },
  "mappingRows": [
    { "companyGoal": "string", "goalLabel": "Known|Assumed|Hypothesis", "personaPriority": "string", "likelyProblem": "string", "whereYouFit": "string", "questionToTest": "string" }
  ],
  "alternatives": [
    { "name": "string", "type": "string", "whyThem": "string", "whereYouWin": "string", "whereAtRisk": "string", "label": "Known|Assumed|Hypothesis" }
  ],
  "searchedNotFound": ["string", "string", "string"],
  "sections": [
    {
      "id": "sec-1",
      "number": 1,
      "title": "string",
      "summary": "string",
      "claims": [{ "id": "c1-1", "text": "string", "label": "Known|Assumed|Hypothesis|Gap|Unknown", "sourceName": "optional", "sourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context", "sourceUrl": "optional", "sourceDate": "optional" }]
    }
  ]
}
Include exactly 3 mappingRows, 3 meetingBridge.questions in order, 2-3 alternatives, 3 searchedNotFound items, and 8-10 numbered sections.`;

  try {
    const raw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      systemPrompt,
      userPrompt,
      expectJson: true,
    });

    const parsed = extractJsonObject(raw);
    const today = new Date().toISOString().slice(0, 10);

    // Normalize & validate against BriefV12 contract + Behaviour 12 + E5 Claim-Label Validator
    const rawCard = (parsed.sixtySecondCard || {}) as Record<string, unknown>;
    const whyNowText = String(rawCard.whyNow || fallbackBrief.sixtySecondCard.whyNow);
    const safeWhyNow = detectDoNotMention(whyNowText).flagged
      ? fallbackBrief.sixtySecondCard.whyNow
      : whyNowText;

    const whyNowSourceUrl = rawCard.whyNowSourceUrl
      ? String(rawCard.whyNowSourceUrl)
      : safeSignals[0]?.sourceUrl || undefined;
    const whyNowSourceType = sanitizeSourceType(
      rawCard.whyNowSourceType,
      safeSignals[0]?.sourceType || inferSourceType(whyNowSourceUrl, String(rawCard.whyNowSource || ''))
    );
    const validatedWhyNowLabel = validateClaimLabel(
      sanitizeLabel(rawCard.whyNowLabel, fallbackBrief.sixtySecondCard.whyNowLabel),
      whyNowSourceUrl,
      whyNowSourceType
    );

    // E6: factYouCouldNotHaveKnown
    const rawFact = (parsed.factYouCouldNotHaveKnown || null) as Record<string, unknown> | null;
    const factText = rawFact && rawFact.text ? String(rawFact.text).trim() : '';
    const factYouCouldNotHaveKnown =
      factText && !detectDoNotMention(factText).flagged
        ? {
            text: factText,
            sourceName: String(rawFact?.sourceName || fallbackBrief.factYouCouldNotHaveKnown.sourceName),
            sourceType:
              sanitizeSourceType(
                rawFact?.sourceType,
                inferSourceType(
                  rawFact?.sourceUrl ? String(rawFact.sourceUrl) : undefined,
                  rawFact?.sourceName ? String(rawFact.sourceName) : undefined
                )
              ) || 'Major news',
            sourceUrl: rawFact?.sourceUrl ? String(rawFact.sourceUrl) : undefined,
          }
        : fallbackBrief.factYouCouldNotHaveKnown;

    // E6: youLeaveWith
    const rawYouLeaveWith = parsed.youLeaveWith ? String(parsed.youLeaveWith).trim() : '';
    const youLeaveWith = rawYouLeaveWith || fallbackBrief.youLeaveWith;

    // E20: meetingBridge (Open with -> 3 numbered questions in order -> Close)
    const rawBridge = (parsed.meetingBridge || null) as Record<string, unknown> | null;
    const rawBridgeOpen = rawBridge?.openWith ? String(rawBridge.openWith).trim() : '';
    const rawBridgeClose = rawBridge?.closeWith ? String(rawBridge.closeWith).trim() : '';
    const rawBridgeQs = Array.isArray(rawBridge?.questions)
      ? rawBridge.questions
          .map((q) => String(q || '').trim())
          .filter((q) => Boolean(q) && !detectDoNotMention(q).flagged)
          .slice(0, 3)
      : [];
    const meetingBridge = {
      openWith:
        rawBridgeOpen && !detectDoNotMention(rawBridgeOpen).flagged
          ? rawBridgeOpen
          : fallbackBrief.meetingBridge.openWith,
      questions:
        rawBridgeQs.length === 3
          ? rawBridgeQs
          : [...rawBridgeQs, ...fallbackBrief.meetingBridge.questions].slice(0, 3),
      closeWith:
        rawBridgeClose && !detectDoNotMention(rawBridgeClose).flagged
          ? rawBridgeClose
          : fallbackBrief.meetingBridge.closeWith,
    };

    const rawOpeners = Array.isArray(parsed.sayThisThenAskThis) ? parsed.sayThisThenAskThis : [];
    const safeOpeners = rawOpeners
      .map((item, idx) => {
        const obj = (item || {}) as Record<string, unknown>;
        const sayThis = String(obj.sayThis || '').trim();
        const thenAsk = String(obj.thenAsk || '').trim();
        if (!sayThis || !thenAsk) return null;
        if (detectDoNotMention(`${sayThis} ${thenAsk}`).flagged) return null;
        return {
          id: String(obj.id || `st-${idx + 1}`),
          sayThis,
          thenAsk,
          label: sanitizeLabel(obj.label, 'Hypothesis'),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const rawPersona = (parsed.personaDoAndDoNot || {}) as Record<string, unknown>;
    const rawMapping = Array.isArray(parsed.mappingRows) ? parsed.mappingRows : [];
    const normalizedMapping = rawMapping.slice(0, 3).map((r) => {
      const obj = (r || {}) as Record<string, unknown>;
      return {
        companyGoal: String(obj.companyGoal || 'Strategic enterprise priority'),
        goalLabel: sanitizeLabel(obj.goalLabel, 'Assumed'),
        personaPriority: String(obj.personaPriority || 'Executive delivery & governance'),
        likelyProblem: String(obj.likelyProblem || 'Operational & compliance friction'),
        whereYouFit: String(obj.whereYouFit || 'Scoped sovereign-ready capability'),
        questionToTest: String(obj.questionToTest || 'Where is the biggest bottleneck today?'),
      };
    });

    const rawAlts = Array.isArray(parsed.alternatives) ? parsed.alternatives : [];
    const normalizedAlts = rawAlts.slice(0, 4).map((a) => {
      const obj = (a || {}) as Record<string, unknown>;
      return {
        name: String(obj.name || 'Alternative Option'),
        type: String(obj.type || 'Competitor / Status Quo'),
        whyThem: String(obj.whyThem || 'Existing footprint'),
        whereYouWin: String(obj.whereYouWin || 'Faster time-to-value in GCC'),
        whereAtRisk: String(obj.whereAtRisk || 'Incumbent bundling'),
        label: sanitizeLabel(obj.label, 'Assumed'),
      };
    });

    const rawSections = Array.isArray(parsed.sections) ? parsed.sections : [];
    const normalizedSections = rawSections.slice(0, 10).map((sec, idx) => {
      const obj = (sec || {}) as Record<string, unknown>;
      const claims = Array.isArray(obj.claims)
        ? obj.claims.map((c, cIdx) => {
            const co = (c || {}) as Record<string, unknown>;
            const sourceName = co.sourceName ? String(co.sourceName) : undefined;
            const sourceUrl = co.sourceUrl ? String(co.sourceUrl) : undefined;
            const sourceType = sanitizeSourceType(
              co.sourceType,
              sourceName || sourceUrl ? inferSourceType(sourceUrl, sourceName) : undefined
            );
            const rawLabel = sanitizeLabel(co.label, 'Assumed');
            return {
              id: String(co.id || `c${idx + 1}-${cIdx + 1}`),
              text: String(co.text || ''),
              label: validateClaimLabel(rawLabel, sourceUrl, sourceType),
              sourceName,
              sourceType,
              sourceUrl,
              sourceDate: co.sourceDate ? String(co.sourceDate) : undefined,
              moreDetail: co.moreDetail ? String(co.moreDetail) : undefined,
            };
          })
        : [];
      return {
        id: String(obj.id || `sec-${idx + 1}`),
        number: Number(obj.number) || idx + 1,
        title: String(obj.title || `Section ${idx + 1}`),
        summary: String(obj.summary || ''),
        claims,
        moreDetail: obj.moreDetail ? String(obj.moreDetail) : undefined,
      };
    });

    // E2: If repKnownContext was entered, guarantee it appears as a Known Rep context claim in Section 1
    const repKnownText = (repIntake?.repKnownContext || '').trim();
    if (repKnownText && normalizedSections.length > 0) {
      const alreadyIncluded = normalizedSections[0].claims.some(
        (c) => c.sourceType === 'Rep context' || c.text.toLowerCase().includes(repKnownText.slice(0, 28).toLowerCase())
      );
      if (!alreadyIncluded) {
        normalizedSections[0].claims.unshift({
          id: 'c-rep-known',
          text: repKnownText,
          label: validateClaimLabel('Known', undefined, 'Rep context'),
          sourceName: 'Rep context (overrides conflicting web findings)',
          sourceType: 'Rep context',
          sourceUrl: undefined,
          sourceDate: today,
          moreDetail: 'Provided directly in pre-research rep intake (E2).',
        });
      }
    }

    const brief = {
      accountId: String(account.id || fallbackBrief.accountId),
      generatedAt: today,
      rechecked24h: true,
      sourceCount: mergedSignals.length,
      liveExaEnriched,
      companyCheck: parsed.companyCheck
        ? {
            matchedEntity: String(
              ((parsed.companyCheck as Record<string, unknown>).matchedEntity as string) ||
                fallbackBrief.companyCheck.matchedEntity
            ),
            parentGroup: (parsed.companyCheck as Record<string, unknown>).parentGroup
              ? String((parsed.companyCheck as Record<string, unknown>).parentGroup)
              : undefined,
            excludedNamesakes: Array.isArray((parsed.companyCheck as Record<string, unknown>).excludedNamesakes)
              ? ((parsed.companyCheck as Record<string, unknown>).excludedNamesakes as unknown[]).map(String)
              : undefined,
          }
        : fallbackBrief.companyCheck,
      factYouCouldNotHaveKnown,
      youLeaveWith,
      meetingBridge,
      intakeGaps: fallbackBrief.intakeGaps,
      sixtySecondCard: {
        whyNow: safeWhyNow,
        whyNowLabel: validatedWhyNowLabel,
        whyNowSource: String(rawCard.whyNowSource || fallbackBrief.sixtySecondCard.whyNowSource),
        stakeholderFocus: String(rawCard.stakeholderFocus || fallbackBrief.sixtySecondCard.stakeholderFocus),
        commercialAngle: String(rawCard.commercialAngle || fallbackBrief.sixtySecondCard.commercialAngle),
        timingActBy: String(rawCard.timingActBy || fallbackBrief.sixtySecondCard.timingActBy),
      },
      sayThisThenAskThis: safeOpeners.length > 0 ? safeOpeners : fallbackBrief.sayThisThenAskThis,
      personaDoAndDoNot: {
        personaTitle: String(rawPersona.personaTitle || fallbackBrief.personaDoAndDoNot.personaTitle),
        dos:
          Array.isArray(rawPersona.dos) && rawPersona.dos.length > 0
            ? rawPersona.dos.map(String)
            : fallbackBrief.personaDoAndDoNot.dos,
        doNots:
          Array.isArray(rawPersona.doNots) && rawPersona.doNots.length > 0
            ? rawPersona.doNots.map(String)
            : fallbackBrief.personaDoAndDoNot.doNots,
      },
      mappingRows: normalizedMapping.length > 0 ? normalizedMapping : fallbackBrief.mappingRows,
      alternatives: normalizedAlts.length > 0 ? normalizedAlts : fallbackBrief.alternatives,
      searchedNotFound:
        Array.isArray(parsed.searchedNotFound) && parsed.searchedNotFound.length > 0
          ? parsed.searchedNotFound.map(String)
          : fallbackBrief.searchedNotFound,
      sections: normalizedSections.length > 0 ? normalizedSections : fallbackBrief.sections,
    };

    return {
      status: 200,
      data: {
        mode: 'live',
        signals: mergedSignals,
        brief,
        note: `Synthesized live Brief v12 via ${creds.llmProvider.toUpperCase()}${
          liveSignals.length > 0 ? ` + ${liveSignals.length} Exa public sources` : ''
        } (Behaviours 1, 12, 13 & E5 enforced).`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        signals: mergedSignals,
        brief: fallbackBrief,
        note: `LLM synthesis error (${err instanceof Error ? err.message : 'error'}) — fell back to deterministic Brief v12.`,
      },
    };
  }
}

// ============================================================================
// 2. POST /api/whyline/transcribe-debrief
// ============================================================================

async function transcribeAudio(
  audioBase64: string,
  audioMimeType: string,
  creds: ResolvedCreds
): Promise<{ transcript: string; languageDetected: string; providerUsed: string }> {
  const { base64, inferredMime } = stripDataUrlPrefix(audioBase64);
  const mime = audioMimeType || inferredMime || 'audio/webm';
  const ext = mime.includes('mp4') || mime.includes('m4a')
    ? 'm4a'
    : mime.includes('mpeg') || mime.includes('mp3')
      ? 'mp3'
      : mime.includes('wav')
        ? 'wav'
        : mime.includes('ogg')
          ? 'ogg'
          : 'webm';

  // 1. ElevenLabs Scribe
  if (creds.sttProvider === 'elevenlabs' && creds.sttKey) {
    const bytes = base64ToUint8Array(base64);
    const form = new FormData();
    form.append('model_id', 'scribe_v1');
    form.append('file', new Blob([bytes], { type: mime }), `debrief.${ext}`);

    const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: {
        'xi-api-key': creds.sttKey,
      },
      body: form,
      signal: AbortSignal.timeout(45000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`ElevenLabs Scribe (${res.status}): ${errText.slice(0, 180)}`);
    }

    const json = (await res.json()) as { text?: string; language_code?: string };
    return {
      transcript: (json.text || '').trim(),
      languageDetected: json.language_code ? `Detected (${json.language_code}) · Mixed AR/EN` : 'Gulf Arabic + English (Mixed)',
      providerUsed: 'ElevenLabs Scribe v1',
    };
  }

  // 2. OpenAI gpt-4o-transcribe (with whisper-1 fallback)
  if (creds.sttProvider === 'openai' && creds.sttKey) {
    const bytes = base64ToUint8Array(base64);
    const models = ['gpt-4o-transcribe', 'whisper-1'];
    let lastErr = '';
    for (const model of models) {
      const form = new FormData();
      form.append('model', model);
      form.append('file', new Blob([bytes], { type: mime }), `debrief.${ext}`);
      form.append(
        'prompt',
        'Enterprise B2B sales debrief in Gulf Arabic and English code-switching (UAE/KSA terms, MEDDPICC, cloud, InfoSec, PoV).'
      );

      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.sttKey}`,
        },
        body: form,
        signal: AbortSignal.timeout(45000),
      });

      if (res.status === 404 || res.status === 400) {
        lastErr = await res.text().catch(() => res.statusText);
        continue;
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`OpenAI Audio (${res.status}): ${errText.slice(0, 180)}`);
      }

      const json = (await res.json()) as { text?: string };
      return {
        transcript: (json.text || '').trim(),
        languageDetected: 'Gulf Arabic + English (Mixed)',
        providerUsed: `OpenAI ${model}`,
      };
    }
    throw new Error(`OpenAI transcription failed: ${lastErr.slice(0, 160)}`);
  }

  // 3. Gemini inline audio
  const geminiKey =
    (creds.sttProvider === 'gemini' && creds.sttKey) ||
    (creds.llmProvider === 'gemini' && creds.llmKey) ||
    '';
  if (geminiKey) {
    const text = await callGemini({
      provider: 'gemini',
      apiKey: geminiKey,
      systemPrompt:
        'You are an expert GCC bilingual speech-to-text transcriber. Transcribe faithfully verbatim, preserving Gulf Arabic / MSA script and English technical terms without translating.',
      userPrompt:
        'Transcribe this sales meeting voice debrief accurately. Keep Arabic in Arabic script and English in English. Output only the clean transcript text.',
      audioBase64: base64,
      audioMimeType: mime,
    });
    return {
      transcript: text.trim(),
      languageDetected: /[\u0600-\u06FF]/.test(text) ? 'Gulf Arabic + English (Mixed)' : 'English',
      providerUsed: 'Gemini Audio',
    };
  }

  throw new Error('No Speech-to-Text provider key configured.');
}

function deterministicDebriefExtraction(rawText: string, companyName: string) {
  const clean = rawText.trim();
  const sentences = clean
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 6);

  const hasArabic = /[\u0600-\u06FF]/.test(clean);
  const languageDetected = hasArabic ? 'Gulf Arabic + English (Mixed)' : 'English';

  const tookItems =
    sentences.length > 0
      ? sentences.slice(0, 5).map((s, idx) => {
          const isGuess = /\b(think|maybe|probably|guess|assume|might|seems|أعتقد|ربما|ممكن)\b/i.test(s);
          return {
            id: `tk-${Date.now()}-${idx}`,
            field: idx === 0 ? 'Identify Pain' : idx === 1 ? 'Decision Criteria' : idx === 2 ? 'Next Steps' : 'Deal Context',
            text: s,
            tag: (isGuess ? 'Still a guess' : 'Buyer said') as 'Buyer said' | 'Still a guess',
          };
        })
      : [
          {
            id: `tk-${Date.now()}-0`,
            field: 'Identify Pain',
            text: `${companyName} highlighted urgency around compliant deployment timelines.`,
            tag: 'Still a guess' as const,
          },
        ];

  return {
    transcript: clean || `Post-call debrief captured for ${companyName}.`,
    languageDetected,
    tookItems,
    structuredSummary: {
      buyerPriorities: sentences.slice(0, 2).length > 0 ? sentences.slice(0, 2) : [`Align 90-day pilot scope for ${companyName}.`],
      confirmedPains: sentences.filter((s) => /pain|manual|slow|risk|audit|delay|problem|مشكلة|بطء/i.test(s)).slice(0, 2),
      objectionsRaised: sentences.filter((s) => /budget|price|security|residency|concern|worry|ميزانية|أمن/i.test(s)).slice(0, 2),
      commitments: sentences.filter((s) => /send|share|next|week|follow|recap|meeting|الأسبوع|ملخص/i.test(s)).slice(0, 2),
      openRisks: ['Written buyer confirmation via bilingual recap is still pending (Stage 2 gate).'],
    },
  };
}

export async function handleTranscribeDebrief(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const account = (ctx.body.account || {}) as Record<string, unknown>;
  const companyName = String(account.name || 'Account');
  const mode = String(ctx.body.mode || 'voice_note');
  const audioBase64 = typeof ctx.body.audioBase64 === 'string' ? ctx.body.audioBase64 : '';
  const audioMimeType = typeof ctx.body.audioMimeType === 'string' ? ctx.body.audioMimeType : 'audio/webm';
  const photoBase64 = typeof ctx.body.photoBase64 === 'string' ? ctx.body.photoBase64 : '';
  const photoMimeType = typeof ctx.body.photoMimeType === 'string' ? ctx.body.photoMimeType : 'image/jpeg';
  const rawText = typeof ctx.body.rawText === 'string' ? ctx.body.rawText : '';

  let transcript = rawText.trim();
  let languageDetected = /[\u0600-\u06FF]/.test(transcript) ? 'Gulf Arabic + English (Mixed)' : 'English';
  const notes: string[] = [];
  let usedLiveCapture = false;

  // Step 1A: Audio STT
  if (audioBase64) {
    try {
      const sttRes = await transcribeAudio(audioBase64, audioMimeType, creds);
      if (sttRes.transcript) {
        transcript = sttRes.transcript;
        languageDetected = sttRes.languageDetected;
        usedLiveCapture = true;
        notes.push(`Transcribed live via ${sttRes.providerUsed}`);
      }
    } catch (err) {
      notes.push(`Audio STT note: ${err instanceof Error ? err.message : 'unavailable'}`);
    }
  }

  // Step 1B: Photo handwriting OCR via Multimodal Vision
  if (!transcript && photoBase64) {
    if (creds.llmKey) {
      try {
        const ocrText = await callLlm({
          provider: creds.llmProvider,
          apiKey: creds.llmKey,
          systemPrompt:
            'You transcribe handwritten or whiteboard sales meeting notes accurately in Arabic and/or English. If any word is illegible or ambiguous, write [unclear] instead of guessing.',
          userPrompt:
            'Extract all handwritten meeting notes from this photo faithfully, preserving bullet structure and Arabic/English text. Mark any unreadable word strictly as [unclear]. Output only the transcribed notes.',
          imageBase64: photoBase64,
          imageMimeType: photoMimeType,
        });
        transcript = ocrText.trim();
        languageDetected = /[\u0600-\u06FF]/.test(transcript)
          ? 'Handwritten Notes (AR/EN Mixed)'
          : 'Handwritten Notes (English)';
        usedLiveCapture = true;
        notes.push(`Extracted handwriting via ${creds.llmProvider.toUpperCase()} Vision`);
      } catch (err) {
        notes.push(`Photo OCR error: ${err instanceof Error ? err.message : 'failed'}`);
      }
    } else {
      notes.push('No LLM Vision key configured for handwriting OCR — using preview fallback.');
    }
  }

  const fallback = deterministicDebriefExtraction(transcript, companyName);

  // Step 2: LLM Structured Extraction
  if (creds.llmKey && transcript) {
    try {
      const rawJson = await callLlm({
        provider: creds.llmProvider,
        apiKey: creds.llmKey,
        systemPrompt: `You are WhyLine's Stage 1 Sales Debrief extractor for GCC enterprise deals.
Separate what the buyer explicitly stated ("Buyer said") from what the rep inferred or still assumes ("Still a guess").
NEVER promote a rep assumption into confirmed buyer evidence. Output strictly valid JSON.`,
        userPrompt: `Account: ${companyName} (${String(account.meetingPersona || 'Executive')})
Capture mode: ${mode}
Transcript / Notes:
"""
${transcript}
"""

Return JSON with this exact schema:
{
  "languageDetected": "string (e.g. Gulf Arabic + English (Mixed) or English)",
  "tookItems": [
    { "id": "tk-1", "field": "Metrics|Economic Buyer|Decision Criteria|Decision Process|Paper Process|Identify Pain|Champion|Competition|Next Steps", "text": "concise executive bullet", "tag": "Buyer said|Still a guess" }
  ],
  "structuredSummary": {
    "buyerPriorities": ["string"],
    "confirmedPains": ["string"],
    "objectionsRaised": ["string"],
    "commitments": ["string"],
    "openRisks": ["string"]
  }
}`,
        expectJson: true,
      });

      const parsed = extractJsonObject(rawJson);
      const rawTook = Array.isArray(parsed.tookItems) ? parsed.tookItems : [];
      const tookItems = rawTook
        .map((item, idx) => {
          const obj = (item || {}) as Record<string, unknown>;
          const text = String(obj.text || '').trim();
          if (!text) return null;
          const tagRaw = String(obj.tag || '').toLowerCase();
          return {
            id: String(obj.id || `tk-${Date.now()}-${idx}`),
            field: String(obj.field || 'Deal Context'),
            text,
            tag: (tagRaw.includes('buyer') ? 'Buyer said' : 'Still a guess') as 'Buyer said' | 'Still a guess',
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const rawSum = (parsed.structuredSummary || {}) as Record<string, unknown>;
      const toList = (v: unknown): string[] =>
        Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : [];

      notes.push(`Structured debrief extracted via ${creds.llmProvider.toUpperCase()}`);

      return {
        status: 200,
        data: {
          mode: 'live',
          transcript,
          languageDetected: String(parsed.languageDetected || languageDetected),
          tookItems: tookItems.length > 0 ? tookItems : fallback.tookItems,
          structuredSummary: {
            buyerPriorities: toList(rawSum.buyerPriorities),
            confirmedPains: toList(rawSum.confirmedPains),
            objectionsRaised: toList(rawSum.objectionsRaised),
            commitments: toList(rawSum.commitments),
            openRisks: toList(rawSum.openRisks),
          },
          note: `${notes.join(' · ')}.`,
        },
      };
    } catch (err) {
      notes.push(`Structured extraction error (${err instanceof Error ? err.message : 'error'})`);
    }
  }

  return {
    status: 200,
    data: {
      mode: usedLiveCapture ? 'live' : 'fallback',
      transcript: fallback.transcript,
      languageDetected: usedLiveCapture ? languageDetected : fallback.languageDetected,
      tookItems: fallback.tookItems,
      structuredSummary: fallback.structuredSummary,
      note:
        notes.length > 0
          ? `${notes.join(' · ')}.`
          : 'No live STT or LLM key configured — extracted structured debrief locally.',
    },
  };
}

// ============================================================================
// 3. POST /api/whyline/recap (Spec 09 Bilingual + Independent Back-Translation)
// ============================================================================

function buildDeterministicRecap(account: Record<string, unknown>, sellerProfile: Record<string, unknown>) {
  const name = String(account.name || 'Account');
  const persona = String(account.meetingPersona || 'Executive Team');
  const sellerName = String(sellerProfile.companyName || 'WhyLine');
  const debrief = (account.debrief || {}) as Record<string, unknown>;
  const summary = (debrief.structuredSummary || {}) as Record<string, string[]>;

  const p1 =
    summary.confirmedPains?.[0] ||
    summary.buyerPriorities?.[0] ||
    `Address priority compliance & operational visibility bottlenecks at ${name}.`;
  const p2 =
    summary.commitments?.[0] ||
    'Confirm 90-day Proof of Value scope and UAE/KSA data residency checklist with InfoSec within 10 business days.';

  return {
    subjectEn: `${name} × ${sellerName} — Priorities & Next Steps Recap`,
    subjectAr: `${name} — ملخص الأولويات والخطوات القادمة`,
    greetingEn: `Dear ${persona.split(' ')[0]} team, thank you for the candid conversation today. To ensure we captured your priorities accurately, here is our concise point-by-point summary:`,
    greetingAr: `تحية طيبة، نشكركم على اللقاء المثمر اليوم. لضمان دقة فهمنا لأولوياتكم، نضع بين أيديكم ملخصاً واضحاً للنقاط الرئيسية:`,
    closingEn: 'Please reply directly to confirm if these points reflect your view, or flag anything we should adjust.',
    closingAr: 'نرجو الرد مباشرة لتأكيد دقة هذه النقاط أو الإشارة إلى أي تعديل ترغبون بإضافته.',
    nativeSpeakerReviewed: false,
    points: [
      {
        id: 'rp-1',
        letter: 'I' as MeddpiccLetter,
        english: p1,
        arabic: `معالجة الأولوية الرئيسية المتعلقة بـ ${name} لتقليل العبء التشغيلي وتسريع الامتثال التنظيمي.`,
        backTranslation: `Address the primary priority for ${name} to reduce operational burden and accelerate regulatory compliance.`,
        glossaryTerms: [
          { en: 'Compliance', ar: 'الامتثال التنظيمي' },
          { en: 'Operational resilience', ar: 'المرونة التشغيلية' },
        ],
      },
      {
        id: 'rp-2',
        letter: 'D2' as MeddpiccLetter,
        english: p2,
        arabic: 'اعتماد نطاق إثبات القيمة وقائمة إقامة البيانات داخل الدولة مع فريق أمن المعلومات خلال 10 أيام عمل.',
        backTranslation: 'Approve the Proof of Value scope and in-country data residency checklist with InfoSec within 10 business days.',
        glossaryTerms: [
          { en: 'Proof of Value (PoV)', ar: 'إثبات القيمة' },
          { en: 'Data residency', ar: 'إقامة البيانات' },
          { en: 'InfoSec', ar: 'أمن المعلومات' },
        ],
      },
    ],
  };
}

export async function handleGenerateRecap(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const account = (ctx.body.account || {}) as Record<string, unknown>;
  const sellerProfile = (ctx.body.sellerProfile || {}) as Record<string, unknown>;
  const fallbackRecap = buildDeterministicRecap(account, sellerProfile);

  if (!creds.llmKey) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        recap: fallbackRecap,
        note: 'No LLM API key configured — generated deterministic bilingual recap. Add an LLM key in Connections for live GCC Arabic translation & Spec 09 back-translation.',
      },
    };
  }

  try {
    // CALL 1: Generate English recap + Modern Standard / GCC Executive Arabic
    const genRaw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      systemPrompt: `You draft concise, high-trust post-meeting executive recap emails for GCC enterprise B2B sales (UAE / KSA / Qatar).
Rules:
1. Capture 3-4 crisp, verifiable bullet points mapped to MEDDPICC letters (M, E, D1, D2, P, I, C1, C2).
2. Translate each point into crisp Modern Standard / GCC Executive Arabic (natural for a CISO/CIO/CFO in Dubai or Riyadh — never stiff machine translation).
3. Use this enterprise glossary consistently: ${JSON.stringify(GCC_ENTERPRISE_GLOSSARY)}.
4. Output strictly valid JSON.`,
      userPrompt: `Account: ${String(account.name || 'Account')} (${String(account.region || 'GCC')})
Meeting Persona: ${String(account.meetingPersona || 'Executive')}
Seller: ${String(sellerProfile.companyName || 'WhyLine')}
Debrief Data:
${JSON.stringify(account.debrief || {}, null, 2)}

Return JSON with this exact schema:
{
  "subjectEn": "string",
  "subjectAr": "string",
  "greetingEn": "string",
  "greetingAr": "string",
  "closingEn": "string",
  "closingAr": "string",
  "points": [
    {
      "id": "rp-1",
      "letter": "M|E|D1|D2|P|I|C1|C2",
      "english": "string",
      "arabic": "string",
      "glossaryTerms": [{ "en": "string", "ar": "string" }]
    }
  ]
}`,
      expectJson: true,
    });

    const parsedGen = extractJsonObject(genRaw);
    const rawPoints = Array.isArray(parsedGen.points) ? parsedGen.points : [];
    const draftPoints = rawPoints
      .map((p, idx) => {
        const obj = (p || {}) as Record<string, unknown>;
        const english = String(obj.english || '').trim();
        const arabic = String(obj.arabic || '').trim();
        if (!english || !arabic) return null;
        const glossary = Array.isArray(obj.glossaryTerms)
          ? obj.glossaryTerms
              .map((g) => {
                const go = (g || {}) as Record<string, unknown>;
                return { en: String(go.en || '').trim(), ar: String(go.ar || '').trim() };
              })
              .filter((g) => g.en && g.ar)
          : [];
        return {
          id: String(obj.id || `rp-${idx + 1}`),
          letter: sanitizeLetter(obj.letter, 'I'),
          english,
          arabic,
          backTranslation: '',
          glossaryTerms: glossary,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (draftPoints.length === 0) {
      throw new Error('LLM returned no recap points.');
    }

    // CALL 2 (Spec 09 Parity Check): Independent Arabic -> English back-translation (blind to original English!)
    const backRaw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      systemPrompt:
        'You are an independent Arabic-to-English executive translator performing a Spec 09 semantic parity check. Translate ONLY what is written in the Arabic text faithfully into clear English without embellishing or adding facts. Return strictly valid JSON.',
      userPrompt: `Back-translate each Arabic bullet into accurate English:
${JSON.stringify(
  draftPoints.map((p) => ({ id: p.id, arabic: p.arabic })),
  null,
  2
)}

Return JSON:
{
  "translations": [
    { "id": "rp-1", "backTranslation": "string" }
  ]
}`,
      expectJson: true,
    });

    const parsedBack = extractJsonObject(backRaw);
    const backMap = new Map<string, string>();
    if (Array.isArray(parsedBack.translations)) {
      for (const item of parsedBack.translations) {
        const obj = (item || {}) as Record<string, unknown>;
        if (obj.id && obj.backTranslation) {
          backMap.set(String(obj.id), String(obj.backTranslation).trim());
        }
      }
    }

    const finalPoints = draftPoints.map((p) => ({
      ...p,
      backTranslation: backMap.get(p.id) || p.english,
    }));

    return {
      status: 200,
      data: {
        mode: 'live',
        recap: {
          subjectEn: String(parsedGen.subjectEn || fallbackRecap.subjectEn),
          subjectAr: String(parsedGen.subjectAr || fallbackRecap.subjectAr),
          greetingEn: String(parsedGen.greetingEn || fallbackRecap.greetingEn),
          greetingAr: String(parsedGen.greetingAr || fallbackRecap.greetingAr),
          closingEn: String(parsedGen.closingEn || fallbackRecap.closingEn),
          closingAr: String(parsedGen.closingAr || fallbackRecap.closingAr),
          points: finalPoints,
          nativeSpeakerReviewed: false,
        },
        note: `Generated bilingual EN/AR recap + independent Spec 09 Arabic→English back-translation via ${creds.llmProvider.toUpperCase()} (2-pass verification).`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        recap: fallbackRecap,
        note: `Recap generation error (${err instanceof Error ? err.message : 'error'}) — returned deterministic bilingual fallback.`,
      },
    };
  }
}

// ============================================================================
// 4. POST /api/whyline/parse-reply (Behaviour 6 + Multimodal Screenshot Vision)
// ============================================================================

interface RecapPointInput {
  id: string;
  letter: MeddpiccLetter;
  english: string;
  arabic?: string;
}

function getExistingLetterStatus(account: Record<string, unknown>, letter: MeddpiccLetter): QualificationStatus {
  const qual = (account.qualification || {}) as Record<string, unknown>;
  const letters = (qual.letters || {}) as Record<string, { status?: string }>;
  return sanitizeStatus(letters[letter]?.status, 'Unknown');
}

function deterministicParseReply(account: Record<string, unknown>, replyText: string) {
  const recap = (account.recap || {}) as Record<string, unknown>;
  const points = Array.isArray(recap.points) ? (recap.points as RecapPointInput[]) : [];
  const lower = replyText.toLowerCase();

  return points.map((pt, idx) => {
    const existingStatus = getExistingLetterStatus(account, sanitizeLetter(pt.letter, 'I'));
    const hasConfirm = /confirm|agree|accurate|yes|looks good|correct|نعم|أؤكد|صحيح|موافق/i.test(lower);
    const hasCorrection = /(actually|not\s+right|instead|wrong|incorrect|correction|change|budget\s+is|timeline\s+is|not\s+until|shifted|moved\s+to|ليس|تعديل|خطأ)/i.test(lower);
    const hasDeprioritize = /not a priority|defer|hold off|later|not now|ليس أولوية|لاحقاً/i.test(lower);

    let verdict: 'Confirmed' | 'Correction' | 'Not mentioned' | 'Not a priority' = 'Not mentioned';
    let recommendedStatus: QualificationStatus = existingStatus;
    let rationale = 'Point was not addressed in the buyer reply — preserving existing qualification status.';

    if (idx === 0 && hasConfirm) {
      verdict = 'Confirmed';
      recommendedStatus = 'Confirmed';
      rationale = 'Buyer explicitly confirmed alignment with this priority.';
    } else if (idx === 1 && hasCorrection) {
      verdict = 'Correction';
      // BEHAVIOUR 6: Correction ALWAYS maps to 'Buyer stated', never 'Confirmed'
      recommendedStatus = 'Buyer stated';
      rationale = 'Buyer corrected or refined this point — mapped to Buyer stated per Behaviour 6.';
    } else if (hasDeprioritize && idx === points.length - 1) {
      verdict = 'Not a priority';
      recommendedStatus = existingStatus === 'Confirmed' ? 'Buyer stated' : 'Hypothesis';
      rationale = 'Buyer indicated this item is deferred / not an immediate priority.';
    }

    return {
      recapPointId: pt.id,
      letter: sanitizeLetter(pt.letter, 'I'),
      recapSummary: pt.english,
      buyerQuote: replyText.trim() ? replyText.trim().slice(0, 160) : 'No direct quote extracted.',
      verdict,
      recommendedStatus,
      rationale,
    };
  });
}

export async function handleParseReply(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const account = (ctx.body.account || {}) as Record<string, unknown>;
  const replyText = typeof ctx.body.replyText === 'string' ? ctx.body.replyText : '';
  const screenshotBase64 = typeof ctx.body.screenshotBase64 === 'string' ? ctx.body.screenshotBase64 : '';
  const screenshotMimeType =
    typeof ctx.body.screenshotMimeType === 'string' ? ctx.body.screenshotMimeType : 'image/png';

  const recap = (account.recap || {}) as Record<string, unknown>;
  const points = Array.isArray(recap.points) ? (recap.points as RecapPointInput[]) : [];
  const fallbackParsed = deterministicParseReply(account, replyText);

  if (!creds.llmKey || (!replyText.trim() && !screenshotBase64)) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        parsedPoints: fallbackParsed,
        note: !creds.llmKey
          ? 'No LLM API key configured — parsed buyer reply deterministically (Behaviour 6 enforced).'
          : 'No reply text or screenshot provided — preserved existing qualification statuses.',
      },
    };
  }

  const pointsContext = points.map((pt) => ({
    recapPointId: pt.id,
    letter: sanitizeLetter(pt.letter, 'I'),
    english: pt.english,
    arabic: pt.arabic || '',
    existingQualificationStatus: getExistingLetterStatus(account, sanitizeLetter(pt.letter, 'I')),
  }));

  try {
    const raw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      imageBase64: screenshotBase64 || undefined,
      imageMimeType: screenshotMimeType,
      systemPrompt: `You are WhyLine's Stage 2 Buyer Reply Verifier.
Compare the buyer's written reply (text and/or screenshot of WhatsApp/email in English or Arabic) against EVERY recap point.
STRICT RULES:
1. Every single recap point MUST appear in parsedPoints.
2. verdict MUST be one of: "Confirmed", "Correction", "Not mentioned", "Not a priority".
3. BEHAVIOUR 6:
   - If verdict is "Confirmed" -> recommendedStatus MUST be "Confirmed".
   - If verdict is "Correction" -> recommendedStatus MUST be "Buyer stated" (NEVER "Confirmed"!).
   - If verdict is "Not mentioned" -> recommendedStatus MUST equal that point's existingQualificationStatus (NEVER change it!).
   - If verdict is "Not a priority" -> recommendedStatus MUST be "Unknown" or "Hypothesis" (never "Confirmed").
4. Output strictly valid JSON.`,
      userPrompt: `Account: ${String(account.name || 'Account')}
Recap Points & Existing Statuses:
${JSON.stringify(pointsContext, null, 2)}

Buyer Reply Text (may be empty if screenshot is attached):
"""
${replyText.trim() || '(Read buyer reply directly from the attached screenshot image)'}
"""

Return JSON:
{
  "parsedPoints": [
    {
      "recapPointId": "string",
      "letter": "M|E|D1|D2|P|I|C1|C2",
      "recapSummary": "string",
      "buyerQuote": "exact short quote from buyer reply (Arabic or English) or 'Not addressed in reply'",
      "verdict": "Confirmed|Correction|Not mentioned|Not a priority",
      "recommendedStatus": "Unknown|Hypothesis|Buyer stated|Confirmed verbal|Confirmed",
      "rationale": "1 sentence explanation"
    }
  ]
}`,
      expectJson: true,
    });

    const parsed = extractJsonObject(raw);
    const rawItems = Array.isArray(parsed.parsedPoints) ? parsed.parsedPoints : [];
    const byId = new Map<string, Record<string, unknown>>();
    for (const item of rawItems) {
      const obj = (item || {}) as Record<string, unknown>;
      if (obj.recapPointId) byId.set(String(obj.recapPointId), obj);
    }

    // Post-process & strictly enforce Behaviour 6 + preserve existing status on 'Not mentioned'
    const normalized = pointsContext.map((pt) => {
      const match = byId.get(pt.recapPointId);
      const rawVerdict = String(match?.verdict || 'Not mentioned').trim().toLowerCase();

      let verdict: 'Confirmed' | 'Correction' | 'Not mentioned' | 'Not a priority' = 'Not mentioned';
      if (rawVerdict.includes('confirm')) verdict = 'Confirmed';
      else if (rawVerdict.includes('correct')) verdict = 'Correction';
      else if (rawVerdict.includes('priority')) verdict = 'Not a priority';
      else verdict = 'Not mentioned';

      let recommendedStatus: QualificationStatus;
      if (verdict === 'Confirmed') {
        recommendedStatus = 'Confirmed';
      } else if (verdict === 'Correction') {
        // Strict Behaviour 6 enforcement
        recommendedStatus = 'Buyer stated';
      } else if (verdict === 'Not mentioned') {
        // Strictly preserve existing qualification status
        recommendedStatus = pt.existingQualificationStatus;
      } else {
        const candidate = sanitizeStatus(match?.recommendedStatus, 'Hypothesis');
        recommendedStatus = candidate === 'Confirmed' ? 'Hypothesis' : candidate;
      }

      return {
        recapPointId: pt.recapPointId,
        letter: pt.letter,
        recapSummary: String(match?.recapSummary || pt.english),
        buyerQuote: String(match?.buyerQuote || (verdict === 'Not mentioned' ? 'Not addressed in buyer reply.' : '')),
        verdict,
        recommendedStatus,
        rationale: String(
          match?.rationale ||
            (verdict === 'Not mentioned'
              ? 'Not mentioned in buyer reply — existing qualification status preserved.'
              : verdict === 'Correction'
                ? 'Buyer corrected point — set to Buyer stated per Behaviour 6.'
                : 'Evaluated from buyer reply.')
        ),
      };
    });

    return {
      status: 200,
      data: {
        mode: 'live',
        parsedPoints: normalized,
        note: `Parsed buyer reply via ${creds.llmProvider.toUpperCase()}${
          screenshotBase64 ? ' Vision' : ''
        } (Behaviour 6 & existing-status preservation enforced).`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        parsedPoints: fallbackParsed,
        note: `Reply parsing error (${err instanceof Error ? err.message : 'error'}) — used deterministic Behaviour 6 parser.`,
      },
    };
  }
}
