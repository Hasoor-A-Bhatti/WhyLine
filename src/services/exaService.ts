// ============================================================================
// Exa.ai API Service — Behaviour 13 Hard Separation
// ----------------------------------------------------------------------------
// 1. searchPublicSignals() -> PUBLIC PRIMARY SOURCES ONLY (for Brief v12 & WhyNow)
// 2. suggestAccountsFromSellerDomain() -> Seller-domain ICP account suggestions
// 3. searchOutreachPeople() -> OUTREACH DOMAIN ONLY (Never passed to Brief!)
// ============================================================================

import { EnrichmentProvider, OutreachProspect, SignalItem } from '../types/whyline';

const STORAGE_KEY = 'whyline_exa_api_key';

export function getStoredExaKey(): string {
  try {
    const local = localStorage.getItem(STORAGE_KEY);
    if (local && local.trim()) return local.trim();
  } catch {
    // ignore storage errors
  }
  const envKey = (import.meta.env.VITE_EXA_API_KEY as string | undefined) || '';
  return envKey.trim();
}

export function setStoredExaKey(key: string): void {
  try {
    if (key.trim()) {
      localStorage.setItem(STORAGE_KEY, key.trim());
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

interface ExaRawResult {
  id?: string;
  title?: string;
  url: string;
  publishedDate?: string;
  author?: string;
  text?: string;
  highlights?: string[];
}

interface ExaSearchResponse {
  results: ExaRawResult[];
}

const DO_NOT_MENTION_KEYWORDS = [
  'data breach',
  'security breach',
  'cyber breach',
  'ransomware',
  'regulatory fine',
  'fined',
  'financial penalty',
  'enforcement penalty',
  'enforcement action',
  'layoff',
  'job cut',
  'workforce reduction',
  'data leak',
  'cyberattack',
  'cyber attack',
  'sanctioned by',
  'imposed sanctions',
  'regulatory sanction',
];

function detectDoNotMention(text: string): { flagged: boolean; reason?: string } {
  for (const kw of DO_NOT_MENTION_KEYWORDS) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}(?:s|ed|ing)?\\b`, 'i').test(text)) {
      return {
        flagged: true,
        reason: `Sensitive topic ("${kw}") — internal awareness only; do not raise directly in openers.`,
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

function extractPublishedDateFromResult(rawDate?: string, title = '', url = ''): string {
  const clean = String(rawDate || '').trim();
  const iso = clean.match(/^\d{4}-\d{2}-\d{2}/);
  if (iso) return iso[0];
  if (url) {
    const urlFull = url.match(/(?:\/|[_-])(20(?:1\d|2\d))[-_/\.](0[1-9]|1[0-2])[-_/\.](0[1-9]|[12]\d|3[01])(?:\/|[_.\-]|$)/);
    if (urlFull) return `${urlFull[1]}-${urlFull[2]}-${urlFull[3]}`;
    const urlYm = url.match(/(?:\/|[_-])(20(?:1\d|2\d))[-_/](0[1-9]|1[0-2])(?:\/|[_.\-]|$)/);
    if (urlYm) return `${urlYm[1]}-${urlYm[2]}`;
  }
  const titlePeriod = title.match(
    /\b(Q[1-4]\s*20(?:1\d|2\d)|H[12]\s*20(?:1\d|2\d)|9M\s*20(?:1\d|2\d)|FY\s*20(?:1\d|2\d)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20(?:1\d|2\d))\b/i
  );
  if (titlePeriod) return titlePeriod[1].replace(/\s+/g, ' ');
  return '';
}

function inferRegionLabelFromDomain(domain: string): string {
  const d = domain.trim().toLowerCase();
  if (d.endsWith('.sa') || /\/sa(\/|$)/.test(d)) return 'Saudi Arabia (KSA)';
  if (d.endsWith('.ae') || /\/ae(\/|$)/.test(d)) return 'UAE';
  if (d.endsWith('.qa') || /\/qa(\/|$)/.test(d)) return 'Qatar';
  if (d.endsWith('.kw')) return 'Kuwait';
  if (d.endsWith('.bh')) return 'Bahrain';
  if (d.endsWith('.om')) return 'Oman';
  if (d.endsWith('.uk')) return 'the UK';
  return 'in-country';
}

async function callExaSearch(
  apiKey: string,
  body: Record<string, unknown>
): Promise<ExaSearchResponse> {
  const res = await fetch('/api/exa/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Deep Search API (${res.status}): ${errText.slice(0, 180)}`);
  }

  return (await res.json()) as ExaSearchResponse;
}

/**
 * DOMAIN 1: Deal Intelligence (Public Primary Sources Only)
 * Excludes social/people directories to enforce Behaviour 13 at API level too.
 */
export async function searchPublicSignals(
  companyName: string,
  domain: string,
  apiKey: string
): Promise<{ signals: SignalItem[]; mode: 'live_exa' | 'fallback'; note: string }> {
  if (!apiKey) {
    const regionLabel = inferRegionLabelFromDomain(domain);
    const regionPhrase = regionLabel === 'in-country' ? 'in-country' : `in ${regionLabel}`;
    return {
      mode: 'fallback',
      note: 'No Deep Search key configured — generated structured public-source baseline. Add your Deep Search key in the top bar for live public web signals.',
      signals: [
        {
          id: `sig-sim-${Date.now()}-1`,
          title: `${companyName} accelerates sovereign cloud & AI governance roadmap`,
          summary: `Public executive commentary indicates ${companyName} (${domain}) is consolidating hybrid cloud infrastructure and tightening zero-trust compliance across ${regionLabel === 'in-country' ? 'in-country' : regionLabel} operations.`,
          label: 'Assumed',
          sourceName: domain,
          sourceUrl: `https://${domain}`,
          publishedDate: 'Undated',
          doNotMention: false,
          origin: 'public_news',
        },
        {
          id: `sig-sim-${Date.now()}-2`,
          title: `Regional regulatory alignment window for ${companyName}`,
          summary: `New data residency and operational resilience mandates ${regionPhrase} create an upcoming audit cycle for enterprise platforms.`,
          label: 'Hypothesis',
          sourceName: regionLabel === 'in-country' ? 'Regulatory Monitor' : `${regionLabel} Regulatory Monitor`,
          sourceUrl: `https://${domain}`,
          publishedDate: 'Undated',
          doNotMention: false,
          origin: 'public_filing',
        },
      ],
    };
  }

  const data = await callExaSearch(apiKey, {
    query: `"${companyName}" OR site:${domain} (cloud OR cybersecurity OR AI OR digital transformation OR annual report OR partnership OR expansion)`,
    type: 'auto',
    numResults: 5,
    excludeDomains: ['linkedin.com', 'zoominfo.com', 'lusha.com', 'apollo.io', 'rocketreach.co'],
    contents: {
      highlights: {
        numSentences: 2,
        highlightsPerUrl: 2,
      },
    },
  });

  const signals: SignalItem[] = (data.results || []).map((r, idx) => {
    const snippet =
      (r.highlights && r.highlights.join(' ')) ||
      (r.text ? r.text.slice(0, 220) : `Public announcement referenced on ${hostnameFromUrl(r.url)}.`);
    const dnm = detectDoNotMention(`${r.title || ''} ${snippet}`);
    const realDate = extractPublishedDateFromResult(r.publishedDate, r.title || '', r.url);
    return {
      id: `exa-sig-${Date.now()}-${idx}`,
      title: r.title || `${companyName} public signal`,
      summary: snippet.trim(),
      label: realDate ? 'Known' : 'Assumed',
      sourceName: hostnameFromUrl(r.url),
      sourceUrl: r.url,
      publishedDate: realDate || 'Undated',
      doNotMention: dnm.flagged,
      doNotMentionReason: dnm.reason,
      origin: 'public_exa',
    };
  });

  return {
    mode: 'live_exa',
    note: `Pulled ${signals.length} public primary sources via Live Deep Search (social & contact directories excluded).`,
    signals,
  };
}

/**
 * Seller-domain lookup: drafts company understanding & suggests ICP accounts via Exa.
 */
export async function suggestAccountsFromSellerDomain(
  sellerDomain: string,
  region: string,
  apiKey: string
): Promise<{
  suggestions: Array<{ name: string; domain: string; reason: string; url: string }>;
  mode: 'live_exa' | 'fallback';
}> {
  if (!apiKey) {
    return {
      mode: 'fallback',
      suggestions: [
        {
          name: 'First Abu Dhabi Digital',
          domain: 'bankfab.com',
          reason: 'Major UAE financial institution investing heavily in cloud resilience & AI risk controls.',
          url: 'https://www.bankfab.com',
        },
        {
          name: 'STC Cloud & Cybersecurity',
          domain: 'stc.com.sa',
          reason: 'KSA Tier-1 telecom & sovereign cloud operator expanding enterprise security offerings.',
          url: 'https://www.stc.com.sa',
        },
        {
          name: 'ADNOC Digital',
          domain: 'adnoc.ae',
          reason: 'Large industrial AI & OT/IT convergence initiatives across Abu Dhabi operations.',
          url: 'https://www.adnoc.ae',
        },
      ],
    };
  }

  const cleanDomain = sellerDomain.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const data = await callExaSearch(apiKey, {
    query: `Enterprise target customers in ${region} needing solutions similar to ${cleanDomain} cloud security AI governance`,
    type: 'auto',
    numResults: 5,
    excludeDomains: [cleanDomain, 'linkedin.com', 'wikipedia.org'],
    contents: {
      highlights: { numSentences: 1, highlightsPerUrl: 1 },
    },
  });

  return {
    mode: 'live_exa',
    suggestions: (data.results || []).map((r) => ({
      name: (r.title || hostnameFromUrl(r.url)).split(/[|\-–]/)[0].trim().slice(0, 48),
      domain: hostnameFromUrl(r.url),
      reason: r.highlights?.[0] || `Matched against seller profile (${cleanDomain}) via Deep Search.`,
      url: r.url,
    })),
  };
}

/**
 * DOMAIN 2: BEHAVIOUR 13 FIREWALL — OUTREACH ONLY
 * Never imported by Brief Builder or Qualification Evidence.
 */
export async function searchOutreachPeople(
  accountId: string,
  companyName: string,
  domain: string,
  provider: EnrichmentProvider,
  unitCostUsd: number,
  apiKey: string
): Promise<{ prospects: OutreachProspect[]; mode: 'live_exa' | 'fallback' }> {
  const today = new Date().toISOString().slice(0, 10);

  if (!apiKey) {
    // Never fabricate mock executives or duplicate phone numbers when no live Exa key is supplied.
    return {
      mode: 'fallback',
      prospects: [],
    };
  }

  const data = await callExaSearch(apiKey, {
    query: `"${companyName}" (CISO OR CIO OR "Chief Information" OR "VP Cloud" OR "Head of Cybersecurity" OR "Chief AI Officer")`,
    type: 'auto',
    category: 'people',
    numResults: 4,
    contents: {
      highlights: { numSentences: 2, highlightsPerUrl: 1 },
    },
  });

  const ranks: OutreachProspect['decisionMakerRank'][] = [
    'Primary Decision Maker',
    'Economic Buyer',
    'Technical Evaluator',
    'Champion',
  ];

  const prospects: OutreachProspect[] = (data.results || []).map((r, idx) => {
    const rawTitle = r.title || `Executive at ${companyName}`;
    const parts = rawTitle.split(/[-|–]/).map((s) => s.trim());
    const fullName = parts[0] || `Executive #${idx + 1}`;
    const roleTitle = parts[1] || `Senior Technology Leader, ${companyName}`;
    const firstInitial = (fullName[0] || 'e').toLowerCase();
    const lastSlug = (fullName.split(' ').slice(-1)[0] || 'exec').toLowerCase().replace(/[^a-z]/g, '');

    return {
      id: `exa-out-${accountId}-${Date.now()}-${idx}`,
      accountId,
      fullName,
      title: roleTitle,
      decisionMakerRank: ranks[idx % ranks.length],
      source: 'WhyLine People Finder',
      publicProfileUrl: r.url,
      publicSnippet: r.highlights?.[0] || `Public profile matched via WhyLine People Finder for ${companyName}.`,
      pulledDate: today,
      provider,
      maskedEmail: 'Connect Lusha/Apollo to reveal',
      revealedEmail: '',
      maskedPhone: 'Connect Lusha/Apollo to reveal',
      revealedPhone: '',
      isRevealed: false,
      revealCostUsd: unitCostUsd,
    };
  });

  return { mode: 'live_exa', prospects };
}
