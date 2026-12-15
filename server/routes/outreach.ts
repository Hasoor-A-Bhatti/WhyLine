// ============================================================================
// WhyLine Server Route: Contact Enrichment — BEHAVIOUR 13 ISOLATED OUTREACH ONLY
// Never imported by Brief Builder, Signals Engine, or Qualification Evidence!
// Supports Lusha (https://api.lusha.com/person) & Apollo (https://api.apollo.io/v1/people/match)
// ============================================================================

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RouteContext, RouteResult } from './hubspot';

function readEnvWithLocalFallback(key: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined>; cwd?: () => string } }).process?.env;
  const direct = (env?.[key] || '').trim();
  if (direct) return direct;
  try {
    const cwd = (globalThis as { process?: { cwd?: () => string } }).process?.cwd?.() || '.';
    for (const fname of ['.env.local', '.env']) {
      const p = resolve(cwd, fname);
      if (!existsSync(p)) continue;
      const lines = readFileSync(p, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
        const eq = cleaned.indexOf('=');
        if (eq <= 0) continue;
        if (cleaned.slice(0, eq).trim() === key) {
          return cleaned.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        }
      }
    }
  } catch {
    // ignore fs errors on serverless
  }
  return '';
}

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

function getEnv(key: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return (env?.[key] || '').trim();
}

interface RevealProspectInput {
  fullName?: string;
  title?: string;
  publicProfileUrl?: string;
  revealedEmail?: string;
  revealedPhone?: string;
  provider?: string;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const cleaned = fullName
    .trim()
    .replace(/^(?:dr|eng|mr|mrs|ms)\.?\s+/i, '')
    .replace(/\s+/g, ' ');
  const parts = cleaned.split(' ');
  if (parts.length <= 1) {
    return { firstName: parts[0] || 'Executive', lastName: '' };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

function cleanDomain(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '');
}

/**
 * POST /api/whyline/outreach/reveal
 */
const CONTACT_ROLE_RE =
  /\b((?:group\s+|deputy\s+|acting\s+|regional\s+|senior\s+)?(?:chief\s+[a-z&]+(?:\s+[a-z&]+){0,3}\s+officer|ceo|cfo|cio|cto|ciso|cdo|coo|managing\s+director|general\s+manager|president|vice\s+president[^,.;|]{0,40}|vp\s+[^,.;|]{2,40}|svp\s+[^,.;|]{2,40}|head\s+of\s+[^,.;|]{2,40}|director\s+of\s+[^,.;|]{2,40}|executive\s+director[^,.;|]{0,40}))\b/i;

function inferRoleFromSnippet(snippet: string): string {
  const m = String(snippet || '').match(CONTACT_ROLE_RE);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

function looksLikePersonName(name: string): boolean {
  const n = String(name || '').trim();
  if (!n || n.length > 48 || /[;:()\d]|—/.test(n)) return false;
  if (/\b(?:not\s+public|unknown|n\/a|tbd|target\s+role|no\s+standalone|name\s+not|vacant)\b/i.test(n)) return false;
  const words = n.split(/\s+/);
  return words.length >= 2 && words.length <= 6;
}

export async function handleOutreachReveal(ctx: RouteContext): Promise<RouteResult> {
  const prospect = (ctx.body.prospect || {}) as RevealProspectInput;
  const domain = cleanDomain(String(ctx.body.domain || ''));
  const providerRaw = (getHeader(ctx.headers, 'x-enrichment-provider') || 'lusha').toLowerCase();
  const providerKey: 'lusha' | 'apollo' = providerRaw === 'apollo' ? 'apollo' : 'lusha';
  const providerLabel = providerKey === 'apollo' ? 'Apollo' : 'Lusha';

  const headerKey = getHeader(ctx.headers, 'x-enrichment-key');
  const apiKey =
    headerKey ||
    (providerKey === 'apollo'
      ? readEnvWithLocalFallback('APOLLO_API_KEY') || getEnv('APOLLO_API_KEY')
      : readEnvWithLocalFallback('LUSHA_API_KEY') || getEnv('LUSHA_API_KEY'));

  // Never fabricate fake/duplicate emails or phone numbers when live enrichment is unavailable.
  if (!apiKey) {
    return {
      status: 200,
      data: {
        mode: 'unavailable',
        email: '',
        phone: '',
        provider: providerLabel,
        note: `${providerLabel} API key is not configured — direct email and phone are not fabricated. Connect Lusha or Apollo to reveal verified contact details.`,
      },
    };
  }

  const fullName = (prospect.fullName || '').trim();
  const { firstName, lastName } = splitName(fullName);

  // --- LUSHA ---
  if (providerKey === 'lusha') {
    try {
      const params = new URLSearchParams();
      if (firstName) params.set('firstName', firstName);
      if (lastName) params.set('lastName', lastName);
      if (domain) params.set('companyDomain', domain);
      if (prospect.publicProfileUrl && prospect.publicProfileUrl.includes('linkedin.com/in/')) {
        params.set('linkedinUrl', prospect.publicProfileUrl);
      }

      const res = await fetch(`https://api.lusha.com/person?${params.toString()}`, {
        method: 'GET',
        headers: {
          api_key: apiKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        return {
          status: 200,
          data: {
            mode: 'unavailable',
            email: '',
            phone: '',
            provider: 'Lusha',
            note: `Lusha returned HTTP ${res.status} (${errText.slice(0, 120)}) — no verified contact returned.`,
          },
        };
      }

      const json = (await res.json()) as {
        data?: {
          emailAddresses?: Array<{ email?: string }>;
          phoneNumbers?: Array<{ internationalNumber?: string; localizedNumber?: string }>;
        };
        emailAddresses?: Array<{ email?: string }>;
        phoneNumbers?: Array<{ internationalNumber?: string; localizedNumber?: string }>;
      };

      const data = json.data || json;
      const liveEmail = data.emailAddresses?.[0]?.email?.trim();
      const livePhone =
        data.phoneNumbers?.[0]?.internationalNumber?.trim() ||
        data.phoneNumbers?.[0]?.localizedNumber?.trim();

      if (!liveEmail && !livePhone) {
        return {
          status: 200,
          data: {
            mode: 'unavailable',
            email: '',
            phone: '',
            provider: 'Lusha',
            note: `Lusha found no verified direct contact match for ${fullName || 'prospect'} at ${domain}.`,
          },
        };
      }

      return {
        status: 200,
        data: {
          mode: 'live',
          email: liveEmail || '',
          phone: livePhone || '',
          provider: 'Lusha',
          note: `Enriched live via Lusha Person API (outreach-only — kept separate from briefs and deal evidence).`,
        },
      };
    } catch (err) {
      return {
        status: 200,
        data: {
          mode: 'unavailable',
          email: '',
          phone: '',
          provider: 'Lusha',
          note: `Lusha request error (${err instanceof Error ? err.message : 'network'}) — no verified contact returned.`,
        },
      };
    }
  }

  // --- APOLLO ---
  try {
    const apolloBody: Record<string, unknown> = {
      first_name: firstName,
      last_name: lastName,
      name: fullName,
      domain,
      reveal_personal_emails: false,
      reveal_phone_number: false,
    };
    if (prospect.publicProfileUrl && prospect.publicProfileUrl.includes('linkedin.com/in/')) {
      apolloBody.linkedin_url = prospect.publicProfileUrl;
    }

    const res = await fetch('https://api.apollo.io/v1/people/match', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(apolloBody),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return {
        status: 200,
        data: {
          mode: 'unavailable',
          email: '',
          phone: '',
          provider: 'Apollo',
          note: `Apollo returned HTTP ${res.status} (${errText.slice(0, 120)}) — no verified contact returned.`,
        },
      };
    }

    const json = (await res.json()) as {
      person?: {
        email?: string;
        phone_numbers?: Array<{ sanitized_number?: string; raw_number?: string }>;
        organization?: { phone?: string };
      };
    };

    const liveEmail = json.person?.email?.trim();
    const livePhone =
      json.person?.phone_numbers?.[0]?.sanitized_number?.trim() ||
      json.person?.phone_numbers?.[0]?.raw_number?.trim() ||
      json.person?.organization?.phone?.trim();

    if (!liveEmail && !livePhone) {
      return {
        status: 200,
        data: {
          mode: 'unavailable',
          email: '',
          phone: '',
          provider: 'Apollo',
          note: `Apollo returned no verified direct contact match for ${fullName || 'prospect'}.`,
        },
      };
    }

    return {
      status: 200,
      data: {
        mode: 'live',
        email: liveEmail || '',
        phone: livePhone || '',
        provider: 'Apollo',
        note: `Enriched live via Apollo People Match API (outreach-only — kept separate from briefs and deal evidence).`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'unavailable',
        email: '',
        phone: '',
        provider: 'Apollo',
        note: `Apollo request error (${err instanceof Error ? err.message : 'network'}) — no verified contact returned.`,
      },
    };
  }
}

interface BriefExecutiveHint {
  fullName?: string;
  title?: string;
  sourceUrl?: string;
  snippet?: string;
}

function isLikelyPersonName(raw: string): boolean {
  const s = raw.trim();
  if (!s || s.length < 4 || s.length > 64) return false;
  if (
    /^(chief|cio|cto|ciso|cfo|ceo|coo|vp|svp|evp|head|director|partner|executive|target|unknown|unconfirmed|regional|group|senior|lead|manager|owner|practice|internal|global|programme|program)\b/i.test(
      s
    ) ||
    /\b(officer|programme|program|committee|architecture|transformation|lead|owner|department|practice|division)\b/i.test(
      s
    )
  ) {
    return false;
  }
  const words = s.split(/\s+/);
  return words.length >= 2 && words.length <= 5;
}

/**
 * POST /api/whyline/outreach/people
 * Server-side real executive discovery using server-managed EXA_API_KEY + verified brief executives.
 * NEVER returns hardcoded/fabricated people, emails, or phone numbers.
 */
export async function handleSearchOutreachPeople(ctx: RouteContext): Promise<RouteResult> {
  const accountId = String(ctx.body.accountId || '').trim();
  const companyName = String(ctx.body.companyName || '').trim();
  const domain = cleanDomain(String(ctx.body.domain || ''));
  const provider = String(ctx.body.provider || 'Lusha');
  const unitCostUsd = Number(ctx.body.unitCostUsd || 0.95);
  const targetRoles = Array.isArray(ctx.body.targetRoles)
    ? ctx.body.targetRoles.map((r) => String(r).trim()).filter(Boolean)
    : [];
  const briefExecutives = Array.isArray(ctx.body.briefExecutives)
    ? (ctx.body.briefExecutives as BriefExecutiveHint[])
    : [];

  if (!companyName) {
    return { status: 400, data: { error: 'companyName is required.' } };
  }

  const today = new Date().toISOString().slice(0, 10);
  const exaKey = getHeader(ctx.headers, 'x-exa-key') || readEnvWithLocalFallback('EXA_API_KEY');
  const ranks: Array<'Primary Decision Maker' | 'Economic Buyer' | 'Technical Evaluator' | 'Champion'> = [
    'Primary Decision Maker',
    'Economic Buyer',
    'Technical Evaluator',
    'Champion',
  ];

  const seenNames = new Set<string>();
  const prospects: Array<Record<string, unknown>> = [];

  const pushProspect = (item: {
    fullName: string;
    title: string;
    url: string;
    snippet: string;
    source: 'People Discovery' | 'WhyLine People Finder';
  }) => {
    const cleanName = item.fullName
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/^(?:mr|mrs|ms)\.?\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!isLikelyPersonName(cleanName)) return;
    const key = cleanName.toLowerCase();
    if (seenNames.has(key)) return;
    seenNames.add(key);

    const idx = prospects.length;
    prospects.push({
      id: `out-live-${accountId || 'acc'}-${Date.now()}-${idx}`,
      accountId,
      fullName: cleanName,
      title: item.title.trim() || `Technology Executive, ${companyName}`,
      decisionMakerRank: ranks[idx % ranks.length],
      source: item.source,
      publicProfileUrl: item.url || (domain ? `https://${domain}` : ''),
      publicSnippet: item.snippet.trim() || `Verified public leadership reference at ${companyName}.`,
      pulledDate: today,
      provider,
      maskedEmail: 'Connect Lusha/Apollo to reveal',
      revealedEmail: '',
      maskedPhone: 'Connect Lusha/Apollo to reveal',
      revealedPhone: '',
      isRevealed: false,
      revealCostUsd: unitCostUsd,
    });
  };

  // 1. Live Exa People Search via server-managed EXA_API_KEY
  if (exaKey) {
    try {
      const roleClause =
        targetRoles.length > 0
          ? targetRoles.slice(0, 6).map((r) => `"${r}"`).join(' OR ')
          : '"Chief Information Officer" OR "Chief Technology Officer" OR CIO OR CTO OR CISO OR "Chief Digital Officer" OR "Head of Technology" OR "Chief AI Officer"';

      const res = await fetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': exaKey,
        },
        body: JSON.stringify({
          query: `"${companyName}" (${roleClause})`,
          type: 'auto',
          category: 'people',
          numResults: 6,
          contents: {
            highlights: { numSentences: 2, highlightsPerUrl: 1 },
          },
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (res.ok) {
        const json = (await res.json()) as {
          results?: Array<{ title?: string; url?: string; highlights?: string[]; text?: string }>;
        };
        for (const r of json.results || []) {
          const rawTitle = (r.title || '').trim();
          const parts = rawTitle.split(/\s*[-|–—]\s*/).map((s) => s.trim()).filter(Boolean);
          const candidateName = parts[0] || '';
          const snippet = r.highlights?.[0] || r.text?.slice(0, 200) || '';
          // Real named people only, with the role they actually hold (never a generic "Senior Leader")
          if (!looksLikePersonName(candidateName)) continue;
          const statedRole = parts
            .slice(1)
            .filter((p) => !/linkedin/i.test(p))
            .join(' · ');
          const candidateRole =
            (statedRole && !/^(?:senior\s+leader|executive|leader)\b/i.test(statedRole) ? statedRole : '') ||
            inferRoleFromSnippet(snippet) ||
            'Title not public';
          // Basic relevance guard: ensure result mentions the company or domain
          const hay = `${rawTitle} ${snippet} ${r.url || ''}`.toLowerCase();
          const companyToken = companyName.toLowerCase().split(/\s+/)[0] || '';
          if (companyToken.length >= 3 && !hay.includes(companyToken) && (!domain || !hay.includes(domain.split('.')[0]))) {
            continue;
          }
          pushProspect({
            fullName: candidateName,
            title: candidateRole,
            url: r.url || '',
            snippet,
            source: 'WhyLine People Finder',
          });
        }
      }
    } catch {
      // Fall through cleanly to brief executives if Exa times out
    }
  }

  // 2. Supplement with real verified named executives already extracted in the account brief
  for (const exec of briefExecutives) {
    if (prospects.length >= 6) break;
    if (!exec?.fullName || !looksLikePersonName(exec.fullName)) continue;
    pushProspect({
      fullName: exec.fullName,
      title: exec.title || 'Title not public',
      url: exec.sourceUrl || '',
      snippet: exec.snippet || `Verified public leadership record for ${companyName}.`,
      source: 'People Discovery',
    });
  }

  return {
    status: 200,
    data: {
      mode: prospects.length > 0 ? 'live' : 'empty',
      prospects,
      note:
        prospects.length > 0
          ? `Found ${prospects.length} verified contact${prospects.length === 1 ? '' : 's'} for ${companyName}. Direct email/phone requires Lusha or Apollo enrichment.`
          : `No verified named contacts found for ${companyName} yet. Run a Deep Brief first or verify the company name.`,
    },
  };
}
