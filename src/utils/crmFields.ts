import { CrmWriteBackField, MeddpiccLetter, QualificationLetterItem, WriteBackRuleKey } from '../types/whyline';

const CRM_FIELD_TEMPLATES: Record<
  WriteBackRuleKey,
  {
    stage: 1 | 2;
    hubspotProperty: string;
    label: string;
    ownerType: 'WhyLine-owned' | 'Activity Note';
  }
> = {
  brief_summary: {
    stage: 1,
    hubspotProperty: 'whyline_brief_summary',
    label: 'WhyLine Brief Summary (v12)',
    ownerType: 'WhyLine-owned',
  },
  stage1_rep_says: {
    stage: 1,
    hubspotProperty: 'whyline_last_debrief',
    label: 'Stage 1: Rep Says (Debrief Activity)',
    ownerType: 'Activity Note',
  },
  stage2_buyer_confirmed: {
    stage: 2,
    hubspotProperty: 'whyline_buyer_confirmed_recap',
    label: 'Stage 2: Buyer Confirmed Priorities',
    ownerType: 'WhyLine-owned',
  },
  qualification_letters: {
    stage: 2,
    hubspotProperty: 'whyline_qualification_letters',
    label: 'Stage 2: Qualification Letters (MEDDPICC)',
    ownerType: 'WhyLine-owned',
  },
  next_steps_activity: {
    stage: 2,
    hubspotProperty: 'whyline_confirmed_next_steps',
    label: 'Stage 2: Confirmed Next Steps Activity',
    ownerType: 'Activity Note',
  },
};

/**
 * Upserts a WhyLine-owned CRM write-back field and marks it Pending so the seller
 * can review/approve it in Stage 4 (Update CRM) — works on all accounts even if
 * crmFields started empty.
 */
export function upsertCrmField(
  fields: CrmWriteBackField[],
  accountId: string,
  ruleKey: WriteBackRuleKey,
  value: string
): CrmWriteBackField[] {
  const cleanValue = value.trim();
  if (!cleanValue) return fields;

  const exists = fields.some((f) => f.ruleKey === ruleKey);
  if (exists) {
    return fields.map((f) =>
      f.ruleKey === ruleKey
        ? { ...f, value: cleanValue, status: 'Pending', syncedAt: undefined }
        : f
    );
  }

  const tpl = CRM_FIELD_TEMPLATES[ruleKey];
  return [
    ...fields,
    {
      id: `${accountId}-crm-${ruleKey}`,
      stage: tpl.stage,
      hubspotProperty: tpl.hubspotProperty,
      label: tpl.label,
      value: cleanValue,
      ownerType: tpl.ownerType,
      ruleKey,
      status: 'Pending',
    },
  ];
}

const QUALIFICATION_PLAIN_NAMES: Record<MeddpiccLetter, string> = {
  M: 'Metrics',
  E: 'Economic Buyer',
  D1: 'Decision Criteria',
  D2: 'Decision Process',
  P: 'Paper Process',
  I: 'Identify Pain',
  C1: 'Champion',
  C2: 'Competition',
};

function normalizeQualificationStatus(status?: QualificationLetterItem['status'] | string): string {
  if (status === 'Confirmed') return 'Confirmed';
  if (status === 'Buyer stated' || status === 'Confirmed verbal') return 'Buyer stated';
  if (status === 'Hypothesis') return 'Hypothesis';
  return 'Unknown';
}

export function formatQualificationStrip(
  letters: Record<MeddpiccLetter, QualificationLetterItem>
): string {
  const order: MeddpiccLetter[] = ['M', 'E', 'D1', 'D2', 'P', 'I', 'C1', 'C2'];
  return order
    .map(
      (k) =>
        `${QUALIFICATION_PLAIN_NAMES[k]}: ${normalizeQualificationStatus(letters[k]?.status)}`
    )
    .join(' | ');
}

const CRM_PLACEHOLDER_PATTERNS: RegExp[] = [
  /^awaiting\s+(voice-note\s+debrief|buyer\s+reply|debrief|buyer\s+confirmation)/i,
  /^none yet\.?$/i,
  /^not captured yet\.?$/i,
  /^no debrief captured yet\.?$/i,
];

/**
 * Returns true when a CRM field value is empty or still holds an unpopulated
 * system placeholder string rather than real captured intelligence.
 */
export function isCrmFieldPlaceholder(value?: string | null): boolean {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  return CRM_PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

const SANITIZE_STOP_WORDS = new Set([
  'about', 'above', 'account', 'active', 'after', 'against', 'always', 'avoid',
  'before', 'being', 'below', 'between', 'brief', 'buyer', 'company', 'could',
  'detail', 'details', 'discuss', 'do', 'does', 'dont', 'during', 'email',
  'enterprise', 'ever', 'excluded', 'flagged', 'from', 'generic', 'guardrail',
  'have', 'hook', 'incident', 'intake', 'into', 'item', 'items', 'just',
  'keep', 'logged', 'meeting', 'mention', 'never', 'note', 'notes', 'only',
  'opener', 'openers', 'opening', 'other', 'over', 'public', 'raise', 'raising',
  'reference', 'remarks', 'report', 'reported', 'sensitive', 'should', 'signal',
  'signals', 'source', 'sources', 'strictly', 'team', 'that', 'their', 'them',
  'then', 'there', 'these', 'they', 'this', 'those', 'topic', 'topics', 'under',
  'until', 'using', 'very', 'whatsapp', 'what', 'when', 'where', 'which',
  'while', 'with', 'without', 'would', 'your',
]);

const HIGH_RISK_SENSITIVE_TERMS = [
  'layoff', 'layoffs', 'job cut', 'job cuts', 'workforce reduction', 'redundanc',
  'fine', 'fines', 'penalty', 'penalties', 'sanction', 'sanctions', 'breach',
  'data breach', 'outage', 'latency', 'downtime', 'lawsuit', 'litigation',
  'investigation', 'scandal', 'ransomware', 'cyberattack', 'hack', 'restructuring',
];

function cleanCrmSummaryMarkup(raw: string): string {
  return String(raw || '')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/)[^)]+\)/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s*\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractForbiddenMatchers(
  doNotRaise?: string[],
  sensitiveSignals?: Array<{ title?: string; summary?: string; doNotMention?: boolean }>
): Array<{ phrase: string; keywords: string[] }> {
  const rawEntries: string[] = [];

  for (const item of doNotRaise || []) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    // Skip purely generic stylistic coaching lines that aren't specific forbidden topics
    if (
      /^(do not open with|never cite linkedin|do not pitch generic|multi-year enterprise pricing before)/i.test(
        trimmed
      )
    ) {
      continue;
    }
    rawEntries.push(trimmed);
  }

  for (const sig of sensitiveSignals || []) {
    if (!sig || sig.doNotMention === false) continue;
    if (sig.title && sig.title.trim()) rawEntries.push(sig.title.trim());
    if (sig.summary && sig.summary.trim()) rawEntries.push(sig.summary.trim());
  }

  const matchers: Array<{ phrase: string; keywords: string[] }> = [];

  for (const entry of rawEntries) {
    // Strip guardrail boilerplate wrappers & parentheticals to isolate the actual topic
    const cleaned = entry
      .replace(/^rep intake guardrail:\s*avoid raising\s*/i, '')
      .replace(/^avoid raising\s*/i, '')
      .replace(/^never mention\s*/i, '')
      .replace(/^do not raise\s*/i, '')
      .replace(/\s*in this meeting\.?$/i, '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/["'“”‘’]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

    if (!cleaned) continue;

    const tokens = Array.from(
      new Set(
        (cleaned.match(/[a-z0-9][a-z0-9'-]{2,}/g) || []).filter(
          (tok) => tok.length >= 4 && !SANITIZE_STOP_WORDS.has(tok)
        )
      )
    );

    const highRiskMatches = HIGH_RISK_SENSITIVE_TERMS.filter((term) => cleaned.includes(term));
    const combinedKeywords = Array.from(new Set([...highRiskMatches, ...tokens]));

    if (cleaned.length >= 4 || combinedKeywords.length > 0) {
      matchers.push({ phrase: cleaned, keywords: combinedKeywords });
    }
  }

  return matchers;
}

function clauseMatchesForbidden(
  clause: string,
  matchers: Array<{ phrase: string; keywords: string[] }>
): boolean {
  const lower = clause.toLowerCase();
  for (const m of matchers) {
    if (m.phrase.length >= 5 && m.phrase.length <= 64 && lower.includes(m.phrase)) {
      return true;
    }
    if (m.keywords.length === 0) continue;
    if (m.keywords.length === 1) {
      const kw = m.keywords[0];
      if (kw.length >= 4 && lower.includes(kw)) return true;
      continue;
    }
    let hits = 0;
    for (const kw of m.keywords) {
      if (lower.includes(kw)) {
        hits += 1;
        if (hits >= 2) return true;
      }
    }
  }
  return false;
}

/**
 * Strips any sentence or clause from a CRM brief summary that references
 * Do-Not-Raise guardrails or flagged sensitive (doNotMention) signals.
 */
export function sanitizeCrmBriefSummary(
  summary: string,
  doNotRaise?: string[],
  sensitiveSignals?: Array<{ title?: string; summary?: string; doNotMention?: boolean }>
): string {
  const cleaned = cleanCrmSummaryMarkup(summary);
  if (!cleaned) return '';

  const matchers = extractForbiddenMatchers(doNotRaise, sensitiveSignals);
  if (matchers.length === 0) return cleaned;

  const sentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const kept: string[] = [];

  for (const sentence of sentences) {
    if (!clauseMatchesForbidden(sentence, matchers)) {
      kept.push(sentence);
      continue;
    }
    // Try clause-level filtering so safe parts of a compound sentence are preserved
    const clauses = sentence
      .split(/\s*(?:;|—|–|\s+-\s+)\s*/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (clauses.length > 1) {
      const safeClauses = clauses.filter((c) => !clauseMatchesForbidden(c, matchers));
      if (safeClauses.length > 0) {
        const joined = safeClauses.join(' — ').replace(/\s+/g, ' ').trim();
        if (joined) kept.push(joined);
      }
    }
  }

  return kept.join(' ').replace(/\s+/g, ' ').trim();
}
