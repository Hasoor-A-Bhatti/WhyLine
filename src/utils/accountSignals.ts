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
