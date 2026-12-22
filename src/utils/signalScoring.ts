// ============================================================================
// WhyLine Multi-Signal Convergence Scoring Engine
// Evaluates converging B2B buying triggers across live public signals & filings
// using vertical-specific weights, recency decay, source credibility, and
// strict single-signal capping so vague isolated mentions never rank hot.
//
// Enforces:
//   - Behaviour 11: "Leave until" / frozen accounts are strictly capped & parked
//   - Behaviour 12: Flagged sensitive signals excluded from positive intent score
//   - White-label hygiene: Zero third-party signal provider names exposed
// ============================================================================

import { AccountRecord, ClaimLabel, SellerProfile, SourceType } from '../types/whyline';
import { getSignalExclusionReason } from './accountSignals';
import { buildAccountDoNotRaiseMatcher } from './doNotRaise';
import { displaySignalSummary, displaySignalTitle } from './signalHygiene';

export type SignalCategoryId =
  | 'leadership_change'
  | 'rfp_tender'
  | 'digital_ai_initiative'
  | 'strategic_hiring'
  | 'financial_fiscal'
  | 'regulatory_compliance';

export type ConvergenceTier =
  | 'high_convergence'
  | 'emerging'
  | 'single_signal'
  | 'minimal'
  | 'parked';

export type VerticalProfileId =
  | 'enterprise_software'
  | 'financial_services'
  | 'education'
  | 'enterprise_general';

export interface ScoredSignalEvidence {
  id: string;
  title: string;
  summary: string;
  publishedDate: string;
  sourceName: string;
  sourceType: SourceType;
  sourceUrl: string;
  label: ClaimLabel;
  recencyLabel: string;
  recencyMultiplier: number;
  credibilityMultiplier: number;
  /** Other outlets that reported the same event (collapsed into this item). */
  alsoReportedBy?: string[];
}

// A leadership change only counts for senior roles (not e.g. a team manager hire)
const SENIOR_ROLE_RE =
  /\b(?:chief\s+\w+(?:\s+\w+)?\s+officer|ceo|cfo|cio|cto|ciso|cdo|coo|cro|cmo|chro|vice\s+president|svp|evp|vp\b|head\s+of|director|general\s+manager|managing\s+director|president|chair(?:man|woman|person)?|board\s+member|executive\s+committee)\b/i;

function eventNumberTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b\d+(?:[.,]\d+)?\s*(?:%|bn|billion|million|mn|b\b|m\b)?/gi)) {
    const tok = m[0].replace(/\s+/g, '').replace(',', '.').toLowerCase();
    if (/^(?:19|20)\d\d$/.test(tok) || /^\d{1,2}$/.test(tok)) continue; // years / small counts say nothing
    out.add(tok);
  }
  return out;
}

const RESULTS_EVENT_RE = /\b(?:results|earnings|net\s+profit|revenue|financial\s+statements|interim)\b/i;

function sameEvent(a: ScoredSignalEvidence, b: ScoredSignalEvidence, categoryId?: SignalCategoryId): boolean {
  const da = (a.publishedDate || '').slice(0, 10);
  const db = (b.publishedDate || '').slice(0, 10);
  if (!da || da !== db) return false;
  // A company publishes its results once: same-day results coverage is one event
  if (
    categoryId === 'financial_fiscal' &&
    RESULTS_EVENT_RE.test(`${a.title} ${a.summary}`) &&
    RESULTS_EVENT_RE.test(`${b.title} ${b.summary}`)
  ) {
    return true;
  }
  const na = eventNumberTokens(`${a.title} ${a.summary}`);
  const nb = eventNumberTokens(`${b.title} ${b.summary}`);
  let shared = 0;
  for (const tok of na) if (nb.has(tok)) shared += 1;
  return shared >= 2;
}

function hostLabel(e: ScoredSignalEvidence): string {
  try {
    return new URL(e.sourceUrl).hostname.replace(/^www\./, '');
  } catch {
    return e.sourceName;
  }
}

function collapseSameEvent<T extends ScoredSignalEvidence>(items: T[], categoryId?: SignalCategoryId): T[] {
  const ranked = [...items].sort(
    (a, b) => b.recencyMultiplier * b.credibilityMultiplier - a.recencyMultiplier * a.credibilityMultiplier
  );
  const kept: T[] = [];
  for (const item of ranked) {
    const host = kept.find((k) => sameEvent(k, item, categoryId));
    if (host) {
      const label = hostLabel(item);
      if (label !== hostLabel(host) && !(host.alsoReportedBy || []).includes(label)) {
        host.alsoReportedBy = [...(host.alsoReportedBy || []), label];
      } else if (!host.alsoReportedBy) {
        host.alsoReportedBy = [];
      }
    } else {
      kept.push({ ...item });
    }
  }
  return kept;
}

export interface ScoredTriggerCategory {
  id: SignalCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  verticalWeight: number;
  pointsEarned: number;
  matched: boolean;
  corroborated: boolean;
  signals: ScoredSignalEvidence[];
}

export interface AccountSignalScore {
  score: number;
  tier: ConvergenceTier;
  tierLabel: string;
  verticalId: VerticalProfileId;
  verticalLabel: string;
  matchedCategoryCount: number;
  totalSafeSignalCount: number;
  basePoints: number;
  convergenceBonus: number;
  icpFitBonus: number;
  cappedBySingleSignal: boolean;
  parkedByFreeze: boolean;
  summaryLine: string;
  categories: ScoredTriggerCategory[];
  matchedCategories: ScoredTriggerCategory[];
  unobservedCategories: ScoredTriggerCategory[];
  sensitiveSignals: Array<{
    id: string;
    title: string;
    reason?: string;
    publishedDate: string;
    sourceName: string;
    sourceUrl: string;
  }>;
}

interface CategoryDefinition {
  id: SignalCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  pattern: RegExp;
}

const CATEGORY_DEFINITIONS: CategoryDefinition[] = [
  {
    id: 'leadership_change',
    label: 'Executive & IT Leadership Change',
    shortLabel: 'Leadership',
    description: 'New CIO, CISO, CTO, CDO, VP Technology, or executive committee appointment.',
    // An appointment or departure must actually happen; a page that merely lists executives is not a change
    pattern:
      /\b(?:appoint(?:ed|s|ment)|names?\s+(?:a\s+)?(?:new\s+)?(?:group\s+)?(?:chief|ceo|cfo|cio|cto|ciso|cdo|head|president|chair)|named\s+(?:as\s+)?(?:the\s+)?(?:new\s+)?(?:group\s+)?(?:chief|ceo|cfo|cio|cto|ciso|cdo|head|president|chair)|joins\s+as|has\s+joined|steps?\s+down|stepped\s+down|resign(?:s|ed|ation)|succeed(?:s|ed)|successor|new\s+(?:group\s+)?(?:ceo|cfo|cio|cto|ciso|cdo|coo|chair(?:man)?|chief\s+\w+\s+officer|head\s+of))\b/i,
  },
  {
    id: 'rfp_tender',
    label: 'RFP, Tender & Vendor Selection',
    shortLabel: 'RFP / Switch',
    description: 'Open tender, procurement cycle, system replacement, or strategic vendor partnership.',
    pattern:
      /\b(?:rfp|rfi|rfq|tender|procurement|contract\s+(?:award|signed|win)|awarded\s+(?:a\s+|an\s+|the\s+)?(?:contract|deal|tender|project)|selects?\s+(?:[A-Z][\w&.-]+\s+){0,3}(?:for|to|as\s+(?:its|their)\s+(?:vendor|partner|platform|provider))|selected\s+(?:[A-Z][\w&.-]+\s+){0,3}(?:for|to|as\s+(?:its|their)\s+(?:vendor|partner|platform|provider))|signs?\s+(?:a\s+|an\s+)?(?:deal|agreement|mou|contract)|signed\s+(?:a\s+|an\s+)?(?:deal|agreement|mou|contract)|partners?\s+with|partnership\s+with|joins?\s+forces|strategic\s+alliance|replac(?:e|es|ed|ing|ement)\s+(?:its|their|legacy)|migrat(?:e|es|ed|ing|ion)\s+(?:from|to|off)|decommission|multi-year\s+agreement|vendor\s+(?:selection|consolidation))\b/i,
  },
  {
    id: 'digital_ai_initiative',
    label: 'Digital, AI & Cloud Initiative',
    shortLabel: 'AI / Digital',
    description: 'Active enterprise AI, sovereign cloud, data platform, or digital modernization programme.',
    pattern:
      /\b(?:(?:launch(?:es|ed|ing)?|deploy(?:s|ed|ing|ment)?|roll(?:s|ed|ing)?\s+out|implement(?:s|ed|ing|ation)?|modernis(?:e|es|ed|ing|ation)|moderniz(?:e|es|ed|ing|ation)|transform(?:s|ed|ing|ation)|invest(?:s|ed|ing|ment)?\s+in|build(?:s|ing)?|built|expand(?:s|ed|ing)?|migrat(?:e|es|ed|ing|ion)|adopt(?:s|ed|ing|ion)|unveil(?:s|ed)?|programme|program|initiative|roadmap|strategy|platform\s+launch)[^.!?]{0,60}(?:ai\b|artificial intelligence|genai|generative ai|llm|agentic|machine learning|digital|cloud|sovereign|automation|data platform|data cent(?:er|re)s?|cybersecurity|zero-trust|zero trust|5g)|(?:ai\b|artificial intelligence|genai|generative ai|digital transformation|sovereign cloud|cloud\s+(?:migration|transformation|rollout|programme|program|platform)|data platform|data cent(?:er|re)|cybersecurity\s+(?:programme|program|platform|moderni[sz]ation)|zero-trust|platform launch)[^.!?]{0,60}(?:launch(?:es|ed|ing)?|deploy(?:s|ed|ing|ment)?|roll(?:s|ed|ing)?\s+out|implement(?:s|ed|ing|ation)?|programme|program|initiative|roadmap|invest(?:s|ed|ing|ment)?|modernis(?:e|es|ed|ing|ation)|moderniz(?:e|es|ed|ing|ation)|expand(?:s|ed|ing)?|live))\b/i,
  },
  {
    id: 'strategic_hiring',
    label: 'Strategic Hiring & Team Expansion',
    shortLabel: 'Hiring',
    description: 'Active recruitment for technical, security, data, AI, or transformation leadership roles.',
    // Needs an actual hiring event (a job advert or an explicit recruitment statement)
    pattern:
      /\b(?:is\s+hiring|are\s+hiring|now\s+hiring|hiring\s+(?:for|a|an|of)|job\s+(?:opening|posting|advert|ad|listing)s?|vacanc(?:y|ies)|recruit(?:ing|ment)\s+(?:for|of|drive)|open\s+roles?|seeking\s+(?:a|an)\s+(?:new\s+)?(?:head|director|chief|vp|manager|architect|engineer|lead)|plans?\s+to\s+hire|will\s+hire|headcount\s+(?:growth|increase|expansion))\b/i,
  },
  {
    id: 'financial_fiscal',
    label: 'Financial Catalyst & Fiscal Window',
    shortLabel: 'Financial / FY',
    description: 'Earnings momentum, capex/funding allocation, M&A, or fiscal year-end buying window.',
    pattern:
      /\b(?:revenue|earnings|results|q[1-4]\b|h[12]\b|fy\s*20\d{2}|fiscal|quarter|net\s+profit|profit|margin|capex|capital\s+expenditure|funding|raises|raised|acquisition|acquires?|acquired|acquiring|stake\s+(?:in|increase|purchase|acquisition)|raises?\s+(?:its\s+)?stake|increases?\s+(?:its\s+)?stake|shareholding|equity\s+stake|merger|m&a|ipo|budget|annual\s+report|10-k|10-q|8-k|dividend|guidance)\b/i,
  },
  {
    id: 'regulatory_compliance',
    label: 'Regulatory & Compliance Pressure',
    shortLabel: 'Regulatory',
    description: 'Central bank, sovereign data residency, cybersecurity, or industry regulatory mandate.',
    // A regulator, rule or mandate must be the subject (financial statements and audits are not)
    pattern:
      /\b(?:regulat(?:or|ors|ory|ion|ions|ed)|compliance\s+(?:deadline|mandate|requirement|rule|framework)|cbuae|sama\b|nca\b|ecc-?2|cst\b|citc\b|adgm|difc|qcb|gdpr|pdpl|data\s+residency|data\s+localisation|data\s+localization|sovereign\s+data|central\s+bank\s+(?:circular|directive|rule|guideline)s?|circular|directive|mandate[sd]?|licen[cs](?:e|ed|ing)\b|fined|penalt(?:y|ies))\b/i,
  },
];

const VERTICAL_PROFILES: Record<
  VerticalProfileId,
  { label: string; weights: Record<SignalCategoryId, number> }
> = {
  enterprise_software: {
    label: 'Enterprise Software & Tech',
    weights: {
      leadership_change: 16,
      rfp_tender: 15,
      digital_ai_initiative: 14,
      strategic_hiring: 11,
      financial_fiscal: 10,
      regulatory_compliance: 8,
    },
  },
  financial_services: {
    label: 'Banking & Financial Services',
    weights: {
      regulatory_compliance: 17,
      digital_ai_initiative: 14,
      leadership_change: 14,
      rfp_tender: 12,
      financial_fiscal: 9,
      strategic_hiring: 8,
    },
  },
  education: {
    label: 'Education & Academic',
    weights: {
      financial_fiscal: 17,
      rfp_tender: 16,
      digital_ai_initiative: 12,
      leadership_change: 12,
      regulatory_compliance: 9,
      strategic_hiring: 8,
    },
  },
  enterprise_general: {
    label: 'Enterprise & Operations',
    weights: {
      rfp_tender: 16,
      digital_ai_initiative: 14,
      leadership_change: 14,
      financial_fiscal: 11,
      strategic_hiring: 10,
      regulatory_compliance: 9,
    },
  },
};

export function stripMarkup(text: string): string {
  return String(text || '')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/)[^)]+\)/g, '$1')
    .replace(/(^|\n)\s*#{1,6}\s+/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?=[^\w*]|$)/g, '$1$2')
    .replace(/(^|[^\w_])_([^_\n]+?)_(?=[^\w_]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectVerticalProfile(
  industry: string,
  sellerIndustries?: string[]
): VerticalProfileId {
  const hay = `${industry || ''} ${(sellerIndustries || []).join(' ')}`.toLowerCase();
  if (/(education|university|school|academic|edtech|higher ed|ministry of education)/.test(industry.toLowerCase())) {
    return 'education';
  }
  if (/(bank|financial|fintech|insurance|wealth|capital|asset management|payments)/.test(industry.toLowerCase())) {
    return 'financial_services';
  }
  if (/(software|saas|cloud|telecom|technology|cybersecurity|it services|ai\b|data)/.test(industry.toLowerCase())) {
    return 'enterprise_software';
  }
  if (/(education|university|school|academic)/.test(hay)) {
    return 'education';
  }
  return 'enterprise_general';
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type ParsedDatePrecision = 'day' | 'month' | 'quarter' | 'half' | 'year';

interface ParsedEventDate {
  timestamp: number;
  year: number;
  precision: ParsedDatePrecision;
  periodLabel?: string;
}

function makeUtcDate(year: number, monthIdx: number, day: number): number | null {
  if (year < 2000 || year > 2035 || monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) {
    return null;
  }
  return Date.UTC(year, monthIdx, day);
}

function formatShortMonthYear(timestamp: number): string {
  const d = new Date(timestamp);
  return `${SHORT_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function parseDateString(raw?: string): ParsedEventDate | null {
  const s = String(raw || '').trim();
  if (!s || /^(undated|unknown|recent|n\/a|none|tbd|-|—)$/i.test(s)) return null;

  // 1. ISO YYYY-MM-DD
  const isoDay = s.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoDay) {
    const year = Number(isoDay[1]);
    const month = Number(isoDay[2]) - 1;
    const day = Number(isoDay[3]);
    const ts = makeUtcDate(year, month, day);
    if (ts !== null) return { timestamp: ts, year, precision: 'day' };
  }

  // 2. Day Month Year (e.g. "18 Nov 2026", "14 February 2025")
  const dmy = s.match(
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(20\d{2})\b/i
  );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = MONTH_INDEX[dmy[2].toLowerCase()];
    const year = Number(dmy[3]);
    const ts = makeUtcDate(year, month, day);
    if (ts !== null) return { timestamp: ts, year, precision: 'day' };
  }

  // 3. Month Day, Year (e.g. "Feb 14, 2025", "February 14 2025")
  const mdy = s.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/i
  );
  if (mdy) {
    const month = MONTH_INDEX[mdy[1].toLowerCase()];
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    const ts = makeUtcDate(year, month, day);
    if (ts !== null) return { timestamp: ts, year, precision: 'day' };
  }

  // 4. Year-Month (e.g. "2025-02")
  const ym = s.match(/\b(20\d{2})-(\d{2})\b/);
  if (ym) {
    const year = Number(ym[1]);
    const month = Number(ym[2]) - 1;
    const ts = makeUtcDate(year, month, 15);
    if (ts !== null) return { timestamp: ts, year, precision: 'month' };
  }

  // 5. Month Year (e.g. "Feb 2025", "February 2025")
  const my = s.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(20\d{2})\b/i
  );
  if (my) {
    const month = MONTH_INDEX[my[1].toLowerCase()];
    const year = Number(my[2]);
    const ts = makeUtcDate(year, month, 15);
    if (ts !== null) return { timestamp: ts, year, precision: 'month' };
  }

  // 6. Quarter ("Q1 2025", "Q3 FY2024", "2025 Q1", "Q1'25")
  const qtr =
    s.match(/\bQ([1-4])\s*(?:FY\s*)?(?:'?(\d{2})|(20\d{2}))\b/i) ||
    s.match(/\b(20\d{2})\s*Q([1-4])\b/i);
  if (qtr) {
    const isYearFirst = /^20\d{2}$/.test(qtr[1]);
    const qNum = Number(isYearFirst ? qtr[2] : qtr[1]);
    const rawYear = isYearFirst ? qtr[1] : qtr[3] || `20${qtr[2]}`;
    const year = Number(rawYear);
    const monthIdx = (qNum - 1) * 3 + 1;
    const ts = makeUtcDate(year, monthIdx, 15);
    if (ts !== null) {
      return { timestamp: ts, year, precision: 'quarter', periodLabel: `Q${qNum} ${year}` };
    }
  }

  // 7. Half-year ("H1 2022", "H2 FY2024")
  const half = s.match(/\bH([12])\s*(?:FY\s*)?(20\d{2})\b/i);
  if (half) {
    const hNum = Number(half[1]);
    const year = Number(half[2]);
    const monthIdx = hNum === 1 ? 2 : 8;
    const ts = makeUtcDate(year, monthIdx, 30);
    if (ts !== null) {
      return { timestamp: ts, year, precision: 'half', periodLabel: `H${hNum} ${year}` };
    }
  }

  // 8. Fiscal year ("FY2024", "FY 2024", "FY24")
  const fy = s.match(/\bFY\s*(?:'?(\d{2})|(20\d{2}))\b/i);
  if (fy) {
    const year = Number(fy[2] || `20${fy[1]}`);
    const ts = makeUtcDate(year, 11, 31);
    if (ts !== null) {
      return { timestamp: ts, year, precision: 'year', periodLabel: `FY${year}` };
    }
  }

  // 9. Bare year ("2022", "2025")
  const bareYear = s.match(/\b(20\d{2})\b/);
  if (bareYear) {
    const year = Number(bareYear[1]);
    const ts = makeUtcDate(year, 5, 30);
    if (ts !== null) return { timestamp: ts, year, precision: 'year' };
  }

  return null;
}

/**
 * Extracts explicit historical fiscal/reporting periods from a signal's title or summary
 * (e.g. "FY2024 results", "H1 2022", "2023 annual report") while ignoring forward-looking
 * roadmaps ("Vision 2030", "by 2028") or company founding years ("founded in 2015").
 */
function extractHistoricalEventDateFromText(contextText?: string): ParsedEventDate | null {
  const text = String(contextText || '').trim();
  if (!text) return null;

  const currentYear = new Date().getUTCFullYear();
  const candidates: ParsedEventDate[] = [];

  // Strip forward-looking / founding phrases so they aren't mistaken for event dates
  const cleaned = text
    .replace(/\b(?:vision|by|until|through|target(?:ing)?|roadmap|plan(?:ned)?|strategy|horizon|outlook|forecast|expected\s+in|founded\s+in|established\s+in|since)\s+(?:Q[1-4]\s+)?(?:FY\s*)?20\d{2}\b/gi, '')
    .replace(/\b20\d{2}\s*[–-]\s*20\d{2}\b/g, '');

  const patterns: RegExp[] = [
    /\bH[12]\s*(?:FY\s*)?20\d{2}\b/gi,
    /\bQ[1-4]\s*(?:FY\s*)?20\d{2}\b/gi,
    /\bFY\s*20\d{2}\b/gi,
    /\b(20(?:1\d|2\d))\s+(?:full[- ]year|annual|financial|fiscal|earnings|results|revenue|report|10-k|filing|audit|performance)\b/gi,
    /\b(?:results|earnings|annual report|financials|report|filing)\s+(?:for\s+)?(?:FY\s*)?(20(?:1\d|2\d))\b/gi,
  ];

  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleaned)) !== null) {
      const parsed = parseDateString(m[0]);
      if (parsed && parsed.year <= currentYear) {
        candidates.push(parsed);
      }
    }
  }

  if (candidates.length === 0) return null;
  // Pick the most recent historical reporting period mentioned in the text
  candidates.sort((a, b) => b.timestamp - a.timestamp);
  return candidates[0];
}

function computeRecency(
  publishedDate?: string,
  contextText?: string
): { multiplier: number; label: string; hasVerifiedDate: boolean } {
  const fromField = parseDateString(publishedDate);
  const fromContext = extractHistoricalEventDateFromText(contextText);

  let effective: ParsedEventDate | null = fromField;
  if (!effective && fromContext) {
    effective = fromContext;
  } else if (effective && fromContext) {
    const gapDays = Math.floor((effective.timestamp - fromContext.timestamp) / (1000 * 60 * 60 * 24));
    // If title/summary explicitly references a much older fiscal/event period (e.g. FY2024 or H1 2022)
    // than a fresh scrape/republish date, anchor recency to the actual event period
    if (gapDays > 120) {
      effective = fromContext;
    }
  }

  if (!effective) {
    return { multiplier: 0.35, label: 'Undated', hasVerifiedDate: false };
  }

  const now = Date.now();
  const ageDays = Math.floor((now - effective.timestamp) / (1000 * 60 * 60 * 24));

  // Future-dated / ahead-of-clock seed dates: never mislabel as "Last 14d"
  if (ageDays < 0) {
    const label =
      effective.precision === 'year'
        ? String(effective.year)
        : effective.periodLabel || formatShortMonthYear(effective.timestamp);
    return { multiplier: 0.9, label, hasVerifiedDate: true };
  }

  if (ageDays <= 14 && effective.precision === 'day') {
    return { multiplier: 1.0, label: 'Last 14d', hasVerifiedDate: true };
  }
  if (ageDays <= 30) {
    return {
      multiplier: 0.96,
      label:
        effective.precision === 'day'
          ? `${ageDays}d ago`
          : effective.periodLabel || formatShortMonthYear(effective.timestamp),
      hasVerifiedDate: true,
    };
  }
  if (ageDays <= 90) {
    return {
      multiplier: 0.88,
      label:
        effective.precision === 'day'
          ? `${ageDays}d ago`
          : effective.periodLabel || formatShortMonthYear(effective.timestamp),
      hasVerifiedDate: true,
    };
  }
  if (ageDays <= 180) {
    return {
      multiplier: 0.7,
      label:
        effective.precision === 'year'
          ? String(effective.year)
          : effective.periodLabel || formatShortMonthYear(effective.timestamp),
      hasVerifiedDate: true,
    };
  }
  if (ageDays <= 365) {
    return {
      multiplier: 0.5,
      label:
        effective.precision === 'year'
          ? String(effective.year)
          : effective.periodLabel || formatShortMonthYear(effective.timestamp),
      hasVerifiedDate: true,
    };
  }
  if (ageDays <= 730) {
    return {
      multiplier: 0.32,
      label:
        effective.precision === 'year'
          ? String(effective.year)
          : effective.precision === 'quarter' || effective.precision === 'half'
            ? effective.periodLabel || String(effective.year)
            : '1y+ ago',
      hasVerifiedDate: true,
    };
  }
  return {
    multiplier: 0.22,
    label: String(effective.year),
    hasVerifiedDate: true,
  };
}

const BOILERPLATE_URL_PATTERNS: RegExp[] = [
  /reuters\.com\/markets\/companies\b/i,
  /finance\.yahoo\.com\/quote\b/i,
  /bloomberg\.com\/quote\b/i,
  /google\.com\/finance\b/i,
  /marketwatch\.com\/investing\/stock\b/i,
  /investing\.com\/equities\b/i,
  /tradingview\.com\/symbols\b/i,
  /morningstar\.com\/stocks\b/i,
  /nasdaq\.com\/market-activity\/stocks\b/i,
  /wsj\.com\/market-data\/quotes\b/i,
  /\/(?:pricing|products|solutions|services|features|about|about-us|contact|contact-us|company|overview|platform|legal|privacy|terms|login|signin|signup|register|faq|help|support)\/?(?:\?.*)?$/i,
];

const BOILERPLATE_TITLE_PATTERNS: RegExp[] = [
  /\b(stock price|share price|quote & news|stock quote|company profile & overview)\b/i,
  /^(products|solutions|services|pricing|about us|contact us|home|overview|platform)(\s*[|\-–—:]\s*.+)?$/i,
];

function isBoilerplateNonEvent(
  item: { title: string; summary: string; sourceUrl: string; sourceType?: SourceType },
  hasVerifiedDate: boolean
): boolean {
  if (hasVerifiedDate) return false;
  if (item.sourceType === 'Rep context') return false;

  const url = String(item.sourceUrl || '').trim();
  const title = String(item.title || '').trim();

  if (url && BOILERPLATE_URL_PATTERNS.some((re) => re.test(url))) {
    return true;
  }
  if (title && BOILERPLATE_TITLE_PATTERNS.some((re) => re.test(title))) {
    return true;
  }
  // Undated root homepage URLs (e.g. https://example.com or https://example.com/) with generic title
  if (url) {
    try {
      const parsedUrl = new URL(url);
      if (parsedUrl.pathname === '/' || parsedUrl.pathname === '') {
        if (!/\b(announc|launch|appoint|award|tender|rfp|acquir|partner|mandate|directive|hiring)\b/i.test(`${title} ${item.summary}`)) {
          return true;
        }
      }
    } catch {
      // Ignore invalid URL syntax
    }
  }
  return false;
}

function computeCredibility(sourceType?: SourceType, label?: ClaimLabel): number {
  if (label === 'Gap' || label === 'Unknown') return 0.45;
  if (label === 'Hypothesis') return 0.65;
  switch (sourceType) {
    case 'Official / Registry':
    case 'Company release':
      return 1.0;
    case 'Major news':
    case 'Job advert':
      return 0.93;
    case 'Rep context':
      return 0.92;
    case 'Industry data':
      return 0.82;
    case 'Blog / Opinion':
      return 0.65;
    default:
      return label === 'Known' ? 0.92 : 0.78;
  }
}

export function computeAccountSignalScore(
  account: AccountRecord,
  sellerProfile?: SellerProfile
): AccountSignalScore {
  const verticalId = detectVerticalProfile(account.industry, sellerProfile?.icpIndustries);
  const vertical = VERTICAL_PROFILES[verticalId];
  const isParked = account.timingVerdict === 'Leave until';

  // Collect all unique public signals from account.signals + brief.yearTimeline
  const sensitiveSignals: AccountSignalScore['sensitiveSignals'] = [];
  const rawSafeEvidence: Array<{
    id: string;
    title: string;
    summary: string;
    publishedDate: string;
    sourceName: string;
    sourceType: SourceType;
    sourceUrl: string;
    label: ClaimLabel;
    catalogueId?: string;
    group?: string;
    recency: { multiplier: number; label: string; hasVerifiedDate: boolean };
  }> = [];

  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();

  const registerIfUnique = (url: string, title: string): boolean => {
    const normUrl = url.trim().toLowerCase().replace(/\/+$/, '');
    const normTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 64);
    if (normUrl && seenUrls.has(normUrl)) return false;
    if (normTitle && seenTitles.has(normTitle)) return false;
    if (normUrl) seenUrls.add(normUrl);
    if (normTitle) seenTitles.add(normTitle);
    return true;
  };

  const doNotRaiseMatcher = buildAccountDoNotRaiseMatcher(account, sellerProfile?.companyName);

  const cleanSourceName = (raw?: string | null, url?: string | null): string => {
    const s = String(raw || '').trim();
    if (/\.blob\.core\.windows\.net$/i.test(s) || /\.s3\.amazonaws\.com$/i.test(s)) {
      return `${account.name} Disclosure`;
    }
    if (!s && url && /(?:\.blob\.core\.windows\.net|\.s3\.amazonaws\.com)/i.test(url)) {
      return `${account.name} Disclosure`;
    }
    return s || account.domain;
  };

  for (const sig of account.signals || []) {
    if (!sig || !sig.title) continue;
    const cleanTitle = stripMarkup(displaySignalTitle(sig.title, sig.summary));
    const cleanSummary = stripMarkup(displaySignalSummary(sig.summary || sig.title, sig.title));
    if (sig.doNotMention) {
      sensitiveSignals.push({
        id: sig.id,
        title: cleanTitle,
        reason: sig.doNotMentionReason,
        publishedDate: sig.publishedDate || '',
        sourceName: sig.sourceName || 'Public source',
        sourceUrl: sig.sourceUrl || '',
      });
      continue;
    }

    // Shared gate: Do-Not-Raise topics, profile pages, wrong entity/country, stale (>18 months)
    if (getSignalExclusionReason(account, sig, { matcher: doNotRaiseMatcher })) continue;

    const recency = computeRecency(sig.publishedDate, `${cleanTitle} ${cleanSummary}`);
    if (
      isBoilerplateNonEvent(
        {
          title: cleanTitle,
          summary: cleanSummary,
          sourceUrl: sig.sourceUrl || '',
          sourceType: sig.sourceType,
        },
        recency.hasVerifiedDate
      )
    ) {
      continue;
    }

    if (!registerIfUnique(sig.sourceUrl || '', cleanTitle)) continue;

    rawSafeEvidence.push({
      id: sig.id,
      title: cleanTitle,
      summary: cleanSummary,
      publishedDate: sig.publishedDate || '',
      sourceName: cleanSourceName(sig.sourceName, sig.sourceUrl),
      sourceType: sig.sourceType || 'Major news',
      sourceUrl: sig.sourceUrl || '',
      label: sig.label || 'Assumed',
      catalogueId: sig.catalogueId,
      group: sig.group,
      recency,
    });
  }

  const timelineItems = account.brief?.yearTimeline || [];
  for (let idx = 0; idx < timelineItems.length; idx++) {
    const ev = timelineItems[idx];
    if (!ev || !ev.event) continue;
    const cleanEvent = stripMarkup(ev.event);
    const headline = cleanEvent.split(/(?<=[.!?])\s+/)[0].slice(0, 125);
    const publishedDate = ev.date || '';
    if (
      getSignalExclusionReason(
        account,
        { title: headline, summary: cleanEvent, sourceUrl: ev.sourceUrl || '', publishedDate, origin: 'public_news' },
        { matcher: doNotRaiseMatcher }
      )
    ) {
      continue;
    }
    const recency = computeRecency(publishedDate, cleanEvent);

    if (
      isBoilerplateNonEvent(
        {
          title: headline,
          summary: cleanEvent,
          sourceUrl: ev.sourceUrl || '',
          sourceType: ev.sourceType,
        },
        recency.hasVerifiedDate
      )
    ) {
      continue;
    }

    if (!registerIfUnique(ev.sourceUrl || '', headline)) continue;

    rawSafeEvidence.push({
      id: `tl-${account.id}-${idx}`,
      title: headline,
      summary: cleanEvent,
      publishedDate,
      sourceName: cleanSourceName(ev.sourceName, ev.sourceUrl),
      sourceType: ev.sourceType || 'Major news',
      sourceUrl: ev.sourceUrl || '',
      label: ev.label || 'Assumed',
      recency,
    });
  }

  // Classify every safe signal into its matching trigger category (or categories)
  const bucketMap = new Map<SignalCategoryId, Array<ScoredSignalEvidence & { hasVerifiedDate: boolean }>>();
  for (const def of CATEGORY_DEFINITIONS) {
    bucketMap.set(def.id, []);
  }

  for (const item of rawSafeEvidence) {
    const hay = `${item.title} ${item.summary}`;
    const credibility = computeCredibility(item.sourceType, item.label);
    const evidence: ScoredSignalEvidence & { hasVerifiedDate: boolean } = {
      id: item.id,
      title: item.title,
      summary: item.summary,
      publishedDate: item.publishedDate,
      sourceName: item.sourceName,
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl,
      label: item.label,
      recencyLabel: item.recency.label,
      recencyMultiplier: item.recency.multiplier,
      credibilityMultiplier: credibility,
      hasVerifiedDate: item.recency.hasVerifiedDate,
    };

    // Explicit hints from the source type / research group, then keyword evidence.
    // Each source counts in ONE category so a single page can never fake convergence.
    const hinted: SignalCategoryId[] = [];
    if (item.sourceType === 'Job advert') hinted.push('strategic_hiring');
    if (item.group === 'tenders') hinted.push('rfp_tender');
    if (item.group === 'rules') hinted.push('regulatory_compliance');

    const isEquityOrStakeNews =
      /\b(?:stake\s+in|raises?\s+(?:its\s+)?stake|increases?\s+(?:its\s+)?stake|shareholding|acquires?\s+(?:a\s+)?(?:\d+%\s+)?stake|equity\s+stake|acquires?\s+majority|takeover|buyout)\b/i.test(
        hay
      );
    const isHiringOnly =
      item.sourceType === 'Job advert' ||
      /\b(?:is\s+hiring|now\s+hiring|job\s+(?:opening|posting|advert|listing)|open\s+role|vacancy|hiring\s+a\s+(?:senior\s+)?(?:manager|lead|engineer|architect|specialist))\b/i.test(
        item.title
      );

    const evidenced = CATEGORY_DEFINITIONS.filter((def) => {
      if (!def.pattern.test(hay)) return false;
      if (def.id === 'leadership_change' && !SENIOR_ROLE_RE.test(hay)) return false;
      // R2: Acquisitions / stake increases belong in Financial, not RFP / Tender
      if (def.id === 'rfp_tender' && isEquityOrStakeNews) return false;
      // R2: Hiring / job ads belong in Strategic Hiring, not Digital & AI Initiative
      if (def.id === 'digital_ai_initiative' && isHiringOnly) return false;
      return true;
    }).map((def) => def.id);
    const candidates = [
      ...hinted.filter((id) => id === 'strategic_hiring' || evidenced.includes(id) || item.group === 'tenders' || item.group === 'rules'),
      ...evidenced
        .filter((id) => !hinted.includes(id))
        .sort((a, b) => vertical.weights[b] - vertical.weights[a]),
    ];
    const prioritized = candidates.slice(0, 1);

    for (const catId of prioritized) {
      bucketMap.get(catId)!.push(evidence);
    }
  }

  // Incorporate explicit timing verdict context if tender open / replace with installedBaseTiming
  if (
    (account.timingVerdict === 'Approach now: tender open' ||
      account.timingVerdict === 'Approach now: replace') &&
    bucketMap.get('rfp_tender')!.length === 0 &&
    account.installedBaseTiming
  ) {
    const t = account.installedBaseTiming;
    const cleanBasis = stripMarkup(t.basisLine);
    const recency = computeRecency(t.basisDate, cleanBasis);
    bucketMap.get('rfp_tender')!.push({
      id: `timing-${account.id}`,
      title: `${account.timingVerdict}: ${t.currentTools}`,
      summary: cleanBasis,
      publishedDate: t.basisDate || '',
      sourceName: t.basisSourceName || account.domain,
      sourceType: t.basisSourceType || 'Major news',
      sourceUrl: t.basisSourceUrl || '',
      label: t.basisLabel || 'Assumed',
      recencyLabel: recency.label,
      recencyMultiplier: recency.multiplier,
      credibilityMultiplier: computeCredibility(t.basisSourceType, t.basisLabel),
      hasVerifiedDate: recency.hasVerifiedDate,
    });
  }

  // Several outlets reporting the same event are shown once (strongest source first);
  // the others are kept as "also reported by" and still corroborate the category.
  for (const [catId, items] of bucketMap) {
    bucketMap.set(catId, collapseSameEvent(items, catId));
  }

  // Score each category transparently
  let datedCategoryCount = 0;
  const categories: ScoredTriggerCategory[] = CATEGORY_DEFINITIONS.map((def) => {
    const items = bucketMap.get(def.id) || [];
    const verticalWeight = vertical.weights[def.id];
    if (items.length === 0) {
      return {
        id: def.id,
        label: def.label,
        shortLabel: def.shortLabel,
        description: def.description,
        verticalWeight,
        pointsEarned: 0,
        matched: false,
        corroborated: false,
        signals: [],
      };
    }

    // Sort signals within category by strength (recency * credibility) descending
    const sorted = [...items].sort(
      (a, b) =>
        b.recencyMultiplier * b.credibilityMultiplier -
        a.recencyMultiplier * a.credibilityMultiplier
    );
    const strongest = sorted[0];
    const hasDatedSignal = sorted.some((s) => s.hasVerifiedDate && s.recencyMultiplier >= 0.5);
    if (hasDatedSignal) datedCategoryCount += 1;

    const corroborated =
      (sorted.length >= 2 || sorted.some((s) => (s.alsoReportedBy?.length ?? 0) > 0)) &&
      sorted.some((s) => s.hasVerifiedDate);
    // Uncorroborated single-source categories earn up to 85% of weight; corroborated earn up to 100%
    const corroborationFactor = corroborated ? 1.0 : 0.85;
    const rawPts =
      verticalWeight *
      strongest.recencyMultiplier *
      strongest.credibilityMultiplier *
      corroborationFactor;
    const pointsEarned = Math.min(verticalWeight, Math.max(1, Math.round(rawPts)));

    const publicSignals: ScoredSignalEvidence[] = sorted.map(({ hasVerifiedDate: _unused, ...rest }) => rest);

    return {
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      description: def.description,
      verticalWeight,
      pointsEarned,
      matched: true,
      corroborated,
      signals: publicSignals,
    };
  });

  const matchedCategories = categories
    .filter((c) => c.matched)
    .sort((a, b) => b.pointsEarned - a.pointsEarned);
  const unobservedCategories = categories.filter((c) => !c.matched);
  const matchedCategoryCount = matchedCategories.length;

  // ICP Vertical & Region Fit Bonus (max +6)
  let icpFitBonus = 0;
  if (sellerProfile) {
    const accInd = (account.industry || '').toLowerCase();
    const accReg = (account.region || '').toLowerCase();
    const indMatch = (sellerProfile.icpIndustries || []).some(
      (i) => i && (accInd.includes(i.toLowerCase()) || i.toLowerCase().includes(accInd))
    );
    const regMatch = (sellerProfile.icpRegions || []).some(
      (r) => r && (accReg.includes(r.toLowerCase()) || r.toLowerCase().includes(accReg))
    );
    if (indMatch) icpFitBonus += 4;
    if (regMatch) icpFitBonus += 2;
  }

  const basePoints = matchedCategories.reduce((sum, c) => sum + c.pointsEarned, 0);

  // Multi-Signal Convergence Bonus & Single-Signal Cap (spread cleanly across 15–96)
  let convergenceBonus = 0;
  let score = 0;
  let tier: ConvergenceTier = 'minimal';
  let tierLabel = 'No Active Triggers';
  let cappedBySingleSignal = false;
  let summaryLine = '';

  if (isParked) {
    score = Math.min(22, Math.max(8, Math.round(basePoints * 0.25)));
    tier = 'parked';
    tierLabel = 'Parked · Freeze';
    summaryLine = account.leaveUntilLabel
      ? `Frozen until ${account.leaveUntilLabel} — deprioritized even if isolated mentions appear.`
      : 'Account currently in change freeze — deprioritized until timing opens.';
  } else if (matchedCategoryCount === 0) {
    score = Math.min(18, icpFitBonus);
    tier = 'minimal';
    tierLabel = 'No Active Triggers';
    summaryLine = 'No dated buying triggers detected yet — refresh brief or monitor for change.';
  } else if (matchedCategoryCount === 1) {
    // Core client rule: a single isolated trigger (e.g. "mentioned AI") MUST NEVER rank hot
    const uncapped = basePoints + icpFitBonus;
    score = Math.min(36, Math.max(15, uncapped));
    cappedBySingleSignal = true;
    tier = 'single_signal';
    tierLabel = 'Single Signal · Monitor';
    summaryLine = `Only 1 trigger (${matchedCategories[0].shortLabel}) detected — capped until a 2nd converging signal confirms timing.`;
  } else if (matchedCategoryCount === 2) {
    convergenceBonus = datedCategoryCount >= 2 ? 6 : datedCategoryCount === 1 ? 3 : 0;
    score = Math.min(68, Math.max(15, basePoints + convergenceBonus + icpFitBonus));
    tier = 'emerging';
    tierLabel = datedCategoryCount >= 1 ? 'Emerging Momentum' : 'Undated Signals · Monitor';
    summaryLine =
      datedCategoryCount >= 1
        ? `2 converging triggers (${matchedCategories.map((c) => c.shortLabel).join(' + ')}) point to an active window.`
        : `2 undated mentions (${matchedCategories.map((c) => c.shortLabel).join(' + ')}) — verify fresh dated catalysts before outreach.`;
  } else {
    if (matchedCategoryCount >= 6) {
      convergenceBonus = datedCategoryCount >= 5 ? 16 : datedCategoryCount >= 3 ? 11 : 5;
    } else if (matchedCategoryCount === 5) {
      convergenceBonus = datedCategoryCount >= 4 ? 14 : datedCategoryCount >= 3 ? 9 : 4;
    } else if (matchedCategoryCount === 4) {
      convergenceBonus = datedCategoryCount >= 3 ? 11 : datedCategoryCount >= 2 ? 7 : 3;
    } else {
      convergenceBonus = datedCategoryCount >= 3 ? 8 : datedCategoryCount >= 2 ? 5 : 2;
    }
    score = Math.min(96, Math.max(15, basePoints + convergenceBonus + icpFitBonus));
    const qualifiesHigh = datedCategoryCount >= 2 && score >= 58;
    tier = qualifiesHigh ? 'high_convergence' : 'emerging';
    tierLabel = qualifiesHigh
      ? 'High Convergence'
      : datedCategoryCount >= 1
        ? 'Emerging Momentum'
        : 'Stale / Undated Signals';
    const topThree = matchedCategories
      .slice(0, 3)
      .map((c) => c.shortLabel)
      .join(' + ');
    summaryLine = qualifiesHigh
      ? `${matchedCategoryCount} converging triggers (${topThree}${
          matchedCategoryCount > 3 ? ` +${matchedCategoryCount - 3}` : ''
        }) confirm a high-priority buying window.`
      : `${matchedCategoryCount} trigger categories detected (${topThree}), but most signals are older or undated — monitor for fresher catalysts.`;
  }

  return {
    score,
    tier,
    tierLabel,
    verticalId,
    // Show the account's own industry; the vertical profile only sets category weights
    verticalLabel: (account.industry || '').trim() || vertical.label,
    matchedCategoryCount,
    totalSafeSignalCount: rawSafeEvidence.length,
    basePoints,
    convergenceBonus,
    icpFitBonus,
    cappedBySingleSignal,
    parkedByFreeze: isParked,
    summaryLine,
    categories,
    matchedCategories,
    unobservedCategories,
    sensitiveSignals,
  };
}
