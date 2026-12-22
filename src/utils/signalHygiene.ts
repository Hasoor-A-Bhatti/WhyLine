// Shared, framework-free signal hygiene helpers (dates, boilerplate, geography).
// Used by scoring, the Accounts/Signal Feed views, and the Buying Signals panel.
import { AccountRecord } from '../types/whyline';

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
    // Quarterly results are published after the quarter closes (about 3-4 weeks later)
    if (/\b(?:results|earnings|financial\s+statements|interim|net\s+profit|revenue)\b/i.test(raw)) {
      const endMonth = q * 3; // month index after the quarter
      const ry = endMonth > 11 ? year + 1 : year;
      const rm = endMonth % 12;
      return { year: ry, month: rm, label: `Q${q} ${year} results`, timestamp: Date.UTC(ry, rm, 25) };
    }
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
  const isResultsHeadline = /\b(?:results|earnings|financial\s+statements|interim|net\s+profit|revenue)\b/i.test(scrubbed);
  for (const m of scrubbed.matchAll(qyRe)) {
    const parsed = parseExplicitDateString(isResultsHeadline ? `${m[0]} results` : m[0]);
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

/**
 * Reads the event date a summary opens with ("In 2025, …", "In February 2026, …",
 * "During Q3 2025 …") so a page found this week about an older event is dated by
 * the event, not by when it was found.
 */
function extractLeadEventDateFromSummary(summary: string | undefined, maxYear: number): ParsedDateToken | null {
  const lead = sanitizeSignalText(summary).slice(0, 180);
  if (!lead) return null;
  const m = lead.match(
    new RegExp(
      `^(?:in|during|at|on|back\\s+in)\\s+(?:(?:early|mid|late)[-\\s]+)?(?:(${MONTH_PATTERN})\\.?\\s+)?(?:(Q[1-4]|H[12]|FY)\\s*)?(20[0-3]\\d)\\b`,
      'i'
    )
  );
  if (!m) return null;
  const year = Number(m[3]);
  if (year > maxYear) return null;
  if (m[1]) return parseExplicitDateString(`${m[1]} ${year}`);
  if (m[2]) return parseExplicitDateString(`${m[2]} ${year}`);
  return { year, label: `${year}`, timestamp: Date.UTC(year, 6, 1) };
}

// Large recurring events, by the month they are held. "At LEAP 2026, …" happened in February
// 2026 even if the article was found in December.
const NAMED_EVENT_MONTHS: Array<[RegExp, number]> = [
  [/\bLEAP\b/, 1],
  [/\bGITEX\s+(?:Global|Technology\s+Week)\b|\bGITEX\b(?!\s+(?:Africa|Asia|Europe|Nigeria))/, 9],
  [/\bFII\b|\bFuture\s+Investment\s+Initiative\b/, 9],
  [/\bBlack\s+Hat\s+MEA\b/, 10],
  [/\bMWC\b|\bMobile\s+World\s+Congress\b/, 2],
  [/\bDavos\b|\bWorld\s+Economic\s+Forum\b/, 0],
  [/\bADIPEC\b/, 10],
  [/\bMoney20\/20\s+Middle\s+East\b/, 8],
  [/\bSeamless\s+Middle\s+East\b/, 4],
  [/\bArab\s+Health\b/, 0],
  [/\bWorld\s+Defen[cs]e\s+Show\b/, 1],
  [/\bDubai\s+Airshow\b/, 10],
  [/\bExpand\s+North\s+Star\b/, 9],
];

function extractNamedEventDate(text: string, maxYear: number): ParsedDateToken | null {
  const clean = sanitizeSignalText(text).slice(0, 300);
  for (const [re, month] of NAMED_EVENT_MONTHS) {
    const m = clean.match(new RegExp(`(?:${re.source})\\s*['’]?(20\\d{2})\\b`));
    if (!m) continue;
    const year = Number(m[m.length - 1]);
    if (!year || year > maxYear) continue;
    return { year, month, label: `${MONTH_SHORT[month]} ${year}`, timestamp: Date.UTC(year, month, 15) };
  }
  return null;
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
  summary?: string,
  referenceNowMs?: number
): ResolvedSignalDate {
  const refMs = referenceNowMs ?? Date.now();
  const refYear = new Date(refMs).getUTCFullYear();
  const parsedPub = parseExplicitDateString(publishedDate);
  const headlineDate =
    extractHistoricalDateFromTitle(title, refYear) || extractLeadEventDateFromSummary(summary, refYear);

  let chosen: ParsedDateToken | null = parsedPub;
  // A named event (LEAP 2026, GITEX 2025…) is dated by when it was held
  const namedEvent = extractNamedEventDate(`${title || ''} ${summary || ''}`, refYear);
  if (namedEvent && namedEvent.timestamp <= refMs && (!chosen || chosen.timestamp - namedEvent.timestamp > 45 * 86_400_000)) {
    chosen = namedEvent;
  }
  // A year-only source date gives way to a more precise date in the same year
  if (chosen && typeof chosen.month !== 'number' && headlineDate && headlineDate.year === chosen.year && typeof headlineDate.month === 'number') {
    chosen = headlineDate;
  }
  if (!chosen && headlineDate) {
    chosen = headlineDate;
  } else if (chosen && headlineDate) {
    // If publishedDate looks like a recent scrape date (within 21d of refMs) while the
    // headline explicitly references a strictly older historical date (>90d older),
    // trust the explicit headline date instead of mislabeling an old event as Last 14d.
    const looksLikeCrawlDate = Math.abs(refMs - chosen.timestamp) <= 21 * 86_400_000;
    const headlineMuchOlder = chosen.timestamp - headlineDate.timestamp > 90 * 86_400_000;
    const headlineHasMonth = typeof headlineDate.month === 'number';
    // A period report ("2024 annual report", "FY2023 results") is about that period,
    // whenever the page was found or re-published.
    const isPeriodReport =
      /\b(?:annual|integrated|sustainability|esg)\s+report\b|\b(?:financial\s+)?(?:results|statements)\b|\bfact\s*sheet\b/i.test(
        sanitizeSignalText(title)
      ) && chosen.year >= headlineDate.year + 2 && typeof headlineDate.month !== 'number';
    if (isPeriodReport) {
      chosen = { year: headlineDate.year + 1, label: headlineDate.label, timestamp: Date.UTC(headlineDate.year + 1, 2, 1) };
    } else if (
      (looksLikeCrawlDate && headlineMuchOlder && (headlineDate.year < chosen.year || headlineHasMonth))
    ) {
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
  if (typeof chosen.month !== 'number') recencyLabel = chosen.year === refYear ? 'This year' : `In ${chosen.year}`;
  else if (ageDays === 0) recencyLabel = 'Today';
  else if (ageDays === 1) recencyLabel = '1d ago';
  else if (ageDays <= 45) recencyLabel = `${ageDays}d ago`;
  else if (ageDays < 365) recencyLabel = `${Math.max(1, Math.min(11, Math.round(ageDays / 30.4)))}mo ago`;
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

// A research assistant's reply saved as if it were a source ("The user is seeking…", "Please confirm, and I will…")
const AI_ASSISTANT_REPLY_RE =
  /\b(?:the\s+user\s+(?:is\s+)?(?:seeking|seeks|asking|asks|looking|wants|requested|needs)|if\s+you['’]?d\s+like,?\s+i\s+can|please\s+confirm,?\s+and\s+i\s+will|i\s+(?:can|will)\s+(?:compile|deliver|provide|research)\b|as\s+an\s+ai\b|i\s+(?:don['’]?t|do\s+not)\s+have\s+access)/i;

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
  // An "about us" line is a description of the company, not an event
  if (isGenericCompanyStatement(title)) return true;
  if (AI_ASSISTANT_REPLY_RE.test(`${title} ${String(sig.summary || '').slice(0, 600)}`)) return true;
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

const COUNTRY_SCOPED_NAME_RE =
  /\b(?:ksa|saudi(?:\s+arabia)?|uae|emirates|qatar|bahrain|kuwait|oman|middle\s+east|gcc|mena|lower\s+gulf)\b/i;

const GLOBAL_PARENT_RE =
  /\b(?:global\s+(?:revenue|revenues|results|headcount|earnings|turnover|ceo|chair(?:man)?|network)|globally|worldwide\s+(?:revenue|results)|international(?:'s|s)?\s+(?:fy\s*20\d{2}|revenue|results|annual)|ingresos\s+globales|firm-?wide)\b/i;

const FOREIGN_COUNTRY_TITLE_RE =
  /\b(?:panama|mexico|brazil|argentina|chile|colombia|peru|spain|italy|germany|france|netherlands|australia|india|canada|china|japan|singapore|malaysia|indonesia|south\s+africa|nigeria|kenya|turkey|turkiye|pakistan|philippines|vietnam|thailand|korea|ireland|new\s+zealand|united\s+states|u\.s\.|united\s+kingdom|u\.k\.|britain|saudi(?:\s+arabia)?|uae|united\s+arab\s+emirates|qatar|bahrain|kuwait|oman|egypt)\b/i;

function foldAccents(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** True when the foreign-country word found in a title is in fact the account's home country. */
function isForeignCountryHome(group: string, titleFolded: string): boolean {
  const homeWords: Record<string, RegExp> = {
    ksa: /\b(?:saudi|ksa)\b/i,
    uae: /\b(?:uae|united\s+arab\s+emirates|emirates)\b/i,
    qatar: /\bqatar\b/i,
    bahrain: /\bbahrain\b/i,
    kuwait: /\bkuwait\b/i,
    oman: /\boman\b/i,
    uk: /\b(?:united\s+kingdom|u\.k\.|britain)\b/i,
    us: /\b(?:united\s+states|u\.s\.)\b/i,
    europe: /\b(?:spain|italy|germany|france|netherlands|ireland)\b/i,
  };
  const re = homeWords[group];
  if (!re || !re.test(titleFolded)) return false;
  // Home country is named; only a mismatch if another, non-home country is also the subject
  const stripped = titleFolded.replace(new RegExp(re.source, 'gi'), ' ');
  return !FOREIGN_COUNTRY_TITLE_RE.test(stripped);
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
  // Judge geography on the facts only: research notes such as "does not provide KSA-specific
  // results" mention the home country without the source being about it.
  const summary = stripPipelineCommentary(sig.summary);
  const combined = `${title} ${summary}`;
  const url = String(sig.sourceUrl || '').toLowerCase();
  const titleFolded = foldAccents(title);

  // A headline that names another country (and not the account's own) is about that country
  if (!homePattern.test(title) && FOREIGN_COUNTRY_TITLE_RE.test(titleFolded) && !isForeignCountryHome(group, titleFolded)) {
    return true;
  }

  // Country-scoped accounts (e.g. "KPMG KSA") never take the global parent's results as their own
  const isCountryScoped = COUNTRY_SCOPED_NAME_RE.test(account.name || '');
  if (isCountryScoped && GLOBAL_PARENT_RE.test(foldAccents(combined)) && !homePattern.test(title)) {
    return true;
  }

  // If the signal explicitly mentions the account's own country/region/hub, keep it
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

// ============================================================================
// Seller-facing text hygiene: strip research-pipeline commentary, raw excerpts
// and template placeholder titles before a signal is shown to a seller.
// ============================================================================

const META_PREFIX_RES: RegExp[] = [
  // "Executive pre-call brief: <title> What this source establishes: …"
  /^executive\s+pre-call\s+brief:\s*.*?what\s+this\s+source\s+establishes:\s*/i,
  // "Executive pre-call brief: stc Group Source limitation: …" (limitation sentences removed below)
  /^executive\s+pre-call\s+brief:\s*[^.:]{0,80}?(?=source\s+limitation:)/i,
  /^executive\s+pre-call\s+brief:\s*/i,
  /^summary:\s*(?:-\s*)?/i,
  // "Here's a concise executive brief on X tailored to <seller>…:" / "Here is a focused briefing …"
  /^here(?:['’]s|\s+is)\s+(?:a|an)\s+(?:[^.:]|\.(?=\S)){0,160}?\b(?:brief|briefing|summary|overview|snapshot)\b(?:[^.:]|\.(?=\S)){0,240}?(?:[:.]|\s[-–—]\s)\s*/i,
  /^(?:primary-source\s+summary|what\s+this\s+page\s+is|purpose\s+of\s+[^:\-–]{2,40})\s*[:\-–]\s*/i,
  /^what\s+this\s+(?:case\s+study|page|document|report|article)\s+(?:covers|provides|shows)(?:\s+and\s+relevance)?\s*[:\-–]?\s*/i,
  /^key\s+takeaways?(?:\s+aligned\s+to\s+[^:]{2,40})?\s*[:\-–]?\s*/i,
  // "Summary tailored to your query", "Comprehensive executive brief on X tailored to <seller> needs"
  /^(?:comprehensive\s+|concise\s+|short\s+)?(?:executive\s+)?(?:brief|briefing|summary)(?:\s+of\s+the\s+page)?\s+(?:tailored|aligned|focused|for|on|based|of)\b[^:]{0,200}?(?::|\s[-–—]\s|(?=\s(?:What|Context|Scope|Key|Purpose|Focus|Target)\b))\s*/i,
  // "Executive Brief: X (x.com) Purpose: Align <seller> offerings …"
  /^executive\s+brief:\s*[^:]{0,120}?(?=purpose\b)/i,
];

// Section labels the research step adds ("What this page covers -", "Context -", "Purpose:")
const META_LABEL_RE =
  /(?:^|\s)(?:what\s+(?:this|the)\s+(?:page|article|case\s+study|brief|source|document|report)\s+covers(?:\s*\([^)]{0,60}\))?|scope\s+and\s+relevance|purpose\s+and\s+scope|context|purpose|focus|target|job\s+listing\s+context|key\s+takeaways?|immediate\s+takeaways[^:\-–]{0,80}|\d\)\s*immediate\s+takeaways[^:\-–]{0,80})\s*[:\-–]\s*(?:-\s*)?/gi;

const META_SENTENCE_RE =
  /\b(?:relevance:|could\s+adopt|synthesi[sz]es\s+available|your\s+specified|user['’]s\s+needs|note:\s+the\s+page|for\s+(?:executive\s+)?briefing|as\s+referenced\s+on|in\s+the\s+provided|useful\s+for\s+context|does\s+not\s+supply|offerings\s*\(|tailored\s+to|aligned\s+(?:to|with)\s+your|your\s+(?:query|request|brief|briefing|needs|research)|pre-call\s+research|for\s+discussion\s+on|sources?-grounded|to\s+support\s+(?:your|the)\s+(?:brief|call|meeting)|gaps\s+to\s+fill|focus\s+on\s+latest|use\s+case\b|there\s+is\s+no\s+information|not\s+a\s+source\s+on|does\s+not\s+offer|doesn['’]t\s+(?:offer|provide|include)|(?:does|did)\s+not\s+(?:provide|identify|cover|specify|show|include|establish|name|list|disclose|give|mention|state|describe|report|address|discuss|detail|confirm|indicate)|do\s+not\s+(?:identify|provide|include|specify|name|list)|provides?\s+no\s+(?:biograph|detail|financial|names?)|(?:is\s+)?not\s+a\s+source\s+for|source\s+limitation|the\s+(?:supplied|provided|given)\s+(?:material|excerpt|page|content|information|text|source|document)|in\s+the\s+provided\s+information|\bexcerpts?\b|research\s+request|pre-call\s+brief|relevance\s+to\s+(?:the|this|your)|useful\s+for\s+framing|what\s+this\s+source\s+establishes|cannot\s+be\s+reliably\s+established|no\s+(?:further|other)\s+details\s+(?:are|were)\s+(?:given|provided))\b/i;

const SELLER_RELEVANCE_LABEL_RE =
  /\b(?:key\s+points|strategic\s+priorities|points|findings|highlights|signals)\s+relevant\s+to\s+[A-Za-z0-9&.' ]{2,60}?\s*(?::|\s[-–—]\s)\s*/gi;

let sellerNameRe: RegExp | null = null;

/** The seller's own name: any summary sentence that mentions it is a research note, not a fact. */
export function setSellerNameForSignalHygiene(name?: string | null): void {
  const words = String(name || '')
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z0-9]/g, ''))
    .filter((w) => w.length >= 4);
  sellerNameRe = words.length ? new RegExp(`\\b${words[0]}\\b`, 'i') : null;
}

/** Removes research-pipeline commentary from a summary while keeping its facts. */
export function stripPipelineCommentary(text?: string | null): string {
  let out = sanitizeSignalText(text);
  if (!out) return '';
  for (const re of META_PREFIX_RES) out = out.replace(re, '');
  out = out.replace(SELLER_RELEVANCE_LABEL_RE, '');
  out = out.replace(META_LABEL_RE, ' ').replace(/\s+-\s+-\s+/g, ' - ');
  // "The page reports that X…" -> "X…"
  out = out.replace(/^(?:the|this)\s+(?:page|article|report|source)\s+(?:reports|says|states|notes|confirms)\s+that\s+/i, '');
  const sentences = out.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).flatMap((s) => s.split(/\s+-\s+(?=[A-Z])/));
  const kept = sentences.filter((s) => !META_SENTENCE_RE.test(s) && !(sellerNameRe && sellerNameRe.test(s)));
  return kept.join(' ').replace(/\s+/g, ' ').trim();
}

const PLACEHOLDER_TITLE_RE =
  /^(?:presentation\s+title.*|.*title\s+(?:on\s+.*\s+)?goes\s+here.*|click\s+to\s+(?:add|edit)\s+title|untitled(?:\s+document)?|document\d*|powerpoint\s+presentation|presentation|slides|deck|brochure|pdf|lorem\s+ipsum.*|.{0,60}\bpublic\s+signal|(?:investor|corporate|company)\s+presentation|annual\s+report|press\s+release|fact\s*sheet|news|home(?:\s*page)?)$/i;

const GENERIC_STATEMENT_RE =
  /\b(?:is\s+committed\s+to|are\s+committed\s+to|our\s+(?:mission|vision|values|purpose)|we\s+(?:are|provide|offer|deliver|help)\b|is\s+(?:a|an|the)\s+(?:leading|premier|trusted|pioneering|diversified)|is\s+one\s+of\s+the\s+(?:largest|leading|biggest)|leading\s+provider\s+of|about\s+us|who\s+we\s+are|welcome\s+to)\b/i;

/** True for "about us" style sentences that describe the company rather than an event. */
export function isGenericCompanyStatement(text?: string | null): boolean {
  return GENERIC_STATEMENT_RE.test(sanitizeSignalText(text));
}

/** True when a source title is a template placeholder rather than a real headline. */
export function isPlaceholderSignalTitle(title?: string | null): boolean {
  const clean = sanitizeSignalText(title);
  return !clean || PLACEHOLDER_TITLE_RE.test(clean);
}

function firstSentence(text: string, max = 110): string {
  const s = text.split(/(?<=[.!?])\s+/)[0] || text;
  return s.length > max ? `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : s;
}

/** Seller-facing headline: falls back to the summary's first sentence for placeholder titles. */
export function displaySignalTitle(title?: string | null, summary?: string | null): string {
  const clean = sanitizeSignalText(title);
  if (!isPlaceholderSignalTitle(clean)) return clean;
  const lead = stripPipelineCommentary(summary);
  if (!lead) return clean || 'Untitled source';
  // Use the first sentence that reports something, skipping "about us" lines
  const sentences = lead.split(/(?<=[.!?])\s+/).filter(Boolean);
  const eventSentence = sentences.find((s) => !isGenericCompanyStatement(s));
  return firstSentence(eventSentence || sentences[0] || lead);
}

/**
 * Seller-facing summary: drops pipeline commentary and the raw page excerpt that some
 * summaries carry after " — " (it repeats the headline and page chrome).
 */
export function displaySignalSummary(summary?: string | null, title?: string | null): string {
  let out = stripPipelineCommentary(summary);
  const cleanTitle = sanitizeSignalText(title).toLowerCase();
  const dashIdx = out.indexOf(' — ');
  if (dashIdx >= 60) {
    const tail = out.slice(dashIdx + 3).trim();
    const tailHead = tail.replace(/^#+\s*/, '').slice(0, 30).toLowerCase();
    if (/^#/.test(tail) || (cleanTitle.length >= 12 && tailHead && cleanTitle.startsWith(tailHead.slice(0, 20)))) {
      out = out.slice(0, dashIdx).trim();
    }
  }
  return out;
}

// ============================================================================
// Profile / directory pages are not buying signals: they describe a company or
// its people and carry the date they were found, not the date anything happened.
// ============================================================================

const PROFILE_DIRECTORY_HOST_RE =
  /(?:^|\.)(?:theorg\.com|globaldata\.com|equilar\.com|zoominfo\.com|crunchbase\.com|rocketreach\.co|craft\.co|owler\.com|cbinsights\.com|pitchbook\.com|dnb\.com|stockanalysis\.com|wikipedia\.org|glassdoor\.[a-z.]+|comparably\.com|leadiq\.com|signalhire\.com|apollo\.io|theofficialboard\.[a-z.]+|casestudies\.com|exa\.ai|grokipedia\.com|people\.bayt\.com|bold\.pro|dubaicon\.app|marketscreener\.com|tracxn\.com|growjo\.com|kompass\.com|emis\.com|macrotrends\.net|companiesmarketcap\.com|usearch\.com|zaubacorp\.com|bizapedia\.com|thewomenweadmire\.com|mangaloremirror\.com|reg4tech\.com|humantic\.ai|seedops\.co)$/i;

export function isLowTrustOrDirectoryUrl(url?: string | null): boolean {
  if (!url) return false;
  const { host, path } = hostAndPath(String(url));
  if (!host) return false;
  if (PROFILE_DIRECTORY_HOST_RE.test(host)) return true;
  if (/\.(icu|xyz|top|click|loan|gq|tk|ml|cf|buzz|monster|rest|cam|cfd|sbs)$/i.test(host)) return true;
  if (/\/jobs\//i.test(path) && /(?:mirror|times|daily|news|post|herald|tribune)/i.test(host)) return true;
  return false;
}

const PROFILE_DIRECTORY_PATH_RE =
  /\/(?:company|companies|profile|profiles|people|leadership|management|management-team|leadership-team|our-leadership|top-management|board-of-directors|executive-team|wiki)(?:\/[^/]+)?\/?$/i;

const PROFILE_TITLE_RE =
  /\b(?:executive\s+bio|top\s+execut\w*|executive\s*(?:&|and)\s*employee\s+information|employee\s+information|leadership\s+team|management\s+team|executive\s+team|key\s+executives|board\s+of\s+directors|org\s*chart|company\s+profile|company\s+overview|company\s+description|who\s+leads|who\s+runs|\|\s*the\s+org|-\s*wikipedia|-\s*usearch|company\s+leadership|people\s+(?:and|&)\s+culture|customer\s+support|help\s+cent(?:er|re)|contact\s+us|^contact\b|^speakers\b|\|\s*partners\s*$|partner\s+programme|partner\s+program\b|our\s+leadership|prospectus|jobs\s*\+\s*careers|careers\s*\|\s*built\s+in|news,\s*partnerships,\s*mergers|top\s+management)\b/i;

function hostAndPath(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    return { host: u.hostname.replace(/^www\./, '').toLowerCase(), path: u.pathname.toLowerCase() };
  } catch {
    return { host: '', path: '' };
  }
}

/** Profile, org-chart, directory and encyclopedia pages (not dated events). */
const NAME_STOPWORDS = new Set(
  'the and of for with a an in on at to by from new our group bank company results report reports annual quarter q1 q2 q3 q4 fy h1 h2 news launches launch signs partners partnership announces appoints names joins acquires award awards plans digital cloud ai cyber security data saudi uae dubai riyadh middle east global international holding holdings investment systems services solutions technology technologies telecom financial interim strategy update case study release releases earnings investor relations statement chairman chairman’s message corporate governance executive management about profile media kit press overview highlights performance review sustainability'.split(' ')
);
const ROLE_WORD_RE = /\b(?:ceo|cfo|cio|cto|ciso|cdo|coo|chief|vp|vice\s+president|head|director|officer|manager|founder|partner|president|chair(?:man)?|lead|specialist|architect|consultant)\b/i;

/** "Abeer Alfassi", "Yogesh Gupta - VP, Cloud - Network International": a person's profile, not an event. */
export function isPersonProfileTitle(rawTitle?: string | null): boolean {
  const title = sanitizeSignalText(rawTitle);
  if (!title) return false;
  const parts = title.split(/\s+[-–—|·]\s+/);
  const name = parts[0].trim();
  const words = name.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  if (!words.every((w) => /^(?:[A-Za-z][a-z'’.-]+|al|bin|bint|el|Al|Dr\.?)$/.test(w))) return false;
  if (words.some((w) => NAME_STOPWORDS.has(w.toLowerCase()))) return false;
  // Name alone, or name followed by a role / site name (a profile page)
  return parts.length === 1 || ROLE_WORD_RE.test(parts.slice(1).join(' ')) || /\b(?:people|profile|linkedin|bayt|conferences?)\b/i.test(parts.slice(1).join(' '));
}

export function isProfileOrDirectorySignal(
  sig: { title?: string; summary?: string; sourceUrl?: string; origin?: string },
  accountName?: string
): boolean {
  if (sig.origin === 'seller_note') return false;
  const title = sanitizeSignalText(sig.title);
  const { host, path } = hostAndPath(String(sig.sourceUrl || ''));
  if (host && PROFILE_DIRECTORY_HOST_RE.test(host)) return true;
  if (PROFILE_TITLE_RE.test(title)) return true;
  if (isPersonProfileTitle(title)) return true;
  // "Waleed Abdullah Al-Mogbel | Alrajhi Bank", "Executive Management | Alrajhi Bank": the company's own people / index pages
  if (accountName) {
    const parts = title.split(/\s+[|–—-]\s+/);
    const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (parts.length >= 2 && squash(parts[parts.length - 1]) === squash(accountName)) {
      const head = parts[0].trim();
      if (/^(?:executive\s+management|board\s+of\s+directors|leadership(?:\s+team)?|media\s+cent(?:er|re)|news(?:room)?|about(?:\s+us)?|careers?|contact(?:\s+us)?|investor\s+relations)$/i.test(head)) return true;
      if (/^[A-Z][a-z'’-]+(?:\s+(?:[A-Z][a-z'’-]+|Al-[A-Z][a-z'’-]+|al|bin)){1,4}$/.test(head) && !head.split(/\s+/).some((w) => NAME_STOPWORDS.has(w.toLowerCase()))) return true;
    }
  }
  // A page titled only with the company's own name is its homepage / profile, not news
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (accountName && title && norm(title) === norm(accountName)) return true;
  if (path && PROFILE_DIRECTORY_PATH_RE.test(path) && !/\b(?:appoint|names?|joins?|announc|launch|award|sign|acquir|partner|results?)\b/i.test(title)) {
    return true;
  }
  return false;
}

/** Buying signals older than this are history, not timing. */
export const BUYING_SIGNAL_MAX_AGE_DAYS = 548; // ~18 months

/** True when the event behind a signal happened more than ~18 months ago. */
export function isStaleBuyingSignal(
  sig: { publishedDate?: string; title?: string; summary?: string },
  referenceNowMs?: number
): boolean {
  const resolved = resolveSignalEventDate(sig.publishedDate, sig.title, sig.summary, referenceNowMs);
  return resolved.hasDate && (resolved.ageDays ?? 0) > BUYING_SIGNAL_MAX_AGE_DAYS;
}
