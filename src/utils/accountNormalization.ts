// Load-time account clean-up. Runs on every workspace load (cloud or local cache) and is
// idempotent: it only corrects values that contradict the account's own evidence or are
// known placeholders, and never removes an account that holds seller work.
import { AccountRecord, SignalItem } from '../types/whyline';
import { getDebriefStatus } from './dealProgress';
import { deepStripInapplicableRegulators } from './regulatorFit';

// ---------------------------------------------------------------------------
// City → country, for checking that an account's city and region agree
// ---------------------------------------------------------------------------

type RegionKey = 'Saudi Arabia (KSA)' | 'UAE' | 'Qatar' | 'Bahrain' | 'Kuwait' | 'Oman' | 'United Kingdom' | 'United States';

const CITY_REGION: Record<string, RegionKey> = {
  riyadh: 'Saudi Arabia (KSA)', jeddah: 'Saudi Arabia (KSA)', dammam: 'Saudi Arabia (KSA)', khobar: 'Saudi Arabia (KSA)',
  'al khobar': 'Saudi Arabia (KSA)', dhahran: 'Saudi Arabia (KSA)', mecca: 'Saudi Arabia (KSA)', makkah: 'Saudi Arabia (KSA)',
  medina: 'Saudi Arabia (KSA)', neom: 'Saudi Arabia (KSA)',
  dubai: 'UAE', 'abu dhabi': 'UAE', sharjah: 'UAE', ajman: 'UAE', 'ras al khaimah': 'UAE', fujairah: 'UAE',
  doha: 'Qatar', manama: 'Bahrain', 'kuwait city': 'Kuwait', muscat: 'Oman',
  london: 'United Kingdom', manchester: 'United Kingdom', edinburgh: 'United Kingdom',
  'new york': 'United States', 'santa clara': 'United States', 'san francisco': 'United States', 'san jose': 'United States',
  seattle: 'United States', austin: 'United States', chicago: 'United States', boston: 'United States',
  'redmond': 'United States', 'palo alto': 'United States', 'mountain view': 'United States', 'menlo park': 'United States',
  atlanta: 'United States', dallas: 'United States', 'los angeles': 'United States', washington: 'United States',
};

const COUNTRY_WORD_REGION: Array<[RegExp, RegionKey]> = [
  [/\b(?:saudi(?:\s+arabia)?|ksa|kingdom\s+of\s+saudi)\b/i, 'Saudi Arabia (KSA)'],
  [/\b(?:uae|united\s+arab\s+emirates)\b/i, 'UAE'],
  [/\bqatar\b/i, 'Qatar'],
  [/\bbahrain\b/i, 'Bahrain'],
  [/\bkuwait\b/i, 'Kuwait'],
  [/\boman\b/i, 'Oman'],
  [/\b(?:united\s+kingdom|u\.k\.|england|scotland)\b/i, 'United Kingdom'],
  [/\b(?:united\s+states|u\.s\.a?\.?|usa)\b|,\s*(?:ca|ny|tx|wa|ma|il|ga)\b/i, 'United States'],
];

function regionOfCity(city: string): RegionKey | null {
  return CITY_REGION[city.trim().toLowerCase()] ?? null;
}

function regionMatches(region: string, key: RegionKey): boolean {
  const r = region.toLowerCase();
  switch (key) {
    case 'Saudi Arabia (KSA)': return /saudi|\bksa\b/.test(r);
    case 'UAE': return /\buae\b|emirates/.test(r);
    case 'United Kingdom': return /united kingdom|\buk\b/.test(r);
    case 'United States': return /united states|\busa?\b/.test(r);
    default: return r.includes(key.toLowerCase());
  }
}

/** Parses "City, Country" style headquarters text into a city and (when stated) a region. */
function parseHeadquarters(text: string): { city: string; region: RegionKey | null } | null {
  const clean = text.replace(/\[[^\]]*\]/g, '').trim();
  if (!clean) return null;
  const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
  const city = parts[0] || '';
  let region: RegionKey | null = null;
  for (const [re, key] of COUNTRY_WORD_REGION) {
    if (re.test(parts.slice(1).join(', '))) {
      region = key;
      break;
    }
  }
  return { city, region: region ?? regionOfCity(city) };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function rootDomain(domain: string): string {
  return String(domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
}

/** Facts stated by the account about itself, on its own website, in the research signals. */
function extractOwnSiteFacts(acc: AccountRecord): { hq?: string; industry?: string } {
  const own = rootDomain(acc.domain);
  if (!own) return {};
  const out: { hq?: string; industry?: string } = {};
  for (const sig of acc.signals || []) {
    const host = hostOf(sig.sourceUrl || '');
    if (!host || !(host === own || host.endsWith(`.${own}`))) continue;
    const text = `${sig.summary || ''}`;
    if (!out.hq) {
      const m =
        text.match(/\bHeadquarters:\s*([A-Z][A-Za-z .'-]+,\s*[A-Z][A-Za-z .'()-]+)/) ||
        text.match(/\bHeadquartered\s+in\s+([A-Z][A-Za-z .'-]+,\s*[A-Z][A-Za-z .'()-]+?)(?=[,.;]|\s+with\b)/);
      if (m) out.hq = m[1].trim();
    }
    if (!out.industry) {
      const m =
        text.match(/\bIndustry:\s*([A-Z][A-Za-z &/,-]{3,60}?)(?=\s+-\s|\s*$|[.;])/) ||
        text.match(/\bis\s+an?\s+([A-Z][A-Za-z &/-]{3,60}?)\s+company\b/);
      if (m) out.industry = m[1].trim();
    }
  }
  return out;
}

/** Makes city/region/industry agree with the account's own evidence. */
export function reconcileAccountIdentity(acc: AccountRecord, sellerIcpIndustries: string[] = []): AccountRecord {
  let { hqCity, region, industry } = acc;
  const ff = acc.brief?.fastFacts;
  const ownSite = extractOwnSiteFacts(acc);

  // 1. Headquarters evidence: fast facts first (unless it contradicts a country-scoped account), then own site
  const hqCandidates = [ff?.headquarters, ownSite.hq].filter((v): v is string => Boolean(v && v.trim()));
  for (const raw of hqCandidates) {
    const parsed = parseHeadquarters(raw);
    if (!parsed || !parsed.city) continue;
    const cityRegion = regionOfCity(parsed.city);
    if (parsed.region && cityRegion && parsed.region !== cityRegion) continue; // self-contradicting ("New York, Saudi Arabia")
    const evidenceRegion = parsed.region ?? cityRegion;
    if (!evidenceRegion) continue;
    if (regionMatches(region || '', evidenceRegion)) {
      hqCity = parsed.city;
      break;
    }
    // AI-discovered accounts carry a guessed region: the company's own site wins
    if (raw === ownSite.hq && acc.id.startsWith('acc-ai-')) {
      hqCity = parsed.city;
      region = evidenceRegion;
      break;
    }
  }

  // 2. A city that belongs to another country than the region is dropped rather than shown wrong
  const cityRegion = hqCity ? regionOfCity(hqCity) : null;
  if (cityRegion && region && !regionMatches(region, cityRegion)) {
    const descHq = (ff?.description || '').match(/\b([A-Z][a-z]+)-headquartered\b|\bheadquartered\s+in\s+([A-Z][a-z]+)/);
    const descCity = descHq ? descHq[1] || descHq[2] : '';
    const descRegion = descCity ? regionOfCity(descCity) : null;
    hqCity = descRegion && regionMatches(region, descRegion) ? descCity : '';
  }

  // 3. Industry: an AI-discovered account whose industry is just the seller's ICP pick-list value
  //    takes the industry the company states about itself (fast facts, then its own site)
  const isPicklistGuess =
    acc.id.startsWith('acc-ai-') && sellerIcpIndustries.some((i) => i && i.toLowerCase() === (industry || '').toLowerCase());
  const statedIndustry = (ff?.industry || '').trim() || ownSite.industry;
  if (isPicklistGuess && statedIndustry) {
    industry = statedIndustry;
  } else if (isPicklistGuess && !ff?.industry) {
    // No evidence either way: say so instead of presenting the seller's target industry as fact
    industry = '';
  }

  if (hqCity === acc.hqCity && region === acc.region && industry === acc.industry) return acc;
  return { ...acc, hqCity, region, industry };
}

// ---------------------------------------------------------------------------
// Placeholder deal values (older builds defaulted every deal to $180k / Q1 2027)
// ---------------------------------------------------------------------------

const PLACEHOLDER_MEETING_RE = /^this week\s*[·,\-–]\s*11:00\s*gst$/i;

export function clearPlaceholderDealValue(acc: AccountRecord): AccountRecord {
  if (acc.meetingDate && PLACEHOLDER_MEETING_RE.test(acc.meetingDate.trim())) {
    acc = { ...acc, meetingDate: '' };
  }
  const q = acc.qualification;
  if (!q) return acc;
  if (q.dealValueUsd === 180000 && q.targetCloseQuarter === 'Q1 2027') {
    return { ...acc, qualification: { ...q, dealValueUsd: 0, targetCloseQuarter: '' } };
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Duplicate accounts (same company researched twice)
// ---------------------------------------------------------------------------

function sellerWorkScore(acc: AccountRecord): number {
  let score = 0;
  if (getDebriefStatus(acc) === 'Captured') score += 100;
  const letters = Object.values(acc.qualification?.letters || {});
  score += letters.filter((l) => l && l.status && l.status !== 'Unknown' && l.status !== 'Hypothesis').length * 10;
  if (acc.brief?.fastFacts) score += 5;
  score += Math.min(4, (acc.signals || []).length / 25);
  return score;
}

function hasSellerWork(acc: AccountRecord): boolean {
  if (getDebriefStatus(acc) === 'Captured') return true;
  return Object.values(acc.qualification?.letters || {}).some(
    (l) => l && l.status && l.status !== 'Unknown' && l.status !== 'Hypothesis'
  );
}

/**
 * Keeps one record per company (by domain). A duplicate is only dropped when it holds no
 * seller work (no debrief, no buyer-stated or confirmed evidence); its signals are merged in.
 */
const mergedAccountIds = new Map<string, string>();

/** Where a merged duplicate's records (contacts, notes) should now point. */
export function resolveMergedAccountId(id: string): string {
  return mergedAccountIds.get(id) ?? id;
}

export function dedupeAccounts(accounts: AccountRecord[]): AccountRecord[] {
  const byKey = new Map<string, AccountRecord[]>();
  for (const acc of accounts) {
    const key = rootDomain(acc.domain) || acc.name.trim().toLowerCase();
    byKey.set(key, [...(byKey.get(key) || []), acc]);
  }
  const dropIds = new Set<string>();
  const replacement = new Map<string, AccountRecord>();
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) => sellerWorkScore(b) - sellerWorkScore(a));
    let keeper = ranked[0];
    for (const dup of ranked.slice(1)) {
      if (hasSellerWork(dup)) continue; // never discard seller work
      const seen = new Set((keeper.signals || []).map((s) => (s.sourceUrl || s.title).toLowerCase()));
      const extra = (dup.signals || []).filter((s) => !seen.has((s.sourceUrl || s.title).toLowerCase()));
      keeper = { ...keeper, signals: [...(keeper.signals || []), ...extra] };
      dropIds.add(dup.id);
      mergedAccountIds.set(dup.id, ranked[0].id);
    }
    replacement.set(ranked[0].id, keeper);
  }
  if (dropIds.size === 0) return accounts;
  return accounts.filter((a) => !dropIds.has(a.id)).map((a) => replacement.get(a.id) ?? a);
}

// ---------------------------------------------------------------------------
// Source types stored by older builds: "Company release" only for the company's own
// channels or a wire service; the company's own site is never "Major news".
// ---------------------------------------------------------------------------

const WIRE_HOST_RE = /(?:^|\.)(?:prnewswire|businesswire|globenewswire|accesswire|einpresswire)\.com$/;

function correctedSourceType(acc: AccountRecord, sig: SignalItem): SignalItem['sourceType'] {
  const current = sig.sourceType;
  if (!sig.sourceUrl || (current !== 'Company release' && current !== 'Major news')) return current;
  const host = hostOf(sig.sourceUrl);
  if (!host) return current;
  const own = rootDomain(acc.domain);
  const ownBase = own.split('.')[0];
  const isOwn =
    Boolean(own) && (host === own || host.endsWith(`.${own}`) || (ownBase.length >= 3 && host.split('.')[0] === ownBase));
  if (isOwn || WIRE_HOST_RE.test(host)) return 'Company release';
  return 'Major news';
}

export function correctSignalSourceTypes(acc: AccountRecord): AccountRecord {
  let changed = false;
  const signals = (acc.signals || []).map((sig) => {
    const next = correctedSourceType(acc, sig);
    if (next === sig.sourceType) return sig;
    changed = true;
    return { ...sig, sourceType: next };
  });
  return changed ? { ...acc, signals } : acc;
}

/** Full load-time pass. Returns the same array instance when nothing changed. */
export function normalizeAccountsOnLoad(accounts: AccountRecord[], sellerIcpIndustries: string[] = []): AccountRecord[] {
  let changed = false;
  const next = accounts.map((acc) => {
    let fixed = correctSignalSourceTypes(reconcileAccountIdentity(clearPlaceholderDealValue(acc), sellerIcpIndustries));
    const brief = deepStripInapplicableRegulators(fixed.brief, fixed.industry);
    if (brief !== fixed.brief) fixed = { ...fixed, brief };
    if (fixed !== acc) changed = true;
    return fixed;
  });
  const deduped = dedupeAccounts(next);
  if (deduped !== next) changed = true;
  return changed ? deduped : accounts;
}

/** "City, Region · Industry" with missing parts left out (never a dangling comma or a guessed value). */
export function formatAccountPlace(
  acc: Pick<AccountRecord, 'hqCity' | 'region' | 'industry'>,
  options: { withIndustry?: boolean } = {}
): string {
  const city = (acc.hqCity || '').trim();
  const region = (acc.region || '').trim();
  const place = city && region && city.toLowerCase() !== region.toLowerCase() ? `${city}, ${region}` : city || region;
  if (options.withIndustry === false) return place;
  const industry = (acc.industry || '').trim() || 'Industry not confirmed';
  return place ? `${place} · ${industry}` : industry;
}
