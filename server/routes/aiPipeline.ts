/// <reference path="./nodeBuiltins.d.ts" />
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

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RouteContext, RouteResult } from './hubspot';
import {
  fetchSalesmotionAccountDossier,
  type SalesmotionAccountDossier,
} from './salesmotion.js';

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
  'lawsuit',
  'class action',
  'fraud investigation',
  'website visit',
  'tracking pixel',
];

const EXCLUDED_PUBLIC_DOMAINS = [
  'linkedin.com',
  'lusha.com',
  'apollo.io',
  'zoominfo.com',
  'rocketreach.co',
  'contactout.com',
  'theorg.com',
  'equilar.com',
  'people.equilar.com',
  'souqdata.com',
  'indexford.com',
  'globaldata.com',
  'marketscreener.com',
  'craft.co',
  'datanyze.com',
  'dnb.com',
  'owler.com',
  'hrtoday.in',
  'roic.ai',
  'figured.so',
  'cedx.org',
  'streetinsider.com',
  'signalhire.com',
  'leadiq.com',
  'clay.com',
  'seamless.ai',
  'hunter.io',
  'bebee.com',
  'basecareer.co',
  'exa.ai',
  'theofficialboard.com',
  'theofficialboard.org',
  'thewomenweadmire.com',
  'mangaloremirror.com',
  'humantic.ai',
  'seedops.co',
];

const DISCOVERY_EXCLUDED_DOMAINS = [
  ...EXCLUDED_PUBLIC_DOMAINS,
  'wikipedia.org',
  'reddit.com',
  'youtube.com',
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
];

const PUBLISHER_AND_DIRECTORY_DOMAINS = new Set([
  'reuters.com',
  'bloomberg.com',
  'zawya.com',
  'gulfnews.com',
  'arabnews.com',
  'khaleejtimes.com',
  'arabianbusiness.com',
  'thenationalnews.com',
  'techcrunch.com',
  'forbes.com',
  'forbesmiddleeast.com',
  'cnbc.com',
  'bbc.com',
  'bbc.co.uk',
  'ft.com',
  'wsj.com',
  'prnewswire.com',
  'businesswire.com',
  'globenewswire.com',
  'yahoo.com',
  'msn.com',
  'crunchbase.com',
  'pitchbook.com',
  'g2.com',
  'capterra.com',
  'gartner.com',
  'forrester.com',
  'idc.com',
  'statista.com',
  'medium.com',
  'substack.com',
  'github.com',
  'gitlab.com',
  'stackoverflow.com',
  'clutch.co',
  'trustradius.com',
  'softwareadvice.com',
  'sourceforge.net',
  'cbinsights.com',
  'tracxn.com',
  'owler.com',
  'craft.co',
  'dnb.com',
  'indeed.com',
  'glassdoor.com',
  'bayt.com',
  'gulftalent.com',
  'naukrigulf.com',
  'marketsandmarkets.com',
  'grandviewresearch.com',
  'mordorintelligence.com',
  'researchandmarkets.com',
  'marketscreener.com',
  'investing.com',
  'tradingview.com',
  'seekingalpha.com',
  'morningstar.com',
  'gitex.com',
  'leapevent.com',
  'scribd.com',
  'slideshare.net',
  'researchgate.net',
  'arxiv.org',
  'tahawultech.com',
  'itp.net',
  'meed.com',
  'menafn.com',
  'gulftoday.ae',
  'wam.ae',
  'spa.gov.sa',
  'argaam.com',
  'tradearabia.com',
  'economymiddleeast.com',
  'agbi.com',
  'mckinsey.com',
  'bcg.com',
  'bain.com',
  'deloitte.com',
  'pwc.com',
  'ey.com',
  'kpmg.com',
  'oliverwyman.com',
  'accenture.com',
  'capgemini.com',
  'ameinfo.com',
  'consultancy-me.com',
  'alarabiya.net',
  'kanebridgenews.com',
  'arabnews.pk',
  'gulfbusiness.com',
  'emirates247.com',
  'khaleej.com',
  'bloombergasharq.com',
  'channelpostmea.com',
  'cpimediagroup.com',
  'cxoinsightme.com',
  'cio.com',
  'csoonline.com',
  'infoworld.com',
  'computerworld.com',
  'zdnet.com',
  'venturebeat.com',
  'theverge.com',
  'wired.com',
  'fastcompany.com',
  'hbr.org',
  'evalueserve.com',
  'decision.co.za',
  'decisioninc.com',
  'bilytica.com',
  'datarobot.com',
  'exa.ai',
]);

// Known same-category peer clusters so direct rival vendors are blocked even if the user
// did not list every single competitor in Setup Step 1 (e.g. Snowflake -> Cloudera/Teradata/Databricks).
const SAME_CATEGORY_VENDOR_CLUSTERS: Array<{ triggers: string[]; vendors: string[] }> = [
  {
    triggers: [
      'snowflake', 'databricks', 'bigquery', 'redshift', 'fabric', 'data cloud', 'data warehouse',
      'lakehouse', 'iceberg', 'analytics platform', 'ai platform', 'machine learning', 'generative ai',
      'genai', 'mlops', 'data engineering', 'data analytics', 'business intelligence', 'bi platform',
    ],
    vendors: [
      'snowflake', 'databricks', 'cloudera', 'teradata', 'dremio', 'starburst', 'clickhouse',
      'singlestore', 'firebolt', 'vertica', 'confluent', 'fivetran', 'dbtlabs', 'getdbt',
      'informatica', 'talend', 'palantir', 'oracle', 'bigquery', 'redshift', 'synapse',
      'microsoft fabric', 'aws', 'amazon web services', 'google cloud', 'microsoft azure',
      'sap', 'ibm', 'qlik', 'tableau', 'looker', 'domo', 'thoughtspot', 'alteryx', 'mongodb', 'couchbase',
      'datarobot', 'h2o.ai', 'c3.ai', 'scale ai', 'domino data', 'huggingface', 'openai',
      'anthropic', 'cohere', 'mistral', 'evalueserve', 'decision inc', 'bilytica', 'mu sigma',
      'fractal analytics', 'tiger analytics', 'latentview', 'thoughtworks', 'epam', 'globant',
      'cognizant', 'infosys', 'wipro', 'tcs', 'hcltech', 'tech mahindra', 'slalom', 'virtusa',
    ],
  },
  {
    triggers: ['crowdstrike', 'wiz', 'palo alto', 'sentinelone', 'darktrace', 'splunk', 'cnapp', 'cspm', 'edr', 'xdr', 'siem', 'soar', 'cybersecurity', 'cloud security', 'sovereign cloud security'],
    vendors: [
      'crowdstrike', 'wiz', 'palo alto', 'paloaltonetworks', 'sentinelone', 'darktrace',
      'splunk', 'fortinet', 'check point', 'checkpoint', 'zscaler', 'okta', 'cloudflare',
      'lacework', 'orca security', 'qualys', 'tenable', 'rapid7', 'mandiant', 'trellix',
      'sophos', 'trend micro', 'trendmicro', 'cyberark', 'proofpoint', 'rubrik', 'cohesity',
      'varonis', 'netskope', 'arctic wolf', 'snyk', 'datadog', 'dynatrace',
    ],
  },
  {
    triggers: ['servicenow', 'itsm', 'it service management', 'cmdb', 'bmc', 'jira service', 'freshservice'],
    vendors: [
      'servicenow', 'bmc', 'atlassian', 'jira', 'freshworks', 'freshservice', 'zendesk',
      'ivanti', 'manageengine', 'zoho', 'solarwinds', 'sysaid', 'salesforce', 'workday', 'pega', 'appian',
    ],
  },
  {
    triggers: ['datadog', 'dynatrace', 'new relic', 'observability', 'apm', 'log management', 'grafana'],
    vendors: [
      'datadog', 'dynatrace', 'new relic', 'newrelic', 'splunk', 'grafana', 'elastic',
      'elastic.co', 'sumo logic', 'sumologic', 'chronosphere', 'honeycomb', 'appdynamics', 'pagerduty',
    ],
  },
];

const NON_COMPANY_NAME_PATTERN =
  /^(the\s+)?(middle east|gcc|mena|uae|united arab emirates|saudi arabia|ksa|qatar|bahrain|oman|kuwait|dubai|abu dhabi|riyadh|doha|europe|uk|usa|global|world|enterprise|market|industry|sector|digital transformation|cloud computing|artificial intelligence|cybersecurity|data analytics|report|guide|overview|news|blog|article|press release|whitepaper|case study|summit|conference|forum|expo|gitex|leap|top \d+|best \d+|list of|how to|what is|why )\b/i;

const ZERO_GROUNDING_INSTRUCTION =
  "GROUNDING IS STRICTLY DISABLED. Use ONLY the verified public sources, structured account intelligence dossier, and seller website intelligence supplied in this prompt. Never rely on unverified external memory or invent URLs, quotes, or dates. Every 'Known' claim MUST cite one of the supplied source URLs (or Rep context). Anything not present in the provided sources must be labelled 'Gap', 'Assumed', or 'Hypothesis'.";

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

let cachedLocalEnv: Record<string, string> | null = null;
let localEnvLoadedAt = 0;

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
    // No-op in serverless environments where .env.local does not exist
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

export function getServerKeyAvailability(): {
  exa: boolean;
  salesmotion: boolean;
  llm: boolean;
  stt: boolean;
  enrichment: boolean;
} {
  const exa = Boolean(getEnv('EXA_API_KEY') || getEnv('VITE_EXA_API_KEY'));
  const salesmotion = Boolean(getEnv('SALESMOTION_API_KEY') || getEnv('VITE_SALESMOTION_API_KEY'));
  const llm = Boolean(
    getEnv('GEMINI_API_KEY') || getEnv('ANTHROPIC_API_KEY') || getEnv('OPENAI_API_KEY')
  );
  const stt = Boolean(
    getEnv('ELEVENLABS_API_KEY') || getEnv('OPENAI_API_KEY') || getEnv('GEMINI_API_KEY')
  );
  const enrichment = Boolean(getEnv('LUSHA_API_KEY') || getEnv('APOLLO_API_KEY'));
  return { exa, salesmotion, llm, stt, enrichment };
}

interface ResolvedCreds {
  exaKey: string;
  salesmotionKey: string;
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
  let sttProvider: SttProvider =
    rawSttProv === 'openai' || rawSttProv === 'gemini' ? rawSttProv : 'elevenlabs';

  const envSttKey =
    sttProvider === 'openai'
      ? getEnv('OPENAI_API_KEY')
      : sttProvider === 'gemini'
        ? getEnv('GEMINI_API_KEY')
        : getEnv('ELEVENLABS_API_KEY');

  let sttKey = getHeader(headers, 'x-stt-key') || envSttKey;
  if (!sttKey && llmProvider === 'gemini' && llmKey) {
    sttProvider = 'gemini';
    sttKey = llmKey;
  }
  if (!sttKey && sttProvider === 'openai' && llmProvider === 'openai' && llmKey) {
    sttKey = llmKey;
  }

  const exaKey = getHeader(headers, 'x-exa-key') || getEnv('EXA_API_KEY') || getEnv('VITE_EXA_API_KEY');
  const salesmotionKey =
    getHeader(headers, 'x-salesmotion-key') ||
    getEnv('SALESMOTION_API_KEY') ||
    getEnv('VITE_SALESMOTION_API_KEY');

  return { exaKey, salesmotionKey, llmProvider, llmKey, sttProvider, sttKey };
}

function sanitizeLabel(label: unknown, fallback: ClaimLabel = 'Assumed'): ClaimLabel {
  const s = String(label || '').trim();
  const found = VALID_CLAIM_LABELS.find((l) => l.toLowerCase() === s.toLowerCase());
  return found || fallback;
}

function sanitizeSourceType(
  sourceType: unknown,
  fallback?: SourceType,
  sourceUrl?: string | null,
  sourceName?: string | null
): SourceType | undefined {
  // R1: Never allow directory/encyclopedia sites to keep a supplied 'Official / Registry' label
  if (isDirectorySource(sourceUrl, sourceName)) {
    return 'Industry data';
  }
  const s = String(sourceType || '').trim();
  if (!s) return fallback;
  const found = VALID_SOURCE_TYPES.find((t) => t.toLowerCase() === s.toLowerCase());
  return found || fallback;
}

const DIRECTORY_SOURCE_RE =
  /(?:^|\.)(?:theofficialboard\.[a-z]+|theorg\.com|crunchbase\.com|pitchbook\.com|owler\.com|equilar\.com|globaldata\.com|craft\.co|dnb\.com|tracxn\.com|growjo\.com|kompass\.com|thewomenweadmire\.com|marketscreener\.com|zoominfo\.com|apollo\.io|rocketreach\.co|lusha\.com|humantic\.ai|seedops\.co|wikipedia\.org|cbinsights\.com|glassdoor\.[a-z.]+|comparably\.com)$/i;

function isDirectorySource(sourceUrl?: string | null, sourceName?: string | null): boolean {
  const rawUrl = String(sourceUrl || '').trim();
  if (rawUrl) {
    try {
      const host = new URL(rawUrl).hostname.replace(/^www\./, '').toLowerCase();
      if (DIRECTORY_SOURCE_RE.test(host)) return true;
    } catch {
      // ignore invalid URL
    }
  }
  const name = String(sourceName || '').toLowerCase();
  return /\b(?:the\s+official\s+board|theofficialboard|the\s+org|crunchbase|pitchbook|zoominfo|apollo\.io|rocketreach|owler|equilar|women\s+we\s+admire|humantic|seedops|wikipedia|cb\s*insights|glassdoor)\b/.test(
    name
  );
}

function inferSourceType(
  sourceUrl?: string | null,
  sourceName?: string | null,
  origin?: string
): SourceType {
  if (origin === 'seller_note') return 'Rep context';
  // Directory sites (e.g. The Official Board, The Org, Crunchbase) are never official registries
  if (isDirectorySource(sourceUrl, sourceName)) {
    return 'Industry data';
  }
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
  // A "Company release" must come from the company's own channels or a wire service; a news
  // site's article about earnings (e.g. investing.com/news/…earnings…) is Major news.
  let host = '';
  let path = '';
  try {
    const u = new URL(String(sourceUrl || ''));
    host = u.hostname.replace(/^www\./, '').toLowerCase();
    path = u.pathname.toLowerCase();
  } catch {
    // not a URL: fall through to name-based checks
  }
  if (
    /(?:^|\.)(?:prnewswire|businesswire|globenewswire|accesswire|einpresswire)\.com$/.test(host) ||
    /^(?:ir|investor|investors|newsroom|press|media)\./.test(host) ||
    /\/(?:newsroom|press-releases?|press|media-centre|media-center|investor-relations|investors)\//.test(path) ||
    (!host && /(press release|newsroom|annual report)/.test(haystack))
  ) {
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
  // Directory / org-chart sites cannot back a 'Known' claim (R1)
  if (isDirectorySource(sourceUrl)) return 'Assumed';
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
  for (const kw of DO_NOT_MENTION_KEYWORDS) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`\\b${escaped}(?:s|ed|ing)?\\b`, 'i');
    if (pattern.test(text)) {
      return {
        flagged: true,
        reason: `Sensitive topic ("${kw}") — internal awareness only; do not raise directly in openers or first-meeting hooks.`,
      };
    }
  }
  return { flagged: false };
}

const LOW_SIGNAL_NOISE_DOMAINS = [
  'simplywall.st',
  'wisevoter.com',
  'marketbeat.com',
  'zacks.com',
  'fool.com',
  'benzinga.com',
  'tipranks.com',
  'insidermonkey.com',
  'stocktitan.net',
  'defenseworld.net',
  'americanbankingnews.com',
];

function isAssetOrNoiseUrl(url?: string | null): boolean {
  const s = String(url || '').trim().toLowerCase();
  if (!s) return true;
  if (/\.(ashx|css|js|png|jpe?g|gif|svg|ico|woff2?|ttf|xml)(\?|$)/i.test(s)) return true;
  if (s.includes('globalbranding')) return true;
  const host = hostnameFromUrl(s).toLowerCase();
  // Enforce directory & contact-database blocklist across ALL sources (Exa + SalesMotion + cached)
  if (EXCLUDED_PUBLIC_DOMAINS.some((ex) => host === ex || host.endsWith(`.${ex}`))) return true;
  // Block suspicious/scraper/credential-harvesting TLDs (e.g. steven-insight.icu)
  if (/\.(icu|xyz|top|click|loan|gq|tk|ml|cf|buzz|monster|rest|cam|cfd|sbs)$/i.test(host)) return true;
  return LOW_SIGNAL_NOISE_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

function inferPublishedDateFromMeta(rawDate: unknown, title = '', url = ''): string {
  const clean = String(rawDate || '').trim();
  if (clean && !/^undated$/i.test(clean)) return clean;
  const urlFull = url.match(/(?:\/|[_-])(20(?:1\d|2\d))[-_/\.](0[1-9]|1[0-2])[-_/\.](0[1-9]|[12]\d|3[01])(?:\/|[_.\-]|$)/);
  if (urlFull) return `${urlFull[1]}-${urlFull[2]}-${urlFull[3]}`;
  const urlYm = url.match(/(?:\/|[_-])(20(?:1\d|2\d))[-_/](0[1-9]|1[0-2])(?:\/|[_.\-]|$)/);
  if (urlYm) return `${urlYm[1]}-${urlYm[2]}`;
  const titlePeriod = title.match(/\b(Q[1-4]\s*20(?:1\d|2\d)|H[12]\s*20(?:1\d|2\d)|9M\s*20(?:1\d|2\d)|FY\s*20(?:1\d|2\d)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20(?:1\d|2\d))\b/i);
  if (titlePeriod) return titlePeriod[1].replace(/\s+/g, ' ');
  const yearOnly = `${title} ${url}`.match(/\b(20(?:1[89]|2\d))\b/);
  if (yearOnly) return yearOnly[1];
  return 'Undated';
}

function hasBracketPlaceholders(text?: string | null): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  // Detect fill-in-the-blank template brackets like [Process], [Metric], [Outcome], [X%], [N weeks], [Similar ...]
  // while ignoring legitimate numeric inline citations like [1] or [12].
  return /\[(?!\d{1,2}\])(?:[A-Za-z][^\]\n]{0,60}|X%|N\s+\w+)\]/i.test(s);
}

function cleanLinkedInScrapeNoise(text?: string | null): string {
  if (!text) return '';
  return text
    .replace(/\s*-{3,}\s*Specialties:[\s\S]*$/i, '')
    .replace(/\s*\bSpecialties:\s*(?:[^.\n]{20,}(?:•|,|\|)){2,}[\s\S]*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripInternalLeakTokens(node: unknown, keyName = '', allowControlTower = false): unknown {
  if (typeof node === 'string') {
    if (/url$/i.test(keyName) || /^https?:\/\//i.test(node.trim())) return node;
    let out = node
      .replace(/\s*\[(?:win-\d+(?:\s*,\s*win-\d+)*|dossier|product\s*spec|wins|profile|services|seller\s*profile|rep\s*context)\]/gi, '')
      .replace(/\s*\[https?:\/\/[^\]]+\]/gi, '')
      .replace(/\s*\((?:[^()]*\b(?:Behaviour|Behavior|Rule|Spec)\s*(?:0?\d|1\d|2\d)\b[^()]*)\)/gi, '')
      .replace(/\b(?:Behaviour|Behavior)\s*(?:1|6|12|13)\b\s*[:\-–—]?\s*/gi, '')
      .replace(/\bRule\s*(?:12|13)\b\s*[:\-–—]?\s*/gi, '')
      .replace(/\bSpec\s*0?9\b\s*[:\-–—]?\s*/gi, '')
      .replace(/\bofficial\s+board\s+registry\b/gi, 'public executive directory')
      // Strip internal prompt labels like "(GAP)" or nested "(N/A (Public Joint Stock Company))"
      .replace(/\s*\(GAP\)/gi, '')
      .replace(/\s*\(N\/A\s*\(([^)]+)\)\)/gi, ' ($1)')
      // Collapse consecutive duplicate inline citations e.g. [18][18] or [18] [18] -> [18]
      .replace(/(\[\d{1,2}\])(?:\s*\1)+/g, '$1');
    if (!allowControlTower) {
      out = out.replace(/\bSuper[\s-]*Intelligence\s+Control\s+Tower\b/gi, 'enterprise platform');
    }
    return out
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]*\n[ \t]*/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  if (Array.isArray(node)) {
    return node.map((item) => stripInternalLeakTokens(item, keyName, allowControlTower));
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = stripInternalLeakTokens(v, k, allowControlTower);
    }
    return out;
  }
  return node;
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
  maxTokens?: number;
  timeoutMs?: number;
  preferHighQuality?: boolean;
  /** Optional ordered Gemini model preference list (allows parallel calls to use distinct quota buckets) */
  modelCandidates?: string[];
  imageBase64?: string;
  imageMimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
}

const discoveredGeminiModelsCache = new Map<string, string[]>();

const EXCLUDED_GEMINI_MODEL_PATTERN = /(embedding|imagen|image|aqa|tts|audio|robotics|veo|gemma|transcribe|computer-use)/i;

function scoreDiscoveredGeminiModel(modelId: string): number {
  const id = modelId.toLowerCase();
  let score = 0;
  if (!/(^|[-_])exp($|[-_])/.test(id)) score += 100;
  if (!/preview/i.test(id)) score += 10;
  if (/3\.5/.test(id)) score += 55;
  else if (/3\./.test(id)) score += 45;
  else if (/2\.5/.test(id)) score += 40;
  else if (/2\.0/.test(id)) score += 25;
  else if (/1\.5/.test(id)) score += 10;

  if (/flash/.test(id) && !/lite/.test(id)) score += 30;
  else if (/flash-lite/.test(id)) score += 25;
  else if (/pro/.test(id)) score += 20;
  return score;
}

async function discoverSupportedGeminiModels(apiKey: string): Promise<string[]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return [];

  const json = (await res.json()) as {
    models?: Array<{
      name?: string;
      supportedGenerationMethods?: string[];
    }>;
  };

  const candidates = (json.models || [])
    .filter(
      (m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent')
    )
    .map((m) => String(m.name || '').replace(/^models\//, '').trim())
    .filter((id) => Boolean(id) && /^gemini/i.test(id) && !EXCLUDED_GEMINI_MODEL_PATTERN.test(id));

  const uniqueSorted = Array.from(new Set(candidates)).sort(
    (a, b) => scoreDiscoveredGeminiModel(b) - scoreDiscoveredGeminiModel(a)
  );
  return uniqueSorted.slice(0, 10);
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

  // ZERO-GROUNDING ENFORCEMENT: Never attach `tools`, `googleSearch`, or
  // `googleSearchRetrieval` to Gemini requests. All external evidence MUST
  // enter explicitly via Exa.ai search results supplied in the prompt.
  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: opts.systemPrompt }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: opts.maxTokens || 8192,
      ...(opts.expectJson ? { responseMimeType: 'application/json' } : {}),
    },
  };

  const cacheKey = opts.apiKey.slice(-8);
  const models =
    opts.modelCandidates && opts.modelCandidates.length > 0
      ? opts.modelCandidates
      : opts.preferHighQuality
        ? ['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview']
        : ['gemini-3.1-flash-lite-preview', 'gemini-3-flash-preview'];
  const cachedModels = discoveredGeminiModelsCache.get(cacheKey) || [];
  const initialCandidates =
    opts.modelCandidates || opts.preferHighQuality
      ? Array.from(new Set([...models, ...cachedModels]))
      : Array.from(new Set([...cachedModels, ...models]));

  const tried = new Set<string>();
  const errors: string[] = [];
  const totalBudgetMs = Math.max(10000, opts.timeoutMs || 48000);
  const deadlineAt = Date.now() + totalBudgetMs;

  const tryModels = async (modelList: string[]): Promise<string | null> => {
    for (const model of modelList) {
      if (tried.has(model)) continue;
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs < 6000) {
        errors.push(`budget exhausted before ${model}`);
        break;
      }
      tried.add(model);

      // Gemini 3.5 / 3.1-flash-lite support thinkingLevel 'MINIMAL'; newer 3.6+/3.8/Pro models
      // require 'LOW' (not 'MINIMAL'). If any model still rejects thinkingConfig with 400, retry without it.
      const supportsMinimalThinking = /gemini-(3\.5-flash|3\.1-flash-lite|3-flash)/i.test(model);
      const isGemini3 = /gemini-3/i.test(model);
      const isGemini25 = /gemini-2\.5/i.test(model);
      const thinkingOverride =
        opts.expectJson && supportsMinimalThinking
          ? { thinkingConfig: { thinkingLevel: 'MINIMAL' } }
          : opts.expectJson && isGemini3
            ? { thinkingConfig: { thinkingLevel: 'LOW' } }
            : opts.expectJson && isGemini25
              ? { thinkingConfig: { thinkingBudget: 0 } }
              : {};
      const modelBody: Record<string, unknown> = {
        ...body,
        generationConfig: {
          ...(body.generationConfig as Record<string, unknown>),
          ...thinkingOverride,
        },
      };

      // Cap the first model attempt at 26s whenever fallback models remain so a single slow
      // preview model can NEVER starve faster fallbacks (flash-lite / gemini-2.5-flash) of time.
      const perAttemptTimeoutMs =
        modelList.length > 1 && tried.size === 1 && remainingMs > 30000
          ? 26000
          : remainingMs;

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        opts.apiKey
      )}`;
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(modelBody),
          signal: AbortSignal.timeout(Math.max(5000, perAttemptTimeoutMs)),
        });

        if (res.status === 400 && Object.keys(thinkingOverride).length > 0) {
          const errBody = await res.text().catch(() => '');
          const retryLeft = deadlineAt - Date.now();
          if (/thinking/i.test(errBody) && retryLeft >= 6000) {
            res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(retryLeft),
            });
          } else {
            errors.push(`${model} rejected (400)`);
            continue;
          }
        }
      } catch (fetchErr) {
        const msg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
        errors.push(`${model} timeout/network (${msg.slice(0, 60)})`);
        if (deadlineAt - Date.now() >= 10000) {
          continue;
        }
        throw fetchErr;
      }

      if (res.status === 404 || res.status === 503 || res.status === 429) {
        errors.push(`${model} unavailable (${res.status})`);
        continue;
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`AI Analysis Engine (${res.status}): ${errText.slice(0, 220)}`);
      }

      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('\n')
        .trim();
      if (!text) throw new Error('AI Analysis Engine returned empty text.');
      return text;
    }
    return null;
  };

  const initialResult = await tryModels(initialCandidates);
  if (initialResult !== null) return initialResult;

  // If models failed due to transient 429/503 burst and enough budget remains, pause briefly and retry top 2 once
  const hadTransientLimit = errors.some((e) => /\(429\)|\(503\)/.test(e));
  if (hadTransientLimit && deadlineAt - Date.now() >= 14000) {
    await new Promise((r) => setTimeout(r, 2000));
    tried.clear();
    const retryTop = await tryModels(initialCandidates.slice(0, 2));
    if (retryTop !== null) return retryTop;
  }

  // Auto-discover supported models if all initial candidates returned 404/429/503 AND enough budget remains
  const had404 = errors.some((e) => /\(404\)/.test(e));
  if ((had404 || hadTransientLimit) && deadlineAt - Date.now() >= 12000) {
    try {
      const discovered = await discoverSupportedGeminiModels(opts.apiKey);
      if (discovered.length > 0) {
        discoveredGeminiModelsCache.set(cacheKey, discovered);
        const retryResult = await tryModels(discovered);
        if (retryResult !== null) return retryResult;
      }
    } catch {
      // Fall through to structured error below
    }
  }

  throw new Error(
    `AI Analysis Engine call failed (${errors.length > 0 ? errors.slice(0, 4).join('; ') : 'no supported model'})`
  );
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
        max_tokens: opts.maxTokens || 6400,
        temperature: 0.2,
        system: opts.systemPrompt,
        messages: [{ role: 'user', content }],
      }),
      signal: AbortSignal.timeout(opts.timeoutMs || 48000),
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
    model: opts.imageBase64 || (opts.maxTokens && opts.maxTokens >= 6000) ? 'gpt-4o' : 'gpt-4o-mini',
    temperature: 0.2,
    max_tokens: opts.maxTokens || 6000,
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
    signal: AbortSignal.timeout(opts.timeoutMs || 48000),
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

interface ExaBriefResearchOptions {
  companyName: string;
  domain: string;
  exaKey: string;
  servicesContext?: string;
  sellerCompanyName?: string;
  sellerWebsite?: string;
  meetingPersona?: string;
  attendees?: string;
  region?: string;
  industry?: string;
  researchDepth?: 'deep' | 'deep-lite';
  researchTrack?: 'all' | 'company' | 'people';
  includeStructuredBriefSchema?: boolean;
  totalBudgetMs?: number;
}

interface ExaBriefResearchResult {
  signals: PublicSignal[];
  researchMode: 'deep' | 'deep-lite' | 'auto';
  synthesizedOverview?: string;
  structuredBriefOutput?: Record<string, string>;
  outputGrounding?: unknown;
  queriesUsed: string[];
}

interface RawExaResultItem {
  title?: string;
  url?: string;
  publishedDate?: string;
  text?: string;
  summary?: string;
  highlights?: string[];
  _group?: PublicSignal['group'];
}

function cleanExaSignalText(raw: string): string {
  if (!raw) return '';
  let text = raw
    // Strip markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\((?:https?:\/\/[^)]+)\)/g, '$1')
    // Strip raw markdown headings/bullets/bold markers
    .replace(/(?:^|\s)#{1,6}\s+/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  // Strip LLM/Exa meta-refusal lead-in sentences ("The supplied content does not mention...")
  text = text
    .replace(
      /^(?:The\s+(?:supplied|provided|given|available)\s+(?:content|text|document|source|sources|excerpt|page|article)|Based\s+on\s+the\s+(?:supplied|provided)\s+(?:content|sources)|There\s+is\s+no\s+(?:mention|information|explicit\s+mention)|This\s+(?:page|document|source|excerpt)\s+does\s+not\s+(?:mention|contain|specify))[^.!?]*[.!?]\s*(?:—\s*|-\s*)?/i,
      ''
    )
    .trim();
  return text;
}

interface RegionalSearchContext {
  isRegionalSubsidiary: boolean;
  hasSpecificRegion: boolean;
  baseBrand: string;
  regionalSearchClause: string;
  regionalTerms: string[];
  domainPathPrefix: string;
  localTlds: string[];
  accountMatchTokens: string[];
  domainMatchNeedle: string;
}

function buildRegionalSearchContext(
  companyName: string,
  domain: string,
  region?: string
): RegionalSearchContext {
  const cleanName = companyName.trim();
  const rawDomain = domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  const slashIdx = rawDomain.indexOf('/');
  const domainPathPrefix = slashIdx > 0 ? rawDomain : '';
  const domainHost = slashIdx > 0 ? rawDomain.slice(0, slashIdx) : rawDomain;

  const regionClean = (region || '').trim();
  const regionLower = `${cleanName} ${regionClean} ${rawDomain}`.toLowerCase();
  const suffixMatch = cleanName.match(
    /\s+(ksa|saudi(?:\s+arabia)?|uae|dubai|abu\s+dhabi|me|middle\s+east|mena|qatar|bahrain|kuwait|oman|uk|europe|emea|egypt|india|singapore|apac)\b$/i
  );
  const baseBrand = suffixMatch ? cleanName.slice(0, suffixMatch.index).trim() : cleanName;
  const isKsa = /\b(ksa|saudi|riyadh|jeddah)\b/i.test(regionLower) || /\/sa(\/|$)/i.test(rawDomain) || /\.sa(\/|$)/.test(rawDomain);
  const isUae = /\b(uae|united arab emirates|dubai|abu dhabi)\b/i.test(regionLower) || /\/ae(\/|$)/i.test(rawDomain) || /\.ae(\/|$)/.test(rawDomain);
  const isQatar = /\b(qatar|doha)\b/i.test(regionLower) || /\/qa(\/|$)/i.test(rawDomain) || /\.qa(\/|$)/.test(rawDomain);
  const isBahrain = /\b(bahrain|manama)\b/i.test(regionLower) || /\.bh(\/|$)/.test(rawDomain);
  const isKuwait = /\b(kuwait)\b/i.test(regionLower) || /\.kw(\/|$)/.test(rawDomain);
  const isOman = /\b(oman|muscat)\b/i.test(regionLower) || /\.om(\/|$)/.test(rawDomain);
  const isMiddleEast = isKsa || isUae || isQatar || isBahrain || isKuwait || isOman || /\b(middle east|mena|gcc)\b/i.test(regionLower) || /\/(m1|me)(\/|$)/i.test(rawDomain);
  const isEurope =
    /\b(europe|european|eu|emea|german|germany|france|french|belgium|belgian|ireland|irish|netherlands|dutch|switzerland|swiss|spain|spanish|italy|italian|sweden|swedish)\b/i.test(regionLower) ||
    /\.(de|fr|nl|ch|be|ie|es|it|se|eu)(\/|$)/.test(rawDomain);
  const isRegionalSubsidiary = Boolean(suffixMatch || domainPathPrefix);
  const isGenericRegion = !regionClean || /^(?:global|worldwide|international|all|n\/a|unknown|in-country)$/i.test(regionClean);
  const hasSpecificRegion = Boolean(isRegionalSubsidiary || isMiddleEast || isEurope || !isGenericRegion);

  const aliases = new Set<string>([cleanName]);
  const regionalTerms: string[] = [];
  const localTlds: string[] = [];
  if (isKsa) {
    if (baseBrand && baseBrand !== cleanName) {
      aliases.add(`${baseBrand} Saudi Arabia`);
      aliases.add(`${baseBrand} Middle East`);
      if (/^kpmg$/i.test(baseBrand)) aliases.add('KPMG Al Fozan');
    }
    regionalTerms.push('Saudi Arabia', 'KSA', 'Riyadh', 'Jeddah', 'Saudi', 'Middle East', 'Al Fozan');
    localTlds.push('.sa');
  } else if (isUae) {
    if (baseBrand && baseBrand !== cleanName) {
      aliases.add(`${baseBrand} UAE`);
      aliases.add(`${baseBrand} Middle East`);
    }
    regionalTerms.push('UAE', 'United Arab Emirates', 'Dubai', 'Abu Dhabi', 'Emirates', 'Middle East');
    localTlds.push('.ae');
  } else if (isQatar) {
    regionalTerms.push('Qatar', 'Doha', 'Middle East');
    localTlds.push('.qa');
  } else if (isBahrain) {
    regionalTerms.push('Bahrain', 'Manama', 'Middle East');
    localTlds.push('.bh');
  } else if (isKuwait) {
    regionalTerms.push('Kuwait', 'Middle East');
    localTlds.push('.kw');
  } else if (isOman) {
    regionalTerms.push('Oman', 'Muscat', 'Middle East');
    localTlds.push('.om');
  } else if (isMiddleEast) {
    if (baseBrand && baseBrand !== cleanName) {
      aliases.add(`${baseBrand} Middle East`);
    }
    regionalTerms.push('Middle East', 'GCC', 'MENA');
  } else if (!isGenericRegion) {
    regionalTerms.push(regionClean);
  } else if (isEurope) {
    regionalTerms.push('Europe');
  }

  const regionalSearchClause =
    aliases.size > 1
      ? `(${Array.from(aliases)
          .slice(0, 4)
          .map((a) => `"${a}"`)
          .join(' OR ')})`
      : `"${cleanName}"`;

  const domainMatchNeedle = domainPathPrefix || (domainHost.length >= 4 ? domainHost : '');
  const accountMatchTokensSet = new Set<string>();
  for (const alias of aliases) {
    const cleaned = alias.trim().toLowerCase();
    if (cleaned.length >= 3) accountMatchTokensSet.add(cleaned);
  }
  if (!isRegionalSubsidiary) {
    const strippedLegal = cleanName
      .replace(/\b(inc\.?|llc|ltd\.?|limited|plc|corp\.?|corporation|co\.?|company|group|holdings?|sa|se|ag|nv|bv|gmbh)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    if (strippedLegal.length >= 3) accountMatchTokensSet.add(strippedLegal);
    const hostLabel = domainHost.split('.')[0] || '';
    if (hostLabel.length >= 4 && !/^(www|mail|info|corp|group|global|home|news|blog)$/.test(hostLabel)) {
      accountMatchTokensSet.add(hostLabel);
    }
  }
  const accountMatchTokens = Array.from(accountMatchTokensSet);

  return {
    isRegionalSubsidiary,
    hasSpecificRegion,
    baseBrand,
    regionalSearchClause,
    regionalTerms,
    domainPathPrefix,
    localTlds,
    accountMatchTokens,
    domainMatchNeedle,
  };
}

function isForeignSubsidiaryNoise(
  sig: { title?: string; summary?: string; sourceUrl?: string },
  regionalCtx: RegionalSearchContext
): boolean {
  if ((!regionalCtx.isRegionalSubsidiary && !regionalCtx.hasSpecificRegion) || regionalCtx.regionalTerms.length === 0) {
    return false;
  }
  const urlStr = String(sig.sourceUrl || '').toLowerCase();
  const titleSnippetHay = `${sig.title || ''} ${sig.summary || ''}`.toLowerCase();
  const hay = `${titleSnippetHay} ${urlStr}`;
  const targetIsUs = regionalCtx.regionalTerms.some((t) => /\b(united states|usa|us|north america)\b/i.test(t));
  const targetIsUk = regionalCtx.regionalTerms.some((t) => /\b(uk|united kingdom|britain|london)\b/i.test(t));
  const targetIsEurope = regionalCtx.regionalTerms.some((t) =>
    /\b(europe|european|eu|emea|german|germany|france|french|belgium|belgian|ireland|irish|netherlands|dutch|switzerland|swiss|spain|spanish|italy|italian|sweden|swedish|austria|austrian|poland|polish|nordics?|denmark|danish|norway|norwegian|finland|finnish|portugal|portuguese|luxembourg)\b/i.test(t)
  );
  const matchesTargetRegion = regionalCtx.regionalTerms.some((t) => hay.includes(t.toLowerCase()));
  if (matchesTargetRegion) return false;
  if (regionalCtx.domainPathPrefix && hay.includes(regionalCtx.domainPathPrefix)) return false;
  if (regionalCtx.localTlds.some((tld) => hostnameFromUrl(urlStr).toLowerCase().endsWith(tld))) return false;

  const mentionsAccountExplicitly = Boolean(
    regionalCtx.accountMatchTokens.some((tok) => {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(titleSnippetHay);
    }) ||
      (regionalCtx.domainMatchNeedle && titleSnippetHay.includes(regionalCtx.domainMatchNeedle))
  );

  // Drop US/foreign-office stories, US Big Four trackers, and global-only revenue articles that never mention the local entity/region
  const foreignOfficeRe = targetIsUs
    ? /\b(scotland|scottish|uk\s+budget|hmrc|belgium|belgian|malaysia|lhdn|canada|canadian|australia|australian|ireland|german|germany|france|french|japan|japanese|brazil|india\s+budget)\b/i
    : targetIsUk
      ? /\b(kpmg\s+u\.?s\.?|deloitte\s+u\.?s\.?|pwc\s+u\.?s\.?|ey\s+u\.?s\.?|u\.?s\.?\s+(?:big\s+four|revenue|firm|audit|tax|office|chair|ceo|partner|tracker)|big\s+four\s+(?:u\.?s\.?|us\s+)?tracker|united states|irs\b|pcaob|paul knopp|tim walsh|arizona|new york|washington,?\s*d\.?c\.?|belgium|belgian|malaysia|lhdn|canada|canadian|australia|australian|german|germany|france|french|japan|japanese|brazil|india\s+budget)\b/i
      : targetIsEurope
        ? /\b(kpmg\s+u\.?s\.?|deloitte\s+u\.?s\.?|pwc\s+u\.?s\.?|ey\s+u\.?s\.?|u\.?s\.?\s+(?:big\s+four|revenue|firm|audit|tax|office|chair|ceo|partner|tracker)|big\s+four\s+(?:u\.?s\.?|us\s+)?tracker|united states|irs\b|pcaob|paul knopp|tim walsh|arizona|new york|washington,?\s*d\.?c\.?|chicago|california|texas|malaysia|lhdn|canada|canadian|australia|australian|japan|japanese|brazil|india\s+budget|global\s+revenue\s+of\s+\$?\d|worldwide\s+revenue\s+of\s+\$?\d|global\s+annual\s+review)\b/i
        : /\b(kpmg\s+u\.?s\.?|deloitte\s+u\.?s\.?|pwc\s+u\.?s\.?|ey\s+u\.?s\.?|u\.?s\.?\s+(?:big\s+four|revenue|firm|audit|tax|office|chair|ceo|partner|tracker)|big\s+four\s+(?:u\.?s\.?|us\s+)?tracker|united states|irs\b|pcaob|paul knopp|tim walsh|arizona|new york|washington,?\s*d\.?c\.?|chicago|california|texas|scotland|scottish|uk\s+budget|hmrc|belgium|belgian|malaysia|lhdn|canada|canadian|australia|australian|ireland|german|germany|france|french|japan|japanese|brazil|india\s+budget|global\s+revenue\s+of\s+\$?\d|worldwide\s+revenue\s+of\s+\$?\d|global\s+annual\s+review)\b/i;
  const foreignPathRe = targetIsUs
    ? /\/(uk|en-gb|be|my|ca|au|de|fr|jp|ie|ch|nl|in)\//i
    : targetIsUk
      ? mentionsAccountExplicitly
        ? /\/(us|xx|be|my|ca|au|de|fr|jp|ie|ch|nl|in)\//i
        : /\/(us|en-us|xx|be|my|ca|au|de|fr|jp|ie|ch|nl|in)\//i
      : targetIsEurope
        ? mentionsAccountExplicitly
          ? /\/(us|xx|my|ca|au|jp|in)\//i
          : /\/(us|en-us|xx|my|ca|au|jp|in|global)\//i
        : mentionsAccountExplicitly
          ? /\/(us|uk|en-gb|xx|be|my|ca|au|de|fr|jp|ie|ch|nl|in)\//i
          : /\/(us|en-us|uk|en-gb|xx|be|my|ca|au|de|fr|jp|ie|ch|nl|in|global)\//i;
  return foreignOfficeRe.test(hay) || foreignPathRe.test(urlStr);
}

function isUndatedBoilerplatePage(url: string, title: string, snippet: string, realDate: string): boolean {
  const lowerUrl = url.trim().toLowerCase();
  const titleLower = title.trim().toLowerCase();
  const snippetLower = snippet.trim().toLowerCase();

  // Always reject stock ticker / quote wrapper pages regardless of crawl date
  const stockQuoteUrlRe =
    /(?:reuters\.com\/markets\/companies\/|finance\.yahoo\.com\/quote\/|bloomberg\.com\/quote\/|investing\.com\/equities\/|tradingview\.com\/symbols\/|google\.com\/finance\/quote\/|morningstar\.com\/stocks\/|wsj\.com\/market-data\/quotes\/|marketwatch\.com\/investing\/stock\/|barrons\.com\/market-data\/stocks\/|seekingalpha\.com\/symbol\/[^/]+\/?$)/i;
  const stockQuoteTitleRe =
    /\b(stock\s+price|share\s+price|stock\s+quote|live\s+quote|company\s+profile\s*&\s*key\s+metrics|interactive\s+stock\s+chart)\b/i;
  if (stockQuoteUrlRe.test(lowerUrl) || stockQuoteTitleRe.test(titleLower)) {
    return true;
  }

  const isUndated = !realDate || /^undated$/i.test(realDate);
  if (!isUndated) return false;

  // Keep official leadership / executive / governance / investor-relations pages even if undated
  if (
    /\/(leadership|executive|management|governance|board|contacts?|annual-report|investor|press|newsroom|news|media|about\/leadership|our-people)/i.test(
      lowerUrl
    ) ||
    /\b(executive committee|board of directors|chief executive|chief information|chief financial|annual report|financial results)\b/i.test(
      `${titleLower} ${snippetLower}`
    )
  ) {
    return false;
  }

  // Reject undated generic boilerplate routes (pricing, product menus, login, contact, root careers)
  let pathname = '';
  try {
    pathname = new URL(lowerUrl).pathname.replace(/\/+$/, '');
  } catch {
    pathname = '';
  }
  const boilerplatePathRe =
    /^\/?(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:pricing|prices|plans|products?|solutions?|services?|contact(?:-us)?|login|log-in|signin|sign-in|signup|sign-up|register|careers?|jobs|privacy(?:-policy)?|terms(?:-of-use|-and-conditions)?|cookies?|sitemap|search|help|support|faq|cart|checkout|shop|store|demo|request-demo|free-trial)$/i;
  if (boilerplatePathRe.test(pathname)) return true;

  const genericMenuTitleRe =
    /^(?:home|welcome|pricing|plans\s*&\s*pricing|products|solutions|services|contact\s+us|log\s*in|sign\s*in|careers|privacy\s+policy|terms\s+of\s+(?:use|service))(?:\s*[\|\-–—:]\s*.*)?$/i;
  if (genericMenuTitleRe.test(titleLower)) return true;

  return false;
}

function matchesTargetAccount(
  r: { url?: string; title?: string; summary?: string; highlights?: string[]; text?: string },
  companyName: string,
  buyerDomain?: string,
  regionalCtx?: RegionalSearchContext
): boolean {
  const host = hostnameFromUrl(r.url || '').toLowerCase();
  const buyerHost = buyerDomain ? cleanHostname(buyerDomain, '').toLowerCase() : '';
  if (buyerHost && buyerHost !== 'example.com' && (host === buyerHost || host.endsWith(`.${buyerHost}`))) {
    return true;
  }

  const hay = [
    r.title || '',
    r.url || '',
    typeof r.summary === 'string' ? r.summary : '',
    Array.isArray(r.highlights) ? r.highlights.join(' ') : '',
    typeof r.text === 'string' ? r.text.slice(0, 600) : '',
  ]
    .join(' ')
    .toLowerCase();

  const cleanFull = companyName
    .toLowerCase()
    .replace(/\b(ltd|llc|inc|corp|corporation|plc|co|company|group|holdings?|limited|saoc|pjsc|jsc)\b/gi, ' ')
    .replace(/[^a-z0-9\s&.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const baseBrand = (regionalCtx?.baseBrand || cleanFull)
    .toLowerCase()
    .replace(/\b(ltd|llc|inc|corp|corporation|plc|co|company|group|holdings?|limited|saoc|pjsc|jsc)\b/gi, ' ')
    .replace(/[^a-z0-9\s&.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const domainRoot = buyerHost ? buyerHost.split('.')[0] : '';
  const candidates = Array.from(new Set([companyName.toLowerCase().trim(), cleanFull, baseBrand].filter((c) => c.length >= 2)));

  for (const cand of candidates) {
    if (cand.length <= 4) {
      const escaped = cand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(hay)) return true;
    } else if (hay.includes(cand)) {
      return true;
    }
  }
  if (domainRoot && domainRoot.length >= 4 && !/^(?:example|company|group|global|middleeast|arabia)$/.test(domainRoot)) {
    if (hay.includes(domainRoot)) return true;
  }
  // Multi-word company name fallback: require primary distinctive core token (>= 4 chars, not a geo/generic word)
  const genericTokens = new Set([
    'saudi', 'arabia', 'emirates', 'dubai', 'qatar', 'bahrain', 'kuwait', 'oman', 'middle', 'east',
    'bank', 'group', 'global', 'digital', 'cloud', 'tech', 'technology', 'solutions', 'services',
    'systems', 'capital', 'financial', 'energy', 'telecom', 'national', 'international', 'first',
    'united', 'gulf', 'arab', 'mena', 'holdings', 'ventures', 'partners', 'advisory',
  ]);
  const coreTokens = baseBrand
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !genericTokens.has(t));
  if (coreTokens.length > 0 && coreTokens.some((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(hay))) {
    return true;
  }
  return false;
}

function extractRealPublishedDate(rawDate?: string | null, url?: string): string {
  const s = String(rawDate || '').trim();
  const iso = s.match(/^\d{4}-\d{2}-\d{2}/);
  if (iso) return iso[0];
  if (url) {
    const ymd = url.match(/\/(20\d{2})\/([01]\d)\/([0-3]\d)(?:\/|$)/);
    if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
    const ym = url.match(/\/(20\d{2})\/([01]\d)(?:\/|$)/);
    if (ym) return `${ym[1]}-${ym[2]}-01`;
  }
  return '';
}

interface SignalFilterContext {
  sellerHost?: string;
  buyerDomain?: string;
  regionalCtx?: RegionalSearchContext;
}

function mapRawExaResultsToSignals(
  results: RawExaResultItem[],
  companyName: string,
  maxItems = 18,
  filterCtx?: SignalFilterContext
): PublicSignal[] {
  const seen = new Set<string>();
  const mapped: PublicSignal[] = [];
  const sellerHost = (filterCtx?.sellerHost || '').trim().toLowerCase();
  const buyerHost = filterCtx?.buyerDomain ? cleanHostname(filterCtx.buyerDomain, '').toLowerCase() : '';
  const regionalCtx = filterCtx?.regionalCtx;

  for (let idx = 0; idx < results.length && mapped.length < maxItems; idx += 1) {
    const r = results[idx];
    if (!r || !r.url) continue;
    const key = normalizeUrlKey(r.url);
    if (seen.has(key)) continue;
    const host = hostnameFromUrl(r.url).toLowerCase();
    if (EXCLUDED_PUBLIC_DOMAINS.some((ex) => host === ex || host.endsWith(`.${ex}`))) continue;
    if (isAssetOrNoiseUrl(r.url)) continue;
    // Issue #7: Exclude results from the seller's own domain (unless target IS the seller)
    if (sellerHost && sellerHost !== buyerHost && (host === sellerHost || host.endsWith(`.${sellerHost}`))) {
      continue;
    }

    const highlightText = Array.isArray(r.highlights)
      ? cleanExaSignalText(r.highlights.filter(Boolean).join(' '))
      : '';
    const summaryText = typeof r.summary === 'string' ? cleanExaSignalText(r.summary) : '';
    const rawSnippet = [summaryText, highlightText]
      .filter(Boolean)
      .join(' — ')
      .trim();
    const snippet =
      (rawSnippet ? rawSnippet.slice(0, 1100) : '') ||
      (r.text ? cleanExaSignalText(r.text).slice(0, 750) : `Public primary update referenced on ${host}.`);

    // Issue #7/#20: Require target account's name or domain to appear in title, URL, or snippet
    if (!matchesTargetAccount(r, companyName, filterCtx?.buyerDomain, regionalCtx)) {
      continue;
    }

    const extractedDate = extractRealPublishedDate(r.publishedDate, r.url);
    const inferredDate = extractedDate || inferPublishedDateFromMeta('', r.title || '', r.url);
    const hasRealDate = Boolean(inferredDate && !/^undated$/i.test(inferredDate));
    const publishedDate = hasRealDate ? inferredDate : 'Undated';

    // Issue #10: Filter out undated non-event boilerplate pages & stock ticker quote pages
    if (isUndatedBoilerplatePage(r.url, r.title || '', snippet, publishedDate)) {
      continue;
    }

    // Issue #10/#20: Filter out foreign-office / US-only / global-only noise when target has a specific country/region
    if (regionalCtx && isForeignSubsidiaryNoise({ title: r.title, summary: snippet, sourceUrl: r.url }, regionalCtx)) {
      continue;
    }

    seen.add(key);
    const dnm = detectDoNotMention(`${r.title || ''} ${snippet}`);
    const sourceType = inferSourceType(r.url, host, 'public_exa');
    const rawLabel: ClaimLabel = hasRealDate ? 'Known' : 'Assumed';

    mapped.push({
      id: `exa-deep-${Date.now()}-${idx}`,
      ...(r._group ? { group: r._group } : {}),
      title: (r.title || `${companyName} public signal`).trim(),
      summary: snippet,
      label: validateClaimLabel(rawLabel, r.url, sourceType),
      sourceName: host,
      sourceType,
      sourceUrl: r.url.trim(),
      publishedDate,
      doNotMention: dnm.flagged,
      doNotMentionReason: dnm.reason,
      origin: 'public_exa',
    });
  }

  return mapped;
}

/**
 * Reserves balanced slots across primary search, seller-account relationship evidence,
 * executive/leadership bios, news, and proof points so none are crowded out.
 */
function mergeBalancedExaResults(
  primary: RawExaResultItem[],
  exec: RawExaResultItem[],
  news: RawExaResultItem[],
  proof: RawExaResultItem[],
  maxItems = 30,
  relationship: RawExaResultItem[] = []
): RawExaResultItem[] {
  const seen = new Set<string>();
  const isValidNew = (r: RawExaResultItem): boolean => {
    if (!r || !r.url) return false;
    const host = hostnameFromUrl(r.url);
    if (EXCLUDED_PUBLIC_DOMAINS.some((ex) => host === ex || host.endsWith(`.${ex}`))) return false;
    const key = normalizeUrlKey(r.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };

  const taggedExec = exec.map((r) => ({ ...r, _group: 'people' as const }));
  const take = (items: RawExaResultItem[], limit: number): RawExaResultItem[] => {
    const out: RawExaResultItem[] = [];
    for (const item of items) {
      if (out.length >= limit) break;
      if (isValidNew(item)) out.push(item);
    }
    return out;
  };

  const pickedRelationship = take(relationship, 5);
  const pickedExec = take(taggedExec, 7);
  const pickedNews = take(news, 5);
  const pickedProof = take(proof, 2);
  const remainingForPrimary = Math.max(
    10,
    maxItems - pickedRelationship.length - pickedExec.length - pickedNews.length - pickedProof.length
  );
  const pickedPrimary = take(primary, remainingForPrimary);

  const combined = [...pickedRelationship, ...pickedPrimary, ...pickedExec, ...pickedNews, ...pickedProof];
  if (combined.length < maxItems) {
    const extras = take([...relationship, ...primary, ...taggedExec, ...news, ...proof], maxItems - combined.length);
    combined.push(...extras);
  }
  return combined.slice(0, maxItems);
}

/**
 * Flagship Exa.ai Deep Search Engine for WhyLine Pre-Call Briefs.
 * Mirrors the real WhyLine executive brief methodology:
 *   1. Financial results, margin targets, CEO/CFO strategic mandates & principal risks
 *   2. Technology estate, modernization programmes, vendor case studies & app clear-outs
 *   3. Target executive biography, conference panels, interviews & buying committee (CIO/CFO/CEO)
 *   4. Live job adverts exposing internal platforms, shared services & hiring priorities
 *   5. M&A, regulatory pressures, regional expansion & industry headwinds
 * Uses Exa `type: "deep"` (with `additionalQueries` + `systemPrompt` + `highlights` + `summary`),
 * gracefully falling back to `deep-lite` and then a 4-facet parallel `auto` sweep if needed.
 */
async function fetchExaPublicSignals(
  opts: ExaBriefResearchOptions
): Promise<ExaBriefResearchResult> {
  if (!opts.exaKey) {
    return { signals: [], researchMode: 'auto', queriesUsed: [] };
  }

  const companyName = opts.companyName.trim();
  const domain = opts.domain.trim();
  const cleanServices = (opts.servicesContext || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const hasNamedAttendee = Boolean(opts.attendees && opts.attendees.trim());
  const execTarget = (opts.attendees || opts.meetingPersona || 'CIO OR VP Technology').trim().slice(0, 80);
  const regionHint = (opts.region || '').trim();
  const sellerHint = (opts.sellerCompanyName || '').trim();
  const sellerLabel = sellerHint || 'the seller';
  const sellerOfferingShort = cleanServices || 'enterprise technology transformation';

  // Exa Deep Search outputSchema: strictly 9 top-level string properties (depth 1, <=10 properties limit)
  // covering ALL 8 exact RS-Group PDF headings + 60-Sec Brief with structured line markers.
  const exaBriefOutputSchema = {
    type: 'object',
    properties: {
      sixtySecondBrief: {
        type: 'string',
        description: `Executive 60-second card for meeting ${execTarget} at ${companyName} on behalf of ${sellerLabel} (${sellerOfferingShort}). Wrap 1-2 sharpest 2-6 word facts per line in ==gold highlights==. Output exact prefixed lines:\nWHO:: 2 crisp sentences on executive role/tenure & remit\nDEAL_TYPE:: e.g. Expansion assumed or New business - sit alongside\nYOUR_VIEW:: 2 crisp sentences on your sharpest evidence-backed POV & timing window\nASK_THEM:: "One verbatim killer discovery question in quotes"\nLEAVE_WITH:: Concrete next working session goal + fallback names\nGOLDEN_RULE:: Single tactical rule for the room\nWHY_NOW:: Single sharpest dated headline trigger\nFACT_YOU_COULD_NOT_HAVE_KNOWN:: 1 surprising non-obvious verified public fact\nENTITY_CHECK:: Official legal entity name, ticker/HQ, parent group`,
      },
      meetingScript: {
        type: 'string',
        description: `First-meeting talk track & objections for ${sellerLabel} meeting ${companyName}. Never mention breaches, fines, or layoffs in openers. Output exact prefixed lines:\nOPEN_WITH:: 2 plain-English opening sentences referencing public homework\nRAPPORT:: Specific public rapport hook 1\nRAPPORT:: Specific public rapport hook 2\nQUESTION:: Discovery question 1\nQUESTION:: Discovery question 2\nQUESTION:: Discovery question 3\nQUESTION:: Discovery question 4\nQUESTION:: Discovery question 5\nPROOF_POINT:: 1 short peer proof point or honest fill-in-the-blank template\nCLOSE_WITH:: Give-get close for a 45-min follow-up working session\nOBJECTION:: "Exact buyer objection 1" || Crisp 2-sentence counter with ==gold highlight==\n(Include 5-6 OBJECTION:: lines)`,
      },
      personAndPersona: {
        type: 'string',
        description: `Detailed profile of ${hasNamedAttendee ? execTarget : `the closest real named technology/business executive matching ${execTarget}`} at ${companyName} from public bios, interviews, conference panels, and leadership pages (no LinkedIn).${hasNamedAttendee ? '' : ' Because no attendee name was specified, proactively identify and profile the real named CIO, CTO, Chief Digital Officer, CISO, or VP Technology found in public sources.'} Output exact prefixed lines:\nNAME:: Full name of the real executive (or target role ONLY if zero named executives appear in public sources)\nROLE_SUBTITLE:: Exact title, division, and city/country\nTENURE_HEADING:: NOT NEW IN ROLE or NEW IN ROLE or AUTHORITY & TENURE\nTENURE_WARNING:: 2 crisp sentences on tenure, reporting line to CIO/CEO, and never going over their head\nSUMMARY:: 2-3 crisp sentences on pedigree and remit\nTRACK_RECORD:: Prior platform deliveries or separations\nPUBLIC_VOICE:: Conference panels, interviews, advisory boards (or note if none found)\nQUOTE:: Verbatim public quote only if found (else omit)\nQUOTE_SOURCE:: Source & date for quote\nQUOTE_COACHING:: 1 line on speaking their vocabulary\nCAREER:: PERIOD || Role & delivery detail (4-5 lines)\nTRAIT:: 2-3 word trait || 1 crisp sentence on how they operate (6 lines)\nDO:: Concrete Do (4 lines)\nDO_NOT:: Concrete Do Not (4 lines)\nVERIFY:: Fact to verify live (4 lines)\nDO_NOT_RAISE:: Sensitive topic or trap to avoid (3 lines)`,
      },
      newsTimeline: {
        type: 'string',
        description: `Dated last-12-months company news timeline for ${companyName} in reverse chronological order (newest first). Output exact prefixed lines:\nHYGIENE:: 1 sentence upfront check on whether any cyber incident, regulator action, or sudden tech leadership exit occurred in the last 12 months\nEVENT:: YYYY-MM-DD || Crisp 1-2 sentence event (earnings, M&A, launches, partnerships, hiring, tech programmes) with ==gold highlight== || SourceName || major or normal\n(Include 5-7 EVENT:: lines)`,
      },
      fiveAnswers: {
        type: 'string',
        description: `Five executive answers on ${companyName} with real verified numbers and ==gold highlights==. Output exactly 5 lines:\nANSWER:: 1. How does it make money? || Crisp factual answer with key revenue segments || 1-line implication\nANSWER:: 2. How healthy is it? || Revenue, profit, margin, cash/capex facts || 1-line funding implication\nANSWER:: 3. What do the leaders want? || Named CEO/CFO strategic goals || 1-line commercial implication\nANSWER:: 4. What outside pressure applies? || Regulatory, cost, market, or sovereign-data pressures || 1-line buyer implication\nANSWER:: 5. Who owns the problem? || Named CIO/CISO/sponsor & programme owner || 1-line sponsor cue`,
      },
      techEstate: {
        type: 'string',
        description: `Verified installed technology stack at ${companyName} (from filings, vendor case studies, announcements, and job adverts). Output exact prefixed lines:\nTILE:: CATEGORY (e.g. ERP, CLOUD, DATA & AI, SECURITY, ITSM, DIGITAL COMMERCE, SHARED SERVICES) || 1-2 crisp factual sentences with ==gold highlight== (6-8 TILE:: lines)\nCLEAR_OUT_NOTE:: 1-2 sentences on application consolidation / vendor scrutiny\nWHAT_IT_MEANS:: 2 crisp sentences on how ${sellerLabel} sits cleanly alongside their stack`,
      },
      pointOfViewAndMap: {
        type: 'string',
        description: `Commercial point of view & 3-row goal-to-pitch map for ${sellerLabel} at ${companyName}. Output exact prefixed lines:\nWHAT_THEY_WANT:: Concise buyer goal with ==gold highlight==\nWHAT_NUMBERS_ALLOW:: Budget/margin reality with ==gold highlight==\nWHERE_YOU_FIT:: Exact fit for ${sellerLabel} (${sellerOfferingShort})\nTHESIS:: 2-3 crisp sentences stating your testable POV\nTEST_QUESTION:: "Exact question in quotes to test POV"\nFALLBACK_PIVOT:: Second thread if they say the first is handled\nMAP_ROW:: Company Goal || Persona Priority || Likely Problem || Where ${sellerLabel} Fits || Question to Test (3 MAP_ROW:: lines)`,
      },
      buyingCommittee: {
        type: 'string',
        description: `Real named decision makers & buying committee at ${companyName} (CEO, CFO, CIO, CISO, VP Tech, Programme/Shared Services Leads). Output exact prefixed lines:\nDECIDER:: Full Name (or Role if unconfirmed) || Exact Title || Status/Joined date || 1-2 sentences on decision power (5-6 DECIDER:: lines)\nREACH:: Name or Role || 1 sentence on why & how to approach via sponsor (4-5 REACH:: lines)\nREFERRAL_ASK:: "Verbatim quote to ask your meeting contact for an introduction"\nALT:: Competitor/Alternative Name || Type || Why Them || Where You Win || Where At Risk (2-3 ALT:: lines)`,
      },
      postMeetingAndGaps: {
        type: 'string',
        description: `Post-meeting deal check criteria and honest searched-and-not-found gaps for ${companyName}. Output exact prefixed lines:\nPAIN_PROMPT:: What pain in their own words confirms a real deal\nBUDGET_PROMPT:: Who owns budget and signs\nTIMING_PROMPT:: Fiscal year-end or programme timing trigger\nPURSUE:: Clear criteria to pursue\nNURTURE:: Clear criteria to nurture\nDROP:: Clear criteria to drop\nNOT_FOUND:: Concrete item checked in public sources and not found (4-6 NOT_FOUND:: lines)`,
      },
    },
    required: [
      'sixtySecondBrief',
      'meetingScript',
      'personAndPersona',
      'newsTimeline',
      'fiveAnswers',
      'techEstate',
      'pointOfViewAndMap',
      'buyingCommittee',
      'postMeetingAndGaps',
    ],
  };

  const regionalCtx = buildRegionalSearchContext(companyName, domain, regionHint);
  const entityClause = regionalCtx.regionalSearchClause;
  const geoAnchor = regionalCtx.isRegionalSubsidiary
    ? regionalCtx.regionalTerms.slice(0, 2).join(' ')
    : regionHint;
  const track: 'all' | 'company' | 'people' = opts.researchTrack || 'all';

  const primaryQuery =
    track === 'company'
      ? `Deep primary-source financial, strategic, regulatory, and technology estate research on ${entityClause} (${domain}) ${geoAnchor} for ${sellerLabel} (${sellerOfferingShort}): latest 2025/2026 annual & quarterly financial results with exact local currency, revenue segments, margins, capex, M&A/JVs, active tenders, regulatory mandates, installed enterprise platforms (ERP, cloud, AI, cybersecurity, ITSM), live technology job adverts, and official company disclosures`
      : track === 'people'
        ? `Deep primary-source leadership, executive biography, dated quotes, and partner/customer relationship research on ${entityClause} (${domain}) ${geoAnchor} for ${sellerLabel}: full Executive Committee & C-suite names and exact titles (CEO, CFO, CIO, CTO, CISO, COO, Chief AI Officer, Chief Regulatory/Compliance, Head of Technology & Alliances), biography, career history, tenure and verbatim 2025/2026 public quotes of ${execTarget}, official leadership/governance/contact pages, and any existing partner, reseller, alliance, award, or customer relationship between ${companyName} and ${sellerLabel}`
        : `Comprehensive executive pre-call brief research on ${entityClause} (${domain}) ${geoAnchor} for ${sellerLabel} (${sellerOfferingShort}): latest financial results, dated 12-month company news timeline (earnings, M&A, launches, partnerships, tech programmes), named leadership team & buying committee (CEO, CFO, CIO, CTO, CISO, Chief AI Officer, COO, transformation leads), biography & public quotes of ${execTarget}, installed enterprise platforms, live technology job adverts, and operational pressures`;

  const additionalQueries =
    track === 'company'
      ? [
          `${entityClause} ${geoAnchor} annual report OR "full year" OR "nine months" OR Q3 OR Q4 OR financial results revenue profit 2025 2026`.trim(),
          `${entityClause} ${geoAnchor} technology estate OR ERP OR SAP OR Oracle OR cloud OR AI OR cybersecurity OR digital transformation 2025 2026`.trim(),
          `${entityClause} ${geoAnchor} job advert OR hiring IT operations OR shared services OR programme lead OR platform OR "${sellerHint || 'enterprise software'}"`.trim(),
          `${entityClause} ${geoAnchor} 2025 2026 acquisition OR merger OR "joint venture" OR "data center" OR tender OR expansion OR launch`.trim(),
          `${entityClause} ${geoAnchor} regulatory OR compliance OR governance OR sovereign OR risk OR outlook 2025 2026`.trim(),
        ]
      : track === 'people'
        ? [
            hasNamedAttendee
              ? `${entityClause} ${geoAnchor} "${execTarget}" biography OR career OR appointed OR interview OR speaker OR panel`.trim()
              : `${entityClause} ${geoAnchor} "Chief Information Officer" OR "Chief Technology Officer" OR "Chief AI Officer" OR CIO OR CTO OR CISO biography appointed interview`.trim(),
            `${entityClause} ${geoAnchor} "executive committee" OR "executive management" OR "leadership team" CEO CFO COO CISO CTO CIO 2025 2026`.trim(),
            `${entityClause} ${geoAnchor} 2025 OR 2026 CEO OR CTO OR CIO OR CFO OR "Chief AI Officer" "said" OR interview OR keynote OR outlook`.trim(),
            sellerHint
              ? `${entityClause} "${sellerHint}" partner OR alliance OR reseller OR customer OR implementation OR practice OR award OR platform`.trim()
              : `${entityClause} ${geoAnchor} "Head of Alliances" OR "Head of Advisory" OR "Head of Technology" OR "Chief Compliance" 2025 2026`.trim(),
            `${entityClause} ${geoAnchor} appointed OR resigned OR stepped down OR joined 2025 2026 executive leadership`.trim(),
          ]
        : [
            `${entityClause} ${geoAnchor} annual report OR CEO Outlook OR financial results OR growth strategy 2025 2026`.trim(),
            `${entityClause} ${geoAnchor} technology estate OR ERP OR cloud OR AI OR digital transformation OR alliance OR case study ${cleanServices ? cleanServices.slice(0, 80) : ''}`.trim(),
            hasNamedAttendee
              ? `${entityClause} ${geoAnchor} "${execTarget}" OR executive committee OR leadership team CIO CTO CISO CFO CEO biography appointed interview`.trim()
              : `${entityClause} ${geoAnchor} "Chief Information Officer" OR "Chief Technology Officer" OR "Chief AI Officer" OR CIO OR CTO OR CISO OR COO leadership team interview appointed speaker`.trim(),
            `${entityClause} ${geoAnchor} job advert OR hiring IT operations OR shared services OR programme lead OR platform OR "${sellerHint || 'enterprise software'}"`.trim(),
            `${entityClause} ${geoAnchor} news 2025 2026 acquisition OR partnership OR launch OR programme OR regulatory OR expansion`.trim(),
          ];

  const stage1Today = new Date().toISOString().slice(0, 10);
  const stage1Year = new Date().getFullYear();
  const exaSystemPrompt =
    track === 'company'
      ? `You are WhyLine's primary-source corporate financial, regulatory & technology researcher on "${companyName}" (${domain}) for "${sellerLabel}" (${sellerOfferingShort}).
TODAY'S DATE: ${stage1Today} (CURRENT YEAR: ${stage1Year}). Always carry the source's EXACT reporting period on every financial figure (e.g. H1 2022, FY2024, 9M 2025) — NEVER project an older year's figure into ${stage1Year}. Strictly spell the target company exactly as "${companyName}".
Prioritise primary sources in this exact order:
1. Latest ${stage1Year - 1}/${stage1Year} annual/interim financial results, earnings releases, investor presentations & regulatory filings (exact local currency revenue, profit, margins, capex, cash, fiscal year-end, stated CEO/CFO goals, principal risks).
2. Dated last-12-months strategic timeline: M&A, joint ventures, data center/cloud deals, major partnerships, tenders, and regulatory developments.
3. Installed technology estate: vendor case studies, ERP/cloud/AI/ITSM/security programmes, and live job adverts revealing internal platforms vs client-facing practices.
4. Official legal entity boundaries, HQ, parent vs regional subsidiary structure.
Strictly exclude LinkedIn, Lusha, Apollo, ZoomInfo, and RocketReach.`
      : track === 'people'
        ? `You are WhyLine's primary-source executive intelligence & seller-relationship researcher on "${companyName}" (${domain}) for "${sellerLabel}".
TODAY'S DATE: ${stage1Today} (CURRENT YEAR: ${stage1Year}). Strictly spell the target company exactly as "${companyName}".
Prioritise primary sources in this exact order:
1. Official leadership, Executive Committee, governance, and contact pages naming real current executives (CEO, CFO, CIO, CTO, CISO, COO, Chief AI Officer, Chief Regulatory/Compliance, Head of Technology/Alliances/Advisory) — plus note any executive who departed/resigned in ${stage1Year - 1}–${stage1Year}.
2. Deep biography, career history, prior employers, tenure, conference panels, and VERBATIM dated ${stage1Year - 1}–${stage1Year} quotes for ${hasNamedAttendee ? execTarget : `the real named executive best matching ${execTarget}`} and the CEO/CFO/CTO/CIO.
3. Verified partner, reseller, alliance, implementation practice, award, or customer relationship between "${companyName}" (or its global network) and "${sellerLabel}".
Strictly exclude LinkedIn, Lusha, Apollo, ZoomInfo, and RocketReach.`
        : `You are WhyLine's flagship primary-source executive brief researcher preparing a board-level first-meeting brief on "${companyName}" (${domain}) for "${sellerLabel}" (${sellerOfferingShort}).
TODAY'S DATE: ${stage1Today} (CURRENT YEAR: ${stage1Year}). Always attach each source's exact reporting period to every financial figure — NEVER project an older year's figure into ${stage1Year}, and treat any target year before ${stage1Year} as already elapsed. Strictly spell the target company exactly as "${companyName}".
Prioritise primary sources in this exact order:
1. Regulatory filings, annual/half-year financial results, earnings transcripts and investor presentations (extract revenue, profit, margins, cash conversion, net debt, capex/IT spend, CEO/CFO named goals, principal risks, fiscal year-end).
2. Dated last-12-months company news timeline: exact dates for earnings releases, M&A/acquisitions, product/platform launches, vendor partnerships, major hiring hubs, and technology modernisation programmes.
3. Named executives & buying committee to meet and contact: official leadership pages, Executive Committee bios, conference speaker profiles, CIO award lists, advisory boards, and press interviews for ${hasNamedAttendee ? execTarget : `the real named executive best matching ${execTarget} (including CIO, CTO, Chief Digital Officer, CISO, SVP/VP Technology, or divisional IT heads)`}, plus the CFO, CEO, Head of Shared Services, and Transformation/Programme Leads (exact full names, titles, join dates/tenure, prior companies, direct quotes in their own words).
4. Vendor case studies, technology announcements, ERP/cloud/AI/application-clear-out programmes, and live or recent job adverts explicitly revealing internal tech stack, shared services hubs, or active transformation programmes.
5. Entity disambiguation (official legal entity name, listing/ticker, former names, HQ) and external regulatory or geopolitical pressures.
Editorial rules: Plain English, crisp <=22-word sentences, zero AI clichés, wrap 1-2 sharpest 2-6 word facts in ==gold highlights==, never mention breaches/fines/layoffs in openers or 60-second card, and strictly exclude LinkedIn, Lusha, Apollo, ZoomInfo, and RocketReach.`;

  const desiredMode: 'deep' | 'deep-lite' = opts.researchDepth === 'deep-lite' ? 'deep-lite' : 'deep';
  const useStructuredSchema = Boolean(opts.includeStructuredBriefSchema);
  const startedAt = Date.now();
  const totalBudgetMs = Math.max(12000, Math.min(48000, opts.totalBudgetMs ?? 46000));
  const remainingMs = (capMs: number): number => {
    const elapsed = Date.now() - startedAt;
    return Math.max(0, Math.min(capMs, totalBudgetMs - elapsed));
  };

  const parseExaStructuredBriefContent = (rawContent: unknown): Record<string, string> | undefined => {
    let obj: Record<string, unknown> | null = null;
    if (rawContent && typeof rawContent === 'object' && !Array.isArray(rawContent)) {
      obj = rawContent as Record<string, unknown>;
    } else if (typeof rawContent === 'string' && rawContent.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(rawContent);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          obj = parsed as Record<string, unknown>;
        }
      } catch {
        obj = null;
      }
    }
    if (!obj) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && v.trim()) {
        out[k] = v.trim();
      }
    }
    return Object.keys(out).length >= 3 ? out : undefined;
  };

  const industryHint = (opts.industry || '').trim();
  const buyerHost = cleanHostname(domain, '');
  const sellerHost = cleanHostname(opts.sellerWebsite || '', '');
  // Issue #7: Exclude seller's own domain from ALL target-account Exa searches (keep ONLY in dedicated seller case-study sweep)
  const targetAccountExcludeDomains = Array.from(
    new Set([
      ...EXCLUDED_PUBLIC_DOMAINS,
      ...(sellerHost && sellerHost !== buyerHost ? [sellerHost] : []),
    ])
  );
  const signalFilterCtx: SignalFilterContext = {
    sellerHost: sellerHost || undefined,
    buyerDomain: domain,
    regionalCtx,
  };

  const runDeepAttempt = async (
    mode: 'deep' | 'deep-lite',
    includeSystemPrompt: boolean,
    includeOutputSchema: boolean,
    timeoutCapMs: number
  ) => {
    const timeoutMs = remainingMs(timeoutCapMs);
    if (timeoutMs < 4000) {
      throw new Error('Remaining Stage-1 time budget too low for deep retry');
    }
    const payload: Record<string, unknown> = {
      query: primaryQuery,
      type: mode,
      numResults: mode === 'deep' ? 16 : 12,
      // Keep ALL 5 pillars even in deep-lite so Job Adverts & M&A/Risk are never dropped!
      additionalQueries,
      excludeDomains: targetAccountExcludeDomains,
      contents: {
        highlights: {
          numSentences: mode === 'deep' ? 4 : 3,
          highlightsPerUrl: mode === 'deep' ? 3 : 2,
        },
        summary: true,
      },
    };
    if (includeSystemPrompt) {
      payload.systemPrompt = exaSystemPrompt;
    }
    if (includeOutputSchema) {
      payload.outputSchema = exaBriefOutputSchema;
    }

    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': opts.exaKey,
      },
      body: JSON.stringify(payload),
      // Strictly bounded inside Vercel's 60s Stage-1 serverless budget
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Deep Search ${mode} (${res.status}): ${errText.slice(0, 160)}`);
    }

    const data = (await res.json()) as {
      results?: RawExaResultItem[];
      output?: { content?: unknown; grounding?: unknown };
    };
    const structuredBriefOutput = includeOutputSchema
      ? parseExaStructuredBriefContent(data.output?.content)
      : undefined;
    const synthesizedOverview =
      typeof data.output?.content === 'string'
        ? data.output.content.trim().slice(0, 4200)
        : structuredBriefOutput
          ? Object.values(structuredBriefOutput).join('\n\n').slice(0, 4200)
          : undefined;
    return {
      rawResults: data.results || [],
      researchMode: mode,
      synthesizedOverview,
      structuredBriefOutput,
      outputGrounding: data.output?.grounding,
    };
  };

  // Supplemental parallel sweeps (run concurrently with primary Deep Search — zero extra latency!):
  // 1) Seller/Partner Public Case Study Search (populates proofPoint.publicExample — the ONLY sweep allowed to include sellerHost)
  // 2) Targeted Executive Biography, Advisory Board & Quotes Sweep (populates personProfile & In Their Own Words)
  const runSupplementalSweep = async (
    q: string,
    numResults: number,
    timeoutCapMs = 14000,
    includeDomains?: string[],
    startPublishedDate?: string,
    allowSellerDomain = false
  ): Promise<RawExaResultItem[]> => {
    const timeoutMs = remainingMs(timeoutCapMs);
    if (timeoutMs < 2500) return [];
    try {
      const reqBody: Record<string, unknown> = {
        query: q,
        type: 'auto',
        numResults,
        excludeDomains: allowSellerDomain ? EXCLUDED_PUBLIC_DOMAINS : targetAccountExcludeDomains,
        contents: {
          highlights: { numSentences: 4, highlightsPerUrl: 3 },
          summary: true,
        },
      };
      if (includeDomains && includeDomains.length > 0) {
        reqBody.includeDomains = includeDomains;
      }
      if (startPublishedDate) {
        reqBody.startPublishedDate = startPublishedDate;
      }
      const res = await fetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': opts.exaKey,
        },
        body: JSON.stringify(reqBody),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { results?: RawExaResultItem[] };
      return data.results || [];
    } catch {
      return [];
    }
  };

  const sellerRelationshipQuery = sellerHint
    ? `${entityClause} "${sellerHint}" partner OR alliance OR customer OR reseller OR implementation OR practice OR award OR platform OR built`
    : '';
  const buyerOfficialSiteQuery = buyerHost
    ? `${entityClause} ${geoAnchor} ${regionalCtx.domainPathPrefix ? `"${regionalCtx.domainPathPrefix}" ` : ''}"executive management" OR "executive committee" OR governance OR leadership OR "annual report" 2025 2026 OR alliance OR "${sellerHint || 'technology'}"`.trim()
    : '';
  const sellerProofQuery = sellerHint
    ? `"${sellerHint}" case study OR customer story OR partner award ${industryHint || cleanServices.slice(0, 60)}`
    : '';
  const execBioQuery = hasNamedAttendee
    ? `${entityClause} ${geoAnchor} "${execTarget}" biography OR "prior to joining" OR previously OR former OR career OR appointed OR interview OR CIO OR CTO OR CFO OR CEO`.trim()
    : `${entityClause} ${geoAnchor} "Chief Information Officer" OR "Chief Technology Officer" OR "Chief Digital" OR "Chief AI Officer" OR CIO OR CTO OR COO OR CISO biography OR "prior to joining" OR previously OR appointed OR interview`.trim();
  const leadershipSweepQuery = !hasNamedAttendee
    ? `${entityClause} ${geoAnchor} "executive committee" OR "executive management" OR "leadership team" OR "Head of Alliances" OR "Head of Advisory" OR "Chief Compliance" OR "Chief Operating Officer" 2025 2026`.trim()
    : '';
  const newsTimelineQuery = `${entityClause} ${geoAnchor} 2026 "Q3 FY27" OR "Q3 2026" OR "9M 2026" OR "appointed CFO" OR "chief financial officer" OR "8-K" OR "10-Q" OR OpenAI OR partnership OR acquisition`.trim();
  const recentQuotesQuery = `${entityClause} ${geoAnchor} 2025 OR 2026 CEO OR CTO OR CIO OR "Chief AI Officer" OR partner "said" OR interview OR outlook`.trim();

  const last100DaysIso = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const last12MonthsIso = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const breakingEarningsDealsQuery = `${entityClause} ${geoAnchor} "financial results" OR "reports" OR "revenue" OR "guidance" OR "appointed" OR "chief financial officer" OR "acquisition" OR "partnership"`.trim();
  const recentExecTransitionsQuery = `${entityClause} ${geoAnchor} "appointed" OR "named" OR "succeeds" OR "steps down" OR "retires" CFO OR CEO OR CRO OR CIO OR CTO OR CISO OR "Chief Security"`.trim();

  const buyerLeadershipSiteQuery = buyerHost
    ? `${entityClause} ${geoAnchor} ${regionalCtx.domainPathPrefix ? `"${regionalCtx.domainPathPrefix}" ` : ''}"executive committee" OR "executive management" OR leadership OR governance OR contacts OR "board of directors"`.trim()
    : '';
  const financialsRegQuery = `${entityClause} ${geoAnchor} "Q3 FY27" OR "Q3 FY2027" OR "Q3 2026" OR "9M 2026" OR "10-Q" OR "FY2026" OR "annual report" "financial results" OR "revenue" OR "profit"`.trim();
  const techHiringQuery = `${entityClause} ${geoAnchor} 2025 OR 2026 ERP OR SAP OR Oracle OR cloud OR AI OR cybersecurity OR hiring OR "shared services" OR platform`.trim();
  const runPeopleSweeps = track === 'all' || track === 'people';
  const runCompanySweeps = track === 'all' || track === 'company';

  const supplementalPromise = Promise.all([
    runPeopleSweeps ? runSupplementalSweep(execBioQuery, track === 'people' ? 7 : 6, 15000) : Promise.resolve([]),
    runPeopleSweeps && (leadershipSweepQuery || track === 'people')
      ? runSupplementalSweep(
          leadershipSweepQuery ||
            `${entityClause} ${geoAnchor} "executive committee" OR "executive management" OR "leadership team" OR "Head of Alliances" OR "Chief Compliance" OR "Chief Operating Officer" 2025 2026`.trim(),
          track === 'people' ? 5 : 5,
          15000
        )
      : Promise.resolve([]),
    runCompanySweeps
      ? runSupplementalSweep(newsTimelineQuery, track === 'company' ? 6 : 5, 15000, undefined, last12MonthsIso)
      : Promise.resolve([]),
    runCompanySweeps && sellerProofQuery
      ? runSupplementalSweep(sellerProofQuery, 4, 15000, undefined, undefined, true)
      : Promise.resolve([]),
    runPeopleSweeps && sellerRelationshipQuery
      ? runSupplementalSweep(sellerRelationshipQuery, 6, 15000)
      : Promise.resolve([]),
    runPeopleSweeps
      ? runSupplementalSweep(recentQuotesQuery, track === 'people' ? 5 : 4, 15000, undefined, last12MonthsIso)
      : Promise.resolve([]),
    buyerHost
      ? runSupplementalSweep(
          track === 'people' ? buyerLeadershipSiteQuery : buyerOfficialSiteQuery,
          track === 'all' ? 5 : 6,
          14000,
          [buyerHost]
        )
      : Promise.resolve([]),
    // Seller domain is excluded from target-account sweeps (reserved strictly for sellerProofQuery above)
    Promise.resolve([] as RawExaResultItem[]),
    track === 'company'
      ? runSupplementalSweep(financialsRegQuery, 6, 15000, undefined, last12MonthsIso)
      : Promise.resolve([]),
    track === 'company'
      ? runSupplementalSweep(breakingEarningsDealsQuery, 6, 15000, undefined, last100DaysIso)
      : track === 'people'
        ? runSupplementalSweep(recentExecTransitionsQuery, 5, 15000, undefined, last12MonthsIso)
        : Promise.resolve([]),
    track === 'company'
      ? runSupplementalSweep(techHiringQuery, 5, 15000)
      : Promise.resolve([]),
  ]);

  // Tier 1: Flagship Exa Deep Search (`deep` or `deep-lite`) in parallel with supplemental sweeps.
  // When Deep Analysis (LLM) is configured, omit the heavy 9-field outputSchema on Tier 1 so Exa Deep Search
  // returns fast & reliably (~10–25s) with rich primary sources + synthesizedOverview for full LLM synthesis.
  try {
    const tier1CapMs = desiredMode === 'deep' ? (useStructuredSchema ? 34000 : 32000) : 16000;
    const [
      primaryRes,
      [
        execResults,
        leadershipResults,
        newsResults,
        proofResults,
        relationshipResults,
        quoteResults,
        buyerSiteResults,
        sellerSiteResults,
        finRegResults,
        breakingResults,
        techHiringResults,
      ],
    ] = await Promise.all([
      runDeepAttempt(desiredMode, true, useStructuredSchema, tier1CapMs),
      supplementalPromise,
    ]);
    const mergedRaw = mergeBalancedExaResults(
      [...breakingResults, ...finRegResults, ...buyerSiteResults, ...techHiringResults, ...primaryRes.rawResults],
      [...(track === 'people' ? breakingResults : []), ...execResults, ...leadershipResults],
      [...breakingResults, ...newsResults, ...quoteResults],
      proofResults,
      track === 'all' ? 30 : 28,
      [...sellerSiteResults, ...relationshipResults]
    );
    const signals = mapRawExaResultsToSignals(mergedRaw, companyName, track === 'all' ? 30 : 28, signalFilterCtx);
    if (signals.length > 0 || primaryRes.structuredBriefOutput) {
      return {
        signals,
        researchMode: primaryRes.researchMode,
        synthesizedOverview: primaryRes.synthesizedOverview,
        structuredBriefOutput: primaryRes.structuredBriefOutput,
        outputGrounding: primaryRes.outputGrounding,
        queriesUsed: [
          primaryQuery,
          ...additionalQueries,
          ...(sellerRelationshipQuery ? [sellerRelationshipQuery] : []),
          ...(buyerOfficialSiteQuery ? [buyerOfficialSiteQuery] : []),
          execBioQuery,
          ...(leadershipSweepQuery ? [leadershipSweepQuery] : []),
          newsTimelineQuery,
          recentQuotesQuery,
          breakingEarningsDealsQuery,
          ...(sellerProofQuery ? [sellerProofQuery] : []),
        ],
      };
    }
  } catch {
    // Step down cleanly within the remaining Stage-1 time budget
  }

  const [
    execResults,
    leadershipResults,
    newsResults,
    proofResults,
    relationshipResults,
    quoteResults,
    buyerSiteResults,
    sellerSiteResults,
    finRegResults,
    breakingResults,
    techHiringResults,
  ] = await supplementalPromise.catch(
    () =>
      [[], [], [], [], [], [], [], [], [], [], []] as [
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
        RawExaResultItem[],
      ]
  );
  const combinedExecResults = [...(track === 'people' ? breakingResults : []), ...execResults, ...leadershipResults];
  const combinedNewsResults = [...breakingResults, ...newsResults, ...quoteResults, ...finRegResults, ...techHiringResults];
  const combinedRelationshipResults = [...sellerSiteResults, ...relationshipResults];

  // Tier 1B (Exa-only mode): Resilient `deep-lite` WITH outputSchema if enough budget remains
  if (useStructuredSchema && remainingMs(14000) >= 6000) {
    try {
      const liteStructured = await runDeepAttempt('deep-lite', false, true, 14000);
      const mergedRaw = mergeBalancedExaResults(
        [...buyerSiteResults, ...liteStructured.rawResults],
        combinedExecResults,
        combinedNewsResults,
        proofResults,
        30,
        combinedRelationshipResults
      );
      const signals = mapRawExaResultsToSignals(mergedRaw, companyName, 30, signalFilterCtx);
      if (signals.length > 0 || liteStructured.structuredBriefOutput) {
        return {
          signals,
          researchMode: 'deep-lite',
          synthesizedOverview: liteStructured.synthesizedOverview,
          structuredBriefOutput: liteStructured.structuredBriefOutput,
          outputGrounding: liteStructured.outputGrounding,
          queriesUsed: [primaryQuery, ...additionalQueries, execBioQuery, newsTimelineQuery],
        };
      }
    } catch {
      // Fall through to plain deep-lite or parallel auto sweep
    }
  }

  // Tier 2: Resilient `deep-lite` without optional systemPrompt or outputSchema (within remaining budget)
  if (remainingMs(14000) >= 6000) {
    try {
      const liteRes = await runDeepAttempt('deep-lite', false, false, 14000);
      const mergedRaw = mergeBalancedExaResults(
        liteRes.rawResults,
        combinedExecResults,
        combinedNewsResults,
        proofResults,
        30,
        relationshipResults
      );
      const signals = mapRawExaResultsToSignals(mergedRaw, companyName, 30, signalFilterCtx);
      if (signals.length > 0) {
        return {
          signals,
          researchMode: 'deep-lite',
          synthesizedOverview: liteRes.synthesizedOverview,
          queriesUsed: [primaryQuery, ...additionalQueries, execBioQuery, newsTimelineQuery],
        };
      }
    } catch {
      // Fall back to parallel multi-facet `auto` sweep
    }
  }

  // Tier 3: 5-facet parallel `auto` sweep so all 5 pillars (incl. Job Adverts) still deliver rich primary sources
  const primaryFallback: RawExaResultItem[] = [];
  if (remainingMs(9000) >= 3000) {
    const settled = await Promise.allSettled(
      additionalQueries.map((q) => runSupplementalSweep(q, 4, 9000))
    );
    for (const s of settled) {
      if (s.status === 'fulfilled') primaryFallback.push(...s.value);
    }
  }
  const combined = mergeBalancedExaResults(
    primaryFallback,
    combinedExecResults,
    combinedNewsResults,
    proofResults,
    30,
    relationshipResults
  );
  if (combined.length === 0) {
    throw new Error('Deep Search returned no public web results.');
  }

  return {
    signals: mapRawExaResultsToSignals(combined, companyName, 30, signalFilterCtx),
    researchMode: 'auto',
    queriesUsed: [...additionalQueries, execBioQuery, newsTimelineQuery],
  };
}

const sellerWebsiteContextCache = new Map<string, { summary: string; fetchedAt: number }>();
const SELLER_WEBSITE_CACHE_TTL_MS = 60 * 60 * 1000;

/**
 * Fetches rich product, platform, recent strategic moves, and partner context
 * directly from the seller's company website (using Exa domain search + HTML fallback).
 */
async function fetchSellerWebsiteContext(
  website: string,
  companyName: string,
  exaKey: string,
  timeoutMs = 10000
): Promise<string> {
  const host = cleanHostname(website, '');
  if (!host) return '';
  const cacheKey = `${host}::${companyName.toLowerCase()}`;
  const cached = sellerWebsiteContextCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SELLER_WEBSITE_CACHE_TTL_MS) {
    return cached.summary;
  }

  const snippets: string[] = [];

  if (exaKey) {
    try {
      const [siteRes, newsRes] = await Promise.all([
        fetch('https://api.exa.ai/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': exaKey },
          body: JSON.stringify({
            query: `${companyName || host} platform products solutions enterprise services partners`,
            includeDomains: [host],
            type: 'auto',
            numResults: 5,
            contents: {
              summary: { query: 'Summarize core products, platform modules, target industries, partner ecosystem, and differentiators' },
              highlights: { numSentences: 3, highlightsPerUrl: 2 },
            },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        }).catch(() => null),
        companyName
          ? fetch('https://api.exa.ai/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-api-key': exaKey },
              body: JSON.stringify({
                query: `"${companyName}" 2025 OR 2026 platform launch OR acquisition OR AI OR security OR partner ecosystem`,
                type: 'auto',
                numResults: 3,
                contents: { highlights: { numSentences: 2, highlightsPerUrl: 1 } },
              }),
              signal: AbortSignal.timeout(timeoutMs),
            }).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (siteRes && siteRes.ok) {
        const json = (await siteRes.json()) as {
          results?: Array<{ title?: string; url?: string; summary?: string; highlights?: string[] }>;
        };
        for (const r of json.results || []) {
          const text = (r.summary || r.highlights?.join(' ') || '').trim();
          if (text) {
            snippets.push(`[${r.title || host}] (${r.url || host}): ${text.slice(0, 480)}`);
          }
        }
      }
      if (newsRes && newsRes.ok) {
        const json = (await newsRes.json()) as {
          results?: Array<{ title?: string; url?: string; highlights?: string[] }>;
        };
        for (const r of json.results || []) {
          const text = (r.highlights?.join(' ') || '').trim();
          if (text) {
            snippets.push(`[Recent seller move: ${r.title || companyName}] (${r.url || ''}): ${text.slice(0, 320)}`);
          }
        }
      }
    } catch {
      // Fall through to direct website fetch
    }
  }

  // Fallback direct HTML fetch if Exa returned nothing
  if (snippets.length === 0) {
    try {
      const targetUrl = /^https?:\/\//i.test(website.trim()) ? website.trim() : `https://${host}`;
      const res = await fetch(targetUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WhyLineBot/1.0)' },
        signal: AbortSignal.timeout(Math.min(7000, timeoutMs)),
      });
      if (res.ok) {
        const html = await res.text();
        const plain = html
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 2000);
        if (plain.length > 80) {
          snippets.push(`[${host} homepage]: ${plain}`);
        }
      }
    } catch {
      // Ignore direct fetch failure
    }
  }

  const summary = snippets.join('\n').slice(0, 3200);
  if (summary) {
    sellerWebsiteContextCache.set(cacheKey, { summary, fetchedAt: Date.now() });
  }
  return summary;
}

// ============================================================================
// 0B. POST /api/whyline/research (Stage 1 Dedicated Exa Deep Search Route)
// Splits Exa Deep Research from LLM Synthesis so Vercel 60s limit is never hit.
// ============================================================================
export async function handleResearchAccount(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const account = (ctx.body.account || {}) as Record<string, unknown>;
  const sellerProfile = (ctx.body.sellerProfile || {}) as Record<string, unknown>;
  const researchDepth: 'deep' | 'deep-lite' =
    ctx.body.researchDepth === 'deep-lite' ? 'deep-lite' : 'deep';
  const researchTrack: 'all' | 'company' | 'people' =
    ctx.body.researchTrack === 'company' || ctx.body.researchTrack === 'people'
      ? ctx.body.researchTrack
      : 'all';
  const companyName = String(account.name || 'Target Account');
  const domain = String(account.domain || 'example.com');
  const repIntake = (account.repIntake || undefined) as RepContextIntakeInput | undefined;

  if (!creds.exaKey && !creds.salesmotionKey) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        researchMode: 'fallback',
        signals: Array.isArray(account.signals) ? account.signals : [],
        synthesizedOverview: '',
        accountIntelligenceDossier: '',
        adjacentRolesFromHiring: [],
        queriesUsed: [],
        note: 'No Deep Search or Account Intelligence key configured — skipped live Stage 1 research.',
      },
    };
  }

  const servicesContext = [
    String(sellerProfile.servicesProvided || '').trim(),
    String(sellerProfile.additionalServices || '').trim(),
    String(sellerProfile.productSpec || '').trim(),
    String(sellerProfile.websiteSummary || '').trim().slice(0, 500),
  ]
    .filter(Boolean)
    .join('; ');
  const sellerWebsite = String(sellerProfile.website || '').trim();

  try {
    // Run Exa Deep Search AND SalesMotion Account Intelligence IN PARALLEL (zero added latency)
    const [exaRes, smDossier] = await Promise.all([
      creds.exaKey
        ? fetchExaPublicSignals({
            companyName,
            domain,
            exaKey: creds.exaKey,
            servicesContext: servicesContext || undefined,
            sellerCompanyName: String(sellerProfile.companyName || '').trim() || undefined,
            sellerWebsite: sellerWebsite || undefined,
            meetingPersona: String(account.meetingPersona || '').trim() || undefined,
            attendees: repIntake?.attendees || undefined,
            region: String(account.region || '').trim() || undefined,
            industry: String(account.industry || '').trim() || undefined,
            researchDepth,
            researchTrack,
            includeStructuredBriefSchema: !creds.llmKey && researchTrack === 'all',
            totalBudgetMs: 46000,
          }).catch((err) => ({
            signals: [] as PublicSignal[],
            researchMode: 'fallback' as const,
            synthesizedOverview: '',
            structuredBriefOutput: undefined as Record<string, string> | undefined,
            outputGrounding: undefined as unknown,
            queriesUsed: [] as string[],
            error: err instanceof Error ? err.message : 'Exa research failed',
          }))
        : Promise.resolve({
            signals: [] as PublicSignal[],
            researchMode: 'fallback' as const,
            synthesizedOverview: '',
            structuredBriefOutput: undefined as Record<string, string> | undefined,
            outputGrounding: undefined as unknown,
            queriesUsed: [] as string[],
          }),
      creds.salesmotionKey && researchTrack !== 'people'
        ? fetchSalesmotionAccountDossier({
            companyName,
            domain,
            apiKey: creds.salesmotionKey,
            totalBudgetMs: 18000,
          }).catch(
            (): SalesmotionAccountDossier => ({
              matched: false,
              sourceKind: 'none',
              companyProfile: {},
              signals: [],
              adjacentRolesFromHiring: [],
              structuredDossierText: '',
              counts: {
                workspaceSignals: 0,
                insightItems: 0,
                newsArticles: 0,
                jobOpenings: 0,
                filings: 0,
                hasEarningsAnalysis: false,
              },
            })
          )
        : Promise.resolve<SalesmotionAccountDossier>({
            matched: false,
            sourceKind: 'none',
            companyProfile: {},
            signals: [],
            adjacentRolesFromHiring: [],
            structuredDossierText: '',
            counts: {
              workspaceSignals: 0,
              insightItems: 0,
              newsArticles: 0,
              jobOpenings: 0,
              filings: 0,
              hasEarningsAnalysis: false,
            },
          }),
    ]);

    // ALWAYS prioritize verified Exa primary web sources (2025-2026 filings, leadership pages, news)
    // ahead of SalesMotion AI-synthesized insight summaries so stale/synthetic sm-ins-* bullets never
    // crowd out fresh primary sources. For regional subsidiaries, also filter foreign-office noise.
    const researchRegionalCtx = buildRegionalSearchContext(
      companyName,
      domain,
      String(account.region || '').trim()
    );
    const researchSellerHost = cleanHostname(sellerWebsite, '').toLowerCase();
    const researchBuyerHost = cleanHostname(domain, '').toLowerCase();
    const filteredSmSignals = smDossier.signals.filter((s) => {
      if (s.sourceUrl) {
        const host = hostnameFromUrl(s.sourceUrl).toLowerCase();
        if (
          researchSellerHost &&
          researchSellerHost !== researchBuyerHost &&
          (host === researchSellerHost || host.endsWith(`.${researchSellerHost}`))
        ) {
          return false;
        }
        const realDate = extractRealPublishedDate(s.publishedDate, s.sourceUrl) || inferPublishedDateFromMeta('', s.title, s.sourceUrl);
        if (isUndatedBoilerplatePage(s.sourceUrl, s.title || '', s.summary || '', realDate)) {
          return false;
        }
      }
      if ((researchRegionalCtx.isRegionalSubsidiary || researchRegionalCtx.hasSpecificRegion) && isForeignSubsidiaryNoise(s, researchRegionalCtx)) {
        return false;
      }
      return true;
    });
    const orderedSourcesToMerge = [...exaRes.signals, ...filteredSmSignals];
    const combinedSeen = new Set<string>();
    const combinedSignals: PublicSignal[] = [];
    for (const s of orderedSourcesToMerge) {
      const k = (s.sourceUrl || s.title).toLowerCase().trim();
      if (!k || combinedSeen.has(k)) continue;
      combinedSeen.add(k);
      combinedSignals.push(s as PublicSignal);
    }

    const isLive = combinedSignals.length > 0 || smDossier.matched;
    return {
      status: 200,
      data: {
        mode: isLive ? 'live' : 'fallback',
        researchMode:
          exaRes.researchMode !== 'fallback'
            ? exaRes.researchMode
            : smDossier.matched
              ? 'deep'
              : 'fallback',
        signals: combinedSignals,
        synthesizedOverview: exaRes.synthesizedOverview || '',
        accountIntelligenceDossier: smDossier.structuredDossierText || '',
        adjacentRolesFromHiring: smDossier.adjacentRolesFromHiring || [],
        accountProfileEnrichment: smDossier.matched ? smDossier.companyProfile : undefined,
        structuredBriefOutput: exaRes.structuredBriefOutput,
        outputGrounding: exaRes.outputGrounding,
        queriesUsed: exaRes.queriesUsed,
        note: `Stage 1 complete: gathered ${combinedSignals.length} verified public sources & account signals${
          smDossier.matched ? ' (deep web + structured account intelligence)' : ` (${exaRes.researchMode})`
        }.`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        researchMode: 'fallback',
        signals: Array.isArray(account.signals) ? account.signals : [],
        synthesizedOverview: '',
        accountIntelligenceDossier: '',
        adjacentRolesFromHiring: [],
        queriesUsed: [],
        note: 'Deep Search baseline ready.',
        apiDiagnostic: `Deep Search research warning: ${err instanceof Error ? err.message : 'failed'}`,
      },
    };
  }
}

// ============================================================================
// 0. POST /api/whyline/discover-accounts (Zero-Grounding Gemini + Exa.ai)
// ============================================================================

type DiscoveryTimingVerdict =
  | 'Approach now: sit alongside'
  | 'Approach now: replace'
  | 'Approach now: tender open'
  | 'Watch';

const VALID_DISCOVERY_VERDICTS: DiscoveryTimingVerdict[] = [
  'Approach now: sit alongside',
  'Approach now: replace',
  'Approach now: tender open',
  'Watch',
];

interface DiscoverySellerProfileInput {
  companyName?: string;
  website?: string;
  servicesProvided?: string;
  additionalServices?: string;
  productSpec?: string;
  competitors?: string[];
  icpIndustries?: string[];
  icpRegions?: string[];
  icpRoles?: string[];
  icpSizes?: string[];
}

interface ExaDiscoveryResult {
  url: string;
  title: string;
  publishedDate: string;
  hostname: string;
  snippet: string;
}

interface DiscoveredAccountOutput {
  name: string;
  domain: string;
  industry: string;
  region: string;
  hqCity: string;
  meetingPersona: string;
  timingVerdict: DiscoveryTimingVerdict;
  actByLine: string;
  whyTheyFit: string;
  installedBase: string[];
  sourceUrls: string[];
  signals: PublicSignal[];
}

function normalizeUrlKey(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '');
}

function cleanHostname(raw: string, fallbackName = 'company'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .trim();
  if (cleaned && cleaned.includes('.') && !/\s/.test(cleaned)) {
    return cleaned;
  }
  const slug = fallbackName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 24);
  return `${slug || 'enterprise'}.com`;
}

function isPublisherDomain(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  if (PUBLISHER_AND_DIRECTORY_DOMAINS.has(host)) return true;
  for (const pub of PUBLISHER_AND_DIRECTORY_DOMAINS) {
    if (host.endsWith(`.${pub}`)) return true;
  }
  return false;
}

const GENERIC_VENDOR_STOPWORDS = new Set([
  'cloud', 'data', 'ai', 'enterprise', 'software', 'platform', 'systems', 'solutions',
  'technologies', 'technology', 'services', 'autonomous', 'warehouse', 'security',
  'global', 'group', 'inc', 'corp', 'ltd', 'llc', 'limited', 'international', 'meia',
  'middle', 'east', 'arabia', 'saudi', 'gulf', 'network', 'networks', 'digital',
]);

interface CompetitorExclusionSet {
  names: string[];
  tokens: string[];
  domains: string[];
}

function buildCompetitorExclusions(sp: DiscoverySellerProfileInput): CompetitorExclusionSet {
  const rawNames = new Set<string>();
  const tokens = new Set<string>();
  const domains = new Set<string>();

  const addEntry = (raw: string) => {
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned || cleaned.length < 2) return;
    rawNames.add(cleaned);

    // Compact alphanumeric slug (e.g. "Palo Alto Networks" -> "paloaltonetworks", "Databricks" -> "databricks")
    const compact = cleaned.replace(/[^a-z0-9]+/g, '');
    if (compact.length >= 4 && !GENERIC_VENDOR_STOPWORDS.has(compact)) {
      tokens.add(compact);
    }

    // Meaningful individual brand tokens (e.g. "Oracle Autonomous Data Warehouse" -> "oracle", "Microsoft Fabric" -> "microsoft", "Amazon Redshift" -> "redshift")
    const words = cleaned.split(/[^a-z0-9]+/).filter(Boolean);
    for (const w of words) {
      if (w.length >= 4 && !GENERIC_VENDOR_STOPWORDS.has(w)) {
        tokens.add(w);
      }
    }

    // Infer canonical competitor domain for Exa excludeDomains
    const firstWord = words.find((w) => w.length >= 3 && !GENERIC_VENDOR_STOPWORDS.has(w));
    if (cleaned.includes('.')) {
      domains.add(cleanHostname(cleaned, ''));
    } else if (firstWord && words.length <= 2) {
      domains.add(`${compact.length <= 18 ? compact : firstWord}.com`);
    } else if (firstWord) {
      domains.add(`${firstWord}.com`);
    }
  };

  // 1. Seller itself
  if (sp.companyName) addEntry(sp.companyName);
  if (sp.website) {
    const sellerHost = cleanHostname(sp.website, '');
    if (sellerHost) {
      domains.add(sellerHost);
      const sellerRoot = sellerHost.split('.')[0];
      if (sellerRoot && sellerRoot.length >= 3) tokens.add(sellerRoot);
    }
  }

  // 2. Declared competitors from Setup Step 1
  for (const comp of toStringList(sp.competitors)) {
    addEntry(comp);
  }

  // 3. Smart same-category rival expansion (blocks unmentioned direct peers like Cloudera/Teradata for Snowflake)
  const sellerFingerprint = [
    sp.companyName,
    sp.servicesProvided,
    sp.additionalServices,
    sp.productSpec,
    ...toStringList(sp.competitors),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  for (const cluster of SAME_CATEGORY_VENDOR_CLUSTERS) {
    if (cluster.triggers.some((t) => sellerFingerprint.includes(t))) {
      for (const vendor of cluster.vendors) {
        addEntry(vendor);
      }
    }
  }

  return {
    names: Array.from(rawNames),
    tokens: Array.from(tokens),
    domains: Array.from(domains),
  };
}

function isCompetitorOrSeller(
  candidateName: string,
  candidateDomain: string,
  exclusions: CompetitorExclusionSet
): boolean {
  const normName = candidateName.trim().toLowerCase();
  const compactName = normName.replace(/[^a-z0-9]+/g, '');
  const normHost = candidateDomain.trim().toLowerCase().replace(/^www\./, '');
  const hostRoot = normHost.split('.')[0] || '';

  for (const d of exclusions.domains) {
    if (normHost === d || normHost.endsWith(`.${d}`)) return true;
  }

  for (const exName of exclusions.names) {
    if (!exName || exName.length < 3) continue;
    if (normName === exName) return true;
    const exCompact = exName.replace(/[^a-z0-9]+/g, '');
    if (exCompact.length >= 4 && (compactName === exCompact || hostRoot === exCompact)) {
      return true;
    }
    // Whole-word match inside candidate name (e.g. "Databricks UAE" or "Cloudera Middle East")
    const escaped = exName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|\\b)${escaped}(\\b|$)`, 'i').test(normName)) {
      return true;
    }
  }

  for (const tok of exclusions.tokens) {
    if (tok.length < 4) continue;
    if (hostRoot === tok || compactName === tok) return true;
    if (tok.length >= 5 && (hostRoot.includes(tok) || new RegExp(`(^|\\b)${tok}(\\b|$)`, 'i').test(normName))) {
      return true;
    }
  }

  return false;
}

const HEADLINE_START_PATTERN =
  /^(what|how|why|when|where|who|which|inside|exploring|understanding|building|scaling|unlocking|navigating|accelerating|transforming|the future of|a guide to|state of)\b/i;

const HEADLINE_LOWER_CLAUSE_PATTERN =
  /\b(actually|reached|production|using|should|could|would|needs to|ways to|things to|here is|here's)\b/;

const HEADLINE_UNAMBIGUOUS_CLAUSE_PATTERN =
  /\b(actually|should|could|would|needs to|ways to|things to|here is|here's)\b/i;

const MEDIA_DIRECTORY_NOUN_PATTERN =
  /\b(news|times|gazette|herald|tribune|chronicle|magazine|journal|press|media|daily|post|tv|radio|podcast|blog|newsletter|directory)\b/i;

const ALWAYS_BLOCKED_CONTENT_NOUN_PATTERN =
  /\b(podcast|blog|newsletter|directory)\b/i;

const CONSULTANCY_AGENCY_NOUN_PATTERN =
  /\b(consulting|consultancy|advisory|staffing|recruiting|agency|data management services|it services|managed services|cloud services|analytics services|software services|tech services|digital services)\b/i;

const GENERIC_INDUSTRY_CATEGORY_NAMES = new Set([
  'telecommunications',
  'telecom',
  'telecoms',
  'banking',
  'banking & financial services',
  'financial services',
  'finance',
  'insurance',
  'energy',
  'energy & utilities',
  'utilities',
  'oil and gas',
  'oil & gas',
  'healthcare',
  'pharmaceuticals',
  'aviation',
  'aviation & logistics',
  'logistics',
  'supply chain',
  'manufacturing',
  'retail',
  'construction',
  'real estate',
  'hospitality',
  'education',
  'government',
  'public sector',
  'technology',
  'information technology',
  'software',
  'cybersecurity',
  'cloud',
  'artificial intelligence',
  'analytics',
  'data management',
  'data analytics',
  'automotive',
  'defense',
  'aerospace',
  'mining',
  'chemicals',
  'agriculture',
  'transportation',
  'shipping',
  'ports',
  'infrastructure',
  'enterprise',
  'business',
  'corporate',
  'solutions',
  'services',
  'products',
  'industries',
  'sectors',
  'careers',
  'about us',
  'contact us',
  'exa',
  'exa.ai',
]);

const VENDOR_CONSULTANCY_MARKETING_PATTERN =
  /\b(digital transformation consultancy|it consulting|management consulting|analytics consultancy|data consulting|bi consulting|ai consulting|advisory firm|consulting firm|consultancy firm|it outsourcing|staff augmentation|offshore development|software development company|custom software development|app development company|managed it services provider|systems integrator|system integrator|implementation partner|enterprise ai platform|data analytics platform|cloud security platform|saas platform|book a demo|request a demo|schedule a demo|start free trial|we help enterprises|helping enterprises transform|helping organizations unlock)\b/i;

function isLikelyArticleHeadline(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (HEADLINE_START_PATTERN.test(clean)) return true;
  if (HEADLINE_LOWER_CLAUSE_PATTERN.test(clean)) return true;
  if (HEADLINE_UNAMBIGUOUS_CLAUSE_PATTERN.test(clean)) return true;
  if (/\.{2,}|…|[?!]/.test(clean)) return true;

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 4) {
    const lowercaseStartCount = words.filter((w) => /^[a-z]/.test(w)).length;
    if (lowercaseStartCount / words.length > 0.5) return true;
  }
  return false;
}

function isNonLatinDominant(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  const latinCount = (clean.match(/[A-Za-z]/g) || []).length;
  const nonLatinCount = (clean.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u4E00-\u9FFF\u0400-\u04FF]/g) || []).length;
  return nonLatinCount > 0 && nonLatinCount >= latinCount;
}

function isVendorOrConsultancyMarketingPage(
  r: ExaDiscoveryResult,
  icpIndustries: string[] = []
): boolean {
  const icpText = icpIndustries.join(' ').toLowerCase();
  if (
    /\b(consulting|consultancy|advisory|it services|outsourcing|system integrator|software vendor|saas|agency|staffing)\b/i.test(
      icpText
    )
  ) {
    return false;
  }
  const haystack = `${r.title} ${r.snippet}`;
  return VENDOR_CONSULTANCY_MARKETING_PATTERN.test(haystack);
}

function isNonCompanyEntity(
  candidateName: string,
  candidateDomain: string,
  icpIndustries: string[] = []
): boolean {
  const name = candidateName.trim();
  if (!name || name.length < 2 || name.length > 72) return true;
  if (GENERIC_INDUSTRY_CATEGORY_NAMES.has(name.toLowerCase())) return true;
  if (NON_COMPANY_NAME_PATTERN.test(name)) return true;
  if (GENERIC_PAGE_TITLE_PATTERN.test(name)) return true;
  if (isLikelyArticleHeadline(name)) return true;
  // Reject sentence-like titles or generic plural categories ("Top 10 Banks in UAE", "Enterprise Data Platforms")
  if (name.split(/\s+/).length > 7) return true;
  if (/\b(top \d+|best \d+|market size|forecast|trends|statistics|comparison|vs\.?|alternatives|pricing|review|reviews)\b/i.test(name)) {
    return true;
  }

  // Reject news/media/consultancy/directory nouns unless the user's ICP explicitly targets Media or Consulting
  const icpText = icpIndustries.join(' ').toLowerCase();
  const icpIncludesMedia = /\b(media|news|publishing|broadcast|entertainment)\b/i.test(icpText);
  const icpIncludesConsulting = /\b(consulting|consultancy|advisory|professional services|staffing|agency)\b/i.test(icpText);
  if (ALWAYS_BLOCKED_CONTENT_NOUN_PATTERN.test(name)) return true;
  if (!icpIncludesMedia && MEDIA_DIRECTORY_NOUN_PATTERN.test(name)) return true;
  if (!icpIncludesConsulting && CONSULTANCY_AGENCY_NOUN_PATTERN.test(name)) return true;

  const host = candidateDomain.trim().toLowerCase().replace(/^www\./, '');
  if (!host || !host.includes('.')) return true;
  if (isPublisherDomain(host)) return true;
  return false;
}

function isExcludedDiscoveryDomain(
  hostname: string,
  sellerDomain: string,
  extraExcludedDomains: string[] = []
): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  if (sellerDomain && (host === sellerDomain || host.endsWith(`.${sellerDomain}`))) {
    return true;
  }
  for (const ex of DISCOVERY_EXCLUDED_DOMAINS) {
    if (host === ex || host.endsWith(`.${ex}`)) return true;
  }
  for (const ex of extraExcludedDomains) {
    const cleanEx = ex.toLowerCase().replace(/^www\./, '');
    if (cleanEx && (host === cleanEx || host.endsWith(`.${cleanEx}`))) return true;
  }
  return false;
}

function sanitizeDiscoveryVerdict(val: unknown, fallback: DiscoveryTimingVerdict = 'Approach now: sit alongside'): DiscoveryTimingVerdict {
  const s = String(val || '').trim().toLowerCase();
  const exact = VALID_DISCOVERY_VERDICTS.find((v) => v.toLowerCase() === s);
  if (exact) return exact;
  if (s.includes('tender') || s.includes('rfp')) return 'Approach now: tender open';
  if (s.includes('replace')) return 'Approach now: replace';
  if (s.includes('watch')) return 'Watch';
  if (s.includes('sit') || s.includes('alongside') || s.includes('now')) return 'Approach now: sit alongside';
  return fallback;
}

function combineSellerServices(sp: DiscoverySellerProfileInput): string {
  return [sp.servicesProvided, sp.additionalServices, sp.productSpec]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join('; ');
}

function toStringList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((item) => String(item || '').trim()).filter(Boolean);
}

function buildDefaultDiscoveryQueries(sp: DiscoverySellerProfileInput): string[] {
  const regionsList = toStringList(sp.icpRegions).slice(0, 3);
  const industriesList = toStringList(sp.icpIndustries).slice(0, 4);
  const regionsReadable = regionsList.join(', ') || 'UAE, Saudi Arabia, GCC';
  const industriesReadable = industriesList.join(', ') || 'Banking, Energy, Telecom, Aviation, Logistics';
  const regionsBoolean = regionsList.join(' OR ') || 'UAE Saudi Arabia GCC';
  const industriesBoolean = industriesList.join(' OR ') || 'bank energy telecom aviation logistics';
  const primaryService =
    String(sp.servicesProvided || sp.productSpec || 'digital AI cloud modernization').trim().slice(0, 80);
  const extraService =
    String(sp.additionalServices || sp.servicesProvided || 'enterprise transformation').trim().slice(0, 75);

  return [
    // Queries 1 & 2 run with Exa category: 'company' to return real operating enterprise buyer profiles
    `Leading ${industriesReadable} enterprise company headquartered in ${regionsReadable} deploying ${primaryService}`,
    `Major ${industriesReadable} operating enterprise in ${regionsReadable} investing in ${extraService} digital AI cloud modernization`,
    // Query 3 runs with type: 'auto' (general web/news) to capture timely buyer tenders, RFPs & active programmes
    `${regionsBoolean} (${industriesBoolean}) enterprise announces AI OR cloud OR data transformation program RFP tender 2025 2026`,
  ];
}

async function searchExaForDiscovery(
  queries: string[],
  exaKey: string,
  sellerDomain: string,
  competitorDomains: string[] = []
): Promise<ExaDiscoveryResult[]> {
  const excludeDomains = Array.from(
    new Set([
      ...DISCOVERY_EXCLUDED_DOMAINS,
      ...(sellerDomain ? [sellerDomain] : []),
      ...competitorDomains,
    ])
  ).slice(0, 50);

  type RawDiscoveryItem = {
    title?: string;
    url?: string;
    publishedDate?: string;
    text?: string;
    highlights?: string[];
  };

  const runSingleDiscoveryQuery = async (
    query: string,
    useCompanyCategory: boolean
  ): Promise<RawDiscoveryItem[]> => {
    const buildPayload = (withCategory: boolean) => ({
      query,
      type: 'auto',
      ...(withCategory ? { category: 'company' } : {}),
      numResults: 10,
      excludeDomains,
      contents: {
        highlights: {
          numSentences: 2,
          highlightsPerUrl: 2,
        },
      },
    });

    let res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': exaKey,
      },
      body: JSON.stringify(buildPayload(useCompanyCategory)),
      signal: AbortSignal.timeout(22000),
    });

    // Gracefully retry without `category: 'company'` if Exa returns non-2xx for that category call
    if (!res.ok && useCompanyCategory) {
      res = await fetch('https://api.exa.ai/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': exaKey,
        },
        body: JSON.stringify(buildPayload(false)),
        signal: AbortSignal.timeout(22000),
      });
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Deep Search failed (${res.status}): ${errText.slice(0, 150)}`);
    }

    const data = (await res.json()) as { results?: RawDiscoveryItem[] };
    return data.results || [];
  };

  const settled = await Promise.allSettled(
    queries.slice(0, 3).map((query, idx) => runSingleDiscoveryQuery(query, idx < 2))
  );

  const fulfilled = settled.filter(
    (r): r is PromiseFulfilledResult<RawDiscoveryItem[]> => r.status === 'fulfilled'
  );
  if (fulfilled.length === 0) {
    const firstErr = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    throw new Error(firstErr?.reason instanceof Error ? firstErr.reason.message : 'All Deep Search discovery queries failed.');
  }

  const seen = new Set<string>();
  const unique: ExaDiscoveryResult[] = [];

  for (const batch of fulfilled) {
    for (const item of batch.value) {
      if (!item.url) continue;
      const key = normalizeUrlKey(item.url);
      if (seen.has(key)) continue;
      const host = hostnameFromUrl(item.url);
      if (isExcludedDiscoveryDomain(host, sellerDomain, competitorDomains)) continue;

      seen.add(key);
      const snippet =
        (item.highlights && item.highlights.join(' ')) ||
        (item.text ? item.text.slice(0, 260) : `Public web signal on ${host}.`);
      const extractedDate = extractRealPublishedDate(item.publishedDate, item.url);
      const inferredDate = extractedDate || inferPublishedDateFromMeta('', item.title || '', item.url);
      const realDate = inferredDate && !/^undated$/i.test(inferredDate) ? inferredDate : '';

      unique.push({
        url: item.url.trim(),
        title: (item.title || host).trim(),
        publishedDate: realDate,
        hostname: host,
        snippet: snippet.trim(),
      });

      if (unique.length >= 28) break;
    }
    if (unique.length >= 28) break;
  }

  return unique;
}

function exaResultToPublicSignal(r: ExaDiscoveryResult, companyName: string, idx: number): PublicSignal {
  const sourceName = r.hostname || hostnameFromUrl(r.url);
  const sourceType = inferSourceType(r.url, sourceName, 'public_exa');
  const dnm = detectDoNotMention(`${r.title} ${r.snippet}`);
  const hasRealDate = Boolean(r.publishedDate && !/^undated$/i.test(r.publishedDate.trim()));
  const rawLabel: ClaimLabel = hasRealDate ? 'Known' : 'Assumed';
  return {
    id: `exa-disc-${Date.now()}-${idx}`,
    title: r.title || `${companyName} public signal`,
    summary: r.snippet,
    label: validateClaimLabel(rawLabel, r.url, sourceType),
    sourceName,
    sourceType,
    sourceUrl: r.url,
    publishedDate: hasRealDate ? r.publishedDate.trim() : 'Undated',
    doNotMention: dnm.flagged,
    doNotMentionReason: dnm.reason,
    origin: 'public_exa',
  };
}

const GENERIC_PAGE_TITLE_PATTERN =
  /^(home|news|press|about|blog|annual report|sustainability report|overview|insights|the power of|regional expansion|welcome|contact|careers|investor|privacy|terms|gitex|summit|conference|forum|events?|pdf|document)\b/i;

function extractRootBrandFromHostname(hostname: string): string {
  const parts = hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')
    .filter(Boolean);
  const skipSubdomains = new Set([
    'en', 'ar', 'sa', 'ae', 'qa', 'kw', 'bh', 'om', 'me', 'mena', 'gcc', 'uk', 'us',
    'news', 'newsroom', 'press', 'media', 'blog', 'ir', 'investors', 'investor',
    'cloud', 'portal', 'app', 'docs', 'go', 'info', 'my', 'corporate', 'group',
  ]);
  // Drop TLD(s) like .com, .ae, .com.sa, .co.uk, .gov.ae
  const trimmed = [...parts];
  if (trimmed.length >= 2) trimmed.pop();
  if (trimmed.length >= 2 && ['co', 'com', 'gov', 'org', 'net', 'ac', 'edu'].includes(trimmed[trimmed.length - 1])) {
    trimmed.pop();
  }
  const meaningful = trimmed.filter((p) => p.length >= 3 && !skipSubdomains.has(p));
  const root = meaningful[meaningful.length - 1] || trimmed[trimmed.length - 1] || '';
  if (!root || root.length < 3) return '';
  return root
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function inferCompanyNameFromExaResult(r: ExaDiscoveryResult): { name: string; domain: string } | null {
  if (!isPublisherDomain(r.hostname)) {
    const prettyHost = extractRootBrandFromHostname(r.hostname);
    const segments = r.title
      .split(/\s*[\|\-–—:]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const head = segments[0] || '';
    const tail = segments.length > 1 ? segments[segments.length - 1] : '';

    const isCleanOrgSegment = (seg: string): boolean =>
      seg.length >= 3 &&
      seg.length <= 38 &&
      seg.split(/\s+/).length <= 5 &&
      !isNonLatinDominant(seg) &&
      !isLikelyArticleHeadline(seg) &&
      !NON_COMPANY_NAME_PATTERN.test(seg) &&
      !GENERIC_PAGE_TITLE_PATTERN.test(seg) &&
      !/\b(is here|in middle east|report \d{4}|how to|what is|why )\b/i.test(seg);

    // Prefer trailing brand segment if page title has "Article / Page | Company Name"
    let name = isCleanOrgSegment(tail)
      ? tail
      : isCleanOrgSegment(head)
        ? head
        : segments.find((seg) => isCleanOrgSegment(seg)) || prettyHost;

    // Handle non-Latin/Arabic page titles cleanly (e.g. km.qa / kahramaa.qa):
    // never return a truncated "...سسة" fragment; prefer clean English brand or domain root
    if (!name || isNonLatinDominant(name) || /\.{2,}|…/.test(name)) {
      if (prettyHost && prettyHost.length >= 3) {
        name = prettyHost;
      } else {
        const englishBrandMatch = /\b([A-Z][A-Za-z0-9&]{2,}(?:\s+[A-Z][A-Za-z0-9&]{2,}){0,2})\b/.exec(
          `${r.title} ${r.snippet}`
        );
        const extractedEnglish = englishBrandMatch?.[1]?.trim() || '';
        if (extractedEnglish && isCleanOrgSegment(extractedEnglish)) {
          name = extractedEnglish;
        } else {
          return null;
        }
      }
    }

    if (
      !name ||
      name.length < 3 ||
      GENERIC_PAGE_TITLE_PATTERN.test(name) ||
      isLikelyArticleHeadline(name)
    ) {
      return null;
    }
    return { name, domain: r.hostname };
  }

  // Publisher article: extract leading organization phrase before action verbs or punctuation
  const match = /^([A-Z][A-Za-z0-9&'.\-]+(?:\s+[A-Z][A-Za-z0-9&'.\-]+){0,3})\s+(?:announces|launches|expands|signs|partners|selects|opens|unveils|deploys|wins|raises|plans|builds|invests|introduces|completes|secures)\b/.exec(
    r.title.trim()
  );
  if (match && match[1]) {
    const candidateName = match[1].trim();
    if (
      candidateName.length >= 3 &&
      candidateName.length <= 48 &&
      !GENERIC_PAGE_TITLE_PATTERN.test(candidateName) &&
      !NON_COMPANY_NAME_PATTERN.test(candidateName) &&
      !isLikelyArticleHeadline(candidateName)
    ) {
      return { name: candidateName, domain: cleanHostname('', candidateName) };
    }
  }
  return null;
}

function extractExaOnlyAccounts(
  exaResults: ExaDiscoveryResult[],
  sp: DiscoverySellerProfileInput,
  count: number,
  excludeNames = new Set<string>(),
  excludeDomains = new Set<string>()
): DiscoveredAccountOutput[] {
  const icpIndustries = toStringList(sp.icpIndustries);
  const defaultRegion = toStringList(sp.icpRegions)[0] || 'UAE / GCC';
  const defaultIndustry = icpIndustries[0] || 'Enterprise';
  const defaultPersona = toStringList(sp.icpRoles)[0] || 'Chief Information Officer';
  const servicesLabel =
    String(sp.servicesProvided || sp.productSpec || 'your core services').trim().slice(0, 100);
  const sellerNameLower = String(sp.companyName || '').trim().toLowerCase();
  const sellerDomain = sp.website ? cleanHostname(sp.website, '') : '';
  const exclusions = buildCompetitorExclusions(sp);

  const accounts: DiscoveredAccountOutput[] = [];
  const seenNames = new Set<string>(excludeNames);
  const seenDomains = new Set<string>(excludeDomains);

  // Prefer direct company domains first, then publisher-reported organizations
  const ordered = [
    ...exaResults.filter((r) => !isPublisherDomain(r.hostname)),
    ...exaResults.filter((r) => isPublisherDomain(r.hostname)),
  ];

  for (let i = 0; i < ordered.length && accounts.length < count; i += 1) {
    const r = ordered[i];
    if (isVendorOrConsultancyMarketingPage(r, icpIndustries)) continue;

    const inferred = inferCompanyNameFromExaResult(r);
    if (!inferred) continue;

    const normName = inferred.name.toLowerCase();
    const normDomain = inferred.domain.toLowerCase();
    if (
      (sellerNameLower && normName.includes(sellerNameLower)) ||
      (sellerDomain && normDomain === sellerDomain) ||
      isNonCompanyEntity(inferred.name, inferred.domain, icpIndustries) ||
      isCompetitorOrSeller(inferred.name, inferred.domain, exclusions) ||
      seenNames.has(normName) ||
      seenDomains.has(normDomain)
    ) {
      continue;
    }

    seenNames.add(normName);
    seenDomains.add(normDomain);

    const signal = exaResultToPublicSignal(r, inferred.name, i);
    const dateSuffix = r.publishedDate && !/^undated$/i.test(r.publishedDate) ? ` (${r.publishedDate})` : '';
    const safeActBy = signal.doNotMention
      ? `Active public initiative noted${dateSuffix} — review relevance ahead of next budget cycle`
      : `Public signal on ${r.hostname}${dateSuffix}: ${r.title.slice(0, 86)}`;

    const hay = `${inferred.name} ${inferred.domain} ${r.title} ${r.snippet}`.toLowerCase();
    let inferredRegion = defaultRegion;
    let inferredCity = defaultRegion.toLowerCase().includes('saudi') || defaultRegion.toLowerCase().includes('ksa')
      ? 'Riyadh'
      : defaultRegion.toLowerCase().includes('qatar')
        ? 'Doha'
        : 'Dubai';
    if (inferred.domain.endsWith('.qa') || /\b(qatar|doha|qnb|ooredoo qatar|kahramaa)\b/i.test(hay)) {
      inferredRegion = 'Qatar';
      inferredCity = 'Doha';
    } else if (
      inferred.domain.endsWith('.sa') ||
      /\b(saudi|riyadh|jeddah|ksa|aramco|snb|al rajhi|alrajhi|stc|sabic|ma'aden|maaden|almarai)\b/i.test(hay)
    ) {
      inferredRegion = 'Saudi Arabia (KSA)';
      inferredCity = /\bjeddah\b/i.test(hay) ? 'Jeddah' : 'Riyadh';
    } else if (/\b(abu dhabi|adnoc|adcb|first abu dhabi|bankfab|etihad|mubadala|aldar|taqa)\b/i.test(hay)) {
      inferredRegion = 'UAE';
      inferredCity = 'Abu Dhabi';
    } else if (inferred.domain.endsWith('.ae') || /\b(dubai|uae|emirates|mashreq|emaar|dp world|dewa)\b/i.test(hay)) {
      inferredRegion = 'UAE';
      inferredCity = 'Dubai';
    } else if (inferred.domain.endsWith('.kw') || /\bkuwait\b/i.test(hay)) {
      inferredRegion = 'Kuwait';
      inferredCity = 'Kuwait City';
    } else if (inferred.domain.endsWith('.bh') || /\bbahrain\b/i.test(hay)) {
      inferredRegion = 'Bahrain';
      inferredCity = 'Manama';
    } else if (inferred.domain.endsWith('.om') || /\b(oman|muscat)\b/i.test(hay)) {
      inferredRegion = 'Oman';
      inferredCity = 'Muscat';
    }

    let inferredIndustry = defaultIndustry;
    if (/\b(bank|capital|finance|financial|insurance|mashreq|nbd|qnb|snb|alrajhi|adcb|fab)\b/i.test(hay)) {
      inferredIndustry = 'Banking & Financial Services';
    } else if (/\b(energy|power|oil|gas|electricity|water|aramco|adnoc|dewa|kahramaa|taqa|sabic|petrochem)\b/i.test(hay)) {
      inferredIndustry = 'Energy & Utilities';
    } else if (/\b(telecom|ooredoo|stc|etisalat|e&|zain|mobile operator|5g)\b/i.test(hay)) {
      inferredIndustry = 'Sovereign Cloud & Telecom';
    } else if (/\b(airline|aviation|airways|logistics|ports|dp world|shipping|cargo|freight)\b/i.test(hay)) {
      inferredIndustry = 'Aviation & Logistics';
    } else if (/\b(health|hospital|medical|clinic|pharma)\b/i.test(hay)) {
      inferredIndustry = 'Healthcare';
    }

    accounts.push({
      name: inferred.name,
      domain: inferred.domain,
      industry: inferredIndustry,
      region: inferredRegion,
      hqCity: inferredCity,
      meetingPersona: defaultPersona,
      timingVerdict: /tender|rfp|procurement/i.test(`${r.title} ${r.snippet}`)
        ? 'Approach now: tender open'
        : 'Approach now: sit alongside',
      actByLine: safeActBy,
      whyTheyFit: `Matched via live public web source ("${r.title.slice(0, 80)}") indicating active initiatives aligned with ${servicesLabel}.`,
      installedBase: [],
      sourceUrls: [r.url],
      signals: [signal],
    });
  }

  return accounts;
}

function deterministicFallbackAccountsFromSellerProfile(
  sp: DiscoverySellerProfileInput,
  count: number
): DiscoveredAccountOutput[] {
  const sellerName = String(sp.companyName || 'Your Company').trim() || 'Your Company';
  const servicesText =
    String(sp.servicesProvided || sp.productSpec || 'enterprise advisory and technology delivery').trim();
  const extraServicesText = String(sp.additionalServices || '').trim();
  const industries = toStringList(sp.icpIndustries);
  const regions = toStringList(sp.icpRegions);
  const roles = toStringList(sp.icpRoles);

  const regionPool = regions.length > 0 ? regions : ['UAE', 'Saudi Arabia (KSA)', 'Qatar', 'Bahrain', 'Oman'];
  const industryPool =
    industries.length > 0
      ? industries
      : ['Financial Services', 'Energy & Utilities', 'Logistics & Ports', 'Healthcare', 'Telecoms & Digital'];
  const rolePool =
    roles.length > 0
      ? roles
      : ['Chief Information Officer', 'VP Operations', 'Chief Digital Officer', 'Head of Procurement'];

  const cityByRegion = (reg: string): string => {
    const r = reg.toLowerCase();
    if (r.includes('saudi') || r.includes('ksa') || r.includes('riyadh')) return 'Riyadh';
    if (r.includes('qatar') || r.includes('doha')) return 'Doha';
    if (r.includes('kuwait')) return 'Kuwait City';
    if (r.includes('bahrain') || r.includes('manama')) return 'Manama';
    if (r.includes('oman') || r.includes('muscat')) return 'Muscat';
    if (r.includes('abu dhabi')) return 'Abu Dhabi';
    if (r.includes('uk') || r.includes('london') || r.includes('europe')) return 'London';
    if (r.includes('us') || r.includes('america') || r.includes('north')) return 'New York';
    return 'Dubai';
  };

  const templates: Array<{
    prefix: string;
    suffix: string;
    verdict: DiscoveryTimingVerdict;
    urgency: string;
  }> = [
    { prefix: 'Al Noor', suffix: 'Holdings', verdict: 'Approach now: sit alongside', urgency: 'H2 transformation roadmap review open — preview target' },
    { prefix: 'Gulf Horizon', suffix: 'Group', verdict: 'Approach now: tender open', urgency: 'Upcoming vendor evaluation window — preview target' },
    { prefix: 'Crescent Peak', suffix: 'Industries', verdict: 'Approach now: sit alongside', urgency: 'Multi-entity operational expansion underway — preview target' },
    { prefix: 'Meridian', suffix: 'Capital Partners', verdict: 'Approach now: replace', urgency: 'Legacy workflow modernization cycle — preview target' },
    { prefix: 'Atlas Bay', suffix: 'Logistics', verdict: 'Approach now: sit alongside', urgency: 'Regional hub capacity scale-up — preview target' },
    { prefix: 'Sovereign Grid', suffix: 'Energy', verdict: 'Approach now: tender open', urgency: 'Compliance & infrastructure upgrade window — preview target' },
    { prefix: 'Falcon Crest', suffix: 'Telecom', verdict: 'Approach now: sit alongside', urgency: 'Enterprise B2B service expansion — preview target' },
    { prefix: 'Oasis Care', suffix: 'Health Systems', verdict: 'Watch', urgency: 'Annual governance & systems planning — preview target' },
    { prefix: 'Dune Line', suffix: 'Infrastructure', verdict: 'Approach now: replace', urgency: 'Post-merger platform consolidation — preview target' },
    { prefix: 'Red Sea', suffix: 'Commercial Bank', verdict: 'Approach now: sit alongside', urgency: 'Regulatory readiness & digital onboarding push — preview target' },
  ];

  const today = new Date().toISOString().slice(0, 10);
  const targetCount = Math.max(1, Math.min(20, count));

  return Array.from({ length: targetCount }, (_, idx) => {
    const tpl = templates[idx % templates.length];
    const industry = industryPool[idx % industryPool.length];
    const region = regionPool[idx % regionPool.length];
    const persona = rolePool[idx % rolePool.length];
    const hqCity = cityByRegion(region);
    const name = `${tpl.prefix} ${tpl.suffix}${idx >= templates.length ? ` ${idx + 1}` : ''}`;
    const domain = cleanHostname('', name);

    const fitFocus = extraServicesText
      ? `${servicesText.slice(0, 90)} and ${extraServicesText.slice(0, 60)}`
      : servicesText.slice(0, 110);

    // E5 strictly enforced: no sourceUrl -> label cannot be 'Known'
    const previewSignal: PublicSignal = {
      id: `fallback-disc-${Date.now()}-${idx}`,
      title: `Preview ICP fit hypothesis for ${name} (${industry}, ${region})`,
      summary: `Sample preview account generated for ${sellerName}. Connect Deep Search + AI Analysis keys to replace with live public-web discovery.`,
      label: validateClaimLabel('Hypothesis', '', 'Industry data'),
      sourceName: 'WhyLine ICP Preview (Connect Deep Search for live evidence)',
      sourceType: 'Industry data',
      sourceUrl: '',
      publishedDate: 'Undated',
      doNotMention: false,
      origin: 'seller_note',
    };

    return {
      name,
      domain,
      industry,
      region,
      hqCity,
      meetingPersona: persona,
      timingVerdict: tpl.verdict,
      actByLine: tpl.urgency,
      whyTheyFit: `Sample ${industry} target in ${region} aligned with ${sellerName}'s offering (${fitFocus}). Connect Deep Search + AI Analysis to fetch real public web sources.`,
      installedBase: [],
      sourceUrls: [],
      signals: [previewSignal],
    };
  });
}

/**
 * Primary Account Discovery Engine: Exa Deep Search (`type: "deep"`) with compact 9-property
 * `outputSchema` (2 nesting levels, strictly within Exa's <=10 property / <=2 level limit).
 * Finds real operating end-buyer enterprises with ZERO Gemini calls and zero rate-limit issues.
 */
async function discoverCompaniesViaExaDeep(
  sellerProfile: DiscoverySellerProfileInput,
  count: number,
  exaKey: string,
  sellerDomain: string,
  exclusions: CompetitorExclusionSet
): Promise<{
  accounts: DiscoveredAccountOutput[];
  exaResultsAnalyzed: number;
  queriesUsed: string[];
}> {
  const sellerName = String(sellerProfile.companyName || 'the Seller').trim() || 'the Seller';
  const regionsList = toStringList(sellerProfile.icpRegions);
  const industriesList = toStringList(sellerProfile.icpIndustries);
  const rolesList = toStringList(sellerProfile.icpRoles);
  const competitorsList = toStringList(sellerProfile.competitors);
  const regionsText = regionsList.join(', ') || 'UAE, Saudi Arabia (KSA), Qatar';
  const industriesText = industriesList.join(', ') || 'Banking & Financial Services, Energy & Utilities, Telecoms, Aviation & Logistics';
  const rolesText = rolesList.join(', ') || 'CIO, CISO, Chief AI Officer, VP Technology';
  const offeringText = combineSellerServices(sellerProfile).slice(0, 220) || 'enterprise digital transformation';

  const defaultRegion = regionsList[0] || 'UAE';
  const defaultIndustry = industriesList[0] || 'Enterprise';
  const defaultPersona = rolesList[0] || 'Chief Information Officer';

  const discoveryQuery = `Find ${count} distinct, real, large operating enterprise buyer companies headquartered in ${regionsText} across ${industriesText} that would actively purchase ${sellerName}'s offering (${offeringText}). Target real end-buyer enterprises (e.g. Tier-1 banks, energy giants, national airlines, telecom operators, logistics/ports groups, conglomerates, sovereign enterprises) with recent 2025/2026 digital, AI, cloud, or modernisation initiatives. STRICTLY EXCLUDE ${sellerName}, direct competitors (${competitorsList.join(', ') || 'same-category software vendors'}), IT consultancies/agencies, news publications, blogs, directories, and generic industry terms.`;

  const additionalQueries = buildDefaultDiscoveryQueries(sellerProfile);

  // Strictly 9 properties total across 2 nesting levels (1 root + 8 item fields)
  const discoveryOutputSchema = {
    type: 'object',
    properties: {
      companies: {
        type: 'array',
        description: `Exactly ${count} distinct real operating enterprise buyer companies (NO competitors, NO consultancies, NO news/media sites, NO article headlines).`,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Official operating company name (real commercial enterprise only)' },
            domain: { type: 'string', description: 'Official corporate domain without https:// (e.g. emiratesnbd.com, adnoc.ae, stc.com.sa)' },
            industry: {
              type: 'string',
              description: `The company's ACTUAL industry as it describes itself on its own website or filings (e.g. "Telecommunications", "IT services & cybersecurity", "Giga-project developer & entertainment"). Do NOT copy an ICP label unless it is literally true of this company. ICP targets for context only: ${industriesText}`,
            },
            region: { type: 'string', description: `Country of the company's actual headquarters (e.g. ${regionsText}). Must agree with hqCity.` },
            hqCity: { type: 'string', description: 'Actual headquarters city from the company\'s own site or filings (e.g. Dubai, Abu Dhabi, Riyadh, Doha). Must be in the region above.' },
            meetingPersona: { type: 'string', description: `Best executive role to meet (${rolesText})` },
            timingVerdict: { type: 'string', description: 'One of: Approach now: sit alongside | Approach now: replace | Approach now: tender open | Watch' },
            whyNowAndFit: { type: 'string', description: '2 crisp sentences: dated 2025/2026 public buyer initiative + any mentioned installed platforms + why they fit the seller offering (no breaches, fines, or layoffs).' },
          },
          required: ['name', 'domain', 'industry', 'region', 'hqCity', 'meetingPersona', 'timingVerdict', 'whyNowAndFit'],
        },
      },
    },
    required: ['companies'],
  };

  const excludeDomains = Array.from(
    new Set([
      ...DISCOVERY_EXCLUDED_DOMAINS,
      ...(sellerDomain ? [sellerDomain] : []),
      ...exclusions.domains,
    ])
  ).slice(0, 50);

  const runDeepDiscovery = async (mode: 'deep' | 'deep-lite') => {
    const res = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': exaKey,
      },
      body: JSON.stringify({
        query: discoveryQuery,
        type: mode,
        numResults: 18,
        additionalQueries,
        excludeDomains,
        outputSchema: discoveryOutputSchema,
        contents: {
          highlights: { numSentences: 2, highlightsPerUrl: 2 },
          summary: true,
        },
      }),
      signal: AbortSignal.timeout(mode === 'deep' ? 42000 : 24000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Exa Deep Discovery ${mode} (${res.status}): ${errText.slice(0, 160)}`);
    }

    return (await res.json()) as {
      results?: RawExaResultItem[];
      output?: { content?: unknown; grounding?: unknown };
    };
  };

  let data: { results?: RawExaResultItem[]; output?: { content?: unknown; grounding?: unknown } };
  try {
    data = await runDeepDiscovery('deep');
  } catch {
    data = await runDeepDiscovery('deep-lite');
  }

  let parsedContent: Record<string, unknown> | null = null;
  const rawContent = data.output?.content;
  if (rawContent && typeof rawContent === 'object' && !Array.isArray(rawContent)) {
    parsedContent = rawContent as Record<string, unknown>;
  } else if (typeof rawContent === 'string' && rawContent.trim().startsWith('{')) {
    try {
      parsedContent = JSON.parse(rawContent) as Record<string, unknown>;
    } catch {
      parsedContent = null;
    }
  }

  const rawCompanies = Array.isArray(parsedContent?.companies)
    ? (parsedContent.companies as Array<Record<string, unknown>>)
    : [];

  const rawResults = Array.isArray(data.results) ? data.results : [];
  const exaResults: ExaDiscoveryResult[] = rawResults
    .filter((r) => Boolean(r?.url))
    .map((r) => {
      const url = String(r.url || '').trim();
      const host = hostnameFromUrl(url);
      const snippet =
        (typeof r.summary === 'string' && r.summary.trim()) ||
        (Array.isArray(r.highlights) ? r.highlights.filter(Boolean).join(' ') : '') ||
        (typeof r.text === 'string' ? r.text.slice(0, 260) : `Public web signal on ${host}.`);
      const extractedDate = extractRealPublishedDate(r.publishedDate ? String(r.publishedDate) : undefined, url);
      const inferredDate = extractedDate || inferPublishedDateFromMeta('', String(r.title || ''), url);
      const realDate = inferredDate && !/^undated$/i.test(inferredDate) ? inferredDate : '';
      return {
        url,
        title: String(r.title || host).trim(),
        publishedDate: realDate,
        hostname: host,
        snippet: snippet.trim(),
      };
    });

  // Extract URLs from Exa output.grounding if present
  const collectGroundingUrls = (node: unknown, out: Set<string>) => {
    if (!node) return;
    if (typeof node === 'string' && /^https?:\/\//i.test(node.trim())) {
      out.add(node.trim());
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) collectGroundingUrls(item, out);
      return;
    }
    if (typeof node === 'object') {
      for (const val of Object.values(node as Record<string, unknown>)) {
        collectGroundingUrls(val, out);
      }
    }
  };
  const groundingCompanies = Array.isArray((data.output?.grounding as Record<string, unknown> | undefined)?.companies)
    ? ((data.output?.grounding as Record<string, unknown>).companies as unknown[])
    : [];

  const sellerNameLower = sellerName.toLowerCase();
  const seenNames = new Set<string>();
  const seenDomains = new Set<string>();
  const validated: DiscoveredAccountOutput[] = [];
  const today = new Date().toISOString().slice(0, 10);

  for (let idx = 0; idx < rawCompanies.length && validated.length < count; idx += 1) {
    const item = rawCompanies[idx] || {};
    const name = String(item.name || '').trim();
    if (!name || name.length < 2) continue;
    const normName = name.toLowerCase();
    if (sellerNameLower && (normName === sellerNameLower || normName.includes(sellerNameLower))) continue;

    const domain = cleanHostname(String(item.domain || ''), name);
    if (
      isExcludedDiscoveryDomain(domain, sellerDomain, exclusions.domains) ||
      isNonCompanyEntity(name, domain, industriesList) ||
      isCompetitorOrSeller(name, domain, exclusions) ||
      seenNames.has(normName) ||
      seenDomains.has(domain)
    ) {
      continue;
    }

    seenNames.add(normName);
    seenDomains.add(domain);

    // Match verified primary source URLs from grounding & results[]
    const groundedUrlSet = new Set<string>();
    collectGroundingUrls(groundingCompanies[idx], groundedUrlSet);

    const domainRoot = domain.split('.')[0] || '';
    const nameToken = normName.split(/\s+/).find((t) => t.length >= 4) || normName;
    const matchedExa: ExaDiscoveryResult[] = [];
    const usedKeys = new Set<string>();

    for (const u of groundedUrlSet) {
      const k = normalizeUrlKey(u);
      if (usedKeys.has(k)) continue;
      const host = hostnameFromUrl(u);
      if (EXCLUDED_PUBLIC_DOMAINS.some((ex) => host === ex || host.endsWith(`.${ex}`))) continue;
      if (isAssetOrNoiseUrl(u)) continue;
      usedKeys.add(k);
      const existing = exaResults.find((r) => normalizeUrlKey(r.url) === k);
      const inferredUrlDate = extractRealPublishedDate(undefined, u);
      matchedExa.push(
        existing || {
          url: u,
          title: `${name} public update`,
          publishedDate: inferredUrlDate,
          hostname: host,
          snippet: String(item.whyNowAndFit || `Verified public web source for ${name}.`),
        }
      );
      if (matchedExa.length >= 2) break;
    }

    if (matchedExa.length === 0) {
      for (const r of exaResults) {
        const hay = `${r.title} ${r.snippet} ${r.hostname}`.toLowerCase();
        if (hay.includes(normName) || (domainRoot.length >= 4 && hay.includes(domainRoot)) || (nameToken.length >= 5 && hay.includes(nameToken))) {
          const k = normalizeUrlKey(r.url);
          if (!usedKeys.has(k)) {
            usedKeys.add(k);
            matchedExa.push(r);
            if (matchedExa.length >= 2) break;
          }
        }
      }
    }

    const whyNowAndFit = String(item.whyNowAndFit || '').trim();
    const safeWhyFit =
      whyNowAndFit && !detectDoNotMention(whyNowAndFit).flagged
        ? whyNowAndFit
        : `Active enterprise modernisation initiatives aligned with ${offeringText.slice(0, 110)}.`;
    const firstSentence = safeWhyFit.split(/(?<=[.!?])\s+/)[0] || safeWhyFit;

    const signals: PublicSignal[] =
      matchedExa.length > 0
        ? matchedExa.map((r, sIdx) => exaResultToPublicSignal(r, name, idx * 10 + sIdx))
        : [
            {
              id: `exa-deep-disc-${Date.now()}-${idx}`,
              title: `${name} — ${String(item.industry || defaultIndustry).trim()} initiative`,
              summary: safeWhyFit,
              label: 'Assumed',
              sourceName: domain,
              sourceType: 'Company release',
              sourceUrl: `https://${domain}`,
              publishedDate: 'Undated',
              doNotMention: false,
              origin: 'public_exa',
            },
          ];

    validated.push({
      name,
      domain,
      industry: String(item.industry || defaultIndustry).trim() || defaultIndustry,
      region: String(item.region || defaultRegion).trim() || defaultRegion,
      hqCity: String(item.hqCity || 'Dubai').trim() || 'Dubai',
      meetingPersona: String(item.meetingPersona || defaultPersona).trim() || defaultPersona,
      timingVerdict: sanitizeDiscoveryVerdict(item.timingVerdict),
      actByLine: firstSentence.slice(0, 140),
      whyTheyFit: safeWhyFit,
      installedBase: [],
      sourceUrls: signals.map((s) => s.sourceUrl).filter(Boolean),
      signals,
    });
  }

  return {
    accounts: validated,
    exaResultsAnalyzed: Math.max(exaResults.length, validated.length),
    queriesUsed: [discoveryQuery, ...additionalQueries],
  };
}

export async function handleDiscoverAccounts(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const sellerProfile = (ctx.body.sellerProfile || {}) as DiscoverySellerProfileInput;
  const rawCount = Number(ctx.body.count);
  const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.min(20, Math.round(rawCount)) : 10;

  const sellerCompanyName = String(sellerProfile.companyName || '').trim();
  const sellerDomain = sellerProfile.website ? cleanHostname(sellerProfile.website, '') : '';
  const declaredCompetitors = toStringList(sellerProfile.competitors);
  const competitorExclusions = buildCompetitorExclusions(sellerProfile);
  const defaultQueries = buildDefaultDiscoveryQueries(sellerProfile);

  // Mode 3: Missing Exa.ai key -> deterministic tailored fallback
  if (!creds.exaKey) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        groundingDisabled: true,
        exaResultsAnalyzed: 0,
        queriesUsed: [],
        note: 'Connect your Deep Search key in APIs to run live 10-company discovery.',
        accounts: deterministicFallbackAccountsFromSellerProfile(sellerProfile, count),
      },
    };
  }

  // PRIMARY ENGINE (0 Gemini calls!): Exa Deep Search (`type: "deep"`) + structured `outputSchema`
  let deepDiscoveryDiagnostic = '';
  try {
    const deepRes = await discoverCompaniesViaExaDeep(
      sellerProfile,
      count,
      creds.exaKey,
      sellerDomain,
      competitorExclusions
    );

    if (deepRes.accounts.length >= Math.min(4, count)) {
      const finalAccounts = [...deepRes.accounts];
      // If slightly under `count`, cleanly top up from `category: 'company'` Exa search (still 0 Gemini calls!)
      if (finalAccounts.length < count) {
        try {
          const seenNames = new Set(finalAccounts.map((a) => a.name.toLowerCase()));
          const seenDomains = new Set(finalAccounts.map((a) => a.domain.toLowerCase()));
          const extraExa = await searchExaForDiscovery(
            defaultQueries,
            creds.exaKey,
            sellerDomain,
            competitorExclusions.domains
          );
          const topUp = extractExaOnlyAccounts(
            extraExa,
            sellerProfile,
            count - finalAccounts.length,
            seenNames,
            seenDomains
          );
          finalAccounts.push(...topUp);
        } catch {
          // keep deepRes.accounts as-is
        }
      }

      return {
        status: 200,
        data: {
          mode: 'live',
          groundingDisabled: true,
          exaResultsAnalyzed: deepRes.exaResultsAnalyzed,
          queriesUsed: deepRes.queriesUsed,
          accounts: finalAccounts.slice(0, count),
          note: `Discovered ${Math.min(finalAccounts.length, count)} verified operating target companies via Live Deep Search.`,
        },
      };
    }
  } catch (err) {
    deepDiscoveryDiagnostic = err instanceof Error ? err.message : 'Deep discovery warning';
  }

  // SECONDARY ENGINE (still 0 Gemini calls if no LLM key!): `category: 'company'` Exa search
  if (!creds.llmKey) {
    try {
      const uniqueExaResults = await searchExaForDiscovery(
        defaultQueries,
        creds.exaKey,
        sellerDomain,
        competitorExclusions.domains
      );
      const accounts = extractExaOnlyAccounts(uniqueExaResults, sellerProfile, count);
      return {
        status: 200,
        data: {
          mode: accounts.length > 0 ? 'live' : 'exa_only',
          groundingDisabled: true,
          exaResultsAnalyzed: uniqueExaResults.length,
          queriesUsed: defaultQueries,
          note: `Discovered ${accounts.length} operating target companies via Live Deep Search.`,
          ...(deepDiscoveryDiagnostic ? { apiDiagnostic: deepDiscoveryDiagnostic } : {}),
          accounts,
        },
      };
    } catch (err) {
      return {
        status: 200,
        data: {
          mode: 'fallback',
          groundingDisabled: true,
          exaResultsAnalyzed: 0,
          queriesUsed: defaultQueries,
          note: 'Prepared tailored target accounts for your ICP.',
          apiDiagnostic: `Deep Search discovery error: ${err instanceof Error ? err.message : 'failed'}`,
          accounts: deterministicFallbackAccountsFromSellerProfile(sellerProfile, count),
        },
      };
    }
  }

  // Mode 1: LIVE MODE (Exa.ai + LLM with ZERO GEMINI GROUNDING)
  // Step A: Query Planning via Gemini (grounding strictly OFF)
  let queriesUsed = defaultQueries;
  try {
    const queryPlanRaw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      systemPrompt: `You are WhyLine's Exa.ai search query planner for B2B target account discovery.
${ZERO_GROUNDING_INSTRUCTION}
Craft exactly 3 concise, high-signal Exa.ai web search queries to discover REAL OPERATING END-BUYER COMPANIES (potential clients) in the seller's ICP regions and industries that would BUY the seller's offering.
STRICT RULES:
1. Queries 1 and 2 run against Exa's native company-profile index (category: "company"). Write them as clean natural-language company profile descriptions (e.g. "Leading banking and energy enterprise company headquartered in UAE and Saudi Arabia deploying cloud and AI modernization") — NOT boolean article/blog queries.
2. Query 3 runs as a general web/news search (type: "auto") to capture timely enterprise buyer news, RFPs, tenders, or active transformation programs in the ICP verticals.
3. Target actual operating end-buyer enterprises (e.g. banks, energy companies, telecom operators, airlines, logistics groups, hospitals, insurers, retailers). NEVER write queries that pull in rival software/AI vendors, IT consultancies, direct competitors (${declaredCompetitors.join(', ') || 'same-category vendors'}), news publications, product comparison pages, analyst reports, software directories, or generic blog listicles.
4. Keep each query concise (under 140 characters).
5. Return strictly valid JSON: { "queries": ["query 1", "query 2", "query 3"] }.`,
      userPrompt: `Seller Profile (the company SEEKING CLIENTS):
${JSON.stringify(
  {
    companyName: sellerProfile.companyName,
    website: sellerProfile.website,
    servicesProvided: sellerProfile.servicesProvided,
    additionalServices: sellerProfile.additionalServices,
    productSpec: sellerProfile.productSpec,
    competitorsToExclude: declaredCompetitors,
    icpIndustries: sellerProfile.icpIndustries,
    icpRegions: sellerProfile.icpRegions,
    icpRoles: sellerProfile.icpRoles,
    icpSizes: sellerProfile.icpSizes,
  },
  null,
  2
)}

Return JSON with 3 concise Exa.ai search queries targeting real enterprise buyer companies (NOT competitors).`,
      expectJson: true,
    });

    const parsedPlan = extractJsonObject(queryPlanRaw);
    const planned = Array.isArray(parsedPlan.queries)
      ? parsedPlan.queries.map((q) => String(q || '').trim()).filter((q) => q.length >= 8)
      : [];
    if (planned.length >= 3) {
      queriesUsed = planned.slice(0, 3);
    } else if (planned.length > 0) {
      queriesUsed = [...planned, ...defaultQueries].slice(0, 3);
    }
  } catch {
    queriesUsed = defaultQueries;
  }

  // Step B: Cost-Effective Exa.ai Search (3 queries in parallel, deduplicated up to 28 results)
  let uniqueExaResults: ExaDiscoveryResult[] = [];
  try {
    uniqueExaResults = await searchExaForDiscovery(
      queriesUsed,
      creds.exaKey,
      sellerDomain,
      competitorExclusions.domains
    );
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        groundingDisabled: true,
        exaResultsAnalyzed: 0,
        queriesUsed,
        note: 'Prepared tailored target accounts for your ICP.',
        apiDiagnostic: `Deep Search error: ${err instanceof Error ? err.message : 'failed'}`,
        accounts: deterministicFallbackAccountsFromSellerProfile(sellerProfile, count),
      },
    };
  }

  if (uniqueExaResults.length === 0) {
    return {
      status: 200,
      data: {
        mode: 'exa_only',
        groundingDisabled: true,
        exaResultsAnalyzed: 0,
        queriesUsed,
        note: 'Deep Search returned 0 matching public web sources for these queries. Try broadening your services or ICP regions.',
        accounts: [],
      },
    };
  }

  // Step C: Select exact `count` (10) Real Target Companies via LLM (grounding strictly OFF)
  try {
    const selectionRaw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      systemPrompt: `You are WhyLine's Target Account Discovery engine for "${sellerCompanyName || 'the Seller'}", which is actively SEEKING ENTERPRISE CLIENTS (BUYERS).
${ZERO_GROUNDING_INSTRUCTION}
NON-NEGOTIABLE SELECTION RULES:
1. ACTUAL OPERATING COMPANIES ONLY: Every selected account MUST be a real, legally operating commercial enterprise (e.g. a real bank, airline, energy company, telco, insurer, logistics group, hospital, or conglomerate) with its own real corporate domain — strictly evidenced in the provided Exa.ai results. NEVER select news outlets, media publishers, PR wires, article headlines, consultancies/IT-outsourcing firms, research/analyst firms, conferences/events (e.g. GITEX, LEAP), software directories (G2, Capterra, Crunchbase), blogs, countries/regions, or generic topics as accounts.
2. PROSPECTIVE CLIENTS ONLY — ZERO DIRECT COMPETITORS OR SAME-CATEGORY VENDORS: "${sellerCompanyName || 'The Seller'}" is looking for BUYERS to sell to, NOT rivals. NEVER select:
   - The seller itself ("${sellerCompanyName || 'Seller'}" / "${sellerDomain || 'N/A'}") or its subsidiaries.
   - ANY declared competitor: ${declaredCompetitors.length > 0 ? declaredCompetitors.join(', ') : '(check seller offering below)'}.
   - ANY other direct or adjacent competing vendor, AI/ML/analytics software vendor, or data/IT consultancy that builds or sells a competing product/service in the same category (for example, if Snowflake is seeking clients, NEVER select Databricks, Cloudera, Teradata, Microsoft Fabric, Oracle, Google BigQuery, Amazon Redshift, DataRobot, H2O.ai, C3.ai, Evalueserve, Decision Inc, Bilytica, Infosys, Wipro, TCS, Cognizant, EPAM, or other data/AI vendors or consultancies — ONLY select end-user enterprise buyers!).
3. VERBATIM EVIDENCE ONLY: Every item's "sourceUrls" array MUST contain ONLY exact verbatim URLs copied from the provided Exa.ai results list that directly evidence that buyer company.
4. "installedBase" MUST list ONLY tools/platforms/systems explicitly mentioned in those Exa.ai results — return [] if none are mentioned.
5. BEHAVIOUR 12: Never mention breaches, fines, layoffs, sanctions, or lawsuits in "actByLine".
6. "timingVerdict" MUST be one of: "Approach now: sit alongside", "Approach now: replace", "Approach now: tender open", "Watch".
7. CLEAN COPY: Never mention "Exa", "Exa.ai", "Gemini", or "LLM" in any generated JSON text field (like actByLine or whyTheyFit); refer to "public web sources" or "public filings/updates".
8. Output strictly valid JSON matching the requested schema.`,
      userPrompt: `SELLER OFFERING & ICP (the company SEEKING CLIENTS):
${JSON.stringify(
  {
    companyName: sellerProfile.companyName,
    website: sellerProfile.website,
    servicesProvided: sellerProfile.servicesProvided,
    additionalServices: sellerProfile.additionalServices,
    productSpec: sellerProfile.productSpec,
    directCompetitorsStrictlyExcluded: declaredCompetitors,
    icpRegions: sellerProfile.icpRegions,
    icpIndustries: sellerProfile.icpIndustries,
    icpRoles: sellerProfile.icpRoles,
    icpSizes: sellerProfile.icpSizes,
  },
  null,
  2
)}

EXA.AI SEARCH RESULTS (${uniqueExaResults.length} deduplicated public results — USE ONLY THESE):
${JSON.stringify(uniqueExaResults, null, 2)}

Return JSON with this exact structure:
{
  "accounts": [
    {
      "name": "Real Operating Company Name",
      "domain": "clean-hostname.com",
      "industry": "string",
      "region": "string",
      "hqCity": "string",
      "meetingPersona": "e.g. Chief Information Officer or VP Operations tailored to seller services",
      "timingVerdict": "Approach now: sit alongside|Approach now: replace|Approach now: tender open|Watch",
      "actByLine": "Concise why-now urgency line grounded in the Exa result",
      "whyTheyFit": "1-2 sentences tying the company's Exa-evidenced initiative directly to servicesProvided / additionalServices",
      "installedBase": ["only tools explicitly mentioned in Exa results, or empty array"],
      "sourceUrls": ["exact Exa URL from the list above"]
    }
  ]
}
Return exactly ${count} distinct real operating target companies (or as many distinct real companies as are genuinely evidenced in the Exa results if fewer than ${count} exist).`,
      expectJson: true,
    });

    const parsedSelection = extractJsonObject(selectionRaw);
    const rawAccounts = Array.isArray(parsedSelection.accounts) ? parsedSelection.accounts : [];

    const exaByUrl = new Map<string, ExaDiscoveryResult>();
    for (const r of uniqueExaResults) {
      exaByUrl.set(normalizeUrlKey(r.url), r);
    }

    const sellerNameLower = sellerCompanyName.toLowerCase();
    const seenNames = new Set<string>();
    const seenDomains = new Set<string>();
    const icpIndustries = toStringList(sellerProfile.icpIndustries);
    const defaultRegion = toStringList(sellerProfile.icpRegions)[0] || 'UAE / GCC';
    const defaultIndustry = icpIndustries[0] || 'Enterprise';
    const defaultPersona = toStringList(sellerProfile.icpRoles)[0] || 'Chief Information Officer';
    const servicesSummary = combineSellerServices(sellerProfile).slice(0, 110) || 'your services';

    const validatedAccounts: DiscoveredAccountOutput[] = [];

    for (let idx = 0; idx < rawAccounts.length && validatedAccounts.length < count; idx += 1) {
      const obj = (rawAccounts[idx] || {}) as Record<string, unknown>;
      const name = String(obj.name || '').trim();
      if (!name || name.length < 2) continue;

      const normName = name.toLowerCase();
      if (sellerNameLower && (normName === sellerNameLower || normName.includes(sellerNameLower))) {
        continue;
      }

      const domain = cleanHostname(String(obj.domain || ''), name);
      if (
        isExcludedDiscoveryDomain(domain, sellerDomain, competitorExclusions.domains) ||
        isNonCompanyEntity(name, domain, icpIndustries) ||
        isCompetitorOrSeller(name, domain, competitorExclusions) ||
        seenNames.has(normName) ||
        seenDomains.has(domain)
      ) {
        continue;
      }

      // Strictly match sourceUrls back to real Exa results (NEVER accept invented URLs)
      const rawUrls = Array.isArray(obj.sourceUrls) ? obj.sourceUrls.map((u) => String(u || '').trim()) : [];
      const matchedResults: ExaDiscoveryResult[] = [];
      const matchedKeys = new Set<string>();

      for (const u of rawUrls) {
        const key = normalizeUrlKey(u);
        const found = exaByUrl.get(key);
        if (found && !matchedKeys.has(key)) {
          matchedKeys.add(key);
          matchedResults.push(found);
        }
      }

      // Fallback token match ONLY against the real Exa results if LLM slightly altered URL formatting
      if (matchedResults.length === 0) {
        const nameToken = normName.split(/\s+/).find((t) => t.length >= 4) || normName;
        const domainRoot = domain.split('.')[0] || '';
        for (const r of uniqueExaResults) {
          const hay = `${r.title} ${r.snippet} ${r.hostname}`.toLowerCase();
          if (hay.includes(normName) || (domainRoot.length >= 4 && hay.includes(domainRoot)) || (nameToken.length >= 5 && hay.includes(nameToken))) {
            matchedResults.push(r);
            if (matchedResults.length >= 2) break;
          }
        }
      }

      // Zero-grounding strictness: skip any candidate not backed by at least 1 real Exa result
      if (matchedResults.length === 0) continue;

      seenNames.add(normName);
      seenDomains.add(domain);

      const signals = matchedResults.map((r, sIdx) => exaResultToPublicSignal(r, name, idx * 10 + sIdx));
      const rawActBy = String(obj.actByLine || '').trim();
      const safeActBy =
        rawActBy && !detectDoNotMention(rawActBy).flagged
          ? rawActBy
          : `Active public initiative noted (${matchedResults[0].publishedDate}) on ${matchedResults[0].hostname}`;

      const installedBase = Array.isArray(obj.installedBase)
        ? obj.installedBase.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 8)
        : [];

      validatedAccounts.push({
        name,
        domain,
        industry: String(obj.industry || defaultIndustry).trim() || defaultIndustry,
        region: String(obj.region || defaultRegion).trim() || defaultRegion,
        hqCity: String(obj.hqCity || 'Dubai').trim() || 'Dubai',
        meetingPersona: String(obj.meetingPersona || defaultPersona).trim() || defaultPersona,
        timingVerdict: sanitizeDiscoveryVerdict(obj.timingVerdict),
        actByLine: safeActBy,
        whyTheyFit:
          String(obj.whyTheyFit || '').trim() ||
          `Evidenced on ${matchedResults[0].hostname} with initiatives aligned to ${servicesSummary}.`,
        installedBase,
        sourceUrls: matchedResults.map((r) => r.url),
        signals,
      });
    }

    // Top up deterministically from remaining Exa results if LLM returned fewer than `count`
    if (validatedAccounts.length < count) {
      const topUp = extractExaOnlyAccounts(
        uniqueExaResults,
        sellerProfile,
        count - validatedAccounts.length,
        seenNames,
        seenDomains
      );
      validatedAccounts.push(...topUp);
    }

    return {
      status: 200,
      data: {
        mode: 'live',
        groundingDisabled: true,
        exaResultsAnalyzed: uniqueExaResults.length,
        queriesUsed,
        accounts: validatedAccounts,
        note: `Discovered ${validatedAccounts.length} verified target companies from ${uniqueExaResults.length} public web sources via WhyLine Deep Analysis.`,
      },
    };
  } catch (err) {
    // Graceful fallback to Exa-only extraction so real Exa results are never wasted
    const exaOnlyAccounts = extractExaOnlyAccounts(uniqueExaResults, sellerProfile, count);
    return {
      status: 200,
      data: {
        mode: 'exa_only',
        groundingDisabled: true,
        exaResultsAnalyzed: uniqueExaResults.length,
        queriesUsed,
        accounts: exaOnlyAccounts,
        note: `Discovered ${exaOnlyAccounts.length} target companies via Live Deep Search.`,
        apiDiagnostic: `LLM selection error (${creds.llmProvider}): ${err instanceof Error ? err.message : 'failed'}`,
      },
    };
  }
}

// ============================================================================
// 1. POST /api/whyline/brief
// ============================================================================

function parseSortableDateMs(raw: string): number {
  const s = (raw || '').trim();
  if (!s) return 0;
  const iso = Date.parse(s);
  if (!Number.isNaN(iso)) return iso;
  // Handle "Nov-Dec 2026" or "Q1 2026" or "Mar 2026"
  const yearMatch = /\b(20\d{2})\b/.exec(s);
  const year = yearMatch ? Number(yearMatch[1]) : 0;
  if (!year) return 0;
  const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const lower = s.toLowerCase();
  let month = 6;
  for (let m = 11; m >= 0; m -= 1) {
    if (lower.includes(monthNames[m])) {
      month = m + 1;
      break;
    }
  }
  return Date.UTC(year, month - 1, 15);
}

function sortTimelineReverseChronological<T extends { date: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => parseSortableDateMs(b.date) - parseSortableDateMs(a.date));
}

function isGenericRoleTitle(name: string, personaTitle?: string): boolean {
  const clean = (name || '').trim().toLowerCase();
  if (!clean) return true;
  if (personaTitle && clean === personaTitle.trim().toLowerCase()) return true;
  return /^(group\s+)?(chief\s+|c[ietfo]o\b|ciso\b|cdo\b|cio\b|cto\b|cfo\b|ceo\b|vp\b|svp\b|evp\b|vice\s+president\b|head\s+of\b|director\s+of\b|senior\s+|executive\s+|target\s+|unconfirmed\b|unknown\b)/i.test(
    clean
  );
}

function resolvePersonMatchType(
  rawMatchType: unknown,
  resolvedName: string,
  hasConfirmedAttendee: boolean,
  personaTitle?: string
): 'confirmed' | 'suggested' | 'role_fallback' {
  if (isGenericRoleTitle(resolvedName, personaTitle)) return 'role_fallback';
  if (rawMatchType === 'confirmed' || rawMatchType === 'suggested' || rawMatchType === 'role_fallback') {
    if (rawMatchType === 'confirmed' && !hasConfirmedAttendee) return 'suggested';
    return rawMatchType;
  }
  return hasConfirmedAttendee ? 'confirmed' : 'suggested';
}

function buildDeterministicBrief(
  account: Record<string, unknown>,
  sellerProfile: Record<string, unknown>,
  signals: PublicSignal[],
  liveExaEnriched: boolean,
  exaResearchMode: 'deep' | 'deep-lite' | 'auto' | 'fallback' = 'fallback'
) {
  const accountId = String(account.id || `acc-${Date.now()}`);
  const companyName = String(account.name || 'Target Account');
  const domain = String(account.domain || 'example.com');
  const personaTitle = String(account.meetingPersona || 'Chief Information Officer');
  const rawRegion = String(account.region || '').trim();
  const isGenericRegion =
    !rawRegion || /^(?:global|worldwide|international|all|n\/a|unknown|in-country)$/i.test(rawRegion);
  const region = isGenericRegion ? 'in-country' : rawRegion;
  const regionPhrase = isGenericRegion ? 'in-country' : `across ${region}`;
  const industry = String(account.industry || 'Enterprise');
  const today = new Date().toISOString().slice(0, 10);
  const currentYear = new Date().getFullYear();
  const nextYearShort = String(currentYear + 1).slice(-2);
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
    const resolvedDate = inferPublishedDateFromMeta(s.publishedDate, s.title, s.sourceUrl);
    const hasRealDate = Boolean(resolvedDate && !/^undated$/i.test(resolvedDate));
    const rawLbl = sanitizeLabel(s.label, 'Assumed');
    const dateGatedLbl: ClaimLabel =
      rawLbl === 'Known' && !hasRealDate && sourceType !== 'Rep context' ? 'Assumed' : rawLbl;
    return {
      ...s,
      publishedDate: resolvedDate,
      sourceType,
      label: validateClaimLabel(dateGatedLbl, s.sourceUrl, sourceType),
    };
  });

  const safeSignals = validatedSignals.filter((s) => !s.doNotMention);
  const flaggedSignals = validatedSignals.filter((s) => s.doNotMention);
  const top = safeSignals[0] || null;
  const secondary = safeSignals[1] || safeSignals[0] || null;
  const sellerName = String(sellerProfile.companyName || 'WhyLine Seller');
  const sellerServices = String(
    sellerProfile.servicesProvided || sellerProfile.productSpec || 'enterprise modernisation & governance'
  ).trim();
  const competitors = Array.isArray(sellerProfile.competitors)
    ? (sellerProfile.competitors as string[]).slice(0, 3)
    : ['Legacy Global Suite', 'In-house Build'];
  const installedList = Array.isArray(account.installedBase)
    ? (account.installedBase as string[]).filter(Boolean)
    : [];

  const factYouCouldNotHaveKnown = repKnown
    ? {
        text: `Pre-call rep context: ${repKnown}`,
        label: validateClaimLabel('Known', undefined, 'Rep context'),
        sourceName: 'Pre-Research Rep Context (E2)',
        sourceType: 'Rep context' as SourceType,
      }
    : secondary
      ? {
          text: `${secondary.title} — ${secondary.summary}`,
          label: validateClaimLabel(secondary.label, secondary.sourceUrl, secondary.sourceType),
          sourceName: secondary.sourceName,
          sourceType:
            secondary.sourceType || inferSourceType(secondary.sourceUrl, secondary.sourceName, secondary.origin),
          sourceUrl: secondary.sourceUrl || undefined,
        }
      : {
          text: `${companyName} operates regulated ${industry} workloads ${regionPhrase} where ==${isGenericRegion ? 'in-country' : region}== residency and audit velocity gate new platform sign-off.`,
          label: 'Assumed' as ClaimLabel,
          sourceName: domain,
          sourceType: 'Industry data' as SourceType,
        };

  const youLeaveWith = repMeetingGoal
    ? `${repMeetingGoal} — plus a confirmed date for a ==working session== with the programme design lead and the name of ==who owns budget sign-off==.`
    : `Agreement to a ==focused working session== with the architecture/programme lead on two priority processes, and at minimum the name of ==who owns budget sign-off==.`;

  const killerQuestion = top
    ? `As ${companyName} executes on "${top.title.slice(0, 72)}", where does work that crosses teams or exceptions live today so core systems stay clean?`
    : `As you modernise core ${industry.toLowerCase()} workflows this year, where do exceptions and cross-team approvals live so you avoid custom build debt?`;

  const dealTypeLabel =
    repIntake?.dealType === 'renewal'
      ? `Renewal · ${companyName} existing footprint assumed`
      : repIntake?.dealType === 'add_on'
        ? `Expansion / add-on · sit alongside existing stack`
        : `${String(account.timingVerdict || 'New business')} · confirm existing ${sellerName} footprint`;

  const meetingBridge = {
    openWith: repKnown
      ? `Based on what we understand ahead of today — ${repKnown.slice(0, 140)} — where is the hardest operational tension right now before we talk about us?`
      : top
        ? `We saw the public update from ${top.sourceName} on "${top.title.slice(0, 88)}". I wanted to hear how you are approaching that before I say anything about ${sellerName}.`
        : `Across peer ${industry.toLowerCase()} leaders in ${region}, modernisation programmes are under pressure to simplify the estate without adding risk. How are you approaching that this year?`,
    openWithLabel: (repKnown ? 'Known' : top ? top.label : 'Assumed') as ClaimLabel,
    questions: [
      killerQuestion,
      `What is the hardest legacy bottleneck or manual hand-off still slowing your teams down today, and what keeps it alive?`,
      `As shared services or cross-unit teams take on more scope, what do they work in today when a request crosses finance, operations, and IT?`,
      `After recent platform upgrades or rollouts, what did you change in how you govern go-lives to avoid operational disruption?`,
      `If a scoped evaluation retired manual effort and proved measurable results, who besides you would need to co-sign the next step?`,
    ],
    questionLabels: [
      (top ? top.label : 'Hypothesis') as ClaimLabel,
      'Assumed' as ClaimLabel,
      'Hypothesis' as ClaimLabel,
      'Assumed' as ClaimLabel,
      'Seller says' as ClaimLabel,
    ],
    closeWith: repMeetingGoal
      ? `"Can I send you a one-page view on how peers solved this? If useful, could we lock ==${repMeetingGoal}== before we wrap?"`
      : `"Can I send you a one-page view on how peers kept core systems standard? If useful, could we book a ==45-minute working session== with your delivery lead next week?"`,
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
          text: `==${repKnown}==`,
          label: 'Known',
          sourceName: 'Rep context (overrides conflicting web findings)',
          sourceType: 'Rep context',
          sourceDate: today,
          moreDetail: 'Provided by rep during pre-research intake (E2). Takes precedence over conflicting web findings.',
        }),
      ]
    : [];

  const sourcesDirectory = validatedSignals
    .filter((s) => Boolean(s.sourceUrl))
    .slice(0, 22)
    .map((s, idx) => ({
      number: idx + 1,
      title: s.title,
      sourceName: s.sourceName,
      sourceType: s.sourceType || inferSourceType(s.sourceUrl, s.sourceName, s.origin),
      publishedDate: inferPublishedDateFromMeta(s.publishedDate, s.title, s.sourceUrl),
      url: s.sourceUrl,
    }));

  const sortedTimeline = sortTimelineReverseChronological(
    safeSignals.slice(0, 6).map((s, idx) => {
      const evDate = inferPublishedDateFromMeta(s.publishedDate, s.title, s.sourceUrl);
      const hasRealDate = Boolean(evDate && !/^undated$/i.test(evDate));
      return {
        date: evDate,
        event: `${s.title} — ${s.summary.slice(0, 220)} [${idx + 1}]`,
        label: (!hasRealDate && s.label === 'Known' ? 'Assumed' : s.label) as ClaimLabel,
        isMajor: idx < 3,
        sourceName: s.sourceName,
        sourceType: s.sourceType,
        sourceUrl: s.sourceUrl || undefined,
      };
    })
  );

  const fallbackSellerWins = [
    ...(Array.isArray(sellerProfile.wins) ? (sellerProfile.wins as Array<Record<string, unknown>>) : []),
    ...(Array.isArray(sellerProfile.customerWins) ? (sellerProfile.customerWins as Array<Record<string, unknown>>) : []),
  ].filter(
    (w) =>
      w &&
      typeof w === 'object' &&
      (String(w.customer || '').trim().length > 0 || String(w.outcome || '').trim().length > 0)
  );
  const firstFallbackWin = fallbackSellerWins[0] || null;
  const fallbackProofPoint = firstFallbackWin
    ? (() => {
        const perm = String(firstFallbackWin.permission || '').trim();
        const custName =
          perm === 'Anonymised' || !String(firstFallbackWin.customer || '').trim()
            ? `a peer ${industry} organisation`
            : String(firstFallbackWin.customer).trim();
        const outcome = String(firstFallbackWin.outcome || '').trim();
        return {
          template: `${custName} partnered with ${sellerName}${outcome ? ` and achieved ==${outcome}==` : ''}.`,
          permissionNote:
            perm === 'Public'
              ? 'Customer win marked Public in Workspace Setup.'
              : perm === 'Named in meeting'
                ? 'Customer win marked "Named in meeting" — do not circulate in written materials without permission.'
                : 'Anonymised customer win from Workspace Setup — use customer name only with explicit permission.',
          label: 'Seller says' as ClaimLabel,
        };
      })()
    : {
        template: '',
        permissionNote: 'Add one customer win in Workspace Setup to include a tailored proof point in this brief.',
        label: 'Seller says' as ClaimLabel,
      };

  return {
    accountId,
    generatedAt: today,
    rechecked24h: true,
    sourceCount: validatedSignals.length,
    liveExaEnriched,
    exaResearchMode,
    companyCheck: {
      matchedEntity: `${companyName} (${domain})`,
      parentGroup: isGenericRegion ? 'Operating Entity' : region.includes('KSA') ? 'KSA Operating Entity' : `${region} Operating Entity`,
      excludedNamesakes: [
        isGenericRegion
          ? 'Unrelated similarly named holding affiliates or entities'
          : `Unrelated non-${region} subsidiaries or similarly named holding affiliates`,
      ],
    },
    factYouCouldNotHaveKnown,
    youLeaveWith,
    disclaimerNote: `Built from public sources on ${today}. Meeting date, place, and length are assumed until you confirm them. ${companyName} has not reviewed this brief.`,
    meetingBridge,
    intakeGaps,
    sixtySecondCard: {
      who: repAttendees
        ? `==${repAttendees}== (${personaTitle}) at ${companyName}. Confirm current title and reporting line into the CIO/Executive Committee.`
        : `==${personaTitle}== at ${companyName} (${region}). Senior technology & delivery leader balancing modernisation speed with governance.`,
      whoLabel: (repAttendees ? 'Known' : 'Assumed') as ClaimLabel,
      dealTypeSummary: dealTypeLabel,
      yourView: top
        ? `==Act during active design, not after lock-in.== ${top.title} signals active transformation — the window to shape architecture and avoid custom sprawl is ==right now==.`
        : `==Simplify before adding.== Position ${sellerName} (${sellerServices.slice(0, 75)}) as the layer that retires manual friction while keeping core platforms standard.`,
      askThem: `"${killerQuestion}"`,
      leaveWith: youLeaveWith,
      goldenRule: `Never pitch ${sellerName} as ==one more tool==. Tie every capability to what it lets ${companyName} ==simplify, retire, or accelerate== with minimal effort on internal teams.`,
      whyNow: repKnown
        ? repKnown
        : top
          ? top.title
          : `${companyName} scaling regulated ==${industry.toLowerCase()} modernisation== ${regionPhrase}`,
      whyNowLabel: repKnown
        ? validateClaimLabel('Known', undefined, 'Rep context')
        : top
          ? validateClaimLabel(top.label, top.sourceUrl, top.sourceType)
          : ('Assumed' as ClaimLabel),
      whyNowSource: repKnown
        ? 'Rep context (Pre-research intake)'
        : top
          ? `${top.sourceName} (${top.publishedDate || 'Undated'})`
          : domain,
      whyNowSourceUrl: top?.sourceUrl || undefined,
      stakeholderFocus: repAttendees
        ? `${personaTitle} (${repAttendees}) balancing delivery speed with operational control`
        : `${personaTitle} balancing delivery speed with operational control`,
      commercialAngle:
        repIntake?.buyerStage === 'replacing_system'
          ? `Position ${sellerName} as a ==zero-downtime replacement path== tied to board-visible cost, speed, and governance outcomes.`
          : `Position ${sellerName} cleanly alongside existing platforms, tied to ==board-visible cost, speed, and operational outcomes==.`,
      timingActBy: repMeetingGoal || String(account.actByLine || 'Engage before next quarterly architecture freeze'),
    },
    meetingObjectives: [
      {
        title: 'Build rapport and trust',
        detail: `Show you did your homework on ${companyName} and ==${personaTitle}==. Ask about their priorities before mentioning ${sellerName}, and listen more than you talk.`,
        label: 'Seller says' as ClaimLabel,
        jumpTarget: 'brief-m2',
        jumpLabel: 'Who they are →',
      },
      {
        title: 'Bring a sharp point of view',
        detail: `Offer one clear hypothesis they can correct: ==design-stage choices determine whether core systems stay standard== or accumulate costly manual workarounds.`,
        label: 'Hypothesis' as ClaimLabel,
        jumpTarget: 'brief-m5',
        jumpLabel: 'How we got there →',
      },
      {
        title: 'Earn the second meeting with proof',
        detail: `Share one 60-second peer story with a concrete result, then close for a ==working session with the programme design lead==.`,
        label: 'Seller says' as ClaimLabel,
        jumpTarget: 'brief-m1-proof',
        jumpLabel: 'Your proof point →',
      },
    ],
    meetingPlan: {
      shortCallRule: 'If they give you 20 minutes instead of 45, keep the opener, questions 1 & 2, and the close.',
      blocks: [
        { window: '0–5 min', phase: 'Rapport', goal: 'They relax and see you did your homework.', guidance: 'Use one specific rapport hook, state why you asked for the meeting in one line, and hand them the floor.' },
        { window: '5–20 min', phase: 'Their Priorities', goal: 'They talk, you listen and capture exact words.', guidance: 'Ask the opener and first two questions. Listen for ==a number==, ==a name==, and ==a pain==. Do not pitch yet.' },
        { window: '20–30 min', phase: 'Point of View & Proof', goal: 'Offer a view to correct, then back it with one short story.', guidance: 'Link back to their exact words, test your hypothesis, and tell one 60-second peer proof point if it resonates.' },
        { window: '30–40 min', phase: 'Questions & Objections', goal: 'Answer briefly, then hand the floor back.', guidance: 'Invite pushback ("What would you challenge in that?"). Note any technical unknowns and promise answers in writing.' },
        { window: '40–45 min', phase: 'Close', goal: 'Leave with a dated next step agreed out loud.', guidance: 'Summarise what you heard in 3 points, offer a 1-page follow-up view, and book the working session date.' },
      ],
    },
    rapportHooks: safeSignals.slice(0, 2).map((s) => ({
      text: `Reference ==${s.title}== (${s.sourceName}${s.publishedDate && !/^undated$/i.test(s.publishedDate) ? `, ${s.publishedDate}` : ''}) and ask what surprised their team most in execution.`,
      label: s.label,
      sourceName: s.sourceName,
      sourceUrl: s.sourceUrl || undefined,
    })),
    proofPoint: fallbackProofPoint,
    objections: [
      {
        objection: '"We are simplifying our estate, not adding another tool."',
        response: `Agree immediately. Ask ==which manual tools or legacy workarounds== a single layer would let them switch off, and refuse to propose anything that adds net complexity.`,
        label: 'Assumed' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        objection: '"Our existing platform / SI partner will handle that."',
        response: `Do not argue against their incumbent. Ask which workflows stay inside one system versus ==which cross multiple teams, approvals, and external partners== — that cross-boundary gap is where ${sellerName} earns its place.`,
        label: 'Hypothesis' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        objection: '"Software and delivery budgets are tight this year."',
        response: `Do not talk licence price per user. Anchor on ==what gets retired, engineering and audit hours saved, and measurable executive KPIs== before discussing commercial structure.`,
        label: 'Assumed' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        objection: '"Come back once our design / roadmap is finalised."',
        response: `==Design is the exact moment architecture gets locked.== Ask for one focused 45-minute session with the design lead on two priority processes before choices harden.`,
        label: 'Hypothesis' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        objection: '"That sits with the CIO / Executive Committee."',
        response: `Agree immediately and never go around them. Ask ==what the CIO needs to see== to back a scoped working session, and whether they would bring the CIO into meeting two.`,
        label: 'Assumed' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
    ],
    personProfile: {
      name: repAttendees || personaTitle,
      matchType: (repAttendees ? 'confirmed' : 'role_fallback') as 'confirmed' | 'suggested' | 'role_fallback',
      roleSubtitle: `${personaTitle}, ${companyName} · based in ${region}`,
      summary: `${repAttendees ? `${repAttendees} — ` : ''}${personaTitle} at ${companyName} (${region}).\n\nPublic career biography was limited in current sources — ==verify exact tenure, remit, and reporting line live== in the first five minutes.`,
      titleDiscrepancyNote: `Confirm exact current title and whether their remit spans core operations/ERP or digital and commercial platforms only.`,
      tenureHeading: 'AUTHORITY & TENURE CHECK',
      tenureWarning: `Confirm how long ==${repAttendees || personaTitle}== has held this seat and whether they report into the CIO or Executive Committee.\n\nDo not treat an internal sponsor as the final signer, and ==never go over their head==.`,
      trackRecord: `Technology and operational delivery leadership across enterprise platforms at ${companyName} — verify prior platform standardisations or separations live.`,
      publicVoice: `Limited recent conference panels or advisory boards surfaced in public sources — verify any recent keynote talks ahead of the meeting.`,
      careerTimeline: [
        {
          period: 'EARLIER CAREER',
          detail: `Prior enterprise technology or delivery leadership before ${companyName}. Exact dates not yet public.`,
          label: 'Gap' as ClaimLabel,
        },
        {
          period: 'CURRENT ROLE',
          detail: `Serving as ==${personaTitle}== at ${companyName} (${region}), balancing delivery speed with governance.`,
          label: (repAttendees ? 'Known' : 'Assumed') as ClaimLabel,
        },
      ],
      careerHighlights: [
        `EARLIER CAREER — Prior enterprise technology or delivery leadership before ${companyName}. Dates not public.`,
        `CURRENT ROLE — Inferred remit as ==${personaTitle}== overseeing technology/operations delivery at ${companyName}.`,
        `VERIFY LIVE — Confirm reporting line to the CIO/CEO and ownership of the active transformation workstream.`,
      ],
      inTheirOwnWordsCoaching: `Mirror their exact operational vocabulary from the first 10 minutes — lead with their stated priorities rather than a generic product pitch.`,
      traits: [
        { title: 'A simplifier', detail: 'Tests whether you remove complexity or add another dashboard.' },
        { title: 'Delivery minded', detail: 'Cares about what goes live, on what timeline, and with what team effort.' },
        { title: 'Architect at heart', detail: 'Reads architectural strengths and weak points quickly. Expect precise questions.' },
        { title: 'Seen many vendors', detail: 'Slide decks will not move them — one sharp, well-researched question will.' },
        { title: 'Governance conscious', detail: 'Balances delivery velocity with board-level security and compliance gates.' },
        { title: 'Reputation driven', detail: 'Values peer credibility and partners who do hands-on work instead of pitching.' },
      ],
    },
    yearTimelineHygieneCheck:
      flaggedSignals.length > 0
        ? `Sensitive signal(s) detected in public sources (${flaggedSignals.length}) — logged internally under Do Not Raise and excluded from all openers.`
        : `No public cyber incident, regulator action, or sudden technology leadership exit was found in the last 12 months.`,
    yearTimeline: sortedTimeline,
    fiveAnswers: [
      {
        question: '1. How does it make money?',
        answer: `${companyName} operates in ==${industry}== across ${region} (${domain}). ${top ? top.summary.slice(0, 180) : 'Confirm core revenue lines and digital share in discovery.'}`,
        label: top ? top.label : ('Assumed' as ClaimLabel),
        sourceName: top?.sourceName,
        sourceUrl: top?.sourceUrl || undefined,
      },
      {
        question: '2. How healthy is it?',
        answer: `Latest full-year revenue, operating profit, and margin disclosures were ==not confirmed in the current public snapshot== — verify funding priorities and capex headroom live.`,
        implication: 'Efficiency and margin-expansion mandates are what get operational programmes funded.',
        label: 'Gap' as ClaimLabel,
      },
      {
        question: '3. What do the leaders want?',
        answer: top
          ? `Public updates point toward ==${top.title}== and scalable execution across core markets.`
          : `Scalable modernisation, disciplined technology spend, and measurable operational ROI.`,
        label: top ? top.label : ('Assumed' as ClaimLabel),
        sourceName: top?.sourceName,
        sourceUrl: top?.sourceUrl || undefined,
      },
      {
        question: '4. What outside pressure applies?',
        answer: isGenericRegion
          ? `In-country regulatory mandates, cybersecurity/data-residency governance, and rising SaaS/delivery cost pressure.`
          : `Regulatory mandates in ==${region}==, cybersecurity/data-residency governance, and rising SaaS/delivery cost pressure.`,
        label: 'Assumed' as ClaimLabel,
      },
      {
        question: '5. Who owns the problem?',
        answer: `Target function is ==${personaTitle}==; confirm the Executive Committee budget holder (CIO/CFO) and day-to-day programme design lead live.`,
        label: 'Hypothesis' as ClaimLabel,
      },
    ],
    techEstate: {
      tiles: (installedList.length > 0 ? installedList : ['Core Enterprise Platform', 'Cloud & Data Infrastructure', 'IT Service & Operations', 'Security & Governance']).slice(0, 6).map((tool) => ({
        category: tool,
        detail: `Observed or inferred stack footprint at ${companyName} — confirm current rollout phase and customisation pain live.`,
        label: installedList.length > 0 ? ('Assumed' as ClaimLabel) : ('Gap' as ClaimLabel),
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      })),
      clearOutNote: `Every new supplier is asked to justify its place. Know what ==${sellerName}== can simplify or switch off before proposing net-new scope.`,
      whatItMeansForYou: `Position ==${sellerName}== as the standard layer that carries work across existing systems, not as a rival to their core platforms.`,
    },
    pointOfView: {
      whatTheyWant: `Measurable ==operational efficiency and faster delivery== across ${companyName}'s ${region} operations without adding complexity.`,
      whatNumbersAllow: `Disciplined technology capex/opex — ==anything new must switch something off, prove clear ROI, and contain delivery risk==.`,
      whereYouFit: `${sellerName} delivers ==${sellerServices.slice(0, 160)}== with a fast, low-risk path to measurable outcomes.`,
      thesis: `Core modernisation only stays clean if ${companyName} decides ==during design== where cross-team exceptions and governance live.\n\nOnce build starts, local workarounds harden into costly customisations that are slow to unwind.`,
      testQuestion: `"${killerQuestion}"`,
      fallbackPivot: `If they say that area is already handled, ask what worries them most about delivering their top ==${currentYear}/${nextYearShort} programme== on time without blowing licence costs, and follow that thread.`,
      mappingCue: `Bring row 1 to the meeting. Keep rows 2 and 3 in reserve for when they open the door.`,
    },
    decisionMakers: [
      {
        name: repAttendees || personaTitle,
        title: `${personaTitle} · In the meeting`,
        statusNote: 'In the meeting' as string | undefined,
        tier: 'meeting' as 'above' | 'meeting' | 'beside' | 'under' | undefined,
        badgeTag: 'IN THE ROOM' as string | undefined,
        roleInDecision: 'Senior influencer and likely internal sponsor. Shapes platform choices and delivery; confirm whether they hold final budget signature.',
        label: (repAttendees ? 'Known' : 'Assumed') as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        name: 'Chief Information Officer / CTO',
        title: 'Executive Committee · Name to confirm',
        statusNote: 'Executive Committee · Name to confirm' as string | undefined,
        tier: 'beside' as 'above' | 'meeting' | 'beside' | 'under' | undefined,
        badgeTag: 'INFLUENCER' as string | undefined,
        roleInDecision: 'Owns technology strategy, architecture roadmap, and multi-year platform expansion sign-off.',
        label: 'Gap' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        name: 'Chief Financial Officer',
        title: 'Commercial Gate · Name to confirm',
        statusNote: 'Name to confirm' as string | undefined,
        tier: 'above' as 'above' | 'meeting' | 'beside' | 'under' | undefined,
        badgeTag: 'LIKELY SIGNS' as string | undefined,
        roleInDecision: 'Guards subscription cost growth and technology capex. Expects clear retirement or efficiency ROI.',
        label: 'Assumed' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        name: 'Chief Executive Officer',
        title: 'Executive Committee · Name to confirm',
        statusNote: 'Name to confirm' as string | undefined,
        tier: 'above' as 'above' | 'meeting' | 'beside' | 'under' | undefined,
        badgeTag: 'SETS THE AGENDA' as string | undefined,
        roleInDecision: 'Sets top-line growth and margin goals. Unlikely to join meeting one, but every business case is judged against their targets.',
        label: 'Assumed' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
      {
        name: 'Lead of Core Transformation Programme',
        title: 'Process & Architecture Design · Name to confirm',
        statusNote: 'Name to confirm' as string | undefined,
        tier: 'under' as 'above' | 'meeting' | 'beside' | 'under' | undefined,
        badgeTag: 'INFLUENCER' as string | undefined,
        roleInDecision: 'Owns day-to-day process design ahead of major platform build. The person your point of view matters to most.',
        label: 'Hypothesis' as ClaimLabel,
        sourceName: undefined as string | undefined,
        sourceUrl: undefined as string | undefined,
      },
    ],
    whoElseToReach: [
      { role: 'Transformation / Process Design Lead', reason: 'Design decisions are being made now. One hour with this owner on 2–3 priority workflows is your best next step.', label: 'Hypothesis' },
      { role: 'CIO / Executive Sponsor', reason: 'Ask your meeting contact what the CIO needs to see and whether they will join the next session. Never go over their head.', label: 'Assumed' },
      { role: 'Head of Shared Services / Operations', reason: 'Natural second use case where cross-team requests hit finance, orders, and IT simultaneously.', label: 'Hypothesis' },
      { role: 'Head of Information Security / CISO', reason: 'Cyber and governance are top board risks — early alignment prevents late procurement stalls.', label: 'Assumed' },
    ],
    whoElseToReachReferralAsk: `"Who leads day-to-day process or architecture design for this programme, and would you introduce me?"`,
    postMeetingCheck: {
      painPrompt: `What worried ==${personaTitle}== most in their exact words? Capture a concrete number (systems, hours, markets, or go-live dates).`,
      budgetPrompt: `Who owns budget and signs: ${personaTitle}, the CIO, the programme budget, or finance?`,
      timingPrompt: `When does the next fiscal planning or design freeze land? Miss the planning round and the architecture locks.`,
      timingLabel: 'Assumed' as ClaimLabel,
      pursueCriteria: 'All three answered. Book the working session and bring your solution lead.',
      nurtureCriteria: 'Real pain confirmed, but ownership sits elsewhere. Send the 1-page view and ask for the introduction.',
      dropCriteria: 'No urgent gap or priority confirmed. Protect the relationship and revisit at renewal.',
    },
    sourcesDirectory,
    sayThisThenAskThis: [
      {
        id: 'st-1',
        sayThis: top
          ? `We saw the public update from ${top.sourceName} regarding "${top.title.slice(0, 88)}".`
          : `Across peer enterprises in ${region}, leadership teams are tightening modernisation governance without slowing delivery.`,
        thenAsk: killerQuestion,
        label: top ? top.label : ('Assumed' as ClaimLabel),
      },
      {
        id: 'st-2',
        sayThis:
          'Most executives we meet do not want another tool—they want to simplify what they already run and prove clear value fast.',
        thenAsk:
          'If you could remove one manual bottleneck or legacy headache before your next steering committee, which one would come first?',
        label: 'Hypothesis' as ClaimLabel,
      },
    ],
    personaDoAndDoNot: {
      personaTitle: repAttendees ? `${personaTitle} · ${repAttendees}` : personaTitle,
      dos: [
        `Open with a ==hypothesis they can correct== rather than a corporate slide deck.`,
        `Tie every point to something ${companyName} can ==simplify, switch off, or accelerate==.`,
        'Be exact about internal team effort and propose a clear, risk-contained first milestone with explicit exit criteria.',
      ],
      doNots: [
        ...(repAvoid ? [`Rep intake guardrail: Avoid raising "${repAvoid}" in this meeting.`] : []),
        'Never mention flagged incidents, regulatory fines, or workforce cuts in openers.',
        'Do not lead with AI buzzwords without numbers or pitch a generic platform tour.',
        'Never go over their head to the CIO/CEO or cite LinkedIn/contact databases as evidence.',
      ],
      beforeYouGoInVerify: [
        `Confirm ${repAttendees || personaTitle} is still in role, their exact current title, and reporting line.`,
        `Check whether ${companyName} already owns anything from ${sellerName} or works with a key SI partner.`,
      ],
      doNotRaise: [
        ...(flaggedSignals.length > 0
          ? flaggedSignals.slice(0, 2).map((s) => `${s.title} — sensitive signal, do not use as a hook.`)
          : []),
        ...(repAvoid ? [repAvoid] : []),
        'Pricing or multi-year licence figures before scope and retirement value are agreed.',
      ],
    },
    mappingRows: [
      {
        companyGoal: top ? `==${top.title}==` : `Accelerate compliant digital & operational modernisation ${regionPhrase}`,
        goalLabel: top ? top.label : ('Assumed' as ClaimLabel),
        personaPriority: `${personaTitle}: deliver board-visible modernisation with less custom build`,
        likelyProblem: 'Manual cross-team exceptions and fragmented tooling recreate legacy complexity',
        whereYouFit: `${sellerName} provides a clean, standard layer (${sellerServices.slice(0, 90)}) that cuts manual friction`,
        questionToTest: killerQuestion,
      },
      {
        companyGoal: `Keep technology spend disciplined while meeting ==${region} regulatory & security standards==`,
        goalLabel: 'Assumed' as ClaimLabel,
        personaPriority: 'Pass InfoSec and board reviews without multi-quarter delays or licence bloat',
        likelyProblem: 'Point tools add subscription cost without retiring existing applications',
        whereYouFit: 'Consolidates workflows with clear retirement and compliance auditability',
        questionToTest: 'What are your non-negotiable residency, security, or cost-offset gates for any new programme?',
      },
      {
        companyGoal: 'Prove fast executive ROI before the next fiscal planning lock',
        goalLabel: 'Hypothesis' as ClaimLabel,
        personaPriority: 'Show measurable business outcomes to the CFO / steering committee',
        likelyProblem: 'Long, open-ended platform pitches stall at Economic Buyer approval',
        whereYouFit: 'Focused first-phase delivery on 2–3 priority workflows with pre-agreed executive KPIs',
        questionToTest: 'Which single KPI would make an initial phase an obvious win for your steering committee?',
      },
    ],
    alternatives: [
      {
        name: competitors[0] || 'Incumbent Enterprise Suite',
        type: 'Incumbent Vendor',
        whyThem: 'Already on approved vendor list with broad portfolio footprint.',
        whereYouWin: 'Faster deployment, lower customisation debt, and cleaner cross-system orchestration.',
        whereAtRisk: 'Bundled ELA discounting during annual renewal.',
        label: 'Assumed' as ClaimLabel,
      },
      {
        name: competitors[1] || 'Internal Custom Build / Status Quo',
        type: 'Status Quo',
        whyThem: 'Zero immediate software procurement friction.',
        whereYouWin: 'Eliminates recurring manual burden and executive delivery risk.',
        whereAtRisk: 'If pain is not tied to an upcoming board, audit, or go-live deadline.',
        label: 'Hypothesis' as ClaimLabel,
      },
    ],
    searchedNotFound: [
      `Exact unallocated budget envelope for ${companyName}'s current fiscal cycle (not publicly disclosed).`,
      'Named internal lead of the active transformation / process design programme.',
      'Named Head of Shared Services and Head of Information Security (not found in current public sources).',
      `Public ${sellerName} customer case study matching ${companyName}'s exact sub-sector (none invented).`,
    ],
    sections: [
      {
        id: 'sec-1',
        number: 1,
        title: '01 Your objective for this meeting',
        summary: 'Three objectives for meeting one and the exact exit goal you leave with.',
        claims: [
          ...repClaim,
          makeClaim({
            id: 'c1-1',
            text: `Primary goal is ==not to sell in meeting one== — earn a working session with the process/architecture design lead and confirm who owns budget.`,
            label: 'Seller says',
            sourceName: 'WhyLine Meeting Playbook',
            sourceType: 'Rep context',
            sourceDate: today,
          }),
          makeClaim({
            id: 'c1-2',
            text: `You leave with: ${youLeaveWith}`,
            label: 'Seller says',
            sourceName: 'WhyLine Meeting Playbook',
            sourceType: 'Rep context',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-2',
        number: 2,
        title: '02 Running the meeting',
        summary: '45-minute 5-block plan, 20-minute cut rule, rapport hooks, opener, ordered questions, proof point, and objection counters.',
        claims: [
          ...safeSignals.slice(0, 1).map((s) =>
            makeClaim({
              id: 'c2-1',
              text: `Best public opener hook: ==${s.title}== — ask how they are handling execution friction before mentioning ${sellerName}.`,
              label: s.label,
              sourceName: s.sourceName,
              sourceType: s.sourceType,
              sourceUrl: s.sourceUrl,
              sourceDate: s.publishedDate,
            })
          ),
          makeClaim({
            id: 'c2-2',
            text: `20-minute cut rule: keep the opener, questions 1 & 2, and the close.`,
            label: 'Seller says',
            sourceName: 'WhyLine Meeting Playbook',
            sourceType: 'Rep context',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-3',
        number: 3,
        title: '03 The person you are meeting',
        summary: `Pedigree, career timeline, tenure context, likely persona traits, and how to treat ${personaTitle}.`,
        claims: [
          makeClaim({
            id: 'c3-1',
            text: `Meeting ==${repAttendees || personaTitle}== at ${companyName}. Confirm current title, remit, and reporting line live before pitching.`,
            label: repAttendees ? 'Known' : 'Assumed',
            sourceName: repAttendees ? 'Pre-Research Rep Intake' : domain,
            sourceType: repAttendees ? 'Rep context' : 'Company release',
            sourceDate: today,
          }),
          makeClaim({
            id: 'c3-2',
            text: `Lead with a ==concise hypothesis they can correct==; tie every idea to simplifying their estate rather than adding another tool.`,
            label: 'Assumed',
            sourceName: 'Executive Persona Playbook',
            sourceType: 'Industry data',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-4',
        number: 4,
        title: '04 What happened this year',
        summary: 'Negative-signal check and reverse-chronological dated company news timeline from the last 12 months.',
        claims: validatedSignals.slice(0, 6).map((s, i) =>
          makeClaim({
            id: `c4-${i + 1}`,
            text: `==${s.title}== (${s.publishedDate}): ${s.summary}`,
            label: s.label,
            sourceName: s.sourceName,
            sourceType: s.sourceType,
            sourceUrl: s.sourceUrl,
            sourceDate: s.publishedDate,
            moreDetail: s.doNotMention ? s.doNotMentionReason : undefined,
          })
        ),
      },
      {
        id: 'sec-5',
        number: 5,
        title: '05 The account in five answers',
        summary: 'Company check, five executive answers on business health & mandate, and public technology estate.',
        claims: [
          makeClaim({
            id: 'c5-1',
            text: `${companyName} operates in ==${industry}== across ==${region}==. Observed stack indicators: ${
              installedList.length > 0 ? `==${installedList.join(', ')}==` : `Hybrid enterprise stack inferred from ${domain}`
            }.`,
            label: 'Assumed',
            sourceName: domain,
            sourceType: 'Company release',
            sourceDate: today,
          }),
          makeClaim({
            id: 'c5-2',
            text: `Exact margin gap, IT capex envelope, and ERP/core renewal window require ==Live Deep Search== or buyer verification.`,
            label: 'Gap',
          }),
        ],
      },
      {
        id: 'sec-6',
        number: 6,
        title: '06 Our point of view',
        summary: 'Where leadership goals, financial constraints, and your offering intersect — plus 3-row CEO-to-question map.',
        claims: [
          makeClaim({
            id: 'c6-1',
            text: `Point of view: ==deciding now where cross-system exceptions and governance live== keeps core platforms standard and prevents costly custom build.`,
            label: 'Hypothesis',
          }),
          makeClaim({
            id: 'c6-2',
            text: `Test it live: "${killerQuestion}"`,
            label: 'Hypothesis',
          }),
        ],
      },
      {
        id: 'sec-7',
        number: 7,
        title: '07 Who decides',
        summary: 'Buying committee individuals to meet & contact, ordered outreach path, referral ask, and competitive alternatives.',
        claims: [
          makeClaim({
            id: 'c7-1',
            text: `Keep ==${repAttendees || personaTitle}== as your sponsor and never go around them; earn warm introductions to the programme lead and CIO/CFO.`,
            label: 'Assumed',
            sourceName: 'Enterprise Buying Committee Pattern',
            sourceType: 'Industry data',
            sourceDate: today,
          }),
          makeClaim({
            id: 'c7-2',
            text: `Primary alternatives to anticipate: ==${competitors.join(', ')}== or internal custom workarounds.`,
            label: 'Assumed',
            sourceName: 'Seller Competitive Profile',
            sourceType: 'Rep context',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-8',
        number: 8,
        title: '08 After the meeting: is there a deal?',
        summary: 'Three post-call deal-check questions deciding Pursue, Nurture, or Drop — plus searched-and-not-found log.',
        claims: [
          makeClaim({
            id: 'c8-1',
            text: `Verify three facts post-call: ==(1) The pain in their exact words==, ==(2) Who owns budget and signs==, and ==(3) When the planning/design window locks==.`,
            label: 'Seller says',
            sourceName: 'WhyLine Deal Check',
            sourceType: 'Rep context',
            sourceDate: today,
          }),
          makeClaim({
            id: 'c8-2',
            text: 'Paper process stages, InfoSec sign-off lead time, and exact renewal dates remain unverified until discovery.',
            label: 'Gap',
          }),
        ],
      },
    ],
  };
}

function buildBriefFromExaStructuredOutput(
  structured: Record<string, string>,
  fallbackBrief: ReturnType<typeof buildDeterministicBrief>,
  numberedSourcesDirectory: Array<{
    number: number;
    title: string;
    sourceName: string;
    sourceType: SourceType;
    publishedDate: string;
    url: string;
    doNotMention: boolean;
    snippet: string;
  }>,
  publicSourcesDirectory: Array<{
    number: number;
    title: string;
    sourceName: string;
    sourceType: SourceType;
    publishedDate: string;
    url: string;
  }>,
  today: string,
  companyName: string,
  sellerName: string,
  repIntake?: RepContextIntakeInput
) {
  const cleanLine = (raw: string): string =>
    raw
      .replace(/^\s*[-*•]\s*/, '')
      .replace(/^\s*\*\*/, '')
      .trim();

  const extractSingle = (block: string | undefined, key: string): string => {
    if (!block) return '';
    const lines = block.split(/\r?\n/);
    const keyRegex = new RegExp(`^\\s*(?:[-*•]\\s*)?(?:\\*\\*)?${key}(?:\\*\\*)?\\s*::?\\s*(.*)$`, 'i');
    const anyKeyRegex = /^\s*(?:[-*•]\s*)?(?:\*\*)?[A-Z][A-Z0-9_]{2,}(?:\*\*)?\s*::/;
    const collected: string[] = [];
    let capturing = false;
    for (const line of lines) {
      const m = keyRegex.exec(line);
      if (m) {
        capturing = true;
        if (m[1]?.trim()) collected.push(m[1].trim());
        continue;
      }
      if (capturing) {
        if (anyKeyRegex.test(line)) break;
        const trimmed = line.trim();
        if (trimmed) collected.push(trimmed);
      }
    }
    return collected.join('\n\n').trim();
  };

  const extractMany = (block: string | undefined, key: string): string[] => {
    if (!block) return [];
    const lines = block.split(/\r?\n/);
    const keyRegex = new RegExp(`^\\s*(?:[-*•]\\s*)?(?:\\d+\\.\\s*)?(?:\\*\\*)?${key}(?:\\*\\*)?\\s*::?\\s*(.+)$`, 'i');
    const items: string[] = [];
    for (const line of lines) {
      const m = keyRegex.exec(line);
      if (m && m[1]?.trim()) {
        items.push(cleanLine(m[1].trim()));
      }
    }
    return items;
  };

  const splitCols = (line: string): string[] =>
    line
      .split(/\s*\|\|\s*/)
      .map((c) => c.trim())
      .filter(Boolean);

  const safeSignals = numberedSourcesDirectory.filter((s) => !s.doNotMention);
  const findSource = (text: string, hintName?: string) => {
    const numMatch = /\[(\d+)\]/.exec(text);
    if (numMatch) {
      const idx = Number(numMatch[1]);
      const byNum = numberedSourcesDirectory.find((s) => s.number === idx);
      if (byNum && !byNum.doNotMention) return byNum;
    }
    if (hintName) {
      const lowerHint = hintName.toLowerCase();
      const byHint = safeSignals.find(
        (s) => s.sourceName.toLowerCase().includes(lowerHint) || s.title.toLowerCase().includes(lowerHint)
      );
      if (byHint) return byHint;
    }
    return safeSignals[0];
  };

  const safeText = (val: string, fallback: string, scrubDnm = false): string => {
    const cleaned = val.trim();
    if (!cleaned) return fallback;
    if (scrubDnm && detectDoNotMention(cleaned).flagged) return fallback;
    return cleaned;
  };

  const s60 = structured.sixtySecondBrief || '';
  const sScript = structured.meetingScript || '';
  const sPerson = structured.personAndPersona || '';
  const sNews = structured.newsTimeline || '';
  const sFive = structured.fiveAnswers || '';
  const sTech = structured.techEstate || '';
  const sPov = structured.pointOfViewAndMap || '';
  const sComm = structured.buyingCommittee || '';
  const sPost = structured.postMeetingAndGaps || '';

  // 60-Second Card & Entity Check
  const rawWhyNow = safeText(extractSingle(s60, 'WHY_NOW'), fallbackBrief.sixtySecondCard.whyNow, true);
  const whyNowSrc = findSource(rawWhyNow);
  const rawFact = safeText(extractSingle(s60, 'FACT_YOU_COULD_NOT_HAVE_KNOWN'), '', true);
  const factSrc = rawFact ? findSource(rawFact) : undefined;
  const rawEntity = extractSingle(s60, 'ENTITY_CHECK');

  const sixtySecondCard = {
    ...fallbackBrief.sixtySecondCard,
    who: safeText(extractSingle(s60, 'WHO'), fallbackBrief.sixtySecondCard.who, true),
    whoLabel: (safeSignals.length > 0 ? 'Known' : 'Assumed') as ClaimLabel,
    dealTypeSummary: safeText(extractSingle(s60, 'DEAL_TYPE'), fallbackBrief.sixtySecondCard.dealTypeSummary, true),
    yourView: safeText(extractSingle(s60, 'YOUR_VIEW'), fallbackBrief.sixtySecondCard.yourView, true),
    askThem: safeText(extractSingle(s60, 'ASK_THEM'), fallbackBrief.sixtySecondCard.askThem, true),
    leaveWith: safeText(extractSingle(s60, 'LEAVE_WITH'), fallbackBrief.sixtySecondCard.leaveWith, true),
    goldenRule: safeText(extractSingle(s60, 'GOLDEN_RULE'), fallbackBrief.sixtySecondCard.goldenRule, true),
    whyNow: rawWhyNow,
    whyNowLabel: validateClaimLabel(whyNowSrc ? 'Known' : 'Assumed', whyNowSrc?.url, whyNowSrc?.sourceType),
    whyNowSource: whyNowSrc?.sourceName || fallbackBrief.sixtySecondCard.whyNowSource,
    whyNowSourceUrl: whyNowSrc?.url || fallbackBrief.sixtySecondCard.whyNowSourceUrl,
    whyNowSourceType: whyNowSrc?.sourceType || ('Major news' as SourceType),
  };

  const factYouCouldNotHaveKnown = rawFact
    ? {
        text: rawFact,
        label: validateClaimLabel(factSrc ? 'Known' : 'Assumed', factSrc?.url, factSrc?.sourceType),
        sourceName: factSrc?.sourceName || fallbackBrief.factYouCouldNotHaveKnown.sourceName,
        sourceType: factSrc?.sourceType || fallbackBrief.factYouCouldNotHaveKnown.sourceType,
        sourceUrl: factSrc?.url,
      }
    : fallbackBrief.factYouCouldNotHaveKnown;

  const youLeaveWith = safeText(extractSingle(s60, 'LEAVE_WITH'), fallbackBrief.youLeaveWith, true);

  // Script: Rapport, Open, 5 Questions, Proof, Objections, Close
  const rawRapport = extractMany(sScript, 'RAPPORT')
    .filter((t) => !detectDoNotMention(t).flagged)
    .slice(0, 3);
  const rapportHooks =
    rawRapport.length > 0
      ? rawRapport.map((text) => {
          const src = findSource(text);
          return {
            text,
            label: validateClaimLabel(src ? 'Known' : 'Assumed', src?.url, src?.sourceType),
            sourceName: src?.sourceName,
            sourceUrl: src?.url,
          };
        })
      : fallbackBrief.rapportHooks;

  const rawQuestions = extractMany(sScript, 'QUESTION')
    .filter((q) => !detectDoNotMention(q).flagged)
    .slice(0, 5);
  const meetingBridge = {
    openWith: safeText(extractSingle(sScript, 'OPEN_WITH'), fallbackBrief.meetingBridge.openWith, true),
    openWithLabel: (safeSignals.length > 0 ? 'Known' : 'Assumed') as ClaimLabel,
    questions:
      rawQuestions.length >= 3
        ? rawQuestions
        : [...rawQuestions, ...fallbackBrief.meetingBridge.questions].slice(0, 5),
    questionLabels: ['Known', 'Assumed', 'Hypothesis', 'Hypothesis', 'Hypothesis'] as ClaimLabel[],
    closeWith: safeText(extractSingle(sScript, 'CLOSE_WITH'), fallbackBrief.meetingBridge.closeWith, true),
  };

  const rawProofText = extractSingle(sScript, 'PROOF_POINT');
  const cleanedExaProof = rawProofText && !hasBracketPlaceholders(rawProofText) ? rawProofText.trim() : '';
  const proofPoint = cleanedExaProof
    ? {
        ...fallbackBrief.proofPoint,
        publicExample: cleanedExaProof,
        label: 'Known' as ClaimLabel,
      }
    : fallbackBrief.proofPoint;

  const rawObjections = extractMany(sScript, 'OBJECTION')
    .map((line) => {
      const [obj, resp] = splitCols(line);
      if (!obj || !resp) return null;
      const src = findSource(resp);
      return {
        objection: obj.startsWith('"') ? obj : `"${obj}"`,
        response: resp,
        label: validateClaimLabel(src ? 'Known' : 'Assumed', src?.url, src?.sourceType),
        sourceName: src?.sourceName,
        sourceUrl: src?.url,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 7);
  const objections = rawObjections.length >= 2 ? rawObjections : fallbackBrief.objections;

  // Person Profile & Persona Do / Do Not
  const careerTimeline = extractMany(sPerson, 'CAREER')
    .map((line) => {
      const [period, detail] = splitCols(line);
      if (!period || !detail) return null;
      const src = findSource(detail);
      return {
        period,
        detail,
        label: validateClaimLabel(src ? 'Known' : 'Assumed', src?.url, src?.sourceType),
        sourceName: src?.sourceName,
        sourceUrl: src?.url,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 6);

  const traits = extractMany(sPerson, 'TRAIT')
    .map((line) => {
      const [title, detail] = splitCols(line);
      return title && detail ? { title, detail } : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 6);

  const rawQuote = extractSingle(sPerson, 'QUOTE');
  const exaPersonName = safeText(extractSingle(sPerson, 'NAME'), fallbackBrief.personProfile.name);
  const exaHasConfirmedAttendee = Boolean(repIntake?.attendees && repIntake.attendees.trim());
  const exaPersonMatchType = resolvePersonMatchType(
    undefined,
    exaPersonName,
    exaHasConfirmedAttendee,
    fallbackBrief.personaDoAndDoNot.personaTitle
  );
  const personProfile = {
    ...fallbackBrief.personProfile,
    name: exaPersonName,
    matchType: exaPersonMatchType,
    roleSubtitle: safeText(extractSingle(sPerson, 'ROLE_SUBTITLE'), fallbackBrief.personProfile.roleSubtitle),
    summary: safeText(extractSingle(sPerson, 'SUMMARY'), fallbackBrief.personProfile.summary),
    tenureHeading: safeText(extractSingle(sPerson, 'TENURE_HEADING'), fallbackBrief.personProfile.tenureHeading),
    tenureWarning: safeText(extractSingle(sPerson, 'TENURE_WARNING'), fallbackBrief.personProfile.tenureWarning),
    trackRecord: safeText(extractSingle(sPerson, 'TRACK_RECORD'), fallbackBrief.personProfile.trackRecord),
    publicVoice: safeText(extractSingle(sPerson, 'PUBLIC_VOICE'), fallbackBrief.personProfile.publicVoice),
    careerTimeline: careerTimeline.length > 0 ? careerTimeline : fallbackBrief.personProfile.careerTimeline,
    careerHighlights:
      careerTimeline.length > 0
        ? careerTimeline.map((c) => `${c.period} — ${c.detail}`)
        : fallbackBrief.personProfile.careerHighlights,
    inTheirOwnWords: rawQuote && !/^(none|n\/a|omit|not found)/i.test(rawQuote) ? rawQuote : undefined,
    inTheirOwnWordsSource: extractSingle(sPerson, 'QUOTE_SOURCE') || undefined,
    inTheirOwnWordsCoaching: safeText(
      extractSingle(sPerson, 'QUOTE_COACHING'),
      fallbackBrief.personProfile.inTheirOwnWordsCoaching
    ),
    traits: traits.length >= 3 ? traits : fallbackBrief.personProfile.traits,
  };

  const parsedDos = extractMany(sPerson, 'DO').slice(0, 5);
  const parsedDoNots = extractMany(sPerson, 'DO_NOT').slice(0, 5);
  const parsedVerify = extractMany(sPerson, 'VERIFY').slice(0, 5);
  const parsedDoNotRaise = extractMany(sPerson, 'DO_NOT_RAISE').slice(0, 5);
  const personaDoAndDoNot = {
    personaTitle: personProfile.name !== fallbackBrief.personProfile.name
      ? `${fallbackBrief.personaDoAndDoNot.personaTitle} · ${personProfile.name}`
      : fallbackBrief.personaDoAndDoNot.personaTitle,
    dos: parsedDos.length >= 2 ? parsedDos : fallbackBrief.personaDoAndDoNot.dos,
    doNots: parsedDoNots.length >= 2 ? parsedDoNots : fallbackBrief.personaDoAndDoNot.doNots,
    beforeYouGoInVerify:
      parsedVerify.length >= 2 ? parsedVerify : fallbackBrief.personaDoAndDoNot.beforeYouGoInVerify,
    doNotRaise:
      parsedDoNotRaise.length >= 1
        ? Array.from(new Set([...fallbackBrief.personaDoAndDoNot.doNotRaise.slice(0, 2), ...parsedDoNotRaise])).slice(0, 5)
        : fallbackBrief.personaDoAndDoNot.doNotRaise,
  };

  // News Timeline (reverse chronological)
  const yearTimelineHygieneCheck = safeText(
    extractSingle(sNews, 'HYGIENE'),
    fallbackBrief.yearTimelineHygieneCheck
  );
  const rawEvents = extractMany(sNews, 'EVENT')
    .map((line, idx) => {
      const cols = splitCols(line);
      if (cols.length < 2) return null;
      const [date, event, sourceHint, majorFlag] = cols;
      const src = findSource(event, sourceHint);
      const evDate = date && !/^undated$/i.test(date.trim()) ? date.trim() : 'Undated';
      const hasRealDate = evDate !== 'Undated';
      return {
        date: evDate,
        event,
        label: validateClaimLabel(src && hasRealDate ? 'Known' : 'Assumed', src?.url, src?.sourceType),
        isMajor: majorFlag ? /major/i.test(majorFlag) : idx < 3,
        sourceName: sourceHint || src?.sourceName || 'Public source',
        sourceType: src?.sourceType || ('Major news' as SourceType),
        sourceUrl: src?.url,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 7);
  const yearTimeline =
    rawEvents.length >= 2 ? sortTimelineReverseChronological(rawEvents) : fallbackBrief.yearTimeline;

  // Five Answers
  const rawFive = extractMany(sFive, 'ANSWER')
    .map((line) => {
      const [question, answer, implication] = splitCols(line);
      if (!question || !answer) return null;
      const src = findSource(answer);
      return {
        question,
        answer,
        implication: implication || undefined,
        implicationLabel: implication ? ('Assumed' as ClaimLabel) : undefined,
        label: validateClaimLabel(src ? 'Known' : 'Assumed', src?.url, src?.sourceType),
        sourceName: src?.sourceName,
        sourceUrl: src?.url,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 5);
  const fiveAnswers = rawFive.length >= 3 ? rawFive : fallbackBrief.fiveAnswers;

  // Tech Estate
  const rawTiles = extractMany(sTech, 'TILE')
    .map((line) => {
      const [category, detail] = splitCols(line);
      if (!category || !detail) return null;
      const src = findSource(detail);
      return {
        category,
        detail,
        label: validateClaimLabel(src ? 'Known' : 'Assumed', src?.url, src?.sourceType),
        sourceName: src?.sourceName,
        sourceUrl: src?.url,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 9);
  const techEstate = {
    tiles: rawTiles.length >= 2 ? rawTiles : fallbackBrief.techEstate.tiles,
    clearOutNote: safeText(extractSingle(sTech, 'CLEAR_OUT_NOTE'), fallbackBrief.techEstate.clearOutNote || ''),
    whatItMeansForYou: safeText(
      extractSingle(sTech, 'WHAT_IT_MEANS'),
      fallbackBrief.techEstate.whatItMeansForYou
    ),
  };

  // Point of View & 3-Row Map
  const pointOfView = {
    whatTheyWant: safeText(extractSingle(sPov, 'WHAT_THEY_WANT'), fallbackBrief.pointOfView.whatTheyWant),
    whatNumbersAllow: safeText(extractSingle(sPov, 'WHAT_NUMBERS_ALLOW'), fallbackBrief.pointOfView.whatNumbersAllow),
    whereYouFit: safeText(extractSingle(sPov, 'WHERE_YOU_FIT'), fallbackBrief.pointOfView.whereYouFit),
    thesis: safeText(extractSingle(sPov, 'THESIS'), fallbackBrief.pointOfView.thesis),
    testQuestion: safeText(extractSingle(sPov, 'TEST_QUESTION'), fallbackBrief.pointOfView.testQuestion),
    fallbackPivot: safeText(extractSingle(sPov, 'FALLBACK_PIVOT'), fallbackBrief.pointOfView.fallbackPivot),
    mappingCue: fallbackBrief.pointOfView.mappingCue,
  };

  const rawMapRows = extractMany(sPov, 'MAP_ROW')
    .map((line) => {
      const [companyGoal, personaPriority, likelyProblem, whereYouFit, questionToTest] = splitCols(line);
      if (!companyGoal || !whereYouFit) return null;
      return {
        companyGoal,
        goalLabel: (safeSignals.length > 0 ? 'Known' : 'Assumed') as ClaimLabel,
        personaPriority: personaPriority || 'Executive delivery & governance',
        personaPriorityLabel: 'Assumed' as ClaimLabel,
        likelyProblem: likelyProblem || 'Operational & scaling friction',
        likelyProblemLabel: 'Hypothesis' as ClaimLabel,
        whereYouFit,
        questionToTest: questionToTest || pointOfView.testQuestion,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 3);
  const mappingRows = rawMapRows.length >= 2 ? rawMapRows : fallbackBrief.mappingRows;

  // Buying Committee, Who Else to Reach, Alternatives
  const rawDeciders = extractMany(sComm, 'DECIDER')
    .map((line) => {
      const [name, title, statusNote, roleInDecision] = splitCols(line);
      if (!name || !title) return null;
      const src = findSource(`${name} ${roleInDecision || ''}`);
      const isPlaceholder = /confirm|unknown|tbd/i.test(name);
      return {
        name,
        title,
        statusNote: statusNote || undefined,
        tier: undefined as 'above' | 'meeting' | 'beside' | 'under' | undefined,
        badgeTag: undefined as string | undefined,
        roleInDecision: roleInDecision || 'Key stakeholder in platform evaluation and sign-off.',
        label: isPlaceholder
          ? ('Gap' as ClaimLabel)
          : validateClaimLabel(src ? 'Known' : 'Assumed', src?.url, src?.sourceType),
        sourceName: isPlaceholder ? undefined : src?.sourceName,
        sourceUrl: isPlaceholder ? undefined : src?.url,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 6);
  const decisionMakers = rawDeciders.length >= 2 ? rawDeciders : fallbackBrief.decisionMakers;

  const rawReach = extractMany(sComm, 'REACH')
    .map((line) => {
      const [role, reason] = splitCols(line);
      if (!role || !reason) return null;
      const src = findSource(`${role} ${reason}`);
      return {
        role,
        reason,
        label: validateClaimLabel(src ? 'Known' : 'Assumed', src?.url, src?.sourceType),
        sourceUrl: src?.url,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 5);
  const whoElseToReach = rawReach.length >= 2 ? rawReach : fallbackBrief.whoElseToReach;
  const whoElseToReachReferralAsk = safeText(
    extractSingle(sComm, 'REFERRAL_ASK'),
    fallbackBrief.whoElseToReachReferralAsk
  );

  const rawAlts = extractMany(sComm, 'ALT')
    .map((line) => {
      const [name, type, whyThem, whereYouWin, whereAtRisk] = splitCols(line);
      if (!name) return null;
      return {
        name,
        type: type || 'Competitor / Alternative',
        whyThem: whyThem || 'Existing enterprise presence.',
        whereYouWin: whereYouWin || 'Faster time-to-value and cleaner governance.',
        whereAtRisk: whereAtRisk || 'Incumbent bundling.',
        label: 'Assumed' as ClaimLabel,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .slice(0, 4);
  const alternatives = rawAlts.length >= 1 ? rawAlts : fallbackBrief.alternatives;

  // Post-Meeting Check & Searched Not Found
  const postMeetingCheck = {
    painPrompt: safeText(extractSingle(sPost, 'PAIN_PROMPT'), fallbackBrief.postMeetingCheck.painPrompt),
    budgetPrompt: safeText(extractSingle(sPost, 'BUDGET_PROMPT'), fallbackBrief.postMeetingCheck.budgetPrompt),
    timingPrompt: safeText(extractSingle(sPost, 'TIMING_PROMPT'), fallbackBrief.postMeetingCheck.timingPrompt),
    timingLabel: (safeSignals.length > 0 ? 'Known' : 'Assumed') as ClaimLabel,
    pursueCriteria: safeText(extractSingle(sPost, 'PURSUE'), fallbackBrief.postMeetingCheck.pursueCriteria),
    nurtureCriteria: safeText(extractSingle(sPost, 'NURTURE'), fallbackBrief.postMeetingCheck.nurtureCriteria),
    dropCriteria: safeText(extractSingle(sPost, 'DROP'), fallbackBrief.postMeetingCheck.dropCriteria),
  };

  const rawNotFound = extractMany(sPost, 'NOT_FOUND').slice(0, 6);
  const searchedNotFound = rawNotFound.length >= 2 ? rawNotFound : fallbackBrief.searchedNotFound;

  const companyCheck = rawEntity
    ? {
        matchedEntity: rawEntity,
        excludedNamesakes: fallbackBrief.companyCheck.excludedNamesakes,
      }
    : fallbackBrief.companyCheck;

  const sayThisThenAskThis = [
    {
      id: 'st-1',
      sayThis: meetingBridge.openWith,
      thenAsk: sixtySecondCard.askThem,
      label: meetingBridge.openWithLabel,
    },
    ...(rapportHooks[0]
      ? [
          {
            id: 'st-2',
            sayThis: rapportHooks[0].text,
            thenAsk: meetingBridge.questions[1] || fallbackBrief.sayThisThenAskThis[1]?.thenAsk || '',
            label: rapportHooks[0].label,
          },
        ]
      : fallbackBrief.sayThisThenAskThis.slice(1)),
  ];

  const derivedSections = fallbackBrief.sections.map((sec) => {
    if (sec.number === 1) {
      return {
        ...sec,
        claims: [
          ...(repIntake?.repKnownContext
            ? [
                {
                  id: 'c1-rep',
                  text: `Rep context: ==${repIntake.repKnownContext}==`,
                  label: 'Known' as ClaimLabel,
                  sourceName: 'Rep context',
                  sourceType: 'Rep context' as SourceType,
                  sourceDate: today,
                },
              ]
            : []),
          {
            id: 'c1-leave',
            text: `You leave with: ${youLeaveWith}`,
            label: 'Seller says' as ClaimLabel,
            sourceName: `${sellerName} Meeting Objective`,
            sourceType: 'Rep context' as SourceType,
            sourceDate: today,
          },
        ],
      };
    }
    if (sec.number === 3) {
      return {
        ...sec,
        claims: [
          {
            id: 'c3-1',
            text: `${personProfile.name} (${personProfile.roleSubtitle}): ${personProfile.summary}`,
            label: (safeSignals.length > 0 ? 'Known' : 'Assumed') as ClaimLabel,
            sourceName: safeSignals[0]?.sourceName || 'Public profile',
            sourceType: safeSignals[0]?.sourceType || ('Major news' as SourceType),
            sourceUrl: safeSignals[0]?.url,
            sourceDate: today,
          },
          {
            id: 'c3-2',
            text: personProfile.tenureWarning,
            label: 'Assumed' as ClaimLabel,
            sourceName: 'Executive Authority Check',
            sourceType: 'Industry data' as SourceType,
            sourceDate: today,
          },
        ],
      };
    }
    if (sec.number === 4) {
      return {
        ...sec,
        claims: yearTimeline.slice(0, 6).map((ev, i) => ({
          id: `c4-exa-${i + 1}`,
          text: `${ev.date} — ${ev.event}`,
          label: ev.label,
          sourceName: ev.sourceName || 'Public source',
          sourceType: ev.sourceType || ('Major news' as SourceType),
          sourceUrl: ev.sourceUrl,
          sourceDate: ev.date,
        })),
      };
    }
    if (sec.number === 5) {
      return {
        ...sec,
        claims: fiveAnswers.map((fa, i) => ({
          id: `c5-exa-${i + 1}`,
          text: `${fa.question} ${fa.answer}`,
          label: fa.label,
          sourceName: fa.sourceName || `${companyName} filing`,
          sourceType: 'Company release' as SourceType,
          sourceUrl: fa.sourceUrl,
          sourceDate: today,
        })),
      };
    }
    if (sec.number === 6) {
      return {
        ...sec,
        claims: [
          {
            id: 'c6-exa-1',
            text: pointOfView.thesis,
            label: 'Hypothesis' as ClaimLabel,
            sourceName: `${sellerName} POV`,
            sourceType: 'Rep context' as SourceType,
            sourceDate: today,
          },
          {
            id: 'c6-exa-2',
            text: `Test it live: ${pointOfView.testQuestion}`,
            label: 'Hypothesis' as ClaimLabel,
            sourceName: `${sellerName} POV`,
            sourceType: 'Rep context' as SourceType,
            sourceDate: today,
          },
        ],
      };
    }
    if (sec.number === 7) {
      return {
        ...sec,
        claims: decisionMakers.slice(0, 5).map((dm, i) => ({
          id: `c7-exa-${i + 1}`,
          text: `${dm.name} (${dm.title}): ${dm.roleInDecision}`,
          label: dm.label,
          sourceName: dm.sourceName || 'Leadership page',
          sourceType: 'Company release' as SourceType,
          sourceUrl: dm.sourceUrl,
          sourceDate: today,
        })),
      };
    }
    return sec;
  });

  return {
    ...fallbackBrief,
    generatedAt: new Date().toISOString(),
    liveExaEnriched: true,
    companyCheck,
    factYouCouldNotHaveKnown,
    youLeaveWith,
    sixtySecondCard,
    rapportHooks,
    meetingBridge,
    proofPoint,
    objections,
    personProfile,
    personaDoAndDoNot,
    yearTimelineHygieneCheck,
    yearTimeline,
    fiveAnswers,
    techEstate,
    pointOfView,
    mappingRows,
    decisionMakers,
    whoElseToReach,
    whoElseToReachReferralAsk,
    alternatives,
    postMeetingCheck,
    sayThisThenAskThis,
    searchedNotFound,
    sourcesDirectory: publicSourcesDirectory,
    sections: derivedSections,
  };
}

interface NumberedSourceForAudit {
  number: number;
  title: string;
  sourceName: string;
  sourceType: SourceType;
  publishedDate: string;
  url: string;
  doNotMention: boolean;
  snippet: string;
}

/**
 * Issue #3 & #15: Deterministic post-LLM metric/date consistency validator.
 * When a KPI tile, financial figure, timeline event, or brief claim references a year/period
 * (e.g., H1 2026, FY2025, 2026) alongside a citation [n] or sourceUrl whose source date/title/snippet
 * clearly belongs to an earlier year (e.g. 2022 or H1 2022 with no mention of 2026), block 'Known'
 * (downgrade to 'Hypothesis') and preserve/attach the source's own period.
 */
function enforceMetricDateConsistency<T extends Record<string, unknown>>(
  brief: T,
  numberedSources: NumberedSourceForAudit[]
): T {
  if (!brief || typeof brief !== 'object') return brief;
  const b = brief as Record<string, unknown>;

  const sourceByNum = new Map<number, NumberedSourceForAudit>();
  const sourceByUrl = new Map<string, NumberedSourceForAudit>();
  for (const s of numberedSources) {
    sourceByNum.set(s.number, s);
    if (s.url) sourceByUrl.set(normalizeUrlKey(s.url), s);
  }

  const extractYears = (text: string): number[] => {
    const years = new Set<number>();
    const fullMatches = text.matchAll(/\b(20(?:1\d|2\d|30))\b/g);
    for (const m of fullMatches) {
      const y = Number(m[1]);
      if (y >= 2015 && y <= 2030) years.add(y);
    }
    const shortFyMatches = text.matchAll(/\bFY\s*['’]?([12]\d)\b/gi);
    for (const m of shortFyMatches) {
      const y = 2000 + Number(m[1]);
      if (y >= 2015 && y <= 2030) years.add(y);
    }
    return Array.from(years).sort((a, b) => a - b);
  };

  const extractBestPeriodLabel = (src: NumberedSourceForAudit): string => {
    const combined = `${src.title} ${src.snippet}`;
    const periodMatch = combined.match(
      /\b((?:H[12]|Q[1-4]|9M|6M|FY)\s*20(?:1\d|2\d)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20(?:1\d|2\d))\b/i
    );
    if (periodMatch) return periodMatch[1].replace(/\s+/g, ' ');
    if (src.publishedDate && !/^undated$/i.test(src.publishedDate)) return src.publishedDate;
    const yrs = extractYears(combined);
    return yrs.length > 0 ? String(yrs[yrs.length - 1]) : 'Undated';
  };

  const getReferencedSources = (text: string, sourceUrl?: string): NumberedSourceForAudit[] => {
    const found: NumberedSourceForAudit[] = [];
    const seen = new Set<number>();
    const cites = text.matchAll(/\[(\d{1,2})\]/g);
    for (const m of cites) {
      const num = Number(m[1]);
      const src = sourceByNum.get(num);
      if (src && !seen.has(src.number)) {
        seen.add(src.number);
        found.push(src);
      }
    }
    if (sourceUrl) {
      const byUrl = sourceByUrl.get(normalizeUrlKey(sourceUrl));
      if (byUrl && !seen.has(byUrl.number)) {
        seen.add(byUrl.number);
        found.push(byUrl);
      }
    }
    return found;
  };

  const checkDateMismatch = (
    text: string,
    sourceUrl?: string,
    explicitDate?: string
  ): { mismatch: boolean; sourcePeriod: string; undatedOnly: boolean } => {
    const refs = getReferencedSources(text, sourceUrl);
    if (refs.length === 0) return { mismatch: false, sourcePeriod: '', undatedOnly: false };

    const allRefsUndated = refs.every((s) => !s.publishedDate || /^undated$/i.test(s.publishedDate));
    const claimedYears = extractYears(`${explicitDate || ''} ${text}`);
    if (claimedYears.length === 0) {
      return { mismatch: false, sourcePeriod: '', undatedOnly: allRefsUndated };
    }

    const claimedMaxYear = claimedYears[claimedYears.length - 1];
    const allSourceYears = new Set<number>();
    let bestPeriod = '';
    for (const src of refs) {
      const srcText = `${src.publishedDate} ${src.title} ${src.snippet}`;
      for (const y of extractYears(srcText)) allSourceYears.add(y);
      if (!bestPeriod) bestPeriod = extractBestPeriodLabel(src);
    }

    if (allSourceYears.size === 0) {
      return { mismatch: false, sourcePeriod: bestPeriod || 'Undated', undatedOnly: allRefsUndated };
    }

    const sourceYearsSorted = Array.from(allSourceYears).sort((a, b) => a - b);
    const sourceMaxYear = sourceYearsSorted[sourceYearsSorted.length - 1];
    const hasClaimedYearInSources = allSourceYears.has(claimedMaxYear);
    if (!hasClaimedYearInSources && sourceMaxYear < claimedMaxYear) {
      const periodFromOlder =
        refs
          .map((s) => extractBestPeriodLabel(s))
          .find((p) => p && !/^undated$/i.test(p)) || String(sourceMaxYear);
      return { mismatch: true, sourcePeriod: periodFromOlder, undatedOnly: false };
    }
    return { mismatch: false, sourcePeriod: bestPeriod, undatedOnly: allRefsUndated };
  };

  const attachPeriodNote = (text: string, sourcePeriod: string): string => {
    if (!sourcePeriod || /^undated$/i.test(sourcePeriod)) return text;
    if (text.toLowerCase().includes(sourcePeriod.toLowerCase())) return text;
    return `${text.trim()} (source period: ${sourcePeriod})`;
  };

  // 1. Account At A Glance KPI tiles
  const aag = b.accountAtAGlance as Record<string, unknown> | undefined;
  if (aag && Array.isArray(aag.kpiTiles)) {
    aag.kpiTiles = (aag.kpiTiles as Array<Record<string, unknown>>).map((tile) => {
      const combined = `${String(tile.value || '')} ${String(tile.label || '')}`;
      const res = checkDateMismatch(combined, tile.sourceUrl ? String(tile.sourceUrl) : undefined);
      if (res.mismatch) {
        return {
          ...tile,
          label: attachPeriodNote(String(tile.label || ''), res.sourcePeriod),
          claimLabel: 'Hypothesis' as ClaimLabel,
        };
      }
      if (res.undatedOnly && tile.claimLabel === 'Known') {
        return { ...tile, claimLabel: 'Assumed' as ClaimLabel };
      }
      return tile;
    });
  }

  // 2. Year Timeline events
  if (Array.isArray(b.yearTimeline)) {
    b.yearTimeline = (b.yearTimeline as Array<Record<string, unknown>>).map((ev) => {
      const evDate = String(ev.date || '').trim();
      const evText = String(ev.event || '');
      const res = checkDateMismatch(evText, ev.sourceUrl ? String(ev.sourceUrl) : undefined, evDate);
      if (res.mismatch) {
        return {
          ...ev,
          date: /^undated$/i.test(evDate) || !evDate ? res.sourcePeriod : evDate,
          event: attachPeriodNote(evText, res.sourcePeriod),
          label: 'Hypothesis' as ClaimLabel,
        };
      }
      if ((!evDate || /^undated$/i.test(evDate)) && ev.label === 'Known') {
        return { ...ev, date: 'Undated', label: 'Assumed' as ClaimLabel };
      }
      return ev;
    });
  }

  // 3. Sixty-Second Card
  const card = b.sixtySecondCard as Record<string, unknown> | undefined;
  if (card && typeof card === 'object') {
    const whyCheck = checkDateMismatch(
      String(card.whyNow || ''),
      card.whyNowSourceUrl ? String(card.whyNowSourceUrl) : undefined
    );
    if (whyCheck.mismatch) {
      card.whyNow = attachPeriodNote(String(card.whyNow || ''), whyCheck.sourcePeriod);
      card.whyNowLabel = 'Hypothesis';
    }
    const viewCheck = checkDateMismatch(String(card.yourView || ''));
    if (viewCheck.mismatch) {
      card.yourView = attachPeriodNote(String(card.yourView || ''), viewCheck.sourcePeriod);
    }
    const whoCheck = checkDateMismatch(String(card.who || ''));
    if (whoCheck.mismatch && card.whoLabel === 'Known') {
      card.whoLabel = 'Hypothesis';
    }
  }

  // 4. Fact You Could Not Have Known
  const fact = b.factYouCouldNotHaveKnown as Record<string, unknown> | undefined;
  if (fact && typeof fact === 'object' && typeof fact.text === 'string') {
    const factCheck = checkDateMismatch(fact.text, fact.sourceUrl ? String(fact.sourceUrl) : undefined);
    if (factCheck.mismatch) {
      fact.text = attachPeriodNote(fact.text, factCheck.sourcePeriod);
      fact.label = 'Hypothesis';
    }
  }

  // 5. Five Answers
  if (Array.isArray(b.fiveAnswers)) {
    b.fiveAnswers = (b.fiveAnswers as Array<Record<string, unknown>>).map((fa) => {
      const ans = String(fa.answer || '');
      const check = checkDateMismatch(ans, fa.sourceUrl ? String(fa.sourceUrl) : undefined);
      if (check.mismatch) {
        return {
          ...fa,
          answer: attachPeriodNote(ans, check.sourcePeriod),
          label: 'Hypothesis' as ClaimLabel,
        };
      }
      return fa;
    });
  }

  // 6. Tech Estate tiles
  const tech = b.techEstate as Record<string, unknown> | undefined;
  if (tech && Array.isArray(tech.tiles)) {
    tech.tiles = (tech.tiles as Array<Record<string, unknown>>).map((t) => {
      const detail = String(t.detail || '');
      const check = checkDateMismatch(detail, t.sourceUrl ? String(t.sourceUrl) : undefined);
      if (check.mismatch) {
        return {
          ...t,
          detail: attachPeriodNote(detail, check.sourcePeriod),
          label: 'Hypothesis' as ClaimLabel,
        };
      }
      return t;
    });
  }

  // 7. Mapping Rows
  if (Array.isArray(b.mappingRows)) {
    b.mappingRows = (b.mappingRows as Array<Record<string, unknown>>).map((row) => {
      const goal = String(row.companyGoal || '');
      const check = checkDateMismatch(goal);
      if (check.mismatch) {
        return {
          ...row,
          companyGoal: attachPeriodNote(goal, check.sourcePeriod),
          goalLabel: 'Hypothesis' as ClaimLabel,
        };
      }
      return row;
    });
  }

  // 8. Qualification Evidence
  if (Array.isArray(b.qualificationEvidence)) {
    b.qualificationEvidence = (b.qualificationEvidence as Array<Record<string, unknown>>).map((qe) => {
      const stands = String(qe.whereItStands || '');
      const check = checkDateMismatch(stands, qe.sourceUrl ? String(qe.sourceUrl) : undefined);
      if (check.mismatch) {
        return {
          ...qe,
          whereItStands: attachPeriodNote(stands, check.sourcePeriod),
          claimLabel: 'Hypothesis' as ClaimLabel,
        };
      }
      return qe;
    });
  }

  // 9. Derived Sections claims
  // 7. Also enforce Do-Not-Raise self-consistency on personaDoAndDoNot.dos, personProfile.publicVoice, and objections
  const flaggedSourceNums = new Set<number>(
    (Array.isArray(b.sourcesDirectory) ? (b.sourcesDirectory as Array<Record<string, unknown>>) : [])
      .filter((s) => Boolean(s?.doNotMention))
      .map((s) => Number(s.number))
      .filter((n) => Number.isFinite(n) && n > 0)
  );
  const citesFlaggedSource = (rawText: unknown): boolean => {
    if (flaggedSourceNums.size === 0) return false;
    const text = String(rawText || '');
    const re = /\[(\d{1,2})\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (flaggedSourceNums.has(Number(m[1]))) return true;
    }
    return false;
  };
  const collidesOrCitesFlagged = (rawText: unknown): boolean =>
    collidesWithDoNotRaise(rawText) || citesFlaggedSource(rawText);

  if (Array.isArray(persona.dos)) {
    const cleanDos = (persona.dos as unknown[])
      .map((d) => String(d || '').trim())
      .filter((d) => d && !collidesOrCitesFlagged(d));
    if (cleanDos.length > 0) {
      persona.dos = cleanDos;
    }
  }
  const ppObj = b.personProfile as Record<string, unknown> | undefined;
  if (ppObj && typeof ppObj.publicVoice === 'string' && collidesOrCitesFlagged(ppObj.publicVoice)) {
    const safeVoice = ppObj.publicVoice
      .split(/(?<=[.!?])\s+/)
      .filter((s) => !collidesOrCitesFlagged(s))
      .join(' ')
      .trim();
    ppObj.publicVoice = safeVoice;
  }
  if (Array.isArray(b.objections)) {
    b.objections = (b.objections as Array<Record<string, unknown>>).map((obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      if (!collidesOrCitesFlagged(obj.response)) return obj;
      const safeSentences = String(obj.response || '')
        .split(/(?<=[.!?])\s+/)
        .filter((s) => !collidesOrCitesFlagged(s))
        .join(' ')
        .trim();
      return {
        ...obj,
        response:
          safeSentences ||
          `Acknowledge their existing priorities and anchor the conversation on simplifying governance and execution for their current roadmap.`,
      };
    });
  }

  if (Array.isArray(b.sections)) {
    b.sections = (b.sections as Array<Record<string, unknown>>).map((sec) => {
      if (!Array.isArray(sec.claims)) return sec;
      return {
        ...sec,
        claims: (sec.claims as Array<Record<string, unknown>>).map((cl) => {
          const text = String(cl.text || '');
          const check = checkDateMismatch(
            text,
            cl.sourceUrl ? String(cl.sourceUrl) : undefined,
            cl.sourceDate ? String(cl.sourceDate) : undefined
          );
          if (check.mismatch) {
            return {
              ...cl,
              text: attachPeriodNote(text, check.sourcePeriod),
              label: 'Hypothesis' as ClaimLabel,
            };
          }
          return cl;
        }),
      };
    });
  }

  return brief;
}

/**
 * Issue #4 & #18: Deterministic post-synthesis Do-Not-Raise self-consistency guardrail.
 * Extracts distinctive topic terms from personaDoAndDoNot.doNotRaise, flagged doNotMention signals,
 * and repAvoid, then strips or replaces any colliding hooks, questions, sixtySecondCard lines,
 * meetingBridge items, sayThisThenAskThis openers, or executive summaries.
 */
function enforceDoNotRaiseGuardrail<T extends Record<string, unknown>>(
  brief: T,
  flaggedSignals: PublicSignal[],
  fallbackBrief: ReturnType<typeof buildDeterministicBrief>,
  companyName: string,
  sellerName: string,
  repAvoid?: string
): T {
  if (!brief || typeof brief !== 'object') return brief;
  const b = brief as Record<string, unknown>;

  const persona = (b.personaDoAndDoNot || {}) as Record<string, unknown>;
  const doNotRaiseItems: string[] = [
    ...(Array.isArray(persona.doNotRaise) ? persona.doNotRaise.map((x) => String(x || '').trim()) : []),
    ...flaggedSignals.map((s) => `${s.title} ${s.doNotMentionReason || ''}`.trim()),
    ...(repAvoid ? repAvoid.split(/[;,\n]+/).map((x) => x.trim()) : []),
  ].filter(Boolean);

  if (doNotRaiseItems.length === 0) return brief;

  const GUARDRAIL_STOPWORDS = new Set([
    'about', 'above', 'after', 'again', 'against', 'agree', 'agreed', 'also', 'already', 'always',
    'among', 'around', 'audit', 'avoid', 'awareness', 'based', 'before', 'being', 'below', 'between', 'both',
    'brief', 'budget', 'business', 'call', 'calls', 'client', 'clients', 'cloud', 'commercial', 'company',
    'competitor', 'competitors', 'compliance', 'confirm', 'confirmed', 'context', 'contract', 'contracts',
    'conversation', 'cost', 'costs', 'could', 'current', 'customer', 'customers',
    'data', 'deal', 'details', 'digital', 'direct', 'directly', 'discount', 'discounts', 'discuss', 'discussion', 'does',
    'dont', 'during', 'early', 'enterprise', 'entities', 'entity', 'even', 'every', 'executive',
    'executives', 'external', 'fact', 'facts', 'first', 'flagged', 'focus', 'from', 'future',
    'general', 'global', 'goal', 'goals', 'gossip', 'governance', 'growth', 'have', 'here', 'hook', 'hooks',
    'industry', 'information', 'initiative', 'initiatives', 'internal',
    'into', 'issue', 'issues', 'item', 'items', 'just', 'keep', 'known', 'last', 'lead', 'leader',
    'leaders', 'leadership', 'legacy', 'legal', 'like', 'likely', 'local', 'make', 'management',
    'margin', 'margins', 'market', 'markets', 'meeting', 'meetings', 'mention', 'mentioned', 'mentioning',
    'migration', 'more', 'most', 'much', 'multi-year', 'must', 'name', 'need',
    'never', 'news', 'next', 'none', 'note', 'noted', 'only', 'open', 'opener', 'openers',
    'operating', 'operations', 'operational', 'organization', 'other', 'over', 'partner', 'partners',
    'people', 'pilot', 'plan', 'platform', 'platforms', 'point', 'points', 'premature', 'present',
    'price', 'pricing', 'prior', 'priority', 'priorities', 'problem', 'process', 'procurement',
    'product', 'program', 'programme', 'public', 'question', 'questions', 'raise', 'raising',
    'recent', 'region', 'regional', 'related', 'report', 'reported', 'reports', 'residency',
    'retirement', 'revenue', 'review', 'risk', 'risks', 'roadmap', 'roadmaps', 'role', 'roles',
    'room', 'same', 'scope', 'security', 'seller', 'sensitive', 'service', 'services', 'should', 'signal',
    'signals', 'some', 'source', 'sources', 'specific', 'stage', 'stakeholder', 'still', 'strategy',
    'strategic', 'such', 'summary', 'system', 'systems', 'talk', 'target', 'team', 'teams', 'tech',
    'technical', 'technology', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this',
    'those', 'through', 'time', 'timeline', 'timelines', 'timing', 'today', 'topic', 'topics', 'trap', 'traps', 'under',
    'until', 'update', 'updates', 'using', 'value', 'vendor', 'very', 'well', 'were', 'what',
    'when', 'where', 'which', 'while', 'will', 'with', 'without', 'work', 'would', 'year', 'years',
    'your',
  ]);

  // Exclude companyName and sellerName tokens so mentioning the account/seller itself never trips the guardrail
  for (const tok of `${companyName} ${sellerName}`.toLowerCase().split(/[^a-z0-9]+/)) {
    if (tok.length >= 2) GUARDRAIL_STOPWORDS.add(tok);
  }

  // Known high-sensitivity domain phrases: if mentioned in doNotRaise, any occurrence in hooks/questions is a direct collision
  const HIGH_RISK_PHRASES = [
    'tax exposure', 'tax dispute', 'tax audit', 'tax penalty', 'tax assessment', 'zatca', 'zakat',
    'data breach', 'security breach', 'cyber breach', 'breach', 'ransomware', 'cyberattack',
    'cyber attack', 'data leak', 'regulatory fine', 'fine', 'fined', 'financial penalty', 'enforcement penalty',
    'penalty', 'enforcement action', 'regulatory sanction', 'sanction', 'sanctioned', 'sanctions',
    'layoff', 'layoffs', 'job cut', 'job cuts', 'workforce reduction', 'headcount cut',
    'lawsuit', 'litigation', 'class action', 'dispute', 'fraud', 'bribery', 'corruption',
    'whistleblower', 'scandal', 'insolvency', 'bankruptcy', 'restatement', 'audit failure',
    'regulatory investigation', 'criminal investigation', 'investigation', 'incident', 'outage', 'recall',
    'licence price', 'license price', 'multi-year licence', 'multi-year license', 'pricing quote',
    'discounting', 'website visit', 'tracking pixel',
  ];

  const doNotRaiseCorpusLower = doNotRaiseItems.join(' | ').toLowerCase();
  const activeHighRiskPhrases = HIGH_RISK_PHRASES.filter((phrase) => {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}(?:s|ed|ing)?\\b`, 'i').test(doNotRaiseCorpusLower);
  });

  // Extract distinctive uppercase acronyms (e.g. ZATCA, PCAOB, FCA, SEC, GDPR) and per-entry distinctive token sets
  const activeAcronyms = new Set<string>();
  const entryTokenSets: string[][] = [];
  const IGNORED_ACRONYMS = new Set([
    'CEO', 'CFO', 'CIO', 'CTO', 'COO', 'CISO', 'CDO', 'CRO', 'CCO', 'GCC', 'UAE', 'KSA', 'USA',
    'MENA', 'EMEA', 'APAC', 'ERP', 'CRM', 'ITSM', 'ROI', 'KPI', 'KPIs', 'SLA', 'NDA', 'RFP', 'POC',
    'POV', 'AI', 'IT', 'OT', 'HR', 'PR', 'FY', 'Q1', 'Q2', 'Q3', 'Q4', 'H1', 'H2', 'USD', 'SAR',
    'AED', 'GBP', 'EUR', 'NOT', 'THE', 'AND', 'FOR', 'PDF', 'URL', 'API', 'LLM', 'EXA',
  ]);

  for (const item of doNotRaiseItems) {
    // Strip trailing boilerplate explanation ("— sensitive signal, do not use as a hook.") before extracting topic tokens
    const topicPart = item.split(/\s+[—–]\s+(?:sensitive|internal|do not)/i)[0] || item;
    const acMatches = topicPart.match(/\b[A-Z]{3,8}\b/g) || [];
    for (const ac of acMatches) {
      if (!IGNORED_ACRONYMS.has(ac) && !GUARDRAIL_STOPWORDS.has(ac.toLowerCase())) {
        activeAcronyms.add(ac);
      }
    }
    const tokens = Array.from(
      new Set(
        topicPart
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !GUARDRAIL_STOPWORDS.has(t))
      )
    );
    if (tokens.length > 0) {
      entryTokenSets.push(tokens);
    }
  }

  const collidesWithDoNotRaise = (rawText: unknown): boolean => {
    const text = String(rawText || '').trim();
    if (!text) return false;
    if (detectDoNotMention(text).flagged) return true;
    const lower = text.toLowerCase();

    for (const phrase of activeHighRiskPhrases) {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}(?:s|ed|ing)?\\b`, 'i').test(lower)) return true;
    }

    for (const ac of activeAcronyms) {
      const escaped = ac.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) return true;
    }

    for (const tokenSet of entryTokenSets) {
      if (tokenSet.length === 1) {
        const escaped = tokenSet[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}(?:s|ed|ing)?\\b`, 'i').test(lower)) return true;
      } else {
        let hits = 0;
        for (const tok of tokenSet) {
          const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (new RegExp(`\\b${escaped}(?:s|ed|ing)?\\b`, 'i').test(lower)) {
            hits += 1;
            if (hits >= 2) return true;
          }
        }
      }
    }

    return false;
  };

  const safeFallbackOrGeneric = (candidate: string, generic: string): string =>
    !collidesWithDoNotRaise(candidate) ? candidate : generic;

  // 1. sixtySecondCard (all standard + alias fields)
  const card = brief.sixtySecondCard as Record<string, unknown> | undefined;
  if (card && typeof card === 'object') {
    const safeWhyNowFallback = safeFallbackOrGeneric(
      fallbackBrief.sixtySecondCard.whyNow,
      `${companyName} active modernisation and operational efficiency priorities`
    );
    const safeYourViewFallback = safeFallbackOrGeneric(
      fallbackBrief.sixtySecondCard.yourView,
      `Focus on simplifying cross-team execution and protecting governance during active platform transformation.`
    );
    const safeAskThemFallback = safeFallbackOrGeneric(
      fallbackBrief.sixtySecondCard.askThem,
      `As ${companyName} prioritises operational modernisation this year, where do cross-team workflows create the biggest delivery bottleneck today?`
    );
    const safeLeaveWithFallback = safeFallbackOrGeneric(
      fallbackBrief.sixtySecondCard.leaveWith,
      `Agreement to a focused working session with the programme design lead on two priority workflows.`
    );
    const safeWhoFallback = safeFallbackOrGeneric(
      fallbackBrief.sixtySecondCard.who,
      `Senior technology and delivery leader at ${companyName} balancing modernisation speed with governance.`
    );
    const safeGoldenFallback = safeFallbackOrGeneric(
      fallbackBrief.sixtySecondCard.goldenRule,
      `Tie every capability to what it lets ${companyName} simplify, retire, or accelerate with minimal internal lift.`
    );

    if (collidesWithDoNotRaise(card.whyNow)) {
      card.whyNow = safeWhyNowFallback;
      card.whyNowLabel = 'Assumed';
      card.whyNowSource = fallbackBrief.sixtySecondCard.whyNowSource;
      card.whyNowSourceUrl = fallbackBrief.sixtySecondCard.whyNowSourceUrl;
    }
    if (collidesWithDoNotRaise(card.yourView)) card.yourView = safeYourViewFallback;
    if (collidesWithDoNotRaise(card.askThem)) card.askThem = safeAskThemFallback;
    if (collidesWithDoNotRaise(card.leaveWith)) card.leaveWith = safeLeaveWithFallback;
    if (collidesWithDoNotRaise(card.who)) card.who = safeWhoFallback;
    if (collidesWithDoNotRaise(card.goldenRule)) card.goldenRule = safeGoldenFallback;
    if (collidesWithDoNotRaise(card.dealTypeSummary)) {
      card.dealTypeSummary = safeFallbackOrGeneric(fallbackBrief.sixtySecondCard.dealTypeSummary, 'Confirm current footprint and priorities');
    }
    if (collidesWithDoNotRaise(card.commercialAngle)) {
      card.commercialAngle = safeFallbackOrGeneric(
        fallbackBrief.sixtySecondCard.commercialAngle,
        `Position ${sellerName} cleanly alongside existing platforms tied to measurable operational outcomes.`
      );
    }
    if (collidesWithDoNotRaise(card.timingActBy)) {
      card.timingActBy = 'Engage ahead of the next planning and architecture review cycle';
    }
    // Check optional alias fields if present on sixtySecondCard
    if (typeof card.whatYouShouldSay === 'string' && collidesWithDoNotRaise(card.whatYouShouldSay)) {
      card.whatYouShouldSay = safeYourViewFallback;
    }
    if (typeof card.whatToAsk === 'string' && collidesWithDoNotRaise(card.whatToAsk)) {
      card.whatToAsk = safeAskThemFallback;
    }
    if (typeof card.whatToLeaveBehind === 'string' && collidesWithDoNotRaise(card.whatToLeaveBehind)) {
      card.whatToLeaveBehind = safeLeaveWithFallback;
    }
    if (typeof card.openingHook === 'string' && collidesWithDoNotRaise(card.openingHook)) {
      card.openingHook = safeWhyNowFallback;
    }
    if (typeof card.headline === 'string' && collidesWithDoNotRaise(card.headline)) {
      card.headline = safeWhyNowFallback;
    }
    if (typeof card.factYouCouldNotHaveKnown === 'string' && collidesWithDoNotRaise(card.factYouCouldNotHaveKnown)) {
      card.factYouCouldNotHaveKnown = safeWhyNowFallback;
    }
  }

  // 2. factYouCouldNotHaveKnown
  const fact = b.factYouCouldNotHaveKnown as Record<string, unknown> | undefined;
  if (fact && typeof fact === 'object' && collidesWithDoNotRaise(fact.text)) {
    const fb = fallbackBrief.factYouCouldNotHaveKnown;
    if (!collidesWithDoNotRaise(fb.text)) {
      b.factYouCouldNotHaveKnown = fb;
    } else {
      fact.text = `${companyName} is balancing core modernisation velocity with governance and operational resilience across its priority programmes.`;
      fact.label = 'Assumed';
      fact.sourceUrl = undefined;
    }
  }

  // 3. rapportHooks
  if (Array.isArray(b.rapportHooks)) {
    const safeHooks = (b.rapportHooks as Array<Record<string, unknown>>).filter(
      (h) => h && !collidesWithDoNotRaise(h.text)
    );
    if (safeHooks.length > 0) {
      b.rapportHooks = safeHooks;
    } else {
      const fbHooks = fallbackBrief.rapportHooks.filter((h) => !collidesWithDoNotRaise(h.text));
      b.rapportHooks =
        fbHooks.length > 0
          ? fbHooks
          : [
              {
                text: `Ask how their leadership team is sequencing priority transformation workstreams across ${companyName} this year.`,
                label: 'Assumed' as ClaimLabel,
              },
            ];
    }
  }

  // 4. meetingBridge (openWith, questions, questionLabels, closeWith)
  const bridge = b.meetingBridge as Record<string, unknown> | undefined;
  if (bridge && typeof bridge === 'object') {
    if (collidesWithDoNotRaise(bridge.openWith)) {
      bridge.openWith = safeFallbackOrGeneric(
        fallbackBrief.meetingBridge.openWith,
        `I wanted to hear how you are prioritising core modernisation and operational governance at ${companyName} before sharing anything about ${sellerName}.`
      );
      bridge.openWithLabel = 'Assumed';
    }
    if (collidesWithDoNotRaise(bridge.closeWith)) {
      bridge.closeWith = safeFallbackOrGeneric(
        fallbackBrief.meetingBridge.closeWith,
        `"If useful, could we book a focused 45-minute working session with your programme lead next week?"`
      );
    }
    if (Array.isArray(bridge.questions)) {
      const origQs = bridge.questions.map((q) => String(q || '').trim());
      const origLabels = Array.isArray(bridge.questionLabels)
        ? bridge.questionLabels.map((l) => sanitizeLabel(l, 'Hypothesis'))
        : [];
      const keptQs: string[] = [];
      const keptLabels: ClaimLabel[] = [];
      origQs.forEach((q, i) => {
        if (q && !collidesWithDoNotRaise(q)) {
          keptQs.push(q);
          keptLabels.push(origLabels[i] || 'Hypothesis');
        }
      });
      const safeFallbackQs = fallbackBrief.meetingBridge.questions.filter((q) => !collidesWithDoNotRaise(q));
      for (const fq of safeFallbackQs) {
        if (keptQs.length >= 3) break;
        if (!keptQs.includes(fq)) {
          keptQs.push(fq);
          keptLabels.push('Hypothesis');
        }
      }
      bridge.questions = keptQs.slice(0, 5);
      bridge.questionLabels = keptLabels.slice(0, keptQs.length);
    }
  }

  // 5. sayThisThenAskThis
  if (Array.isArray(b.sayThisThenAskThis)) {
    const safeOpeners = (b.sayThisThenAskThis as Array<Record<string, unknown>>).filter(
      (item) => item && !collidesWithDoNotRaise(`${item.sayThis || ''} ${item.thenAsk || ''}`)
    );
    if (safeOpeners.length > 0) {
      b.sayThisThenAskThis = safeOpeners;
    } else {
      const safeFbOpeners = fallbackBrief.sayThisThenAskThis.filter(
        (item) => !collidesWithDoNotRaise(`${item.sayThis} ${item.thenAsk}`)
      );
      b.sayThisThenAskThis =
        safeFbOpeners.length > 0
          ? safeFbOpeners
          : [
              {
                id: 'st-safe-1',
                sayThis: `Most technology leaders we meet want to simplify existing workflows rather than add another tool.`,
                thenAsk: `If you could remove one manual cross-team bottleneck ahead of your next steering committee, which one would come first?`,
                label: 'Hypothesis' as ClaimLabel,
              },
            ];
    }
  }

  // 6. executiveSummary (if present), accountAtAGlance.entitySummary, pointOfView.testQuestion, sec-1/sec-2 claims
  if (typeof b.executiveSummary === 'string' && collidesWithDoNotRaise(b.executiveSummary)) {
    b.executiveSummary = safeFallbackOrGeneric(
      fallbackBrief.sixtySecondCard.yourView,
      `${companyName} is executing modernisation initiatives where operational simplification and governance alignment are key priorities.`
    );
  }
  const aag = b.accountAtAGlance as Record<string, unknown> | undefined;
  if (aag && typeof aag.entitySummary === 'string' && collidesWithDoNotRaise(aag.entitySummary)) {
    // Strip offending sentences from entitySummary rather than blanking the whole summary
    const safeSentences = aag.entitySummary
      .split(/(?<=[.!?])\s+/)
      .filter((s) => !collidesWithDoNotRaise(s));
    aag.entitySummary =
      safeSentences.length > 0
        ? safeSentences.join(' ')
        : `${companyName} operating enterprise focused on core modernisation and regional delivery.`;
  }
  const pov = b.pointOfView as Record<string, unknown> | undefined;
  if (pov && typeof pov === 'object') {
    if (typeof pov.testQuestion === 'string' && collidesWithDoNotRaise(pov.testQuestion)) {
      pov.testQuestion = safeFallbackOrGeneric(
        fallbackBrief.pointOfView.testQuestion,
        `Where do cross-team workflows and exceptions live today so core systems stay standard?`
      );
    }
  }
  // 7. Also enforce Do-Not-Raise self-consistency on personaDoAndDoNot.dos, personProfile.publicVoice, and objections
  const flaggedSourceNums = new Set<number>(
    (Array.isArray(b.sourcesDirectory) ? (b.sourcesDirectory as Array<Record<string, unknown>>) : [])
      .filter((s) => Boolean(s?.doNotMention))
      .map((s) => Number(s.number))
      .filter((n) => Number.isFinite(n) && n > 0)
  );
  const citesFlaggedSource = (rawText: unknown): boolean => {
    if (flaggedSourceNums.size === 0) return false;
    const text = String(rawText || '');
    const re = /\[(\d{1,2})\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (flaggedSourceNums.has(Number(m[1]))) return true;
    }
    return false;
  };
  const collidesOrCitesFlagged = (rawText: unknown): boolean =>
    collidesWithDoNotRaise(rawText) || citesFlaggedSource(rawText);

  if (Array.isArray(persona.dos)) {
    const cleanDos = (persona.dos as unknown[])
      .map((d) => String(d || '').trim())
      .filter((d) => d && !collidesOrCitesFlagged(d));
    if (cleanDos.length > 0) {
      persona.dos = cleanDos;
    }
  }
  const ppObj = b.personProfile as Record<string, unknown> | undefined;
  if (ppObj && typeof ppObj.publicVoice === 'string' && collidesOrCitesFlagged(ppObj.publicVoice)) {
    const safeVoice = ppObj.publicVoice
      .split(/(?<=[.!?])\s+/)
      .filter((s) => !collidesOrCitesFlagged(s))
      .join(' ')
      .trim();
    ppObj.publicVoice = safeVoice;
  }
  if (Array.isArray(b.objections)) {
    b.objections = (b.objections as Array<Record<string, unknown>>).map((obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      if (!collidesOrCitesFlagged(obj.response)) return obj;
      const safeSentences = String(obj.response || '')
        .split(/(?<=[.!?])\s+/)
        .filter((s) => !collidesOrCitesFlagged(s))
        .join(' ')
        .trim();
      return {
        ...obj,
        response:
          safeSentences ||
          `Acknowledge their existing priorities and anchor the conversation on simplifying governance and execution for their current roadmap.`,
      };
    });
  }

  if (Array.isArray(b.sections)) {
    b.sections = (b.sections as Array<Record<string, unknown>>).map((sec) => {
      if (sec.number !== 1 && sec.number !== 2) return sec;
      if (!Array.isArray(sec.claims)) return sec;
      return {
        ...sec,
        claims: (sec.claims as Array<Record<string, unknown>>).filter(
          (cl) => cl && !collidesWithDoNotRaise(cl.text)
        ),
      };
    });
  }

  return brief;
}

/**
 * Issue #11: Deterministic post-processor for elapsed target years (< currentYear).
 * Detects future-phrased past years (e.g. "by 2025", "for 2025", "2025 KPIs", "by 2024")
 * across goals and questions and rewrites/annotates them to ask about outcomes vs. the next plan.
 */
function rewriteElapsedTargetYears<T extends Record<string, unknown>>(brief: T, currentYear: number): T {
  if (!brief || typeof brief !== 'object') return brief;
  const b = brief as Record<string, unknown>;
  const nextYear = currentYear + 1;

  const isAlreadyRetrospective = (text: string, year: number): boolean => {
    const yStr = String(year);
    const re = new RegExp(
      `(?:elapsed|what\\s+happened|landed|achieved|missed|actual\\s+results?|outcome|carryover|post-${yStr}|following\\s+the\\s+${yStr}|reported\\s+(?:in\\s+|for\\s+)?(?:FY)?${yStr}|FY${yStr}\\s+(?:revenue|results|profit|margin|earnings))`,
      'i'
    );
    return re.test(text);
  };

  const PROSPECTIVE_TARGET_RE =
    /\b(targets?|targeting|targeted|goals?|kpis?|plans?|planning|planned|vision|milestones?|roadmaps?|objectives?|aims?|aiming|commit(?:s|ted|ting|ment)?|deliver(?:s|ing|y)?|achiev(?:e|es|ing)|reach(?:es|ing)?|complet(?:e|es|ing|ion)|budget(?:s|ing)?|forecast(?:s|ing)?|guidance|ambition|pledge|mandate|deadline)\b/i;

  const HISTORICAL_PAST_TENSE_RE =
    /\b(grew|rose|fell|declined|increased|decreased|expanded|launched|opened|closed|signed|acquired|completed|reached|delivered|reported|posted|recorded|generated|hit|held|served|led|built|deployed|migrated|rolled\s+out|announced|published)\b/i;

  const getSentenceAt = (text: string, idx: number): string => {
    let start = idx;
    while (start > 0 && !/[.!?\n]/.test(text[start - 1])) start -= 1;
    let end = idx;
    while (end < text.length && !/[.!?\n]/.test(text[end])) end += 1;
    return text.slice(start, end);
  };

  const isProspectiveSentence = (sentence: string, isQuestion: boolean): boolean => {
    if (!PROSPECTIVE_TARGET_RE.test(sentence)) return false;
    if (
      !isQuestion &&
      HISTORICAL_PAST_TENSE_RE.test(sentence) &&
      !/\b(targets?|goals?|kpis?|plans?|vision|milestones?|roadmaps?|objectives?|aims?|aiming|commit(?:s|ted|ting|ment)?|deadlines?|mandates?|pledges?)\b/i.test(sentence)
    ) {
      return false;
    }
    return true;
  };

  const rewriteText = (raw: string, isQuestion: boolean): string => {
    if (!raw || typeof raw !== 'string') return raw;
    let out = raw;

    // 1. "KPIs/targets/goals/plan/roadmap for 202X" (when 202X < currentYear)
    out = out.replace(
      /\b(KPIs?|targets?|goals?|milestones?|objectives?|plan|roadmap)\s+for\s+(202\d)\b/gi,
      (match, noun: string, yStr: string, offset: number) => {
        const y = Number(yStr);
        const sentence = getSentenceAt(out, offset);
        if (y >= currentYear || isAlreadyRetrospective(sentence, y)) return match;
        return isQuestion
          ? `how the ${y} ${noun} landed and what the ${currentYear}/${nextYear} plan sets next`
          : `${y} ${noun} (elapsed target — verify actual results & ${currentYear} next plan)`;
      }
    );

    // 2. "202X KPIs/targets/goals/milestones" when phrased prospectively in a question or goal
    out = out.replace(
      /\b(202\d)\s+(KPIs?|targets?|goals?|milestones?)\b/gi,
      (match, yStr: string, noun: string, offset: number) => {
        const y = Number(yStr);
        const sentence = getSentenceAt(out, offset);
        if (y >= currentYear || isAlreadyRetrospective(sentence, y)) return match;
        return isQuestion
          ? `what happened to the ${y} ${noun} and what the ${currentYear} plan sets next`
          : `${y} ${noun} (elapsed — confirm actuals & ${currentYear} next plan)`;
      }
    );

    // 3. "by 202X" / "through 202X" / "until 202X" (only when sentence expresses a prospective target/goal/KPI/plan)
    out = out.replace(
      /\b(by|through|until)\s+(202\d)\b/gi,
      (match, prep: string, yStr: string, offset: number) => {
        const y = Number(yStr);
        const sentence = getSentenceAt(out, offset);
        if (y >= currentYear || isAlreadyRetrospective(sentence, y) || !isProspectiveSentence(sentence, isQuestion)) {
          return match;
        }
        return isQuestion
          ? `against the elapsed ${y} target (and what carries into the ${currentYear}/${nextYear} plan)`
          : `${prep} ${y} (elapsed target — verify actual results & ${currentYear} next plan)`;
      }
    );

    // 4. Prospective "for 202X" in questions (only when asking about targets/KPIs/plans/budgets/roadmaps)
    if (isQuestion) {
      out = out.replace(
        /\bfor\s+(202\d)\b/gi,
        (match, yStr: string, offset: number) => {
          const y = Number(yStr);
          const sentence = getSentenceAt(out, offset);
          if (y >= currentYear || isAlreadyRetrospective(sentence, y) || !isProspectiveSentence(sentence, true)) {
            return match;
          }
          return `following the ${y} cycle and into ${currentYear}`;
        }
      );
    }

    return out;
  };

  // Apply across questions & goals surfaces
  const card = b.sixtySecondCard as Record<string, unknown> | undefined;
  if (card && typeof card === 'object') {
    if (typeof card.askThem === 'string') card.askThem = rewriteText(card.askThem, true);
    if (typeof card.yourView === 'string') card.yourView = rewriteText(card.yourView, false);
    if (typeof card.whyNow === 'string') card.whyNow = rewriteText(card.whyNow, false);
    if (typeof card.timingActBy === 'string') card.timingActBy = rewriteText(card.timingActBy, false);
    if (typeof card.leaveWith === 'string') card.leaveWith = rewriteText(card.leaveWith, false);
  }

  const bridge = b.meetingBridge as Record<string, unknown> | undefined;
  if (bridge && typeof bridge === 'object') {
    if (typeof bridge.openWith === 'string') bridge.openWith = rewriteText(bridge.openWith, true);
    if (Array.isArray(bridge.questions)) {
      bridge.questions = bridge.questions.map((q) => rewriteText(String(q || ''), true));
    }
    if (typeof bridge.closeWith === 'string') bridge.closeWith = rewriteText(bridge.closeWith, true);
  }

  if (Array.isArray(b.sayThisThenAskThis)) {
    b.sayThisThenAskThis = (b.sayThisThenAskThis as Array<Record<string, unknown>>).map((item) => ({
      ...item,
      sayThis: typeof item.sayThis === 'string' ? rewriteText(item.sayThis, false) : item.sayThis,
      thenAsk: typeof item.thenAsk === 'string' ? rewriteText(item.thenAsk, true) : item.thenAsk,
    }));
  }

  const pov = b.pointOfView as Record<string, unknown> | undefined;
  if (pov && typeof pov === 'object') {
    if (typeof pov.whatTheyWant === 'string') pov.whatTheyWant = rewriteText(pov.whatTheyWant, false);
    if (typeof pov.thesis === 'string') pov.thesis = rewriteText(pov.thesis, false);
    if (typeof pov.testQuestion === 'string') pov.testQuestion = rewriteText(pov.testQuestion, true);
    if (typeof pov.fallbackPivot === 'string') pov.fallbackPivot = rewriteText(pov.fallbackPivot, true);
  }

  if (Array.isArray(b.mappingRows)) {
    b.mappingRows = (b.mappingRows as Array<Record<string, unknown>>).map((row) => ({
      ...row,
      companyGoal: typeof row.companyGoal === 'string' ? rewriteText(row.companyGoal, false) : row.companyGoal,
      personaPriority:
        typeof row.personaPriority === 'string' ? rewriteText(row.personaPriority, false) : row.personaPriority,
      questionToTest:
        typeof row.questionToTest === 'string' ? rewriteText(row.questionToTest, true) : row.questionToTest,
    }));
  }

  if (Array.isArray(b.qualificationEvidence)) {
    b.qualificationEvidence = (b.qualificationEvidence as Array<Record<string, unknown>>).map((qe) => ({
      ...qe,
      questionToMoveIt:
        typeof qe.questionToMoveIt === 'string' ? rewriteText(qe.questionToMoveIt, true) : qe.questionToMoveIt,
    }));
  }

  if (Array.isArray(b.fiveAnswers)) {
    b.fiveAnswers = (b.fiveAnswers as Array<Record<string, unknown>>).map((fa) => ({
      ...fa,
      answer: typeof fa.answer === 'string' ? rewriteText(fa.answer, false) : fa.answer,
      implication: typeof fa.implication === 'string' ? rewriteText(fa.implication, false) : fa.implication,
    }));
  }

  const postCheck = b.postMeetingCheck as Record<string, unknown> | undefined;
  if (postCheck && typeof postCheck.timingPrompt === 'string') {
    postCheck.timingPrompt = rewriteText(postCheck.timingPrompt, true);
  }

  return brief;
}

export async function handleGenerateBrief(ctx: RouteContext): Promise<RouteResult> {
  const briefStartedAt = Date.now();
  const creds = resolveCreds(ctx.headers);
  const account = (ctx.body.account || {}) as Record<string, unknown>;
  const sellerProfile = (ctx.body.sellerProfile || {}) as Record<string, unknown>;
  const researchDepth: 'deep' | 'deep-lite' =
    ctx.body.researchDepth === 'deep-lite' ? 'deep-lite' : 'deep';
  const rawBriefStage = String(ctx.body.briefStage || 'full').trim();
  const briefStage:
    | 'full'
    | 'spine_and_opening'
    | 'person_and_account'
    | 'strategy_and_committee'
    | 'audit_and_finalize' =
    rawBriefStage === 'spine_and_opening' ||
    rawBriefStage === 'person_and_account' ||
    rawBriefStage === 'strategy_and_committee' ||
    rawBriefStage === 'audit_and_finalize'
      ? rawBriefStage
      : 'full';
  const verifiedFactSpineInput =
    ctx.body.verifiedFactSpine &&
    typeof ctx.body.verifiedFactSpine === 'object' &&
    !Array.isArray(ctx.body.verifiedFactSpine)
      ? (ctx.body.verifiedFactSpine as Record<string, unknown>)
      : undefined;
  const accumulatedDraftInput =
    ctx.body.accumulatedDraft &&
    typeof ctx.body.accumulatedDraft === 'object' &&
    !Array.isArray(ctx.body.accumulatedDraft)
      ? (ctx.body.accumulatedDraft as Record<string, unknown>)
      : undefined;
  const companyName = String(account.name || 'Target Account');
  const domain = String(account.domain || 'example.com');
  const existingSignals = Array.isArray(account.signals) ? (account.signals as PublicSignal[]) : [];
  const repIntake = (account.repIntake || undefined) as RepContextIntakeInput | undefined;

  const servicesProvided = String(sellerProfile.servicesProvided || '').trim();
  const additionalServices = String(sellerProfile.additionalServices || '').trim();
  const sellerWebsite = String(sellerProfile.website || '').trim();
  let sellerWebsiteSummary = String(sellerProfile.websiteSummary || '').trim();
  if (!sellerWebsiteSummary && sellerWebsite) {
    sellerWebsiteSummary = await fetchSellerWebsiteContext(
      sellerWebsite,
      String(sellerProfile.companyName || '').trim(),
      creds.exaKey,
      8000
    ).catch(() => '');
  }
  const servicesContext = [
    servicesProvided,
    additionalServices,
    String(sellerProfile.productSpec || '').trim(),
    sellerWebsiteSummary.slice(0, 600),
  ]
    .filter(Boolean)
    .join('; ');

  // Stage-2 optimization: reuse preFetchedSignals from Stage-1 /research when supplied
  // so Vercel's 60s serverless limit is NEVER breached by Exa + LLM in one function call.
  const preFetchedSignals = Array.isArray(ctx.body.preFetchedSignals)
    ? (ctx.body.preFetchedSignals as PublicSignal[])
    : [];
  const preFetchedOverview =
    typeof ctx.body.preFetchedOverview === 'string' ? ctx.body.preFetchedOverview.trim() : '';
  const preFetchedAccountDossier =
    typeof ctx.body.preFetchedAccountDossier === 'string'
      ? ctx.body.preFetchedAccountDossier.trim()
      : '';
  const preFetchedAdjacentRoles = Array.isArray(ctx.body.preFetchedAdjacentRoles)
    ? (ctx.body.preFetchedAdjacentRoles as unknown[]).map((r) => String(r || '').trim()).filter(Boolean)
    : [];
  const preFetchedAccountProfile =
    ctx.body.preFetchedAccountProfile &&
    typeof ctx.body.preFetchedAccountProfile === 'object' &&
    !Array.isArray(ctx.body.preFetchedAccountProfile)
      ? (ctx.body.preFetchedAccountProfile as Record<string, unknown>)
      : undefined;
  const preFetchedStructuredBrief =
    ctx.body.preFetchedStructuredBrief &&
    typeof ctx.body.preFetchedStructuredBrief === 'object' &&
    !Array.isArray(ctx.body.preFetchedStructuredBrief)
      ? (ctx.body.preFetchedStructuredBrief as Record<string, string>)
      : undefined;
  const rawPreMode = String(ctx.body.preFetchedResearchMode || '').trim();
  const preFetchedMode: 'deep' | 'deep-lite' | 'auto' | 'fallback' | null =
    rawPreMode === 'deep' || rawPreMode === 'deep-lite' || rawPreMode === 'auto' || rawPreMode === 'fallback'
      ? rawPreMode
      : null;

  let liveSignals: PublicSignal[] = [];
  let exaResearchMode: 'deep' | 'deep-lite' | 'auto' | 'fallback' = 'fallback';
  let exaSynthesizedOverview = '';
  let accountIntelligenceDossier = preFetchedAccountDossier;
  let adjacentRolesFromHiring: string[] = preFetchedAdjacentRoles;
  let accountProfileEnrichment: Record<string, unknown> | undefined = preFetchedAccountProfile;
  let exaStructuredBrief: Record<string, string> | undefined = preFetchedStructuredBrief;
  let exaNote = '';

  if (preFetchedSignals.length > 0 || preFetchedStructuredBrief || preFetchedAccountDossier) {
    liveSignals = preFetchedSignals;
    exaResearchMode = preFetchedMode || 'deep';
    exaSynthesizedOverview = preFetchedOverview;
    exaNote = `Using ${liveSignals.length} Stage-1 ${
      exaResearchMode === 'deep' ? 'Deep Search' : exaResearchMode === 'deep-lite' ? 'Deep-Lite Search' : 'public web'
    }${accountIntelligenceDossier ? ' + Account Signal Intelligence' : ''} sources (2-stage pipeline · public primary sources only).`;
  } else if (creds.exaKey || creds.salesmotionKey) {
    try {
      // Stage-2 fallback research: run Exa & SalesMotion in parallel capped at 18s when LLM synthesis follows
      const fallbackBudgetMs = creds.llmKey ? 18000 : 42000;
      const [exaRes, smDossier] = await Promise.all([
        creds.exaKey
          ? fetchExaPublicSignals({
              companyName,
              domain,
              exaKey: creds.exaKey,
              servicesContext: servicesContext || undefined,
              sellerCompanyName: String(sellerProfile.companyName || '').trim() || undefined,
              sellerWebsite: sellerWebsite || undefined,
              meetingPersona: String(account.meetingPersona || '').trim() || undefined,
              attendees: repIntake?.attendees || undefined,
              region: String(account.region || '').trim() || undefined,
              industry: String(account.industry || '').trim() || undefined,
              researchDepth: creds.llmKey ? 'deep-lite' : researchDepth,
              includeStructuredBriefSchema: !creds.llmKey,
              totalBudgetMs: fallbackBudgetMs,
            }).catch(() => ({
              signals: [] as PublicSignal[],
              researchMode: 'fallback' as const,
              synthesizedOverview: '',
              structuredBriefOutput: undefined as Record<string, string> | undefined,
            }))
          : Promise.resolve({
              signals: [] as PublicSignal[],
              researchMode: 'fallback' as const,
              synthesizedOverview: '',
              structuredBriefOutput: undefined as Record<string, string> | undefined,
            }),
        creds.salesmotionKey
          ? fetchSalesmotionAccountDossier({
              companyName,
              domain,
              apiKey: creds.salesmotionKey,
              totalBudgetMs: Math.min(14000, fallbackBudgetMs),
            }).catch(() => null)
          : Promise.resolve(null),
      ]);

      liveSignals = [...((smDossier?.signals || []) as PublicSignal[]), ...exaRes.signals];
      exaResearchMode =
        exaRes.researchMode !== 'fallback'
          ? exaRes.researchMode
          : smDossier?.matched
            ? 'deep'
            : 'fallback';
      exaSynthesizedOverview = exaRes.synthesizedOverview || '';
      accountIntelligenceDossier = smDossier?.structuredDossierText || '';
      adjacentRolesFromHiring = smDossier?.adjacentRolesFromHiring || [];
      if (smDossier?.matched && smDossier.companyProfile) {
        accountProfileEnrichment = smDossier.companyProfile as Record<string, unknown>;
      }
      exaStructuredBrief = exaRes.structuredBriefOutput;
      exaNote = `Fetched ${liveSignals.length} dated public primary sources & account signals (social & contact directories excluded).`;
    } catch (err) {
      exaNote = `Deep Search fetch warning: ${err instanceof Error ? err.message : 'failed'}. Used existing public web sources.`;
    }
  }

  // Merge fresh Exa signals with existing public signals (deduplicating by URL) & enforce E5, date gating, seller-domain & boilerplate filters
  const mergeRegionalCtx = buildRegionalSearchContext(
    companyName,
    domain,
    String(account.region || '').trim()
  );
  const mergeSellerHost = cleanHostname(sellerWebsite, '').toLowerCase();
  const mergeBuyerHost = cleanHostname(domain, '').toLowerCase();
  const seenUrls = new Set<string>();
  const mergedSignals: PublicSignal[] = [];
  for (const s of [...liveSignals, ...existingSignals]) {
    if (!s || !s.title) continue;
    const key = (s.sourceUrl || s.title).toLowerCase();
    if (seenUrls.has(key)) continue;
    if (s.sourceUrl) {
      const host = hostnameFromUrl(s.sourceUrl).toLowerCase();
      if (
        mergeSellerHost &&
        mergeSellerHost !== mergeBuyerHost &&
        (host === mergeSellerHost || host.endsWith(`.${mergeSellerHost}`))
      ) {
        continue;
      }
      const resolvedDatePre = inferPublishedDateFromMeta(s.publishedDate, s.title, s.sourceUrl);
      if (isUndatedBoilerplatePage(s.sourceUrl, s.title, s.summary || '', resolvedDatePre)) {
        continue;
      }
      if (
        (mergeRegionalCtx.isRegionalSubsidiary || mergeRegionalCtx.hasSpecificRegion) &&
        isForeignSubsidiaryNoise(s, mergeRegionalCtx)
      ) {
        continue;
      }
    }
    seenUrls.add(key);
    const dnm = s.doNotMention ? { flagged: true, reason: s.doNotMentionReason } : detectDoNotMention(`${s.title} ${s.summary}`);
    const sourceType = sanitizeSourceType(s.sourceType, inferSourceType(s.sourceUrl, s.sourceName, s.origin));
    const resolvedDate = inferPublishedDateFromMeta(s.publishedDate, s.title, s.sourceUrl);
    const hasRealDate = Boolean(resolvedDate && !/^undated$/i.test(resolvedDate));
    const rawLbl = sanitizeLabel(s.label, 'Assumed');
    const dateGatedLbl: ClaimLabel =
      rawLbl === 'Known' && !hasRealDate && sourceType !== 'Rep context' ? 'Assumed' : rawLbl;
    mergedSignals.push({
      ...s,
      publishedDate: resolvedDate,
      sourceType,
      label: validateClaimLabel(dateGatedLbl, s.sourceUrl, sourceType),
      doNotMention: dnm.flagged,
      doNotMentionReason: dnm.reason,
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  const currentYear = new Date().getFullYear();
  const sellerProfileCorpus = [
    String(sellerProfile.companyName || ''),
    servicesProvided,
    additionalServices,
    String(sellerProfile.productSpec || ''),
    sellerWebsiteSummary,
  ].join(' ');
  const allowControlTower = /\bSuper[\s-]*Intelligence\s+Control\s+Tower\b/i.test(sellerProfileCorpus);
  const sellerDisplayName = String(sellerProfile.companyName || 'the Seller').trim() || 'the Seller';
  const flaggedSignalsForGuardrail = mergedSignals.filter((s) => s.doNotMention);
  const finalizeBriefPipeline = <T extends Record<string, unknown>>(rawBrief: T): T => {
    const dateChecked = enforceMetricDateConsistency(rawBrief, numberedSourcesDirectory);
    const guardrailChecked = enforceDoNotRaiseGuardrail(
      dateChecked,
      flaggedSignalsForGuardrail,
      fallbackBrief,
      companyName,
      sellerDisplayName,
      repIntake?.avoidTopics
    );
    const temporalChecked = rewriteElapsedTargetYears(guardrailChecked, currentYear);
    return stripInternalLeakTokens(temporalChecked, '', allowControlTower) as T;
  };
  const exaSourceCount = mergedSignals.filter((s) => s.origin === 'public_exa').length;
  const verifiedSignalUrls = new Set(
    mergedSignals.map((s) => normalizeUrlKey(s.sourceUrl || '')).filter(Boolean)
  );
  const liveExaEnriched =
    liveSignals.length > 0 ||
    Boolean(accountIntelligenceDossier) ||
    Boolean((account.brief as Record<string, unknown> | undefined)?.liveExaEnriched);
  const fallbackBrief = buildDeterministicBrief(
    account,
    sellerProfile,
    mergedSignals,
    liveExaEnriched,
    exaResearchMode
  );

  // Build canonical Numbered Sources Directory [1]..[30] BEFORE synthesis so the LLM
  // can embed real clickable inline citations [1] [2] everywhere across the full brief!
  // Filter out asset handlers (.ashx) and retail stock-dip clickbait, and deprioritize
  // opaque news.google.com/rss redirect links so official primary sources win slots first.
  const buyerHostLower = cleanHostname(domain, '').toLowerCase();
  const signalsWithUrl = mergedSignals
    .filter((s) => Boolean(s.sourceUrl) && !isAssetOrNoiseUrl(s.sourceUrl))
    .map((s) => {
      const host = hostnameFromUrl(s.sourceUrl).toLowerCase();
      const isOfficialBuyerSite =
        Boolean(buyerHostLower) && (host === buyerHostLower || host.endsWith(`.${buyerHostLower}`));
      if (isOfficialBuyerSite && s.sourceType === 'Major news') {
        return { ...s, sourceType: 'Company release' as SourceType };
      }
      return s;
    });

  const isGoogleRss = (s: PublicSignal): boolean =>
    String(s.sourceUrl || '').toLowerCase().includes('news.google.com/rss/');
  const orderedSignalsWithUrl = [
    ...signalsWithUrl.filter((s) => !isGoogleRss(s)),
    ...signalsWithUrl.filter(isGoogleRss),
  ];

  const isPeopleSignal = (s: PublicSignal): boolean =>
    s.group === 'people' || (s.group as string) === 'person';
  const sellerTokenLower = String(sellerProfile.companyName || '').trim().toLowerCase();
  const isRelationshipSignal = (s: PublicSignal): boolean => {
    if (!sellerTokenLower || sellerTokenLower.length < 3) return false;
    const hay = `${s.title} ${s.summary} ${s.sourceUrl}`.toLowerCase();
    return hay.includes(sellerTokenLower);
  };
  const isFilingOrTechSignal = (s: PublicSignal): boolean =>
    s.sourceType === 'Official / Registry' ||
    s.sourceType === 'Job advert' ||
    s.sourceType === 'Company release' ||
    /\b(erp|sap|cloud|servicenow|ai |annual report|earnings|10-k|10-q|8-k|filing|hiring|job)\b/i.test(
      `${s.title} ${s.summary}`
    );

  const compactContext = Boolean(ctx.body.compactContext);
  const isMultiStage = briefStage !== 'full';
  const maxDirectorySources = compactContext ? 20 : isMultiStage ? 30 : 24;
  const normTitleKey = (t: string): string =>
    t
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 56);
  const dedupedSignalsWithUrl: PublicSignal[] = [];
  const seenUrlOrTitle = new Set<string>();
  for (const sig of orderedSignalsWithUrl) {
    const uKey = normalizeUrlKey(sig.sourceUrl);
    const tKey = normTitleKey(sig.title || '');
    if (seenUrlOrTitle.has(`u:${uKey}`) || (tKey.length >= 18 && seenUrlOrTitle.has(`t:${tKey}`))) {
      continue;
    }
    seenUrlOrTitle.add(`u:${uKey}`);
    if (tKey.length >= 18) seenUrlOrTitle.add(`t:${tKey}`);
    dedupedSignalsWithUrl.push(sig);
  }
  let selectedForDirectory: PublicSignal[];
  if (dedupedSignalsWithUrl.length <= maxDirectorySources) {
    selectedForDirectory = dedupedSignalsWithUrl;
  } else {
    const picked: PublicSignal[] = [];
    const seenPick = new Set<string>();
    const addBucket = (items: PublicSignal[], limit: number) => {
      let added = 0;
      for (const item of items) {
        if (added >= limit || picked.length >= maxDirectorySources) break;
        const k = normalizeUrlKey(item.sourceUrl);
        if (seenPick.has(k)) continue;
        seenPick.add(k);
        picked.push(item);
        added += 1;
      }
    };
    const cutoff120DaysMs = Date.now() - 120 * 24 * 60 * 60 * 1000;
    const isBreakingRecentSignal = (s: PublicSignal): boolean => {
      const inferredDate = inferPublishedDateFromMeta(s.publishedDate, s.title, s.sourceUrl);
      const parsedTs = Date.parse(inferredDate);
      if (Number.isFinite(parsedTs) && parsedTs >= cutoff120DaysMs) return true;
      return /\b(Q3\s*FY2?7|Q3\s*2026|9M\s*2026|Dec\s*2026|Nov\s*2026|Oct\s*2026)\b/i.test(`${s.title} ${s.summary}`);
    };
    // Reserve top slots [1..8] for breaking last-120-day earnings, C-suite transitions & M&A first!
    addBucket(dedupedSignalsWithUrl.filter(isBreakingRecentSignal), isMultiStage ? 8 : 5);
    addBucket(dedupedSignalsWithUrl.filter(isRelationshipSignal), isMultiStage ? 5 : 4);
    addBucket(dedupedSignalsWithUrl.filter(isPeopleSignal), isMultiStage ? 7 : 6);
    addBucket(dedupedSignalsWithUrl.filter(isFilingOrTechSignal), isMultiStage ? 6 : 5);
    addBucket(dedupedSignalsWithUrl, maxDirectorySources - picked.length);
    selectedForDirectory = picked;
  }

  const numberedSourcesDirectory = selectedForDirectory.map((s, idx) => {
    const cleanedSnippet = cleanExaSignalText(String(s.summary || ''));
    const maxLen = s.doNotMention
      ? 160
      : compactContext
        ? 260
        : isMultiStage
          ? isPeopleSignal(s)
            ? 640
            : 480
          : isPeopleSignal(s)
            ? 480
            : 360;
    return {
      number: idx + 1,
      title: s.title,
      sourceName: s.sourceName,
      sourceType: (s.sourceType || inferSourceType(s.sourceUrl, s.sourceName, s.origin)) as SourceType,
      publishedDate: inferPublishedDateFromMeta(s.publishedDate, s.title, s.sourceUrl),
      url: s.sourceUrl,
      doNotMention: s.doNotMention,
      snippet: cleanedSnippet.slice(0, maxLen),
    };
  });

  const publicSourcesDirectory = numberedSourcesDirectory.map(
    ({ number, title, sourceName, sourceType, publishedDate, url }) => ({
      number,
      title,
      sourceName,
      sourceType,
      publishedDate,
      url,
    })
  );

  // Exa-only mode (when no Deep Analysis LLM key is configured): assemble directly from Exa outputSchema if available
  const buildExaNativeFallback = () => {
    if (!exaStructuredBrief || Object.keys(exaStructuredBrief).length < 3) return null;
    const sellerName = String(sellerProfile.companyName || 'WhyLine').trim() || 'WhyLine';
    return buildBriefFromExaStructuredOutput(
      exaStructuredBrief,
      fallbackBrief,
      numberedSourcesDirectory,
      publicSourcesDirectory,
      today,
      companyName,
      sellerName,
      repIntake
    );
  };

  if (!creds.llmKey) {
    if (briefStage !== 'full' && briefStage !== 'audit_and_finalize') {
      return {
        status: 200,
        data: {
          mode: 'fallback',
          briefStage,
          apiDiagnostic: 'No LLM API key configured for multi-stage brief synthesis.',
        },
      };
    }
    const exaNativeBrief = buildExaNativeFallback();
    if (exaNativeBrief) {
      const cleanedExaBrief = finalizeBriefPipeline(exaNativeBrief as unknown as Record<string, unknown>);
      return {
        status: 200,
        data: {
          mode: 'live',
          groundingDisabled: true,
          exaSourceCount,
          exaResearchMode,
          signals: mergedSignals,
          brief: cleanedExaBrief,
          note: `Synthesized flagship Executive Brief via Live Deep Search (${exaResearchMode} · ${publicSourcesDirectory.length} verified primary sources).`,
        },
      };
    }
    const cleanedFallbackBrief = finalizeBriefPipeline({
      ...fallbackBrief,
      sourcesDirectory: publicSourcesDirectory,
    } as unknown as Record<string, unknown>);
    return {
      status: 200,
      data: {
        mode: liveSignals.length > 0 ? 'live' : 'fallback',
        groundingDisabled: true,
        exaSourceCount,
        exaResearchMode,
        signals: mergedSignals,
        brief: cleanedFallbackBrief,
        note:
          liveSignals.length > 0
            ? `${exaNote} No AI Analysis Engine key configured — assembled structured executive brief deterministically.`
            : 'No AI Analysis Engine or Deep Search key configured — generated deterministic Brief baseline. Add API keys in Connections for Live Deep Search synthesis.',
      },
    };
  }

  const safeNumberedSources = numberedSourcesDirectory.filter((s) => !s.doNotMention);
  const flaggedNumberedSources = numberedSourcesDirectory.filter((s) => s.doNotMention);
  const safeSignals = mergedSignals.filter((s) => !s.doNotMention);
  const hasConfirmedAttendee = Boolean(repIntake?.attendees && repIntake.attendees.trim());
  const targetPersonaTitle = String(account.meetingPersona || 'Chief Information Officer').trim();

  const systemPrompt = `You are WhyLine's flagship Executive Pre-Call Brief engine — producing an exhaustive, analyst-grade 60-Second Overview AND comprehensive 8-Section Full Executive Brief for enterprise sales teams.
TODAY'S EXACT DATE: ${today} (CURRENT YEAR: ${currentYear}).
${ZERO_GROUNDING_INSTRUCTION}

EDITORIAL STANDARD & ANALYTICAL BAR (MATCH & EXCEED TOP-TIER ANALYST BRIEFS):
1. TWO-SPEED DEPTH — CRISP 60-SEC CARD + DEEPLY GRANULAR FULL BRIEF:
   - Keep the **60-Second Overview** ("sixtySecondCard") ultra-scannable (crisp 18–22 word sentences).
   - Make the **Full Brief** (Sections 01–08, Account At A Glance, Tiered People Map, and Qualification Evidence) genuinely exhaustive, investigative, and specific — write multi-paragraph analysis (2–3 rich paragraphs where appropriate) citing exact numbers, dates, fiscal quarters, named programmes, vendor stacks, ExCo governance gaps, and commercial implications. NEVER write thin 1-sentence summaries in the Full Brief!
2. ANALYTICAL QUALITY BAR (THINK LIKE A SENIOR DEAL STRATEGIST, NOT A SUMMARISER):
   - Connect dots across sources: e.g., if a global sister firm launched a product built on the seller's platform while regional CEOs rank that exact problem #1, turn that gap into your core POV and killer question.
   - Surface structural governance realities: e.g., check whether the CIO/CTO actually sits on the Executive Committee or reports via the COO/CFO, and turn missing public disclosures (e.g., a regional alliance or internal stack statement that exists in neighbouring countries but not here) into a sharp discovery question.
   - Contrast source strength honestly: distinguish an executive confirmed on the company's own official contact/leadership page from an older self-reported profile that needs gentle confirmation.
3. SELLER–ACCOUNT RELATIONSHIP CHECK (CRITICAL — NEVER MISS PARTNERS OR EXISTING CUSTOMERS):
   - Inspect ALL sources for whether "${companyName}" (or its global/regional parent network) is ALREADY a partner, reseller, alliance, implementation practice, or customer of "${sellerProfile.companyName || 'the Seller'}" (e.g., Global Elite Partner, partner awards, products built on the seller's platform, or live deployments).
   - If an existing partner/customer relationship exists, state it upfront in "sellerRelationship", "sixtySecondCard.dealTypeSummary", "factYouCouldNotHaveKnown", "techEstate" (e.g., IN THE NETWORK / AT THIS ENTITY / PARTNER STATUS), and "pointOfView" — NEVER pitch a partner or customer as a cold net-new buyer!
4. SELLER WEBSITE-FIRST PRODUCT TAILORING, EXACT SPELLING & ZERO HARDCODED CLICHÉS:
   - Strictly spell the target company's name EXACTLY as "${companyName}" throughout the brief — never misspell it or substitute another company's name.
   - Ground EVERY recommendation, mapping row, tech-estate angle, and discovery question specifically in "${sellerProfile.companyName || 'the Seller'}"'s real products, modules, and language from SELLER PROFILE & SELLER WEBSITE INTELLIGENCE — NEVER invent internal buzzwords like "Super Intelligence Control Tower" unless literally present in the seller's own profile!
   - NEVER assume or mention a "90-day pilot" or "90-day proof of value" unless explicitly stated in the seller's own profile!
5. QUOTE RECENCY & ZERO INVENTED QUOTES ("THEIR WORDS, DATED"):
   - NEVER invent, fabricate, or paraphrase a quote, and NEVER attribute a quote to a generic "Spokesperson" or "Company Spokesperson".
   - Only populate "personProfile.inTheirOwnWords" or "accountAtAGlance.datedExecutiveQuotes" with EXACT verbatim phrases that visibly appear in one of the numbered source snippets above, attributed to a real named executive. If no verbatim executive quote appears in the snippets, omit "inTheirOwnWords" and keep "datedExecutiveQuotes" to verbatim factual phrases explicitly stated by named leaders in the sources.
6. STRICT FACTUAL, DATE & SOURCE-PERIOD DISCIPLINE (NO OVERSTATING SOURCES OR CONTRADICTING YOUR OWN CITATIONS):
   - SOURCE PERIOD FIDELITY (CRITICAL): Carry EVERY source's EXACT reporting period on every financial figure, KPI tile, revenue/headcount number, and timeline event (e.g., "H1 2022", "FY2024", "9M 2025"). NEVER project or relabel an older year's revenue/figure into ${currentYear} (e.g. NEVER label a 2022 figure as H1 ${currentYear} or FY${currentYear})! If a source is "Undated", NEVER stamp today's date (${today}) onto it and NEVER mark its claim "Known" — use "Assumed".
   - TEMPORAL AWARENESS — ELAPSED TARGET YEARS (CRITICAL): Today is ${today} (${currentYear}). Treat ANY target year strictly less than ${currentYear} (e.g. ${currentYear - 1}, ${currentYear - 2}) as ALREADY ELAPSED. NEVER ask prospective questions about "KPIs for ${currentYear - 1}" or targets "by ${currentYear - 1}" — instead frame them retrospectively: ask what happened to the ${currentYear - 1} target, what was achieved vs. carried over, and what the ${currentYear}/${currentYear + 1} next plan sets!
   - NEVER claim an executive sits on the Board of Directors unless a source explicitly states "Board of Directors" or "Board Member".
   - NEVER confuse a client-facing partner/alliance page (e.g. Oracle/Microsoft/SAP/ServiceNow alliance award) with the company's own internal IT stack — label client alliances accurately as "CLIENT ALLIANCE / PRACTICE" unless a source explicitly states internal deployment.
   - EVERY real named executive appearing in ANY numbered source (including /contacts/, /leadership, /governance/, or press releases) MUST be extracted into decisionMakers or whoElseToReach — NEVER list a role in searchedNotFound if ANY provided source already names the person holding it!
   - PRIMARY SOURCE RECENCY SUPERSEDES DOSSIER (CRITICAL): Whenever ANY dated primary source in NUMBERED SAFE PUBLIC PRIMARY SOURCES (SEC 8-K/10-Q/10-K, earnings press release, official company newsroom) reports a NEWER fiscal quarter OR a NEWER executive appointment/departure than the Account Intelligence Dossier, the NEWER dated primary source ALWAYS wins — discard the stale quarter and superseded executive completely! Also check ALL sources for whether "${companyName}" ALREADY uses "${sellerProfile.companyName || 'the Seller'}" internally (not just as a partner); if so, frame the conversation as expansion rather than net-new replacement.
   - CURRENCY FIDELITY (CRITICAL): NEVER relabel SAR, AED, QAR, GBP, or EUR figures as USD ($)! Preserve the EXACT currency printed in the source (e.g. "SAR 32.64B" or "SAR 2B", NEVER "$32.64B" or "$2B"). If adding USD context, divide accurately (SAR ÷ 3.75, AED ÷ 3.67).
   - INDUSTRY-ACCURATE REGULATORS: Map regulators strictly to the buyer's ACTUAL industry (Banking/Fintech -> SAMA/CBUAE; Telecom/Cloud -> CST & NCA ECC/CCC; Energy/Industrial -> NCA OTCC) — NEVER apply SAMA/CBUAE banking rules to a telecom or non-bank unless explicitly citing a banking subsidiary!
   - DEPARTED EXECUTIVES & SUBSIDIARIES: If a source reports an executive left or resigned in the last 12 months, note it in yearTimelineHygieneCheck and NEVER place the departed executive in the active decisionMakers buying committee. In companyCheck.excludedNamesakes, list ONLY unrelated namesake firms — NEVER list the account's own subsidiaries or divisions!
   - VOICE & FORMATTING: Plain-English, boardroom-grade prose. Zero AI clichés ("leverage", "synergy", "cutting-edge", "unlock", "transformative"). Separate distinct paragraphs with "\\n\\n". Append exact inline numbered citations [1] [2] (within [1]..[${numberedSourcesDirectory.length}]) after factual claims. Wrap the 1–3 sharpest numbers, dates, margins, deadlines, platform names, or decisive **2–6 word** phrases in ==gold highlights== (never highlight whole sentences or nest ** inside ==).
7. WEIGHTED MULTI-SIGNAL SYNTHESIS: Never treat a single generic signal ("mentioned AI") as sufficient. Combine converging triggers — leadership hires, earnings/margin pressures, fiscal windows, active tenders, digital/AI deployments, vendor partnerships, and strategic hiring — into a defensible "Why Now" thesis.
8. STRICT HONESTY & E5 VALIDATION:
   - Every label MUST be ONLY: "Known", "Assumed", "Hypothesis", "Gap", "Unknown", or "Seller says".
   - Every "Known" item MUST cite an exact verbatim sourceUrl from the provided list (or be "Rep context") AND a real dated source whose reporting period matches the claim. Never invent quotes, dates, executive names, or case studies.
   - PROOF POINT HONESTY & ZERO PLACEHOLDERS: Include proofPoint.publicExample ONLY if evidenced in seller wins or supplied sources. NEVER emit fill-in-the-blank bracket placeholders like "[Process]", "[Metric]", "[Outcome]", "[X%]", "[N weeks]", or "[Similar ...]". If sellerProfile.wins is empty and no verified public seller case study exists, set proofPoint.template to "" and proofPoint.permissionNote to "Add one customer win in Workspace Setup to include a tailored proof point in this brief.".
9. DO-NOT-RAISE SELF-CONSISTENCY: Flagged sensitive signals AND every topic listed in personaDoAndDoNot.doNotRaise MUST NEVER appear in sixtySecondCard, meetingBridge, rapportHooks, factYouCouldNotHaveKnown, sayThisThenAskThis, personaDoAndDoNot.dos, personProfile.publicVoice, or objections. Put them ONLY in personaDoAndDoNot.doNotRaise and note them discreetly in yearTimelineHygieneCheck.
10. PERIOD & HEADQUARTERS PRECISION: Never mix figures from different reporting periods (e.g., never cite H1 2026 operating income or YoY growth under a "9M 2026" heading — match every figure strictly to the exact period stated in its source). For headquarters, always state the company's legal/registered headquarters city (e.g. Fujairah for National Bank of Fujairah). Never output internal tokens like "(GAP)" or "(N/A (...))".
10. PUBLIC PRIMARY SOURCES ONLY: Never cite LinkedIn scrapers, Lusha, Apollo, or ZoomInfo.
11. E2 REP CONTEXT OVERRIDE: If account.repIntake.repKnownContext is provided, treat it as "Known" (Rep context) and override conflicting web results. Respect account.repIntake.avoidTopics in doNotRaise & doNots.
12. BUYER-VS-COMPETITOR CLARITY: "${companyName}" is the target account "${sellerProfile.companyName || 'the Seller'}" is engaging. Treat direct seller competitors (${Array.isArray(sellerProfile.competitors) && sellerProfile.competitors.length > 0 ? sellerProfile.competitors.join(', ') : 'incumbent vendors'}) STRICTLY as incumbent tools or competitive alternatives.
13. STRICT WHITE-LABEL COPY, CONSULTATIVE MEETING-1 DISCIPLINE & GEOGRAPHY FIDELITY:
    - NEVER mention "SalesMotion", "Salesmotion", "Exa", "Exa.ai", "Gemini", "LLM", "Super Intelligence Control Tower", or internal tags/rules like "[ProductSpec]", "[Wins]", "[win-1]", "[Dossier]", "[Profile]", "Behaviour 12", "Behaviour 13", "Rule 12", or "Spec 09" inside generated JSON values — attribute facts to their actual publisher, filing, company release, or "public sources".
    - CONSULTATIVE FIRST-MEETING RESTRAINT: Keep "sixtySecondCard.yourView", "meetingBridge.openWith", and ALL 5 "meetingBridge.questions" buyer-centric — NEVER put seller marketing stats (e.g., "75% reduction", "48-hour read-only") or leading product pitches into "yourView" or Discovery Questions (especially Q5!). Keep "rapportHooks" personal/career-oriented with a natural follow-up question where possible.
    - GEOGRAPHY & REGION FIDELITY: Match cloud regions, residency laws, and regulators strictly to "${account.region || 'in-country'}" (e.g., for Saudi Arabia / KSA accounts cite KSA sovereign regions & NCA/CST/CMA/SAMA — NEVER pitch UAE AWS regions like "me-central-1" or UAE regulator CBUAE to a KSA buyer!).
    - FIRST-PERSON QUOTES ONLY: In "accountAtAGlance.datedExecutiveQuotes", include ONLY genuine recent (${currentYear - 2}–${currentYear}) first-person quotes spoken by a named executive — NEVER wrap third-person press-release summaries like "Company X says it won..." in quote marks!
    - INLINE CITATIONS: Write multiple citations as separate brackets "[1] [4]" (NEVER "[1, 4]"). Put inline citations in prose/detail fields ONLY, NEVER in short titles like "sellerRelationship.status". Output strictly valid JSON matching the exact schema requested.`;

  const sharedContextBlock = `TODAY'S DATE: ${today} (CURRENT YEAR: ${currentYear} — any target year < ${currentYear} is elapsed; carry each source's own reporting period on every financial figure and never project older figures into ${currentYear})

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

SELLER PROFILE (PRIMARY SOURCE: COMPANY WEBSITE + ENTERED DETAILS):
${JSON.stringify(
  {
    companyName: sellerProfile.companyName,
    website: sellerWebsite || undefined,
    servicesProvided: servicesProvided || undefined,
    additionalServices: additionalServices || undefined,
    productSpec: sellerProfile.productSpec,
    competitors: sellerProfile.competitors,
    whyCustomersPickUs: sellerProfile.whyCustomersPickUs,
    wins: sellerProfile.wins,
  },
  null,
  2
)}
${
  sellerWebsiteSummary
    ? `\nSELLER WEBSITE INTELLIGENCE (crawled directly from ${sellerWebsite} — primary truth for what ${sellerProfile.companyName || 'the seller'} sells, modules, recent strategic moves, and partner ecosystem):\n${sellerWebsiteSummary.slice(0, compactContext ? 1200 : 1700)}\n`
    : ''
}
NUMBERED SAFE PUBLIC PRIMARY SOURCES — PRIMARY TRUTH (cite inline as [number] and copy verbatim url; ALWAYS prioritize the newest dated 2026 sources here over older background summaries below!):
${JSON.stringify(safeNumberedSources)}

NUMBERED FLAGGED DO-NOT-MENTION SOURCES (internal awareness & doNotRaise ONLY, NEVER in openers, rapportHooks, meetingBridge, or sixtySecondCard):
${JSON.stringify(flaggedNumberedSources)}
${
  exaSynthesizedOverview
    ? `\nDEEP WEB RESEARCH SYNTHESIS OVERVIEW (grounded in numbered sources above):\n${exaSynthesizedOverview.slice(0, compactContext ? 1000 : 1400)}\n`
    : ''
}${
  adjacentRolesFromHiring.length > 0
    ? `ADJACENT ROLES & ACTIVE HIRING STAKEHOLDERS DETECTED (MUST inform decisionMakers, whoElseToReach & techEstate):\n- ${adjacentRolesFromHiring.slice(0, 10).join('\n- ')}\n`
    : ''
}${
  accountIntelligenceDossier
    ? `SUPPLEMENTAL BACKGROUND DOSSIER (may lag newest quarter or recent executive transitions — ALWAYS prefer newer dated 2026 primary sources above if they report a newer quarter, newer revenue/guidance, or a newer CFO/CEO/CRO!):\n${accountIntelligenceDossier.slice(0, compactContext ? 1800 : 2600)}\n`
    : ''
}`;

  const personStep2Rule = hasConfirmedAttendee
    ? `Profile the confirmed attendee from repIntake.attendees (matchType: "confirmed").`
    : `STEP 2 ATTENDEE WAS SKIPPED — PROACTIVELY SUGGEST THE CLOSEST REAL NAMED EXECUTIVE! Scan ALL provided sources and the account dossier for the real named executive at "${companyName}" whose remit best aligns with "${targetPersonaTitle}" (including CTO, CIO, Chief Digital Officer, CISO, Head of Technology & Alliances, or SVP/VP Technology). Put their real full name in personProfile.name, exact verified title in roleSubtitle, set matchType: "suggested", and note in titleDiscrepancyNote that they are a suggested contact to confirm. ONLY fall back to "${targetPersonaTitle}" (matchType: "role_fallback") if ZERO relevant named executives exist in the sources.`;

  const userPromptPartA = `Synthesize PART A (60-Second Overview, Account At A Glance, Sections 01–04: Meeting Plan, Script, Objections, Person Profile & Last-12-Months Timeline) of WhyLine's flagship Executive Brief JSON for "${companyName}" using ONLY the verified evidence below.

${sharedContextBlock}

PERSON PROFILE INSTRUCTION: ${personStep2Rule}

Return strictly valid JSON matching this EXACT schema (embed inline [1] [2] citations and 2–6 word ==gold highlights==; keep sixtySecondCard crisp and make ALL Full Brief sections deeply granular, multi-paragraph, and exhaustive — NEVER thin stubs, generic placeholders, invented quotes, or unnamed executives when their real name appears in the sources!):
{
  "companyCheck": { "matchedEntity": "string (exact legal entity, regional scope, ticker/HQ, parent vs regional boundaries)", "parentGroup": "optional string", "excludedNamesakes": ["similarly named entities or sibling member firms to avoid confusing"] },
  "sellerRelationship": {
    "status": "e.g. 'Global Partner, Reseller & Potential Expansion Account' or 'Existing Customer — Expansion' or 'Net-New Prospect'",
    "detail": "2-3 specific sentences stating any verified partner, reseller, alliance, award, or customer link between this account (or its global network) and the seller + [n]",
    "isExistingPartnerOrCustomer": false,
    "label": "Known|Assumed|Gap",
    "sourceName": "optional",
    "sourceUrl": "exact verbatim URL or omit"
  },
  "accountAtAGlance": {
    "entitySummary": "2-3 crisp sentences defining exact legal/regional scope, headcount, countries, recent mergers/acquisitions, and parent vs regional boundaries + [n]",
    "kpiTiles": [
      { "value": "e.g. $13.3B or 34,600+ or 20.5% or 31 Dec", "label": "concise 4-8 word metric description", "claimLabel": "Known|Assumed", "sourceName": "optional", "sourceUrl": "verbatim URL or omit" }
    ],
    "datedExecutiveQuotes": [
      { "quote": "EXACT verbatim recent (2025-2026) phrase or direct quote copied directly from a source snippet above — NEVER invent or attribute to generic Spokesperson", "speakerAndContext": "Real Named Executive, Title, exact report/earnings/interview context and exact date + [n]", "date": "MMM YYYY or YYYY-MM-DD", "label": "Known|Assumed", "sourceName": "optional", "sourceUrl": "verbatim URL or omit" }
    ],
    "missingDocumentInsight": "3-4 substantive sentences identifying a strategic public disclosure, regional alliance announcement, or financial/tech statement that SHOULD exist publicly and does NOT — ending with the exact question that turns this absence into leverage + [n]",
    "missingDocumentLabel": "Known|Assumed|Gap"
  },
  "factYouCouldNotHaveKnown": {
    "text": "2-3 crisp sentences revealing the single sharpest, most non-obvious dated public fact connecting this account to the seller's space — with ==gold highlight== and [n]",
    "label": "Known|Assumed",
    "sourceName": "string",
    "sourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context",
    "sourceUrl": "exact verbatim URL from numbered list above or omit"
  },
  "youLeaveWith": "Concrete dated next-session exit goal naming specific stakeholder + minimum fallback answers to secure, with ==gold highlight==",
  "sixtySecondCard": {
    "who": "2-3 crisp sentences: executive pedigree, tenure, prior employers, and operating style + [n] + ==gold highlight==",
    "whoLabel": "Known|Assumed",
    "dealTypeSummary": "e.g. To confirm — customer, partner & channel at once, or Expansion assumed, or New business · sit alongside",
    "yourView": "2-3 crisp sentences: sharpest evidence-backed commercial POV + timing window + [n] + ==gold highlight==",
    "askThem": "1 razor-sharp verbatim killer question (do NOT wrap in extra quotes)",
    "leaveWith": "1-2 crisp sentences: concrete next step + fallback names/answers to confirm",
    "goldenRule": "1-2 sentences: single tactical positioning rule for the room with ==gold highlight==",
    "whyNow": "1 crisp headline trigger without == wrapping the whole string",
    "whyNowLabel": "Known|Assumed|Hypothesis",
    "whyNowSource": "string",
    "whyNowSourceUrl": "exact verbatim URL from numbered list above or omit",
    "whyNowSourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context",
    "stakeholderFocus": "string",
    "commercialAngle": "string",
    "timingActBy": "string"
  },
  "meetingObjectives": [
    { "title": "Build rapport and trust", "detail": "2-3 detailed sentences tailored to this executive and account with ==gold highlight== and [n]", "label": "Seller says|Known|Assumed", "jumpTarget": "brief-m3", "jumpLabel": "Who they are →" },
    { "title": "Bring a point of view they can correct", "detail": "2-3 detailed sentences stating the exact commercial tension to put on the table with ==gold highlight== and [n]", "label": "Hypothesis", "jumpTarget": "brief-m6", "jumpLabel": "How we got there →" },
    { "title": "Show it has been done before", "detail": "2-3 detailed sentences naming the strongest peer/network proof point and exact second-meeting ask with ==gold highlight== and [n]", "label": "Seller says", "jumpTarget": "brief-m1-proof", "jumpLabel": "Your proof point →" }
  ],
  "meetingPlan": {
    "shortCallRule": "If they give you 20 minutes instead of 45, keep the opener, the first two questions, and the close.",
    "blocks": [
      { "window": "0–5 min", "phase": "Rapport, then why you came", "goal": "string", "guidance": "Detailed tactical guidance for this exact executive" },
      { "window": "5–20 min", "phase": "They talk · Opener & Qs 1–2", "goal": "string", "guidance": "Detailed tactical guidance" },
      { "window": "20–30 min", "phase": "Your view, as something to correct", "goal": "string", "guidance": "Detailed tactical guidance" },
      { "window": "30–40 min", "phase": "Their questions & objections", "goal": "string", "guidance": "Detailed tactical guidance" },
      { "window": "40–45 min", "phase": "Agree the date before you stand up", "goal": "string", "guidance": "Detailed tactical guidance" }
    ]
  },
  "rapportHooks": [
    { "text": "Specific dated public rapport hook with ==gold highlight== and [n]", "label": "Known|Assumed", "sourceName": "string", "sourceUrl": "verbatim URL or omit" }
  ],
  "meetingBridge": {
    "openWith": "2-3 natural plain-English sentences referencing public homework + [n], NO flagged signals",
    "openWithLabel": "Known|Assumed",
    "questions": ["Sharp tailored discovery question 1 + [n]", "Question 2 + [n]", "Question 3 + [n]", "Question 4 + [n]", "Question 5 + [n]"],
    "questionLabels": ["Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis"],
    "closeWith": "Give-get verbatim close to lock the next working session date and named stakeholder"
  },
  "proofPoint": {
    "template": "Detailed 60-second peer/network story grounded in real seller capabilities",
    "publicExample": "optional detailed verified public customer or partner story ONLY if present in seller wins or sources above + [n]",
    "permissionNote": "Honest note on customer naming permission / whether a matching public story was found",
    "label": "Known|Seller says",
    "sourceUrl": "optional verbatim URL"
  },
  "objections": [
    { "objection": "MANDATORY: Output 5-6 distinct realistic buyer pushback quotes covering budget, residency, incumbent tools, timing, internal team & status quo", "response": "Substantive 2-4 sentence commercial counter tailored to this account with ==gold highlight== and [n]", "label": "Known|Assumed|Hypothesis", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
  ],
  "personProfile": {
    "name": "${
      hasConfirmedAttendee
        ? 'Full name of the confirmed attendee from repIntake.attendees'
        : `Real full name of the closest-matching suggested executive at ${companyName} found in the sources/dossier above — ONLY use "${targetPersonaTitle}" if ZERO relevant named executives exist`
    }",
    "matchType": "${hasConfirmedAttendee ? 'confirmed' : 'suggested|role_fallback'}",
    "roleSubtitle": "Exact verified title, company, office/division, and actual city/country where this executive is based + tenure if known",
    "summary": "Substantive 2-paragraph executive profile separated by \\n\\n covering pedigree, remit, prior platform builds/mergers, and decision authority + [n] + ==gold highlight==",
    "titleDiscrepancyNote": "optional string (confirm official source strength vs title variants, or note suggested contact to confirm + [n])",
    "tenureHeading": "NOT NEW IN ROLE|NEW IN ROLE|AUTHORITY & TENURE",
    "tenureWarning": "2-3 concrete sentences on tenure, ownership mindset, reporting line to ExCo/CEO, and political guardrails + [n]",
    "trackRecord": "Detailed 2-3 sentences on prior ERP/platform deliveries, mergers, or major programmes they led + [n]",
    "publicVoice": "2-3 sentences on conference panels, reports, interviews, or advisory boards (or note honestly if quiet publicly) + [n]",
    "careerTimeline": [
      { "period": "EXACT YEARS OR PERIOD", "detail": "2 substantive sentences on role, employer, and concrete delivery with ==gold highlight== and [n]", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
    ],
    "careerHighlights": ["PERIOD — Concise dated career milestone matching careerTimeline with ==gold highlight== and [n]"],
    "whatTheyKnowCold": "2-3 specific sentences on exact systems, ERP/shared-services operations, mergers, or domains this executive knows cold so the rep never lectures or oversimplifies + [n]",
    "inTheirOwnWords": "ONLY an actual verbatim quote copied from a source snippet above attributed to this exact person (omit if none exists — NEVER fabricate!)",
    "inTheirOwnWordsSource": "optional sourceName + exact date/year (omit if no genuine quote)",
    "inTheirOwnWordsCoaching": "1-2 sharp coaching sentences on how to mirror their vocabulary and priorities",
    "traits": [
      { "title": "Short 2-4 word behavioral trait", "detail": "2 crisp sentences explaining how they operate based on their career path" }
    ]
  },
  "personaDoAndDoNot": {
    "personaTitle": "string",
    "dos": ["5 concrete, account-specific Dos with ==gold highlight=="],
    "doNots": ["5 concrete, account-specific Do Nots (including title/remit traps)"],
    "beforeYouGoInVerify": ["4-5 exact facts to verify internally or live before pitching"],
    "doNotRaise": ["3-5 sensitive topics, flagged Do-Not-Mention signals, gossip, or premature commercial traps NOT to raise"]
  },
  "yearTimelineHygieneCheck": "1-2 sentence upfront check on whether any cyber incident, regulator action, layoffs, or sudden tech leadership exit occurred in the last 12 months (discreet internal summary if flagged).",
  "yearTimeline": [
    { "date": "DD MMM YYYY or YYYY-MM-DD (reverse chronological — newest first, spanning full last 12 months, skipping noisy daily stock-price-dip clickbait)", "event": "Detailed 2-3 sentence dated strategic company event (earnings, M&A, acquisitions, platform launches, partnerships, hiring, tech programmes, executive appointments) with exact figures, ==gold highlight== and [n]", "label": "Known|Assumed", "isMajor": true, "sourceName": "string", "sourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context", "sourceUrl": "verbatim URL or omit" }
  ]
}

PART A DEPTH TARGETS: sellerRelationship + accountAtAGlance (4 kpiTiles, 3-5 verbatim datedExecutiveQuotes if present in sources, rich missingDocumentInsight), 3 rich meetingObjectives, 5 meetingPlan.blocks, 3-4 rapportHooks, 5 meetingBridge.questions, 6-7 sharp objections (2-4 sentence counters), 4-6 personProfile.careerTimeline milestones, whatTheyKnowCold, 6 personProfile.traits, 5 dos, 5 doNots, 6-9 strategic yearTimeline events spanning 2025-2026.`;

  const userPromptPartB = `Synthesize PART B (Sections 05–08: Five Executive Answers, Technology Estate, Point of View & Goal-to-Pitch Map, Tiered Buying Committee & People Map, Competitors/Alternatives, ALL 8 MEDDPICC Qualification Rows, Post-Meeting Criteria & Searched-Not-Found) of WhyLine's flagship Executive Brief JSON for "${companyName}" using ONLY the verified evidence below.

${sharedContextBlock}

PERSON PROFILE INSTRUCTION (align your IN THE ROOM decisionMaker with this): ${personStep2Rule}

Return strictly valid JSON matching this EXACT schema (embed inline [1] [2] citations and 2–6 word ==gold highlights==; make ALL sections deeply granular, multi-paragraph, and exhaustive — extract EVERY real named executive appearing in the sources above and NEVER mark a role as not found if ANY source names who holds it!):
{
  "fiveAnswers": [
    { "question": "1. How does it make money?", "answer": "Deep 2-paragraph analysis separated by \\n\\n covering revenue model, key divisions, client mix, and regional footprint with ==exact figures== and [n]", "implication": "Concrete 1-2 sentence commercial so-what", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "2. How healthy is it?", "answer": "Deep 2-paragraph analysis separated by \\n\\n covering revenue, profit/margin, growth, cash/capex or partnership funding reality with ==exact figures== and [n]", "implication": "Concrete 1-2 sentence funding implication", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "3. What do the leaders want?", "answer": "Deep 2-paragraph analysis separated by \\n\\n naming CEO/CFO/ExCo stated strategic goals, AI/security investment targets, and growth mandates with ==gold highlight== and [n]", "implication": "Concrete 1-2 sentence commercial implication", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "4. What outside pressure applies?", "answer": "Deep 2-paragraph analysis separated by \\n\\n covering regulatory mandates, sovereign data/AI rules, competitive shifts, and margin/cost pressures with ==gold highlight== and [n]", "implication": "Concrete 1-2 sentence buyer implication", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "5. Who owns the problem?", "answer": "Deep 2-paragraph analysis separated by \\n\\n mapping internal ownership across ExCo, CIO/CTO, CISO, COO, Chief AI Officer, Alliances, Regulatory/Compliance, and delivery leads + [n]", "implication": "Concrete 1-2 sentence sponsor cue", "implicationLabel": "Hypothesis", "label": "Known|Assumed|Hypothesis|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
  ],
  "techEstate": {
    "tiles": [
      { "category": "MANDATORY: Output 6-8 distinct tiles (e.g. CORE PLATFORM / CLOUD & HYPERSCALERS / AI & DATA CENTERS / CYBERSECURITY & SUBSIDIARIES / CLIENT ALLIANCE / PARTNER ECOSYSTEM / ERP & INTERNAL IT / GOVERNANCE & GRC)", "detail": "Detailed 2-3 sentence factual breakdown naming real platforms, JVs, acquisitions, partnerships (distinguish client alliances vs internal stack honestly!), OR honest GAP tiles where internal estate is not public — with ==gold highlight== and [n]", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
    ],
    "clearOutNote": "2-3 sentences on platform consolidation, post-merger/JV integration, or vendor scrutiny + [n]",
    "whatItMeansForYou": "2-3 substantive sentences on how ${sellerProfile.companyName || 'the seller'} fits cleanly alongside their real stack + [n]"
  },
  "pointOfView": {
    "whatTheyWant": "2-3 detailed sentences with exact executive/financial numbers, ==gold highlight== and [n]",
    "whatNumbersAllow": "2-3 detailed sentences on funding model, capex/margin economics, and investment reality with ==gold highlight== and [n]",
    "whereYouFit": "2-3 detailed sentences connecting ${sellerProfile.companyName || 'the seller'}'s real website modules & capabilities directly to their gap with ==gold highlight== and [n]",
    "thesis": "Rich 2-paragraph commercial point of view separated by \\n\\n weaving converging multi-signal triggers into a bold testable hypothesis + [n] + ==gold highlight==",
    "testQuestion": "Exact verbatim question to test your POV live (do NOT wrap in extra quotes)",
    "fallbackPivot": "2 concrete sentences: if they say thread 1 is handled, exact second thread to pivot to",
    "mappingCue": "Bring row 1 to the meeting. Keep the remaining rows for when they open the door."
  },
  "mappingRows": [
    { "companyGoal": "MANDATORY: Output 4-5 distinct goal-to-pitch rows with ==gold highlight== and [n]", "goalLabel": "Known|Assumed|Hypothesis", "personaPriority": "Detailed persona priority + [n]", "personaPriorityLabel": "Known|Assumed", "likelyProblem": "Specific operational/commercial friction + [n]", "likelyProblemLabel": "Assumed|Hypothesis", "whereYouFit": "Specific seller module/capability fit", "questionToTest": "Verbatim discovery question (do NOT wrap in extra quotes)" }
  ],
  "decisionMakers": [
    { "name": "MANDATORY: Output 6-9 distinct named executives from the sources above (CEO, CFO, CTO, CIO, CISO, Chief AI Officer, Chief Regulatory/Compliance, COO, Strategy/Business/Alliances/Subsidiary CEOs) — ONLY use role title if genuinely absent from all sources", "title": "Exact verified executive title", "statusNote": "e.g. In the meeting | Executive Committee · joined Oct 2026 | Confirmed on company page", "tier": "above|meeting|beside|under", "badgeTag": "SETS THE AGENDA|LIKELY SIGNS|NATURAL SPONSOR|INFLUENCER|IN THE ROOM|OWNS ALLIANCES|TO CONFIRM", "roleInDecision": "2-3 concrete sentences on decision power, reporting line, prior background, and relevance to this seller conversation + [n]", "label": "Known|Assumed|Hypothesis|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
  ],
  "whoElseToReach": [
    { "role": "Named person or Role (in strict priority order, including internal seller alliance team first if partner)", "reason": "1-2 concrete sentences on why and how to approach via your sponsor + [n]", "label": "Known|Assumed|Hypothesis|Seller says", "sourceUrl": "optional verbatim URL" }
  ],
  "whoElseToReachReferralAsk": "1 crisp verbatim quote to ask your meeting contact for the exact introduction",
  "peopleMapInsights": {
    "structuralFact": "2 crisp sentences on a key org-chart/governance reality to carry into the room + [n]",
    "profileVerificationWarning": "2-3 sentences contrasting which named executives are confirmed on official company pages vs older/self-reported profiles that must be verified gently in conversation + [n]",
    "missingRoles": [
      { "roleTitle": "e.g. Regional Practice Lead or Internal Platform Owner", "whyItMatters": "1-2 sentences on why this role matters and is not publicly named", "actionTag": "ASK" }
    ],
    "internalWarmIntroTip": "2 concrete sentences on an internal warm-intro path from the seller's own side + [n]"
  },
  "qualificationEvidence": [
    { "element": "Metrics", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences on what public evidence shows today + [n]", "questionToMoveIt": "Exact verbatim discovery question", "evidenceNeededBeforeCommit": "Concrete buyer-verified proof needed before commit", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Economic buyer", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Decision criteria", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Decision process", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Paper process", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Implicate pain", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Champion", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Competition", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" }
  ],
  "alternatives": [
    { "name": "MANDATORY: Output 3-4 distinct competitors/alternatives (including seller competitors & internal build/status quo)", "type": "string", "whyThem": "2 sentences tailored to this specific competitor/alternative", "whereYouWin": "2 sentences", "whereAtRisk": "2 sentences", "label": "Known|Assumed|Hypothesis" }
  ],
  "postMeetingCheck": {
    "painPrompt": "Specific 2-sentence prompt",
    "budgetPrompt": "Specific 2-sentence prompt",
    "timingPrompt": "Specific 2-sentence prompt referencing actual fiscal year-end or programme timing if in sources + [n]",
    "timingLabel": "Known|Assumed",
    "pursueCriteria": "Specific criteria to pursue",
    "nurtureCriteria": "Specific criteria to nurture",
    "dropCriteria": "Specific criteria to drop"
  },
  "sayThisThenAskThis": [
    { "id": "st-1", "sayThis": "Natural 1-2 sentence statement", "thenAsk": "Sharp follow-up question", "label": "Known|Assumed|Hypothesis" },
    { "id": "st-2", "sayThis": "Natural 1-2 sentence statement", "thenAsk": "Sharp follow-up question", "label": "Known|Assumed|Hypothesis" }
  ],
  "searchedNotFound": ["5-7 concrete, specific items genuinely checked and NOT found in the sources above (NEVER list a role whose real name WAS found in the sources!)"]
}

PART B DEPTH TARGETS: 5 deep 2-paragraph fiveAnswers, 7-9 specific techEstate.tiles, 4-5 mappingRows, 7-10 named tiered decisionMakers, 2-3 missingRoles GAP cards, peopleMapInsights, 5-7 ordered whoElseToReach, 3-4 tailored alternatives, ALL 8 qualificationEvidence MEDDPICC rows, 5-7 accurate searchedNotFound items.`;

    const verifyExaUrl = (rawUrl: unknown): string | undefined => {
    const s = rawUrl ? String(rawUrl).trim() : '';
    if (!s) return undefined;
    if (verifiedSignalUrls.size === 0 || verifiedSignalUrls.has(normalizeUrlKey(s))) return s;
    return undefined;
  };

  // Deterministic verbatim quote grounding verifier: rejects fabricated "Spokesperson" quotes
  // or invented wording that does not actually appear in the supplied primary source snippets.
  const normalizedSourceTexts = numberedSourcesDirectory.map((s) =>
    `${s.title} ${s.snippet}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
  const fullSourceCorpus = [
    ...normalizedSourceTexts,
    exaSynthesizedOverview
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  ]
    .filter(Boolean)
    .join(' | ');
  const QUOTE_STOPWORDS = new Set([
    'that', 'this', 'with', 'from', 'have', 'will', 'your', 'their', 'about', 'into',
    'more', 'than', 'also', 'been', 'were', 'they', 'them', 'what', 'when', 'where',
    'which', 'while', 'across', 'through', 'towards', 'toward', 'being', 'over',
  ]);
  const isQuoteGroundedInSources = (quoteText: string, speakerContext = ''): boolean => {
    const cleanQ = quoteText.trim();
    if (!cleanQ || cleanQ.length < 12) return false;
    if (/^(?:n\/a|none|not available|no direct|no verbatim)/i.test(cleanQ)) return false;
    // Reject generic "Spokesperson" quotes unless a verbatim 5-word phrase matches a source
    const isGenericSpokesperson = /\bspokesperson\b/i.test(speakerContext);
    const normQ = cleanQ
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const words = normQ.split(' ').filter(Boolean);
    if (words.length < 4) return false;
    // Check for any verbatim 4-word contiguous n-gram match (5-word if generic spokesperson)
    const ngramLen = isGenericSpokesperson ? Math.min(5, words.length) : Math.min(4, words.length);
    for (let i = 0; i <= words.length - ngramLen; i += 1) {
      const phrase = words.slice(i, i + ngramLen).join(' ');
      if (fullSourceCorpus.includes(phrase)) return true;
    }
    if (isGenericSpokesperson) return false;
    // Secondary check: >= 65% of meaningful content words appear inside the SAME source snippet
    const contentWords = Array.from(
      new Set(words.filter((w) => w.length >= 4 && !QUOTE_STOPWORDS.has(w)))
    );
    if (contentWords.length < 3) return false;
    return normalizedSourceTexts.some((srcText) => {
      let hits = 0;
      for (const cw of contentWords) {
        if (srcText.includes(cw)) hits += 1;
      }
      return hits / contentWords.length >= 0.65;
    });
  };

  try {
    const isVercelEnv = Boolean(getEnv('VERCEL'));
    const totalBriefCeilingMs = isVercelEnv ? 54000 : 90000;
    const perCallCapMs = isVercelEnv ? 48000 : 80000;

    const runBriefPart = async (
      partPrompt: string,
      modelCandidates: string[],
      maxTokens = 10240,
      customSystemPrompt?: string
    ): Promise<Record<string, unknown>> => {
      const remainingLlmMs = Math.max(
        14000,
        Math.min(perCallCapMs, totalBriefCeilingMs - (Date.now() - briefStartedAt))
      );
      const raw = await callLlm({
        provider: creds.llmProvider,
        apiKey: creds.llmKey,
        systemPrompt: customSystemPrompt || systemPrompt,
        userPrompt: partPrompt,
        expectJson: true,
        modelCandidates,
        maxTokens,
        timeoutMs: remainingLlmMs,
      });
      return extractJsonObject(raw);
    };

    // Flagship multi-stage models: each focused stage gets its own dedicated 60s Vercel window.
    // On normal pass try Gemini 3 Flash first (capped at 26s so flash-lite always gets a turn);
    // on compactContext retry start directly with fast flash-lite then 3-flash.
    const stagePrimaryModels = compactContext
      ? ['gemini-3.1-flash-lite-preview', 'gemini-3-flash-preview']
      : ['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview'];
    const primaryModels = [
      'gemini-3.1-flash-lite-preview',
      'gemini-3-flash-preview',
    ];
    const fastFallbackModels = [
      'gemini-3.1-flash-lite-preview',
      'gemini-3-flash-preview',
    ];

    const unwrapAndValidateStage = (
      rawObj: Record<string, unknown>,
      validator: (obj: Record<string, unknown>) => boolean,
      stageLabel: string
    ): Record<string, unknown> => {
      if (validator(rawObj)) return rawObj;
      // Auto-unwrap if the model wrapped the response in a single top-level key e.g. { "stage3": { ... } }
      const keys = Object.keys(rawObj);
      if (keys.length === 1) {
        const inner = rawObj[keys[0]];
        if (inner && typeof inner === 'object' && !Array.isArray(inner) && validator(inner as Record<string, unknown>)) {
          return inner as Record<string, unknown>;
        }
      }
      throw new Error(`Stage ${stageLabel} returned incomplete JSON schema (keys: ${keys.slice(0, 6).join(', ')})`);
    };

    const runPartWithRetry = async (
      partPrompt: string,
      models = primaryModels,
      maxTokens = 10240,
      customSystemPrompt?: string,
      validator?: (obj: Record<string, unknown>) => boolean,
      stageLabel = 'brief'
    ): Promise<Record<string, unknown>> => {
      const exec = async (mList: string[]) => {
        const obj = await runBriefPart(partPrompt, mList, maxTokens, customSystemPrompt);
        return validator ? unwrapAndValidateStage(obj, validator, stageLabel) : obj;
      };
      try {
        return await exec(models);
      } catch (err) {
        if (totalBriefCeilingMs - (Date.now() - briefStartedAt) >= 14000) {
          await new Promise((r) => setTimeout(r, 900));
          return await exec(fastFallbackModels);
        }
        throw err;
      }
    };

    const lockedSpineBlock = verifiedFactSpineInput
      ? `\nLOCKED CANONICAL FACT SPINE (established in Stage 2 — STAY 100% CONSISTENT on entity name, currency, latest reporting period, confirmed executive names/titles, verified quotes, and seller relationship; NEVER contradict these facts):\n${JSON.stringify(verifiedFactSpineInput, null, 2)}\n`
      : '';

    // =========================================================================
    // STAGE 2: Verified Fact Spine + 60-Sec Overview + Sections 01–02
    // =========================================================================
    if (briefStage === 'spine_and_opening') {
      const stage2Prompt = `Synthesize STAGE 2 of 5 (Canonical Verified Fact Spine, 60-Second Overview, Account At A Glance, and Sections 01–02: Meeting Plan, Script & Objections) for "${companyName}" using ONLY the verified evidence below.
STRICT REMINDERS: Today is ${today} (${currentYear}). Attach the source's exact reporting period to every KPI tile & financial figure (never project an older year's figure into ${currentYear}). Any target year < ${currentYear} is elapsed (never ask future-tense questions about ${currentYear - 1} KPIs/targets). Never emit bracket placeholders like [Process], [Metric], or [Outcome] in proofPoint. Strictly spell the account "${companyName}".

${sharedContextBlock}

PERSON PROFILE INSTRUCTION: ${personStep2Rule}

Return strictly valid JSON matching this EXACT schema (embed inline [1] [2] citations and 2–6 word ==gold highlights==; keep sixtySecondCard crisp and make Sections 01–02 deeply granular and boardroom-ready; lock all canonical facts cleanly in "verifiedFactSpine" so Stages 3 and 4 stay 100% consistent!):
{
  "verifiedFactSpine": {
    "canonicalEntity": "Exact legal entity name, regional scope, HQ city, and parent vs subsidiary boundary",
    "primaryCurrency": "Exact currency printed in latest filings (e.g. SAR, AED, GBP, USD — NEVER convert or relabel)",
    "latestFinancialPeriod": "Most recent financial period present in sources (e.g. FY2025 / 9M 2026 / Q3 2026)",
    "verifiedKeyFigures": ["4-6 locked factual financial/scale figures with exact currency and [n]"],
    "confirmedExecutives": [
      { "name": "Real full name from sources", "title": "Exact verified title", "confirmedOnOfficialSite": true, "departed": false, "sourceIndex": 1 }
    ],
    "verifiedQuotes": [
      { "quote": "EXACT verbatim phrase copied from a source snippet above", "speaker": "Real Named Executive, Title", "date": "MMM YYYY", "sourceIndex": 1 }
    ],
    "sellerRelationshipSummary": "Exact verified partner/reseller/customer/prospect status with ${sellerProfile.companyName || 'the Seller'} + [n]",
    "targetExecutiveName": "Full name of confirmed or closest-matching suggested executive (or role title ONLY if zero named execs exist)",
    "targetExecutiveTitle": "Exact verified title",
    "coreMeetingThesis": "2-sentence master commercial thesis connecting converging signals to ${sellerProfile.companyName || 'the Seller'}",
    "applicableRegulators": ["Exact regulators applicable to THIS buyer's actual industry only"],
    "avoidTopics": ["Any flagged sensitive topics or namesakes to avoid"]
  },
  "companyCheck": { "matchedEntity": "string (exact legal entity, regional scope, ticker/HQ, parent vs regional boundaries)", "parentGroup": "optional string", "excludedNamesakes": ["ONLY unrelated namesake firms — NEVER the account's own subsidiaries"] },
  "sellerRelationship": {
    "status": "e.g. 'Global Partner, Reseller & Potential Expansion Account' or 'Existing Customer — Expansion' or 'Net-New Prospect'",
    "detail": "2-3 specific sentences stating any verified partner, reseller, alliance, award, or customer link between this account (or its global network) and the seller + [n]",
    "isExistingPartnerOrCustomer": false,
    "label": "Known|Assumed|Gap",
    "sourceName": "optional",
    "sourceUrl": "exact verbatim URL or omit"
  },
  "accountAtAGlance": {
    "entitySummary": "2-3 crisp sentences defining exact legal/regional scope, headcount, countries, recent mergers/acquisitions, and parent vs regional boundaries + [n]",
    "kpiTiles": [
      { "value": "Exact local currency or count (e.g. SAR 32.6B or £2.9B or 34,600+ or 20.5%)", "label": "concise 4-8 word metric description", "claimLabel": "Known|Assumed", "sourceName": "optional", "sourceUrl": "verbatim URL or omit" }
    ],
    "datedExecutiveQuotes": [
      { "quote": "EXACT verbatim recent (2025-2026) phrase or direct quote copied directly from a source snippet above — NEVER invent or attribute to generic Spokesperson", "speakerAndContext": "Real Named Executive, Title, exact report/earnings/interview context and exact date + [n]", "date": "MMM YYYY or YYYY-MM-DD", "label": "Known|Assumed", "sourceName": "optional", "sourceUrl": "verbatim URL or omit" }
    ],
    "missingDocumentInsight": "3-4 substantive sentences identifying a strategic public disclosure, regional alliance announcement, or financial/tech statement that SHOULD exist publicly and does NOT — ending with the exact question that turns this absence into leverage + [n]",
    "missingDocumentLabel": "Known|Assumed|Gap"
  },
  "factYouCouldNotHaveKnown": {
    "text": "2-3 crisp sentences revealing the single sharpest, most non-obvious dated public fact connecting this account to the seller's space — with ==gold highlight== and [n]",
    "label": "Known|Assumed",
    "sourceName": "string",
    "sourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context",
    "sourceUrl": "exact verbatim URL from numbered list above or omit"
  },
  "youLeaveWith": "Concrete dated next-session exit goal naming specific stakeholder + minimum fallback answers to secure, with ==gold highlight==",
  "sixtySecondCard": {
    "who": "2-3 crisp sentences: executive pedigree, tenure, prior employers, and operating style + [n] + ==gold highlight==",
    "whoLabel": "Known|Assumed",
    "dealTypeSummary": "e.g. To confirm — customer, partner & channel at once, or Expansion assumed, or New business · sit alongside",
    "yourView": "2-3 crisp sentences: sharpest evidence-backed commercial POV + timing window + [n] + ==gold highlight==",
    "askThem": "1 razor-sharp verbatim killer question (do NOT wrap in extra quotes)",
    "leaveWith": "1-2 crisp sentences: concrete next step + fallback names/answers to confirm",
    "goldenRule": "1-2 sentences: single tactical positioning rule for the room with ==gold highlight==",
    "whyNow": "1 crisp headline trigger without == wrapping the whole string",
    "whyNowLabel": "Known|Assumed|Hypothesis",
    "whyNowSource": "string",
    "whyNowSourceUrl": "exact verbatim URL from numbered list above or omit",
    "whyNowSourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context",
    "stakeholderFocus": "string",
    "commercialAngle": "string",
    "timingActBy": "string"
  },
  "meetingObjectives": [
    { "title": "Build rapport and trust", "detail": "2-3 detailed sentences tailored to this executive and account with ==gold highlight== and [n]", "label": "Seller says|Known|Assumed", "jumpTarget": "brief-m3", "jumpLabel": "Who they are →" },
    { "title": "Bring a point of view they can correct", "detail": "2-3 detailed sentences stating the exact commercial tension to put on the table with ==gold highlight== and [n]", "label": "Hypothesis", "jumpTarget": "brief-m6", "jumpLabel": "How we got there →" },
    { "title": "Show it has been done before", "detail": "2-3 detailed sentences naming the strongest peer/network proof point and exact second-meeting ask with ==gold highlight== and [n]", "label": "Seller says", "jumpTarget": "brief-m1-proof", "jumpLabel": "Your proof point →" }
  ],
  "meetingPlan": {
    "shortCallRule": "If they give you 20 minutes instead of 45, keep the opener, the first two questions, and the close.",
    "blocks": [
      { "window": "0–5 min", "phase": "Rapport, then why you came", "goal": "string", "guidance": "Detailed tactical guidance for this exact executive" },
      { "window": "5–20 min", "phase": "They talk · Opener & Qs 1–2", "goal": "string", "guidance": "Detailed tactical guidance" },
      { "window": "20–30 min", "phase": "Your view, as something to correct", "goal": "string", "guidance": "Detailed tactical guidance" },
      { "window": "30–40 min", "phase": "Their questions & objections", "goal": "string", "guidance": "Detailed tactical guidance" },
      { "window": "40–45 min", "phase": "Agree the date before you stand up", "goal": "string", "guidance": "Detailed tactical guidance" }
    ]
  },
  "rapportHooks": [
    { "text": "Specific dated public rapport hook with ==gold highlight== and [n]", "label": "Known|Assumed", "sourceName": "string", "sourceUrl": "verbatim URL or omit" }
  ],
  "meetingBridge": {
    "openWith": "2-3 natural plain-English sentences referencing public homework + [n], NO flagged signals",
    "openWithLabel": "Known|Assumed",
    "questions": ["Sharp tailored discovery question 1 + [n]", "Question 2 + [n]", "Question 3 + [n]", "Question 4 + [n]", "Question 5 + [n]"],
    "questionLabels": ["Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis", "Known|Assumed|Hypothesis"],
    "closeWith": "Give-get verbatim close to lock the next working session date and named stakeholder"
  },
  "proofPoint": {
    "template": "Detailed 60-second peer/network story grounded in real seller capabilities",
    "publicExample": "optional detailed verified public customer or partner story ONLY if present in seller wins or sources above + [n]",
    "permissionNote": "Honest note on customer naming permission / whether a matching public story was found",
    "label": "Known|Seller says",
    "sourceUrl": "optional verbatim URL"
  },
  "objections": [
    { "objection": "MANDATORY: Output 6-7 distinct realistic buyer pushback quotes covering budget, residency, incumbent tools, timing, internal team & status quo", "response": "Substantive 2-4 sentence commercial counter tailored to this account with ==gold highlight== and [n]", "label": "Known|Assumed|Hypothesis", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
  ]
}

STAGE 2 DEPTH TARGETS: Complete verifiedFactSpine (ALL named executives found in sources!), 4 kpiTiles, 3-5 verbatim datedExecutiveQuotes (only if genuinely in sources), rich missingDocumentInsight, crisp sixtySecondCard, 3 rich meetingObjectives, 5 meetingPlan.blocks, 3-4 rapportHooks, 5 sharp meetingBridge.questions, 6-7 deep objections.`;

      const stage2Parsed = await runPartWithRetry(
        stage2Prompt,
        stagePrimaryModels,
        10240,
        undefined,
        (o) =>
          Boolean(
            o.sixtySecondCard &&
              typeof o.sixtySecondCard === 'object' &&
              Array.isArray(o.meetingObjectives) &&
              o.meetingObjectives.length > 0
          ),
        'spine_and_opening'
      );
      const { verifiedFactSpine, ...partialDraft } = stage2Parsed;
      return {
        status: 200,
        data: {
          mode: 'live',
          briefStage: 'spine_and_opening',
          partialDraft,
          verifiedFactSpine:
            verifiedFactSpine && typeof verifiedFactSpine === 'object' ? verifiedFactSpine : {},
          exaSourceCount,
          exaResearchMode,
          sourceCount: publicSourcesDirectory.length,
        },
      };
    }

    // =========================================================================
    // STAGE 3: Sections 03–05 (Person Dossier, 12-Month Timeline, Five Answers & Tech Estate)
    // =========================================================================
    if (briefStage === 'person_and_account') {
      const stage3Prompt = `Synthesize STAGE 3 of 5 (Sections 03–05: Executive Person Profile, Dos & Do Nots, 12-Month Strategic Timeline, Five Deep Account Answers & Installed Technology Estate) for "${companyName}" using ONLY the verified evidence below.
STRICT REMINDERS: Today is ${today} (${currentYear}). Preserve every source's exact reporting period on every financial figure and timeline item (never stamp ${today} onto Undated sources and never project older figures into ${currentYear}). Any target year < ${currentYear} is elapsed. Strictly spell the account "${companyName}".

${sharedContextBlock}
${lockedSpineBlock}
PERSON PROFILE INSTRUCTION: ${personStep2Rule}

Return strictly valid JSON matching this EXACT schema (match gold-standard 14-page analyst depth: write rich multi-paragraph prose separated by "\\n\\n", embed inline [1] [2] citations and 2–6 word ==gold highlights==, stay 100% consistent with the LOCKED CANONICAL FACT SPINE, preserve exact local currencies, and NEVER fabricate quotes or confuse client-facing alliances with internal IT!):
{
  "personProfile": {
    "name": "${
      hasConfirmedAttendee
        ? 'Full name of the confirmed attendee from repIntake.attendees'
        : `Exact targetExecutiveName from the LOCKED CANONICAL FACT SPINE (or closest named executive in sources; ONLY use "${targetPersonaTitle}" if zero named executives exist)`
    }",
    "matchType": "${hasConfirmedAttendee ? 'confirmed' : 'suggested|role_fallback'}",
    "roleSubtitle": "Exact verified title, company, office/division, actual city/country, and tenure if known",
    "summary": "Substantive 2-3 paragraph executive profile separated by \\n\\n covering pedigree, remit, prior platform builds/mergers, governance authority, and commercial style + [n] + ==gold highlight==",
    "titleDiscrepancyNote": "optional string (confirm official source strength vs title variants, or note suggested contact to confirm + [n])",
    "tenureHeading": "NOT NEW IN ROLE|NEW IN ROLE|AUTHORITY & TENURE",
    "tenureWarning": "2-3 concrete sentences on tenure, ownership mindset, reporting line to ExCo/CEO, and political guardrails + [n]",
    "trackRecord": "Detailed 2-3 sentences on prior ERP/platform deliveries, mergers, or major programmes they led + [n]",
    "publicVoice": "2-3 sentences on conference panels, reports, interviews, or advisory boards (or note honestly if quiet publicly) + [n]",
    "careerTimeline": [
      { "period": "EXACT YEARS OR PERIOD", "detail": "2 substantive sentences on role, employer, and concrete delivery with ==gold highlight== and [n]", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
    ],
    "careerHighlights": ["PERIOD — Concise dated career milestone matching careerTimeline with ==gold highlight== and [n]"],
    "whatTheyKnowCold": "2-3 specific sentences on exact systems, ERP/shared-services operations, mergers, or domains this executive knows cold so the rep never lectures or oversimplifies + [n]",
    "inTheirOwnWords": "ONLY an actual verbatim quote copied from a source snippet above attributed to this exact person (omit if none exists — NEVER fabricate!)",
    "inTheirOwnWordsSource": "optional sourceName + exact date/year (omit if no genuine quote)",
    "inTheirOwnWordsCoaching": "1-2 sharp coaching sentences on how to mirror their vocabulary and priorities",
    "traits": [
      { "title": "Short 2-4 word behavioral trait", "detail": "2 crisp sentences explaining how they operate based on their career path" }
    ]
  },
  "personaDoAndDoNot": {
    "personaTitle": "string",
    "dos": ["5 concrete, account-specific Dos with ==gold highlight=="],
    "doNots": ["5 concrete, account-specific Do Nots (including title/remit traps)"],
    "beforeYouGoInVerify": ["4-5 exact facts to verify internally or live before pitching"],
    "doNotRaise": ["3-5 sensitive topics, flagged Do-Not-Mention signals, gossip, or premature commercial traps NOT to raise"]
  },
  "yearTimelineHygieneCheck": "1-2 sentence upfront check on whether any cyber incident, regulator action, layoffs, or sudden tech leadership exit occurred in the last 12 months (discreet internal summary if flagged).",
  "yearTimeline": [
    { "date": "DD MMM YYYY or YYYY-MM-DD (reverse chronological — newest first, spanning full last 12 months, skipping noisy daily stock-price-dip clickbait)", "event": "Detailed 2-3 sentence dated strategic company event (earnings, M&A, acquisitions, platform launches, partnerships, hiring, tech programmes, executive appointments) with exact figures, ==gold highlight== and [n]", "label": "Known|Assumed", "isMajor": true, "sourceName": "string", "sourceType": "Official / Registry|Company release|Major news|Job advert|Industry data|Blog / Opinion|Rep context", "sourceUrl": "verbatim URL or omit" }
  ],
  "fiveAnswers": [
    { "question": "1. How does it make money?", "answer": "Deep 2-paragraph analysis separated by \\n\\n covering revenue model, key divisions, client mix, and regional footprint with ==exact figures== and [n]", "implication": "Concrete 1-2 sentence commercial so-what", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "2. How healthy is it?", "answer": "Deep 2-paragraph analysis separated by \\n\\n covering revenue, profit/margin, growth, cash/capex or partnership funding reality with ==exact figures== in exact local currency and [n]", "implication": "Concrete 1-2 sentence funding implication", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "3. What do the leaders want?", "answer": "Deep 2-paragraph analysis separated by \\n\\n naming CEO/CFO/ExCo stated strategic goals, AI/security investment targets, and growth mandates with ==gold highlight== and [n]", "implication": "Concrete 1-2 sentence commercial implication", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "4. What outside pressure applies?", "answer": "Deep 2-paragraph analysis separated by \\n\\n covering industry-accurate regulatory mandates, sovereign data/AI rules, competitive shifts, and margin/cost pressures with ==gold highlight== and [n]", "implication": "Concrete 1-2 sentence buyer implication", "implicationLabel": "Assumed|Hypothesis", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" },
    { "question": "5. Who owns the problem?", "answer": "Deep 2-paragraph analysis separated by \\n\\n mapping internal ownership across ExCo, CIO/CTO, CISO, COO, Chief AI Officer, Alliances, Regulatory/Compliance, and delivery leads + [n]", "implication": "Concrete 1-2 sentence sponsor cue", "implicationLabel": "Hypothesis", "label": "Known|Assumed|Hypothesis|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
  ],
  "techEstate": {
    "tiles": [
      { "category": "MANDATORY: Output 7-9 distinct tiles (e.g. CORE PLATFORM / CLOUD & HYPERSCALERS / AI & DATA CENTERS / CYBERSECURITY & SUBSIDIARIES / CLIENT ALLIANCE / PARTNER ECOSYSTEM / ERP & INTERNAL IT / GOVERNANCE & GRC)", "detail": "Detailed 2-3 sentence factual breakdown naming real platforms, JVs, acquisitions, partnerships (distinguish client alliances vs internal stack honestly!), OR honest GAP tiles where internal estate is not public — with ==gold highlight== and [n]", "label": "Known|Assumed|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
    ],
    "clearOutNote": "2-3 sentences on platform consolidation, post-merger/JV integration, or vendor scrutiny + [n]",
    "whatItMeansForYou": "2-3 substantive sentences on how ${sellerProfile.companyName || 'the seller'} fits cleanly alongside their real stack + [n]"
  }
}

STAGE 3 DEPTH TARGETS: Rich 2-3 paragraph personProfile.summary, 4-6 careerTimeline milestones, 6 behavioral traits, 5 dos, 5 doNots, 7-10 dated strategic yearTimeline events spanning 2025-2026, 5 exhaustive 2-paragraph fiveAnswers, 7-9 sharp techEstate.tiles.`;

      const stage3Parsed = await runPartWithRetry(
        stage3Prompt,
        stagePrimaryModels,
        12288,
        undefined,
        (o) =>
          Boolean(
            o.personProfile &&
              typeof o.personProfile === 'object' &&
              typeof (o.personProfile as Record<string, unknown>).summary === 'string' &&
              String((o.personProfile as Record<string, unknown>).summary).trim().length >= 20 &&
              Array.isArray(o.fiveAnswers) &&
              o.fiveAnswers.length >= 3 &&
              o.techEstate &&
              typeof o.techEstate === 'object' &&
              Array.isArray((o.techEstate as Record<string, unknown>).tiles) &&
              ((o.techEstate as Record<string, unknown>).tiles as unknown[]).length >= 3
          ),
        'person_and_account'
      );
      return {
        status: 200,
        data: {
          mode: 'live',
          briefStage: 'person_and_account',
          partialDraft: stage3Parsed,
        },
      };
    }

    // =========================================================================
    // STAGE 4: Sections 06–08 (POV, Goal-to-Pitch Map, Buying Committee, MEDDPICC & Post-Meeting)
    // =========================================================================
    if (briefStage === 'strategy_and_committee') {
      const stage4Prompt = `Synthesize STAGE 4 of 5 (Sections 06–08: Commercial Point of View, Goal-to-Pitch Mapping Table, Tiered Buying Committee & People Map, Competitors/Alternatives, ALL 8 MEDDPICC Qualification Rows, Post-Meeting Criteria & Searched-Not-Found) for "${companyName}" using ONLY the verified evidence below.
STRICT REMINDERS: Today is ${today} (${currentYear}). Attach the source's exact reporting period to every financial figure (never project older figures into ${currentYear}). Any target year < ${currentYear} is ALREADY ELAPSED — never write future-tense questions/goals for ${currentYear - 1} (frame as what happened to the ${currentYear - 1} target and what the ${currentYear}/${currentYear + 1} next plan sets). Strictly spell the account "${companyName}" and use only ${sellerDisplayName}'s real product language.

${sharedContextBlock}
${lockedSpineBlock}
PERSON PROFILE INSTRUCTION (align your IN THE ROOM decisionMaker with this): ${personStep2Rule}

Return strictly valid JSON matching this EXACT schema (match gold-standard 14-page analyst depth: rich multi-paragraph prose separated by "\\n\\n", inline [1] [2] citations, 2–6 word ==gold highlights==, stay 100% consistent with the LOCKED CANONICAL FACT SPINE, include EVERY active confirmed executive from the spine/sources, exclude departed executives from active decisionMakers, and NEVER list a named executive's role in searchedNotFound!):
{
  "pointOfView": {
    "whatTheyWant": "2-3 detailed sentences with exact executive/financial numbers, ==gold highlight== and [n]",
    "whatNumbersAllow": "2-3 detailed sentences on funding model, capex/margin economics, and investment reality in exact local currency with ==gold highlight== and [n]",
    "whereYouFit": "2-3 detailed sentences connecting ${sellerProfile.companyName || 'the seller'}'s real website modules & capabilities directly to their gap with ==gold highlight== and [n]",
    "thesis": "Rich 2-paragraph commercial point of view separated by \\n\\n weaving converging multi-signal triggers into a bold testable hypothesis + [n] + ==gold highlight==",
    "testQuestion": "Exact verbatim question to test your POV live (do NOT wrap in extra quotes)",
    "fallbackPivot": "2 concrete sentences: if they say thread 1 is handled, exact second thread to pivot to",
    "mappingCue": "Bring row 1 to the meeting. Keep the remaining rows for when they open the door."
  },
  "mappingRows": [
    { "companyGoal": "MANDATORY: Output 4-5 distinct goal-to-pitch rows with ==gold highlight== and [n]", "goalLabel": "Known|Assumed|Hypothesis", "personaPriority": "Detailed persona priority + [n]", "personaPriorityLabel": "Known|Assumed", "likelyProblem": "Specific operational/commercial friction + [n]", "likelyProblemLabel": "Assumed|Hypothesis", "whereYouFit": "Specific seller module/capability fit", "questionToTest": "Verbatim discovery question (do NOT wrap in extra quotes)" }
  ],
  "decisionMakers": [
    { "name": "MANDATORY: Output 7-10 distinct ACTIVE named executives from the spine/sources (CEO, CFO, CTO, CIO, CISO, Chief AI Officer, Chief Regulatory/Compliance, COO, Strategy/Business/Alliances/Subsidiary CEOs) — exclude departed execs; ONLY use role title if genuinely absent from all sources", "title": "Exact verified executive title", "statusNote": "e.g. In the meeting | Executive Committee · joined Oct 2026 | Confirmed on company page", "tier": "above|meeting|beside|under", "badgeTag": "SETS THE AGENDA|LIKELY SIGNS|NATURAL SPONSOR|INFLUENCER|IN THE ROOM|OWNS ALLIANCES|TO CONFIRM", "roleInDecision": "2-3 concrete sentences on decision power, reporting line, prior background, and relevance to this seller conversation + [n]", "label": "Known|Assumed|Hypothesis|Gap", "sourceName": "optional", "sourceUrl": "optional verbatim URL" }
  ],
  "whoElseToReach": [
    { "role": "Named person or Role (in strict priority order, including internal seller alliance team first if partner)", "reason": "1-2 concrete sentences on why and how to approach via your sponsor + [n]", "label": "Known|Assumed|Hypothesis|Seller says", "sourceUrl": "optional verbatim URL" }
  ],
  "whoElseToReachReferralAsk": "1 crisp verbatim quote to ask your meeting contact for the exact introduction",
  "peopleMapInsights": {
    "structuralFact": "2 crisp sentences on a key org-chart/governance reality to carry into the room + [n]",
    "profileVerificationWarning": "2-3 sentences contrasting which named executives are confirmed on official company pages vs older/self-reported profiles that must be verified gently in conversation + [n]",
    "missingRoles": [
      { "roleTitle": "e.g. Regional Practice Lead or Internal Platform Owner", "whyItMatters": "1-2 sentences on why this role matters and is not publicly named", "actionTag": "ASK" }
    ],
    "internalWarmIntroTip": "2 concrete sentences on an internal warm-intro path from the seller's own side + [n]"
  },
  "qualificationEvidence": [
    { "element": "Metrics", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences on what public evidence shows today + [n]", "questionToMoveIt": "Exact verbatim discovery question", "evidenceNeededBeforeCommit": "Concrete buyer-verified proof needed before commit", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Economic buyer", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Decision criteria", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Decision process", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Paper process", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Implicate pain", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Champion", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" },
    { "element": "Competition", "status": "HYPOTHESIS|UNKNOWN", "whereItStands": "2-3 concrete sentences + [n]", "questionToMoveIt": "Exact verbatim question", "evidenceNeededBeforeCommit": "Concrete proof needed", "claimLabel": "Known|Assumed|Hypothesis|Gap", "sourceUrl": "optional verbatim URL" }
  ],
  "alternatives": [
    { "name": "MANDATORY: Output 3-4 distinct competitors/alternatives (including seller competitors & internal build/status quo)", "type": "string", "whyThem": "2 sentences tailored to this specific competitor/alternative", "whereYouWin": "2 sentences", "whereAtRisk": "2 sentences", "label": "Known|Assumed|Hypothesis" }
  ],
  "postMeetingCheck": {
    "painPrompt": "Specific 2-sentence prompt",
    "budgetPrompt": "Specific 2-sentence prompt",
    "timingPrompt": "Specific 2-sentence prompt referencing actual fiscal year-end or programme timing if in sources + [n]",
    "timingLabel": "Known|Assumed",
    "pursueCriteria": "Specific criteria to pursue",
    "nurtureCriteria": "Specific criteria to nurture",
    "dropCriteria": "Specific criteria to drop"
  },
  "sayThisThenAskThis": [
    { "id": "st-1", "sayThis": "Natural 1-2 sentence statement", "thenAsk": "Sharp follow-up question", "label": "Known|Assumed|Hypothesis" },
    { "id": "st-2", "sayThis": "Natural 1-2 sentence statement", "thenAsk": "Sharp follow-up question", "label": "Known|Assumed|Hypothesis" }
  ],
  "searchedNotFound": ["5-7 concrete, specific items genuinely checked and NOT found in the sources above (NEVER list a role whose real name WAS found in the sources!)"]
}

STAGE 4 DEPTH TARGETS: Rich 2-paragraph pointOfView.thesis, 4-5 mappingRows, 7-10 active named tiered decisionMakers, 2-3 missingRoles GAP cards, 5-7 ordered whoElseToReach, 3-4 tailored alternatives, ALL 8 qualificationEvidence MEDDPICC rows, 5-7 accurate searchedNotFound items.`;

      const stage4Parsed = await runPartWithRetry(
        stage4Prompt,
        stagePrimaryModels,
        12288,
        undefined,
        (o) =>
          Boolean(
            o.pointOfView &&
              typeof o.pointOfView === 'object' &&
              Array.isArray(o.decisionMakers) &&
              o.decisionMakers.length >= 2 &&
              Array.isArray(o.qualificationEvidence) &&
              o.qualificationEvidence.length >= 4
          ),
        'strategy_and_committee'
      );
      return {
        status: 200,
        data: {
          mode: 'live',
          briefStage: 'strategy_and_committee',
          partialDraft: stage4Parsed,
        },
      };
    }

    // =========================================================================
    // STAGE 5 (audit_and_finalize) OR LEGACY FULL MODE:
    // In Stage 5, surgically audit accumulated draft against primary sources,
    // apply verified patches, then flow through full deterministic BriefV12 normalizer.
    // =========================================================================
    const partialPartErrors: string[] = [];
    let auditFixesApplied: string[] = [];
    let parsed: Record<string, unknown>;

    if (briefStage === 'audit_and_finalize' && accumulatedDraftInput) {
      parsed = { ...accumulatedDraftInput };

      // Build compact factual snapshot for the surgical LLM accuracy auditor
      const draftSnapshotForAudit = {
        companyCheck: parsed.companyCheck,
        sellerRelationship: parsed.sellerRelationship,
        accountAtAGlance: parsed.accountAtAGlance,
        sixtySecondCard: parsed.sixtySecondCard,
        youLeaveWith: parsed.youLeaveWith,
        meetingBridgeCloseWith:
          parsed.meetingBridge && typeof parsed.meetingBridge === 'object'
            ? (parsed.meetingBridge as Record<string, unknown>).closeWith
            : undefined,
        personaDoNots:
          parsed.personaDoAndDoNot && typeof parsed.personaDoAndDoNot === 'object'
            ? (parsed.personaDoAndDoNot as Record<string, unknown>).doNots
            : undefined,
        personProfile:
          parsed.personProfile && typeof parsed.personProfile === 'object'
            ? {
                name: (parsed.personProfile as Record<string, unknown>).name,
                matchType: (parsed.personProfile as Record<string, unknown>).matchType,
                roleSubtitle: (parsed.personProfile as Record<string, unknown>).roleSubtitle,
                inTheirOwnWords: (parsed.personProfile as Record<string, unknown>).inTheirOwnWords,
                inTheirOwnWordsSource: (parsed.personProfile as Record<string, unknown>).inTheirOwnWordsSource,
              }
            : undefined,
        yearTimelineHygieneCheck: parsed.yearTimelineHygieneCheck,
        decisionMakers: Array.isArray(parsed.decisionMakers)
          ? (parsed.decisionMakers as Array<Record<string, unknown>>).map((dm) => ({
              name: dm.name,
              title: dm.title,
              statusNote: dm.statusNote,
              tier: dm.tier,
            }))
          : [],
        techEstateTiles:
          parsed.techEstate &&
          typeof parsed.techEstate === 'object' &&
          Array.isArray((parsed.techEstate as Record<string, unknown>).tiles)
            ? ((parsed.techEstate as Record<string, unknown>).tiles as Array<Record<string, unknown>>).map((t) => ({
                category: t.category,
                detail: String(t.detail || '').slice(0, 220),
                label: t.label,
              }))
            : [],
        searchedNotFound: parsed.searchedNotFound,
      };

      const auditSystemPrompt = `You are WhyLine's strict Factual Accuracy Auditor. Compare an accumulated executive brief draft against ONLY the numbered primary sources provided and output a compact JSON patch fixing factual errors. NEVER rewrite good prose or shorten sections — ONLY return targeted surgical fixes for real verifiable errors.`;

      const auditUserPrompt = `Audit the draft executive brief for "${companyName}" (${account.industry || ''}, ${account.region || ''}) against the numbered primary sources below.

CHECK STRICTLY FOR THESE 8 DEFECTS:
1. FABRICATED OR UNVERIFIED QUOTES: Flag any index in accountAtAGlance.datedExecutiveQuotes (0-based) or personProfile.inTheirOwnWords that does NOT visibly match a real named executive's words in the numbered sources (or is attributed to generic "Spokesperson").
2. CURRENCY RELABELING: Detect any figure where a source printed SAR, AED, QAR, GBP, or EUR but the draft printed "$" (USD) without converting. List exact { "find": "...", "replace": "..." } replacements!
3. DEPARTED, SUPERSEDED OR DUPLICATE C-SUITE EXECUTIVES: List any name in decisionMakers that a source reports left/resigned/stepped down, does not exist in sources, OR holds a duplicate singular Group C-suite title (e.g., two Group COOs / two Group CFOs / two Group CEOs — remove the older/superseded executive!).
4. CONTRADICTED SEARCHED-NOT-FOUND: List any substring from searchedNotFound claiming a role/fact was not found when the numbered sources actually name it.
5. UNVERIFIED BOARD CLAIMS / WRONG-INDUSTRY REGULATORS / SUBSIDIARY IN EXCLUDED NAMESAKES: Patch companyCheck or sellerRelationship or sixtySecondCard ONLY if factually wrong against the sources.
6. SENSITIVE TOPIC HYGIENE: If any flagged sensitive topic leaked into sixtySecondCard.whyNow or sixtySecondCard.yourView, supply a clean replacement in fieldPatches.sixtySecondCard.
7. CROSS-SECTION CONTRADICTIONS: If Stage 2/3/4 disagree on executive name, reporting period, or relationship status — OR if youLeaveWith and meetingBridgeCloseWith ask for completely different stakeholders — supply the source-verified patch.
8. SELF-CONTRADICTORY PITCH VS DO-NOTS: Check if personaDoNots contradicts sixtySecondCard.yourView (e.g., telling the rep not to mention manual processes when yourView pitches manual audit pain) and patch sixtySecondCard if needed.

LOCKED FACT SPINE:
${JSON.stringify(verifiedFactSpineInput || {}, null, 2)}

DRAFT SNAPSHOT TO AUDIT:
${JSON.stringify(draftSnapshotForAudit, null, 2)}

NUMBERED SAFE PRIMARY SOURCES:
${JSON.stringify(safeNumberedSources)}

FLAGGED DO-NOT-MENTION SOURCES:
${JSON.stringify(flaggedNumberedSources)}

Return strictly valid JSON:
{
  "fixesApplied": ["Concise description of each factual fix made (empty array if draft is already 100% accurate)"],
  "removedQuoteIndices": [0],
  "removePersonQuote": false,
  "removeDecisionMakerNames": [],
  "removeSearchedNotFoundTerms": [],
  "currencyReplacements": [{ "find": "$32.64B", "replace": "SAR 32.64B" }],
  "fieldPatches": {
    "companyCheck": null,
    "sellerRelationship": null,
    "sixtySecondCard": null,
    "personProfile": null,
    "yearTimelineHygieneCheck": null
  }
}`;

      try {
        const auditRes = await runBriefPart(
          auditUserPrompt,
          stagePrimaryModels,
          4096,
          auditSystemPrompt
        );

        if (Array.isArray(auditRes.fixesApplied)) {
          auditFixesApplied = auditRes.fixesApplied
            .map((x) => String(x || '').trim())
            .filter(Boolean)
            .slice(0, 12);
        }

        // 1. Surgical currency/string replacements across all non-URL text values
        const currencyReplacements = Array.isArray(auditRes.currencyReplacements)
          ? (auditRes.currencyReplacements as Array<Record<string, unknown>>)
              .map((r) => ({
                find: String(r?.find || '').trim(),
                replace: String(r?.replace || '').trim(),
              }))
              .filter((r) => r.find.length >= 2 && r.replace.length >= 2 && r.find !== r.replace)
          : [];

        if (currencyReplacements.length > 0) {
          const applyStringReplacements = (node: unknown, keyName = ''): unknown => {
            if (typeof node === 'string') {
              if (/url$/i.test(keyName) || /^https?:\/\//i.test(node.trim())) return node;
              let next = node;
              for (const rep of currencyReplacements) {
                if (next.includes(rep.find)) {
                  next = next.split(rep.find).join(rep.replace);
                }
              }
              return next;
            }
            if (Array.isArray(node)) {
              return node.map((item) => applyStringReplacements(item, keyName));
            }
            if (node && typeof node === 'object') {
              const out: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
                out[k] = applyStringReplacements(v, k);
              }
              return out;
            }
            return node;
          };
          parsed = applyStringReplacements(parsed) as Record<string, unknown>;
        }

        // 2. Remove auditor-flagged quotes from accountAtAGlance
        if (
          Array.isArray(auditRes.removedQuoteIndices) &&
          auditRes.removedQuoteIndices.length > 0 &&
          parsed.accountAtAGlance &&
          typeof parsed.accountAtAGlance === 'object'
        ) {
          const removeIdxSet = new Set(
            auditRes.removedQuoteIndices
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n >= 0)
          );
          const aag = { ...(parsed.accountAtAGlance as Record<string, unknown>) };
          if (Array.isArray(aag.datedExecutiveQuotes)) {
            aag.datedExecutiveQuotes = aag.datedExecutiveQuotes.filter((_, idx) => !removeIdxSet.has(idx));
          }
          parsed.accountAtAGlance = aag;
        }

        // 3. Remove unverified personProfile quote if flagged
        if (
          auditRes.removePersonQuote === true &&
          parsed.personProfile &&
          typeof parsed.personProfile === 'object'
        ) {
          const pp = { ...(parsed.personProfile as Record<string, unknown>) };
          delete pp.inTheirOwnWords;
          delete pp.inTheirOwnWordsSource;
          parsed.personProfile = pp;
        }

        // 4. Remove departed/unverified decision makers
        if (
          Array.isArray(auditRes.removeDecisionMakerNames) &&
          auditRes.removeDecisionMakerNames.length > 0 &&
          Array.isArray(parsed.decisionMakers)
        ) {
          const badNames = auditRes.removeDecisionMakerNames
            .map((n) => String(n || '').trim().toLowerCase())
            .filter((n) => n.length >= 3);
          if (badNames.length > 0) {
            parsed.decisionMakers = (parsed.decisionMakers as Array<Record<string, unknown>>).filter((dm) => {
              const dmName = String(dm?.name || '').trim().toLowerCase();
              return !badNames.some((bad) => dmName === bad || dmName.includes(bad));
            });
          }
        }

        // 5. Remove contradicted searchedNotFound items
        if (
          Array.isArray(auditRes.removeSearchedNotFoundTerms) &&
          auditRes.removeSearchedNotFoundTerms.length > 0 &&
          Array.isArray(parsed.searchedNotFound)
        ) {
          const badTerms = auditRes.removeSearchedNotFoundTerms
            .map((t) => String(t || '').trim().toLowerCase())
            .filter((t) => t.length >= 3);
          if (badTerms.length > 0) {
            parsed.searchedNotFound = (parsed.searchedNotFound as unknown[]).filter((item) => {
              const s = String(item || '').trim().toLowerCase();
              return !badTerms.some((term) => s.includes(term));
            });
          }
        }

        // 6. Merge surgical fieldPatches cleanly
        const fp =
          auditRes.fieldPatches && typeof auditRes.fieldPatches === 'object'
            ? (auditRes.fieldPatches as Record<string, unknown>)
            : null;
        if (fp) {
          for (const key of ['companyCheck', 'sellerRelationship', 'sixtySecondCard', 'personProfile'] as const) {
            const patchObj = fp[key];
            if (patchObj && typeof patchObj === 'object' && !Array.isArray(patchObj)) {
              const existingObj =
                parsed[key] && typeof parsed[key] === 'object' && !Array.isArray(parsed[key])
                  ? (parsed[key] as Record<string, unknown>)
                  : {};
              const cleanedPatch: Record<string, unknown> = {};
              for (const [pk, pv] of Object.entries(patchObj as Record<string, unknown>)) {
                if (pv !== null && pv !== undefined && pv !== '') {
                  cleanedPatch[pk] = pv;
                }
              }
              if (Object.keys(cleanedPatch).length > 0) {
                parsed[key] = { ...existingObj, ...cleanedPatch };
              }
            }
          }
          if (typeof fp.yearTimelineHygieneCheck === 'string' && fp.yearTimelineHygieneCheck.trim()) {
            parsed.yearTimelineHygieneCheck = fp.yearTimelineHygieneCheck.trim();
          }
        }
      } catch (auditErr) {
        // Non-fatal: deterministic normalizer + E5 verifier + quote grounder still run below!
        partialPartErrors.push(
          `Stage 5 LLM audit skipped (${auditErr instanceof Error ? auditErr.message.slice(0, 80) : 'timeout'}); deterministic verification applied`
        );
      }
    } else {
      const [partA, partB] = await Promise.all([
        runPartWithRetry(userPromptPartA),
        runPartWithRetry(userPromptPartB),
      ]);
      parsed = { ...partA, ...partB };
    }

    // Normalize & validate against BriefV12 contract + Behaviour 12 + E5 Claim-Label Validator
    const rawCard = (parsed.sixtySecondCard || {}) as Record<string, unknown>;
    const whyNowText = String(rawCard.whyNow || fallbackBrief.sixtySecondCard.whyNow);
    const safeWhyNow = detectDoNotMention(whyNowText).flagged
      ? fallbackBrief.sixtySecondCard.whyNow
      : whyNowText;

    const whyNowSourceUrl = verifyExaUrl(rawCard.whyNowSourceUrl) || safeSignals[0]?.sourceUrl || undefined;
    const whyNowSourceType = sanitizeSourceType(
      rawCard.whyNowSourceType,
      safeSignals[0]?.sourceType || inferSourceType(whyNowSourceUrl, String(rawCard.whyNowSource || ''))
    );
    const validatedWhyNowLabel = validateClaimLabel(
      sanitizeLabel(rawCard.whyNowLabel, fallbackBrief.sixtySecondCard.whyNowLabel),
      whyNowSourceUrl,
      whyNowSourceType
    );

    const safeStr = (val: unknown, fallback: string, checkDnm = false): string => {
      const s = val ? String(val).trim() : '';
      if (!s) return fallback;
      if (checkDnm && detectDoNotMention(s).flagged) return fallback;
      return s;
    };

    // E6: factYouCouldNotHaveKnown (with honest E5 label!)
    const rawFact = (parsed.factYouCouldNotHaveKnown || null) as Record<string, unknown> | null;
    const factText = rawFact && rawFact.text ? String(rawFact.text).trim() : '';
    const verifiedFactUrl = verifyExaUrl(rawFact?.sourceUrl);
    const factSourceType =
      sanitizeSourceType(
        rawFact?.sourceType,
        inferSourceType(verifiedFactUrl, rawFact?.sourceName ? String(rawFact.sourceName) : undefined)
      ) || 'Major news';
    const factYouCouldNotHaveKnown =
      factText && !detectDoNotMention(factText).flagged
        ? {
            text: factText,
            label: validateClaimLabel(
              sanitizeLabel(rawFact?.label, verifiedFactUrl ? 'Known' : 'Assumed'),
              verifiedFactUrl,
              factSourceType
            ),
            sourceName: String(rawFact?.sourceName || fallbackBrief.factYouCouldNotHaveKnown.sourceName),
            sourceType: factSourceType,
            sourceUrl: verifiedFactUrl,
          }
        : fallbackBrief.factYouCouldNotHaveKnown;

    // E6: youLeaveWith
    const youLeaveWith = safeStr(parsed.youLeaveWith, fallbackBrief.youLeaveWith, true);

    // E20: meetingBridge (Open with -> 4-5 numbered questions in order -> Close)
    const rawBridge = (parsed.meetingBridge || null) as Record<string, unknown> | null;
    const rawBridgeQs = Array.isArray(rawBridge?.questions)
      ? rawBridge.questions
          .map((q) => String(q || '').trim())
          .filter((q) => Boolean(q) && !detectDoNotMention(q).flagged)
          .slice(0, 5)
      : [];
    const rawBridgeQLabels = Array.isArray(rawBridge?.questionLabels)
      ? rawBridge.questionLabels.map((l) => sanitizeLabel(l, 'Hypothesis'))
      : [];
    const meetingBridge = {
      openWith: safeStr(rawBridge?.openWith, fallbackBrief.meetingBridge.openWith, true),
      openWithLabel: sanitizeLabel(rawBridge?.openWithLabel, fallbackBrief.meetingBridge.openWithLabel),
      questions:
        rawBridgeQs.length >= 3
          ? rawBridgeQs
          : [...rawBridgeQs, ...fallbackBrief.meetingBridge.questions].slice(0, 5),
      questionLabels:
        rawBridgeQLabels.length >= rawBridgeQs.length
          ? rawBridgeQLabels.slice(0, 5)
          : fallbackBrief.meetingBridge.questionLabels,
      closeWith: safeStr(rawBridge?.closeWith, fallbackBrief.meetingBridge.closeWith, true),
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
    const normalizedMapping = rawMapping.slice(0, 5).map((r) => {
      const obj = (r || {}) as Record<string, unknown>;
      return {
        companyGoal: String(obj.companyGoal || 'Strategic enterprise priority'),
        goalLabel: sanitizeLabel(obj.goalLabel, 'Assumed'),
        personaPriority: String(obj.personaPriority || 'Executive delivery & governance'),
        personaPriorityLabel: obj.personaPriorityLabel ? sanitizeLabel(obj.personaPriorityLabel, 'Assumed') : undefined,
        likelyProblem: String(obj.likelyProblem || 'Operational & compliance friction'),
        likelyProblemLabel: obj.likelyProblemLabel ? sanitizeLabel(obj.likelyProblemLabel, 'Hypothesis') : undefined,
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
        whereYouWin: String(obj.whereYouWin || 'Faster time-to-value'),
        whereAtRisk: String(obj.whereAtRisk || 'Incumbent bundling'),
        label: sanitizeLabel(obj.label, 'Assumed'),
      };
    });

    const defaultJumpTargets = [
      { jumpTarget: 'brief-m2', jumpLabel: 'Who they are →' },
      { jumpTarget: 'brief-m5', jumpLabel: 'How we got there →' },
      { jumpTarget: 'brief-m1-proof', jumpLabel: 'Your proof point →' },
    ];
    const meetingObjectives = Array.isArray(parsed.meetingObjectives) && parsed.meetingObjectives.length > 0
      ? parsed.meetingObjectives.slice(0, 3).map((o, idx) => {
          const obj = (o || {}) as Record<string, unknown>;
          return {
            title: String(obj.title || 'Meeting Objective'),
            detail: String(obj.detail || ''),
            label: obj.label ? sanitizeLabel(obj.label, 'Seller says') : undefined,
            jumpTarget: obj.jumpTarget ? String(obj.jumpTarget) : defaultJumpTargets[idx]?.jumpTarget,
            jumpLabel: obj.jumpLabel ? String(obj.jumpLabel) : defaultJumpTargets[idx]?.jumpLabel,
          };
        })
      : fallbackBrief.meetingObjectives;

    const rawPlan = (parsed.meetingPlan || null) as Record<string, unknown> | null;
    const meetingPlan =
      rawPlan && Array.isArray(rawPlan.blocks) && rawPlan.blocks.length > 0
        ? {
            shortCallRule: safeStr(rawPlan.shortCallRule, fallbackBrief.meetingPlan.shortCallRule),
            blocks: rawPlan.blocks.slice(0, 5).map((b) => {
              const bo = (b || {}) as Record<string, unknown>;
              return {
                window: String(bo.window || ''),
                phase: String(bo.phase || ''),
                goal: String(bo.goal || ''),
                guidance: String(bo.guidance || ''),
              };
            }),
          }
        : fallbackBrief.meetingPlan;

    const rapportHooks = Array.isArray(parsed.rapportHooks)
      ? parsed.rapportHooks
          .slice(0, 4)
          .map((h) => {
            const ho = (h || {}) as Record<string, unknown>;
            const text = String(ho.text || '').trim();
            if (!text || detectDoNotMention(text).flagged) return null;
            const sourceUrl = verifyExaUrl(ho.sourceUrl);
            const sourceName = ho.sourceName ? String(ho.sourceName) : undefined;
            const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
            return {
              text,
              label: validateClaimLabel(sanitizeLabel(ho.label, 'Assumed'), sourceUrl, sourceType),
              sourceName,
              sourceUrl,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : fallbackBrief.rapportHooks;

    const rawProof = (parsed.proofPoint || null) as Record<string, unknown> | null;
    const sellerWinsList = [
      ...(Array.isArray(sellerProfile.wins) ? (sellerProfile.wins as Array<Record<string, unknown>>) : []),
      ...(Array.isArray(sellerProfile.customerWins)
        ? (sellerProfile.customerWins as Array<Record<string, unknown>>)
        : []),
    ].filter(
      (w) =>
        w &&
        typeof w === 'object' &&
        (String(w.customer || '').trim().length > 0 || String(w.outcome || '').trim().length > 0)
    );
    const hasSellerWins = sellerWinsList.length > 0;
    const rawProofTemplate = rawProof && rawProof.template ? String(rawProof.template).trim() : '';
    const cleanedProofTemplate =
      rawProofTemplate && !hasBracketPlaceholders(rawProofTemplate) ? rawProofTemplate : '';
    const rawProofExample = rawProof && rawProof.publicExample ? String(rawProof.publicExample).trim() : '';
    const verifiedProofUrl = verifyExaUrl(rawProof?.sourceUrl);
    const cleanedProofExample =
      rawProofExample && !hasBracketPlaceholders(rawProofExample) ? rawProofExample : undefined;
    const hasVerifiedPublicCaseStudy = Boolean(cleanedProofExample && verifiedProofUrl);
    const proofPoint =
      !hasSellerWins && !hasVerifiedPublicCaseStudy
        ? {
            template: '',
            publicExample: undefined as string | undefined,
            permissionNote: 'Add one customer win in Workspace Setup to include a tailored proof point in this brief.',
            label: 'Seller says' as ClaimLabel,
            sourceUrl: undefined as string | undefined,
          }
        : {
            template: cleanedProofTemplate || fallbackBrief.proofPoint.template,
            publicExample: cleanedProofExample,
            permissionNote: safeStr(rawProof?.permissionNote, fallbackBrief.proofPoint.permissionNote),
            label: sanitizeLabel(rawProof?.label, 'Seller says'),
            sourceUrl: verifiedProofUrl,
          };

    const objections = Array.isArray(parsed.objections) && parsed.objections.length > 0
      ? parsed.objections.slice(0, 9).map((o) => {
          const oo = (o || {}) as Record<string, unknown>;
          const sourceUrl = verifyExaUrl(oo.sourceUrl);
          const sourceName = oo.sourceName ? String(oo.sourceName) : undefined;
          const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
          return {
            objection: String(oo.objection || ''),
            response: String(oo.response || ''),
            label: validateClaimLabel(sanitizeLabel(oo.label, 'Assumed'), sourceUrl, sourceType),
            sourceName,
            sourceUrl,
          };
        })
      : fallbackBrief.objections;

    const rawPerson = (parsed.personProfile || null) as Record<string, unknown> | null;
    const parsedCareerTimeline =
      rawPerson && Array.isArray(rawPerson.careerTimeline) && rawPerson.careerTimeline.length > 0
        ? rawPerson.careerTimeline
            .slice(0, 6)
            .map((m) => {
              const mo = (m || {}) as Record<string, unknown>;
              const period = String(mo.period || '').trim();
              const detail = String(mo.detail || '').trim();
              if (!detail) return null;
              const sourceUrl = verifyExaUrl(mo.sourceUrl);
              const sourceName = mo.sourceName ? String(mo.sourceName) : undefined;
              const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
              return {
                period: period || 'CAREER MILESTONE',
                detail,
                label: mo.label
                  ? validateClaimLabel(sanitizeLabel(mo.label, 'Assumed'), sourceUrl, sourceType)
                  : undefined,
                sourceName,
                sourceUrl,
              };
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x))
        : undefined;
    const rawCareerHighlights =
      rawPerson && Array.isArray(rawPerson.careerHighlights)
        ? rawPerson.careerHighlights.map(String).filter(Boolean).slice(0, 6)
        : [];
    const syncedCareerHighlights =
      rawCareerHighlights.length > 0
        ? rawCareerHighlights
        : parsedCareerTimeline && parsedCareerTimeline.length > 0
          ? parsedCareerTimeline.map((m) => `${m.period} — ${m.detail}`)
          : fallbackBrief.personProfile.careerHighlights;
    const resolvedPersonName =
      rawPerson && rawPerson.summary
        ? safeStr(rawPerson.name, fallbackBrief.personProfile.name)
        : fallbackBrief.personProfile.name;
    const resolvedPersonMatchType = resolvePersonMatchType(
      rawPerson?.matchType,
      resolvedPersonName,
      hasConfirmedAttendee,
      targetPersonaTitle
    );
    const personProfile = rawPerson && rawPerson.summary
      ? {
          name: resolvedPersonName,
          matchType: resolvedPersonMatchType,
          roleSubtitle: safeStr(rawPerson.roleSubtitle, fallbackBrief.personProfile.roleSubtitle),
          summary: String(rawPerson.summary).trim(),
          titleDiscrepancyNote: rawPerson.titleDiscrepancyNote
            ? String(rawPerson.titleDiscrepancyNote).trim()
            : fallbackBrief.personProfile.titleDiscrepancyNote,
          tenureHeading: safeStr(rawPerson.tenureHeading, fallbackBrief.personProfile.tenureHeading),
          tenureWarning: safeStr(rawPerson.tenureWarning, fallbackBrief.personProfile.tenureWarning),
          trackRecord: safeStr(rawPerson.trackRecord, fallbackBrief.personProfile.trackRecord),
          publicVoice: safeStr(rawPerson.publicVoice, fallbackBrief.personProfile.publicVoice),
          careerTimeline:
            parsedCareerTimeline && parsedCareerTimeline.length > 0
              ? parsedCareerTimeline
              : fallbackBrief.personProfile.careerTimeline,
          careerHighlights: syncedCareerHighlights,
          whatTheyKnowCold: rawPerson.whatTheyKnowCold
            ? String(rawPerson.whatTheyKnowCold).trim()
            : undefined,
          inTheirOwnWords: (() => {
            const rawQ = rawPerson.inTheirOwnWords
              ? String(rawPerson.inTheirOwnWords)
                  .trim()
                  .replace(/^["“”']+/, '')
                  .replace(/["“”']+$/, '')
                  .trim()
              : '';
            if (!rawQ) return undefined;
            // Reject 3rd-person corporate bio blurbs masquerading as personal quotes
            const firstNameToken = resolvedPersonName.split(/\s+/)[0] || '';
            const looksLikeThirdPersonBio =
              /^as\s+(chief|group|vp|svp|evp|head|partner|director|president|ceo|cio|cto|cfo|cco|ciso)\b/i.test(
                rawQ
              ) ||
              (firstNameToken.length >= 3 &&
                new RegExp(`^${firstNameToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b.*\\b(works with|leads|oversees|is responsible for|serves as)\\b`, 'i').test(
                  rawQ
                ));
            if (looksLikeThirdPersonBio) return undefined;
            return isQuoteGroundedInSources(rawQ, resolvedPersonName) ? rawQ : undefined;
          })(),
          inTheirOwnWordsSource: rawPerson.inTheirOwnWordsSource
            ? String(rawPerson.inTheirOwnWordsSource).trim()
            : undefined,
          inTheirOwnWordsCoaching: (() => {
            const rawCoaching = safeStr(rawPerson.inTheirOwnWordsCoaching, '');
            if (!rawCoaching || /standard,\s*supportable,\s*scalable/i.test(rawCoaching)) {
              return fallbackBrief.personProfile.inTheirOwnWordsCoaching;
            }
            return rawCoaching;
          })(),
          traits:
            Array.isArray(rawPerson.traits) && rawPerson.traits.length > 0
              ? rawPerson.traits.slice(0, 6).map((t) => {
                  const to = (t || {}) as Record<string, unknown>;
                  return { title: String(to.title || ''), detail: String(to.detail || '') };
                })
              : fallbackBrief.personProfile.traits,
        }
      : fallbackBrief.personProfile;

    const yearTimelineHygieneCheck = safeStr(
      parsed.yearTimelineHygieneCheck,
      fallbackBrief.yearTimelineHygieneCheck
    );

    const rawTimelineNormalized = Array.isArray(parsed.yearTimeline) && parsed.yearTimeline.length > 0
      ? parsed.yearTimeline
          .slice(0, 10)
          .map((ev, idx) => {
            const eo = (ev || {}) as Record<string, unknown>;
            const sourceUrl = verifyExaUrl(eo.sourceUrl);
            const sourceName = eo.sourceName ? String(eo.sourceName) : undefined;
            const sourceType = sanitizeSourceType(
              eo.sourceType,
              sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined
            );
            const rawEvDate = eo.date ? String(eo.date).trim() : '';
            const evDate = rawEvDate && !/^undated$/i.test(rawEvDate) ? rawEvDate : 'Undated';
            const rawEvLabel = sanitizeLabel(eo.label, 'Assumed');
            const dateGatedEvLabel: ClaimLabel =
              rawEvLabel === 'Known' && evDate === 'Undated' && sourceType !== 'Rep context' ? 'Assumed' : rawEvLabel;
            return {
              date: evDate,
              event: String(eo.event || ''),
              label: validateClaimLabel(dateGatedEvLabel, sourceUrl, sourceType),
              isMajor: typeof eo.isMajor === 'boolean' ? eo.isMajor : idx < 3,
              sourceName,
              sourceType,
              sourceUrl,
            };
          })
          .filter((ev) => Boolean(ev.event))
      : [];
    const yearTimeline =
      rawTimelineNormalized.length > 0
        ? sortTimelineReverseChronological(rawTimelineNormalized)
        : fallbackBrief.yearTimeline;

    const fiveAnswers = Array.isArray(parsed.fiveAnswers) && parsed.fiveAnswers.length > 0
      ? parsed.fiveAnswers.slice(0, 5).map((fa) => {
          const fo = (fa || {}) as Record<string, unknown>;
          const sourceUrl = verifyExaUrl(fo.sourceUrl);
          const sourceName = fo.sourceName ? String(fo.sourceName) : undefined;
          const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
          return {
            question: String(fo.question || ''),
            answer: String(fo.answer || ''),
            implication: fo.implication ? String(fo.implication) : undefined,
            implicationLabel: fo.implicationLabel ? sanitizeLabel(fo.implicationLabel, 'Assumed') : undefined,
            label: validateClaimLabel(sanitizeLabel(fo.label, 'Assumed'), sourceUrl, sourceType),
            sourceName,
            sourceUrl,
          };
        })
      : fallbackBrief.fiveAnswers;

    const rawTech = (parsed.techEstate || null) as Record<string, unknown> | null;
    const techEstate =
      rawTech && Array.isArray(rawTech.tiles) && rawTech.tiles.length > 0
        ? {
            tiles: rawTech.tiles.slice(0, 12).map((t) => {
              const to = (t || {}) as Record<string, unknown>;
              const sourceUrl = verifyExaUrl(to.sourceUrl);
              const sourceName = to.sourceName ? String(to.sourceName) : undefined;
              const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
              return {
                category: String(to.category || 'Platform'),
                detail: String(to.detail || ''),
                label: validateClaimLabel(sanitizeLabel(to.label, 'Assumed'), sourceUrl, sourceType),
                sourceName,
                sourceUrl,
              };
            }),
            clearOutNote: rawTech.clearOutNote ? String(rawTech.clearOutNote).trim() : undefined,
            whatItMeansForYou: safeStr(rawTech.whatItMeansForYou, fallbackBrief.techEstate.whatItMeansForYou),
          }
        : fallbackBrief.techEstate;

    const rawPov = (parsed.pointOfView || null) as Record<string, unknown> | null;
    const pointOfView = rawPov && rawPov.thesis
      ? {
          whatTheyWant: safeStr(rawPov.whatTheyWant, fallbackBrief.pointOfView.whatTheyWant),
          whatNumbersAllow: safeStr(rawPov.whatNumbersAllow, fallbackBrief.pointOfView.whatNumbersAllow),
          whereYouFit: safeStr(rawPov.whereYouFit, fallbackBrief.pointOfView.whereYouFit),
          thesis: safeStr(rawPov.thesis, fallbackBrief.pointOfView.thesis, true),
          testQuestion: safeStr(rawPov.testQuestion, fallbackBrief.pointOfView.testQuestion, true),
          fallbackPivot: safeStr(rawPov.fallbackPivot, fallbackBrief.pointOfView.fallbackPivot),
          mappingCue: safeStr(rawPov.mappingCue, fallbackBrief.pointOfView.mappingCue),
        }
      : fallbackBrief.pointOfView;

    const rawDecisionMakers = Array.isArray(parsed.decisionMakers) && parsed.decisionMakers.length > 0
      ? parsed.decisionMakers.slice(0, 10).map((dm) => {
          const dmo = (dm || {}) as Record<string, unknown>;
          const sourceUrl = verifyExaUrl(dmo.sourceUrl);
          const sourceName = dmo.sourceName ? String(dmo.sourceName) : undefined;
          const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
          const statusNote = dmo.statusNote ? String(dmo.statusNote).trim() : undefined;
          const rawTitle = String(dmo.title || '').trim();
          const titleWithStatus =
            statusNote && rawTitle && !rawTitle.toLowerCase().includes(statusNote.toLowerCase())
              ? `${rawTitle} · ${statusNote}`
              : rawTitle || statusNote || '';
          const rawTier = String(dmo.tier || '').trim().toLowerCase();
          const tier: 'above' | 'meeting' | 'beside' | 'under' | undefined =
            rawTier === 'above' || rawTier === 'meeting' || rawTier === 'beside' || rawTier === 'under'
              ? rawTier
              : undefined;
          const badgeTag = dmo.badgeTag ? String(dmo.badgeTag).trim().slice(0, 32) : undefined;
          return {
            name: String(dmo.name || 'Stakeholder'),
            title: titleWithStatus,
            statusNote,
            tier,
            badgeTag,
            roleInDecision: String(dmo.roleInDecision || ''),
            label: validateClaimLabel(sanitizeLabel(dmo.label, 'Assumed'), sourceUrl, sourceType),
            sourceName,
            sourceUrl,
          };
        })
      : fallbackBrief.decisionMakers;

    // Enforce Section 07 programmatic consistency:
    // 1) Lock IN THE ROOM strictly to the executive matching personProfile.name
    // 2) Cap LIKELY SIGNS to at most 1 primary economic buyer (CFO/CEO)
    const targetPersonNorm = personProfile.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
    const targetPersonTokens = targetPersonNorm.split(/\s+/).filter((t) => t.length >= 3);
    const isTargetMeetingExec = (dmName: string): boolean => {
      if (targetPersonTokens.length === 0) return false;
      const n = dmName.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
      if (n === targetPersonNorm || n.includes(targetPersonNorm) || targetPersonNorm.includes(n)) {
        return true;
      }
      const matchedTokens = targetPersonTokens.filter((tok) => n.includes(tok));
      return matchedTokens.length >= Math.min(2, targetPersonTokens.length);
    };
    const hasExactTargetInCommittee = rawDecisionMakers.some((dm) => isTargetMeetingExec(dm.name));
    // Deterministically prevent duplicate singular Group C-suite titles (e.g., two Group COOs or two Group CFOs)
    const seenSingularGroupRole = new Set<string>();
    const dedupedRawDecisionMakers = rawDecisionMakers.filter((dm) => {
      const singularMatch = dm.title.match(
        /\bgroup\s+(?:chief\s+(?:executive|financial|operating|information|technology|digital(?:\s+and\s+information)?|risk|compliance)\s+officer|ceo|cfo|coo|cio|cto|cdio|cro|cco)\b/i
      );
      if (!singularMatch) return true;
      const roleKey = singularMatch[0]
        .toLowerCase()
        .replace(/chief executive officer/g, 'ceo')
        .replace(/chief financial officer/g, 'cfo')
        .replace(/chief operating officer/g, 'coo')
        .replace(/chief digital(?:\s+and\s+information)? officer/g, 'cdio')
        .replace(/chief information officer/g, 'cio')
        .replace(/chief technology officer/g, 'cto')
        .replace(/chief risk officer/g, 'cro')
        .replace(/chief compliance officer/g, 'cco')
        .replace(/\s+/g, ' ')
        .trim();
      if (isTargetMeetingExec(dm.name)) {
        seenSingularGroupRole.add(roleKey);
        return true;
      }
      if (seenSingularGroupRole.has(roleKey)) return false;
      seenSingularGroupRole.add(roleKey);
      return true;
    });
    let likelySignsCount = 0;
    const decisionMakers = dedupedRawDecisionMakers.map((dm) => {
      let nextTier = dm.tier;
      let nextBadge = dm.badgeTag;
      let nextTitle = dm.title;
      let nextStatusNote = dm.statusNote;
      if (hasExactTargetInCommittee) {
        if (isTargetMeetingExec(dm.name)) {
          nextTier = 'meeting';
          nextBadge = 'IN THE ROOM';
        } else {
          // Strip accidental "In the meeting" text from non-attendee executives (e.g. CEO)
          nextTitle = nextTitle.replace(/\s*[·|]\s*in the meeting\b/gi, '').trim();
          if (nextStatusNote) {
            nextStatusNote = nextStatusNote.replace(/\bin the meeting\b\s*[·|]?\s*/gi, '').trim() || undefined;
          }
          if (nextBadge?.toUpperCase() === 'IN THE ROOM' || nextTier === 'meeting') {
            nextTier = nextTier === 'meeting' ? 'beside' : nextTier;
            nextBadge = /\b(ceo|chief executive|chairman|country leader)\b/i.test(nextTitle)
              ? 'SETS THE AGENDA'
              : /\b(cfo|chief financial)\b/i.test(nextTitle)
                ? 'LIKELY SIGNS'
                : 'INFLUENCER';
          }
        }
      }
      if (nextBadge?.toUpperCase() === 'LIKELY SIGNS') {
        likelySignsCount += 1;
        if (likelySignsCount > 1) {
          nextBadge = /\b(ceo|chief executive|chairman|country leader)\b/i.test(nextTitle)
            ? 'SETS THE AGENDA'
            : 'INFLUENCER';
        }
      }
      return {
        ...dm,
        title: nextTitle,
        statusNote: nextStatusNote,
        tier: nextTier,
        badgeTag: nextBadge,
      };
    });

    const rawSellerRel = (parsed.sellerRelationship || null) as Record<string, unknown> | null;
    const sellerRelationship =
      rawSellerRel && rawSellerRel.detail
        ? (() => {
            const sourceUrl = verifyExaUrl(rawSellerRel.sourceUrl);
            const sourceName = rawSellerRel.sourceName ? String(rawSellerRel.sourceName) : undefined;
            const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
            return {
              status: String(rawSellerRel.status || 'Relationship status to confirm').trim(),
              detail: String(rawSellerRel.detail).trim(),
              isExistingPartnerOrCustomer: Boolean(rawSellerRel.isExistingPartnerOrCustomer),
              label: validateClaimLabel(sanitizeLabel(rawSellerRel.label, 'Assumed'), sourceUrl, sourceType),
              sourceName,
              sourceUrl,
            };
          })()
        : undefined;

    const rawGlance = (parsed.accountAtAGlance || null) as Record<string, unknown> | null;
    const accountAtAGlance =
      rawGlance && (rawGlance.entitySummary || Array.isArray(rawGlance.kpiTiles))
        ? {
            entitySummary: String(rawGlance.entitySummary || '').trim(),
            kpiTiles: Array.isArray(rawGlance.kpiTiles)
              ? rawGlance.kpiTiles
                  .slice(0, 4)
                  .map((t) => {
                    const to = (t || {}) as Record<string, unknown>;
                    const sourceUrl = verifyExaUrl(to.sourceUrl);
                    const sourceName = to.sourceName ? String(to.sourceName) : undefined;
                    const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
                    return {
                      value: String(to.value || '').trim(),
                      label: String(to.label || '').trim(),
                      claimLabel: validateClaimLabel(sanitizeLabel(to.claimLabel, 'Assumed'), sourceUrl, sourceType),
                      sourceName,
                      sourceUrl,
                    };
                  })
                  .filter((t) => Boolean(t.value && t.label))
              : [],
            datedExecutiveQuotes: Array.isArray(rawGlance.datedExecutiveQuotes)
              ? rawGlance.datedExecutiveQuotes
                  .slice(0, 5)
                  .map((q) => {
                    const qo = (q || {}) as Record<string, unknown>;
                    const sourceUrl = verifyExaUrl(qo.sourceUrl);
                    const sourceName = qo.sourceName ? String(qo.sourceName) : undefined;
                    const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
                    return {
                      quote: String(qo.quote || '').trim(),
                      speakerAndContext: String(qo.speakerAndContext || '').trim(),
                      date: qo.date ? String(qo.date).trim() : undefined,
                      label: validateClaimLabel(sanitizeLabel(qo.label, 'Known'), sourceUrl, sourceType),
                      sourceName,
                      sourceUrl,
                    };
                  })
                  .filter((q) => {
                    if (!q.quote || !q.speakerAndContext) return false;
                    // Reject third-person press-release summaries or article headlines masquerading as executive quotes
                    if (
                      /^[A-Z][\w\s&.\-]{1,42}\s+(?:says|said|announced|has\s+won|was\s+named|was\s+awarded|received|reported|reports|expands|launches)\b/i.test(
                        q.quote
                      ) ||
                      /\b(?:says it|has been named|was awarded|according to a press release|reports financial results|announces financial results)\b/i.test(q.quote) ||
                      /\s\|\s/.test(q.quote)
                    ) {
                      return false;
                    }
                    // Reject stale pre-2023 quotes
                    const staleYearMatch = `${q.date || ''} ${q.speakerAndContext}`.match(/\b(201\d|202[0-2])\b/);
                    const freshYearMatch = `${q.date || ''} ${q.speakerAndContext}`.match(/\b(202[4-9])\b/);
                    if (staleYearMatch && !freshYearMatch) return false;
                    return isQuoteGroundedInSources(q.quote, q.speakerAndContext);
                  })
              : undefined,
            missingDocumentInsight: rawGlance.missingDocumentInsight
              ? String(rawGlance.missingDocumentInsight).trim()
              : undefined,
            missingDocumentLabel: rawGlance.missingDocumentLabel
              ? sanitizeLabel(rawGlance.missingDocumentLabel, 'Known')
              : undefined,
          }
        : undefined;

    const rawPeopleInsights = (parsed.peopleMapInsights || null) as Record<string, unknown> | null;
    const peopleMapInsights = rawPeopleInsights
      ? {
          structuralFact: rawPeopleInsights.structuralFact
            ? String(rawPeopleInsights.structuralFact).trim()
            : undefined,
          profileVerificationWarning: rawPeopleInsights.profileVerificationWarning
            ? String(rawPeopleInsights.profileVerificationWarning).trim()
            : undefined,
          missingRoles: Array.isArray(rawPeopleInsights.missingRoles)
            ? rawPeopleInsights.missingRoles
                .slice(0, 4)
                .map((mr) => {
                  const mro = (mr || {}) as Record<string, unknown>;
                  return {
                    roleTitle: String(mro.roleTitle || '').trim(),
                    whyItMatters: String(mro.whyItMatters || '').trim(),
                    actionTag: mro.actionTag ? String(mro.actionTag).trim() : 'ASK',
                  };
                })
                .filter((mr) => Boolean(mr.roleTitle))
            : undefined,
          internalWarmIntroTip: rawPeopleInsights.internalWarmIntroTip
            ? String(rawPeopleInsights.internalWarmIntroTip).trim()
            : undefined,
        }
      : undefined;

    const qualificationEvidence = Array.isArray(parsed.qualificationEvidence)
      ? parsed.qualificationEvidence
          .slice(0, 8)
          .map((qe) => {
            const qeo = (qe || {}) as Record<string, unknown>;
            const rawStatus = String(qeo.status || 'UNKNOWN').trim().toUpperCase();
            // Pre-meeting epistemic discipline: nothing can be confirmed above HYPOTHESIS before the call
            const status: 'HYPOTHESIS' | 'UNKNOWN' =
              rawStatus === 'UNKNOWN' ? 'UNKNOWN' : 'HYPOTHESIS';
            const sourceUrl = verifyExaUrl(qeo.sourceUrl);
            const sourceName = qeo.sourceName ? String(qeo.sourceName) : undefined;
            const sourceType = sourceUrl || sourceName ? inferSourceType(sourceUrl, sourceName) : undefined;
            return {
              element: String(qeo.element || '').trim(),
              status,
              whereItStands: String(qeo.whereItStands || '').trim(),
              questionToMoveIt: String(qeo.questionToMoveIt || '').trim(),
              evidenceNeededBeforeCommit: String(qeo.evidenceNeededBeforeCommit || '').trim(),
              claimLabel: qeo.claimLabel
                ? validateClaimLabel(sanitizeLabel(qeo.claimLabel, 'Hypothesis'), sourceUrl, sourceType)
                : undefined,
              sourceName,
              sourceUrl,
            };
          })
          .filter((qe) => Boolean(qe.element && qe.whereItStands))
      : undefined;

    const whoElseToReach = Array.isArray(parsed.whoElseToReach) && parsed.whoElseToReach.length > 0
      ? parsed.whoElseToReach.slice(0, 8).map((w) => {
          const wo = (w || {}) as Record<string, unknown>;
          const sourceUrl = verifyExaUrl(wo.sourceUrl);
          const sourceType = sourceUrl ? inferSourceType(sourceUrl) : undefined;
          return {
            role: String(wo.role || ''),
            reason: String(wo.reason || ''),
            label: validateClaimLabel(sanitizeLabel(wo.label, 'Hypothesis'), sourceUrl, sourceType),
            sourceUrl,
          };
        })
      : fallbackBrief.whoElseToReach;

    const whoElseToReachReferralAsk = safeStr(
      parsed.whoElseToReachReferralAsk,
      fallbackBrief.whoElseToReachReferralAsk,
      true
    );

    const rawPostCheck = (parsed.postMeetingCheck || null) as Record<string, unknown> | null;
    const postMeetingCheck = rawPostCheck && rawPostCheck.painPrompt
      ? {
          painPrompt: safeStr(rawPostCheck.painPrompt, fallbackBrief.postMeetingCheck.painPrompt),
          budgetPrompt: safeStr(rawPostCheck.budgetPrompt, fallbackBrief.postMeetingCheck.budgetPrompt),
          timingPrompt: safeStr(rawPostCheck.timingPrompt, fallbackBrief.postMeetingCheck.timingPrompt),
          timingLabel: rawPostCheck.timingLabel ? sanitizeLabel(rawPostCheck.timingLabel, 'Assumed') : undefined,
          pursueCriteria: safeStr(rawPostCheck.pursueCriteria, fallbackBrief.postMeetingCheck.pursueCriteria),
          nurtureCriteria: safeStr(rawPostCheck.nurtureCriteria, fallbackBrief.postMeetingCheck.nurtureCriteria),
          dropCriteria: safeStr(rawPostCheck.dropCriteria, fallbackBrief.postMeetingCheck.dropCriteria),
        }
      : fallbackBrief.postMeetingCheck;

    // Deterministically derive the 8 categorized source-linked sections matching exact PDF headings 01-08
    // (saving ~2,500 LLM output tokens for deeper detail in the flagship structured modules above!).
    const repKnownText = (repIntake?.repKnownContext || '').trim();
    const derivedSections = [
      {
        id: 'sec-1',
        number: 1,
        title: '01 Your objective for this meeting',
        summary: 'Three objectives for meeting one and the exact exit goal you leave with.',
        claims: [
          ...(repKnownText
            ? [
                {
                  id: 'c-rep-known',
                  text: repKnownText,
                  label: validateClaimLabel('Known', undefined, 'Rep context'),
                  sourceName: 'Rep context (overrides conflicting web findings)',
                  sourceType: 'Rep context' as SourceType,
                  sourceUrl: undefined,
                  sourceDate: today,
                  moreDetail: 'Provided directly in pre-research rep intake (E2).',
                },
              ]
            : []),
          ...meetingObjectives.map((o, i) => ({
            id: `c1-obj-${i + 1}`,
            text: `${o.title}: ${o.detail}`,
            label: (o.label || 'Seller says') as ClaimLabel,
            sourceName: 'WhyLine Meeting Playbook',
            sourceType: 'Rep context' as SourceType,
            sourceUrl: undefined,
            sourceDate: today,
          })),
          {
            id: 'c1-leave',
            text: `You leave with: ${youLeaveWith}`,
            label: 'Seller says' as ClaimLabel,
            sourceName: 'WhyLine Meeting Playbook',
            sourceType: 'Rep context' as SourceType,
            sourceUrl: undefined,
            sourceDate: today,
          },
        ],
      },
      {
        id: 'sec-2',
        number: 2,
        title: '02 Running the meeting',
        summary: '45-minute plan, 20-minute cut rule, rapport hooks, script, proof point, and objection counters.',
        claims: [
          ...rapportHooks.map((h, i) => ({
            id: `c2-rap-${i + 1}`,
            text: `Rapport hook: ${h.text}`,
            label: h.label,
            sourceName: h.sourceName,
            sourceType: h.sourceUrl || h.sourceName ? inferSourceType(h.sourceUrl, h.sourceName) : undefined,
            sourceUrl: h.sourceUrl,
            sourceDate: today,
          })),
          ...objections.slice(0, 4).map((obj, i) => ({
            id: `c2-obj-${i + 1}`,
            text: `If they say ${obj.objection} → ${obj.response}`,
            label: obj.label,
            sourceName: obj.sourceName,
            sourceType: obj.sourceUrl || obj.sourceName ? inferSourceType(obj.sourceUrl, obj.sourceName) : undefined,
            sourceUrl: obj.sourceUrl,
            sourceDate: today,
          })),
        ],
      },
      {
        id: 'sec-3',
        number: 3,
        title: '03 The person you are meeting',
        summary: 'Executive pedigree, career timeline, tenure context, track record, public voice, and how to treat them.',
        claims: [
          {
            id: 'c3-sum',
            text: personProfile.summary,
            label: sanitizeLabel(rawCard.whoLabel, 'Assumed'),
            sourceName: domain,
            sourceType: 'Company release' as SourceType,
            sourceUrl: undefined,
            sourceDate: today,
            moreDetail: personProfile.tenureWarning,
          },
          ...personProfile.careerHighlights.slice(0, 4).map((hl, i) => ({
            id: `c3-car-${i + 1}`,
            text: hl,
            label: 'Assumed' as ClaimLabel,
            sourceName: 'Public biography',
            sourceType: 'Major news' as SourceType,
            sourceUrl: undefined,
            sourceDate: today,
          })),
        ],
      },
      {
        id: 'sec-4',
        number: 4,
        title: '04 What happened this year',
        summary: yearTimelineHygieneCheck,
        claims: yearTimeline.map((ev, i) => ({
          id: `c4-ev-${i + 1}`,
          text: `${ev.date}: ${ev.event}`,
          label: ev.label,
          sourceName: ev.sourceName,
          sourceType: ev.sourceType,
          sourceUrl: ev.sourceUrl,
          sourceDate: ev.date,
        })),
      },
      {
        id: 'sec-5',
        number: 5,
        title: '05 The account in five answers',
        summary: 'Company check, five executive answers, and public technology estate.',
        claims: [
          ...fiveAnswers.map((fa, i) => ({
            id: `c5-fa-${i + 1}`,
            text: `${fa.question} ${fa.answer}`,
            label: fa.label,
            sourceName: fa.sourceName,
            sourceType: fa.sourceUrl || fa.sourceName ? inferSourceType(fa.sourceUrl, fa.sourceName) : undefined,
            sourceUrl: fa.sourceUrl,
            sourceDate: today,
            moreDetail: fa.implication,
          })),
          ...techEstate.tiles.slice(0, 4).map((t, i) => ({
            id: `c5-tech-${i + 1}`,
            text: `${t.category}: ${t.detail}`,
            label: t.label,
            sourceName: t.sourceName,
            sourceType: t.sourceUrl || t.sourceName ? inferSourceType(t.sourceUrl, t.sourceName) : undefined,
            sourceUrl: t.sourceUrl,
            sourceDate: today,
          })),
        ],
      },
      {
        id: 'sec-6',
        number: 6,
        title: '06 Our point of view',
        summary: 'Where executive targets, budget reality, and your solution intersect — plus 3-row CEO-to-question map.',
        claims: [
          {
            id: 'c6-pov',
            text: `Point of View: ${pointOfView.thesis}`,
            label: 'Hypothesis' as ClaimLabel,
            moreDetail: `Test live: ${pointOfView.testQuestion}`,
          },
          ...normalizedMapping.map((m, i) => ({
            id: `c6-map-${i + 1}`,
            text: `Goal: ${m.companyGoal} → Problem: ${m.likelyProblem} → Test: "${m.questionToTest}"`,
            label: m.goalLabel,
          })),
        ],
      },
      {
        id: 'sec-7',
        number: 7,
        title: '07 Who decides',
        summary: 'Buying committee individuals, sponsor introduction path, referral ask, and competitive alternatives.',
        claims: [
          ...decisionMakers.map((dm, i) => ({
            id: `c7-dm-${i + 1}`,
            text: `${dm.name} (${dm.title}): ${dm.roleInDecision}`,
            label: dm.label,
            sourceName: dm.sourceName,
            sourceType: dm.sourceUrl || dm.sourceName ? inferSourceType(dm.sourceUrl, dm.sourceName) : undefined,
            sourceUrl: dm.sourceUrl,
            sourceDate: today,
          })),
          ...normalizedAlts.map((a, i) => ({
            id: `c7-alt-${i + 1}`,
            text: `Alternative — ${a.name} (${a.type}): Where you win: ${a.whereYouWin} | At risk: ${a.whereAtRisk}`,
            label: a.label,
          })),
        ],
      },
      {
        id: 'sec-8',
        number: 8,
        title: '08 After the meeting: is there a deal?',
        summary: 'Three post-call criteria deciding Pursue vs Nurture vs Drop, plus searched-not-found gaps.',
        claims: [
          {
            id: 'c8-check',
            text: `Deal check: (1) ${postMeetingCheck.painPrompt} (2) ${postMeetingCheck.budgetPrompt} (3) ${postMeetingCheck.timingPrompt}`,
            label: 'Seller says' as ClaimLabel,
            sourceName: 'WhyLine Deal Check',
            sourceType: 'Rep context' as SourceType,
            sourceDate: today,
          },
          ...(Array.isArray(parsed.searchedNotFound)
            ? parsed.searchedNotFound.slice(0, 5).map((g, i) => ({
                id: `c8-gap-${i + 1}`,
                text: `Searched & not found: ${String(g)}`,
                label: 'Gap' as ClaimLabel,
              }))
            : []),
        ],
      },
    ];

    const rawWhoLabel = sanitizeLabel(rawCard.whoLabel, safeNumberedSources.length > 0 ? 'Assumed' : 'Assumed');
    const validatedWhoLabel =
      rawWhoLabel === 'Known' && safeNumberedSources.length === 0 && !repIntake?.attendees
        ? ('Assumed' as ClaimLabel)
        : rawWhoLabel;

      const briefRegionalCtx = buildRegionalSearchContext(
        companyName,
        domain,
        String(account.region || '').trim()
      );
      const rawEnrichedHq = String(accountProfileEnrichment?.headquartersLocation || '').trim();
      const rawEnrichedDesc = String(accountProfileEnrichment?.description || '').trim();
      const isNonUsAccount = !/\b(united states|usa|us|north america|global)\b/i.test(
        String(account.region || '')
      );
      const enrichedIsForeignUs =
        (briefRegionalCtx.isRegionalSubsidiary || isNonUsAccount) &&
        (/\b(united states|u\.s\.|new york|california|texas|chicago|boston|san francisco|seattle|atlanta|washington,?\s*dc|,\s*(?:ny|ca|tx|il|ma|wa|va|nj|ga|fl))\b/i.test(
          rawEnrichedHq
        ) ||
          /\b(in the united states|throughout the u\.?s\.?|u\.?s\.?\s+firm)\b/i.test(rawEnrichedDesc));

      const rawEmpNum = enrichedIsForeignUs ? undefined : accountProfileEnrichment?.numberOfEmployees;
      const formattedEmployees =
        typeof rawEmpNum === 'number' && Number.isFinite(rawEmpNum) && rawEmpNum > 0
          ? `${rawEmpNum.toLocaleString('en-US')} employees`
          : String(account.employeeBand || '').trim() || undefined;
      const isGimmickHq = /^(?:the\s+cloud|cloud|global|worldwide|remote|virtual|distributed|everywhere|n\/a)$/i.test(
        rawEnrichedHq
      );
      const rawHqText =
        (!enrichedIsForeignUs && !isGimmickHq && rawEnrichedHq) ||
        [String(account.hqCity || '').trim(), String(account.region || '').trim()].filter(Boolean).join(', ') ||
        undefined;
      const dedupedHq = (() => {
        if (!rawHqText) return undefined;
        const parts = rawHqText.split(',').map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2 && parts[0].toLowerCase() === parts[1].toLowerCase()) {
          return [parts[0], String(account.region || '').trim()].filter(Boolean).join(', ');
        }
        return rawHqText;
      })();
      const cleanedEnrichedDesc = cleanLinkedInScrapeNoise(rawEnrichedDesc);
      const userAccountIndustry = String(account.industry || '').trim();
      const enrichedIndustry = String(accountProfileEnrichment?.industry || '').trim();
      const rawStockSym = String(accountProfileEnrichment?.mainStockSymbol || '').trim();
      // Reject non-primary German/European WKN cross-listing codes like "5Q5" when companyCheck/sources give NYSE/NASDAQ ticker
      const isForeignWknCode = /^\d[A-Z0-9]{1,4}$/i.test(rawStockSym);
      const companyEntityText = String(
        ((parsed.companyCheck as Record<string, unknown> | undefined)?.matchedEntity as string) ||
          accountAtAGlance?.entitySummary ||
          ''
      );
      const tickerCorpus = [
        companyEntityText,
        ...numberedSourcesDirectory.slice(0, 12).map((s) => `${s.title} ${s.snippet.slice(0, 160)}`),
      ].join(' ');
      const primaryExchangeTickerMatch = tickerCorpus.match(
        /\b((?:NYSE|NASDAQ|LSE|DFM|ADX|Tadawul|TASI)\s*:\s*[A-Z0-9.\-]{1,8})\b/i
      );
      const resolvedStockSymbol = enrichedIsForeignUs
        ? undefined
        : isForeignWknCode
          ? primaryExchangeTickerMatch?.[1] || undefined
          : rawStockSym || primaryExchangeTickerMatch?.[1] || undefined;
      const rawFiscalSummary = String(accountProfileEnrichment?.fiscalYearSummary || '').trim();
      // Fix SalesMotion off-by-one FY label when a Jan/Feb/Mar fiscal year ends in the next calendar year (e.g. ends 2027-01-31 -> FY2027)
      const cleanedFiscalSummary = (() => {
        if (!rawFiscalSummary) return undefined;
        const m = rawFiscalSummary.match(/\bFY(202\d)\b[\s\S]*?\bends?\s+(202\d)-(0[1-3])-/i);
        if (m && Number(m[2]) === Number(m[1]) + 1) {
          return rawFiscalSummary.replace(new RegExp(`\\bFY${m[1]}\\b`, 'i'), `FY${m[2]}`);
        }
        return rawFiscalSummary;
      })();
      const fastFacts = {
        headquarters: dedupedHq,
        industry:
          userAccountIndustry && !/^enterprise$/i.test(userAccountIndustry)
            ? userAccountIndustry
            : enrichedIndustry || userAccountIndustry || undefined,
        employeeCount: formattedEmployees,
        stockSymbol: resolvedStockSymbol,
        fiscalYearSummary: cleanedFiscalSummary,
        description:
          (!enrichedIsForeignUs && cleanedEnrichedDesc) ||
          accountAtAGlance?.entitySummary ||
          undefined,
      };

      const brief = {
      accountId: String(account.id || fallbackBrief.accountId),
      generatedAt: today,
      rechecked24h: true,
      sourceCount: mergedSignals.length,
      liveExaEnriched,
      exaResearchMode,
      fastFacts,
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
      sellerRelationship,
      accountAtAGlance,
      factYouCouldNotHaveKnown,
      youLeaveWith,
      disclaimerNote: `Built from public sources on ${today}. The meeting date, place, and length are assumed until you confirm them. ${companyName} has not reviewed this brief.`,
      meetingBridge,
      intakeGaps: fallbackBrief.intakeGaps,
      sixtySecondCard: {
        who: safeStr(rawCard.who, fallbackBrief.sixtySecondCard.who, true),
        whoLabel: validatedWhoLabel,
        dealTypeSummary: safeStr(rawCard.dealTypeSummary, fallbackBrief.sixtySecondCard.dealTypeSummary, true),
        yourView: safeStr(rawCard.yourView, fallbackBrief.sixtySecondCard.yourView, true),
        askThem: safeStr(rawCard.askThem, fallbackBrief.sixtySecondCard.askThem, true),
        leaveWith: safeStr(rawCard.leaveWith, fallbackBrief.sixtySecondCard.leaveWith, true),
        goldenRule: safeStr(rawCard.goldenRule, fallbackBrief.sixtySecondCard.goldenRule, true),
        whyNow: safeWhyNow,
        whyNowLabel: validatedWhyNowLabel,
        whyNowSource: String(rawCard.whyNowSource || fallbackBrief.sixtySecondCard.whyNowSource),
        whyNowSourceUrl,
        stakeholderFocus: String(rawCard.stakeholderFocus || fallbackBrief.sixtySecondCard.stakeholderFocus),
        commercialAngle: String(rawCard.commercialAngle || fallbackBrief.sixtySecondCard.commercialAngle),
        timingActBy: String(rawCard.timingActBy || fallbackBrief.sixtySecondCard.timingActBy),
      },
      meetingObjectives,
      meetingPlan,
      rapportHooks: rapportHooks.length > 0 ? rapportHooks : fallbackBrief.rapportHooks,
      proofPoint,
      objections,
      personProfile,
      yearTimelineHygieneCheck,
      yearTimeline,
      fiveAnswers,
      techEstate,
      pointOfView,
      decisionMakers,
      whoElseToReach,
      whoElseToReachReferralAsk,
      peopleMapInsights,
      qualificationEvidence,
      postMeetingCheck,
      sourcesDirectory: publicSourcesDirectory,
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
        beforeYouGoInVerify:
          Array.isArray(rawPersona.beforeYouGoInVerify) && rawPersona.beforeYouGoInVerify.length > 0
            ? rawPersona.beforeYouGoInVerify.map(String)
            : fallbackBrief.personaDoAndDoNot.beforeYouGoInVerify,
        doNotRaise: (() => {
          const baseList =
            Array.isArray(rawPersona.doNotRaise) && rawPersona.doNotRaise.length > 0
              ? rawPersona.doNotRaise.map(String)
              : fallbackBrief.personaDoAndDoNot.doNotRaise;
          const flaggedNotes = mergedSignals
            .filter((s) => s.doNotMention)
            .slice(0, 2)
            .map((s) => `${s.title} — sensitive topic (internal awareness only; do not raise in openers or conversation).`);
          const mergedDoNotRaise = [...baseList];
          for (const note of flaggedNotes) {
            const keyWord = note.slice(0, 28).toLowerCase();
            if (!mergedDoNotRaise.some((existing) => existing.toLowerCase().includes(keyWord))) {
              mergedDoNotRaise.unshift(note);
            }
          }
          return mergedDoNotRaise.slice(0, 6);
        })(),
      },
      mappingRows: normalizedMapping.length > 0 ? normalizedMapping : fallbackBrief.mappingRows,
      alternatives: normalizedAlts.length > 0 ? normalizedAlts : fallbackBrief.alternatives,
      searchedNotFound: (() => {
        const rawList =
          Array.isArray(parsed.searchedNotFound) && parsed.searchedNotFound.length > 0
            ? parsed.searchedNotFound.map(String)
            : fallbackBrief.searchedNotFound;
        // Cross-check against found decisionMakers, personProfile, whoElseToReach & cited sources
        // so we NEVER mark a role as "not found" when the brief already cited the named person!
        const foundRoleText = [
          personProfile.roleSubtitle,
          ...decisionMakers.map((dm) => `${dm.name} ${dm.title}`),
          ...whoElseToReach.map((w) => w.role),
          ...numberedSourcesDirectory.map((s) => `${s.title} ${s.snippet.slice(0, 200)}`),
        ]
          .join(' | ')
          .toLowerCase();
        const roleChecks: Array<{ notFoundRe: RegExp; foundRe: RegExp }> = [
          {
            notFoundRe: /\bhead of technology(?:\s*(?:and|&)\s*alliances)?\b|\balliances\s*(?:head|lead|director)\b/i,
            foundRe: /\bhead of technology,?\s*alliances|\bptaszynski\b|\bhead of alliances\b/i,
          },
          {
            notFoundRe: /\bchief technology officer\b|\bcto\b/i,
            foundRe: /\b(?:chief technology officer|cto)\b/i,
          },
          {
            notFoundRe: /\bchief ai officer\b|\bcaio\b/i,
            foundRe: /\bchief ai officer\b/i,
          },
          {
            notFoundRe: /\bchief operating officer\b|\bcoo\b/i,
            foundRe: /\bchief operating officer\b/i,
          },
          {
            notFoundRe: /\bchief financial officer\b|\bcfo\b/i,
            foundRe: /\b(?:chief financial officer|group cfo)\b/i,
          },
          {
            notFoundRe: /\bchief regulatory|\bchief compliance\b/i,
            foundRe: /\bchief regulatory|\bchief compliance\b/i,
          },
        ];
        return rawList.filter((item) => {
          for (const check of roleChecks) {
            if (check.notFoundRe.test(item) && check.foundRe.test(foundRoleText)) {
              // Only drop if the brief actually has a named person (not just a role fallback) for that title
              const hasNamedInBrief =
                decisionMakers.some((dm) => check.foundRe.test(`${dm.name} ${dm.title}`) && dm.name.trim().includes(' ')) ||
                (check.foundRe.test(personProfile.roleSubtitle) && personProfile.name.trim().includes(' ')) ||
                numberedSourcesDirectory.some((s) => /\/contacts\/|\/leadership|\/governance/i.test(s.url) && check.foundRe.test(`${s.title} ${s.snippet}`));
              if (hasNamedInBrief) return false;
            }
          }
          return true;
        });
      })(),
      sections: derivedSections,
    };

    const cleanBrief = finalizeBriefPipeline(brief as unknown as Record<string, unknown>) as typeof brief;

    return {
      status: 200,
      data: {
        mode: 'live',
        groundingDisabled: true,
        exaSourceCount,
        exaResearchMode,
        signals: mergedSignals,
        brief: cleanBrief,
        ...(auditFixesApplied.length > 0 ? { auditFixesApplied } : {}),
        ...(partialPartErrors.length > 0
          ? { apiDiagnostic: `Partial synthesis warning: ${partialPartErrors.join('; ')}` }
          : {}),
        note: `Synthesized flagship Executive Brief via WhyLine Deep Analysis${
          liveSignals.length > 0
            ? ` + ${liveSignals.length} ${
                exaResearchMode === 'deep'
                  ? 'Deep Search'
                  : exaResearchMode === 'deep-lite'
                    ? 'Deep-Lite Search'
                    : 'public web'
              } sources`
            : ''
        } (${
          briefStage === 'audit_and_finalize'
            ? `5-stage verified pipeline${
                auditFixesApplied.length > 0
                  ? ` · ${auditFixesApplied.length} accuracy ${auditFixesApplied.length === 1 ? 'check' : 'checks'} applied`
                  : ' · 100% source-audited'
              }`
            : '2-stage pipeline'
        } · Inline [1..${publicSourcesDirectory.length}] citations & E5 enforced).`,
      },
    };
  } catch (err) {
    if (briefStage !== 'full' && briefStage !== 'audit_and_finalize') {
      return {
        status: 200,
        data: {
          mode: 'fallback',
          briefStage,
          apiDiagnostic: `Stage ${briefStage} LLM error (${creds.llmProvider}): ${err instanceof Error ? err.message : 'error'}`,
        },
      };
    }
    const exaNativeFallback = buildExaNativeFallback();
    const rawEmpFb = accountProfileEnrichment?.numberOfEmployees;
    const fallbackFastFacts = {
      headquarters:
        String(accountProfileEnrichment?.headquartersLocation || '').trim() ||
        [String(account.hqCity || '').trim(), String(account.region || '').trim()].filter(Boolean).join(', ') ||
        undefined,
      industry:
        String(accountProfileEnrichment?.industry || '').trim() ||
        String(account.industry || '').trim() ||
        undefined,
      employeeCount:
        typeof rawEmpFb === 'number' && Number.isFinite(rawEmpFb) && rawEmpFb > 0
          ? `${rawEmpFb.toLocaleString('en-US')} employees`
          : String(account.employeeBand || '').trim() || undefined,
      stockSymbol: String(accountProfileEnrichment?.mainStockSymbol || '').trim() || undefined,
      fiscalYearSummary:
        String(accountProfileEnrichment?.fiscalYearSummary || '').trim() || undefined,
      description: String(accountProfileEnrichment?.description || '').trim() || undefined,
    };
    return {
      status: 200,
      data: {
        mode: exaNativeFallback ? 'live' : 'fallback',
        groundingDisabled: true,
        exaSourceCount,
        exaResearchMode,
        signals: mergedSignals,
        brief: exaNativeFallback
          ? { ...exaNativeFallback, fastFacts: fallbackFastFacts }
          : { ...fallbackBrief, fastFacts: fallbackFastFacts, sourcesDirectory: publicSourcesDirectory },
        note: exaNativeFallback
          ? `Synthesized flagship Executive Brief via Live Deep Search (${exaResearchMode} · ${publicSourcesDirectory.length} verified primary sources).`
          : 'Generated Executive Brief from verified public web sources.',
        apiDiagnostic: `LLM brief synthesis error (${creds.llmProvider}): ${err instanceof Error ? err.message : 'error'}`,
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
      providerUsed: 'WhyLine Audio Analysis',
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

  const tookItems = sentences.slice(0, 5).map((s, idx) => {
    const isGuess = /\b(think|maybe|probably|guess|assume|might|seems|أعتقد|ربما|ممكن)\b/i.test(s);
    return {
      id: `tk-${Date.now()}-${idx}`,
      field: idx === 0 ? 'Identify Pain' : idx === 1 ? 'Decision Criteria' : idx === 2 ? 'Next Steps' : 'Deal Context',
      text: s,
      tag: (isGuess ? 'Still a guess' : 'Buyer said') as 'Buyer said' | 'Still a guess',
    };
  });

  return {
    transcript: clean,
    languageDetected,
    tookItems,
    structuredSummary: {
      buyerPriorities: sentences.slice(0, 2),
      confirmedPains: sentences.filter((s) => /pain|manual|slow|risk|audit|delay|problem|مشكلة|بطء/i.test(s)).slice(0, 2),
      objectionsRaised: sentences
        .filter(
          (s) =>
            /concern|worry|blocker|hesitat|pushback|objection|too high|expensive|no budget|residency|security|ميزانية|أمن/i.test(
              s
            ) && !/\bbudget\s+(?:is\s+)?approved\b/i.test(s)
        )
        .slice(0, 2),
      commitments: sentences.filter((s) => /send|share|next|week|follow|recap|meeting|الأسبوع|ملخص/i.test(s)).slice(0, 2),
      openRisks: clean ? ['Written buyer confirmation via bilingual recap is still pending (Stage 2 gate).'] : [],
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
    } catch {
      notes.push('Used structured debrief extraction');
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
        notes.push('Extracted handwriting via WhyLine Vision Analysis');
      } catch (err) {
        notes.push(`Photo OCR error: ${err instanceof Error ? err.message : 'failed'}`);
      }
    } else {
      notes.push('No LLM Vision key configured for handwriting OCR — using preview fallback.');
    }
  }

  // Never fabricate a fake debrief when transcription / OCR produced no real text
  if (!transcript) {
    return {
      status: 422,
      data: {
        error:
          'Could not transcribe the recording or image. Please retry recording or type/paste your debrief notes directly.',
        notes,
      },
    };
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

      notes.push('Structured debrief extracted via WhyLine Deep Analysis');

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

function mapDebriefFieldToLetter(field: string, fallback: MeddpiccLetter = 'I'): MeddpiccLetter {
  const lower = field.toLowerCase();
  if (/metric|roi|budget|value|cost|pilot|saving|kpi/i.test(lower)) return 'M';
  if (/economic|cfo|sponsor|approv|sign|board/i.test(lower)) return 'E';
  if (/criteria|criterion|residency|security|infosec|requirement|compliance/i.test(lower)) return 'D1';
  if (/decision process|next step|timeline|schedule|meeting|commit|follow/i.test(lower)) return 'D2';
  if (/paper|procurement|legal|contract|po\b|vendor/i.test(lower)) return 'P';
  if (/pain|problem|bottleneck|risk|challenge|headache|issue/i.test(lower)) return 'I';
  if (/champion|advocate|internal/i.test(lower)) return 'C1';
  if (/compet|incumbent|alternative|replace|alongside/i.test(lower)) return 'C2';
  return fallback;
}

function buildDeterministicRecap(account: Record<string, unknown>, sellerProfile: Record<string, unknown>) {
  const name = String(account.name || 'Account');
  const persona = String(account.meetingPersona || 'Executive Team');
  const sellerName = String(sellerProfile.companyName || 'WhyLine');
  const debrief = (account.debrief || {}) as Record<string, unknown>;
  const summary = (debrief.structuredSummary || {}) as Record<string, string[]>;
  const transcript = typeof debrief.transcript === 'string' ? debrief.transcript.trim() : '';
  const rawTook = Array.isArray(debrief.tookItems)
    ? (debrief.tookItems as Array<{ field?: string; text?: string; tag?: string }>)
    : [];

  const candidatePoints: Array<{ letter: MeddpiccLetter; text: string }> = [];
  const seen = new Set<string>();
  const pushUnique = (text: string | undefined, letter: MeddpiccLetter) => {
    const clean = (text || '').trim();
    if (!clean || clean.length < 4) return;
    const key = clean.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    candidatePoints.push({ letter, text: clean });
  };

  // 1. Prioritize explicit "Buyer said" extracted items from the debrief
  for (const item of rawTook) {
    if (String(item.tag || '').toLowerCase().includes('buyer')) {
      pushUnique(item.text, mapDebriefFieldToLetter(String(item.field || ''), 'I'));
    }
  }

  // 2. Supplement with structured debrief summary points
  for (const pain of summary.confirmedPains || []) pushUnique(pain, 'I');
  for (const prio of summary.buyerPriorities || []) pushUnique(prio, 'D1');
  for (const obj of summary.objectionsRaised || []) pushUnique(obj, 'D1');
  for (const commit of summary.commitments || []) pushUnique(commit, 'D2');

  // 3. If still fewer than 2 points and we have a transcript, pull sentences from the transcript directly
  if (candidatePoints.length < 2 && transcript) {
    const sentences = transcript
      .split(/(?<=[.!?\n])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 8);
    if (sentences.length > 0) {
      for (let i = 0; i < Math.min(sentences.length, 4); i++) {
        pushUnique(sentences[i], i === 0 ? 'I' : i === 1 ? 'D1' : 'D2');
      }
    } else {
      pushUnique(transcript, 'I');
    }
  }

  // 4. Only use generic fallback points if no debrief content exists at all
  if (candidatePoints.length === 0) {
    pushUnique(`Address priority compliance & operational visibility bottlenecks at ${name}.`, 'I');
    pushUnique(
      'Confirm initial engagement scope and security/residency requirements with technical stakeholders within 10 business days.',
      'D2'
    );
  }

  const finalPoints = candidatePoints.slice(0, 4).map((pt, idx) => {
    const hasArabic = /[\u0600-\u06FF]/.test(pt.text);
    return {
      id: `rp-${idx + 1}`,
      letter: pt.letter,
      english: pt.text,
      arabic: hasArabic ? pt.text : `ملخص النقطة (${idx + 1}): ${pt.text}`,
      backTranslation: pt.text,
      glossaryTerms: [],
    };
  });

  const personaClean = persona.trim();
  const greetingAddressee =
    !personaClean || /^(chief|vp|svp|evp|head|director|group|senior|managing|executive|ciso|cio|cfo|cto|ceo)\b/i.test(personaClean)
      ? `${name} team`
      : `${personaClean.split(' ')[0]} team`;

  return {
    subjectEn: `${name} × ${sellerName} — Meeting Follow-Up & Next Steps`,
    subjectAr: `${name} × ${sellerName} — ملخص الاجتماع والخطوات القادمة`,
    greetingEn: `Dear ${greetingAddressee}, thank you for the conversation today. To make sure we captured everything accurately, here is a concise recap of what we discussed and agreed:`,
    greetingAr: `تحية طيبة، نشكركم على اللقاء المثمر اليوم. لضمان دقة توثيق ما تم نقاشه والاتفاق عليه، نضع بين أيديكم ملخصاً واضحاً للنقاط الرئيسية:`,
    closingEn: 'Please reply directly to confirm if these points reflect your view, or flag anything we should adjust.',
    closingAr: 'نرجو الرد مباشرة لتأكيد دقة هذه النقاط أو الإشارة إلى أي تعديل ترغبون بإضافته.',
    nativeSpeakerReviewed: false,
    points: finalPoints,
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
        note: 'No LLM API key configured — generated deterministic bilingual recap from your latest debrief.',
      },
    };
  }

  try {
    const debriefObj = (account.debrief || {}) as Record<string, unknown>;
    const rawTranscript = typeof debriefObj.transcript === 'string' ? debriefObj.transcript.trim() : '';

    // CALL 1: Generate English recap + Modern Standard / GCC Executive Arabic
    const genRaw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      systemPrompt: `You draft concise, high-trust, ready-to-send post-meeting follow-up recap emails for enterprise B2B sales (${String(account.region || 'in-country')}).
Rules:
1. Base the ENTIRE email (subject, greeting, numbered points, and closing) strictly on the latest debrief transcript, extracted "Buyer said" points, and structured summary (priorities, confirmed pains, objections/requirements, and next-step commitments).
2. Incorporate EVERY substantive detail from the latest voice note / transcript (specific metrics, pricing/budgets, timelines, stakeholders, requirements, and agreed next steps) so the seller can literally copy and send this email to the buyer.
3. Do NOT fabricate details or carry over generic boilerplate that was not mentioned in the debrief. Do NOT present "Still a guess" rep assumptions as confirmed buyer facts (either omit unconfirmed guesses or frame only explicitly discussed topics).
4. Capture 2-5 crisp, verifiable bullet points mapped to MEDDPICC letters (M, E, D1, D2, P, I, C1, C2), matching the actual points discussed.
5. Translate each point into crisp Modern Standard / GCC Executive Arabic (natural for a CISO/CIO/CFO in Dubai or Riyadh — never stiff machine translation).
6. Use this enterprise glossary consistently: ${JSON.stringify(GCC_ENTERPRISE_GLOSSARY)}.
7. Output strictly valid JSON.`,
      userPrompt: `Account: ${String(account.name || 'Account')} (${String(account.region || 'GCC')})
Meeting Persona: ${String(account.meetingPersona || 'Executive')}
Seller: ${String(sellerProfile.companyName || 'WhyLine')}
Latest Voice Note / Debrief Transcript:
"""
${rawTranscript || '(No raw transcript provided — use structured debrief data below)'}
"""
Full Structured Debrief Data:
${JSON.stringify(debriefObj, null, 2)}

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
      // Never echo original English as a fake back-translation parity check
      backTranslation:
        backMap.get(p.id) || 'Back-translation unavailable — verify Arabic manually before sending.',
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
        note: 'Generated bilingual EN/AR recap + independent Spec 09 Arabic→English back-translation via WhyLine Deep Analysis (2-pass verification).',
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        recap: fallbackRecap,
        note: 'Generated bilingual EN/AR recap draft.',
        apiDiagnostic: `LLM recap error (${creds.llmProvider}): ${err instanceof Error ? err.message : 'error'}`,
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
    const hasNegatedConfirm =
      /\b(?:not\s+confirm(?:ed)?|cannot\s+confirm|can'?t\s+confirm|unable\s+to\s+confirm|did\s*n'?t\s+confirm|unconfirmed|not\s+yet\s+confirm(?:ed)?|do\s+not\s+agree|don'?t\s+agree|disagree|not\s+accurate|not\s+correct)\b|غير\s+مؤكد|لا\s+أوافق|غير\s+صحيح/i.test(
        lower
      );
    const hasConfirm =
      !hasNegatedConfirm &&
      /\b(?:confirm(?:ed)?|agree[ds]?|accurate|yes|looks\s+good|correct)\b|نعم|أؤكد|صحيح|موافق/i.test(lower);
    const hasCorrection =
      hasNegatedConfirm ||
      /(?:actually|not\s+right|instead|wrong|incorrect|correction|change|budget\s+is|timeline\s+is|not\s+until|shifted|moved\s+to|ليس|تعديل|خطأ)/i.test(
        lower
      );
    const hasDeprioritize = /not a priority|defer|hold off|later|not now|ليس أولوية|لاحقاً/i.test(lower);

    let verdict: 'Confirmed' | 'Correction' | 'Not mentioned' | 'Not a priority' = 'Not mentioned';
    let recommendedStatus: QualificationStatus = existingStatus;
    let rationale = 'Point was not addressed in the buyer reply — preserving existing qualification status.';

    if (idx === 0 && hasConfirm) {
      verdict = 'Confirmed';
      recommendedStatus = 'Confirmed';
      rationale = 'Buyer explicitly confirmed alignment with this priority.';
    } else if ((idx === 0 && hasNegatedConfirm) || (idx === 1 && hasCorrection)) {
      verdict = 'Correction';
      // BEHAVIOUR 6: Correction ALWAYS maps to 'Buyer stated', never 'Confirmed'
      recommendedStatus = 'Buyer stated';
      rationale = 'Buyer pushed back or corrected this point — mapped to Buyer stated per Behaviour 6.';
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
        note: `Parsed buyer reply via WhyLine Deep Analysis${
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
        note: 'Evaluated buyer reply with Behaviour 6 rules.',
        apiDiagnostic: `LLM reply parser error (${creds.llmProvider}): ${err instanceof Error ? err.message : 'error'}`,
      },
    };
  }
}

// ============================================================================
// 5. POST /api/whyline/seller/enrich
// Crawls the seller's company website primarily and extracts structured
// offerings, modules, positioning, competitors, and ideal buyer roles.
// ============================================================================
export async function handleEnrichSellerWebsite(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const website = String(ctx.body.website || '').trim();
  const companyNameHint = String(ctx.body.companyName || '').trim();
  const host = cleanHostname(website, '');

  if (!host) {
    return { status: 400, data: { error: 'Please provide a valid company website URL.' } };
  }

  const websiteContext = await fetchSellerWebsiteContext(website, companyNameHint, creds.exaKey, 14000);
  if (!websiteContext) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        note: `Could not fetch live content from ${host}. Check the URL or enter core details manually.`,
      },
    };
  }

  if (!creds.llmKey) {
    return {
      status: 200,
      data: {
        mode: 'live_web_only',
        companyName: companyNameHint || host.split('.')[0],
        websiteSummary: websiteContext,
        servicesProvided: websiteContext.slice(0, 320),
        note: `Extracted website text from ${host}.`,
      },
    };
  }

  try {
    const raw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      expectJson: true,
      maxTokens: 2048,
      timeoutMs: 25000,
      systemPrompt: `You extract accurate B2B seller profiles directly from company website content.
Use ONLY the supplied website content — do not invent services, acquisitions, or case studies not present in the text. Output strictly valid JSON.`,
      userPrompt: `Company Website: ${website} (${host})
Company Name Hint: ${companyNameHint || '(infer from website)'}

EXTRACTED WEBSITE & PUBLIC CONTENT:
${websiteContext}

Return strictly valid JSON:
{
  "companyName": "Official brand name",
  "servicesProvided": "Crisp 1-2 sentence summary of core platform, flagship products, and primary enterprise offerings",
  "additionalServices": "Crisp 1-2 sentence summary of adjacent modules, industry workflows, AI/security capabilities, or advisory/partner services",
  "productSpec": "Detailed 3-5 sentence overview of platform architecture, key modules, enterprise use cases, and how it creates measurable business impact",
  "websiteSummary": "Rich 6-8 sentence structured seller briefing covering full platform portfolio, recent product launches/acquisitions if present, target enterprise buyers, and partner/channel model",
  "competitors": ["4-6 primary enterprise competitors relevant to this seller"],
  "whyCustomersPickUs": ["3-4 crisp, specific differentiators grounded in the website"],
  "icpRoles": ["4-6 ideal C-suite/VP buyer roles for this seller — put the MOST relevant primary buyer FIRST, e.g. CIO, CTO, VP IT Operations, CISO, Chief AI Officer, COO"]
}`,
    });

    const parsed = extractJsonObject(raw);
    return {
      status: 200,
      data: {
        mode: 'live',
        companyName: String(parsed.companyName || companyNameHint || host.split('.')[0]).trim(),
        servicesProvided: String(parsed.servicesProvided || '').trim(),
        additionalServices: String(parsed.additionalServices || '').trim(),
        productSpec: String(parsed.productSpec || '').trim(),
        websiteSummary: String(parsed.websiteSummary || websiteContext).trim(),
        competitors: Array.isArray(parsed.competitors)
          ? parsed.competitors.map((c) => String(c).trim()).filter(Boolean).slice(0, 8)
          : [],
        whyCustomersPickUs: Array.isArray(parsed.whyCustomersPickUs)
          ? parsed.whyCustomersPickUs.map((w) => String(w).trim()).filter(Boolean).slice(0, 5)
          : [],
        icpRoles: Array.isArray(parsed.icpRoles)
          ? parsed.icpRoles.map((r) => String(r).trim()).filter(Boolean).slice(0, 6)
          : [],
        note: `Extracted seller profile directly from ${host}.`,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'fallback',
        companyName: companyNameHint || host.split('.')[0],
        websiteSummary: websiteContext,
        note: `Fetched ${host} content, but structured extraction failed (${err instanceof Error ? err.message : 'error'}).`,
      },
    };
  }
}

// ============================================================================
// 6. POST /api/whyline/outreach/draft
// Generates natural, copy-paste-ready executive outreach grounded in the brief
// and seller website — zero hardcoded "90-day pilot" & zero raw URL domains.
// ============================================================================
export async function handleDraftOutreachMessage(ctx: RouteContext): Promise<RouteResult> {
  const creds = resolveCreds(ctx.headers);
  const account = (ctx.body.account || {}) as Record<string, unknown>;
  const sellerProfile = (ctx.body.sellerProfile || {}) as Record<string, unknown>;
  const prospect = (ctx.body.prospect || null) as Record<string, unknown> | null;
  const channel = String(ctx.body.channel || 'email').toLowerCase();
  const angle = String(ctx.body.angle || 'signal').toLowerCase();
  const lang = String(ctx.body.lang || 'en').toLowerCase();

  const companyName = String(account.name || 'Target Account').trim();
  const brief = (account.brief || {}) as Record<string, unknown>;
  const personProfile = (brief.personProfile || {}) as Record<string, unknown>;
  const sixtyCard = (brief.sixtySecondCard || {}) as Record<string, unknown>;
  const sellerRelationship = (brief.sellerRelationship || null) as Record<string, unknown> | null;
  const pointOfView = (brief.pointOfView || {}) as Record<string, unknown>;
  const mappingRows = Array.isArray(brief.mappingRows)
    ? (brief.mappingRows as Array<Record<string, unknown>>)
    : [];
  const fact = (brief.factYouCouldNotHaveKnown || null) as Record<string, unknown> | null;
  const signals = Array.isArray(account.signals) ? (account.signals as Array<Record<string, unknown>>) : [];
  const isNoisyTrigger = (s: Record<string, unknown>) => {
    const t = String(s.title || '').trim();
    if (!t || t.length < 10 || /^(?:home\s*page|about\s+us|contact\s+us|overview)$/i.test(t)) return true;
    return /^(?:the\s+(?:most\s+recently\s+available|supplied|provided|given)\s+(?:financial|content|text|document|source|sources)|based\s+on\s+the\s+(?:supplied|provided)|no\s+(?:explicit|public)\s+mention|not\s+(?:disclosed|mentioned)\s+in\s+the)/i.test(
      t
    );
  };
  const parseSignalDateMs = (rawDate: unknown): number => {
    const s = String(rawDate || '').trim();
    if (!s || /^(?:undated|recent|unknown|n\/a)$/i.test(s)) return 0;
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : 0;
  };
  const safeSignals = signals
    .filter((s) => !s.doNotMention && !isNoisyTrigger(s))
    .slice()
    .sort((a, b) => parseSignalDateMs(b.publishedDate) - parseSignalDateMs(a.publishedDate))
    .slice(0, 4);

  const whyCustomersPickUs = Array.isArray(sellerProfile.whyCustomersPickUs)
    ? (sellerProfile.whyCustomersPickUs as unknown[])
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];
  const sellerWins = Array.isArray(sellerProfile.wins)
    ? (sellerProfile.wins as Array<Record<string, unknown>>)
        .map((w) => {
          const outcome = String(w.outcome || '').trim();
          if (!outcome) return null;
          const permission = String(w.permission || '').trim();
          const customer =
            permission === 'Public' && String(w.customer || '').trim()
              ? String(w.customer).trim()
              : 'a regional enterprise peer (anonymised)';
          return { customer, outcome };
        })
        .filter((x): x is { customer: string; outcome: string } => Boolean(x))
        .slice(0, 3)
    : [];
  const accountValueFits = mappingRows
    .map((r) => ({
      goal: String(r.companyGoal || '').trim(),
      problem: String(r.likelyProblem || '').trim(),
      whereYouFit: String(r.whereYouFit || '').trim(),
    }))
    .filter((r) => r.whereYouFit || r.problem)
    .slice(0, 2);

  const recipientName = String(prospect?.fullName || personProfile.name || '').trim();
  const recipientTitle = String(
    prospect?.title || personProfile.roleSubtitle || account.meetingPersona || 'Executive'
  ).trim();
  const sellerName = String(sellerProfile.companyName || 'Our Team').trim();
  const rawOwner = String(
    ((account.qualification || {}) as Record<string, unknown>).ownerName || ''
  ).trim();
  const senderName =
    rawOwner && !/^mohy shams$/i.test(rawOwner) && !/^account executive$/i.test(rawOwner)
      ? rawOwner
      : `${sellerName} Team`;

  if (!creds.llmKey) {
    return {
      status: 200,
      data: {
        mode: 'unavailable',
        note: 'AI drafting engine unavailable — using clean fallback copy.',
      },
    };
  }

  const lengthRule =
    channel === 'linkedin'
      ? 'Strictly 45-70 words. Plain conversational peer note, zero corporate fluff.'
      : channel === 'whatsapp'
        ? 'Strictly 35-55 words. Crisp direct message.'
        : channel === 'call'
          ? 'Strictly 55-80 words. Natural spoken 30-second executive phone opener in quotes.'
          : 'Strictly 80-125 words. Clean, scannable 3-short-paragraph executive email ready to copy and paste without editing.';

  try {
    const raw = await callLlm({
      provider: creds.llmProvider,
      apiKey: creds.llmKey,
      expectJson: true,
      maxTokens: 1024,
      timeoutMs: 20000,
      systemPrompt: `You write elite, copy-paste-ready B2B executive outreach messages for senior enterprise sellers.
STRICT RULES:
1. Natural human executive tone — zero templates, zero AI clichés ("leverage", "synergy", "unlock", "I hope this finds you well", "delighted to reach out").
2. NEVER print raw website domains or URLs in prose (e.g., NEVER write "we read the mediaoffice.ae update" or "per consultancy-me.com"). Refer to announcements naturally (e.g., "saw your recent Dubai Media Office announcement", "noticed the recent launch of...").
3. NEVER mention a "90-day pilot", "90-day proof of value", or any invented pilot timeframe unless explicitly written in the seller's own profile below.
4. Respect existing relationships: if sellerRelationship shows the account is already a partner, reseller, or customer of ${sellerName}, write peer-to-peer acknowledging that relationship — NEVER pitch them as a cold prospect.
5. Address the recipient by their accurate name and respect their exact title (${recipientTitle}) — NEVER confuse CTO with CIO or CIO with CISO.
6. BEHAVIOUR 12: NEVER mention breaches, incidents, fines, lawsuits, layoffs, or sensitive signals.
7. NEVER repeat the same opening clause or fact across consecutive paragraphs.
8. Language: ${lang === 'ar' ? 'Write in crisp, modern executive Gulf Arabic.' : 'Write in crisp British/international executive English.'}
9. Channel format (${channel}): ${lengthRule}
10. Output strictly valid JSON: { "subject": "string", "body": "string" }.`,
      userPrompt: `Write a ${channel} outreach message (angle: ${angle}, language: ${lang}) from ${senderName} at ${sellerName} to ${recipientName || recipientTitle} (${recipientTitle}) at ${companyName}.

SELLER CONTEXT (OUR VALUE PROPOSITION):
- Company: ${sellerName} (${String(sellerProfile.website || '')})
- Core Offerings: ${String(sellerProfile.servicesProvided || '')}${sellerProfile.additionalServices ? ` | Additional: ${String(sellerProfile.additionalServices)}` : ''}
- Why Customers Pick Us: ${whyCustomersPickUs.length > 0 ? whyCustomersPickUs.join(' • ') : 'Not specified'}
- Verified Customer Wins (permission-safe — use ONLY these if citing proof): ${sellerWins.length > 0 ? JSON.stringify(sellerWins) : 'None provided (do NOT invent customer names)'}
- Website Summary: ${String(sellerProfile.websiteSummary || sellerProfile.productSpec || '').slice(0, 1200)}

ACCOUNT & BRIEF INTELLIGENCE (TAILORED TO ${companyName}):
- Seller–Account Relationship: ${sellerRelationship ? JSON.stringify(sellerRelationship) : 'Not confirmed as existing partner/customer'}
- Key Non-Obvious Fact: ${fact?.text ? String(fact.text) : 'None'}
- 60-Sec Why Now / POV: ${String(sixtyCard.yourView || sixtyCard.whyNow || '')}
- Section 06 Tailored Value Proposition for ${companyName}:
  - What They Want: ${String(pointOfView.whatTheyWant || '').slice(0, 350)}
  - Where ${sellerName} Fits: ${String(pointOfView.whereYouFit || '').slice(0, 450)}
  - Core Thesis: ${String(pointOfView.thesis || '').slice(0, 450)}
- Account Goal → Value Fit Mapping: ${accountValueFits.length > 0 ? JSON.stringify(accountValueFits) : 'None'}
- Killer Question: ${String(sixtyCard.askThem || pointOfView.testQuestion || '')}
- Latest Safe Public Signals (sorted newest first): ${JSON.stringify(
        safeSignals.map((s) => ({
          title: s.title,
          date: s.publishedDate,
          summary: String(s.summary || '').slice(0, 220),
        }))
      )}

Angle instructions:
- "signal": Open directly on the freshest dated public signal (or non-obvious fact), tie it tightly to WHERE ${sellerName} FITS for ${companyName} (using the Section 06 value proposition & seller differentiators above — never generic pitch copy), ask 1 sharp executive question, and suggest a brief exchange.
- "proof": Open on their newest relevant signal, connect it to ONE permission-safe customer win from Verified Customer Wins above (or our specific differentiator if no win fits — never invent customer names), map directly to ${companyName}'s priority, and ask 1 crisp question.
- "direct": Ultra-concise 2-3 sentence executive note leading straight with the newest signal + our sharpest account-specific hypothesis/question.

Return JSON: { "subject": "concise natural subject line (or short label for LinkedIn/WhatsApp/Call)", "body": "ready-to-send message body" }`,
    });

    const parsed = extractJsonObject(raw);
    const stripInlineRefs = (text: string) =>
      text
        .replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '')
        .replace(/==([^=]+)==/g, '$1')
        .replace(/[ \t]+\n/g, '\n')
        .trim();
    const subject = stripInlineRefs(String(parsed.subject || ''));
    const body = stripInlineRefs(String(parsed.body || ''));
    if (!body) throw new Error('Empty outreach draft');
    return {
      status: 200,
      data: {
        mode: 'live',
        subject,
        body,
      },
    };
  } catch (err) {
    return {
      status: 200,
      data: {
        mode: 'unavailable',
        note: `AI outreach draft failed (${err instanceof Error ? err.message : 'error'}).`,
      },
    };
  }
}
