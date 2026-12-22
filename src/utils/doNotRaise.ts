// Do-Not-Raise matcher shared by the brief, Buying Signals, Signal Feed and scoring,
// so a topic the brief says not to raise never surfaces anywhere else as a hook or signal.
import { AccountRecord, SignalItem } from '../types/whyline';
import { stripHighlightMarkup } from '../components/ae/BriefHighlightText';

const DO_NOT_RAISE_STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'always', 'among', 'around', 'avoid',
  'before', 'being', 'below', 'between', 'bring', 'bringing', 'could', 'direct', 'directly',
  'during', 'email', 'external', 'first', 'flagged', 'from', 'have', 'hook', 'incident',
  'internal', 'into', 'issue', 'issues', 'item', 'items', 'meeting', 'mention', 'mentioned',
  'mentioning', 'never', 'note', 'notes', 'only', 'opener', 'openers', 'other', 'outreach',
  'public', 'question', 'questions', 'raise', 'raising', 'recent', 'recently', 'report',
  'reported', 'reports', 'second', 'sensitive', 'should', 'signal', 'signals', 'source',
  'sources', 'strictly', 'that', 'their', 'them', 'there', 'these', 'they', 'this', 'those',
  'through', 'topic', 'topics', 'under', 'unless', 'until', 'using', 'whatsapp', 'where',
  'which', 'while', 'with', 'without', 'would', 'your',
]);

const GENERIC_BUSINESS_WORDS = new Set([
  'account', 'annual', 'board', 'business', 'client', 'cloud', 'company', 'compliance',
  'corporate', 'customer', 'customers', 'data', 'digital', 'enterprise', 'executive',
  'financial', 'global', 'governance', 'group', 'growth', 'infrastructure', 'initiative',
  'launch', 'leader', 'leaders', 'leadership', 'management', 'market', 'markets', 'migration',
  'operation', 'operations', 'partner', 'partners', 'platform', 'platforms', 'priority',
  'priorities', 'product', 'products', 'program', 'programme', 'project', 'quarter',
  'regional', 'revenue', 'risk', 'security', 'service', 'services', 'solution', 'solutions',
  'strategy', 'strategic', 'system', 'systems', 'team', 'teams', 'technology', 'third',
  'third-party', 'transformation', 'update', 'updates', 'vendor', 'vendors',
]);

const SINGLE_TOKEN_SENSITIVE_ANCHORS = new Set([
  'breach', 'breaches', 'cyberattack', 'downtime', 'downsizing', 'embezzlement', 'enforcement',
  'fine', 'fined', 'fines', 'fraud', 'insolvency', 'investigation', 'latency', 'lawsuit',
  'lawsuits', 'layoff', 'layoffs', 'litigation', 'outage', 'outages', 'penalty', 'penalties',
  'ransomware', 'redundancies', 'restructuring', 'sanction', 'sanctioned', 'sanctions',
  'scandal', 'settlement', 'whistleblower',
]);

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isNonAsciiToken(tok: string): boolean {
  return /[^\x00-\x7F]/.test(tok);
}

function matchesToken(normText: string, tok: string): boolean {
  if (isNonAsciiToken(tok)) {
    return normText.includes(tok);
  }
  return new RegExp(`\\b${escapeRegExp(tok)}\\b`, 'i').test(normText);
}

export function buildDoNotRaiseMatcher(
  doNotRaiseItems: string[],
  flaggedSignals: SignalItem[],
  ignoreEntityNames: string[]
) {
  const entityTokens = new Set<string>();
  for (const name of ignoreEntityNames) {
    const words = stripHighlightMarkup(name)
      .toLowerCase()
      .split(/[^\p{L}\p{N}-]+/u)
      .filter((w) => w.length >= 3);
    words.forEach((w) => entityTokens.add(w));
  }

  const rawEntries = [
    ...doNotRaiseItems.map((s) =>
      stripHighlightMarkup(s)
        .replace(
          /\b(?:do\s+not\s+(?:raise|mention|bring\s+up)|never\s+(?:use|mention|raise|bring\s+up)[^.,;]*|unless\s+they\s+raise\s+it|in\s+meeting\s+one|flagged\s+sensitive\s+signal)\b/gi,
          ' '
        )
        .trim()
    ),
    ...flaggedSignals.map((s) => stripHighlightMarkup(s.title)),
  ].filter(Boolean);

  interface DoNotRaiseTopic {
    tokens: string[];
    distinctiveTokens: string[];
    bigrams: string[];
  }

  const topics: DoNotRaiseTopic[] = [];

  for (const entry of rawEntries) {
    const cleanWords = entry
      .toLowerCase()
      .replace(/[’']/g, '')
      .split(/[^\p{L}\p{N}-]+/u)
      .filter((w) => {
        const minLen = isNonAsciiToken(w) ? 3 : 4;
        return w.length >= minLen && !DO_NOT_RAISE_STOPWORDS.has(w) && !entityTokens.has(w);
      });

    const uniqueTokens = Array.from(new Set(cleanWords));
    if (uniqueTokens.length === 0) continue;

    const distinctiveTokens = uniqueTokens.filter((w) => !GENERIC_BUSINESS_WORDS.has(w));
    const bigrams: string[] = [];
    for (let i = 0; i < cleanWords.length - 1; i += 1) {
      const a = cleanWords[i];
      const b = cleanWords[i + 1];
      if (a === b) continue;
      if (!GENERIC_BUSINESS_WORDS.has(a) || !GENERIC_BUSINESS_WORDS.has(b)) {
        bigrams.push(`${a} ${b}`);
      }
    }

    topics.push({
      tokens: uniqueTokens,
      distinctiveTokens,
      bigrams: Array.from(new Set(bigrams)),
    });
  }

  const matches = (candidate?: string | null): boolean => {
    if (!candidate || topics.length === 0) return false;
    const norm = stripHighlightMarkup(candidate)
      .toLowerCase()
      .replace(/[’']/g, '');
    if (!norm) return false;

    for (const topic of topics) {
      for (const bg of topic.bigrams) {
        if (norm.includes(bg)) return true;
      }

      if (topic.tokens.length === 1) {
        const only = topic.tokens[0];
        const isDistinctiveSingle =
          SINGLE_TOKEN_SENSITIVE_ANCHORS.has(only) ||
          isNonAsciiToken(only) ||
          (!GENERIC_BUSINESS_WORDS.has(only) && only.length >= 4);
        if (isDistinctiveSingle && matchesToken(norm, only)) {
          return true;
        }
        continue;
      }

      let matchedAll = 0;
      let matchedDistinctive = 0;
      for (const tok of topic.tokens) {
        if (matchesToken(norm, tok)) {
          matchedAll += 1;
          if (!GENERIC_BUSINESS_WORDS.has(tok)) matchedDistinctive += 1;
        }
      }

      if (topic.tokens.length === 2 && matchedAll === 2) return true;
      if (matchedAll >= 2 && matchedDistinctive >= 1) return true;
      if (matchedDistinctive >= 1) {
        const hitSensitive = topic.distinctiveTokens.some(
          (tok) => SINGLE_TOKEN_SENSITIVE_ANCHORS.has(tok) && matchesToken(norm, tok)
        );
        if (hitSensitive) return true;
      }
    }
    return false;
  };

  const stripMatchingSentences = (text?: string | null): string => {
    if (!text) return '';
    if (!matches(text)) return text;
    const paragraphs = text.split(/\n{2,}/);
    const keptParagraphs = paragraphs
      .map((para) => {
        const sentences = para.split(/(?<=[.!?])\s+/);
        const safeSentences = sentences.filter((s) => !matches(s));
        return safeSentences.join(' ').trim();
      })
      .filter(Boolean);
    return keptParagraphs.join('\n\n');
  };

  return {
    hasTopics: topics.length > 0,
    matches,
    stripMatchingSentences,
  };
}

export type DoNotRaiseMatcher = ReturnType<typeof buildDoNotRaiseMatcher>;

/** Every Do-Not-Raise topic for an account: the brief's list plus the rep's "anything to avoid". */
export function getAccountDoNotRaiseItems(account: AccountRecord): string[] {
  const items = [...(account.brief?.personaDoAndDoNot?.doNotRaise || [])];
  const repAvoid = account.repIntake?.avoidTopics || '';
  if (repAvoid.trim()) {
    items.push(
      ...repAvoid
        .split(/[;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }
  return items;
}

/** Matcher built from the account's Do-Not-Raise topics and its flagged (do-not-mention) signals. */
export function buildAccountDoNotRaiseMatcher(account: AccountRecord, sellerName?: string): DoNotRaiseMatcher {
  return buildDoNotRaiseMatcher(
    getAccountDoNotRaiseItems(account),
    (account.signals || []).filter((s: SignalItem) => s.doNotMention),
    [account.name, sellerName || '']
  );
}
