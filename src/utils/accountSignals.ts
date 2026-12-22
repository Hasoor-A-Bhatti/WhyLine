// One gate for every seller-facing list of account signals (Accounts, Signal Feed,
// Buying Signals and the convergence score), so they always agree on what counts.
import { AccountRecord, SignalItem } from '../types/whyline';
import { buildAccountDoNotRaiseMatcher, DoNotRaiseMatcher } from './doNotRaise';
import {
  isBoilerplateSignal,
  isGeoMismatchSignal,
  isProfileOrDirectorySignal,
  isStaleBuyingSignal,
  stripPipelineCommentary,
} from './signalHygiene';

export type SignalExclusionReason =
  | 'flagged'
  | 'do_not_raise'
  | 'boilerplate'
  | 'profile_page'
  | 'wrong_entity_or_country'
  | 'stale';

type SignalLike = Pick<SignalItem, 'title' | 'summary' | 'sourceUrl' | 'publishedDate'> & {
  origin?: SignalItem['origin'];
  doNotMention?: boolean;
};

export interface SignalGateOptions {
  /** Exclude events older than ~18 months (buying-signal views). Default true. */
  excludeStale?: boolean;
  referenceNowMs?: number;
  matcher?: DoNotRaiseMatcher;
  sellerName?: string;
}

// Words that say nothing about which company a page is about
const ENTITY_STOPWORDS = new Set(
  'al el the and of company co group holding holdings bank pjsc psc plc inc ltd llc corporation corp systems investment investments international global national emirates saudi arabia arabian qatar kuwait bahrain oman dubai abu dhabi riyadh middle east gulf world computer services solutions technologies technology ksa uae'.split(' ')
);

// Different companies whose names contain the account's name. Their mentions don't count.
const KNOWN_NAMESAKES: Array<[RegExp, RegExp]> = [
  [/\bal[\s-]?futtaim\b/i, /\bmajid\s*al[\s-]?futtaim\b|\bmajidalfuttaim\.com\b|\bMAF\b/gi],
  [/\bemirates\s+nbd\b/i, /\bemirates\s+(?:islamic|airline|airlines|skywards|holiday)\b/gi],
  [/\bmobily\b/i, /\bmobily\s+(?:infotech|pay)\b/gi],
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A signal must be about the account: its name (or a distinctive part of it, or its domain)
 * appears in the headline or in the factual summary, or the page is on the company's own site.
 * Research notes are stripped first, so "…context for Al-Futtaim" in a note doesn't count.
 */
export function mentionsAccount(
  account: Pick<AccountRecord, 'name' | 'domain'> & { brief?: { companyCheck?: { matchedEntity?: string } } },
  sig: SignalLike
): boolean {
  if (sig.origin === 'seller_note') return true;
  const own = String(account.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  const ownRoot = own.split('.')[0];
  let host = '';
  try {
    host = new URL(String(sig.sourceUrl || '')).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    host = '';
  }
  if (own && host && (host === own || host.endsWith(`.${own}`) || (ownRoot.length >= 4 && host.split('.')[0] === ownRoot))) return true;

  // Reject headlines whose grammatical subject is a DIFFERENT company (e.g. "Ajman Bank appoints Dr. Joseph George as CTO" on ajmanbank.ae
  // where the target account is only mentioned in the bio as a former employer)
  const titleClean = String(sig.title || '').trim();
  const leadSubjectMatch = titleClean.match(
    /^([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,4})\s+(?:appoints?|appointed|names?|named|welcomes?|welcomed|hires?|hired|launches?|launched|acquires?|acquired|signs?|signed|reports?|reported|announces?|announced)\b/
  );
  if (leadSubjectMatch) {
    const subjLower = leadSubjectMatch[1].toLowerCase().trim();
    const acctLower = String(account.name || '').toLowerCase().trim();
    const subjCompact = subjLower.replace(/[^a-z0-9]+/g, '');
    const acctCompact = acctLower.replace(/[^a-z0-9]+/g, '');
    const subjMatchesAccount =
      (acctCompact.length >= 3 && (subjCompact.includes(acctCompact) || acctCompact.includes(subjCompact))) ||
      (ownRoot.length >= 3 && new RegExp(`\\b${escapeRe(ownRoot)}\\b`).test(subjLower)) ||
      acctLower
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !ENTITY_STOPWORDS.has(w))
        .some((w) => new RegExp(`\\b${escapeRe(w)}\\b`).test(subjLower));
    if (!subjMatchesAccount && subjLower.length >= 4) {
      return false;
    }
  }

  let hayRaw = `${sig.title || ''} ${stripPipelineCommentary(sig.summary)} ${host}`;
  for (const [accountRe, namesakeRe] of KNOWN_NAMESAKES) {
    if (accountRe.test(account.name || '')) hayRaw = hayRaw.replace(namesakeRe, ' ');
  }
  const hay = hayRaw.toLowerCase();
  const name = String(account.name || '').toLowerCase().trim();
  if (name && hay.includes(name)) return true;
  // Spelling variants: "Alrajhi Bank" vs "Al Rajhi Bank", "Al-Futtaim" vs "Al Futtaim"
  const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const compactHay = compact(hay);
  if (name && compact(name).length >= 5 && compactHay.includes(compact(name))) return true;
  if (ownRoot.length >= 5 && compactHay.includes(ownRoot)) return true;
  // Names from the brief's company check: "Etihad Etisalat Co. (Mobily), Riyadh…",
  // "stc Group (Saudi Telecom Company), Riyadh-based…" -> the lead name and the bracketed name
  const check = String(account.brief?.companyCheck?.matchedEntity || '');
  const aliases = [check.split(/[,(]/)[0], ...Array.from(check.matchAll(/\(([^)]{3,60})\)/g), (m) => m[1])]
    .map((s) =>
      s
        .toLowerCase()
        .replace(/\b(?:co|company|corp|corporation|pjsc|psc|plc|ltd|llc|group|sjsc|tadawul|ticker)\b\.?/g, ' ')
        .replace(/[^a-z ]+/g, ' ')
        .trim()
    )
    .filter((s) => s.length >= 5);
  if (aliases.some((a) => compactHay.includes(compact(a)))) return true;
  if (ownRoot.length >= 3 && new RegExp(`\\b${escapeRe(ownRoot)}\\b`).test(hay)) return true;
  const tokens = name
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !ENTITY_STOPWORDS.has(w));
  return tokens.some((w) => new RegExp(`\\b${escapeRe(w)}\\b`).test(hay));
}

/** Returns why a signal must not be shown or scored, or null when it is usable. */
export function getSignalExclusionReason(
  account: AccountRecord,
  sig: SignalLike,
  options: SignalGateOptions = {}
): SignalExclusionReason | null {
  if (sig.doNotMention) return 'flagged';
  const matcher = options.matcher ?? buildAccountDoNotRaiseMatcher(account, options.sellerName);
  if (matcher.hasTopics && matcher.matches(`${sig.title || ''} ${stripPipelineCommentary(sig.summary)}`)) {
    return 'do_not_raise';
  }
  if (isBoilerplateSignal(sig)) return 'boilerplate';
  if (isProfileOrDirectorySignal(sig, account.name)) return 'profile_page';
  if (isGeoMismatchSignal(account, sig)) return 'wrong_entity_or_country';
  if (!mentionsAccount(account, sig)) return 'wrong_entity_or_country';
  if ((options.excludeStale ?? true) && sig.origin !== 'seller_note' && isStaleBuyingSignal(sig, options.referenceNowMs)) {
    return 'stale';
  }
  return null;
}

export function isUsableAccountSignal(
  account: AccountRecord,
  sig: SignalLike,
  options: SignalGateOptions = {}
): boolean {
  return getSignalExclusionReason(account, sig, options) === null;
}

/** Filters an account's signals through the shared gate (builds the matcher once). */
export function filterUsableAccountSignals<T extends SignalLike>(
  account: AccountRecord,
  signals: T[],
  options: SignalGateOptions = {}
): T[] {
  const matcher = options.matcher ?? buildAccountDoNotRaiseMatcher(account, options.sellerName);
  return signals.filter((sig) => isUsableAccountSignal(account, sig, { ...options, matcher }));
}
