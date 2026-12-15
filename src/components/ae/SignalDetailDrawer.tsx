import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Calendar,
  Clock,
  ExternalLink,
  Globe,
  Send,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { AccountRecord, SignalItem } from '../../types/whyline';
import { AccountSignalScore } from '../../utils/signalScoring';
import {
  AccountLogo,
  CatalogueBadge,
  ClaimBadge,
  SourceTypeBadge,
  TimingBadge,
} from '../shared/UiPrimitives';
import { SignalScoreBadge } from '../shared/SignalScoreBadge';

export interface SignalDetailDrawerProps {
  open: boolean;
  account: AccountRecord | null;
  signal: SignalItem | null;
  signalScore: AccountSignalScore | null;
  referenceNowMs?: number;
  onClose: () => void;
  onSelectSignal?: (signal: SignalItem) => void;
  onActNow: (accountId: string) => void;
  onOpenBrief: (accountId: string) => void;
  onInspectTiming?: (accountId: string) => void;
  onInspectScore?: (accountId: string) => void;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const MONTH_PATTERN =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';

/**
 * Strips raw markdown formatting (**bold**, __bold__, *italic*, _italic_, [text](url),
 * ==highlight==, backticks, headings, and inline [n] / claim tags) so raw syntax
 * never leaks into signal headlines or summaries.
 */
export function sanitizeSignalText(text?: string | null): string {
  if (!text) return '';
  let out = String(text);
  // Markdown links: [label](url) -> label
  out = out.replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/gi, '$1');
  // Nested or plain highlight/bold/italic markers (run twice to unwrap nested combos like **==x==**)
  for (let i = 0; i < 2; i += 1) {
    out = out
      .replace(/==([^=]+)==/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/(^|[\s([{"'—–-])\*([^*\n]+?)\*(?=$|[\s.,;:!?)\]}"'—–-])/g, '$1$2')
      .replace(/(^|[\s([{"'—–-])_([^_\n]+?)_(?=$|[\s.,;:!?)\]}"'—–-])/g, '$1$2');
  }
  out = out
    // Strip stray unmatched bold/highlight/code markers left behind by snippet truncation
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/==/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(
      /\s*\[(?:win-\d+(?:\s*,\s*win-\d+)*|dossier|Product\s*Spec|Wins|Profile|Services|Seller\s*Profile|Rep\s*Context|Hypothesis|Assumed|Known|Gap|Unknown)\]/gi,
      ''
    )
    .replace(/\s*\[https?:\/\/[^\]]+\]/gi, '')
    .replace(/\s*\[\d{1,3}(?:\s*,\s*\d{1,3})*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

interface ParsedDateToken {
  year: number;
  month?: number;
  day?: number;
  label: string;
  timestamp: number;
}

function parseExplicitDateString(rawInput?: string): ParsedDateToken | null {
  const raw = String(rawInput || '').trim();
  if (!raw || /^(?:recent|undated|unknown|n\/a|none|tbd|current|ongoing)$/i.test(raw)) {
    return null;
  }

  // 1. ISO YYYY-MM-DD
  const isoDay = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoDay) {
    const year = Number(isoDay[1]);
    const month = Number(isoDay[2]) - 1;
    const day = Number(isoDay[3]);
    if (year >= 1995 && year <= 2035 && month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return {
        year,
        month,
        day,
        label: `${day} ${MONTH_SHORT[month]} ${year}`,
        timestamp: Date.UTC(year, month, day),
      };
    }
  }

  // 2. ISO YYYY-MM
  const isoMonth = raw.match(/\b(\d{4})-(\d{2})\b/);
  if (isoMonth) {
    const year = Number(isoMonth[1]);
    const month = Number(isoMonth[2]) - 1;
    if (year >= 1995 && year <= 2035 && month >= 0 && month <= 11) {
      return {
        year,
        month,
        label: `${MONTH_SHORT[month]} ${year}`,
        timestamp: Date.UTC(year, month, 15),
      };
    }
  }

  // 3. DD Mon YYYY (e.g. 12 Dec 2026)
  const dmy = raw.match(new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_PATTERN})\\.?\\s+(\\d{4})\\b`, 'i'));
  if (dmy) {
    const day = Number(dmy[1]);
    const month = MONTH_INDEX[dmy[2].toLowerCase()];
    const year = Number(dmy[3]);
    if (month !== undefined && year >= 1995 && year <= 2035 && day >= 1 && day <= 31) {
      return {
        year,
        month,
        day,
        label: `${day} ${MONTH_SHORT[month]} ${year}`,
        timestamp: Date.UTC(year, month, day),
      };
    }
  }

  // 4. Mon DD, YYYY (e.g. Feb 14, 2025)
  const mdy = raw.match(new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, 'i'));
  if (mdy) {
    const month = MONTH_INDEX[mdy[1].toLowerCase()];
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    if (month !== undefined && year >= 1995 && year <= 2035 && day >= 1 && day <= 31) {
      return {
        year,
        month,
        day,
        label: `${day} ${MONTH_SHORT[month]} ${year}`,
        timestamp: Date.UTC(year, month, day),
      };
    }
  }

  // 5. Mon YYYY (e.g. Feb 2025)
  const my = raw.match(new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{4})\\b`, 'i'));
  if (my) {
    const month = MONTH_INDEX[my[1].toLowerCase()];
    const year = Number(my[2]);
    if (month !== undefined && year >= 1995 && year <= 2035) {
      return {
        year,
        month,
        label: `${MONTH_SHORT[month]} ${year}`,
        timestamp: Date.UTC(year, month, 15),
      };
    }
  }

  // 6. Q1-Q4 YYYY or H1/H2 YYYY or FY YYYY
  const qy = raw.match(/\bQ([1-4])\s*['’]?(20\d{2})\b/i);
  if (qy) {
    const q = Number(qy[1]);
    const year = Number(qy[2]);
    const month = (q - 1) * 3 + 1;
    return {
      year,
      month,
      label: `Q${q} ${year}`,
      timestamp: Date.UTC(year, month, 15),
    };
  }

  const hy = raw.match(/\bH([12])\s*['’]?(20\d{2})\b/i);
  if (hy) {
    const h = Number(hy[1]);
    const year = Number(hy[2]);
    const month = h === 1 ? 3 : 9;
    return {
      year,
      month,
      label: `H${h} ${year}`,
      timestamp: Date.UTC(year, month, 15),
    };
  }

  const fy = raw.match(/\bFY\s*['’]?(20\d{2})\b/i);
  if (fy) {
    const year = Number(fy[1]);
    return {
      year,
      label: `FY ${year}`,
      timestamp: Date.UTC(year, 6, 1),
    };
  }

  // 7. Standalone year (e.g. "2022")
  const yOnly = raw.match(/^\s*(199\d|20[0-3]\d)\s*$/);
  if (yOnly) {
    const year = Number(yOnly[1]);
    return {
      year,
      label: `${year}`,
      timestamp: Date.UTC(year, 6, 1),
    };
  }

  return null;
}

function extractHistoricalDateFromTitle(title: string | undefined, maxYear: number): ParsedDateToken | null {
  const clean = sanitizeSignalText(title);
  if (!clean) return null;
  // Ignore long-range strategic target years such as "Vision 2030" or "Net Zero 2050"
  const scrubbed = clean.replace(
    /\b(?:vision|strategy|agenda|roadmap|plan|target|net[\s-]?zero|by)\s+20[2-9]\d\b/gi,
    ''
  );

  const candidates: ParsedDateToken[] = [];

  const dmyRe = new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_PATTERN})\\.?\\s+(20[0-2]\\d)\\b`, 'gi');
  for (const m of scrubbed.matchAll(dmyRe)) {
    const parsed = parseExplicitDateString(m[0]);
    if (parsed && parsed.year <= maxYear) candidates.push(parsed);
  }

  const mdyRe = new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(\\d{1,2}),?\\s+(20[0-2]\\d)\\b`, 'gi');
  for (const m of scrubbed.matchAll(mdyRe)) {
    const parsed = parseExplicitDateString(m[0]);
    if (parsed && parsed.year <= maxYear) candidates.push(parsed);
  }

  const myRe = new RegExp(`\\b(${MONTH_PATTERN})\\.?\\s+(20[0-2]\\d)\\b`, 'gi');
  for (const m of scrubbed.matchAll(myRe)) {
    const parsed = parseExplicitDateString(m[0]);
    if (parsed && parsed.year <= maxYear) candidates.push(parsed);
  }

  const qyRe = /\b(?:Q[1-4]|H[12]|FY)\s*['’]?(20[0-2]\d)\b/gi;
  for (const m of scrubbed.matchAll(qyRe)) {
    const parsed = parseExplicitDateString(m[0]);
    if (parsed && parsed.year <= maxYear) candidates.push(parsed);
  }

  const bareYearRe = /\b(201[5-9]|202[0-9])\b/g;
  for (const m of scrubbed.matchAll(bareYearRe)) {
    const year = Number(m[1]);
    if (year <= maxYear && !candidates.some((c) => c.year === year)) {
      candidates.push({
        year,
        label: `${year}`,
        timestamp: Date.UTC(year, 6, 1),
      });
    }
  }

  if (candidates.length === 0) return null;
  // Pick the most recent explicit non-future date referenced in the headline
  candidates.sort((a, b) => b.timestamp - a.timestamp);
  return candidates[0];
}

export interface ResolvedSignalDate {
  hasDate: boolean;
  eventDateLabel: string;
  timestamp: number | null;
  ageDays: number | null;
  recencyLabel: string | null;
  isRecent30d: boolean;
  isRecent90d: boolean;
  isRecent180d: boolean;
}

/**
 * Resolves the true event date separately from crawl/found date so old events
 * (e.g. 2022 or Feb 2025) are never mislabeled as "Last 14d" and undated items
 * always show "Undated" instead of "Recent".
 */
export function resolveSignalEventDate(
  publishedDate?: string,
  title?: string,
  _summary?: string,
  referenceNowMs?: number
): ResolvedSignalDate {
  const refMs = referenceNowMs ?? Date.now();
  const refYear = new Date(refMs).getUTCFullYear();
  const parsedPub = parseExplicitDateString(publishedDate);
  const headlineDate = extractHistoricalDateFromTitle(title, refYear);

  let chosen: ParsedDateToken | null = parsedPub;
  if (!chosen && headlineDate) {
    chosen = headlineDate;
  } else if (chosen && headlineDate) {
    // If publishedDate looks like a recent scrape date (within 21d of refMs) while the
    // headline explicitly references a strictly older historical date (>90d older),
    // trust the explicit headline date instead of mislabeling an old event as Last 14d.
    const looksLikeCrawlDate = Math.abs(refMs - chosen.timestamp) <= 21 * 86_400_000;
    const headlineMuchOlder = chosen.timestamp - headlineDate.timestamp > 90 * 86_400_000;
    if (looksLikeCrawlDate && headlineMuchOlder && headlineDate.year < chosen.year) {
      chosen = headlineDate;
    }
  }

  if (!chosen) {
    return {
      hasDate: false,
      eventDateLabel: 'Undated',
      timestamp: null,
      ageDays: null,
      recencyLabel: null,
      isRecent30d: false,
      isRecent90d: false,
      isRecent180d: false,
    };
  }

  const ageDays = Math.max(0, Math.floor((refMs - chosen.timestamp) / 86_400_000));
  let recencyLabel: string;
  if (ageDays === 0) recencyLabel = 'Today';
  else if (ageDays === 1) recencyLabel = '1d ago';
  else if (ageDays <= 45) recencyLabel = `${ageDays}d ago`;
  else if (ageDays <= 330) recencyLabel = `${Math.max(1, Math.round(ageDays / 30))}mo ago`;
  else recencyLabel = `${Math.max(1, Math.floor(ageDays / 365))}y+ ago`;

  return {
    hasDate: true,
    eventDateLabel: chosen.label,
    timestamp: chosen.timestamp,
    ageDays,
    recencyLabel,
    isRecent30d: ageDays <= 30,
    isRecent90d: ageDays <= 90,
    isRecent180d: ageDays <= 180,
  };
}

const STOCK_QUOTE_URL_RE =
  /(?:reuters\.com\/markets\/companies\/|finance\.yahoo\.com\/quote\/|bloomberg\.com\/quote\/|investing\.com\/equities\/|marketwatch\.com\/investing\/stock\/|tradingview\.com\/symbols\/|google\.com\/finance\/quote\/|wsj\.com\/market-data\/quotes\/|markets\.ft\.com\/data\/equities|stockanalysis\.com\/stocks\/|morningstar\.com\/stocks\/|simplywall\.st\/stocks\/|macrotrends\.net\/stocks\/)/i;

const STOCK_QUOTE_TITLE_RE =
  /\b(?:stock\s+price(?:\s*[&|,]\s*(?:quote|news|chart|today))?|share\s+price(?:\s*(?:today|live|chart|history))?|stock\s+quote|live\s+stock\s+chart|company\s+profile\s*[&|-]\s*(?:news|stock)|market\s+cap\s*[&|-]\s*p\/?e|stock\s+chart\s*[&|-]\s*quote|quote\s*&\s*news)\b/i;

const TICKER_QUOTE_TITLE_RE =
  /\b[A-Z0-9]{1,6}\.[A-Z]{1,4}\s*[-–|]\s*.*?(?:reuters|stock|quote|profile|chart|financials)/i;

const AI_META_REFUSAL_RE =
  /^(?:the\s+(?:most\s+recently\s+available|supplied|provided|given)\s+(?:financial|content|text|document|source|sources)|based\s+on\s+the\s+(?:supplied|provided)|no\s+(?:explicit|public)\s+mention|not\s+(?:disclosed|mentioned)\s+in\s+the)/i;

const GENERIC_NAV_TITLE_RE =
  /^(?:home(?:\s*page)?|about(?:\s+us)?|contact(?:\s+us)?|overview|index|careers|jobs|services|products|solutions|industries|insights|newsroom|press\s+releases|investor\s+relations|login|sign\s+in|privacy\s+policy|terms\s+of\s+(?:use|service)|cookie\s+policy|sitemap|locations|our\s+(?:firm|company|story|people|services|solutions|leadership)|personal\s+banking|corporate\s+banking|business\s+banking|retail\s+banking|wealth\s+management|who\s+we\s+are|what\s+we\s+do)$/i;

const UNDATED_DIRECTORY_TITLE_RE =
  /(?:\|\s*(?:official\s+website|home(?:\s*page)?|overview|linkedin|glassdoor|wikipedia|crunchbase|zoominfo|d&b|dun\s*&\s*bradstreet|reuters)|[-–]\s*(?:official\s+website|home(?:\s*page)?|wikipedia|company\s+profile|overview))$/i;

const STATIC_MENU_PATH_RE =
  /^https?:\/\/[^/]+(?:\/(?:en|ar|en-us|en-gb|en-ae|en-sa))?\/?(?:(?:about|about-us|contact|contact-us|products|services|solutions|personal|corporate|business|retail|industries|overview|home|index(?:\.html?)?)\/?)?$/i;

/**
 * Filters out undated boilerplate pages (stock ticker/quote pages like Reuters quotes,
 * generic product menus, static nav/home pages, and AI refusal text).
 */
export function isBoilerplateSignal(sig: {
  title?: string;
  summary?: string;
  sourceUrl?: string;
  sourceName?: string;
  publishedDate?: string;
  origin?: string;
}): boolean {
  if (sig.origin === 'seller_note') return false;
  const title = sanitizeSignalText(sig.title);
  const url = String(sig.sourceUrl || '').trim();
  if (!title || title.length < 10) return true;
  if (AI_META_REFUSAL_RE.test(title)) return true;
  if (GENERIC_NAV_TITLE_RE.test(title)) return true;
  if (STOCK_QUOTE_URL_RE.test(url) || STOCK_QUOTE_TITLE_RE.test(title) || TICKER_QUOTE_TITLE_RE.test(title)) {
    return true;
  }

  const dateInfo = resolveSignalEventDate(sig.publishedDate, title, sig.summary);
  if (!dateInfo.hasDate) {
    if (UNDATED_DIRECTORY_TITLE_RE.test(title)) return true;
    // Breadcrumb / product menu style titles with 2+ separators (e.g. "Home | Personal Banking | Cards")
    if ((title.match(/[|>»]/g) || []).length >= 2) return true;
    // Static root homepage or menu URL with no date and generic/short marketing title
    if (url && STATIC_MENU_PATH_RE.test(url) && title.length < 72) return true;
  }
  return false;
}

function getHomeRegionPattern(region: string, hqCity?: string): {
  group: 'ksa' | 'uae' | 'qatar' | 'bahrain' | 'kuwait' | 'oman' | 'uk' | 'us' | 'europe' | 'global';
  pattern: RegExp | null;
} {
  const r = String(region || '').toLowerCase();
  const cityToken = String(hqCity || '')
    .trim()
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const withCity = (base: string) =>
    new RegExp(cityToken && cityToken.length >= 3 ? `(?:${base}|\\b${cityToken}\\b)` : base, 'i');

  if (!r || r === 'global') return { group: 'global', pattern: null };
  if (/saudi|\bksa\b/.test(r)) {
    return {
      group: 'ksa',
      pattern: withCity(
        '\\b(?:saudi|ksa|riyadh|jeddah|dammam|khobar|neom|sama|nca|zatca|tadawul|sar\\b|vision\\s*2030|al\\s*fozan|middle\\s*east|gcc|mena|gulf)\\b'
      ),
    };
  }
  if (/\buae\b|united arab emirates|dubai|abu dhabi/.test(r)) {
    return {
      group: 'uae',
      pattern: withCity(
        '\\b(?:uae|united\\s*arab\\s*emirates|dubai|abu\\s*dhabi|sharjah|difc|adgm|cbuae|adx|dfm|aed\\b|emirates|middle\\s*east|gcc|mena|gulf)\\b'
      ),
    };
  }
  if (/qatar|doha/.test(r)) {
    return {
      group: 'qatar',
      pattern: withCity('\\b(?:qatar|doha|qcb|qfc|qar\\b|middle\\s*east|gcc|mena|gulf)\\b'),
    };
  }
  if (/bahrain|manama/.test(r)) {
    return {
      group: 'bahrain',
      pattern: withCity('\\b(?:bahrain|manama|cbb|bhd\\b|middle\\s*east|gcc|mena|gulf)\\b'),
    };
  }
  if (/kuwait/.test(r)) {
    return {
      group: 'kuwait',
      pattern: withCity('\\b(?:kuwait|kwd\\b|middle\\s*east|gcc|mena|gulf)\\b'),
    };
  }
  if (/oman|muscat/.test(r)) {
    return {
      group: 'oman',
      pattern: withCity('\\b(?:oman|muscat|omr\\b|middle\\s*east|gcc|mena|gulf)\\b'),
    };
  }
  if (/united kingdom|\buk\b|britain/.test(r)) {
    return {
      group: 'uk',
      pattern: withCity('\\b(?:uk|u\\.k\\.|united\\s*kingdom|britain|british|london|fca|pra|hmrc|gbp|ftse|england|scotland)\\b'),
    };
  }
  if (/united states|\bus\b|\busa\b|america/.test(r)) {
    return {
      group: 'us',
      pattern: withCity('\\b(?:us|u\\.s\\.|usa|united\\s*states|american|sec\\b|nasdaq|nyse|wall\\s*street|new\\s*york|california|texas)\\b'),
    };
  }
  if (/europe|\beu\b/.test(r)) {
    return {
      group: 'europe',
      pattern: withCity('\\b(?:europe|european|eu\\b|germany|france|netherlands|spain|italy|switzerland|sweden|belgium|ireland|ecb|gdpr)\\b'),
    };
  }
  return { group: 'global', pattern: null };
}

/**
 * Filters obvious cross-country/global mismatch noise (e.g., US Big Four trackers
 * or KPMG US/Australia layoff stories attached to a KPMG Saudi Arabia account).
 */
export function isGeoMismatchSignal(
  account: Pick<AccountRecord, 'region' | 'hqCity' | 'name'>,
  sig: { title?: string; summary?: string; sourceUrl?: string; origin?: string }
): boolean {
  if (sig.origin === 'seller_note') return false;
  const { group, pattern: homePattern } = getHomeRegionPattern(account.region, account.hqCity);
  if (group === 'global' || !homePattern) return false;

  const title = sanitizeSignalText(sig.title);
  const summary = sanitizeSignalText(sig.summary);
  const combined = `${title} ${summary}`;
  const url = String(sig.sourceUrl || '').toLowerCase();

  // If the signal explicitly mentions the account's own country/region/hub, always keep it
  if (homePattern.test(combined)) return false;

  const isGcc =
    group === 'ksa' ||
    group === 'uae' ||
    group === 'qatar' ||
    group === 'bahrain' ||
    group === 'kuwait' ||
    group === 'oman';

  if (group !== 'us') {
    if (
      /\/(?:us\/en|en_us|en-us)\//i.test(url) ||
      /\b(?:u\.s\.\s+(?:big\s+four|audit|tax|advisory|practice|firm|office|layoffs|job\s+cuts|tracker|regulator|market|senate|congress|banking)|us\s+(?:big\s+four|layoffs|job\s+cuts|tracker|audit|tax|practice|firm|office|regulator|senate|congress)|big\s+four\s+us|(?:kpmg|pwc|ey|deloitte|accenture|mckinsey|bcg|bain)\s+(?:us|u\.s\.|usa|america|americas)|pcaob|sec\s+(?:fine|fines|penalty|charges|enforcement|order)|irs\s+(?:audit|rule|penalty))\b/i.test(
        combined
      )
    ) {
      return true;
    }
  }

  if (group !== 'uk' && group !== 'europe') {
    if (
      /\/(?:uk\/en|en_gb|en-gb)\//i.test(url) ||
      /\b(?:(?:kpmg|pwc|ey|deloitte|accenture)\s+(?:uk|u\.k\.|britain)|uk\s+(?:big\s+four|layoffs|job\s+cuts|tracker|audit|practice|firm|office|regulator|frc|fca)|hmrc\b|financial\s+reporting\s+council)\b/i.test(
        combined
      )
    ) {
      return true;
    }
  }

  if (isGcc) {
    if (
      /\/(?:au\/en|en_au|in\/en|en_in|ca\/en|en_ca|cn\/en|jp\/en|de\/de|fr\/fr)\//i.test(url) ||
      /\b(?:(?:kpmg|pwc|ey|deloitte|accenture)\s+(?:australia|india|canada|china|japan|brazil|mexico|singapore|germany|france)|australia(?:n)?\s+(?:senate|tax|regulator|practice|firm|office)|asic\b|sebi\b|canada\s+(?:practice|firm|office))\b/i.test(
        combined
      )
    ) {
      return true;
    }
    if (
      /\b(?:us|u\.s\.|american|uk|australian|indian|canadian)\b/i.test(title) &&
      /\b(?:tracker|layoffs|job\s+cuts|settlement|lawsuit|fine|penalty|probe|scandal|senate|congress|parliament)\b/i.test(
        title
      )
    ) {
      return true;
    }
  }

  // Country-specific network firm mismatch within GCC (e.g. KPMG UAE/Lower Gulf attached to KPMG KSA)
  if (
    group === 'ksa' &&
    (/\/(?:ae\/en|en_ae)\//i.test(url) ||
      /\b(?:kpmg|pwc|ey|deloitte)\s+(?:uae|lower\s+gulf|dubai|oman|qatar)\b/i.test(combined))
  ) {
    return true;
  }
  if (
    group === 'uae' &&
    (/\/(?:sa\/en|en_sa)\//i.test(url) ||
      /\b(?:kpmg|pwc|ey|deloitte)\s+(?:saudi|ksa|al\s+fozan|riyadh)\b/i.test(combined))
  ) {
    return true;
  }

  return false;
}

function extractCleanHostname(url?: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return url.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] || url;
  }
}

export function SignalDetailDrawer({
  open,
  account,
  signal,
  signalScore,
  referenceNowMs,
  onClose,
  onSelectSignal,
  onActNow,
  onOpenBrief,
  onInspectTiming,
  onInspectScore,
}: SignalDetailDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const otherSignals = useMemo(() => {
    if (!account || !signal) return [];
    const candidates = account.signals.filter(
      (s) =>
        !s.doNotMention &&
        s.id !== signal.id &&
        !isBoilerplateSignal(s) &&
        !isGeoMismatchSignal(account, s)
    );
    return candidates
      .slice()
      .sort((a, b) => {
        const tsA = resolveSignalEventDate(a.publishedDate, a.title, a.summary, referenceNowMs).timestamp ?? 0;
        const tsB = resolveSignalEventDate(b.publishedDate, b.title, b.summary, referenceNowMs).timestamp ?? 0;
        return tsB - tsA;
      })
      .slice(0, 4);
  }, [account, signal, referenceNowMs]);

  if (!open || !account || !signal) return null;

  const eventDate = resolveSignalEventDate(
    signal.publishedDate,
    signal.title,
    signal.summary,
    referenceNowMs
  );
  const cleanTitle = sanitizeSignalText(signal.title);
  const cleanSummary = sanitizeSignalText(signal.summary);
  const hostname = extractCleanHostname(signal.sourceUrl);

  const recencyPillClass =
    eventDate.ageDays !== null && eventDate.ageDays <= 30
      ? 'border-[#12804A]/28 bg-[#E7F8EE] text-[#12804A]'
      : eventDate.ageDays !== null && eventDate.ageDays <= 90
        ? 'border-[#8B5CF6]/45 bg-[#F3EFFE] text-[#5B21B6]'
        : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#4B5563]';

  const drawerNode = (
    <div
      className="fixed inset-0 z-[90] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="signal-detail-drawer-title"
    >
      {/* Frosted Obsidian Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="signal-detail-backdrop fixed inset-0 cursor-pointer"
      />

      {/* Right-Side Frosted Crystal Liquid Glass Slide-Over Drawer */}
      <aside className="signal-detail-drawer relative z-10 flex h-full w-full max-w-[540px] flex-col overflow-hidden text-[#111827] ring-1 ring-[#8B5CF6]/20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-px bg-gradient-to-r from-transparent via-white to-transparent opacity-95"
        />
        {/* Sticky Top Header: Eyebrow + Account Context + Badges */}
        <header className="shrink-0 border-b border-[#8B5CF6]/18 bg-white/76 px-6 pb-5 pt-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.96)] backdrop-blur-2xl backdrop-saturate-[185%]">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#6D28D9]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#8B5CF6] shadow-[0_0_8px_rgba(139,92,246,0.75)]" aria-hidden="true" />
              Buying Signal Detail
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close signal detail drawer"
              className="glass-control compact-pill inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#4B5563] hover:text-[#111827] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Account Identity Row */}
          <div className="mt-4 flex items-center gap-3.5">
            <AccountLogo
              name={account.name}
              domain={account.domain}
              size="md"
              muted={account.timingVerdict === 'Leave until'}
            />
            <div className="min-w-0 flex-1">
              <h2 className="font-display truncate text-[19px] font-semibold leading-tight text-[#111827]">
                {account.name}
              </h2>
              <p className="mt-0.5 truncate text-xs text-[#4B5563]">
                {account.hqCity}, {account.region} · {account.industry}
              </p>
            </div>
          </div>

          {/* Timing & Multi-Signal Score Badges */}
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <TimingBadge
              verdict={account.timingVerdict}
              leaveLabel={account.leaveUntilLabel}
              hasSource={Boolean(account.installedBaseTiming)}
              onClick={
                onInspectTiming
                  ? (e) => {
                      e.stopPropagation();
                      onInspectTiming(account.id);
                    }
                  : undefined
              }
            />
            {signalScore && (
              <SignalScoreBadge
                signalScore={signalScore}
                onClick={
                  onInspectScore
                    ? (e) => {
                        e.stopPropagation();
                        onInspectScore(account.id);
                      }
                    : undefined
                }
              />
            )}
          </div>
        </header>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {/* Date & Provenance Metadata Strip */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              title={eventDate.hasDate ? `Event date: ${eventDate.eventDateLabel}` : 'No publication date reported on source'}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                eventDate.hasDate
                  ? 'border-white/90 bg-white/85 text-[#191626] shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_1px_4px_-1px_rgba(17,15,24,0.08)] ring-1 ring-[#8B5CF6]/15'
                  : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#6B7280]'
              }`}
            >
              <Calendar className={`h-3 w-3 ${eventDate.hasDate ? 'text-[#6D28D9]' : 'text-[#9CA3AF]'}`} />
              {eventDate.eventDateLabel}
            </span>
            {eventDate.hasDate && eventDate.recencyLabel && (
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${recencyPillClass}`}
              >
                <Clock className="h-3 w-3" />
                {eventDate.recencyLabel}
              </span>
            )}
            <CatalogueBadge catalogueId={signal.catalogueId} />
            <ClaimBadge label={signal.label} />
            {signal.sourceType && <SourceTypeBadge sourceType={signal.sourceType} />}
          </div>

          {/* Bold Signal Headline + Complete Summary */}
          <div className="space-y-3">
            <h3
              id="signal-detail-drawer-title"
              className="font-display text-[21px] font-semibold leading-[1.3] tracking-[-0.02em] text-[#111827]"
            >
              {cleanTitle}
            </h3>
            <p className="text-[14px] leading-[1.72] text-[#374151]">
              {cleanSummary}
            </p>
          </div>

          {/* Recommended Action Window & Target Stakeholder */}
          <div className="glass-inset grid gap-3 rounded-2xl p-4 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                <Sparkles className="h-3 w-3" />
                Action Window
              </div>
              <p className="text-xs font-semibold leading-snug text-[#111827]">
                {account.actByLine}
              </p>
            </div>
            <div className="space-y-1 sm:border-l sm:border-[#E9E3FC]/80 sm:pl-3.5">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#4B5563]">
                <User className="h-3 w-3 text-[#6D28D9]" />
                Primary Persona
              </div>
              <p className="text-xs font-semibold leading-snug text-[#111827]">
                {account.meetingPersona}
              </p>
            </div>
          </div>

          {/* Direct External Source Card */}
          <div className="space-y-2">
            <div className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
              Verified Primary Source
            </div>
            {signal.sourceUrl ? (
              <a
                href={signal.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="group flex items-center justify-between gap-3 rounded-2xl border border-white/90 bg-white/82 p-4 ring-1 ring-[#8B5CF6]/24 shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.96),0_8px_22px_-12px_rgba(17,15,24,0.14)] backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/95 hover:ring-[#8B5CF6]/55 hover:shadow-[inset_0_1px_0.5px_rgba(255,255,255,1),0_14px_30px_-14px_rgba(124,58,237,0.24)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#8B5CF6]/28 bg-[#F3EFFE]/90 text-[#6D28D9] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
                    <Globe className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#111827] group-hover:text-[#6D28D9] transition-colors">
                      {signal.sourceName || 'Public Primary Source'}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[#6B7280]">
                      {hostname}
                    </div>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#8B5CF6]/35 bg-[#F3EFFE]/90 px-3 py-1.5 text-[11.5px] font-semibold text-[#5B21B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] transition group-hover:bg-[#110F18] group-hover:border-[#110F18] group-hover:text-[#C4B5FD]">
                  Open Source
                  <ExternalLink className="h-3 w-3" />
                </span>
              </a>
            ) : (
              <div className="glass-inset rounded-2xl p-4">
                <div className="text-xs font-semibold text-[#111827]">
                  {signal.sourceName || 'Field Intelligence Note'}
                </div>
                <p className="mt-1 text-[11.5px] text-[#4B5563]">
                  Captured directly as rep context ({signal.label}). No external URL attached.
                </p>
              </div>
            )}
          </div>

          {/* Other Recent Signals at This Account (Quick Switch) */}
          {otherSignals.length > 0 && onSelectSignal && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                  More Signals at {account.name}
                </span>
                <span className="text-[11px] font-medium text-[#6B7280] tabular-nums">
                  {otherSignals.length} more
                </span>
              </div>
              <div className="space-y-2">
                {otherSignals.map((other) => {
                  const otherDate = resolveSignalEventDate(
                    other.publishedDate,
                    other.title,
                    other.summary,
                    referenceNowMs
                  );
                  return (
                    <button
                      key={other.id}
                      type="button"
                      onClick={() => onSelectSignal(other)}
                      className="group flex w-full items-start justify-between gap-3 rounded-xl border border-white/90 bg-white/76 px-3.5 py-2.5 text-left ring-1 ring-[#8B5CF6]/16 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_4px_12px_-8px_rgba(17,15,24,0.10)] backdrop-blur-lg transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/95 hover:ring-[#8B5CF6]/42 hover:shadow-[inset_0_1px_0_rgba(255,255,255,1),0_10px_22px_-12px_rgba(124,58,237,0.20)] cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <CatalogueBadge catalogueId={other.catalogueId} />
                          <span className="text-[10.5px] font-medium text-[#6B7280] tabular-nums">
                            {otherDate.eventDateLabel}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-1 text-xs font-semibold text-[#191626] group-hover:text-[#6D28D9] transition-colors">
                          {sanitizeSignalText(other.title)}
                        </p>
                      </div>
                      <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-[#A1A1AA] transition group-hover:translate-x-0.5 group-hover:text-[#6D28D9]" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer CTAs */}
        <footer className="shrink-0 border-t border-[#8B5CF6]/18 bg-white/80 px-6 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.96)] backdrop-blur-2xl backdrop-saturate-[185%]">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => {
                const id = account.id;
                onClose();
                onActNow(id);
              }}
              className="btn-champagne inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              Act Now on this Signal
            </button>
            <button
              type="button"
              onClick={() => {
                const id = account.id;
                onClose();
                onOpenBrief(id);
              }}
              className="btn-claret inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Open Full Brief
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
            </button>
          </div>
        </footer>
      </aside>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode;
}
