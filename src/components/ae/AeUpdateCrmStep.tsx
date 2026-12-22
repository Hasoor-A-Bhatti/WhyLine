import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Database,
  Link2,
  Loader2,
  Lock,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { AccountRecord, CrmWriteBackField, SellerProfile } from '../../types/whyline';
import {
  ApiConnectionsConfig,
  getStoredConnections,
  syncCrmWriteBack,
} from '../../services/liveApiClient';
import { isCrmFieldPlaceholder } from '../../utils/crmFields';

interface AeUpdateCrmStepProps {
  account: AccountRecord;
  profile: SellerProfile;
  connections?: ApiConnectionsConfig;
  onOpenConnections?: () => void;
  onBackToAccounts?: () => void;
  onPrevStage?: () => void;
  onUpdateAccount: (updater: (acc: AccountRecord) => AccountRecord) => void;
}

const PROPERTY_HUMAN_TITLES: Record<string, string> = {
  whyline_brief_summary: 'Brief Summary',
  whyline_last_debrief: 'Meeting Debrief Notes',
  whyline_confirmed_next_steps: 'Next Steps Activity',
  whyline_buyer_confirmed_recap: 'Verified Buyer Priorities',
  whyline_qualification_letters: 'Qualification Evidence',
  whyline_risks_gaps: 'Identified Risks & Gaps',
  whyline_open_risks: 'Identified Risks & Gaps',
};

const RULE_KEY_HUMAN_TITLES: Record<CrmWriteBackField['ruleKey'], string> = {
  brief_summary: 'Brief Summary',
  stage1_rep_says: 'Meeting Debrief Notes',
  stage2_buyer_confirmed: 'Verified Buyer Priorities',
  qualification_letters: 'Qualification Evidence',
  next_steps_activity: 'Next Steps Activity',
};

function getHumanFieldTitle(field: CrmWriteBackField): string {
  if (PROPERTY_HUMAN_TITLES[field.hubspotProperty]) {
    return PROPERTY_HUMAN_TITLES[field.hubspotProperty];
  }
  if (RULE_KEY_HUMAN_TITLES[field.ruleKey]) {
    return RULE_KEY_HUMAN_TITLES[field.ruleKey];
  }
  return field.hubspotProperty
    .replace(/^whyline_/i, '')
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const SANITIZER_STOP_WORDS = new Set([
  'about', 'above', 'across', 'active', 'after', 'against', 'ahead', 'already', 'also',
  'among', 'another', 'around', 'avoid', 'based', 'because', 'before', 'behaviour', 'being',
  'between', 'both', 'brief', 'call', 'check', 'company', 'confirm', 'confirmed', 'could',
  'current', 'deal', 'discuss', 'discussed', 'during', 'early', 'either', 'every', 'exact',
  'existing', 'first', 'flagged', 'from', 'full', 'have', 'here', 'hook', 'immediate',
  'into', 'item', 'items', 'just', 'keep', 'large', 'last', 'later', 'lead', 'leads',
  'like', 'likely', 'line', 'long', 'make', 'many', 'meeting', 'mention', 'more', 'most',
  'much', 'multi', 'must', 'name', 'need', 'never', 'next', 'none', 'note', 'notes',
  'only', 'open', 'other', 'over', 'part', 'plan', 'point', 'points', 'possible', 'prior',
  'public', 'raise', 'recent', 'report', 'role', 'same', 'scope', 'second', 'seller',
  'sensitive', 'should', 'signal', 'signals', 'since', 'some', 'stage', 'standard',
  'standards', 'still', 'strategic', 'such', 'summary', 'system', 'take', 'team', 'than',
  'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through',
  'time', 'today', 'topic', 'topics', 'under', 'until', 'using', 'verify', 'very',
  'want', 'week', 'weeks', 'were', 'what', 'when', 'where', 'which', 'while', 'will',
  'with', 'within', 'without', 'work', 'would', 'year', 'years', 'your',
]);

const SENSITIVE_SIGNAL_TERMS = [
  'breach',
  'fine',
  'fines',
  'penalty',
  'penalties',
  'lawsuit',
  'litigation',
  'layoff',
  'layoffs',
  'redundancy',
  'redundancies',
  'restructuring',
  'outage',
  'incident',
  'latency',
  'downtime',
  'ransomware',
  'leak',
  'whistleblower',
  'scandal',
  'sanction',
  'sanctions',
  'investigation',
  'dispute',
  'job cuts',
  'website visit',
  'rip-and-replace',
  'rip and replace',
];

interface RestrictedTopic {
  core: string;
  isSignalTitle: boolean;
  isRepAvoidTopic?: boolean;
  keywords: string[];
  bigrams: string[];
  sensitiveTerms: string[];
}

function normalizeToken(word: string): string {
  const lower = word.toLowerCase();
  if (lower.length > 5 && lower.endsWith('s') && !lower.endsWith('ss')) {
    return lower.slice(0, -1);
  }
  return lower;
}

function extractMeaningfulKeywords(text: string): string[] {
  const rawWords = text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !SANITIZER_STOP_WORDS.has(w));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const w of rawWords) {
    const norm = normalizeToken(w);
    if (norm.length >= 4 && !SANITIZER_STOP_WORDS.has(norm) && !seen.has(norm)) {
      seen.add(norm);
      result.push(norm);
    }
  }
  return result;
}

function extractMeaningfulBigrams(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .map(normalizeToken)
    .filter((w) => w.length >= 3 && !SANITIZER_STOP_WORDS.has(w));
  const bigrams: string[] = [];
  for (let i = 0; i < words.length - 1; i += 1) {
    bigrams.push(`${words[i]} ${words[i + 1]}`);
  }
  return Array.from(new Set(bigrams));
}

function buildRestrictedTopics(account: AccountRecord): RestrictedTopic[] {
  const topics: RestrictedTopic[] = [];

  const pushTopic = (
    raw: string | undefined,
    isSignalTitle: boolean,
    isRepAvoidTopic = false
  ) => {
    if (!raw || !raw.trim()) return;
    const strippedParens = raw
      .replace(/\([^)]*\)/g, ' ')
      .replace(/^(do not raise|avoid mentioning|never mention|do not mention)\s*[:—–-]?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const core = strippedParens.replace(/[.!?]+$/, '').trim();
    if (!core) return;
    const lowerCore = core.toLowerCase();
    const keywords = extractMeaningfulKeywords(core);
    const bigrams = extractMeaningfulBigrams(core);
    const sensitiveTerms = SENSITIVE_SIGNAL_TERMS.filter((term) => {
      const re = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      return re.test(lowerCore) || re.test(raw.toLowerCase());
    });
    if (
      keywords.length > 0 ||
      sensitiveTerms.length > 0 ||
      (isRepAvoidTopic && lowerCore.length >= 3)
    ) {
      topics.push({
        core: lowerCore,
        isSignalTitle,
        isRepAvoidTopic,
        keywords,
        bigrams,
        sensitiveTerms,
      });
    }
  };

  for (const item of account.brief?.personaDoAndDoNot?.doNotRaise || []) {
    pushTopic(item, false);
  }
  if (account.repIntake?.avoidTopics) {
    const repAvoidItems = account.repIntake.avoidTopics
      .split(/[,;\n]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    for (const avoidItem of repAvoidItems) {
      pushTopic(avoidItem, false, true);
    }
  }
  for (const sig of account.signals || []) {
    if (sig.doNotMention) {
      pushTopic(sig.title, true);
      pushTopic(sig.summary, false);
    }
  }

  return topics;
}

function clauseMatchesRestrictedTopic(clause: string, topics: RestrictedTopic[]): boolean {
  if (topics.length === 0) return false;
  const trimmed = clause.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  const clauseKeywordSet = new Set(extractMeaningfulKeywords(lower));
  const clauseBigramSet = new Set(extractMeaningfulBigrams(lower));

  for (const topic of topics) {
    if (topic.isSignalTitle && topic.core.length >= 10 && lower.includes(topic.core)) {
      return true;
    }
    if (!topic.isSignalTitle && topic.core.length >= 12 && lower.includes(topic.core)) {
      return true;
    }
    if (topic.isRepAvoidTopic && topic.core.length >= 3) {
      const coreRe = new RegExp(`\\b${topic.core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (coreRe.test(lower)) {
        return true;
      }
    }

    // Check explicit sensitive terms that belong to this account's Do-Not-Raise / Do-Not-Mention items
    for (const term of topic.sensitiveTerms) {
      const termRe = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (termRe.test(lower)) {
        return true;
      }
    }

    const matchingKeywords = topic.keywords.filter((kw) => clauseKeywordSet.has(kw));
    const matchingBigrams = topic.bigrams.filter((bg) => clauseBigramSet.has(bg));

    if (matchingBigrams.length >= 2) {
      return true;
    }

    if (topic.isRepAvoidTopic) {
      if (topic.keywords.length === 1 && matchingKeywords.length === 1) {
        return true;
      }
      if (matchingBigrams.length >= 1) {
        return true;
      }
      if (topic.keywords.length === 2 && matchingKeywords.length === 2) {
        return true;
      }
    }

    if (topic.isSignalTitle) {
      const ratio = topic.keywords.length > 0 ? matchingKeywords.length / topic.keywords.length : 0;
      if (
        (matchingKeywords.length >= 2 && ratio >= 0.5) ||
        (matchingKeywords.length >= 2 && matchingBigrams.length >= 1)
      ) {
        return true;
      }
    } else {
      const ratio = topic.keywords.length > 0 ? matchingKeywords.length / topic.keywords.length : 0;
      if (
        matchingKeywords.length >= 3 &&
        (ratio >= 0.35 || matchingBigrams.length >= 1)
      ) {
        return true;
      }
      if (matchingKeywords.length >= 2 && matchingBigrams.length >= 1 && ratio >= 0.45) {
        return true;
      }
    }
  }

  return false;
}

function stripRestrictedClauses(text: string, topics: RestrictedTopic[]): string {
  const clean = (text || '').trim();
  if (!clean || topics.length === 0) return clean;

  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const keptSentences: string[] = [];

  for (const sentence of sentences) {
    if (!clauseMatchesRestrictedTopic(sentence, topics)) {
      keptSentences.push(sentence);
      continue;
    }

    // Try clause-level split (semicolon, middle dot, pipe, or em-dash) to salvage safe clauses
    const subClauses = sentence
      .split(/\s*(?:;|·|\||—)\s*/)
      .map((c) => c.trim())
      .filter(Boolean);

    if (subClauses.length > 1) {
      const safeSubClauses = subClauses.filter(
        (sub) => !clauseMatchesRestrictedTopic(sub, topics)
      );
      if (safeSubClauses.length > 0) {
        keptSentences.push(safeSubClauses.join('; '));
      }
    }
  }

  return keptSentences.join(' ').replace(/\s{2,}/g, ' ').trim();
}

function sanitizeCrmBriefSummary(rawValue: string, account: AccountRecord): string {
  const topics = buildRestrictedTopics(account);
  if (topics.length === 0) return rawValue.trim();

  const sanitizedPrimary = stripRestrictedClauses(rawValue, topics);
  if (sanitizedPrimary.length >= 10) {
    return sanitizedPrimary;
  }

  // Entire summary was a Do-Not-Raise item — fall back cleanly to first safe signal or 60-second card
  for (const sig of account.signals || []) {
    if (sig.doNotMention) continue;
    const safeSummary = stripRestrictedClauses(sig.summary || '', topics);
    if (safeSummary.length >= 10) return safeSummary;
    const safeTitle = stripRestrictedClauses(sig.title || '', topics);
    if (safeTitle.length >= 10) return safeTitle;
  }

  const card = account.brief?.sixtySecondCard;
  const cardExtra = card as Record<string, string | undefined> | undefined;
  const fallbackCandidates = [
    cardExtra?.whatYouShouldSay,
    card?.yourView,
    card?.commercialAngle,
    card?.whyNow,
    account.brief?.sayThisThenAskThis?.[0]?.sayThis,
  ];

  for (const candidate of fallbackCandidates) {
    if (!candidate) continue;
    const safeCandidate = stripRestrictedClauses(candidate, topics);
    if (safeCandidate.length >= 10) return safeCandidate;
  }

  return `${account.name} (${account.industry}) — pre-call brief summary prepared from public primary sources.`;
}

/** A summary must say something: a bare source headline ("Company Leadership") is not one. */
function isHeadlineOnlySummary(value: string): boolean {
  const v = stripBriefMarkupForCrm(value);
  const words = v.split(/\s+/).filter(Boolean).length;
  return words < 7 || !/[.!?]$/.test(v) && words < 12;
}

function stripBriefMarkupForCrm(value: string): string {
  return String(value || '').replace(/==([^=]+)==/g, '$1').replace(/\s*\[\d+\]/g, '').replace(/\s+/g, ' ').trim();
}

function getEffectiveFieldValue(field: CrmWriteBackField, account: AccountRecord): string {
  if (field.hubspotProperty === 'whyline_brief_summary' || field.ruleKey === 'brief_summary') {
    let raw = field.value || '';
    if (isHeadlineOnlySummary(raw)) {
      const card = account.brief?.sixtySecondCard;
      const better = [card?.yourView, card?.commercialAngle, account.brief?.accountAtAGlance?.entitySummary]
        .map((c) => stripBriefMarkupForCrm(c || ''))
        .find((c) => c && !isHeadlineOnlySummary(c));
      if (better) raw = better;
    }
    return sanitizeCrmBriefSummary(raw, account);
  }
  return field.value;
}

function hasAccountDebriefCaptured(account: AccountRecord): boolean {
  return Boolean(
    (account.debrief.transcript?.trim().length ?? 0) > 0 ||
      (account.debrief.structuredSummary?.buyerPriorities?.length ?? 0) > 0 ||
      (account.debrief.structuredSummary?.confirmedPains?.length ?? 0) > 0 ||
      (account.debrief.structuredSummary?.commitments?.length ?? 0) > 0 ||
      (account.debrief.durationSec ?? 0) > 0
  );
}

function isFieldEmptyOrPlaceholder(
  field: CrmWriteBackField,
  effectiveValue: string,
  debriefCaptured: boolean
): boolean {
  if (isCrmFieldPlaceholder(effectiveValue)) return true;
  if (field.ruleKey === 'stage1_rep_says' && !debriefCaptured) return true;
  return false;
}

function getPlaceholderLabel(field: CrmWriteBackField, effectiveValue: string): string {
  if (field.ruleKey === 'stage1_rep_says' || /debrief/i.test(effectiveValue)) {
    return 'Awaiting debrief';
  }
  return 'No content yet';
}

function getHumanOwnerLabel(ownerType: CrmWriteBackField['ownerType']): string {
  return ownerType === 'Activity Note' ? 'Engagement Note' : 'WhyLine custom field';
}

const SURFACE_EMERALD_BANNER =
  'border border-[#12804A]/25 bg-[#E7F8EE]/85 text-[#12804A] shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-xl';

/**
 * AE / BD Stage 4: Sync CRM (CRM-Agnostic Safe Write-Back)
 * ------------------------------------------------------------------
 * Account-First Model: Anchored to the Account Record; Opportunity/Deal ID attached later with zero migration.
 * Behaviour 10: Never overwrites team-owned fields; writes Engagement Notes & whyline_* properties only;
 * Stage 2 gated until buyer reply verified; explicit Approve & Sync to CRM actions.
 */
function formatDisplayOpportunityId(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(/^hs_deal_/i, 'OPP-');
}

export function AeUpdateCrmStep({
  account,
  profile,
  connections,
  onOpenConnections,
  onBackToAccounts,
  onPrevStage,
  onUpdateAccount,
}: AeUpdateCrmStepProps) {
  const [dealIdInput, setDealIdInput] = useState(formatDisplayOpportunityId(account.hubspotDealId));
  const [toast, setToast] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncingTarget, setSyncingTarget] = useState<string | null>(null);
  const [expandedPayloads, setExpandedPayloads] = useState<Record<string, boolean>>({});
  const [fullPayloadView, setFullPayloadView] = useState<Record<1 | 2, boolean>>({ 1: false, 2: false });
  const activeConnections = connections ?? getStoredConnections();

  const stage1Fields = account.crmFields.filter((f) => f.stage === 1);
  const stage2Fields = account.crmFields.filter((f) => f.stage === 2);
  const debriefCaptured = hasAccountDebriefCaptured(account);
  const stage2Verified = account.recap.parsedPoints.length > 0;
  const isBusySyncing = Boolean(syncingTarget);

  const isFieldBlockedByPlaceholder = (field: CrmWriteBackField): boolean =>
    isFieldEmptyOrPlaceholder(field, getEffectiveFieldValue(field, account), debriefCaptured);

  const stage1SyncableFields = stage1Fields.filter((f) => !isFieldBlockedByPlaceholder(f));
  const stage2SyncableFields = stage2Fields.filter((f) => !isFieldBlockedByPlaceholder(f));

  useEffect(() => {
    setDealIdInput(formatDisplayOpportunityId(account.hubspotDealId));
  }, [account.hubspotDealId]);

  useEffect(() => {
    setExpandedPayloads({});
    setFullPayloadView({ 1: false, 2: false });
  }, [account.id]);

  const handleAttachDeal = () => {
    const trimmed = dealIdInput.trim();
    if (!trimmed) {
      setSyncError('Enter a real HubSpot Deal / Opportunity ID before linking.');
      return;
    }
    setSyncError(null);
    setDealIdInput(trimmed);
    onUpdateAccount((acc) => ({
      ...acc,
      hubspotDealId: trimmed,
      qualification: { ...acc.qualification, hubspotDealId: trimmed },
    }));
    setToast(`Linked Opportunity / Deal ${trimmed} to ${account.domain} with zero duplicate data.`);
  };

  const handleApproveField = async (fieldId: string) => {
    if (syncingTarget) return;
    const field = account.crmFields.find((f) => f.id === fieldId);
    if (!field) return;
    if (field.stage === 2 && !stage2Verified) return;
    const effectiveVal = getEffectiveFieldValue(field, account);
    if (isFieldEmptyOrPlaceholder(field, effectiveVal, debriefCaptured)) return;

    setSyncingTarget(fieldId);
    setSyncError(null);
    setToast(null);
    try {
      const res = await syncCrmWriteBack(activeConnections, {
        hubspotCompanyId: account.hubspotCompanyId,
        hubspotDealId: account.hubspotDealId || null,
        fields: [
          {
            hubspotProperty: field.hubspotProperty,
            value: effectiveVal,
            ownerType: field.ownerType,
          },
        ],
      });

      if (res.mode !== 'live') {
        setSyncError(
          res.note ||
            'HubSpot is not connected yet — connect your HubSpot token in Connections before pushing updates.'
        );
        return;
      }

      const timeLabel = new Date(res.syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' GST';
      onUpdateAccount((acc) => ({
        ...acc,
        crmFields: acc.crmFields.map((f) =>
          f.id === fieldId
            ? {
                ...f,
                value: getEffectiveFieldValue(f, acc),
                status: 'Approved & Synced',
                syncedAt: timeLabel,
              }
            : f
        ),
      }));
      setToast(res.note || 'Synced to HubSpot cleanly without overwriting team-owned fields.');
    } finally {
      setSyncingTarget(null);
    }
  };

  const handleApproveStage = async (stage: 1 | 2) => {
    if (syncingTarget) return;
    if (stage === 2 && !stage2Verified) return;
    const eligibleFields = account.crmFields.filter(
      (f) => f.stage === stage && !isFieldBlockedByPlaceholder(f)
    );
    const pendingEligibleFields = eligibleFields.filter((f) => f.status !== 'Approved & Synced');
    if (pendingEligibleFields.length === 0) return;

    setSyncingTarget(`stage-${stage}`);
    setSyncError(null);
    setToast(null);
    try {
      const res = await syncCrmWriteBack(activeConnections, {
        hubspotCompanyId: account.hubspotCompanyId,
        hubspotDealId: account.hubspotDealId || null,
        fields: pendingEligibleFields.map((f) => ({
          hubspotProperty: f.hubspotProperty,
          value: getEffectiveFieldValue(f, account),
          ownerType: f.ownerType,
        })),
      });

      if (res.mode !== 'live') {
        setSyncError(
          res.note ||
            'HubSpot is not connected yet — connect your HubSpot token in Connections before pushing updates.'
        );
        return;
      }

      const timeLabel = new Date(res.syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' GST';
      onUpdateAccount((acc) => {
        const accDebriefCaptured = hasAccountDebriefCaptured(acc);
        return {
          ...acc,
          crmFields: acc.crmFields.map((f) => {
            if (f.stage !== stage) return f;
            const nextValue = getEffectiveFieldValue(f, acc);
            if (isFieldEmptyOrPlaceholder(f, nextValue, accDebriefCaptured)) {
              return f;
            }
            return {
              ...f,
              value: nextValue,
              status: 'Approved & Synced',
              syncedAt: timeLabel,
            };
          }),
        };
      });
      setToast(res.note || `Stage ${stage} synced to HubSpot cleanly without overwriting team-owned fields.`);
    } finally {
      setSyncingTarget(null);
    }
  };

  const togglePayload = (fieldId: string) => {
    setExpandedPayloads((prev) => ({ ...prev, [fieldId]: !prev[fieldId] }));
  };

  const stage1SyncedCount = stage1SyncableFields.filter((f) => f.status === 'Approved & Synced').length;
  const stage2SyncedCount = stage2SyncableFields.filter((f) => f.status === 'Approved & Synced').length;
  const stage1ReadyPendingCount = stage1SyncableFields.filter(
    (f) => f.status !== 'Approved & Synced'
  ).length;
  const stage2ReadyPendingCount = stage2SyncableFields.filter(
    (f) => f.status !== 'Approved & Synced'
  ).length;
  const totalPendingCount = stage1ReadyPendingCount + stage2ReadyPendingCount;

  const renderStageColumn = (
    badgeLabel: string,
    title: string,
    purpose: string,
    stage: 1 | 2,
    fields: CrmWriteBackField[]
  ) => {
    const syncableFields = fields.filter((f) => !isFieldBlockedByPlaceholder(f));
    const syncedCount = syncableFields.filter((f) => f.status === 'Approved & Synced').length;
    const allSynced = syncableFields.length > 0 && syncedCount === syncableFields.length;
    const hasPendingSyncable = syncableFields.some((f) => f.status !== 'Approved & Synced');
    const isStageLocked = stage === 2 && !stage2Verified;
    const showAllPayloads = Boolean(fullPayloadView[stage]);

    const stagePayloadJson = JSON.stringify(
      {
        accountRecord: account.domain,
        opportunityId: formatDisplayOpportunityId(account.hubspotDealId) || null,
        stage,
        entries: syncableFields.map((f) => ({
          property: f.hubspotProperty,
          type: f.ownerType,
          value: getEffectiveFieldValue(f, account),
        })),
      },
      null,
      2
    );

    return (
      <div className="glass-card flex h-full flex-col rounded-2xl p-4 sm:p-5">
        {/* Stage Header */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[10.5px] font-bold ${
                stage === 1
                  ? 'border-[#8B5CF6]/35 bg-[#F3EFFE] text-[#6D28D9]'
                  : 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${
                  stage === 1 ? 'bg-[#8B5CF6]' : 'bg-[#12804A]'
                }`}
              />
              {badgeLabel}
            </span>
            <span className="rounded-md border border-[#ECEEF4] bg-[#F3EFFE] px-2 py-0.5 text-[10.5px] font-semibold text-[#4B5563] tabular-nums">
              {syncableFields.length === 0
                ? 'Awaiting content'
                : `${syncedCount} of ${syncableFields.length} synced`}
            </span>
          </div>

          <div className="min-w-0">
            <h3 className="font-display text-lg sm:text-xl font-bold leading-snug text-[#111827]">
              {title}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[#4B5563]">{purpose}</p>
          </div>

          {/* Stage 2 verification guardrail */}
          {isStageLocked && !allSynced && (
            <div className="flex items-start gap-2 rounded-xl border border-[#8B5CF6]/35 bg-[#F3EFFE] px-3 py-2 text-[11px] font-medium text-[#6D28D9]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
              <span>
                Locked until buyer verification — verify a buyer reply in Stage 2 (After Meeting) before syncing Stage 2 entries to your CRM.
              </span>
            </div>
          )}
        </div>

        {/* Visible-by-Default 1-Line Previews of Every Entry About to Be Written */}
        <div className="mt-3.5 flex-1 space-y-2">
          {fields.length === 0 ? (
            <div className="glass-inset rounded-xl p-4 text-xs text-[#6B7280]">
              No Stage {stage} entries queued yet for this account.
            </div>
          ) : (
            fields.map((field) => {
              const humanTitle = getHumanFieldTitle(field);
              const ownerLabel = getHumanOwnerLabel(field.ownerType);
              const ruleMode = profile.writeBackRules[field.ruleKey];
              const effectiveValue = getEffectiveFieldValue(field, account);
              const isPlaceholder = isFieldEmptyOrPlaceholder(field, effectiveValue, debriefCaptured);
              const wasSanitized =
                (field.hubspotProperty === 'whyline_brief_summary' ||
                  field.ruleKey === 'brief_summary') &&
                effectiveValue.trim() !== (field.value || '').trim();
              const isSynced = !isPlaceholder && field.status === 'Approved & Synced';
              const isExpanded = Boolean(expandedPayloads[field.id]);
              const isLongPayload = effectiveValue.length > 85 || effectiveValue.includes('\n');

              return (
                <div
                  key={field.id}
                  className="glass-inset min-w-0 rounded-xl p-3 transition hover:border-[#8B5CF6]/35"
                >
                  {/* Row 1: Executive Human Title + Status Badge / Individual Send */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="text-xs sm:text-[13px] font-bold text-[#111827] leading-snug">
                        {humanTitle}
                      </h4>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {isSynced ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#12804A]/25 bg-[#E7F8EE] px-2 py-0.5 text-[10.5px] font-semibold text-[#12804A]">
                          <CheckCircle2 className="h-3 w-3 shrink-0" /> Synced {field.syncedAt}
                        </span>
                      ) : isStageLocked ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/35 bg-[#F3EFFE] px-2 py-0.5 text-[10.5px] font-semibold text-[#6D28D9]">
                          <Lock className="h-3 w-3 shrink-0" /> Awaiting reply
                        </span>
                      ) : isPlaceholder ? (
                        <>
                          <span className="rounded-md border border-[#ECEEF4] bg-[#F3F4F6] px-2 py-0.5 text-[10px] font-semibold text-[#6B7280]">
                            {getPlaceholderLabel(field, effectiveValue)}
                          </span>
                          <button
                            type="button"
                            disabled
                            title="Capture real content before syncing this field to CRM"
                            className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-[8px] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#111827] disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Send className="h-2.5 w-2.5 text-[#7C3AED]" />
                            Approve &amp; Sync Field
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="rounded-md border border-[#8B5CF6]/35 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9]">
                            Ready
                          </span>
                          <button
                            type="button"
                            disabled={isBusySyncing || isStageLocked || isPlaceholder}
                            onClick={() => handleApproveField(field.id)}
                            title={`Approve & sync ${humanTitle} to CRM`}
                            className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-[8px] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#111827] hover:border-[#8B5CF6]/50 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {syncingTarget === field.id ? (
                              <Loader2 className="h-3 w-3 animate-spin text-[#7C3AED]" />
                            ) : (
                              <Send className="h-2.5 w-2.5 text-[#7C3AED]" />
                            )}
                            {syncingTarget === field.id ? 'Syncing...' : 'Approve & Sync Field'}
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Row 2: Visible 1-Line Actual Value Preview (Expands on Click) */}
                  <div className="mt-1.5 rounded-lg border border-[#8B5CF6]/28 bg-[#F8F9FC] px-2.5 py-1.5 text-xs leading-relaxed text-[#191626] break-words">
                    <p
                      className={`${isExpanded ? 'whitespace-pre-wrap' : 'truncate'} ${
                        isPlaceholder ? 'italic text-[#6B7280]' : ''
                      }`}
                    >
                      {effectiveValue.trim()
                        ? effectiveValue
                        : getPlaceholderLabel(field, effectiveValue)}
                    </p>
                  </div>

                  {/* Row 3: Muted Fine-Print CRM Field Caption + Expand Full Text Toggle */}
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#6B7280]">
                    <span className="min-w-0 truncate">
                      CRM field:{' '}
                      <code className="font-mono text-[10px] text-[#4B5563]">
                        {field.hubspotProperty}
                      </code>{' '}
                      · {ownerLabel} · {ruleMode === 'Approve' ? 'Approval required' : 'Auto rule'}
                      {wasSanitized ? ' · Do-not-raise excluded' : ''}
                    </span>

                    {isLongPayload && (
                      <button
                        type="button"
                        onClick={() => togglePayload(field.id)}
                        className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-[#6D28D9] hover:text-[#111827] cursor-pointer"
                      >
                        {isExpanded ? (
                          <>
                            Compact <ChevronUp className="h-3 w-3" />
                          </>
                        ) : (
                          <>
                            Read full <ChevronDown className="h-3 w-3" />
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Full JSON/Text Payload Inspector (Optional Sales Ops Inspection) */}
        {showAllPayloads && fields.length > 0 && (
          <div className="animate-accordion mt-3 rounded-xl border border-[#8B5CF6]/28 bg-[#F3EFFE] p-3">
            <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
              <span>Full CRM Write Payload (Stage {stage})</span>
              <span className="font-normal normal-case text-[#6B7280]">
                Only whyline_* properties &amp; Engagement Notes
              </span>
            </div>
            <pre className="max-h-56 overflow-auto rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] p-2.5 font-mono text-[10.5px] leading-relaxed text-[#191626] whitespace-pre-wrap break-words">
              {stagePayloadJson}
            </pre>
          </div>
        )}

        {/* Primary Approve & Sync to CRM CTA + View Full Payload Toggle */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEEF4] pt-3.5">
          <button
            type="button"
            disabled={
              allSynced ||
              !hasPendingSyncable ||
              syncableFields.length === 0 ||
              isBusySyncing ||
              isStageLocked
            }
            onClick={() => handleApproveStage(stage)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold transition ${
              allSynced
                ? 'border border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A] cursor-default'
                : stage === 1
                  ? 'btn-claret cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'
                  : 'btn-sage cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'
            }`}
          >
            {syncingTarget === `stage-${stage}` ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : allSynced ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {syncingTarget === `stage-${stage}`
              ? 'Syncing...'
              : allSynced
                ? `Stage ${stage} Synced to CRM`
                : `Approve & Sync Stage ${stage} to CRM`}
          </button>

          {fields.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setFullPayloadView((prev) => ({ ...prev, [stage]: !prev[stage] }))
              }
              aria-expanded={showAllPayloads}
              className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold text-[#111827] cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5 text-[#6D28D9]" />
              <span>{showAllPayloads ? 'Hide Full Payload' : 'View Full Payload'}</span>
              {showAllPayloads ? (
                <ChevronUp className="h-3.5 w-3.5 text-[#6D28D9]" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-[#6D28D9]" />
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Flagship Piano-Lacquer Obsidian Hero Sync Readiness Strip */}
      <div className="claret-velvet-hero relative overflow-hidden rounded-2xl p-4 sm:p-6 text-[#F8F9FC]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-[#12804A]/30 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/3 h-28 w-52 bg-[#8B5CF6]/18 blur-3xl"
        />

        <div className="relative flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow-rule !text-[#C4B5FD]">
                STAGE 5 · SYNC CRM
              </span>
              <span className="inline-flex items-center gap-1 rounded-md border border-[#48B485]/35 bg-[#12804A]/45 px-2 py-0.5 text-[10px] font-bold text-[#E7F8EE] backdrop-blur-md">
                <ShieldCheck className="h-3 w-3 text-[#6ED3A5]" /> CRM Sync Ready
              </span>
              <span className="inline-flex items-center gap-1 rounded-md border border-[#48B485]/35 bg-[#12804A]/45 px-2 py-0.5 text-[10px] font-semibold text-[#E7F8EE] backdrop-blur-md">
                <Lock className="h-3 w-3 text-[#6ED3A5]" /> Core CRM fields protected
              </span>
            </div>
            <h2 className="font-display mt-1 text-2xl sm:text-[32px] font-bold leading-tight text-[#F8F9FC] break-words">
              Review &amp; Approve CRM Record Updates
            </h2>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Preview every field before syncing. Only WhyLine-managed fields and activity notes are updated — team-owned CRM records are never overwritten.
            </p>
          </div>
        </div>

        {/* Refracted Frosted Sync Readiness Bar */}
        <div className="claret-refracted-bar relative mt-3.5 rounded-xl px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="grid grid-cols-2 keep-2-col gap-2.5 sm:gap-4">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-[#C4B5FD]">
                  Stage 1 · Your Notes
                </span>
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold ${
                    stage1SyncableFields.length === 0
                      ? 'border-white/20 bg-white/10 text-[#A1A1AA]'
                      : stage1SyncedCount === stage1SyncableFields.length
                        ? 'border-[#48B485]/40 bg-[#12804A]/55 text-[#E7F8EE]'
                        : 'border-[#8B5CF6]/45 bg-[#8B5CF6]/22 text-[#C4B5FD]'
                  }`}
                >
                  {stage1SyncableFields.length === 0
                    ? 'Awaiting debrief'
                    : stage1SyncedCount === stage1SyncableFields.length
                      ? 'Synced'
                      : 'Ready'}
                </span>
              </div>
              <div className="font-display kpi-numeral mt-1 text-xl sm:text-2xl font-bold text-[#F8F9FC] tabular-nums">
                {stage1SyncedCount}/{stage1SyncableFields.length}
                <span className="ml-1.5 font-sans text-[11px] font-medium text-[#A1A1AA]">synced</span>
              </div>
            </div>

            <div className="min-w-0 border-l border-[#8B5CF6]/22 pl-2.5 sm:pl-4">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-[#C4B5FD]">
                  Stage 2 · Buyer-Verified
                </span>
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[9.5px] font-bold ${
                    stage2SyncableFields.length > 0 && stage2SyncedCount === stage2SyncableFields.length
                      ? 'border-[#48B485]/40 bg-[#12804A]/55 text-[#E7F8EE]'
                      : !stage2Verified || stage2SyncableFields.length === 0
                        ? 'border-white/20 bg-white/10 text-[#A1A1AA]'
                        : 'border-[#8B5CF6]/45 bg-[#8B5CF6]/22 text-[#C4B5FD]'
                  }`}
                >
                  {stage2SyncableFields.length > 0 && stage2SyncedCount === stage2SyncableFields.length
                    ? 'Synced'
                    : !stage2Verified
                      ? 'Locked'
                      : stage2SyncableFields.length === 0
                        ? 'No content yet'
                        : 'Ready'}
                </span>
              </div>
              <div className="font-display kpi-numeral mt-1 text-xl sm:text-2xl font-bold text-[#F8F9FC] tabular-nums">
                {stage2SyncedCount}/{stage2SyncableFields.length}
                <span className="ml-1.5 font-sans text-[11px] font-medium text-[#A1A1AA]">synced</span>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#8B5CF6]/20 pt-2 text-[11px]">
            <span className="font-semibold text-[#F8F9FC]">
              {stage1SyncableFields.length + stage2SyncableFields.length === 0
                ? 'Awaiting debrief or verified notes before syncing to CRM'
                : totalPendingCount === 0
                  ? 'All ready CRM entries synced cleanly'
                  : `${totalPendingCount} ${totalPendingCount === 1 ? 'entry' : 'entries'} waiting for your approval click`}
            </span>
            <span
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                stage1SyncableFields.length + stage2SyncableFields.length === 0
                  ? 'border-white/20 bg-white/10 text-[#A1A1AA]'
                  : totalPendingCount === 0
                    ? 'border-[#48B485]/40 bg-[#12804A]/55 text-[#E7F8EE]'
                    : 'border-[#8B5CF6]/45 bg-[#8B5CF6]/22 text-[#C4B5FD]'
              }`}
            >
              {totalPendingCount === 0 &&
              stage1SyncableFields.length + stage2SyncableFields.length > 0 ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Send className="h-3 w-3" />
              )}
            </span>
          </div>
        </div>

        {/* Account-First Anchor + Opportunity / Deal Linker Bar */}
        <div className="relative mt-2.5 space-y-1.5 rounded-xl border border-[#8B5CF6]/25 bg-[#111827]/55 px-3 py-2.5 backdrop-blur-md">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA]">
              <Database className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
              <span className="font-bold text-[#F8F9FC]">Account Record:</span>
              <code className="rounded-md border border-[#8B5CF6]/35 bg-[#191626]/80 px-2 py-0.5 text-[11px] font-semibold text-[#C4B5FD]">
                {account.domain}
              </code>
            </div>

            <div className="flex w-full items-center gap-1.5 lg:w-auto lg:shrink-0">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
              <input
                value={dealIdInput}
                onChange={(e) => setDealIdInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAttachDeal();
                  }
                }}
                placeholder="Attach Opportunity / Deal ID (Optional)"
                className="min-w-0 flex-1 rounded-[10px] border border-[#8B5CF6]/28 bg-[#191626]/75 px-2.5 py-1.5 text-xs text-[#F8F9FC] placeholder:text-[#A1A1AA]/65 outline-none focus:border-[#C4B5FD] lg:w-64 lg:flex-none"
              />
              <button
                type="button"
                onClick={handleAttachDeal}
                className="btn-champagne compact-pill shrink-0 rounded-[10px] px-3 py-1.5 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {account.hubspotDealId ? 'Update Deal' : 'Link Deal'}
              </button>
            </div>
          </div>
          <p className="text-[11px] text-[#A1A1AA]">
            Account-first: synced to the CRM Account record today — attach an Opportunity / Deal ID whenever one opens with zero rework.
          </p>
        </div>
      </div>

      {/* HubSpot Sync Error / Not Connected Banner */}
      {syncError && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#F59E0B]/45 bg-[#FFFBEB] px-4 py-2.5 text-xs font-semibold text-[#92400E]">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#D97706]" />
            <span>{syncError}</span>
          </div>
          {onOpenConnections && (
            <button
              type="button"
              onClick={onOpenConnections}
              className="rounded-lg bg-[#D97706] hover:bg-[#B45309] px-3 py-1 text-[11px] font-semibold text-white cursor-pointer"
            >
              Connect HubSpot
            </button>
          )}
        </div>
      )}

      {/* Sovereign Emerald Confirmation Banner */}
      {toast && (
        <div
          className={`flex flex-wrap items-center gap-2.5 rounded-xl px-4 py-2.5 text-xs font-semibold ${SURFACE_EMERALD_BANNER}`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#12804A]" />
          <span className="rounded-md bg-[#12804A] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#F8F9FC]">
            CRM Synced
          </span>
          <span className="flex-1">{toast}</span>
        </div>
      )}

      {/* Side-by-Side Stage 1 & Stage 2 Cards */}
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        {renderStageColumn(
          'Seller-owned notes',
          'Stage 1 · Your Notes (Rep Says)',
          'Logs your pre-call brief and debrief notes as seller-owned CRM entries.',
          1,
          stage1Fields
        )}

        {renderStageColumn(
          'Buyer-verified',
          'Stage 2 · Buyer-Verified Evidence',
          'Writes confirmed priorities and qualification letters only after written buyer verification.',
          2,
          stage2Fields
        )}
      </div>

      {/* Bottom Deal Flow Navigation Bar */}
      {(onPrevStage || onBackToAccounts) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#ECEEF4] pt-4">
          {onPrevStage ? (
            <button
              type="button"
              onClick={onPrevStage}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#4B5563] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Qualify Deal
            </button>
          ) : (
            <span />
          )}
          {onBackToAccounts && (
            <button
              type="button"
              onClick={onBackToAccounts}
              className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2.5 text-xs font-semibold cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5" /> Done · Back to Portfolio
            </button>
          )}
        </div>
      )}
    </div>
  );
}
