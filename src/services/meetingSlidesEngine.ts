// ============================================================================
// WhyLine Epic E28: Buyer-Facing Meeting Slides Pipeline Engine
// Implements Spec 18:
//   - Step A: Deterministic rule-based field selection from BriefV12
//   - Section 5: Hard Buyer-Facing Privacy Firewall (strictly excludes
//     doNotRaise, doNotMention, persona coaching, MEDDPICC, deal value/pricing,
//     people map names, enrichment PII, "Seller says", and seller product on
//     slides 4-7)
//   - Step C: Hard validation, character-limit enforcement, Title Case,
//     thin-brief fallbacks, firewall audit, and edit preservation on regenerate
// ============================================================================

import {
  AccountRecord,
  BriefSourceItem,
  ClaimLabel,
  MeetingSlideEvent,
  MeetingSlideFactTile,
  MeetingSlideInitiative,
  MeetingSlideQuote,
  MeetingSlideUnderstanding,
  MeetingSlidesDeck,
  SellerProfile,
  SellerProofPoint,
  SellerWayToStart,
} from '../types/whyline';
import { buildAccountDoNotRaiseMatcher, DoNotRaiseMatcher } from '../utils/doNotRaise';
import { isLowTrustOrDirectoryUrl } from '../utils/signalHygiene';
import { stripHighlightMarkup } from '../components/ae/BriefHighlightText';

export const SLIDE_CHAR_LIMITS = {
  factTileNumber: 10,
  factTileLine: 50,
  statedPriority: 70,
  quote: 160,
  eventLine: 75,
  objectiveLine: 40,
  functionLine: 40,
  initiative: 40,
  question: 70,
} as const;

export const DEFAULT_WAYS_TO_START_BY_INDUSTRY: Record<string, SellerWayToStart[]> = {
  'Banking & Financial Services': [
    {
      title: 'Technical Deep Dive',
      line1: 'Architecture and integration review',
      line2: 'with your engineering and risk leads.',
    },
    {
      title: 'Peer Bank Case Study',
      line1: 'Outcomes and lessons learned from',
      line2: 'a comparable regulated banking peer.',
    },
    {
      title: 'Security and Compliance Review',
      line1: 'Residency, governance and audit',
      line2: 'walkthrough with your InfoSec team.',
    },
    {
      title: 'Proof of Value',
      line1: 'Scoped pilot on one priority workload',
      line2: 'with agreed success metrics.',
    },
  ],
  'Energy & Utilities': [
    {
      title: 'Architecture Workshop',
      line1: 'Operational and cloud alignment',
      line2: 'with your technology leadership.',
    },
    {
      title: 'Peer Energy Case Study',
      line1: 'Measured results from an enterprise',
      line2: 'energy and utilities operator.',
    },
    {
      title: 'Safety and Compliance Review',
      line1: 'Regulatory, residency and resilience',
      line2: 'verification with your risk team.',
    },
    {
      title: 'Scoped Field Pilot',
      line1: 'Bounded proof of value on one',
      line2: 'business unit before wider rollout.',
    },
  ],
  'Government & Public Sector': [
    {
      title: 'Sovereign Architecture Review',
      line1: 'In-country hosting and governance',
      line2: 'walkthrough with technical leads.',
    },
    {
      title: 'Public Sector Peer Briefing',
      line1: 'Delivery lessons from comparable',
      line2: 'government transformation programmes.',
    },
    {
      title: 'Compliance and Residency Check',
      line1: 'National security, data residency and',
      line2: 'audit readiness validation.',
    },
    {
      title: 'Controlled Sandbox Pilot',
      line1: 'Low-risk evaluation in a ring-fenced',
      line2: 'non-production environment.',
    },
  ],
  'Retail & E-Commerce': [
    {
      title: 'Platform Discovery Workshop',
      line1: 'Joint review of customer, data and',
      line2: 'operational priorities with your team.',
    },
    {
      title: 'Peer Retail Case Study',
      line1: 'Measured conversion and efficiency',
      line2: 'results from a regional retail peer.',
    },
    {
      title: 'Integration Readiness Review',
      line1: 'Fit check alongside your existing',
      line2: 'commerce and ERP stack.',
    },
    {
      title: '30-Day Value Pilot',
      line1: 'Focused test on one high-impact',
      line2: 'workflow with clear KPIs.',
    },
  ],
  'General Enterprise': [
    {
      title: 'Technical Deep Dive',
      line1: 'Architecture and capability review',
      line2: 'with your core technical leads.',
    },
    {
      title: 'Peer Customer Case Study',
      line1: 'Real outcomes and lessons from a',
      line2: 'comparable enterprise deployment.',
    },
    {
      title: 'Security and Governance Review',
      line1: 'Data residency, access and audit',
      line2: 'walkthrough with your security team.',
    },
    {
      title: 'Scoped Proof of Value',
      line1: 'Time-boxed pilot on one priority',
      line2: 'use case with agreed exit criteria.',
    },
  ],
};

export function getDefaultWaysToStartForIndustry(industry?: string): SellerWayToStart[] {
  const norm = (industry || '').toLowerCase();
  let key = 'General Enterprise';
  if (/(bank|financ|wealth|insur|fintech|capital|asset\s*manage|payment)/i.test(norm)) {
    key = 'Banking & Financial Services';
  } else if (/(energy|oil|gas|utilit|power|petro|mining|renew)/i.test(norm)) {
    key = 'Energy & Utilities';
  } else if (/(gov|public\s*sector|minist|sovereign|municipal|defence|defense|authority)/i.test(norm)) {
    key = 'Government & Public Sector';
  } else if (/(retail|e-?commerce|consumer|fashion|fmcg|hospitality|luxury)/i.test(norm)) {
    key = 'Retail & E-Commerce';
  }
  return DEFAULT_WAYS_TO_START_BY_INDUSTRY[key].map((item) => ({ ...item }));
}

const DEFAULT_PROOF_POINT_PLACEHOLDERS: SellerProofPoint[] = [
  { number: '[Number]', label: 'Scale: revenue or customers' },
  { number: '[Number]', label: 'Customers like them: sector or region' },
  { number: '[Number]', label: 'Retention or renewal rate' },
  { number: '[Number]', label: 'A result one customer achieved' },
];

const TITLE_CASE_MINOR_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into',
  'nor', 'of', 'on', 'onto', 'or', 'per', 'so', 'the', 'to', 'with', 'yet',
]);

const UPPERCASE_ACRONYMS = new Set([
  'AI', 'IT', 'UAE', 'KSA', 'GCC', 'MENA', 'MEIA', 'UK', 'US', 'USA', 'EU',
  'CEO', 'CFO', 'CIO', 'CISO', 'CTO', 'COO', 'CRO', 'CMO', 'CDO', 'CAIO',
  'VP', 'SVP', 'EVP', 'GM', 'MD', 'HR', 'PR', 'IR', 'OT', 'ICT', 'ESG',
  'ERP', 'CRM', 'GRC', 'IAM', 'API', 'KPI', 'ROI', 'SLA', 'SOC', 'B2B', 'B2C',
  'CSPM', 'CNAPP', 'SIEM', 'SOAR', 'EDR', 'XDR', 'SAAS', 'PAAS', 'IAAS',
  'PDPL', 'CBUAE', 'SAMA', 'NCA', 'ADGM', 'DIFC', 'QCB', 'FSRA', 'ISO', 'PCI',
  'AWS', 'GCP', 'SAP', 'IBM', 'NBF', 'RS', 'KPMG', 'PWC', 'EY', 'ADNOC',
  'STC', 'SABIC', 'M&A', 'R&D', 'II', 'III', 'IV', 'Q1', 'Q2', 'Q3', 'Q4',
  'H1', 'H2', 'FY', 'YOY', 'IPO', 'ESG', 'GDP', 'AED', 'USD', 'SAR', 'GBP', 'EUR',
]);

export function toTitleCase(title: string, preserveNames: string[] = []): string {
  const clean = (title || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  const preservedMap = new Map<string, string>();
  for (const name of preserveNames) {
    const trimmed = (name || '').trim();
    if (!trimmed) continue;
    preservedMap.set(trimmed.toLowerCase(), trimmed);
    for (const part of trimmed.split(/\s+/)) {
      if (part.length >= 2) {
        preservedMap.set(part.toLowerCase(), part);
      }
    }
  }

  // First process word-by-word while respecting colons/dashes and acronyms/mixed-case brand names
  const tokens = clean.split(' ');
  const lastIdx = tokens.length - 1;
  const result = tokens.map((token, idx) => {
    const leadingMatch = /^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/.exec(token);
    if (!leadingMatch) return token;
    const [, lead, core, trail] = leadingMatch;
    if (!core) return token;

    const lowerCore = core.toLowerCase();
    const upperCore = core.toUpperCase();

    // Preserve exact multi-part or known entity tokens if explicitly passed
    const exactPreserved = preservedMap.get(lowerCore);
    if (exactPreserved) {
      return `${lead}${exactPreserved}${trail}`;
    }

    // Preserve known uppercase acronyms
    if (UPPERCASE_ACRONYMS.has(upperCore)) {
      return `${lead}${upperCore}${trail}`;
    }

    // Preserve mixed-case brand/proper nouns (e.g. WhyLine, AegisCloud, QatarEnergy, ServiceNow, iOS, e&)
    if (/[A-Z]/.test(core.slice(1)) && /[a-z]/.test(core)) {
      return `${lead}${core}${trail}`;
    }

    // Handle hyphenated words (e.g. "E-Commerce", "Al-Mazrouei", "Multi-Cloud")
    if (core.includes('-')) {
      const parts = core.split('-').map((p, pIdx) => {
        if (!p) return p;
        const pUpper = p.toUpperCase();
        if (UPPERCASE_ACRONYMS.has(pUpper)) return pUpper;
        if (/[A-Z]/.test(p.slice(1)) && /[a-z]/.test(p)) return p;
        if (pIdx > 0 && TITLE_CASE_MINOR_WORDS.has(p.toLowerCase())) return p.toLowerCase();
        return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
      });
      return `${lead}${parts.join('-')}${trail}`;
    }

    // Check if previous token ended with colon/em-dash/en-dash/hyphen
    const prevToken = idx > 0 ? tokens[idx - 1] : '';
    const afterDivider = /[:—–-]$/.test(prevToken);

    if (idx > 0 && idx < lastIdx && !afterDivider && TITLE_CASE_MINOR_WORDS.has(lowerCore)) {
      return `${lead}${lowerCore}${trail}`;
    }

    return `${lead}${core.charAt(0).toUpperCase() + core.slice(1).toLowerCase()}${trail}`;
  });

  let joined = result.join(' ');

  // Re-apply multi-word preserved names verbatim (case-insensitive boundary match)
  const multiWordNames = preserveNames
    .map((n) => (n || '').trim())
    .filter((n) => n.includes(' '))
    .sort((a, b) => b.length - a.length);
  for (const fullName of multiWordNames) {
    const pattern = new RegExp(`\\b${escapeRegExp(fullName)}\\b`, 'gi');
    joined = joined.replace(pattern, fullName);
  }

  return joined;
}

// ============================================================================
// Internal Sanitization & Firewall Helpers
// ============================================================================

const SENSITIVE_HARD_BLOCK_PATTERN =
  /\b(?:data\s+breach|security\s+breach|cyber\s*attack|ransomware|regulatory\s+fine|fined|impos(?:es?|ed|ing)\s+[^.!?]{0,30}\bfine\b|\bfine\s+of\b|financial\s+penalty|enforcement\s+action|layoffs?|laid\s+off|laying\s+off|job\s+cuts?|cut(?:ting)?\s+\d[\d,]*\s+jobs?|workforce\s+reduction|redundancies|downsizing|website\s+visit|tracking\s+pixel|class\s+action|lawsuit|litigation|fraud\s+investigation|whistleblower|scandal|outage|latency\s+incident|impatient\s+with\s+vendors?|your\s+(?:primary\s+)?competitor|primary\s+competitor|how\s+to\s+treat\s+them|lock\s+cfo\s+approval)\b/i;

const MEDDPICC_AND_QUAL_PATTERN =
  /\b(?:meddpicc|meddic|spiced|economic\s+buyer|paper\s+process|decision\s+criteria|decision\s+process|identify\s+pain|champion\s+status|qualification\s+evidence|confirmed\s+verbal|buyer\s+stated|hubspot\s+deal|crm\s+write-?back|stage\s+[12]\s+recap|selling\s+motion)\b/i;

const DEAL_VALUE_AND_PRICING_PATTERN =
  /\b(?:deal\s+value|acv|arr\s+of|pilot\s+po|po\s+above|pos\s+above|po\s+threshold|licence\s+pricing|license\s+pricing|subscription\s+pricing|pricing\s+tier|annual\s+contract\s+value|cfo\s+co-?sign|cfo\s+threshold|founding\s+pilot\s+commercial|cost\s+of\s+pilot|discount(?:ed)?\s+pricing)\b/i;

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_PATTERN = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{3,4}[\s.-]\d{3,4}/;
const ENRICHMENT_VENDOR_PATTERN =
  /\b(?:lusha|apollo\.io|apollo\s+enrichment|zoominfo|rocketreach|contactout|signalhire|leadiq|hunter\.io|seamless\.ai)\b/i;

const INTERNAL_JARGON_PATTERN =
  /\b(?:whyline|seller\s+says|do\s+not\s+raise|do\s+not\s+mention|behaviour\s*\d+|rule\s*12[a-z]?|brief\s+v12|people\s+map|rapport\s+hook|golden\s+rule)\b/i;

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripRolePrefix(raw?: string | null): string {
  if (!raw) return '';
  let out = raw.trim();
  let prev = '';
  while (out !== prev) {
    prev = out;
    out = out
      // Strip internal priority labels (e.g. "Critical:", "High:", "Medium:", "Low:", "P0:", "P1:")
      .replace(/^\s*(?:critical|high|medium|low|urgent|p[0-3])\s*:\s*/i, '')
      // Strip internal role prefixes (e.g. "CIO:", "CIO/ExCo:", "CISO:")
      .replace(
        /^\s*(?:group\s+)?(?:ceo|cfo|cio|cto|ciso|coo|cdo|cro|cmo|caio|exco|board|it|vp|svp|evp|head\s+of\s+[a-z\s&]+)(?:\s*[/&+]\s*(?:ceo|cfo|cio|cto|ciso|coo|cdo|cro|cmo|caio|exco|board|it))?\s*:\s*/i,
        ''
      )
      .trim();
  }
  return out;
}

const KNOWN_SOURCE_DISPLAY_NAMES: Record<string, string> = {
  'londonstockexchange.com': 'London Stock Exchange',
  'groupbyinc.com': 'GroupBy Inc',
  'reuters.com': 'Reuters',
  'bloomberg.com': 'Bloomberg',
  'ft.com': 'Financial Times',
  'wsj.com': 'Wall Street Journal',
  'cnbc.com': 'CNBC',
  'bbc.com': 'BBC News',
  'bbc.co.uk': 'BBC News',
  'zawya.com': 'Zawya',
  'arabnews.com': 'Arab News',
  'gulfnews.com': 'Gulf News',
  'khaleejtimes.com': 'Khaleej Times',
  'arabianbusiness.com': 'Arabian Business',
  'thenationalnews.com': 'The National',
  'forbesmiddleeast.com': 'Forbes Middle East',
  'forbes.com': 'Forbes',
  'techcrunch.com': 'TechCrunch',
  'prnewswire.com': 'PR Newswire',
  'businesswire.com': 'Business Wire',
  'globenewswire.com': 'GlobeNewswire',
  'sec.gov': 'SEC Filing',
  'tadawul.com.sa': 'Saudi Exchange',
  'saudiexchange.sa': 'Saudi Exchange',
  'adx.ae': 'ADX',
  'dfm.ae': 'DFM',
  'filings.xbrl.org': 'Annual Financial Filing',
  'xbrl.org': 'Annual Financial Filing',
  'data.fca.org.uk': 'FCA',
  'fca.org.uk': 'FCA',
  'outlookmiddleeast.com': 'Outlook Middle East',
  'paramountassure.com': 'Paramount Assure',
  'cxoinsightme.com': 'CXO Insight Middle East',
  'reveliolabs.com': 'Revelio Labs',
  'rsgroup.com': 'RS Group',
  'qatarenergy.qa': 'QatarEnergy',
  'nbf.ae': 'National Bank of Fujairah',
  'debswana.bw': 'Debswana',
  'namshi.com': 'Namshi',
  'kpmg.com': 'KPMG',
};

export function formatSourceDisplayName(rawSource?: string | null, sourceUrl?: string | null): string {
  const clean = cleanSlideText(rawSource);
  const candidateHost = (() => {
    const trimmed = clean.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(trimmed)) return trimmed;
    if (sourceUrl) {
      try {
        return new URL(sourceUrl).hostname.replace(/^www\./, '').toLowerCase();
      } catch {
        return '';
      }
    }
    return '';
  })();

  // If rawSource is itself a domain (e.g. "londonstockexchange.com", "groupbyinc.com"), normalize it
  const looksLikeDomain = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(clean);
  if (looksLikeDomain || !clean) {
    if (candidateHost) {
      if (KNOWN_SOURCE_DISPLAY_NAMES[candidateHost]) {
        return KNOWN_SOURCE_DISPLAY_NAMES[candidateHost];
      }
      if (/\.blob\.core\.windows\.net$/i.test(candidateHost) || /\.s3\.amazonaws\.com$/i.test(candidateHost)) {
        return 'Company Disclosure';
      }
      // Check parent domain match (handles multi-part TLDs like .org.uk, .co.uk, .gov.uk, .com.sa)
      const parts = candidateHost.split('.');
      const MULTI_PART_SECOND_LEVEL = new Set(['co', 'org', 'gov', 'ac', 'com', 'net', 'edu']);
      const isMultiPartTld =
        parts.length >= 3 &&
        parts[parts.length - 1].length === 2 &&
        MULTI_PART_SECOND_LEVEL.has(parts[parts.length - 2]);
      if (parts.length > 2) {
        const parent = isMultiPartTld ? parts.slice(-3).join('.') : parts.slice(-2).join('.');
        if (KNOWN_SOURCE_DISPLAY_NAMES[parent]) {
          return KNOWN_SOURCE_DISPLAY_NAMES[parent];
        }
      }
      const rootLabel = isMultiPartTld
        ? parts[parts.length - 3]
        : parts.length >= 2
          ? parts[parts.length - 2]
          : parts[0];
      return toTitleCase(rootLabel.replace(/[-_]+/g, ' '));
    }
  }

  return clean;
}

function isSourceBlockedForSlides(sourceName?: string | null, sourceUrl?: string | null): boolean {
  if (sourceUrl && isLowTrustOrDirectoryUrl(sourceUrl)) return true;
  const lower = `${sourceName || ''} ${sourceUrl || ''}`.toLowerCase();
  if (
    /\b(?:mangalore\s*mirror|mangaloremirror|women\s+we\s+admire|thewomenweadmire|the\s+official\s+board|theofficialboard|reg4tech|the\s+org|zoominfo|apollo\.io|rocketreach|lusha|owler|crunchbase|pitchbook|stockanalysis|humantic\.ai|humantic|seedops\.co|seedops)\b/.test(
      lower
    )
  ) {
    return true;
  }
  return false;
}

function parseApproximateYear(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const m = String(dateStr).match(/\b(20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function cleanSlideText(raw?: string | null): string {
  if (!raw) return '';
  return stripRolePrefix(
    stripHighlightMarkup(raw)
      // Remove inline brief citation numbers like [1], [2], [1][2]
      .replace(/\s*\[\d{1,2}\](?:\s*\[\d{1,2}\])*/g, '')
      // Remove markdown emphasis if any slipped in
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\s+([.,;:?!])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function extractInlineHighlights(raw?: string | null): string[] {
  if (!raw) return [];
  const matches: string[] = [];
  const re = /==([^=]+)==/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const cleaned = cleanSlideText(m[1]);
    if (cleaned.length >= 3) matches.push(cleaned);
  }
  return matches;
}

function extractCitationNumbers(raw?: string | null): number[] {
  if (!raw) return [];
  const nums: number[] = [];
  const re = /\[(\d{1,2})\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0) nums.push(n);
  }
  return Array.from(new Set(nums));
}

function resolveSourcesFromCitations(
  raw: string | undefined,
  sourcesDirectory: BriefSourceItem[]
): BriefSourceItem[] {
  const nums = extractCitationNumbers(raw);
  if (nums.length === 0 || sourcesDirectory.length === 0) return [];
  const byNum = new Map(sourcesDirectory.map((s) => [s.number, s]));
  return nums.map((n) => byNum.get(n)).filter((s): s is BriefSourceItem => Boolean(s));
}

function normalizeUrlForMatch(url?: string | null): string {
  if (!url) return '';
  return url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:www\.)?/, '')
    .replace(/\/+$/, '');
}

function findMatchingSourceItem(
  sourceName: string | undefined,
  sourceUrl: string | undefined,
  sourcesDirectory: BriefSourceItem[]
): BriefSourceItem | undefined {
  if (sourcesDirectory.length === 0) return undefined;
  if (sourceUrl) {
    const normTarget = normalizeUrlForMatch(sourceUrl);
    const byUrl = sourcesDirectory.find(
      (s) => s.url && normalizeUrlForMatch(s.url) === normTarget
    );
    if (byUrl) return byUrl;
  }
  if (sourceName) {
    const norm = sourceName.trim().toLowerCase();
    const byName = sourcesDirectory.find(
      (s) =>
        s.sourceName.toLowerCase() === norm ||
        s.sourceName.toLowerCase().includes(norm) ||
        norm.includes(s.sourceName.toLowerCase())
    );
    if (byName) return byName;
  }
  return undefined;
}

function formatCleanDate(raw?: string | null): string {
  const s = cleanSlideText(raw);
  if (!s || /^undated$/i.test(s)) return '';
  // ISO YYYY-MM-DD -> Mon YYYY (compact for slide cards)
  const isoFull = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoFull) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mIdx = Number(isoFull[2]) - 1;
    const mon = months[mIdx];
    return mon ? `${mon} ${isoFull[1]}` : isoFull[1];
  }
  const isoYm = /^(\d{4})-(\d{2})$/.exec(s);
  if (isoYm) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mIdx = Number(isoYm[2]) - 1;
    const mon = months[mIdx];
    return mon ? `${mon} ${isoYm[1]}` : isoYm[1];
  }
  // Normalize full or ALL-CAPS month names like "SEPTEMBER 2026" -> "Sep 2026"
  const monthYear = /^(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+(20\d{2})$/i.exec(s);
  if (monthYear) {
    const shortMon = monthYear[1].slice(0, 3);
    return `${shortMon.charAt(0).toUpperCase()}${shortMon.slice(1).toLowerCase()} ${monthYear[2]}`;
  }
  return s;
}

function extractDateFromText(text?: string | null): string {
  const s = cleanSlideText(text);
  if (!s) return '';
  const m = s.match(
    /\b((?:Q[1-4]|H[12]|9M|FY)\s*20(?:1\d|2\d)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20(?:1\d|2\d)|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20(?:1\d|2\d)|20(?:1\d|2\d))\b/i
  );
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

function shortenToLimit(text: string, maxChars: number, opts?: { ensureQuestion?: boolean }): string {
  let clean = cleanSlideText(text);
  if (!clean) return '';

  // Remove wrapping quotes if accidental (except verbatim quote path which uses trimQuoteVerbatim)
  if (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith('“') && clean.endsWith('”'))
  ) {
    clean = clean.slice(1, -1).trim();
  }

  if (opts?.ensureQuestion) {
    if (!clean.endsWith('?')) {
      clean = clean.replace(/[.!;:]+$/, '').trim() + '?';
    }
    // Prevent incomplete comparative questions like "How are you balancing X?" without a second side
    if (/\bbalancing\b/i.test(clean) && !/\b(?:with|and|against|versus|vs\.?)\b/i.test(clean)) {
      clean = clean.replace(/\bbalancing\b/i, 'pacing');
    }
  }

  if (clean.length <= maxChars) return clean;

  // Try first real sentence if it fits (never treat a decimal point like "AED 71.1B" or "10.5%" as sentence end!)
  const sentenceBreak = clean.match(/^(.+?(?:[!?]|(?<!\d)\.(?!\d)))(?:\s+|$)/);
  if (sentenceBreak && sentenceBreak[1].length >= Math.min(20, maxChars * 0.45) && sentenceBreak[1].length <= maxChars) {
    let candidate = sentenceBreak[1].trim();
    if (opts?.ensureQuestion && !candidate.endsWith('?')) {
      candidate = candidate.replace(/[.!;:]+$/, '').trim() + '?';
    }
    if (candidate.length <= maxChars) return candidate;
  }

  // Try cutting at clause delimiter (em-dash, semicolon, comma)
  const effectiveMax = opts?.ensureQuestion ? maxChars - 1 : maxChars;
  const slice = clean.slice(0, effectiveMax + 1);
  const lastSpace = slice.lastIndexOf(' ');
  let cut = lastSpace >= Math.floor(effectiveMax * 0.5) ? slice.slice(0, lastSpace) : clean.slice(0, effectiveMax);

  // Strip unclosed parenthetical fragments (e.g. "Scale Generative AI (Store")
  const openParens = (cut.match(/\(/g) || []).length;
  const closeParens = (cut.match(/\)/g) || []).length;
  if (openParens > closeParens) {
    const idx = cut.lastIndexOf('(');
    if (idx > 8) cut = cut.slice(0, idx);
  }

  // Strip split currency/decimal fragments (e.g. "reaching AED 71.", "up 7.") and trailing connectors/prepositions/dangling words
  const DANGLING_TAIL_RE =
    /\b(?:and|or|to|of|for|in|with|on|at|the|a|an|that|which|while|as|by|from|across|into|under|over|through|via|its|their|our|your|is|are|was|were|still|remain|ensuring|manual|employee|cost|multi-year|cross-regional|real-time|end-to-end|reducing|improving|enabling|building|scaling|managing|supporting|driving|delivering|creating|slowing|delaying|blocking|limiting|causing|affecting|impacting|consolidating|reaching|including|without|using|between|around|towards|against|about|onto|upon|per|new|key|core|high|low|rapid|global|digital|strategic|operational|technical|corporate|internal|external|best|legacy|current|currently|how|what|why|where|when|who|changed|maintain|ensure|focus|manage|need|must)\.?$/i;
  let prev = '';
  while (cut !== prev) {
    prev = cut;
    cut = cut
      .replace(/\s+(?:AED|USD|SAR|QAR|GBP|EUR|\$|£|€)\s*\d+(?:\.\d*)?\.?$/i, '')
      .replace(/\s+\d+\.$/, '')
      .replace(/[\s,;:\-–—&+/]+$/, '')
      .replace(DANGLING_TAIL_RE, '')
      .replace(/[\s,;:\-–—&+/]+$/, '')
      .trim();
  }

  if (opts?.ensureQuestion) {
    if (/\bbalancing\b/i.test(cut) && !/\b(?:with|and|against|versus|vs\.?)\b/i.test(cut)) {
      cut = cut.replace(/\bbalancing\b/i, 'pacing');
    }
    return `${cut.replace(/[.!?]+$/, '').trim()}?`;
  }
  return cut;
}

/**
 * Strictly verbatim quote trimmer: NEVER rewords inside quotation marks.
 * Cuts only at sentence or word boundary and adds "..." if truncated.
 */
export function trimQuoteVerbatim(rawQuote: string, maxChars: number = SLIDE_CHAR_LIMITS.quote): string {
  let clean = cleanSlideText(rawQuote);
  clean = clean.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;

  // Prefer complete leading sentence(s) that fit within maxChars
  const sentences = clean.split(/(?<=[.!?])\s+/);
  let acc = '';
  for (const sentence of sentences) {
    const next = acc ? `${acc} ${sentence}` : sentence;
    if (next.length <= maxChars) {
      acc = next;
    } else {
      break;
    }
  }
  if (acc.length >= 45) {
    return acc.trim();
  }

  // Otherwise cut verbatim at word boundary with ellipsis
  const budget = maxChars - 3;
  const slice = clean.slice(0, budget + 1);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = (lastSpace > 20 ? slice.slice(0, lastSpace) : clean.slice(0, budget))
    .replace(/[\s,;:\-–—]+$/, '')
    .trim();
  return `${cut}...`;
}

function splitIntoTwoLines(text: string, maxPerLine: number): [string, string] {
  const clean = cleanSlideText(text).replace(/[.]+$/, '').trim();
  if (!clean) return ['', ''];
  if (clean.length <= maxPerLine) {
    return [clean, ''];
  }

  // Prefer splitting near natural delimiters first
  const words = clean.split(/\s+/);
  let line1 = '';
  let splitIdx = 0;
  for (let i = 0; i < words.length; i += 1) {
    const candidate = line1 ? `${line1} ${words[i]}` : words[i];
    if (candidate.length <= maxPerLine) {
      line1 = candidate;
      splitIdx = i + 1;
    } else {
      break;
    }
  }

  if (!line1) {
    line1 = clean.slice(0, maxPerLine).trim();
    const rest = clean.slice(maxPerLine).trim();
    return [line1, shortenToLimit(rest, maxPerLine)];
  }

  const remaining = words.slice(splitIdx).join(' ').trim();
  const line2 = remaining ? shortenToLimit(remaining, maxPerLine) : '';
  return [line1, line2];
}

function pickVerbatimHighlight(text: string, preferredCandidates: string[] = []): string | undefined {
  if (!text) return undefined;
  const lower = text.toLowerCase();

  for (const cand of preferredCandidates) {
    const cleaned = cleanSlideText(cand);
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length >= 1 && words.length <= 4 && cleaned.length <= 36) {
      const idx = lower.indexOf(cleaned.toLowerCase());
      if (idx !== -1) {
        return text.slice(idx, idx + cleaned.length);
      }
    }
  }

  // Look for a strong metric+noun phrase (e.g. "42 regulated workloads", "up 14% YoY", "continuous compliance")
  const metricPhrase = text.match(/\b(?:\d[\d.,%+]*\s+[A-Za-z][A-Za-z0-9-]{2,}(?:\s+[A-Za-z][A-Za-z0-9-]{2,})?)/);
  if (metricPhrase && metricPhrase[0].length <= 34) {
    return metricPhrase[0];
  }

  // Otherwise pick a crisp 2-3 word content phrase
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 4) {
    const slice = words.slice(1, Math.min(4, words.length)).join(' ').replace(/[.,;:!?]+$/, '');
    if (slice.length >= 6 && slice.length <= 32 && text.includes(slice)) {
      return slice;
    }
  }

  return undefined;
}

// ============================================================================
// Firewall Context Builder
// ============================================================================

interface FirewallContext {
  doNotRaiseMatcher: DoNotRaiseMatcher;
  sellerTerms: string[];
  disallowedPeopleNames: string[];
  dealValuePatterns: RegExp[];
}

/**
 * Build two distinct, complete bullet lines (<= maxPerLine each) for Slide 6/7 boxes.
 * Prefers separate brief items or separate clauses over mid-sentence splitting.
 */
function buildTwoBulletLines(
  candidates: Array<string | undefined | null>,
  maxPerLine: number,
  fallbackPair: [string, string]
): [string, string] {
  const bullets: string[] = [];
  const seen = new Set<string>();

  const pushBullet = (raw: string) => {
    if (bullets.length >= 2) return;
    const cleaned = cleanSlideText(raw).replace(/^[•\-–—*]\s*/, '').replace(/[.]+$/, '').trim();
    if (cleaned.length < 8) return;
    const short = shortenToLimit(cleaned, maxPerLine);
    // Reject stubs reduced to 1-2 generic words after trimming (e.g. "Delivered")
    if (short.length < 12 || short.split(/\s+/).length < 2) return;
    const key = short.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 22);
    if (seen.has(key)) return;
    seen.add(key);
    bullets.push(short);
  };

  for (const cand of candidates) {
    if (bullets.length >= 2) break;
    if (!cand) continue;
    const cleaned = cleanSlideText(cand);
    if (!cleaned) continue;

    // Split on explicit sentence / semicolon / bullet boundaries first
    const parts = cleaned
      .split(/(?:\s*[;•]\s*|\.\s+|\s+—\s+)/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 8);

    if (parts.length >= 2) {
      for (const p of parts) {
        pushBullet(p);
        if (bullets.length >= 2) break;
      }
      continue;
    }

    // If a single clause contains "while ..." or "and ..." and is long, split into two complete clauses
    const whileSplit = cleaned.match(/^(.{12,55}?)\s+(?:while|whilst)\s+(.{10,})$/i);
    if (whileSplit && cleaned.length > maxPerLine) {
      pushBullet(whileSplit[1]);
      pushBullet(whileSplit[2].charAt(0).toUpperCase() + whileSplit[2].slice(1));
      continue;
    }

    pushBullet(cleaned);
  }

  if (bullets.length === 0) {
    return [
      shortenToLimit(fallbackPair[0], maxPerLine),
      shortenToLimit(fallbackPair[1], maxPerLine),
    ];
  }
  if (bullets.length === 1) {
    const secondFallback = shortenToLimit(fallbackPair[1] || fallbackPair[0], maxPerLine);
    const firstKey = bullets[0].toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 18);
    const secondKey = secondFallback.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 18);
    return [bullets[0], secondKey !== firstKey ? secondFallback : shortenToLimit(fallbackPair[0], maxPerLine)];
  }
  return [bullets[0], bullets[1]];
}

const GENERIC_PRODUCT_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'our', 'into', 'over',
  'cloud', 'data', 'platform', 'enterprise', 'digital', 'security', 'cybersecurity',
  'compliance', 'governance', 'automation', 'analytics', 'management', 'intelligence',
  'solution', 'solutions', 'service', 'services', 'system', 'systems', 'software',
  'technology', 'technologies', 'group', 'global', 'regional', 'advisory', 'consulting',
  'banking', 'financial', 'energy', 'government', 'public', 'sector', 'retail', 'network',
  'risk', 'audit', 'monitoring', 'control', 'controls', 'operations', 'workflow', 'workflows',
  'modern', 'unified', 'managed', 'native', 'hybrid', 'multi', 'sovereign', 'real', 'time',
  'support', 'delivery', 'integration', 'infrastructure', 'architecture', 'assessment',
  'review', 'pilot', 'program', 'programme', 'strategy', 'transformation', 'modernization',
  'modernisation', 'workloads', 'teams', 'customers', 'clients', 'leaders', 'executives',
]);

export function buildSellerBlockedTerms(sellerProfile: SellerProfile): string[] {
  const terms = new Set<string>();
  const company = (sellerProfile.companyName || '').trim();
  if (company.length >= 2) {
    terms.add(company);
    // Also add first distinctive brand token (e.g. "AegisCloud" from "AegisCloud MEIA")
    const firstWord = company.split(/\s+/)[0];
    if (firstWord && firstWord.length >= 4 && !GENERIC_PRODUCT_STOPWORDS.has(firstWord.toLowerCase())) {
      terms.add(firstWord);
    }
  }
  const website = (sellerProfile.website || '').trim();
  if (website) {
    try {
      const host = new URL(website.startsWith('http') ? website : `https://${website}`).hostname.replace(/^www\./, '');
      if (host.length >= 4) terms.add(host);
      const brandLabel = host.split('.')[0];
      if (brandLabel && brandLabel.length >= 4 && !GENERIC_PRODUCT_STOPWORDS.has(brandLabel.toLowerCase())) {
        terms.add(brandLabel);
      }
    } catch {
      // ignore invalid URL
    }
  }

  // Spec 18 Section 5 Never #8: also block distinctive seller product / brand names on Slides 4-7
  const productBlobs = [sellerProfile.productSpec, sellerProfile.servicesProvided]
    .filter((s): s is string => Boolean(s && s.trim()))
    .join(' ');
  if (productBlobs) {
    // 1. Mixed-case / CamelCase product names (e.g. "AegisGuard", "ShieldOps", "WhyLine", "FinWatch")
    const camelMatches = productBlobs.match(/\b[A-Z][a-z]+[A-Z][A-Za-z0-9]+\b/g) || [];
    for (const m of camelMatches) {
      if (m.length >= 5 && !GENERIC_PRODUCT_STOPWORDS.has(m.toLowerCase())) {
        terms.add(m);
      }
    }
    // 2. Quoted or trademarked product names (e.g. "SentinelIQ", "Aegis Cloud™")
    const tmMatches = productBlobs.match(/\b([A-Z][A-Za-z0-9-]{2,}(?:\s+[A-Z][A-Za-z0-9-]{2,})?)\s*[™®]/g) || [];
    for (const m of tmMatches) {
      const clean = m.replace(/[™®\s]+$/g, '').trim();
      if (clean.length >= 4 && !GENERIC_PRODUCT_STOPWORDS.has(clean.toLowerCase())) {
        terms.add(clean);
      }
    }
    // 3. Explicit "our product/platform <Name>" patterns
    const explicitProductRe = /\b(?:our|the)\s+(?:flagship\s+)?(?:product|platform|suite|engine|tool)\s+([A-Z][A-Za-z0-9-]+(?:\s+[A-Z][A-Za-z0-9-]+)?)/g;
    let pm: RegExpExecArray | null;
    while ((pm = explicitProductRe.exec(productBlobs)) !== null) {
      const prod = pm[1].trim();
      if (prod.length >= 4 && !GENERIC_PRODUCT_STOPWORDS.has(prod.toLowerCase())) {
        terms.add(prod);
      }
    }
  }

  return Array.from(terms);
}

function buildDisallowedPeopleNames(
  account: AccountRecord,
  allowedContactName?: string,
  allowedQuotedSpeakerName?: string
): string[] {
  const allowed = new Set<string>();
  for (const name of [allowedContactName, allowedQuotedSpeakerName]) {
    const clean = cleanSlideText(name).toLowerCase();
    if (clean && !clean.startsWith('[')) {
      allowed.add(clean);
      for (const part of clean.split(/\s+/)) {
        if (part.length >= 4) allowed.add(part);
      }
    }
  }

  const blocked = new Set<string>();
  const dms = account.brief?.decisionMakers || [];
  for (const dm of dms) {
    const rawName = cleanSlideText(dm.name);
    if (!rawName) continue;
    // Skip generic role placeholders like "Head of Cloud Risk"
    if (/^(?:head|vp|svp|chief|director|group|lead|manager|office)\b/i.test(rawName)) continue;
    const norm = rawName.toLowerCase();
    if (allowed.has(norm)) continue;

    // Strip honorifics like Dr., Mr., Ms.
    const stripped = rawName.replace(/^(?:Dr\.?|Mr\.?|Ms\.?|Mrs\.?|Eng\.?|H\.E\.?)\s+/i, '').trim();
    if (stripped.length >= 5 && !allowed.has(stripped.toLowerCase())) {
      blocked.add(stripped);
      if (rawName !== stripped) blocked.add(rawName);
    }
  }

  return Array.from(blocked);
}

function buildDealValuePatterns(account: AccountRecord): RegExp[] {
  const patterns: RegExp[] = [DEAL_VALUE_AND_PRICING_PATTERN];
  const dealVal = account.qualification?.dealValueUsd;
  if (dealVal && dealVal > 0) {
    const formatted = dealVal.toLocaleString('en-US');
    const kVal = Math.round(dealVal / 1000);
    patterns.push(new RegExp(`\\$${escapeRegExp(formatted)}\\b`, 'i'));
    patterns.push(new RegExp(`\\b${escapeRegExp(String(dealVal))}\\b`, 'i'));
    if (kVal >= 10) {
      patterns.push(new RegExp(`\\$${kVal}k\\b`, 'i'));
    }
  }
  return patterns;
}

function buildFirewallContext(
  account: AccountRecord,
  sellerProfile: SellerProfile,
  allowedContactName?: string,
  allowedQuotedSpeakerName?: string
): FirewallContext {
  return {
    doNotRaiseMatcher: buildAccountDoNotRaiseMatcher(account, sellerProfile.companyName),
    sellerTerms: buildSellerBlockedTerms(sellerProfile),
    disallowedPeopleNames: buildDisallowedPeopleNames(account, allowedContactName, allowedQuotedSpeakerName),
    dealValuePatterns: buildDealValuePatterns(account),
  };
}

function checkTextAgainstFirewall(
  text: string,
  fw: FirewallContext,
  opts: { blockSellerTerms: boolean; blockPeopleNames: boolean }
): string[] {
  const violations: string[] = [];
  if (!text) return violations;
  const clean = cleanSlideText(text);
  if (!clean) return violations;

  if (fw.doNotRaiseMatcher.matches(clean) || SENSITIVE_HARD_BLOCK_PATTERN.test(clean)) {
    violations.push('do_not_raise_or_sensitive');
  }
  if (EMAIL_PATTERN.test(clean) || PHONE_PATTERN.test(clean) || ENRICHMENT_VENDOR_PATTERN.test(clean)) {
    violations.push('pii_or_enrichment');
  }
  if (MEDDPICC_AND_QUAL_PATTERN.test(clean)) {
    violations.push('meddpicc_or_qualification');
  }
  if (fw.dealValuePatterns.some((re) => re.test(clean))) {
    violations.push('deal_value_or_pricing');
  }
  if (INTERNAL_JARGON_PATTERN.test(clean)) {
    violations.push('internal_jargon');
  }
  if (opts.blockSellerTerms) {
    for (const term of fw.sellerTerms) {
      if (new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i').test(clean)) {
        violations.push(`seller_term:${term}`);
        break;
      }
    }
  }
  if (opts.blockPeopleNames) {
    for (const name of fw.disallowedPeopleNames) {
      if (new RegExp(`\\b${escapeRegExp(name)}\\b`, 'i').test(clean)) {
        violations.push(`people_map_name:${name}`);
        break;
      }
    }
  }

  return violations;
}

function isBuyerSafe(
  text: string | undefined | null,
  fw: FirewallContext,
  opts: { blockSellerTerms?: boolean; blockPeopleNames?: boolean } = {}
): boolean {
  if (!text || !text.trim()) return false;
  const violations = checkTextAgainstFirewall(text, fw, {
    blockSellerTerms: opts.blockSellerTerms ?? true,
    blockPeopleNames: opts.blockPeopleNames ?? true,
  });
  return violations.length === 0;
}

function scrubDisallowedTokens(
  text: string,
  fw: FirewallContext,
  opts: { blockSellerTerms: boolean; blockPeopleNames: boolean }
): string {
  let out = cleanSlideText(text);
  out = out.replace(EMAIL_PATTERN, '').replace(PHONE_PATTERN, '').replace(ENRICHMENT_VENDOR_PATTERN, '');
  if (fw.doNotRaiseMatcher.matches(out)) {
    out = fw.doNotRaiseMatcher.stripMatchingSentences(out);
  }
  if (opts.blockSellerTerms) {
    for (const term of fw.sellerTerms) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(term)}\\b`, 'gi'), '');
    }
  }
  if (opts.blockPeopleNames) {
    for (const name of fw.disallowedPeopleNames) {
      out = out.replace(new RegExp(`\\b${escapeRegExp(name)}\\b`, 'gi'), '');
    }
  }
  return out
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([.,;:?!])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================================
// Step A: Slide Selection Helpers
// ============================================================================

function formatEmailToDisplayName(email?: string): string {
  const clean = (email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) return '';
  const local = clean.split('@')[0].replace(/\+.*$/, '');
  const parts = local
    .split(/[._-]+/)
    .map((p) => p.replace(/\d+$/, '').trim())
    .filter((p) => p.length >= 2);
  if (parts.length === 0) return '';
  return parts
    .slice(0, 3)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

function formatReadableToday(): string {
  try {
    return new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function deriveProofPointsFromSellerProfile(sellerProfile: SellerProfile): SellerProofPoint[] {
  const results: SellerProofPoint[] = [];
  const seen = new Set<string>();

  const pushPoint = (rawNum: string, rawLabel: string) => {
    if (results.length >= 4) return;
    const num = compactFactNumber(rawNum);
    const label = shortenToLimit(rawLabel, 50);
    if (!num || num.length > 10 || label.length < 8) return;
    const key = `${num.toLowerCase()}|${label.toLowerCase().slice(0, 18)}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ number: num, label });
  };

  const extractMetricPair = (text: string, labelOverride?: string): { num: string; label: string } | null => {
    const clean = cleanSlideText(text);
    if (!clean) return null;
    const patterns: Array<{ re: RegExp; fmt: (m: RegExpMatchArray) => string }> = [
      { re: /\b(\d{1,3}(?:\.\d+)?%)/, fmt: (m) => m[1] },
      { re: /\b(\d{1,3}\s*(?:hrs?|hours?))\b/i, fmt: (m) => m[1].replace(/\s*hours?/i, ' hrs').replace(/\s+/g, ' ') },
      { re: /\b(\d{1,3}\s*days?)\b/i, fmt: (m) => m[1].replace(/\s+/g, ' ') },
      { re: /\b(\d{1,3}\s*weeks?)\b/i, fmt: (m) => m[1].replace(/\s+/g, ' ') },
      { re: /(?:^|[\s(])((?:USD|AED|SAR|QAR|GBP|EUR|\$|£|€)\s?\d+(?:[.,]\d+)?\s?(?:[BMK]\+?|\s?(?:billion|million)))/i, fmt: (m) => compactFactNumber(m[1]) },
      { re: /\b(\d{1,3}(?:,\d{3})+\+?|\d{2,4}\+?)\s+(?:accounts?|workloads?|customers?|clients?|enterprises?|banks?|deployments?|integrations?|countries|markets|engineers?|specialists?)\b/i, fmt: (m) => m[1] },
    ];
    for (const { re, fmt } of patterns) {
      const m = clean.match(re);
      if (!m) continue;
      const num = fmt(m).trim();
      if (!num || num.length > 10) continue;
      const label = labelOverride ? shortenToLimit(labelOverride, 50) : shortenToLimit(clean, 50);
      return { num, label };
    }
    return null;
  };

  // 1. Customer wins (respecting confidentiality permission)
  for (const win of sellerProfile.wins || []) {
    if (results.length >= 4) break;
    const outcome = cleanSlideText(win.outcome);
    if (!outcome) continue;
    const customerLabel =
      win.permission === 'Public' && win.customer?.trim()
        ? `${outcome} (${win.customer.trim()})`
        : outcome;
    const pair = extractMetricPair(outcome, customerLabel);
    if (pair) pushPoint(pair.num, pair.label);
  }

  // 2. Quantified differentiators from whyCustomersPickUs
  for (const diff of sellerProfile.whyCustomersPickUs || []) {
    if (results.length >= 4) break;
    const pair = extractMetricPair(diff);
    if (pair) pushPoint(pair.num, pair.label);
  }

  // 3. Quantified proof from productSpec / servicesProvided / websiteSummary
  for (const blob of [sellerProfile.productSpec, sellerProfile.servicesProvided, sellerProfile.websiteSummary]) {
    if (results.length >= 4) break;
    if (!blob) continue;
    for (const sentence of blob.split(/(?<=[.!?])\s+/)) {
      if (results.length >= 4) break;
      const pair = extractMetricPair(sentence);
      if (pair) pushPoint(pair.num, pair.label);
    }
  }

  // 4. Regional / industry coverage counts if we already have at least 1 real seller proof point
  if (results.length > 0 && results.length < 4 && (sellerProfile.icpRegions || []).length >= 2) {
    const regions = sellerProfile.icpRegions.filter(Boolean);
    pushPoint(`${regions.length}+`, `Regional markets: ${regions.slice(0, 3).join(', ')}`);
  }
  if (results.length > 0 && results.length < 4 && (sellerProfile.icpIndustries || []).length >= 2) {
    const inds = sellerProfile.icpIndustries.filter(Boolean);
    pushPoint(`${inds.length}`, `Core verticals incl. ${inds[0]}`);
  }

  return results.slice(0, 4);
}

function resolvePrimaryContact(account: AccountRecord): { contactName: string; contactTitle: string } {
  const profile = account.brief?.personProfile;
  const rawName = cleanSlideText(profile?.name);
  const rawSubtitle = cleanSlideText(profile?.roleSubtitle);

  if (rawName && !rawName.startsWith('[')) {
    // Trim subtitle before location dot/company suffix to keep cover clean
    let shortTitle = rawSubtitle
      .split(/\s*[·|]\s*/)[0]
      .replace(new RegExp(`,?\\s*${escapeRegExp(account.name)}.*$`, 'i'), '')
      .trim();
    if (!shortTitle || shortTitle.startsWith('[')) {
      shortTitle = cleanSlideText(account.meetingPersona) || 'Executive Leadership';
    }
    return { contactName: rawName, contactTitle: shortTitle };
  }

  // Fallback to repIntake.attendees ("Name, Title" or "Name - Title")
  const attendees = cleanSlideText(account.repIntake?.attendees);
  if (attendees) {
    const first = attendees.split(/[;\n]+/)[0].trim();
    const parts = first.split(/\s*[,—–-]\s*/);
    if (parts.length >= 2 && parts[0].split(/\s+/).length >= 2) {
      return { contactName: parts[0].trim(), contactTitle: parts.slice(1).join(', ').trim() };
    }
    if (first.split(/\s+/).length >= 2 && !/^(?:group|chief|head|vp|director)/i.test(first)) {
      return { contactName: first, contactTitle: cleanSlideText(account.meetingPersona) || 'Executive Leadership' };
    }
  }

  // Fallback to named decision maker in brief (prefer matching meetingPersona)
  const personaLower = cleanSlideText(account.meetingPersona).toLowerCase();
  const namedDms = (account.brief?.decisionMakers || []).filter((dm) => {
    const n = cleanSlideText(dm.name);
    return (
      n.length >= 5 &&
      n.split(/\s+/).length >= 2 &&
      !/^(?:head|vp|svp|chief|director|group|lead|manager|office|not\s+public|unknown|target)\b/i.test(n)
    );
  });
  const matchingDm =
    namedDms.find((dm) => personaLower && cleanSlideText(dm.title).toLowerCase().includes(personaLower.split(/\s+/)[0])) ||
    namedDms[0];
  if (matchingDm) {
    return {
      contactName: cleanSlideText(matchingDm.name),
      contactTitle: cleanSlideText(matchingDm.title) || cleanSlideText(account.meetingPersona) || 'Executive Leadership',
    };
  }

  const cleanPersona = cleanSlideText(account.meetingPersona);
  return {
    contactName: cleanPersona || `${account.name} Leadership`,
    contactTitle: cleanPersona ? account.name : 'Executive Leadership',
  };
}

function resolveMeetingDate(account: AccountRecord): string {
  const raw = cleanSlideText(account.meetingDate);
  if (raw && !raw.startsWith('[')) {
    const withoutParens = raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (withoutParens) return withoutParens;
  }
  const intakeDate = extractDateFromText(account.repIntake?.meetingDateGoal);
  if (intakeDate) return intakeDate;
  return '';
}

function resolveMeetingLocation(account: AccountRecord): string {
  const raw = cleanSlideText(account.meetingDate);
  if (raw) {
    const paren = /\(([^)]+)\)/.exec(raw);
    if (paren && paren[1]?.trim()) {
      return paren[1].trim();
    }
  }
  return '';
}

function resolveFunctionLabel(account: AccountRecord, contactTitle: string): string {
  const candidate = cleanSlideText(contactTitle || account.meetingPersona);
  if (!candidate || candidate === '[Title]') return '';

  const lower = candidate.toLowerCase();
  if (/(ciso|security|cyber|infosec|cloud risk)/i.test(lower)) return 'Cybersecurity & Cloud Risk';
  if (/(cio|information officer|it\b|infrastructure|technology)/i.test(lower)) return 'Technology & Infrastructure';
  if (/(cto|engineering|platform|architecture|cloud)/i.test(lower)) return 'Engineering & Platform';
  if (/(chief ai|ai\b|data|analytics|machine learning)/i.test(lower)) return 'Data & AI';
  if (/(cfo|finance|financial|treasury)/i.test(lower)) return 'Finance & Risk';
  if (/(coo|operations|supply chain|procurement)/i.test(lower)) return 'Operations';
  if (/(digital|transformation|innovation|product)/i.test(lower)) return 'Digital & Transformation';
  if (/(commercial|revenue|sales|growth|marketing)/i.test(lower)) return 'Commercial & Growth';

  // Use concise trimmed title (strip "Group", parentheticals, and length > 28)
  const stripped = candidate
    .replace(/\([^)]*\)/g, '')
    .replace(/^(?:group|chief|sv?p|vp|head\s+of|director\s+of)\s+/i, '')
    .replace(/\s+officer$/i, '')
    .trim();
  return shortenToLimit(stripped || candidate, 28);
}

function extractCompactMetricFromEvent(text: string): { number: string; line: string } | null {
  const clean = cleanSlideText(text);
  // Skip monetary thresholds that look like PO/deal amounts
  if (/\b(?:po|pilot|threshold|co-?sign|pricing)\b/i.test(clean)) return null;

  const patterns: Array<{ re: RegExp; format: (m: RegExpMatchArray) => string }> = [
    // Currency/scale metrics e.g. "$12.4B", "AED 4.5B", "EUR 2.1M", "SAR 18B"
    {
      re: /(?:^|[\s(])((?:USD|AED|SAR|QAR|GBP|EUR|\$|£|€)\s?\d+(?:[.,]\d+)?\s?(?:[BMK]\+?|\s?(?:billion|million)))(?=$|[\s.,;:)!?])/i,
      format: (m) =>
        m[1]
          .replace(/\s*billion/i, 'B')
          .replace(/\s*million/i, 'M')
          .replace(/\s+/g, ''),
    },
    // Percentage change e.g. "up 14% YoY", "+14%", "24%"
    {
      re: /(?:^|[\s(])(?:(up|down|by)\s+)?([+-]?\d+(?:\.\d+)?%)(?=$|[\s.,;:)!?])/i,
      format: (m) =>
        m[1] && /^up$/i.test(m[1]) && !m[2].startsWith('+') ? `+${m[2]}` : m[2],
    },
    // Multi-digit operational counts e.g. "42 regulated ADGM digital wealth workloads", "18,000+ employees", "300+ specialists"
    {
      re: /(?:^|[\s(])(\d{1,3}(?:,\d{3})+\+?|\d+(?:\.\d+)?[BMK]\+?|\d{2,4}\+?)\s+(?:regulated|new|active|cloud|digital|enterprise|regional|global|fashion|retail|core|commercial|stores|branches|countries|markets|workloads|employees|staff|people|engineers|specialists|experts|brands|customers|clients|facilities|assets|plants|sites|projects|accounts|substations?|mtpa|gw|mw)\b/i,
      format: (m) => m[1],
    },
    // Scale with explicit million/billion unit e.g. "2.3 million customers"
    {
      re: /(?:^|[\s(])(\d+(?:\.\d+)?\s*(?:billion|million|thousand))\s+(?:customers?|clients?|users?|transactions?|barrels?|tonnes?|passengers?|sq\s*ft)/i,
      format: (m) => compactFactNumber(m[1]),
    },
  ];

  for (const { re, format } of patterns) {
    const match = clean.match(re);
    if (!match) continue;
    const num = compactFactNumber(format(match).trim());
    if (!num || num.length > SLIDE_CHAR_LIMITS.factTileNumber) continue;
    // Skip bare years here (handled separately for milestone rollouts only when needed)
    if (/^20\d{2}$/.test(num)) continue;
    const line = shortenToLimit(clean, SLIDE_CHAR_LIMITS.factTileLine);
    return { number: num, line };
  }
  return null;
}

function compactFactNumber(raw: string): string {
  const clean = cleanSlideText(raw)
    .replace(/\b(\d+(?:[.,]\d+)?)\s*billions?\b/gi, '$1B')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*millions?\b/gi, '$1M')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*thousands?\b/gi, '$1K')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*bn\b/gi, '$1B')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*mn\b/gi, '$1M')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*percent\b/gi, '$1%')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= SLIDE_CHAR_LIMITS.factTileNumber) return clean;
  // Compact currency + space (e.g. "AED 71.1B" -> "AED71.1B" only if needed to preserve the B/M unit)
  const tight = clean.replace(/^(AED|USD|SAR|QAR|GBP|EUR)\s+/i, '$1');
  if (tight.length <= SLIDE_CHAR_LIMITS.factTileNumber) return tight;
  return shortenToLimit(tight, SLIDE_CHAR_LIMITS.factTileNumber);
}

function selectSlide4FactTiles(
  account: AccountRecord,
  fw: FirewallContext,
  sourcesDirectory: BriefSourceItem[]
): { tiles: MeetingSlideFactTile[]; urls: string[]; fingerprints: string[] } {
  const tiles: MeetingSlideFactTile[] = [];
  const urls: string[] = [];
  const fingerprints: string[] = [];
  const seenNumbers = new Set<string>();
  const seenMetricConcepts = new Set<string>();
  const brief = account.brief;

  const isDuplicateConcept = (num: string, line: string): boolean => {
    const key = num.toLowerCase().replace(/\s+/g, '');
    if (seenNumbers.has(key)) return true;
    // Prevent repeating the exact same figure or metric (e.g. "H1 2026 Revenue (up 10% YoY)" + "10% H1 2026 Revenue Growth")
    const normLine = line.toLowerCase();
    for (const existing of tiles) {
      const combinedExisting = `${existing.number} ${existing.line}`.toLowerCase();
      if (combinedExisting.includes(key) && /\d/.test(key)) return true;
      // Same period + same core metric word (e.g., both "h1 2026" and "revenue")
      const periodA = extractDateFromText(line).toLowerCase();
      const periodB = extractDateFromText(existing.line).toLowerCase();
      if (
        periodA &&
        periodA === periodB &&
        /\brevenue\b/.test(normLine) &&
        /\brevenue\b/.test(existing.line.toLowerCase())
      ) {
        return true;
      }
    }
    const concept = normLine.replace(/[^a-z]+/g, ' ').trim().slice(0, 24);
    if (concept.length >= 10 && seenMetricConcepts.has(concept)) return true;
    return false;
  };

  const registerTile = (
    shortNum: string,
    shortLine: string,
    sourceName: string,
    date: string,
    sourceUrl?: string
  ) => {
    seenNumbers.add(shortNum.toLowerCase().replace(/\s+/g, ''));
    const concept = shortLine.toLowerCase().replace(/[^a-z]+/g, ' ').trim().slice(0, 24);
    if (concept.length >= 10) seenMetricConcepts.add(concept);
    fingerprints.push(`${shortNum} ${shortLine}`.toLowerCase());
    tiles.push({
      number: shortNum,
      line: shortLine,
      source: formatSourceDisplayName(sourceName, sourceUrl),
      date,
      ...(sourceUrl ? { sourceUrl } : {}),
    });
    if (sourceUrl) urls.push(sourceUrl);
  };

  // 1. Primary source: brief.accountAtAGlance.kpiTiles (Known-only with verified source + date — NEVER stamp brief.generatedAt!)
  for (const kpi of brief?.accountAtAGlance?.kpiTiles || []) {
    if (tiles.length >= 3) break;
    if (kpi.claimLabel !== 'Known') continue;
    const num = cleanSlideText(kpi.value);
    const line = cleanSlideText(kpi.label);
    if (!num || !line) continue;
    if (!isBuyerSafe(`${num} ${line}`, fw)) continue;

    const matchedSrc = findMatchingSourceItem(kpi.sourceName, kpi.sourceUrl, sourcesDirectory);
    const sourceUrl = kpi.sourceUrl || matchedSrc?.url;
    if (isSourceBlockedForSlides(kpi.sourceName || matchedSrc?.sourceName, sourceUrl)) continue;
    const sourceName = formatSourceDisplayName(kpi.sourceName || matchedSrc?.sourceName, sourceUrl);
    const date =
      formatCleanDate(matchedSrc?.publishedDate) ||
      extractDateFromText(`${kpi.sourceName || ''} ${kpi.label || ''}`) ||
      extractDateFromText(brief.fastFacts?.fiscalYearSummary);

    if (!sourceName || !date || /^undated$/i.test(date)) continue;

    const shortNum = compactFactNumber(num);
    const shortLine = shortenToLimit(line, SLIDE_CHAR_LIMITS.factTileLine);
    if (isDuplicateConcept(shortNum, shortLine)) continue;

    registerTile(shortNum, shortLine, sourceName, date, sourceUrl);
  }

  // 2. Secondary Known-only quantitative metrics from yearTimeline (never Assumed/Hypothesis/Seller says)
  if (tiles.length < 3) {
    for (const item of brief?.yearTimeline || []) {
      if (tiles.length >= 3) break;
      if (item.label !== 'Known') continue;
      const date = formatCleanDate(item.date);
      const cited = resolveSourcesFromCitations(item.event, sourcesDirectory)[0];
      const matched = findMatchingSourceItem(item.sourceName, item.sourceUrl, sourcesDirectory) || cited;
      const sourceUrl = item.sourceUrl || matched?.url;
      if (isSourceBlockedForSlides(item.sourceName || matched?.sourceName, sourceUrl)) continue;
      const sourceName = formatSourceDisplayName(item.sourceName || matched?.sourceName, sourceUrl);
      if (!date || !sourceName) continue;
      if (!isBuyerSafe(item.event, fw)) continue;

      const extracted = extractCompactMetricFromEvent(item.event);
      if (!extracted) continue;
      if (isDuplicateConcept(extracted.number, extracted.line)) continue;

      registerTile(extracted.number, extracted.line, sourceName, date, sourceUrl);
    }
  }

  // 3. Tertiary Known-only quantitative metrics from non-doNotMention public signals
  if (tiles.length < 3) {
    for (const sig of account.signals || []) {
      if (tiles.length >= 3) break;
      if (sig.label !== 'Known' || sig.doNotMention || sig.origin === 'seller_note') continue;
      if (isSourceBlockedForSlides(sig.sourceName, sig.sourceUrl)) continue;
      const date = formatCleanDate(sig.publishedDate) || extractDateFromText(`${sig.title} ${sig.summary}`);
      const sourceName = formatSourceDisplayName(sig.sourceName, sig.sourceUrl);
      if (!date || !sourceName) continue;
      const text = `${sig.title}. ${sig.summary}`;
      if (!isBuyerSafe(text, fw)) continue;

      const extracted = extractCompactMetricFromEvent(sig.summary || sig.title);
      if (!extracted) continue;
      if (isDuplicateConcept(extracted.number, extracted.line)) continue;

      registerTile(extracted.number, extracted.line, sourceName, date, sig.sourceUrl);
    }
  }

  // 4. Quaternary Known-only quantitative metrics from brief.fiveAnswers & brief.sections (only with verified source + date)
  if (tiles.length < 3) {
    for (const ans of brief?.fiveAnswers || []) {
      if (tiles.length >= 3) break;
      if (ans.label !== 'Known') continue;
      const cited = resolveSourcesFromCitations(ans.answer, sourcesDirectory)[0];
      const matched = findMatchingSourceItem(ans.sourceName, ans.sourceUrl, sourcesDirectory) || cited;
      const sourceUrl = ans.sourceUrl || matched?.url;
      if (isSourceBlockedForSlides(ans.sourceName || matched?.sourceName, sourceUrl)) continue;
      const sourceName = formatSourceDisplayName(ans.sourceName || matched?.sourceName, sourceUrl);
      const date = formatCleanDate(matched?.publishedDate) || extractDateFromText(ans.answer);
      if (!date || !sourceName || !isBuyerSafe(ans.answer, fw)) continue;
      const extracted = extractCompactMetricFromEvent(ans.answer);
      if (!extracted || isDuplicateConcept(extracted.number, extracted.line)) continue;
      registerTile(extracted.number, extracted.line, sourceName, date, sourceUrl);
    }
  }

  if (tiles.length < 3) {
    for (const sec of (brief?.sections || []).filter((s) => s.number === 5)) {
      if (tiles.length >= 3) break;
      for (const cl of sec.claims || []) {
        if (tiles.length >= 3) break;
        if (cl.label !== 'Known') continue;
        const cited = resolveSourcesFromCitations(cl.text, sourcesDirectory)[0];
        const matched = findMatchingSourceItem(cl.sourceName, cl.sourceUrl, sourcesDirectory) || cited;
        const sourceUrl = cl.sourceUrl || matched?.url;
        if (isSourceBlockedForSlides(cl.sourceName || matched?.sourceName, sourceUrl)) continue;
        const sourceName = formatSourceDisplayName(cl.sourceName || matched?.sourceName, sourceUrl);
        const date = formatCleanDate(cl.sourceDate || matched?.publishedDate) || extractDateFromText(cl.text);
        if (!date || !sourceName || !isBuyerSafe(cl.text, fw)) continue;
        const extracted = extractCompactMetricFromEvent(cl.text);
        if (!extracted || isDuplicateConcept(extracted.number, extracted.line)) continue;
        registerTile(extracted.number, extracted.line, sourceName, date, sourceUrl);
      }
    }
  }

  // 5. Sourced fastFacts employee count / fiscal year scale (only when backed by a non-blocked primary source with date)
  if (tiles.length < 3 && brief?.fastFacts?.employeeCount) {
    const primarySrc = sourcesDirectory.find(
      (s) =>
        !isSourceBlockedForSlides(s.sourceName, s.url) &&
        formatCleanDate(s.publishedDate) &&
        (!account.domain || (s.url || '').toLowerCase().includes(account.domain.toLowerCase()) || s.sourceType === 'Company release' || s.sourceType === 'Official / Registry')
    );
    const empMatch = brief.fastFacts.employeeCount.match(/(\d{1,3}(?:,\d{3})+\+?|\d{3,6}\+?)/);
    if (primarySrc && empMatch) {
      const num = compactFactNumber(empMatch[1]);
      const locSuffix = brief.fastFacts.headquarters ? `, ${brief.fastFacts.headquarters.split(',')[0]}` : '';
      const line = shortenToLimit(`Employees${account.industry ? `. ${account.industry}` : ''}${locSuffix}`, SLIDE_CHAR_LIMITS.factTileLine);
      const date = formatCleanDate(primarySrc.publishedDate);
      if (num && date && isBuyerSafe(`${num} ${line}`, fw) && !isDuplicateConcept(num, line)) {
        registerTile(num, line, primarySrc.sourceName, date, primarySrc.url);
      }
    }
  }

  return { tiles, urls: Array.from(new Set(urls)), fingerprints };
}

function selectStatedPriority(
  account: AccountRecord,
  fw: FirewallContext,
  sourcesDirectory: BriefSourceItem[]
): { text: string; highlight?: string; source: string; urls: string[] } {
  const brief = account.brief;
  const currentYear = new Date().getFullYear();

  interface PriorityCandidate {
    raw: string;
    short: string;
    highlights: string[];
    srcName: string;
    date: string;
    urls: string[];
    score: number;
  }

  const candidates: PriorityCandidate[] = [];

  const pushCandidate = (
    raw: string | undefined,
    srcNameRaw: string | undefined,
    srcUrl: string | undefined,
    dateRaw: string | undefined,
    baseScore: number
  ) => {
    if (!raw || !isBuyerSafe(raw, fw)) return;
    if (isSourceBlockedForSlides(srcNameRaw, srcUrl)) return;
    const short = shortenToLimit(raw, SLIDE_CHAR_LIMITS.statedPriority);
    if (short.length < 14) return;
    const srcName = formatSourceDisplayName(srcNameRaw, srcUrl) || 'Public Company Disclosures';
    const date = formatCleanDate(dateRaw) || extractDateFromText(raw);
    const yr = parseApproximateYear(date);
    let score = baseScore;
    // Prefer recent sources (within 2 years) over older vendor press releases
    if (yr && yr >= currentYear - 1) score += 25;
    else if (yr && yr < currentYear - 1) score -= 20;
    if (date) score += 10;
    // Prefer company/annual-report/official sources over third-party vendor case studies
    if (srcUrl && account.domain && srcUrl.toLowerCase().includes(account.domain.toLowerCase())) {
      score += 18;
    }
    if (/annual\s+report|strategic\s+report|investor|filing|exchange|results/i.test(`${srcName} ${srcUrl || ''}`)) {
      score += 12;
    }
    candidates.push({
      raw,
      short,
      highlights: extractInlineHighlights(raw),
      srcName,
      date,
      urls: srcUrl ? [srcUrl] : [],
      score,
    });
  };

  // 1. Known companyGoals from mappingRows (evaluate ALL rows so fresher corporate goals beat stale vendor PR)
  for (const row of brief?.mappingRows || []) {
    if (row.goalLabel !== 'Known') continue;
    const cited = resolveSourcesFromCitations(row.companyGoal, sourcesDirectory).filter(
      (s) => !isSourceBlockedForSlides(s.sourceName, s.url)
    );
    const primarySrc = cited[0];
    pushCandidate(
      row.companyGoal,
      primarySrc?.sourceName,
      primarySrc?.url,
      primarySrc?.publishedDate,
      50
    );
  }

  // 2. pointOfView.whatTheyWant (when buyer-safe & seller-free)
  if (brief?.pointOfView?.whatTheyWant) {
    const cited = resolveSourcesFromCitations(brief.pointOfView.whatTheyWant, sourcesDirectory).filter(
      (s) => !isSourceBlockedForSlides(s.sourceName, s.url)
    );
    const primarySrc = cited[0];
    pushCandidate(
      brief.pointOfView.whatTheyWant,
      primarySrc?.sourceName,
      primarySrc?.url,
      primarySrc?.publishedDate,
      45
    );
  }

  // 3. Known fiveAnswers ("What do the leaders want?")
  const leaderAnswer = (brief?.fiveAnswers || []).find(
    (a) => a.label === 'Known' && /leader|want|priorit/i.test(a.question)
  );
  if (leaderAnswer) {
    const matched = findMatchingSourceItem(leaderAnswer.sourceName, leaderAnswer.sourceUrl, sourcesDirectory);
    pushCandidate(
      leaderAnswer.answer,
      leaderAnswer.sourceName || matched?.sourceName,
      leaderAnswer.sourceUrl || matched?.url,
      matched?.publishedDate,
      42
    );
  }

  // 4. Known dated executive quote
  for (const q of brief?.accountAtAGlance?.datedExecutiveQuotes || []) {
    if (q.label !== 'Known') continue;
    pushCandidate(q.quote, q.sourceName, q.sourceUrl, q.date, 38);
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    return {
      text: best.short,
      highlight: pickVerbatimHighlight(best.short, best.highlights),
      source: `Source: ${best.srcName}${best.date ? `, ${best.date}` : ''}`,
      urls: Array.from(new Set(best.urls)),
    };
  }

  // 5. Safe neutral fallback (never stamp brief.generatedAt)
  const fallback = shortenToLimit(
    `Executing ${account.name}'s stated strategic and operational priorities`,
    SLIDE_CHAR_LIMITS.statedPriority
  );
  const src0 = sourcesDirectory.find((s) => !isSourceBlockedForSlides(s.sourceName, s.url));
  const src0Date = formatCleanDate(src0?.publishedDate);
  return {
    text: fallback,
    highlight: pickVerbatimHighlight(fallback),
    source: src0
      ? `Source: ${formatSourceDisplayName(src0.sourceName, src0.url)}${src0Date ? `, ${src0Date}` : ''}`
      : 'Source: Public company disclosures',
    urls: src0?.url ? [src0.url] : [],
  };
}

function parseSpeakerAndTitle(speakerAndContext: string, fallbackTitle: string): {
  speakerName: string;
  speakerTitle: string;
} {
  const clean = cleanSlideText(speakerAndContext);
  if (!clean) return { speakerName: 'Executive Leadership', speakerTitle: fallbackTitle };

  // Patterns like "Name, Title" or "Name (Title)" or "Name — Title"
  const parenMatch = /^([^()]+)\(([^()]+)\)/.exec(clean);
  if (parenMatch) {
    return {
      speakerName: parenMatch[1].replace(/[,\-–—]+$/, '').trim(),
      speakerTitle: parenMatch[2].trim(),
    };
  }
  const sepParts = clean.split(/\s*(?:,|—|–|\s-\s|·)\s*/);
  if (sepParts.length >= 2) {
    return {
      speakerName: sepParts[0].trim(),
      speakerTitle: sepParts[1].trim(),
    };
  }
  return { speakerName: clean, speakerTitle: fallbackTitle };
}

function selectSlide5Quote(
  account: AccountRecord,
  fwBase: FirewallContext,
  contactName: string,
  contactTitle: string,
  sourcesDirectory: BriefSourceItem[]
): { quote?: MeetingSlideQuote; urls: string[] } {
  const brief = account.brief;

  // Candidate 1: brief.accountAtAGlance.datedExecutiveQuotes (Known only)
  for (const dq of brief?.accountAtAGlance?.datedExecutiveQuotes || []) {
    if (dq.label !== 'Known') continue;
    const rawQuote = dq.quote || '';
    const trimmed = trimQuoteVerbatim(rawQuote, SLIDE_CHAR_LIMITS.quote);
    if (!trimmed || trimmed.length < 18) continue;

    // Note: quoted executive is allowed by Section 5 Rule 5 ("other than the contact and the quoted executive")
    if (!isBuyerSafe(trimmed, fwBase, { blockSellerTerms: true, blockPeopleNames: false })) continue;

    const { speakerName, speakerTitle } = parseSpeakerAndTitle(dq.speakerAndContext, 'Executive');
    const matched = findMatchingSourceItem(dq.sourceName, dq.sourceUrl, sourcesDirectory);
    const sourceUrl = dq.sourceUrl || matched?.url;
    if (isSourceBlockedForSlides(dq.sourceName || matched?.sourceName, sourceUrl)) continue;
    const source = formatSourceDisplayName(dq.sourceName || matched?.sourceName, sourceUrl);
    const date = formatCleanDate(dq.date || matched?.publishedDate) || extractDateFromText(dq.speakerAndContext);
    if (!source || !date) continue;

    return {
      quote: {
        text: trimmed,
        highlight: pickVerbatimHighlight(trimmed, extractInlineHighlights(rawQuote)),
        speakerName,
        speakerTitle,
        source,
        date,
        ...(sourceUrl ? { sourceUrl } : {}),
      },
      urls: sourceUrl ? [sourceUrl] : [],
    };
  }

  // Candidate 2: brief.personProfile.inTheirOwnWords (must have explicit public source + date and Known backing)
  const pp = brief?.personProfile;
  if (pp?.inTheirOwnWords && pp.inTheirOwnWordsSource) {
    const rawQuote = pp.inTheirOwnWords;
    const trimmed = trimQuoteVerbatim(rawQuote, SLIDE_CHAR_LIMITS.quote);
    if (trimmed && trimmed.length >= 18 && isBuyerSafe(trimmed, fwBase, { blockSellerTerms: true, blockPeopleNames: false })) {
      const cited = resolveSourcesFromCitations(rawQuote, sourcesDirectory).filter(
        (s) => !isSourceBlockedForSlides(s.sourceName, s.url)
      );
      const rawSrc = cleanSlideText(pp.inTheirOwnWordsSource);
      const extractedDate =
        extractDateFromText(rawSrc) ||
        formatCleanDate(cited[0]?.publishedDate);
      const cleanSrcName = formatSourceDisplayName(
        rawSrc
          .replace(/\([^)]*\)/g, '')
          .split(/\s*&\s*/)[0]
          .trim() || cited[0]?.sourceName || '',
        cited[0]?.url
      );

      // Must have a real, non-directory source and date to satisfy Section 5 Always Rule 1 & 4
      if (
        cleanSrcName &&
        !isSourceBlockedForSlides(cleanSrcName, cited[0]?.url) &&
        extractedDate &&
        !/^undated$/i.test(extractedDate)
      ) {
        const speakerName = cleanSlideText(pp.name) || (contactName.startsWith('[') ? 'Executive Leader' : contactName);
        const speakerTitle = contactTitle.startsWith('[')
          ? cleanSlideText(account.meetingPersona) || 'Executive Leader'
          : contactTitle;
        const urls = cited.map((c) => c.url).filter(Boolean);
        return {
          quote: {
            text: trimmed,
            highlight: pickVerbatimHighlight(trimmed, extractInlineHighlights(rawQuote)),
            speakerName,
            speakerTitle,
            source: cleanSrcName,
            date: extractedDate,
            ...(urls[0] ? { sourceUrl: urls[0] } : {}),
          },
          urls,
        };
      }
    }
  }

  return { quote: undefined, urls: [] };
}

function selectSlide5Events(
  account: AccountRecord,
  fw: FirewallContext,
  sourcesDirectory: BriefSourceItem[],
  maxEvents: number,
  slide4Fingerprints: string[] = []
): { events: MeetingSlideEvent[]; urls: string[] } {
  const candidates: Array<{ event: MeetingSlideEvent; priority: number }> = [];
  const seenKeys = new Set<string>();

  const overlapsSlide4 = (text: string): boolean => {
    const lower = text.toLowerCase();
    const evPeriod = extractDateFromText(text).toLowerCase();
    const evIsFinancial = /\b(?:results?|assets?|revenue|profit|earnings|income|growth)\b/i.test(lower);
    const evNumbers = (lower.match(/\b\d{2,4}(?:\.\d+)?/g) || []).map((n) => n.split('.')[0]);

    for (const fp of slide4Fingerprints) {
      const fpPeriod = extractDateFromText(fp).toLowerCase();
      const fpIsFinancial = /\b(?:results?|assets?|revenue|profit|earnings|income|growth)\b/i.test(fp);
      // Same fiscal period financial results (e.g. both "9m 2026" results / assets / profit)
      if (evPeriod && fpPeriod && evPeriod === fpPeriod && evIsFinancial && fpIsFinancial) {
        return true;
      }
      // Same headline figure (e.g. AED 71.1B vs AED 71B)
      if (evNumbers.length > 0 && evNumbers.some((n) => new RegExp(`\\b${n}(?:\\.\\d+)?\\b`).test(fp))) {
        return true;
      }
      const tokens = fp.split(/\s+/).filter((t) => t.length >= 4 || /\d/.test(t));
      const matchedTokens = tokens.filter((t) => lower.includes(t));
      if (matchedTokens.length >= 2 && matchedTokens.some((t) => /\d/.test(t))) {
        return true;
      }
    }
    return false;
  };

  const pushCandidate = (
    dateRaw: string | undefined,
    textRaw: string | undefined,
    sourceNameRaw: string | undefined,
    sourceUrl: string | undefined,
    sourceType: string | undefined,
    priority: number
  ) => {
    if (isSourceBlockedForSlides(sourceNameRaw, sourceUrl)) return;
    const date = formatCleanDate(dateRaw);
    const source = formatSourceDisplayName(sourceNameRaw, sourceUrl);
    if (!date || !source || !textRaw) return;
    if (!isBuyerSafe(textRaw, fw)) return;

    // Never turn a job advert into a completed hire ("hired a Head of Cloud" -> "Hiring a Head of Cloud")
    let adjustedText = textRaw;
    const isJobAd =
      sourceType === 'Job advert' ||
      Boolean(sourceUrl && /\/(?:jobs?|careers?|vacanc|openings?)\b/i.test(sourceUrl));
    if (isJobAd) {
      adjustedText = adjustedText.replace(/\bhired\s+(a|an)\b/gi, 'hiring $1');
    }

    const shortText = shortenToLimit(adjustedText, SLIDE_CHAR_LIMITS.eventLine);
    if (shortText.length < 12) return;
    const dedupKey = shortText.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 32);
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);

    // Heavily deprioritize events that repeat a Slide 4 metric so Slide 5 brings fresh developments (e.g. exec appointments)
    const dupPenalty = overlapsSlide4(shortText) ? -6 : 0;

    candidates.push({
      priority: priority + dupPenalty,
      event: {
        date,
        text: shortText,
        highlight: pickVerbatimHighlight(shortText, extractInlineHighlights(adjustedText)),
        source,
        ...(sourceUrl ? { sourceUrl } : {}),
      },
    });
  };

  // 1. Known yearTimeline items
  for (const item of account.brief?.yearTimeline || []) {
    if (item.label !== 'Known') continue;
    const cited = resolveSourcesFromCitations(item.event, sourcesDirectory)[0];
    const matched = findMatchingSourceItem(item.sourceName, item.sourceUrl, sourcesDirectory) || cited;
    const resolvedDate =
      formatCleanDate(item.date) ||
      formatCleanDate(matched?.publishedDate) ||
      extractDateFromText(item.event);
    pushCandidate(
      resolvedDate,
      item.event,
      item.sourceName || matched?.sourceName,
      item.sourceUrl || matched?.url,
      item.sourceType || matched?.sourceType,
      item.isMajor ? 4 : 3
    );
  }

  // 2. Known non-doNotMention public signals
  for (const sig of account.signals || []) {
    if (sig.label !== 'Known' || sig.doNotMention || sig.origin === 'seller_note') continue;
    const resolvedDate = formatCleanDate(sig.publishedDate) || extractDateFromText(`${sig.title} ${sig.summary}`);
    pushCandidate(resolvedDate, sig.title, sig.sourceName, sig.sourceUrl, sig.sourceType, 2);
  }

  // 3. Known dated claims from brief.sections (Spec 18: Section 4 events only, when timeline + signals had < maxEvents)
  if (candidates.length < maxEvents) {
    for (const sec of (account.brief?.sections || []).filter((s) => s.number === 4)) {
      for (const cl of sec.claims || []) {
        if (cl.label !== 'Known') continue;
        const cited = resolveSourcesFromCitations(cl.text, sourcesDirectory)[0];
        const matched = findMatchingSourceItem(cl.sourceName, cl.sourceUrl, sourcesDirectory) || cited;
        const resolvedDate =
          formatCleanDate(cl.sourceDate) ||
          formatCleanDate(matched?.publishedDate) ||
          extractDateFromText(cl.text);
        pushCandidate(
          resolvedDate,
          cl.text,
          cl.sourceName || matched?.sourceName,
          cl.sourceUrl || matched?.url,
          cl.sourceType || matched?.sourceType,
          1
        );
      }
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  const picked = candidates.slice(0, maxEvents).map((c) => c.event);
  const urls = Array.from(new Set(picked.map((e) => e.sourceUrl).filter((u): u is string => Boolean(u))));
  return { events: picked, urls };
}

const SECURITY_TOPIC_RE = /\b(?:security|cyber|infosec|compliance|audit|residency|ciso|zero[\s-]?trust|soc\b|pdpl|sama|nca|cbuae|gdpr|risk)\b/i;
const LEADERSHIP_TOPIC_RE = /\b(?:new\s+(?:coo|ceo|cfo|cio|cto|ciso)|coo\s+appointment|leadership\s+change|appointed)\b/i;
const BROKEN_QUESTION_END_RE = /(?:,\s*(?:how|what|why|where|when|which)\?$|what\s+is\s+the\s+current\?$|how\s+has\s+.*\s+changed\?$|\b(?:and|or|to|of|for|in|with|on|at|the|a|an|how|what|why|where|when|which)\?$)/i;

function selectBuyerSafeQuestion(
  candidates: Array<string | undefined | null>,
  fw: FirewallContext,
  fallback: string,
  slideContextText = ''
): string {
  const slideMentionsSecurity = SECURITY_TOPIC_RE.test(slideContextText);
  const slideMentionsLeadership = /\b(?:coo|ceo|cfo|cio|cto|ciso|appoint|joined|leadership|executive)\b/i.test(slideContextText);
  for (const raw of candidates) {
    if (!raw) continue;
    const clean = cleanSlideText(raw);
    if (!clean || clean.length < 15) continue;
    if (!isBuyerSafe(clean, fw)) continue;
    // Don't attach a security/compliance question to a slide that never mentions security/compliance
    if (slideContextText && SECURITY_TOPIC_RE.test(clean) && !slideMentionsSecurity) continue;
    // Don't ask about a new COO/leadership appointment if it isn't shown on this slide
    if (slideContextText && LEADERSHIP_TOPIC_RE.test(clean) && !slideMentionsLeadership) continue;
    // If candidate is much longer than the 70-char question bar, deterministic truncation mangles grammar — skip to clean fallback
    if (clean.length > SLIDE_CHAR_LIMITS.question + 12) continue;
    const shortened = shortenToLimit(clean, SLIDE_CHAR_LIMITS.question, { ensureQuestion: true });
    if (BROKEN_QUESTION_END_RE.test(shortened)) continue;
    if (shortened.length >= 16 && shortened.length <= SLIDE_CHAR_LIMITS.question) {
      return shortened;
    }
  }
  return shortenToLimit(fallback, SLIDE_CHAR_LIMITS.question, { ensureQuestion: true });
}

function normalizeTag(label?: ClaimLabel): 'Known' | 'Our read' {
  return label === 'Known' ? 'Known' : 'Our read';
}

const STATIC_FACT_INITIATIVE_RE =
  /^(?:[A-Z][\w&.\s-]{1,30}\s+)?(?:utiliz(?:es?|ing)|uses|operates?\s+(?:in|across)|has\s+\d|employs?\s+\d|is\s+(?:a|an|headquartered|based)\b)/i;

const PROBLEM_ONLY_TAIL_RE =
  /\b(?:bottlenecks?|gaps?|friction|headwinds?|shortfalls?|vulnerabilit(?:y|ies)|challenges?|pain\s+points?)$/i;

function selectSlide6Understanding(
  account: AccountRecord,
  fw: FirewallContext,
  contactTitle: string,
  sourcesDirectory: BriefSourceItem[]
): { slide: MeetingSlideUnderstanding; allOurReadFallback: boolean } {
  const brief = account.brief;
  const orgLabel = shortenToLimit(account.name, 32);
  const title = toTitleCase(`Our Understanding: ${orgLabel}`, [account.name, orgLabel]);

  // Objective box: 2 distinct bullet lines (<= 40 chars each)
  const objectiveCandidates = [
    ...(brief?.mappingRows || []).map((r) => r.companyGoal),
    brief?.pointOfView?.whatTheyWant,
    brief?.fiveAnswers?.find((a) => /leader|want/i.test(a.question))?.answer,
    brief?.accountAtAGlance?.entitySummary,
  ].filter((c): c is string => isBuyerSafe(c, fw));
  const objectiveLines = buildTwoBulletLines(
    objectiveCandidates,
    SLIDE_CHAR_LIMITS.objectiveLine,
    [`Deliver ${orgLabel}'s strategic priorities`, 'Sustain growth and margin discipline']
  );

  // Function box: 2 distinct bullet lines (<= 40 chars each) — NEVER pull private personProfile.summary!
  const functionCandidates = [
    ...(brief?.mappingRows || []).map((r) => r.personaPriority),
    contactTitle && !contactTitle.startsWith('[')
      ? `${contactTitle} enables delivery at pace`
      : undefined,
  ].filter((c): c is string => isBuyerSafe(c, fw));
  const functionLines = buildTwoBulletLines(
    functionCandidates,
    SLIDE_CHAR_LIMITS.functionLine,
    ['Align technology with business outcomes', 'Modernise platforms without disruption']
  );

  // Initiatives (up to 5, <= 40 chars each; Known ONLY if backed by Known brief item + non-directory source)
  const initiatives: MeetingSlideInitiative[] = [];
  const seen = new Set<string>();
  const urls: string[] = [];

  const pushInit = (
    rawText: string | undefined,
    label: ClaimLabel | undefined,
    sourceUrl?: string,
    opts?: { forceOurRead?: boolean; isProblem?: boolean }
  ) => {
    if (initiatives.length >= 5) return;
    if (!rawText || label === 'Seller says') return;
    if (!isBuyerSafe(rawText, fw)) return;
    const cleaned = cleanSlideText(rawText);
    if (STATIC_FACT_INITIATIVE_RE.test(cleaned)) return;

    // Reframe pure problem statements ("Compliance and security bottlenecks") into concise action-oriented initiatives
    let candidateText = cleaned;
    const looksLikeProblem = opts?.isProblem || PROBLEM_ONLY_TAIL_RE.test(cleaned);
    if (looksLikeProblem && !/^(?:address|resolve|reduce|eliminate|remove|fix|streamline|strengthen|close)\b/i.test(candidateText)) {
      const prefixed = `Fix ${candidateText.charAt(0).toLowerCase()}${candidateText.slice(1)}`;
      candidateText =
        prefixed.length <= SLIDE_CHAR_LIMITS.initiative
          ? prefixed
          : `Resolve ${candidateText.charAt(0).toLowerCase()}${candidateText.slice(1)}`;
    }

    const text = shortenToLimit(candidateText, SLIDE_CHAR_LIMITS.initiative);
    if (text.length < 8) return;
    const key = text.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24);
    if (seen.has(key)) return;
    seen.add(key);

    const cited = resolveSourcesFromCitations(rawText, sourcesDirectory).find(
      (s) => !isSourceBlockedForSlides(s.sourceName, s.url)
    );
    const resolvedUrl =
      sourceUrl && !isSourceBlockedForSlides(undefined, sourceUrl) ? sourceUrl : cited?.url;
    const isKnownBacked =
      !opts?.forceOurRead && !looksLikeProblem && label === 'Known' && Boolean(resolvedUrl || sourcesDirectory.length > 0);
    const tag: 'Known' | 'Our read' = isKnownBacked ? 'Known' : 'Our read';
    initiatives.push({
      text,
      tag,
      ...(resolvedUrl ? { sourceUrl: resolvedUrl } : {}),
    });
    if (resolvedUrl) urls.push(resolvedUrl);
  };

  // Source 1: mappingRows (companyGoal + likelyProblem)
  for (const row of brief?.mappingRows || []) {
    pushInit(row.companyGoal, row.goalLabel);
  }
  for (const row of brief?.mappingRows || []) {
    pushInit(row.likelyProblem, row.likelyProblemLabel || 'Hypothesis', undefined, {
      forceOurRead: true,
      isProblem: true,
    });
  }

  // Source 2: Known yearTimeline major events
  for (const item of brief?.yearTimeline || []) {
    if (item.label === 'Known' && !isSourceBlockedForSlides(item.sourceName, item.sourceUrl)) {
      pushInit(item.event, 'Known', item.sourceUrl);
    }
  }

  // Source 3: techEstate tiles
  for (const tile of brief?.techEstate?.tiles || []) {
    if (isSourceBlockedForSlides(tile.sourceName, tile.sourceUrl)) continue;
    pushInit(tile.detail, tile.label, tile.sourceUrl);
  }

  // Source 4: fiveAnswers
  for (const ans of brief?.fiveAnswers || []) {
    if (isSourceBlockedForSlides(ans.sourceName, ans.sourceUrl)) continue;
    pushInit(ans.answer, ans.label, ans.sourceUrl);
  }

  // Source 5: pointOfView.thesis (always 'Our read')
  if (brief?.pointOfView?.thesis) {
    pushInit(brief.pointOfView.thesis, 'Hypothesis', undefined, { forceOurRead: true });
  }

  // Source 6: Non-sensitive public signals & derived section claims (fill up to 5 initiatives without ever fabricating Known)
  for (const sig of account.signals || []) {
    if (initiatives.length >= 5) break;
    if (sig.doNotMention || sig.origin === 'seller_note') continue;
    if (isSourceBlockedForSlides(sig.sourceName, sig.sourceUrl)) continue;
    pushInit(sig.title, sig.label === 'Known' ? 'Known' : 'Hypothesis', sig.sourceUrl);
  }
  for (const sec of (brief?.sections || []).filter((s) => s.number === 5 || s.number === 6)) {
    if (initiatives.length >= 5) break;
    for (const cl of sec.claims || []) {
      if (initiatives.length >= 5) break;
      if (cl.label === 'Seller says' || isSourceBlockedForSlides(cl.sourceName, cl.sourceUrl)) continue;
      pushInit(cl.text, cl.label === 'Known' ? 'Known' : 'Hypothesis', cl.sourceUrl);
    }
  }
  if (initiatives.length < 5 && account.installedBaseTiming && isBuyerSafe(account.installedBaseTiming.rolloutStatus, fw)) {
    pushInit(account.installedBaseTiming.rolloutStatus, 'Hypothesis', account.installedBaseTiming.basisSourceUrl, {
      forceOurRead: true,
    });
  }
  // Ensure 5 crisp rows on Slide 6 (honestly tagged 'Our read' — never shown as 'Known')
  const genericOrgReadFallbacks = [
    `Scale ${orgLabel} digital operations`,
    'Streamline cross-team delivery workflows',
    'Strengthen governance and operational controls',
    'Reduce manual rework across core systems',
    'Track quarterly delivery outcomes for leadership',
  ];
  for (const fb of genericOrgReadFallbacks) {
    if (initiatives.length >= 5) break;
    pushInit(fb, 'Hypothesis', undefined, { forceOurRead: true });
  }

  const slide6Context = [
    ...objectiveLines,
    ...functionLines,
    ...initiatives.map((i) => i.text),
  ].join(' ');

  // Thin-brief fallback: if <2 Known initiatives on Slide 6, tag ALL 'Our read' and set question to "What have we missed?"
  const knownCount = initiatives.filter((i) => i.tag === 'Known').length;
  let allOurReadFallback = false;
  let question = selectBuyerSafeQuestion(
    [brief?.pointOfView?.testQuestion, brief?.mappingRows?.[0]?.questionToTest],
    fw,
    'Where are we right, and where are we wrong?',
    slide6Context
  );

  if (knownCount < 2) {
    allOurReadFallback = true;
    for (const init of initiatives) {
      init.tag = 'Our read';
    }
    question = 'What have we missed?';
  }

  const speakerNotes = buildSpeakerNotes(
    'Pause here and invite the buyer to correct or reorder this list. Green tags come from public sources; amber tags are our read to test.',
    urls
  );

  return {
    slide: {
      title,
      subjectLabel: orgLabel,
      objectiveLines,
      functionLines,
      initiatives,
      question,
      speakerNotes,
    },
    allOurReadFallback,
  };
}

function selectSlide7Understanding(
  account: AccountRecord,
  fw: FirewallContext,
  contactTitle: string,
  slide6: MeetingSlideUnderstanding,
  sourcesDirectory: BriefSourceItem[]
): MeetingSlideUnderstanding | null {
  const brief = account.brief;
  const functionLabel = resolveFunctionLabel(account, contactTitle);
  if (!functionLabel) return null;

  const slide6Keys = new Set(
    slide6.initiatives.flatMap((i) => {
      const full = i.text.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 22);
      const unprefixed = i.text
        .replace(/^(?:fix|resolve)\s+/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 22);
      return [full, unprefixed];
    })
  );

  const initiatives: MeetingSlideInitiative[] = [];
  const seen = new Set<string>(slide6Keys);
  const urls: string[] = [];

  const isTechOrSecurityFunction = /(?:cyber|security|technology|infrastructure|engineering|platform|data\s*&\s*ai)/i.test(
    functionLabel
  );
  const FINANCE_ONLY_INIT_RE =
    /\b(?:ceo\s+and\s+cfo|executive\s+financial\s+targets|record\s+profitability|net\s+profit|shareholder\s+return|dividend|earnings\s+per\s+share)\b/i;

  const pushInit = (
    rawText: string | undefined,
    label: ClaimLabel | undefined,
    sourceUrl?: string,
    opts?: { forceOurRead?: boolean; isProblem?: boolean }
  ) => {
    if (initiatives.length >= 5) return;
    if (!rawText || label === 'Seller says') return;
    if (!isBuyerSafe(rawText, fw)) return;
    const cleaned = cleanSlideText(rawText);
    if (STATIC_FACT_INITIATIVE_RE.test(cleaned)) return;
    // Keep CEO/CFO-only financial targets off Cybersecurity/Technology function slides
    if (isTechOrSecurityFunction && FINANCE_ONLY_INIT_RE.test(cleaned)) return;

    let candidateText = cleaned;
    const looksLikeProblem = opts?.isProblem || PROBLEM_ONLY_TAIL_RE.test(cleaned);
    if (looksLikeProblem && !/^(?:address|resolve|reduce|eliminate|remove|fix|streamline|strengthen|close)\b/i.test(candidateText)) {
      const prefixed = `Fix ${candidateText.charAt(0).toLowerCase()}${candidateText.slice(1)}`;
      candidateText =
        prefixed.length <= SLIDE_CHAR_LIMITS.initiative
          ? prefixed
          : `Resolve ${candidateText.charAt(0).toLowerCase()}${candidateText.slice(1)}`;
    }

    const text = shortenToLimit(candidateText, SLIDE_CHAR_LIMITS.initiative);
    if (text.length < 8) return;
    const rawKey = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 22);
    const key = text.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 22);
    if (seen.has(key) || seen.has(rawKey)) return;
    seen.add(key);
    seen.add(rawKey);

    const cited = resolveSourcesFromCitations(rawText, sourcesDirectory).find(
      (s) => !isSourceBlockedForSlides(s.sourceName, s.url)
    );
    const resolvedUrl =
      sourceUrl && !isSourceBlockedForSlides(undefined, sourceUrl) ? sourceUrl : cited?.url;
    // Slide 7 function-level priorities require an explicit primary-source URL to be marked Known;
    // inferred role priorities or hypotheses default to "Our read".
    const isKnownBacked = !opts?.forceOurRead && !looksLikeProblem && label === 'Known' && Boolean(resolvedUrl);
    initiatives.push({
      text,
      tag: isKnownBacked ? 'Known' : 'Our read',
      ...(resolvedUrl ? { sourceUrl: resolvedUrl } : {}),
    });
    if (resolvedUrl) urls.push(resolvedUrl);
  };

  // Function-specific sources: personaPriority from mappingRows, techEstate tiles, installedBaseTiming
  for (const row of brief?.mappingRows || []) {
    pushInit(row.personaPriority, row.personaPriorityLabel || 'Assumed');
  }
  for (const tile of brief?.techEstate?.tiles || []) {
    if (isSourceBlockedForSlides(tile.sourceName, tile.sourceUrl)) continue;
    pushInit(tile.detail, tile.label, tile.sourceUrl);
  }
  if (
    account.installedBaseTiming &&
    !isSourceBlockedForSlides(
      account.installedBaseTiming.basisSourceName,
      account.installedBaseTiming.basisSourceUrl
    ) &&
    isBuyerSafe(account.installedBaseTiming.rolloutStatus, fw)
  ) {
    pushInit(
      account.installedBaseTiming.rolloutStatus,
      account.installedBaseTiming.basisLabel,
      account.installedBaseTiming.basisSourceUrl
    );
  }
  for (const row of brief?.mappingRows || []) {
    pushInit(row.likelyProblem, row.likelyProblemLabel || 'Hypothesis', undefined, {
      forceOurRead: true,
      isProblem: true,
    });
  }

  // Thin-brief fallback: omit Slide 7 if fewer than 2 distinct function-specific initiatives exist
  if (initiatives.length < 2) {
    return null;
  }

  // Top up Slide 7 to 5 crisp rows when function-specific data exists (inferred rows strictly tagged 'Our read')
  const functionReadFallbacks = [
    `Align ${functionLabel.toLowerCase()} with board goals`,
    'Remove manual operational bottlenecks',
    'Sequence work alongside active rollouts',
    'Standardise team reporting and KPIs',
    'Reduce execution risk across key systems',
  ];
  for (const fb of functionReadFallbacks) {
    if (initiatives.length >= 5) break;
    pushInit(fb, 'Hypothesis', undefined, { forceOurRead: true });
  }

  // NEVER pull private personProfile.summary, personProfile.trackRecord, or seller-oriented techEstate.clearOutNote!
  const objectiveCandidates = [
    brief?.mappingRows?.[1]?.personaPriority,
    brief?.mappingRows?.[0]?.personaPriority,
  ].filter((c): c is string => isBuyerSafe(c, fw));
  const objectiveLines = buildTwoBulletLines(
    objectiveCandidates,
    SLIDE_CHAR_LIMITS.objectiveLine,
    [`Deliver ${functionLabel.toLowerCase()} outcomes`, 'Keep core platforms resilient at scale']
  );

  const rawCurrentTools = cleanSlideText(account.installedBaseTiming?.currentTools);
  const humanizedTools = rawCurrentTools
    ? /^[A-Z0-9\s/&+-]{6,}$/.test(rawCurrentTools)
      ? rawCurrentTools.toLowerCase().replace(/\s*\/\s*/g, ' and ')
      : rawCurrentTools
    : '';
  const functionCandidates = [
    humanizedTools ? `Build alongside ${humanizedTools}` : undefined,
    brief?.mappingRows?.[2]?.personaPriority,
  ].filter((c): c is string => isBuyerSafe(c, fw));
  const functionLines = buildTwoBulletLines(
    functionCandidates,
    SLIDE_CHAR_LIMITS.functionLine,
    ['Strengthen existing platforms in place', 'Sequence delivery with minimal friction']
  );

  const slide7Context = [
    functionLabel,
    ...objectiveLines,
    ...functionLines,
    ...initiatives.map((i) => i.text),
  ].join(' ');

  const question = selectBuyerSafeQuestion(
    [
      brief?.mappingRows?.[1]?.questionToTest,
      brief?.meetingBridge?.questions?.[1],
      brief?.sayThisThenAskThis?.[0]?.thenAsk,
    ],
    fw,
    'Which of these sits highest on your team’s list?',
    slide7Context
  );

  const title = toTitleCase(`Our Understanding: ${functionLabel}`, [account.name, functionLabel]);
  const speakerNotes = buildSpeakerNotes(
    `Zoom into ${functionLabel}. Confirm which operational bottleneck matters most this quarter before moving to next steps.`,
    urls
  );

  return {
    title,
    subjectLabel: functionLabel,
    objectiveLines,
    functionLines,
    initiatives,
    question,
    speakerNotes,
  };
}

function buildSpeakerNotes(cue: string, urls: string[]): string {
  const uniqueUrls = Array.from(
    new Set(
      urls
        .map((u) => (u || '').trim())
        .filter((u) => /^https?:\/\//i.test(u))
    )
  );
  if (uniqueUrls.length === 0) return cue;
  return `${cue}\n\nSources:\n${uniqueUrls.map((u, idx) => `${idx + 1}. ${u}`).join('\n')}`;
}

// ============================================================================
// Edit Preservation Helpers (Regenerate Support)
// ============================================================================

function getNestedValue(obj: unknown, path: string): unknown {
  const parts = path.split('.');
  let curr: unknown = obj;
  for (const part of parts) {
    if (curr == null || typeof curr !== 'object') return undefined;
    curr = (curr as Record<string, unknown>)[part];
  }
  return curr;
}

function setNestedValue(obj: unknown, path: string, value: unknown): void {
  const parts = path.split('.');
  if (parts.length === 0) return;
  let curr: unknown = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (curr == null || typeof curr !== 'object') return;
    curr = (curr as Record<string, unknown>)[part];
  }
  if (curr != null && typeof curr === 'object') {
    const last = parts[parts.length - 1];
    if (last in (curr as Record<string, unknown>) || Array.isArray(curr)) {
      (curr as Record<string, unknown>)[last] = value;
    }
  }
}

function applyPreservedEdits(
  targetDeck: MeetingSlidesDeck,
  previousDeck: MeetingSlidesDeck
): void {
  const editedKeys = Object.keys(previousDeck.editedFields || {}).filter(
    (k) => previousDeck.editedFields[k]
  );
  for (const key of editedKeys) {
    // Support keys like "slide4.statedPriority" or "slides.slide4.statedPriority"
    const normalizedPath = key.startsWith('slides.') ? key.slice(7) : key;
    // Never allow editing a verbatim quote into non-verbatim text across Regenerate
    if (normalizedPath === 'slide5.quote.text') continue;

    // For factTiles array edits, guard against positional drift when the underlying fact changed
    const tileMatch = /^slide4\.factTiles\.(\d+)\.(number|line)$/.exec(normalizedPath);
    if (tileMatch) {
      const idx = Number(tileMatch[1]);
      const prevTile = previousDeck.slides.slide4.factTiles[idx];
      const nextTile = targetDeck.slides.slide4.factTiles[idx];
      if (!prevTile || !nextTile) continue;
      // Only carry over the edit if the tile at this slot still represents the same source or figure
      const sameAnchor =
        (prevTile.sourceUrl && nextTile.sourceUrl && prevTile.sourceUrl === nextTile.sourceUrl) ||
        prevTile.number === nextTile.number ||
        (prevTile.source === nextTile.source && prevTile.date === nextTile.date);
      if (!sameAnchor) continue;
    }

    const prevVal = getNestedValue(previousDeck.slides, normalizedPath);
    if (prevVal !== undefined) {
      setNestedValue(targetDeck.slides, normalizedPath, structuredCloneSafe(prevVal));
    }
  }
}

function structuredCloneSafe<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val;
  return JSON.parse(JSON.stringify(val)) as T;
}

// ============================================================================
// Step C: Hard Validation & Section 5 Privacy Firewall Audit
// ============================================================================

export function validateAndAuditDeck(
  inputDeck: MeetingSlidesDeck,
  account: AccountRecord,
  sellerProfile: SellerProfile
): MeetingSlidesDeck {
  const deck = structuredCloneSafe(inputDeck);
  const sellerName = (sellerProfile.companyName || 'Your Company').trim();
  const preserveNames = [sellerName, account.name];

  const fw = buildFirewallContext(
    account,
    sellerProfile,
    deck.slides.slide1.contactName,
    deck.slides.slide5.quote?.speakerName
  );

  let blockedCount = 0;
  const notes: string[] = [];
  const checksRun = [
    'do_not_raise_and_sensitive_signals',
    'pii_and_contact_enrichment',
    'meddpicc_and_qualification_jargon',
    'deal_value_and_pricing',
    'people_map_names_exclusion',
    'seller_product_blocked_on_slides_4_to_7',
    'known_only_fact_tiles_quote_events',
    'char_limits_enforced',
    'title_case_enforced',
    'thin_brief_fallbacks_verified',
    'speaker_notes_populated',
  ];

  const auditField = (
    value: string,
    maxChars: number,
    slideLabel: string,
    opts: {
      blockSellerTerms: boolean;
      blockPeopleNames: boolean;
      fallback?: string;
      ensureQuestion?: boolean;
      isVerbatimQuote?: boolean;
    }
  ): string => {
    let text = value || '';
    const violations = checkTextAgainstFirewall(text, fw, {
      blockSellerTerms: opts.blockSellerTerms,
      blockPeopleNames: opts.blockPeopleNames,
    });
    if (violations.length > 0) {
      blockedCount += 1;
      notes.push(`${slideLabel}: scrubbed ${violations.join(', ')}`);
      if (opts.isVerbatimQuote) {
        // Never alter words inside a quote — drop invalid quote instead
        return '';
      }
      const scrubbed = scrubDisallowedTokens(text, fw, {
        blockSellerTerms: opts.blockSellerTerms,
        blockPeopleNames: opts.blockPeopleNames,
      });
      const stillBad = checkTextAgainstFirewall(scrubbed, fw, {
        blockSellerTerms: opts.blockSellerTerms,
        blockPeopleNames: opts.blockPeopleNames,
      });
      text = stillBad.length === 0 && scrubbed.length >= 6 ? scrubbed : (opts.fallback || '');
    }

    if (opts.isVerbatimQuote) {
      return trimQuoteVerbatim(text, maxChars);
    }
    return shortenToLimit(text, maxChars, { ensureQuestion: opts.ensureQuestion });
  };

  // --- Slide 1 ---
  deck.slides.slide1.title = toTitleCase(deck.slides.slide1.title, preserveNames);
  deck.slides.slide1.subtitle = auditField(deck.slides.slide1.subtitle, 90, 'slide1.subtitle', {
    blockSellerTerms: false,
    blockPeopleNames: true,
    fallback: 'What we found, our understanding, and a plan to agree',
  });
  if (!deck.slides.slide1.speakerNotes?.trim()) {
    deck.slides.slide1.speakerNotes = 'Cover slide. Confirm contact title, meeting date, and location.';
  }

  // --- Slide 2 ---
  deck.slides.slide2.title = toTitleCase(deck.slides.slide2.title || 'Our Agenda', preserveNames);
  if (!deck.slides.slide2.speakerNotes?.trim()) {
    deck.slides.slide2.speakerNotes = 'Walk through the agenda briefly; keep focus on the buyer organisation.';
  }

  // --- Slide 3 ---
  deck.slides.slide3.title = toTitleCase(deck.slides.slide3.title || `Why ${sellerName}`, preserveNames);
  deck.slides.slide3.proofPoints = (deck.slides.slide3.proofPoints || []).slice(0, 4).map((p) => ({
    number: shortenToLimit(p.number, 14) || '[Number]',
    label: shortenToLimit(p.label, 52) || 'Proof point',
  }));
  if (!deck.slides.slide3.speakerNotes?.trim()) {
    deck.slides.slide3.speakerNotes = 'Keep company credentials concise (under 2 minutes).';
  }

  // --- Slide 4 (Buyer-only) ---
  deck.slides.slide4.title = toTitleCase(deck.slides.slide4.title || 'What We Found', preserveNames);
  const validTiles: MeetingSlideFactTile[] = [];
  for (const tile of (deck.slides.slide4.factTiles || []).slice(0, 3)) {
    const violations = checkTextAgainstFirewall(`${tile.number} ${tile.line} ${tile.source}`, fw, {
      blockSellerTerms: true,
      blockPeopleNames: true,
    });
    if (violations.length > 0) {
      blockedCount += 1;
      notes.push(`slide4.factTile dropped: ${violations.join(', ')}`);
      continue;
    }
    const num = compactFactNumber(tile.number);
    const line = shortenToLimit(tile.line, SLIDE_CHAR_LIMITS.factTileLine);
    const source = formatSourceDisplayName(tile.source, tile.sourceUrl);
    const date = cleanSlideText(tile.date);
    if (!num || !line || !source || !date || /^undated$/i.test(date) || isSourceBlockedForSlides(source, tile.sourceUrl)) {
      blockedCount += 1;
      notes.push('slide4.factTile dropped: missing required source/date or low-trust source');
      continue;
    }
    validTiles.push({
      number: num,
      line,
      source,
      date,
      ...(tile.sourceUrl ? { sourceUrl: tile.sourceUrl } : {}),
    });
  }
  deck.slides.slide4.factTiles = validTiles;
  deck.slides.slide4.statedPriority = auditField(
    deck.slides.slide4.statedPriority,
    SLIDE_CHAR_LIMITS.statedPriority,
    'slide4.statedPriority',
    {
      blockSellerTerms: true,
      blockPeopleNames: true,
      fallback: shortenToLimit(`Delivering ${account.name}'s stated strategic priorities`, SLIDE_CHAR_LIMITS.statedPriority),
    }
  );
  // Audit statedPrioritySource & normalize any raw domain strings (e.g. "Source: groupbyinc.com, Mar 2024")
  if (deck.slides.slide4.statedPrioritySource) {
    const rawPrioSrc = deck.slides.slide4.statedPrioritySource;
    const srcMatch = /^Source:\s*([^,]+)(?:,\s*(.+))?$/i.exec(rawPrioSrc.trim());
    if (srcMatch) {
      const cleanName = formatSourceDisplayName(srcMatch[1]);
      const cleanDate = srcMatch[2] ? cleanSlideText(srcMatch[2]) : '';
      deck.slides.slide4.statedPrioritySource = isSourceBlockedForSlides(cleanName)
        ? 'Source: Public company disclosures'
        : `Source: ${cleanName}${cleanDate && !/^undated$/i.test(cleanDate) ? `, ${cleanDate}` : ''}`;
    } else if (isSourceBlockedForSlides(rawPrioSrc)) {
      deck.slides.slide4.statedPrioritySource = 'Source: Public company disclosures';
    }
    const prioSrcViolations = checkTextAgainstFirewall(deck.slides.slide4.statedPrioritySource, fw, {
      blockSellerTerms: true,
      blockPeopleNames: true,
    });
    if (prioSrcViolations.length > 0) {
      blockedCount += 1;
      notes.push(`slide4.statedPrioritySource scrubbed: ${prioSrcViolations.join(', ')}`);
      deck.slides.slide4.statedPrioritySource = 'Source: Public company disclosures';
    }
  }
  if (
    deck.slides.slide4.statedPriorityHighlight &&
    !deck.slides.slide4.statedPriority
      .toLowerCase()
      .includes(deck.slides.slide4.statedPriorityHighlight.toLowerCase())
  ) {
    deck.slides.slide4.statedPriorityHighlight = pickVerbatimHighlight(deck.slides.slide4.statedPriority);
  }
  deck.slides.slide4.question = auditField(
    deck.slides.slide4.question,
    SLIDE_CHAR_LIMITS.question,
    'slide4.question',
    {
      blockSellerTerms: true,
      blockPeopleNames: true,
      ensureQuestion: true,
      fallback: 'Are these the right priorities, or has something shifted?',
    }
  );
  if (!deck.slides.slide4.speakerNotes?.trim()) {
    deck.slides.slide4.speakerNotes = 'All facts on this slide come from public primary sources.';
  }

  // --- Slide 5 (Buyer-only; strict verbatim quote & fallback) ---
  let validQuote = deck.slides.slide5.quote;
  if (validQuote) {
    const trimmedQuote = auditField(validQuote.text, SLIDE_CHAR_LIMITS.quote, 'slide5.quote', {
      blockSellerTerms: true,
      blockPeopleNames: false, // quoted executive is explicitly permitted
      isVerbatimQuote: true,
    });
    const hasMeta =
      Boolean(trimmedQuote) &&
      Boolean(cleanSlideText(validQuote.speakerName)) &&
      Boolean(cleanSlideText(validQuote.speakerTitle)) &&
      Boolean(cleanSlideText(validQuote.source)) &&
      Boolean(cleanSlideText(validQuote.date)) &&
      !/^undated$/i.test(validQuote.date);
    if (hasMeta) {
      const highlight =
        validQuote.highlight && trimmedQuote.toLowerCase().includes(validQuote.highlight.toLowerCase())
          ? validQuote.highlight
          : pickVerbatimHighlight(trimmedQuote);
      validQuote = {
        ...validQuote,
        text: trimmedQuote,
        highlight,
        speakerName: cleanSlideText(validQuote.speakerName),
        speakerTitle: shortenToLimit(validQuote.speakerTitle, 52),
        source: cleanSlideText(validQuote.source),
        date: cleanSlideText(validQuote.date),
      };
    } else {
      validQuote = undefined;
    }
  }

  const maxEvents = validQuote ? 2 : 3;
  const validEvents: MeetingSlideEvent[] = [];
  for (const ev of deck.slides.slide5.events || []) {
    if (validEvents.length >= maxEvents) break;
    const violations = checkTextAgainstFirewall(`${ev.text} ${ev.source}`, fw, {
      blockSellerTerms: true,
      blockPeopleNames: true,
    });
    if (violations.length > 0) {
      blockedCount += 1;
      notes.push(`slide5.event dropped: ${violations.join(', ')}`);
      continue;
    }
    const text = shortenToLimit(ev.text, SLIDE_CHAR_LIMITS.eventLine);
    const date = cleanSlideText(ev.date);
    const source = formatSourceDisplayName(ev.source, ev.sourceUrl);
    if (!text || !date || !source || /^undated$/i.test(date) || isSourceBlockedForSlides(source, ev.sourceUrl)) {
      blockedCount += 1;
      notes.push('slide5.event dropped: missing required date/source or low-trust source');
      continue;
    }
    const highlight =
      ev.highlight && text.toLowerCase().includes(ev.highlight.toLowerCase())
        ? ev.highlight
        : pickVerbatimHighlight(text);
    validEvents.push({
      date,
      text,
      highlight,
      source,
      ...(ev.sourceUrl ? { sourceUrl: ev.sourceUrl } : {}),
    });
  }

  if (validQuote) {
    deck.slides.slide5.mode = 'quote_and_events';
    deck.slides.slide5.title = toTitleCase(
      deck.slides.slide5.title || 'What We Found: In Your Words',
      preserveNames
    );
    deck.slides.slide5.quote = validQuote;
  } else {
    deck.slides.slide5.mode = 'what_has_changed';
    deck.slides.slide5.title = 'What Has Changed';
    deck.slides.slide5.quote = undefined;
  }
  deck.slides.slide5.events = validEvents;
  deck.slides.slide5.question = auditField(
    deck.slides.slide5.question,
    SLIDE_CHAR_LIMITS.question,
    'slide5.question',
    {
      blockSellerTerms: true,
      blockPeopleNames: true,
      ensureQuestion: true,
      fallback: validQuote
        ? 'How much has changed since this was shared?'
        : 'Which of these shifts is creating the biggest pressure now?',
    }
  );
  if (!deck.slides.slide5.speakerNotes?.trim()) {
    deck.slides.slide5.speakerNotes = 'Use public quotes and recent dated events to open dialogue.';
  }

  // --- Slide 6 & Slide 7 (Buyer-only) ---
  const auditUnderstanding = (
    u: MeetingSlideUnderstanding,
    slideId: 'slide6' | 'slide7',
    enforceThinSlide6Fallback: boolean
  ): { slide: MeetingSlideUnderstanding; allOurRead: boolean } => {
    u.title = toTitleCase(u.title, [...preserveNames, u.subjectLabel]);
    u.objectiveLines = [
      auditField(u.objectiveLines[0], SLIDE_CHAR_LIMITS.objectiveLine, `${slideId}.objectiveLines.0`, {
        blockSellerTerms: true,
        blockPeopleNames: true,
        fallback: 'Deliver core strategic objectives',
      }),
      auditField(u.objectiveLines[1], SLIDE_CHAR_LIMITS.objectiveLine, `${slideId}.objectiveLines.1`, {
        blockSellerTerms: true,
        blockPeopleNames: true,
        fallback: '',
      }),
    ];
    u.functionLines = [
      auditField(u.functionLines[0], SLIDE_CHAR_LIMITS.functionLine, `${slideId}.functionLines.0`, {
        blockSellerTerms: true,
        blockPeopleNames: true,
        fallback: 'Enable execution across key teams',
      }),
      auditField(u.functionLines[1], SLIDE_CHAR_LIMITS.functionLine, `${slideId}.functionLines.1`, {
        blockSellerTerms: true,
        blockPeopleNames: true,
        fallback: '',
      }),
    ];

    const cleanInits: MeetingSlideInitiative[] = [];
    for (const init of (u.initiatives || []).slice(0, 5)) {
      const violations = checkTextAgainstFirewall(init.text, fw, {
        blockSellerTerms: true,
        blockPeopleNames: true,
      });
      if (violations.length > 0) {
        blockedCount += 1;
        notes.push(`${slideId}.initiative dropped: ${violations.join(', ')}`);
        continue;
      }
      const shortText = shortenToLimit(init.text, SLIDE_CHAR_LIMITS.initiative);
      if (!shortText) continue;
      cleanInits.push({
        text: shortText,
        tag: init.tag === 'Known' ? 'Known' : 'Our read',
        ...(init.sourceUrl ? { sourceUrl: init.sourceUrl } : {}),
      });
    }
    u.initiatives = cleanInits;

    let allOurRead = false;
    if (enforceThinSlide6Fallback) {
      const knownCount = u.initiatives.filter((i) => i.tag === 'Known').length;
      if (knownCount < 2) {
        allOurRead = true;
        u.initiatives = u.initiatives.map((i) => ({ ...i, tag: 'Our read' }));
        if (!deck.editedFields['slide6.question'] && !deck.editedFields['slides.slide6.question']) {
          u.question = 'What have we missed?';
        }
      }
    }

    u.question = auditField(u.question, SLIDE_CHAR_LIMITS.question, `${slideId}.question`, {
      blockSellerTerms: true,
      blockPeopleNames: true,
      ensureQuestion: true,
      fallback: allOurRead ? 'What have we missed?' : 'Where is our read right, and what have we missed?',
    });

    if (!u.speakerNotes?.trim()) {
      u.speakerNotes = 'Invite the buyer to correct or reorder these initiatives.';
    }

    return { slide: u, allOurRead };
  };

  const audited6 = auditUnderstanding(deck.slides.slide6, 'slide6', true);
  deck.slides.slide6 = audited6.slide;

  if (deck.slides.slide7) {
    const audited7 = auditUnderstanding(deck.slides.slide7, 'slide7', false);
    if (audited7.slide.initiatives.length < 1) {
      deck.slides.slide7 = null;
      deck.includeSlide7 = false;
    } else {
      deck.slides.slide7 = audited7.slide;
    }
  } else {
    deck.includeSlide7 = false;
  }

  // --- Slide 8 ---
  deck.slides.slide8.title = toTitleCase(
    deck.slides.slide8.title || 'Evaluation Overview and Next Steps',
    preserveNames
  );
  if (!deck.slides.slide8.speakerNotes?.trim()) {
    deck.slides.slide8.speakerNotes = 'Agree the next meeting and key stakeholders to involve.';
  }

  // --- Slide 9 ---
  deck.slides.slide9.title = toTitleCase(
    deck.slides.slide9.title || `${sellerName} Value: Ways to Start`,
    preserveNames
  );
  deck.slides.slide9.options = (deck.slides.slide9.options || []).slice(0, 4).map((opt) => ({
    title: toTitleCase(shortenToLimit(opt.title, 36), preserveNames),
    description: shortenToLimit(opt.description.replace(/\s*\n\s*/g, ' '), 115),
  }));
  if (!deck.slides.slide9.speakerNotes?.trim()) {
    deck.slides.slide9.speakerNotes = 'Offer one or two concrete ways to start.';
  }

  // Update thin-brief flags & firewall audit
  deck.thinBriefFlags = {
    factTileCount: deck.slides.slide4.factTiles.length,
    noQuoteFallback: deck.slides.slide5.mode === 'what_has_changed' || !deck.slides.slide5.quote,
    slide6AllOurRead: audited6.allOurRead,
    slide7Omitted: !deck.slides.slide7 || !deck.includeSlide7,
  };

  // Final post-scrub verification across buyer-only Slides 4-7 so firewallAudit.passed reflects actual state
  const residualViolations: string[] = [];
  const postCheckFields: Array<[string, string | undefined, boolean]> = [
    ['slide4.statedPriority', deck.slides.slide4.statedPriority, true],
    ['slide4.question', deck.slides.slide4.question, true],
    ['slide5.question', deck.slides.slide5.question, true],
    ['slide6.question', deck.slides.slide6.question, true],
    ...(deck.slides.slide5.quote ? [['slide5.quote', deck.slides.slide5.quote.text, false] as [string, string, boolean]] : []),
    ...deck.slides.slide4.factTiles.map((t, i) => [`slide4.tile${i}`, `${t.number} ${t.line}`, true] as [string, string, boolean]),
    ...deck.slides.slide5.events.map((e, i) => [`slide5.event${i}`, e.text, true] as [string, string, boolean]),
    ...deck.slides.slide6.initiatives.map((it, i) => [`slide6.init${i}`, it.text, true] as [string, string, boolean]),
    ...(deck.slides.slide7
      ? [
          ['slide7.question', deck.slides.slide7.question, true] as [string, string, boolean],
          ...deck.slides.slide7.initiatives.map((it, i) => [`slide7.init${i}`, it.text, true] as [string, string, boolean]),
        ]
      : []),
  ];
  for (const [label, val, blockPeople] of postCheckFields) {
    if (!val) continue;
    const v = checkTextAgainstFirewall(val, fw, { blockSellerTerms: true, blockPeopleNames: blockPeople });
    if (v.length > 0) residualViolations.push(`${label}: ${v.join(', ')}`);
  }

  deck.firewallAudit = {
    passed: residualViolations.length === 0,
    blockedCount,
    checksRun,
    notes: [...notes, ...residualViolations],
  };

  return deck;
}

// ============================================================================
// Main Public Builder: buildMeetingSlidesDraft
// ============================================================================

export function buildMeetingSlidesDraft(params: {
  account: AccountRecord;
  sellerProfile: SellerProfile;
  presenterName?: string;
  presenterTitle?: string;
  presenterEmail?: string;
  previousDeck?: MeetingSlidesDeck | null;
  preserveEdits?: boolean;
  includeInfographics?: boolean;
}): MeetingSlidesDeck {
  const { account, sellerProfile, previousDeck, preserveEdits } = params;
  const brief = account.brief;
  const sourcesDirectory = brief?.sourcesDirectory || [];
  const sellerName = (sellerProfile.companyName || 'Your Company').trim();
  const accountName = (account.name || 'Account').trim();
  const preserveNames = [sellerName, accountName];

  const { contactName, contactTitle: rawContactTitle } = resolvePrimaryContact(account);
  const contactTitle =
    rawContactTitle &&
    !rawContactTitle.startsWith('[') &&
    !rawContactTitle.toLowerCase().includes(accountName.toLowerCase())
      ? `${rawContactTitle}, ${accountName}`
      : rawContactTitle;
  const presenterName =
    cleanSlideText(params.presenterName || sellerProfile.presenterName) || sellerName;
  const rawPresenterTitle = cleanSlideText(params.presenterTitle || sellerProfile.presenterTitle);
  const presenterTitle =
    rawPresenterTitle &&
    !rawPresenterTitle.toLowerCase().includes(sellerName.toLowerCase())
      ? `${rawPresenterTitle}, ${sellerName}`
      : rawPresenterTitle;
  const meetingDate = resolveMeetingDate(account);
  const location = resolveMeetingLocation(account);

  // Initial firewall context (before quote speaker is known)
  const fwInitial = buildFirewallContext(account, sellerProfile, contactName);

  // Slide 5 quote first so the quoted executive is permitted in firewall checks
  const slide5QuoteRes = selectSlide5Quote(account, fwInitial, contactName, rawContactTitle, sourcesDirectory);
  const fw = buildFirewallContext(
    account,
    sellerProfile,
    contactName,
    slide5QuoteRes.quote?.speakerName
  );

  // Slide 3: Why [Seller] — use explicit Setup proof points, or auto-derive from seller wins/metrics
  const explicitProofPoints = (sellerProfile.whyUsProofPoints || [])
    .filter((p) => Boolean(p?.number?.trim()) && Boolean(p?.label?.trim()))
    .slice(0, 4)
    .map((p) => ({
      number: p.number.trim(),
      label: p.label.trim(),
    }));
  const derivedProofPoints =
    explicitProofPoints.length > 0 ? explicitProofPoints : deriveProofPointsFromSellerProfile(sellerProfile);
  const slide3IsInsert = derivedProofPoints.length === 0;
  const slide3ProofPoints = slide3IsInsert
    ? DEFAULT_PROOF_POINT_PLACEHOLDERS.map((p) => ({ ...p }))
    : derivedProofPoints;

  // Slide 4: What We Found
  const slide4TilesRes = selectSlide4FactTiles(account, fw, sourcesDirectory);
  const statedPriorityRes = selectStatedPriority(account, fw, sourcesDirectory);
  const slide4Context = [
    ...slide4TilesRes.tiles.map((t) => `${t.number} ${t.line}`),
    statedPriorityRes.text,
  ].join(' ');
  const slide4Question = selectBuyerSafeQuestion(
    [brief?.mappingRows?.[0]?.questionToTest, brief?.pointOfView?.testQuestion],
    fw,
    'Have we got this right? What has changed since?',
    slide4Context
  );
  const slide4Notes = buildSpeakerNotes(
    'Share only verified public facts. Use the stated priority to confirm whether anything has shifted since publication.',
    [...slide4TilesRes.urls, ...statedPriorityRes.urls]
  );

  // Slide 5: In Your Words OR What Has Changed
  const hasQuote = Boolean(slide5QuoteRes.quote);
  const slide5EventsRes = selectSlide5Events(
    account,
    fw,
    sourcesDirectory,
    hasQuote ? 2 : 3,
    [...slide4TilesRes.fingerprints, statedPriorityRes.text.toLowerCase()]
  );
  const slide5Context = [
    slide5QuoteRes.quote?.text || '',
    ...slide5EventsRes.events.map((e) => e.text),
  ].join(' ');
  const slide5Question = selectBuyerSafeQuestion(
    [brief?.meetingBridge?.questions?.[0], brief?.sayThisThenAskThis?.[0]?.thenAsk],
    fw,
    hasQuote
      ? 'How much has changed since this was shared?'
      : 'Which of these shifts is creating the biggest pressure now?',
    slide5Context
  );
  const slide5Notes = buildSpeakerNotes(
    hasQuote
      ? 'Quote is verbatim from public sources. Ask the buyer what has changed since the statement was made.'
      : 'No verified verbatim public quote was found; using the What Has Changed timeline fallback.',
    [...slide5QuoteRes.urls, ...slide5EventsRes.urls]
  );

  // Slide 6: Our Understanding (Organisation)
  const slide6Res = selectSlide6Understanding(account, fw, rawContactTitle, sourcesDirectory);

  // Slide 7: Our Understanding (Function)
  const slide7 = selectSlide7Understanding(account, fw, rawContactTitle, slide6Res.slide, sourcesDirectory);

  // Slide 9: Ways to Start
  const filledWays = (sellerProfile.waysToStartOptions || [])
    .filter((w) => Boolean(w?.title?.trim()) && Boolean(w?.line1?.trim() || w?.line2?.trim()))
    .slice(0, 4);
  const slide9IsInsert = filledWays.length === 0;
  const resolvedWays = slide9IsInsert
    ? getDefaultWaysToStartForIndustry(account.industry || sellerProfile.icpIndustries?.[0])
    : filledWays;
  const slide9Options = resolvedWays.map((w) => {
    const l1 = w.line1.trim();
    const l2 = w.line2.trim();
    const description = l1 && l2 ? `${l1} ${l2}` : l1 || l2;
    return {
      title: w.title.trim(),
      description,
    };
  });

  const nowIso = new Date().toISOString();
  const prevAnalytics = previousDeck?.analytics;
  const includeInfographics =
    params.includeInfographics ?? previousDeck?.includeInfographics ?? false;
  const includeSlide7 =
    slide7 !== null
      ? (preserveEdits && previousDeck ? previousDeck.includeSlide7 : true)
      : false;

  const draft: MeetingSlidesDeck = {
    version: (previousDeck?.version || 0) + 1,
    accountId: account.id,
    generatedAt: nowIso,
    briefGeneratedAt: brief?.generatedAt || nowIso.slice(0, 10),
    generationMode: 'deterministic',
    includeSlide7,
    includeInfographics,
    editedFields: preserveEdits && previousDeck ? { ...previousDeck.editedFields } : {},
    thinBriefFlags: {
      factTileCount: slide4TilesRes.tiles.length,
      noQuoteFallback: !hasQuote,
      slide6AllOurRead: slide6Res.allOurReadFallback,
      slide7Omitted: !slide7 || !includeSlide7,
    },
    firewallAudit: {
      passed: true,
      blockedCount: 0,
      checksRun: [],
      notes: [],
    },
    analytics: {
      generatedCount: (prevAnalytics?.generatedCount || 0) + 1,
      downloadCount: prevAnalytics?.downloadCount || 0,
      ...(prevAnalytics?.lastDownloadedAt ? { lastDownloadedAt: prevAnalytics.lastDownloadedAt } : {}),
      editedSlideIds: preserveEdits && prevAnalytics ? [...prevAnalytics.editedSlideIds] : [],
      editedFieldCount: preserveEdits && prevAnalytics ? prevAnalytics.editedFieldCount : 0,
    },
    slides: {
      slide1: {
        sellerCompanyName: sellerName,
        accountName,
        title: toTitleCase(`${sellerName} and ${accountName}`, preserveNames),
        subtitle: 'What we found, our understanding, and a plan to agree',
        contactName,
        contactTitle,
        presenterName,
        presenterTitle,
        meetingDate,
        location,
        speakerNotes: `Cover slide built from public brief (${brief?.generatedAt || nowIso.slice(0, 10)}). Confirm contact title, meeting date, and location before presenting.`,
      },
      slide2: {
        title: 'Our Agenda',
        steps: [
          `${sellerName} Update`,
          'What We Found',
          'Our Understanding',
          'Agree a Plan',
        ],
        footnote: `Steps 2 and 3 are about ${accountName}, not about us.`,
        speakerNotes:
          'Walk through the four steps in 30 seconds. Emphasise that steps 2 and 3 are about the buyer organisation, not a product pitch.',
      },
      slide3: {
        title: toTitleCase(`Why ${sellerName}`, preserveNames),
        isInsertPlaceholder: slide3IsInsert,
        proofPoints: slide3ProofPoints,
        speakerNotes: slide3IsInsert
          ? 'INSERT placeholder: add your 4 company proof points in Set up Step 1, or replace this slide with your own overview slide.'
          : 'Keep credentials concise (under 2 minutes) before turning to the buyer.',
      },
      slide4: {
        title: 'What We Found',
        factTiles: slide4TilesRes.tiles,
        statedPriority: statedPriorityRes.text,
        statedPriorityHighlight: statedPriorityRes.highlight,
        statedPrioritySource: statedPriorityRes.source,
        question: slide4Question,
        speakerNotes: slide4Notes,
      },
      slide5: {
        title: hasQuote ? 'What We Found: In Your Words' : 'What Has Changed',
        mode: hasQuote ? 'quote_and_events' : 'what_has_changed',
        ...(slide5QuoteRes.quote ? { quote: slide5QuoteRes.quote } : {}),
        events: slide5EventsRes.events,
        question: slide5Question,
        speakerNotes: slide5Notes,
      },
      slide6: slide6Res.slide,
      slide7,
      slide8: {
        title: 'Evaluation Overview and Next Steps',
        sellerCompanyName: sellerName,
        step1Highlight: 'objectives, challenges and timelines',
        step1Text: `${sellerName} builds its understanding of your objectives, challenges and timelines by meeting your key team members.`,
        step2Highlight: 'You and your team',
        step2Text:
          'You and your team test our recommendations against your objectives and judge the scope of a partnership.',
        speakerNotes:
          'Use this slide to agree a mutual evaluation path rather than pushing a contract. Ask who else should join the next session.',
      },
      slide9: {
        title: toTitleCase(`${sellerName} Value: Ways to Start`, preserveNames),
        isInsertPlaceholder: slide9IsInsert,
        options: slide9Options,
        speakerNotes: slide9IsInsert
          ? 'INSERT placeholder showing industry defaults. Customise your 4 ways to start in Set up Step 1.'
          : 'Offer 1 to 2 low-friction starting options matched to what the buyer confirmed.',
      },
    },
  };

  if (previousDeck && preserveEdits) {
    applyPreservedEdits(draft, previousDeck);
  }

  return validateAndAuditDeck(draft, account, sellerProfile);
}

// ============================================================================
// Step B Bridge Helpers (Pre-filtered Buyer-Safe Fields for Shorten Route)
// ============================================================================

export function extractShortenableDraftFields(deck: MeetingSlidesDeck): Record<string, unknown> {
  // NEVER includes Slide 5 verbatim quote or any private brief data
  return {
    slide4: {
      factTiles: deck.slides.slide4.factTiles.map((t) => ({
        number: t.number,
        line: t.line,
      })),
      statedPriority: deck.slides.slide4.statedPriority,
      statedPriorityHighlight: deck.slides.slide4.statedPriorityHighlight || '',
      question: deck.slides.slide4.question,
    },
    slide5: {
      events: deck.slides.slide5.events.map((e) => ({
        date: e.date,
        text: e.text,
        highlight: e.highlight || '',
      })),
      question: deck.slides.slide5.question,
    },
    slide6: {
      objectiveLines: [...deck.slides.slide6.objectiveLines],
      functionLines: [...deck.slides.slide6.functionLines],
      initiatives: deck.slides.slide6.initiatives.map((i) => i.text),
      question: deck.slides.slide6.question,
    },
    ...(deck.slides.slide7
      ? {
          slide7: {
            objectiveLines: [...deck.slides.slide7.objectiveLines],
            functionLines: [...deck.slides.slide7.functionLines],
            initiatives: deck.slides.slide7.initiatives.map((i) => i.text),
            question: deck.slides.slide7.question,
          },
        }
      : {}),
  };
}

function preservesOriginalNumbers(candidate: string, original: string): boolean {
  const extractNums = (s: string) =>
    (s.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(/,/g, ''));
  const origNums = new Set(extractNums(original));
  const candNums = extractNums(candidate);
  // Every numeric token in the shortened text must exist in the original input (prevents LLM hallucinated figures like "$999B")
  return candNums.every((n) => origNums.has(n));
}

export function applyShortenedFieldsToDeck(
  deck: MeetingSlidesDeck,
  shortened: Record<string, unknown>,
  account: AccountRecord,
  sellerProfile: SellerProfile,
  mode: 'llm_shortened' | 'deterministic' = 'llm_shortened'
): MeetingSlidesDeck {
  const next = structuredCloneSafe(deck);
  next.generationMode = mode;

  const isEdited = (path: string) => Boolean(next.editedFields[path] || next.editedFields[`slides.${path}`]);
  const acceptSafe = (cand: unknown, orig: string): string | null => {
    if (typeof cand !== 'string') return null;
    const trimmed = cand.trim();
    if (!trimmed) return null;
    if (!preservesOriginalNumbers(trimmed, orig)) return null;
    return trimmed;
  };

  const s4 = shortened.slide4 as Record<string, unknown> | undefined;
  if (s4 && typeof s4 === 'object') {
    if (Array.isArray(s4.factTiles)) {
      s4.factTiles.forEach((ft, idx) => {
        const target = next.slides.slide4.factTiles[idx];
        if (!target || !ft || typeof ft !== 'object') return;
        const obj = ft as Record<string, unknown>;
        const nextNum = !isEdited(`slide4.factTiles.${idx}.number`) ? acceptSafe(obj.number, target.number) : null;
        if (nextNum) target.number = nextNum;
        const nextLine = !isEdited(`slide4.factTiles.${idx}.line`) ? acceptSafe(obj.line, target.line) : null;
        if (nextLine) target.line = nextLine;
      });
    }
    const nextPrio = !isEdited('slide4.statedPriority')
      ? acceptSafe(s4.statedPriority, next.slides.slide4.statedPriority)
      : null;
    if (nextPrio) next.slides.slide4.statedPriority = nextPrio;
    if (typeof s4.statedPriorityHighlight === 'string' && s4.statedPriorityHighlight.trim()) {
      next.slides.slide4.statedPriorityHighlight = s4.statedPriorityHighlight.trim();
    }
    const nextQ4 = !isEdited('slide4.question') ? acceptSafe(s4.question, next.slides.slide4.question) : null;
    if (nextQ4) next.slides.slide4.question = nextQ4;
  }

  const s5 = shortened.slide5 as Record<string, unknown> | undefined;
  if (s5 && typeof s5 === 'object') {
    if (Array.isArray(s5.events)) {
      s5.events.forEach((ev, idx) => {
        const target = next.slides.slide5.events[idx];
        if (!target || !ev || typeof ev !== 'object') return;
        const obj = ev as Record<string, unknown>;
        const nextEv = !isEdited(`slide5.events.${idx}.text`) ? acceptSafe(obj.text, target.text) : null;
        if (nextEv) target.text = nextEv;
        if (typeof obj.highlight === 'string' && obj.highlight.trim()) {
          target.highlight = obj.highlight.trim();
        }
      });
    }
    const nextQ5 = !isEdited('slide5.question') ? acceptSafe(s5.question, next.slides.slide5.question) : null;
    if (nextQ5) next.slides.slide5.question = nextQ5;
  }

  const applyUnderstanding = (key: 'slide6' | 'slide7', target: MeetingSlideUnderstanding | null) => {
    if (!target) return;
    const raw = shortened[key] as Record<string, unknown> | undefined;
    if (!raw || typeof raw !== 'object') return;
    if (Array.isArray(raw.objectiveLines) && raw.objectiveLines.length >= 2) {
      const o0 = !isEdited(`${key}.objectiveLines.0`) ? acceptSafe(raw.objectiveLines[0], target.objectiveLines[0]) : null;
      if (o0) target.objectiveLines[0] = o0;
      const o1 = !isEdited(`${key}.objectiveLines.1`) ? acceptSafe(raw.objectiveLines[1], target.objectiveLines[1]) : null;
      if (o1) target.objectiveLines[1] = o1;
    }
    if (Array.isArray(raw.functionLines) && raw.functionLines.length >= 2) {
      const f0 = !isEdited(`${key}.functionLines.0`) ? acceptSafe(raw.functionLines[0], target.functionLines[0]) : null;
      if (f0) target.functionLines[0] = f0;
      const f1 = !isEdited(`${key}.functionLines.1`) ? acceptSafe(raw.functionLines[1], target.functionLines[1]) : null;
      if (f1) target.functionLines[1] = f1;
    }
    if (Array.isArray(raw.initiatives)) {
      raw.initiatives.forEach((item, idx) => {
        const dest = target.initiatives[idx];
        if (!dest || isEdited(`${key}.initiatives.${idx}.text`)) return;
        const rawText = typeof item === 'string' ? item : (item as { text?: string })?.text;
        const safeText = acceptSafe(rawText, dest.text);
        if (safeText) dest.text = safeText;
      });
    }
    const nextQ = !isEdited(`${key}.question`) ? acceptSafe(raw.question, target.question) : null;
    if (nextQ) target.question = nextQ;
  };

  applyUnderstanding('slide6', next.slides.slide6);
  applyUnderstanding('slide7', next.slides.slide7);

  // Always re-run Step C firewall & character-limit validation after LLM shortening!
  return validateAndAuditDeck(next, account, sellerProfile);
}
