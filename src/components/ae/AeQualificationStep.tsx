import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Copy,
  FileCheck2,
  HelpCircle,
  Info,
  Mail,
  Pencil,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import {
  AccountRecord,
  FrameworkKey,
  MeddpiccLetter,
  QualificationStatus,
} from '../../types/whyline';
import {
  CHAMPION_LADDER_GUIDANCE,
  DisplayQualificationStatus,
  EVIDENCE_STATUSES,
  FRAMEWORK_LABELS,
  FrameworkViewItem,
  MEDDPICC_PLAIN_NAMES,
  mapQualificationToFramework,
  normalizeDisplayStatus,
} from '../../services/frameworkMapper';
import {
  EDITORIAL_WHEEL_COLORS,
  QualificationWheel,
  STATUS_PLAIN_ENGLISH,
} from './QualificationWheel';
import { GlassModal, StatusPill } from '../shared/UiPrimitives';
import { formatQualificationStrip, upsertCrmField } from '../../utils/crmFields';
import { extractScheduledMeetingDate } from '../../services/dealIntelligence/briefBuilder';

export interface CustomCriterionItem {
  code: string;
  name: string;
  definition: string;
}

interface AeQualificationStepProps {
  account: AccountRecord;
  framework: FrameworkKey;
  customCriteria?: CustomCriterionItem[];
  customFrameworkName?: string;
  onChangeFramework: (fw: FrameworkKey) => void;
  onSaveCustomCriteria?: (criteria: CustomCriterionItem[], name?: string) => void;
  onUpdateAccount: (updater: (acc: AccountRecord) => AccountRecord) => void;
  onNextStep: () => void;
}

const DEFAULT_CUSTOM_CRITERIA_LIST: CustomCriterionItem[] = [
  { code: 'P1', name: 'Executive Priority', definition: 'Board or C-level priority confirmed in writing.' },
  { code: 'R1', name: 'Residency & InfoSec', definition: 'In-country data residency and security sign-off criteria.' },
  { code: 'B1', name: 'Budget Envelope', definition: 'Approved programme budget envelope and named sponsor.' },
  { code: 'T1', name: 'Go-Live Window', definition: 'Agreed dates from technical validation to production.' },
];

const MEDDPICC_MAP_ORDER: MeddpiccLetter[] = ['I', 'D1', 'M', 'E', 'D2', 'P', 'C1', 'C2'];

function formatCustomCriteriaLines(list: CustomCriterionItem[]): string {
  return list.map((c) => `${c.code}: ${c.name} - ${c.definition}`).join('\n');
}

function parseCustomCriteriaLines(raw: string): CustomCriterionItem[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^code\s*,/i.test(l));

  return lines.slice(0, 8).map((line, idx) => {
    // Support CSV format: code, name, definition
    if (line.includes(',') && !line.includes(':')) {
      const parts = line.split(',').map((p) => p.trim().replace(/^"|"$/g, ''));
      if (parts.length >= 2) {
        return {
          code: (parts[0] || `G${idx + 1}`).slice(0, 4).toUpperCase(),
          name: parts[1] || `Criterion ${idx + 1}`,
          definition: parts.slice(2).join(', ') || `Custom qualification gate ${idx + 1}.`,
        };
      }
    }

    // Support "P1: Executive Priority - Board mandate confirmed in writing"
    const colonMatch = line.match(/^([A-Za-z0-9]{1,4})\s*:\s*(.+)$/);
    const code = colonMatch ? colonMatch[1].toUpperCase() : `G${idx + 1}`;
    const rest = colonMatch ? colonMatch[2].trim() : line;

    const dashParts = rest.split(/\s+[-–—]\s+/);
    if (dashParts.length >= 2) {
      return {
        code,
        name: dashParts[0].trim(),
        definition: dashParts.slice(1).join(' - ').trim(),
      };
    }

    return {
      code,
      name: rest.slice(0, 48),
      definition: `Custom buyer-verified criterion (${rest}).`,
    };
  });
}

const ALL_STATUSES: readonly DisplayQualificationStatus[] = EVIDENCE_STATUSES;

const PROOF_STEP_INDEX: Record<DisplayQualificationStatus, number> = {
  Unknown: 0,
  Hypothesis: 1,
  'Buyer stated': 2,
  Confirmed: 3,
};

const RAW_FINANCIAL_FIGURE_RE =
  /\b(revenue|revenues|net\s+income|net\s+profit|earnings|ebitda|ebit|operating\s+income|gross\s+profit|turnover|market\s+cap|fy\s*\d{2,4}|q[1-4]\s*\d{2,4}|full[- ]year\s+results|annual\s+results|quarterly\s+results|financial\s+results|sar|aed|qar|usd|eur|gbp|billion|million|bn|mn)\b|\$\s*\d|\b\d+(?:\.\d+)?\s*(?:b|m|bn|mn)\b/i;

const BUYER_PROBLEM_SIGNAL_RE =
  /\b(pain|problem|problems|bottleneck|bottlenecks|friction|gap|gaps|risk|risks|manual|delay|delays|delayed|lag|stall|stalls|stalled|slow|cost\s+of\s+inaction|burn|burns|burning|waste|wasted|backlog|overload|shortage|breach|audit\s+finding|non[- ]compliance|compliance\s+gap|fragmented|silo|siloed|rework|downtime|outage|churn|attrition|freeze|blocker|struggl\w*|challeng\w*|pressure|inefficien\w*|error|errors|overrun|overruns|failing|breaks|diverts|legacy|debt|exposure|vulnerabilit\w*)\b/i;

const PLACEHOLDER_EVIDENCE_RE =
  /^(none\.?|not\s+yet\s+discussed\.?|not\s+discussed\.?|unknown\.?|tbd\.?|n\/a\.?)$/i;

const FALLBACK_FINANCIAL_PAIN_PROMPT =
  'Public financial results noted — validate the specific operational pain in discovery.';

function stripCitationMarkers(text: string): string {
  return text.replace(/\s*\[\d+\]/g, '').replace(/\s+/g, ' ').trim();
}

function looksLikeRawFinancialFigure(text: string | undefined): boolean {
  const cleaned = (text || '').trim();
  if (!cleaned) return false;
  return RAW_FINANCIAL_FIGURE_RE.test(cleaned) && !BUYER_PROBLEM_SIGNAL_RE.test(cleaned);
}

function isSubstantivePainCandidate(text: string | undefined): boolean {
  const cleaned = stripCitationMarkers(text || '');
  if (cleaned.length < 16) return false;
  if (PLACEHOLDER_EVIDENCE_RE.test(cleaned)) return false;
  return !looksLikeRawFinancialFigure(cleaned);
}

function resolveBuyerPainEvidence(
  account: AccountRecord,
  rawEvidence: string,
  rawSource: string
): { evidence: string; source: string } {
  if (!looksLikeRawFinancialFigure(rawEvidence)) {
    return { evidence: rawEvidence, source: rawSource };
  }

  const cleanFallbackSource =
    rawSource && !PLACEHOLDER_EVIDENCE_RE.test(rawSource.trim()) ? rawSource : 'Pre-call brief';

  // 1. Pre-call brief Qualification Evidence table (matching Pain)
  const painRow = account.brief.qualificationEvidence?.find((row) =>
    /pain|problem/i.test(row.element)
  );
  if (painRow && isSubstantivePainCandidate(painRow.whereItStands)) {
    return {
      evidence: stripCitationMarkers(painRow.whereItStands),
      source: painRow.sourceName || cleanFallbackSource,
    };
  }

  // 2. Strategy-to-Question Mapping (likelyProblem)
  const mappingPain = account.brief.mappingRows?.find((row) =>
    isSubstantivePainCandidate(row.likelyProblem)
  );
  if (mappingPain) {
    return {
      evidence: stripCitationMarkers(mappingPain.likelyProblem),
      source: cleanFallbackSource,
    };
  }

  // 3. Brief executive summary / 60-second card / point of view (only when expressing an operational problem)
  const briefExtended = account.brief as typeof account.brief & { executiveSummary?: string };
  const cardExtended = account.brief.sixtySecondCard as typeof account.brief.sixtySecondCard & {
    whatYouShouldSay?: string;
  };
  const narrativeCandidates: Array<{ text?: string; source: string }> = [
    { text: briefExtended.executiveSummary, source: cleanFallbackSource },
    {
      text: cardExtended.whatYouShouldSay,
      source: account.brief.sixtySecondCard.whyNowSource || cleanFallbackSource,
    },
    { text: account.brief.pointOfView?.thesis, source: cleanFallbackSource },
    {
      text: account.brief.sixtySecondCard.yourView,
      source: account.brief.sixtySecondCard.whyNowSource || cleanFallbackSource,
    },
    {
      text: account.brief.sixtySecondCard.whyNow,
      source: account.brief.sixtySecondCard.whyNowSource || cleanFallbackSource,
    },
  ];

  for (const candidate of narrativeCandidates) {
    if (
      candidate.text &&
      isSubstantivePainCandidate(candidate.text) &&
      BUYER_PROBLEM_SIGNAL_RE.test(candidate.text)
    ) {
      return {
        evidence: stripCitationMarkers(candidate.text),
        source: candidate.source,
      };
    }
  }

  // 4. Honest discovery prompt preserving the public source
  return {
    evidence: FALLBACK_FINANCIAL_PAIN_PROMPT,
    source:
      rawSource && !PLACEHOLDER_EVIDENCE_RE.test(rawSource.trim())
        ? rawSource
        : 'Public financial results',
  };
}

const SURFACE_EMERALD =
  'border border-[#12804A]/25 bg-[#E7F8EE]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.94),0_10px_24px_-14px_rgba(18,128,74,0.12)] backdrop-blur-xl';

const SURFACE_CHAMPAGNE =
  'border border-[#8B5CF6]/30 bg-[#F3EFFE]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.94),0_10px_24px_-14px_rgba(17,15,24,0.10)] backdrop-blur-xl';

const SURFACE_GOLD_SILK =
  'border border-[#8B5CF6]/28 bg-[#F3EFFE]/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.92),0_10px_24px_-14px_rgba(17,15,24,0.08)] backdrop-blur-xl';

const SURFACE_VENETIAN_RISK =
  'border border-[#8C2434]/22 bg-[#FAF0F1]/88 shadow-[inset_0_1px_0_rgba(255,255,255,0.92),0_10px_24px_-14px_rgba(140,36,52,0.10)] backdrop-blur-xl';

const LUXURY_STATUS_ACTIVE_STYLES: Record<DisplayQualificationStatus, string> = {
  Confirmed: 'bg-[#E7F8EE] text-[#12804A] border-[#12804A]/35',
  'Buyer stated': 'bg-[#FEF5DF] text-[#986108] border-[#D97706]/40',
  Hypothesis: 'bg-[#F3EFFE] text-[#6D28D9] border-[#6D28D9]/35',
  Unknown: 'bg-[#F3F4F6] text-[#4B5563] border-[#A1A1AA]',
};

/**
 * AE / BD Stage 3: Qualify Deal (Qualification Wheel & Evidence Rows)
 * ------------------------------------------------------------------
 * Behaviour 6: Exact 4 statuses; ONLY a seller click moves a status; Tone & silence never count.
 * Behaviour 7: Framework is a setting, not a rebuild (MEDDPICC stored underneath).
 * Behaviour 8: NO single score or "deal health %". Every letter shown explicitly.
 */
export function AeQualificationStep({
  account,
  framework,
  customCriteria,
  customFrameworkName,
  onChangeFramework,
  onSaveCustomCriteria,
  onUpdateAccount,
  onNextStep,
}: AeQualificationStepProps) {
  const [localCustomCriteria, setLocalCustomCriteria] = useState<CustomCriterionItem[]>(
    customCriteria && customCriteria.length > 0 ? customCriteria : DEFAULT_CUSTOM_CRITERIA_LIST
  );
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customNameInput, setCustomNameInput] = useState(
    customFrameworkName || 'Custom Qualification Gate'
  );
  const [customTextInput, setCustomTextInput] = useState(() =>
    formatCustomCriteriaLines(
      customCriteria && customCriteria.length > 0 ? customCriteria : DEFAULT_CUSTOM_CRITERIA_LIST
    )
  );
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);

  useEffect(() => {
    if (customCriteria && customCriteria.length > 0) {
      setLocalCustomCriteria(customCriteria);
    }
  }, [customCriteria]);

  const effectiveCustomCriteria =
    customCriteria && customCriteria.length > 0 ? customCriteria : localCustomCriteria;
  const activeFrameworkLabel =
    framework === 'CUSTOM' && customFrameworkName
      ? customFrameworkName
      : FRAMEWORK_LABELS[framework];

  const rawItems = mapQualificationToFramework(
    account.qualification.letters,
    framework,
    effectiveCustomCriteria
  );
  const items: FrameworkViewItem[] = rawItems.map((item) => {
    const normalizedStatus = normalizeDisplayStatus(item.status);
    if (item.primaryLetter === 'I') {
      const resolvedPain = resolveBuyerPainEvidence(account, item.evidence, item.evidenceSource);
      return {
        ...item,
        status: normalizedStatus,
        evidence: resolvedPain.evidence,
        evidenceSource: resolvedPain.source,
      };
    }
    return {
      ...item,
      status: normalizedStatus,
    };
  });
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [expandAll, setExpandAll] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [mobileLegendOpen, setMobileLegendOpen] = useState(false);
  const [pocOpen, setPocOpen] = useState(false);
  const [pocTab, setPocTab] = useState<'plan' | 'bg'>('plan');
  const [pocCopied, setPocCopied] = useState(false);

  // Keep wheel & active row cleanly synced whenever framework view or custom criteria changes
  useEffect(() => {
    const validKeys = items.map((i) => `${i.displayCode}-${i.displayName}`);
    if (activeKey && !validKeys.includes(activeKey)) {
      setActiveKey(null);
    }
  }, [framework, effectiveCustomCriteria]);

  const openCustomFrameworkModal = () => {
    setCustomTextInput(formatCustomCriteriaLines(effectiveCustomCriteria));
    setCustomNameInput(customFrameworkName || 'Custom Qualification Gate');
    setUploadedFileName(null);
    setCustomModalOpen(true);
  };

  const parsedCustomPreview = parseCustomCriteriaLines(customTextInput);

  const handleApplyCustomFramework = () => {
    const nextCriteria =
      parsedCustomPreview.length > 0 ? parsedCustomPreview : DEFAULT_CUSTOM_CRITERIA_LIST;
    setLocalCustomCriteria(nextCriteria);
    onSaveCustomCriteria?.(nextCriteria, customNameInput.trim() || 'Custom Qualification Gate');
    onChangeFramework('CUSTOM');
    setCustomModalOpen(false);
  };

  const handleSellerStatusClick = (lettersToUpdate: MeddpiccLetter[], nextStatus: QualificationStatus) => {
    const today = new Date().toISOString().slice(0, 10);
    onUpdateAccount((acc) => {
      const updatedLetters = { ...acc.qualification.letters };
      for (const l of lettersToUpdate) {
        updatedLetters[l] = {
          ...updatedLetters[l],
          status: nextStatus,
          lastUpdatedBy: 'Seller click',
          lastUpdatedAt: today,
        };
      }

      const stripSummary = formatQualificationStrip(updatedLetters);

      return {
        ...acc,
        qualification: {
          ...acc.qualification,
          letters: updatedLetters,
        },
        crmFields: upsertCrmField(acc.crmFields, acc.id, 'qualification_letters', stripSummary),
      };
    });
  };

  // Evidence-based commit verdict (strictly criterion-backed — NEVER a single %; requires written Confirmed)
  const l = account.qualification.letters;
  const COMMIT_CRITERION_LABELS: Record<'M' | 'E' | 'I' | 'C1', string> = {
    M: 'Metrics',
    E: 'Economic Buyer',
    I: 'Identify Pain',
    C1: 'Champion',
  };
  const missingForCommit = (['M', 'E', 'I', 'C1'] as const).filter(
    (k) => normalizeDisplayStatus(l[k]?.status) !== 'Confirmed'
  );
  const missingChampion = missingForCommit.includes('C1');
  const commitVerdict =
    missingForCommit.length === 0
      ? 'Evidence-backed for Commit'
      : `Not ready for Commit — missing written confirmation on ${missingForCommit.map((k) => COMMIT_CRITERION_LABELS[k]).join(', ')}`;

  const handleSelectWheel = (item: FrameworkViewItem) => {
    const key = `${item.displayCode}-${item.displayName}`;
    setActiveKey(key);
    setTimeout(() => {
      const el = document.getElementById(`qual-row-${key}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 40);
  };

  return (
    <div className="space-y-4">
      {/* Header & Single-Row Framework Switcher (Behaviour 7) */}
      <div className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <span className="eyebrow-rule">STAGE 3 · QUALIFY DEAL</span>
            <h2 className="font-display mt-1 text-2xl sm:text-[32px] font-bold leading-tight text-[#111827] break-words">
              {account.qualification.dealName}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
              Click any wedge or row to review buyer evidence and update status.
            </p>
          </div>

          <div className="flex min-w-0 max-w-full flex-col gap-2 lg:items-end">
            <div className="glass-pill flex max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto no-scrollbar whitespace-nowrap rounded-xl p-1">
              {(['MEDDPICC', 'BANT', 'SPICED', 'NONE', 'CUSTOM'] as FrameworkKey[]).map((fw) => (
                <button
                  key={fw}
                  type="button"
                  onClick={() => {
                    onChangeFramework(fw);
                    if (fw === 'CUSTOM' && (!customCriteria || customCriteria.length === 0)) {
                      openCustomFrameworkModal();
                    }
                  }}
                  className={`compact-pill shrink-0 whitespace-nowrap rounded-[9px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold transition cursor-pointer ${
                    framework === fw
                      ? 'btn-claret'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {FRAMEWORK_LABELS[fw]}
                </button>
              ))}
            </div>

            {framework === 'CUSTOM' && (
              <button
                type="button"
                onClick={openCustomFrameworkModal}
                className="btn-parchment compact-pill inline-flex self-start lg:self-end items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#6D28D9] cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                Customize / Upload Framework
              </button>
            )}
          </div>
        </div>

        {/* Wheel + Commit Verdict + Quick Actions */}
        <div className="mt-4 grid items-stretch gap-4 border-t border-[#ECEEF4] pt-4 lg:grid-cols-12">
          <div className="glass-inset flex items-center justify-center overflow-hidden rounded-2xl border-[#8B5CF6]/28 p-4 sm:p-5 lg:col-span-5">
            <QualificationWheel items={items} activeCode={activeKey} onSelect={handleSelectWheel} />
          </div>

          <div className="flex flex-col justify-between gap-3 lg:col-span-7">
            <div className="space-y-3">
              {/* Commit Verdict */}
              <div
                className={`rounded-2xl p-4 sm:p-5 ${
                  missingForCommit.length === 0
                    ? `${SURFACE_EMERALD} text-[#12804A]`
                    : `${SURFACE_CHAMPAGNE} text-[#6D28D9]`
                }`}
              >
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]">
                  {missingForCommit.length === 0 ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#19674B]" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-[#7C3AED]" />
                  )}
                  Commit Verdict
                </div>
                <p className="font-display mt-1.5 text-base sm:text-lg font-bold text-[#111827] break-words">
                  {commitVerdict}
                </p>
                {missingChampion && (
                  <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">
                    <strong className="text-[#111827]">Champion check:</strong> {CHAMPION_LADDER_GUIDANCE}
                  </p>
                )}
                <p className="mt-1.5 text-xs text-[#4B5563]">
                  Deal value:{' '}
                  <strong className="text-[#111827]">
                    {account.qualification.dealValueUsd > 0
                      ? `$${account.qualification.dealValueUsd.toLocaleString()}`
                      : 'Not set'}
                  </strong>{' '}
                  · Target <strong className="text-[#111827]">{account.qualification.targetCloseQuarter || 'Not set'}</strong> · Owner:{' '}
                  {account.qualification.ownerName}
                </p>
              </div>

              {/* Collapsible "No Happy Ears" Rules */}
              <div className="glass-inset overflow-hidden rounded-2xl border-[#8B5CF6]/28">
                <button
                  type="button"
                  onClick={() => setRulesOpen((v) => !v)}
                  aria-expanded={rulesOpen}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-white/40 cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#191626]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                    <span className="truncate">&ldquo;No Happy Ears&rdquo; Evidence Rules</span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#6D28D9]">
                    {rulesOpen ? 'Hide' : '3 rules'}
                    {rulesOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </span>
                </button>
                {rulesOpen && (
                  <ul className="animate-accordion space-y-1.5 border-t border-[#ECEEF4] px-4 pb-3.5 pt-2.5 text-xs text-[#4B5563]">
                    <li>• Only an explicit click by the seller changes a status — never auto-promoted.</li>
                    <li>• Buyer tone, enthusiasm, and unanswered recap points never count as confirmation.</li>
                    <li>• Any buyer correction on numbers or scope drops that criterion back to <strong className="text-[#111827]">Buyer stated</strong>.</li>
                  </ul>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPocOpen(true)}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
              >
                <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" /> Presales Handover Pack
              </button>
              <button
                type="button"
                onClick={onNextStep}
                className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Next: Sync CRM <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Plain-English Status Key — 1-Row Glossy Bar on Desktop, Collapsible on Mobile */}
        <div className="mt-4 border-t border-[#ECEEF4] pt-3.5">
          {/* Desktop: Always visible 1-row glossy status key */}
          <div className="desktop-only-view">
            <div className="glass-inset grid grid-cols-4 gap-2 rounded-xl px-3 py-2.5">
              {ALL_STATUSES.map((st, idx) => (
                <div
                  key={st}
                  className={`flex min-w-0 items-center gap-2 ${
                    idx > 0 ? 'border-l border-[#ECEEF4]/90 pl-2.5' : ''
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-[3px] ring-1 ring-black/10"
                    style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[st] }}
                  />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-[11px] font-bold text-[#111827]">{st}</div>
                    <div className="truncate text-[10.5px] font-medium text-[#4B5563]">
                      {STATUS_PLAIN_ENGLISH[st]}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Mobile: Collapsible status key */}
          <div className="mobile-only-view">
            <div className="glass-inset overflow-hidden rounded-xl">
              <button
                type="button"
                onClick={() => setMobileLegendOpen((v) => !v)}
                aria-expanded={mobileLegendOpen}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    {ALL_STATUSES.map((st) => (
                      <span
                        key={st}
                        className="h-2 w-2 rounded-[2px]"
                        style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[st] }}
                      />
                    ))}
                  </div>
                  <span className="text-[11px] font-bold text-[#111827]">
                    Status Key · Plain English
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D28D9]">
                  {mobileLegendOpen ? 'Hide' : '4 levels'}
                  {mobileLegendOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>
              {mobileLegendOpen && (
                <div className="animate-accordion space-y-1.5 border-t border-[#ECEEF4] px-3.5 py-2.5">
                  {ALL_STATUSES.map((st) => (
                    <div key={st} className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-2 font-bold text-[#111827]">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-[3px] ring-1 ring-black/10"
                          style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[st] }}
                        />
                        {st}
                      </span>
                      <span className="text-[11px] font-medium text-[#4B5563]">
                        {STATUS_PLAIN_ENGLISH[st]}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Evidence Rows Section Header + Expand All Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h3 className="font-display text-lg font-bold text-[#111827]">
            {activeFrameworkLabel} Criteria ({items.length})
          </h3>
          <p className="text-[11px] text-[#6B7280]">
            Click any dot for a 1-click status update, or open a row to review buyer evidence and closing questions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpandAll((prev) => !prev)}
          className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold text-[#111827] cursor-pointer"
        >
          <ChevronsUpDown className="h-3.5 w-3.5 text-[#6D28D9]" />
          {expandAll ? 'Collapse to active' : 'Expand all'}
        </button>
      </div>

      {/* Collapsible Per-Letter Evidence Accordions with 1-Click Quick Status Control */}
      <div className="space-y-2.5">
        {items.map((item) => {
          const rowKey = `${item.displayCode}-${item.displayName}`;
          const displayStatus = normalizeDisplayStatus(item.status);
          const isSelected = activeKey === rowKey;
          const isExpanded = expandAll || isSelected;
          const proofStep = PROOF_STEP_INDEX[displayStatus];
          const nextStatus = proofStep < ALL_STATUSES.length - 1 ? ALL_STATUSES[proofStep + 1] : null;
          const badgeTextClass = displayStatus === 'Unknown' ? 'text-[#191626]' : 'text-[#F8F9FC]';

          if (!isExpanded) {
            return (
              <div
                key={rowKey}
                id={`qual-row-${rowKey}`}
                role="button"
                tabIndex={0}
                aria-expanded={false}
                onClick={() => setActiveKey(rowKey)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveKey(rowKey);
                  }
                }}
                className="glass-card scroll-mt-24 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 transition hover:border-[#8B5CF6]/45 cursor-pointer"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold shadow-xs ${badgeTextClass}`}
                    style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[displayStatus] }}
                  >
                    {item.displayCode}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="shrink-0 text-xs sm:text-sm font-bold text-[#111827]">
                        {item.displayName}
                      </span>
                      <span className="desktop-only-view min-w-0 flex-1 truncate text-xs text-[#6B7280]">
                        {item.evidence}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span title={`${displayStatus} — ${STATUS_PLAIN_ENGLISH[displayStatus]}`}>
                    <StatusPill status={displayStatus} compact />
                  </span>

                  {/* Desktop 1-Click Interactive 4-Dot Status Progression + Quick Advance */}
                  <div
                    className="desktop-only-view items-center gap-1.5 md:flex"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div
                      className="flex items-center gap-0.5 rounded-full border border-[#ECEEF4] bg-[#F3EFFE]/90 px-1.5 py-1 shadow-[inset_0_1px_1px_rgba(255,255,255,0.85)]"
                      role="group"
                      aria-label={`Quick status for ${item.displayName}`}
                    >
                      {ALL_STATUSES.map((st, idx) => {
                        const isCurrent = displayStatus === st;
                        const isFilled = idx <= proofStep;
                        return (
                          <button
                            key={st}
                            type="button"
                            title={`Set to ${st} (${STATUS_PLAIN_ENGLISH[st]})`}
                            aria-label={`Set ${item.displayName} to ${st} — ${STATUS_PLAIN_ENGLISH[st]}`}
                            aria-pressed={isCurrent}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSellerStatusClick(item.mappedLetters, st);
                            }}
                            className="group relative flex h-5 w-5 items-center justify-center rounded-full transition hover:bg-white/80 cursor-pointer"
                          >
                            <span
                              className={`block rounded-full transition-transform group-hover:scale-125 ${
                                isCurrent
                                  ? 'h-3 w-3 ring-2 ring-offset-1 ring-[#111827]/35'
                                  : isFilled
                                    ? 'h-2.5 w-2.5'
                                    : 'h-2 w-2'
                              }`}
                              style={{
                                backgroundColor: isFilled
                                  ? EDITORIAL_WHEEL_COLORS[displayStatus]
                                  : '#ECEEF4',
                              }}
                            />
                          </button>
                        );
                      })}
                    </div>

                    {nextStatus ? (
                      <button
                        type="button"
                        title={`Advance to ${nextStatus} (${STATUS_PLAIN_ENGLISH[nextStatus]})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSellerStatusClick(item.mappedLetters, nextStatus);
                        }}
                        className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-semibold text-[#6D28D9] hover:border-[#8B5CF6]/50 cursor-pointer whitespace-nowrap"
                      >
                        Next <ArrowRight className="h-3 w-3" />
                      </button>
                    ) : (
                      <span
                        title="Confirmed — Verified in writing"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </div>

                  <ChevronDown className="h-4 w-4 text-[#6B7280]" />
                </div>
              </div>
            );
          }

          return (
            <div
              key={rowKey}
              id={`qual-row-${rowKey}`}
              className={`glass-card animate-glass-in scroll-mt-24 rounded-2xl p-3.5 sm:p-5 transition ${
                isSelected ? 'ring-1 ring-[#8B5CF6]/45 border-[#8B5CF6]/40' : ''
              }`}
            >
              <div
                role="button"
                tabIndex={0}
                aria-expanded={true}
                onClick={() => {
                  if (!expandAll) {
                    setActiveKey((prev) => (prev === rowKey ? null : rowKey));
                  } else {
                    setActiveKey(rowKey);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!expandAll) {
                      setActiveKey((prev) => (prev === rowKey ? null : rowKey));
                    } else {
                      setActiveKey(rowKey);
                    }
                  }
                }}
                className="flex flex-wrap items-start justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold shadow-sm ${badgeTextClass}`}
                    style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[displayStatus] }}
                  >
                    {item.displayCode}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-lg font-bold text-[#111827]">{item.displayName}</h3>
                      <span
                        title={item.definition}
                        className="inline-flex cursor-help items-center gap-1 rounded-md border border-[#ECEEF4] bg-[#F3EFFE] px-2 py-0.5 text-[11px] font-medium text-[#4B5563]"
                      >
                        <Info className="h-3 w-3" /> Definition
                      </span>
                      <StatusPill status={displayStatus} compact />
                      <span className="text-[11px] font-medium text-[#6B7280]">
                        ({STATUS_PLAIN_ENGLISH[displayStatus]})
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#4B5563]">{item.definition}</p>
                  </div>
                </div>

                {/* Interactive 4-segment Proof Bar + Collapse Chevron */}
                <div className="flex items-center gap-3">
                  <div
                    className="flex flex-col items-end gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                      Proof Level
                    </span>
                    <div className="flex items-center gap-1">
                      {ALL_STATUSES.map((st, idx) => (
                        <button
                          key={st}
                          type="button"
                          title={`Set to ${st} (${STATUS_PLAIN_ENGLISH[st]})`}
                          aria-label={`Set ${item.displayName} to ${st}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSellerStatusClick(item.mappedLetters, st);
                          }}
                          className="h-2.5 w-6 rounded-sm transition hover:opacity-85 cursor-pointer"
                          style={{
                            backgroundColor:
                              idx <= proofStep ? EDITORIAL_WHEEL_COLORS[displayStatus] : '#ECEEF4',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  {!expandAll && (
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#8B5CF6]/30 bg-[#F3EFFE] text-[#6D28D9]">
                      <ChevronUp className="h-4 w-4" />
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <div className="glass-inset rounded-xl p-3.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#4B5563]">
                    Buyer Evidence ({item.evidenceSource})
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#111827]">{item.evidence}</p>
                </div>
                <div className="glass-inset rounded-xl p-3.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
                    What is Missing
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#4B5563]">{item.whatIsMissing}</p>
                </div>
                <div className={`rounded-xl p-3.5 ${SURFACE_GOLD_SILK}`}>
                  <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
                    <HelpCircle className="h-3 w-3 text-[#7C3AED]" /> Closing Question
                  </div>
                  <p className="mt-1.5 text-xs font-medium leading-relaxed text-[#111827]">
                    &ldquo;{item.closingQuestion}&rdquo;
                  </p>
                </div>
              </div>

              {/* Explicit Seller-Click Status Controls with Plain-English Sub-Hints (Behaviour 6) */}
              <div className="mt-4 space-y-2 border-t border-[#ECEEF4] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#4B5563]">
                    Update status (seller click only):
                  </span>
                  <span className="text-[10.5px] text-[#6B7280]">
                    Last updated by {item.lastUpdatedBy} · {item.lastUpdatedAt}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {ALL_STATUSES.map((st) => {
                    const active = displayStatus === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        title={`${st} — ${STATUS_PLAIN_ENGLISH[st]}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSellerStatusClick(item.mappedLetters, st);
                        }}
                        className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                          active
                            ? `${LUXURY_STATUS_ACTIVE_STYLES[st]} ring-1 ring-inset ring-current/35 shadow-xs`
                            : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#4B5563] hover:border-[#8B5CF6]/45 hover:bg-white'
                        }`}
                      >
                        <span className="flex w-full items-center justify-between gap-1 text-[11px] font-bold leading-tight">
                          <span className="inline-flex items-center gap-1.5 truncate">
                            <span
                              className="h-2 w-2 shrink-0 rounded-[2px] ring-1 ring-black/10"
                              style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[st] }}
                            />
                            <span className="truncate">{st}</span>
                          </span>
                          {active && <Check className="h-3 w-3 shrink-0" />}
                        </span>
                        <span
                          className={`mt-0.5 pl-3.5 text-[10px] font-medium leading-tight ${
                            active ? 'opacity-90' : 'text-[#6B7280]'
                          }`}
                        >
                          {STATUS_PLAIN_ENGLISH[st]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Stage Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#ECEEF4] pt-4">
        <button
          type="button"
          onClick={() => setPocOpen(true)}
          className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
        >
          <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" /> Presales Handover Pack
        </button>
        <button
          type="button"
          onClick={onNextStep}
          className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
        >
          Next: Sync CRM <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* Edit / Upload Custom Framework Modal (Behaviour 7) */}
      <GlassModal
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        title="Customize / Upload Qualification Framework"
        subtitle="Paste your team’s criteria or upload a .txt / .csv file. WhyLine maps each row cleanly over the same underlying MEDDPICC evidence record."
      >
        <div className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-bold text-[#191626]">Framework Name</label>
            <input
              value={customNameInput}
              onChange={(e) => setCustomNameInput(e.target.value)}
              placeholder="e.g. GCC Enterprise Pilot Gate"
              className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3.5 py-2 text-xs text-[#111827] outline-none focus:border-[#8B5CF6]/70"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="font-bold text-[#191626]">
              Criteria Lines (one per line: <code className="rounded bg-[#F3EFFE] px-1.5 py-0.5 font-mono text-[11px] text-[#6D28D9]">CODE: Name - Definition</code>)
            </label>
            <label className="btn-parchment inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] px-3 py-1 text-[11px] font-semibold text-[#111827]">
              <Upload className="h-3.5 w-3.5 text-[#7C3AED]" />
              {uploadedFileName ? `Loaded: ${uploadedFileName}` : 'Upload .txt / .csv'}
              <input
                type="file"
                accept=".txt,.csv,text/plain,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setUploadedFileName(file.name);
                  const reader = new FileReader();
                  reader.onload = () => {
                    const text = typeof reader.result === 'string' ? reader.result : '';
                    if (text.trim()) {
                      setCustomTextInput(text.trim());
                    }
                  };
                  reader.readAsText(file);
                }}
              />
            </label>
          </div>

          <textarea
            rows={6}
            value={customTextInput}
            onChange={(e) => setCustomTextInput(e.target.value)}
            placeholder={`P1: Executive Priority - Board mandate confirmed in writing\nR1: Residency & InfoSec - In-country hosting and InfoSec approval\nB1: Budget Envelope - Approved programme budget and named sponsor\nT1: Go-Live Window - Target production date agreed`}
            className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-3.5 font-mono text-xs leading-relaxed text-[#111827] outline-none focus:border-[#8B5CF6]/70 focus:ring-4 focus:ring-[#8B5CF6]/15"
          />

          <div className="glass-inset rounded-xl border-[#8B5CF6]/28 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                Live MEDDPICC Mapping Preview ({parsedCustomPreview.length} criteria)
              </span>
              <span className="text-[11px] text-[#6B7280]">Zero evidence lost when switching</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {parsedCustomPreview.map((c, idx) => (
                <span
                  key={`${c.code}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] px-2.5 py-1 text-[11px] font-semibold text-[#191626]"
                >
                  <span className="rounded bg-[#191626] px-1.5 py-0.5 text-[10px] font-bold text-[#C4B5FD]">
                    {c.code}
                  </span>
                  <span>{c.name}</span>
                  <span className="text-[10px] font-bold text-[#7C3AED]">
                    → {MEDDPICC_PLAIN_NAMES[MEDDPICC_MAP_ORDER[idx % MEDDPICC_MAP_ORDER.length]]}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCustomModalOpen(false)}
              className="btn-parchment rounded-[10px] px-4 py-2 text-xs font-semibold text-[#4B5563] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyCustomFramework}
              disabled={parsedCustomPreview.length === 0}
              className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" />
              Apply Custom Framework
            </button>
          </div>
        </div>
      </GlassModal>

      {/* Pre-POC / Presales Handover Pack Modal (4 Readiness Checks + Session Plan + Account Background) */}
      <GlassModal
        open={pocOpen}
        onClose={() => setPocOpen(false)}
        title={`Presales Handover Pack — ${account.name}`}
        subtitle="Built strictly from buyer-verified evidence. Four technical readiness checks are tracked below."
      >
        {(() => {
          const letters = account.qualification.letters;
          const painEvidence = resolveBuyerPainEvidence(
            account,
            letters.I.evidence,
            letters.I.evidenceSource
          );
          const painStatus = normalizeDisplayStatus(letters.I.status);
          const metricsStatus = normalizeDisplayStatus(letters.M.status);
          const ebStatus = normalizeDisplayStatus(letters.E.status);
          const paperStatus = normalizeDisplayStatus(letters.P.status);
          const checks = [
            { label: 'Priorities confirmed in writing', ok: painStatus === 'Confirmed' || metricsStatus === 'Confirmed' },
            { label: 'Session date agreed', ok: Boolean(extractScheduledMeetingDate(account.meetingDate)) },
            { label: 'Technical owner named', ok: Boolean(account.meetingPersona) },
            { label: 'Budget owner met', ok: ebStatus === 'Confirmed' || ebStatus === 'Buyer stated' },
          ];
          const met = checks.filter((c) => c.ok).length;
          const packText = `PRESALES PACK: ${account.name}\nReadiness: ${met}/4 checks met\n\nVERIFIED PAIN: ${painEvidence.evidence}\nMETRICS: ${letters.M.evidence}\nCRITERIA: ${letters.D1.evidence}\nOPEN GAPS: Economic Buyer (${ebStatus}), Paper Process (${paperStatus})`;

          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {checks.map((c) => (
                    <span
                      key={c.label}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
                        c.ok
                          ? 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
                          : 'border-[#8B5CF6]/35 bg-[#F3EFFE] text-[#6D28D9]'
                      }`}
                    >
                      {c.ok ? <Check className="h-3 w-3" /> : '!'} {c.label}
                    </span>
                  ))}
                </div>
                <span className="font-display text-sm font-bold text-[#111827] tabular-nums">{met} of 4 met</span>
              </div>

              <div className="glass-pill inline-flex rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setPocTab('plan')}
                  className={`rounded-[9px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                    pocTab === 'plan' ? 'btn-claret' : 'text-[#4B5563]'
                  }`}
                >
                  Session plan
                </button>
                <button
                  type="button"
                  onClick={() => setPocTab('bg')}
                  className={`rounded-[9px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                    pocTab === 'bg' ? 'btn-claret' : 'text-[#4B5563]'
                  }`}
                >
                  Account background
                </button>
              </div>

              {pocTab === 'plan' ? (
                <div className="space-y-2.5">
                  <div className={`rounded-xl p-3.5 ${SURFACE_EMERALD}`}>
                    <div className="font-bold text-[#12804A]">What the Buyer Stated / Confirmed</div>
                    <p className="mt-1 text-[#111827]">{painEvidence.evidence}</p>
                    <p className="mt-1 text-[#111827]">{letters.M.evidence}</p>
                  </div>
                  <div className="glass-inset rounded-xl p-3.5">
                    <div className="font-bold text-[#111827]">Your Job in the Technical Session</div>
                    <p className="mt-1 text-[#4B5563]">
                      Validate {letters.D1.evidence} without re-running first-meeting discovery.
                    </p>
                  </div>
                  <div className={`rounded-xl p-3.5 ${SURFACE_VENETIAN_RISK}`}>
                    <div className="font-bold text-[#8C2434]">Avoid &amp; Open Gaps</div>
                    <p className="mt-1 text-[#5C1A25]">
                      Economic Buyer: <strong>{ebStatus}</strong> · Paper Process: <strong>{paperStatus}</strong>. Do not reference any flagged sensitive signals (Do Not Mention).
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="glass-inset rounded-xl p-3.5">
                    <div className="font-bold text-[#111827]">Installed Base &amp; Residency</div>
                    <p className="mt-1 text-[#4B5563]">
                      {account.installedBase.join(' · ')} — {account.hqCity}, {account.region}.
                    </p>
                  </div>
                  <div className="glass-inset rounded-xl p-3.5">
                    <div className="font-bold text-[#111827]">Why Now Context</div>
                    <p className="mt-1 text-[#4B5563]">{account.brief.sixtySecondCard.whyNow}</p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEEF4] pt-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(packText).catch(() => {});
                      setPocCopied(true);
                      setTimeout(() => setPocCopied(false), 1800);
                    }}
                    className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
                  >
                    {pocCopied ? <Check className="h-3.5 w-3.5 text-[#12804A]" /> : <Copy className="h-3.5 w-3.5" />}
                    {pocCopied ? 'Copied' : 'Copy text'}
                  </button>
                  <a
                    href={`mailto:?subject=${encodeURIComponent(`Presales Pack: ${account.name}`)}&body=${encodeURIComponent(packText)}`}
                    className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold"
                  >
                    <Mail className="h-3.5 w-3.5" /> Email to Presales
                  </a>
                </div>
                <button
                  type="button"
                  onClick={() => setPocOpen(false)}
                  className="btn-claret rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          );
        })()}
      </GlassModal>
    </div>
  );
}
