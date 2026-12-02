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
  FRAMEWORK_LABELS,
  FrameworkViewItem,
  mapQualificationToFramework,
  STATUS_META,
} from '../../services/frameworkMapper';
import { QualificationWheel } from './QualificationWheel';
import { GlassModal, StatusPill } from '../shared/UiPrimitives';
import { formatQualificationStrip, upsertCrmField } from '../../utils/crmFields';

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
  { code: 'B1', name: 'Pilot Budget', definition: 'Approved 90-day pilot envelope and named sponsor.' },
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
          code: (parts[0] || `C${idx + 1}`).slice(0, 4).toUpperCase(),
          name: parts[1] || `Criterion ${idx + 1}`,
          definition: parts.slice(2).join(', ') || `Custom qualification gate ${idx + 1}.`,
        };
      }
    }

    // Support "P1: Executive Priority - Board mandate confirmed in writing"
    const colonMatch = line.match(/^([A-Za-z0-9]{1,4})\s*:\s*(.+)$/);
    const code = colonMatch ? colonMatch[1].toUpperCase() : `C${idx + 1}`;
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

const ALL_STATUSES: QualificationStatus[] = [
  'Unknown',
  'Hypothesis',
  'Buyer stated',
  'Confirmed verbal',
  'Confirmed',
];

const PROOF_STEP_INDEX: Record<QualificationStatus, number> = {
  Unknown: 0,
  Hypothesis: 1,
  'Buyer stated': 2,
  'Confirmed verbal': 3,
  Confirmed: 4,
};

/**
 * AE / BD Step 4: Qualification Wheel & Evidence Rows
 * ------------------------------------------------------------------
 * Behaviour 6: Exact 5 statuses; ONLY a seller click moves a status; Tone & silence never count.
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

  const items = mapQualificationToFramework(
    account.qualification.letters,
    framework,
    effectiveCustomCriteria
  );
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [expandAll, setExpandAll] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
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

  // Evidence-based commit verdict (strictly letter-backed — NEVER a single %)
  const l = account.qualification.letters;
  const COMMIT_LETTER_LABELS: Record<'M' | 'E' | 'I' | 'C1', string> = {
    M: 'Metrics (M)',
    E: 'Economic Buyer (E)',
    I: 'Identified Pain (I)',
    C1: 'Champion (C1)',
  };
  const missingForCommit = (['M', 'E', 'I', 'C1'] as const).filter(
    (k) => l[k].status !== 'Confirmed' && l[k].status !== 'Confirmed verbal'
  );
  const commitVerdict =
    missingForCommit.length === 0
      ? 'Evidence-backed for Commit'
      : `Not ready for Commit — missing verified ${missingForCommit.map((k) => COMMIT_LETTER_LABELS[k]).join(', ')}`;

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
      {/* Header & Framework Switcher (Behaviour 7 + E21 Five Framework Options) */}
      <div className="glass-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <span className="eyebrow-rule">
              Stage 3 of 4 · Qualification Evidence
            </span>
            <h2 className="font-display mt-1 text-2xl sm:text-[32px] font-bold leading-tight text-[#1c1013] break-words">
              {account.qualification.dealName}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
              Switch framework views anytime over the same MEDDPICC record — click any letter to update status by seller click.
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
                      : 'text-[#5c4c47] hover:text-[#1c1013]'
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
                className="btn-parchment compact-pill inline-flex self-start lg:self-end items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#541625] cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                Customize / Upload Framework
              </button>
            )}
          </div>
        </div>

        {/* Wheel + Commit Verdict + No Happy Ears */}
        <div className="mt-4 grid items-stretch gap-4 border-t border-[#e3dace] pt-4 lg:grid-cols-12">
          <div className="glass-inset flex items-center justify-center overflow-hidden rounded-2xl p-4 sm:p-5 lg:col-span-5">
            <QualificationWheel items={items} activeCode={activeKey} onSelect={handleSelectWheel} />
          </div>

          <div className="flex flex-col justify-between gap-3 lg:col-span-7">
            <div className="space-y-3">
              {/* Commit Verdict */}
              <div
                className={`rounded-2xl p-4 sm:p-5 ${
                  missingForCommit.length === 0
                    ? 'glass-tint-sky text-[#1e5a3d]'
                    : 'glass-tint-violet text-[#5c3e0d]'
                }`}
              >
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em]">
                  {missingForCommit.length === 0 ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2f7b55]" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0 text-[#8f6920]" />
                  )}
                  Commit Verdict
                </div>
                <p className="font-display mt-1.5 text-base sm:text-lg font-bold text-[#1c1013] break-words">{commitVerdict}</p>
                <p className="mt-1.5 text-xs text-[#5c4c47]">
                  Deal envelope: <strong className="text-[#1c1013]">${account.qualification.dealValueUsd.toLocaleString()}</strong> · Target{' '}
                  <strong className="text-[#1c1013]">{account.qualification.targetCloseQuarter}</strong> · Owner: {account.qualification.ownerName}
                </p>
              </div>

              {/* Collapsible "No Happy Ears" Rules */}
              <div className="glass-inset overflow-hidden rounded-2xl">
                <button
                  type="button"
                  onClick={() => setRulesOpen((v) => !v)}
                  aria-expanded={rulesOpen}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-white/40 cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#541625]">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#541625]" />
                    <span className="truncate">&ldquo;No Happy Ears&rdquo; Evidence Rules</span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#541625]">
                    {rulesOpen ? 'Hide' : '3 rules'}
                    {rulesOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </span>
                </button>
                {rulesOpen && (
                  <ul className="animate-accordion space-y-1.5 border-t border-[#e3dace] px-4 pb-3.5 pt-2.5 text-xs text-[#5c4c47]">
                    <li>• Only an explicit click by the seller changes a letter&rsquo;s status.</li>
                    <li>• Buyer tone, enthusiasm, and unanswered recap points (silence) NEVER count as confirmation.</li>
                    <li>• A buyer correction on any number or scope automatically drops that letter back to <strong className="text-[#1c1013]">Buyer stated</strong>.</li>
                  </ul>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPocOpen(true)}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#27161a] cursor-pointer"
              >
                <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-[#541625]" /> Presales Handover Pack
              </button>
              <button
                type="button"
                onClick={onNextStep}
                className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Continue to HubSpot Update <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Evidence Rows Section Header + Expand All Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h3 className="font-display text-lg font-bold text-[#1c1013]">
            {activeFrameworkLabel} Letter Evidence ({items.length} criteria)
          </h3>
          <p className="text-[11px] text-[#7c6b65]">
            Click any wheel wedge or row below to inspect evidence, missing proof, and update status by seller click.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpandAll((prev) => !prev)}
          className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold text-[#541625] cursor-pointer"
        >
          <ChevronsUpDown className="h-3.5 w-3.5" />
          {expandAll ? 'Collapse to active' : 'Expand all'}
        </button>
      </div>

      {/* Collapsible Per-Letter Evidence Accordions */}
      <div className="space-y-2.5">
        {items.map((item) => {
          const rowKey = `${item.displayCode}-${item.displayName}`;
          const isSelected = activeKey === rowKey;
          const isExpanded = expandAll || isSelected;
          const proofStep = PROOF_STEP_INDEX[item.status];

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
                className="glass-card scroll-mt-24 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 transition hover:border-[#541625]/30 cursor-pointer"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-[#fdfaf5] shadow-xs"
                    style={{ backgroundColor: STATUS_META[item.status].hex }}
                  >
                    {item.displayCode}
                  </span>
                  <span className="min-w-0 shrink-0 text-xs sm:text-sm font-bold text-[#1c1013]">{item.displayName}</span>
                  <span className="desktop-only-view min-w-0 flex-1 truncate text-xs text-[#7c6b65]">
                    {item.evidence}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <StatusPill status={item.status} compact />
                  <div className="desktop-only-view items-center gap-1 md:flex" title={`Proof progression: ${item.status}`}>
                    {ALL_STATUSES.map((st, idx) => (
                      <span
                        key={st}
                        className="h-1.5 w-4 rounded-sm transition"
                        style={{
                          backgroundColor: idx <= proofStep ? STATUS_META[item.status].hex : '#e7dfd4',
                        }}
                      />
                    ))}
                  </div>
                  <ChevronDown className="h-4 w-4 text-[#8c7b74]" />
                </div>
              </div>
            );
          }

          return (
            <div
              key={rowKey}
              id={`qual-row-${rowKey}`}
              className={`glass-card animate-glass-in scroll-mt-24 rounded-2xl p-3.5 sm:p-5 transition ${
                isSelected ? 'ring-1 ring-[#541625]/30 border-[#541625]/25' : ''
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
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-[#fdfaf5] shadow-sm"
                    style={{ backgroundColor: STATUS_META[item.status].hex }}
                  >
                    {item.displayCode}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-lg font-bold text-[#1c1013]">{item.displayName}</h3>
                      <span
                        title={item.definition}
                        className="inline-flex cursor-help items-center gap-1 rounded-md border border-[#dfd5c6] bg-[#f4efe6] px-2 py-0.5 text-[11px] font-medium text-[#5c4c47]"
                      >
                        <Info className="h-3 w-3" /> Definition
                      </span>
                      <StatusPill status={item.status} compact />
                    </div>
                    <p className="mt-1 text-xs text-[#6c5b55]">{item.definition}</p>
                  </div>
                </div>

                {/* 5-segment Proof Bar + Collapse Chevron */}
                <div className="flex items-center gap-3">
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                      Proof Progression
                    </span>
                    <div className="flex items-center gap-1">
                      {ALL_STATUSES.map((st, idx) => (
                        <span
                          key={st}
                          title={st}
                          className="h-2 w-6 rounded-sm transition"
                          style={{
                            backgroundColor: idx <= proofStep ? STATUS_META[item.status].hex : '#e7dfd4',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                  {!expandAll && (
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#e4cfd4] bg-[#f7eef0] text-[#541625]">
                      <ChevronUp className="h-4 w-4" />
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <div className="glass-inset rounded-xl p-3.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6c5b55]">
                    Evidence ({item.evidenceSource})
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#1c1013]">{item.evidence}</p>
                </div>
                <div className="glass-inset rounded-xl p-3.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8f6920]">
                    What is Missing
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#4b3b36]">{item.whatIsMissing}</p>
                </div>
                <div className="glass-tint-indigo rounded-xl p-3.5">
                  <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#541625]">
                    <HelpCircle className="h-3 w-3" /> Closing Question
                  </div>
                  <p className="mt-1.5 text-xs font-medium leading-relaxed text-[#1c1013]">
                    &ldquo;{item.closingQuestion}&rdquo;
                  </p>
                </div>
              </div>

              {/* Explicit Seller-Click Status Controls (Behaviour 6) */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e3dace] pt-3">
                <span className="text-[11px] text-[#7c6b65]">
                  Set status by seller click ({item.lastUpdatedBy} · {item.lastUpdatedAt}):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_STATUSES.map((st) => {
                    const active = item.status === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSellerStatusClick(item.mappedLetters, st);
                        }}
                        className={`rounded-lg border px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                          active
                            ? `${STATUS_META[st].bg} ${STATUS_META[st].text} ${STATUS_META[st].border} ring-1 ring-inset ring-current`
                            : 'border-[#dfd5c6] bg-[#fffdf9] text-[#5c4c47] hover:border-[#541625]/30 hover:text-[#1c1013]'
                        }`}
                      >
                        {st}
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
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#e3dace] pt-4">
        <button
          type="button"
          onClick={() => setPocOpen(true)}
          className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#27161a] cursor-pointer"
        >
          <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-[#541625]" /> Presales Handover Pack
        </button>
        <button
          type="button"
          onClick={onNextStep}
          className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
        >
          Continue to HubSpot Update <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* Edit / Upload Custom Framework Modal (E21) */}
      <GlassModal
        open={customModalOpen}
        onClose={() => setCustomModalOpen(false)}
        title="Edit / Upload Custom Framework"
        subtitle="Paste your own qualification criteria or upload a .txt / .csv file. WhyLine maps each row cleanly over the same underlying MEDDPICC evidence record."
      >
        <div className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-bold text-[#3a282d]">Framework Name</label>
            <input
              value={customNameInput}
              onChange={(e) => setCustomNameInput(e.target.value)}
              placeholder="e.g. GCC Enterprise Pilot Gate"
              className="w-full rounded-xl border border-[#dfd5c6] bg-[#fffdf9] px-3.5 py-2 text-xs text-[#1c1013] outline-none focus:border-[#541625]/50"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="font-bold text-[#3a282d]">
              Criteria Lines (one per line: <code className="rounded bg-[#f4efe6] px-1.5 py-0.5 font-mono text-[11px] text-[#541625]">CODE: Name - Definition</code>)
            </label>
            <label className="btn-parchment inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] px-3 py-1 text-[11px] font-semibold text-[#541625]">
              <Upload className="h-3.5 w-3.5" />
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
            placeholder={`P1: Executive Priority - Board mandate confirmed in writing\nR1: Residency & InfoSec - In-country hosting and InfoSec approval\nB1: Pilot Budget - Approved 90-day pilot envelope\nT1: Go-Live Window - Target production date agreed`}
            className="w-full rounded-xl border border-[#dfd5c6] bg-[#fffdf9] p-3.5 font-mono text-xs leading-relaxed text-[#1c1013] outline-none focus:border-[#541625]/50 focus:ring-4 focus:ring-[#541625]/10"
          />

          <div className="glass-inset rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#541625]">
                Live MEDDPICC Mapping Preview ({parsedCustomPreview.length} criteria)
              </span>
              <span className="text-[11px] text-[#7c6b65]">Zero evidence lost when switching</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {parsedCustomPreview.map((c, idx) => (
                <span
                  key={`${c.code}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#e3dace] bg-[#fffdf9] px-2.5 py-1 text-[11px] font-semibold text-[#3a282d]"
                >
                  <span className="rounded bg-[#541625] px-1.5 py-0.5 text-[10px] font-bold text-[#fdfaf5]">
                    {c.code}
                  </span>
                  <span>{c.name}</span>
                  <span className="text-[10px] font-bold text-[#8f6920]">
                    → {MEDDPICC_MAP_ORDER[idx % MEDDPICC_MAP_ORDER.length]}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCustomModalOpen(false)}
              className="btn-parchment rounded-[10px] px-4 py-2 text-xs font-semibold text-[#5c4c47] cursor-pointer"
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
        subtitle="Built strictly on buyer-verified evidence. Four readiness checks are computed in code."
      >
        {(() => {
          const letters = account.qualification.letters;
          const checks = [
            { label: 'Priorities confirmed in writing', ok: letters.I.status === 'Confirmed' || letters.M.status === 'Confirmed' },
            { label: 'Session date agreed', ok: Boolean(account.meetingDate) },
            { label: 'Technical owner named', ok: Boolean(account.meetingPersona) },
            { label: 'Budget owner met', ok: letters.E.status === 'Confirmed' || letters.E.status === 'Confirmed verbal' },
          ];
          const met = checks.filter((c) => c.ok).length;
          const packText = `PRESALES PACK: ${account.name}\nReadiness: ${met}/4 checks met\n\nVERIFIED PAIN: ${letters.I.evidence}\nMETRICS: ${letters.M.evidence}\nCRITERIA: ${letters.D1.evidence}\nOPEN GAPS: E (${letters.E.status}), P (${letters.P.status})`;

          return (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {checks.map((c) => (
                    <span
                      key={c.label}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
                        c.ok
                          ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]'
                          : 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]'
                      }`}
                    >
                      {c.ok ? <Check className="h-3 w-3" /> : '!'} {c.label}
                    </span>
                  ))}
                </div>
                <span className="font-display text-sm font-bold text-[#541625] tabular-nums">{met} of 4 met</span>
              </div>

              <div className="glass-pill inline-flex rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setPocTab('plan')}
                  className={`rounded-[9px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                    pocTab === 'plan' ? 'btn-claret' : 'text-[#5c4c47]'
                  }`}
                >
                  Session plan
                </button>
                <button
                  type="button"
                  onClick={() => setPocTab('bg')}
                  className={`rounded-[9px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                    pocTab === 'bg' ? 'btn-claret' : 'text-[#5c4c47]'
                  }`}
                >
                  Account background
                </button>
              </div>

              {pocTab === 'plan' ? (
                <div className="space-y-2.5">
                  <div className="glass-tint-sky rounded-xl p-3.5">
                    <div className="font-bold text-[#1e5a3d]">What the Buyer Stated / Confirmed</div>
                    <p className="mt-1 text-[#1c1013]">{letters.I.evidence}</p>
                    <p className="mt-1 text-[#1c1013]">{letters.M.evidence}</p>
                  </div>
                  <div className="glass-inset rounded-xl p-3.5">
                    <div className="font-bold text-[#1c1013]">Your Job in the Technical Session</div>
                    <p className="mt-1 text-[#4b3b36]">
                      Validate {letters.D1.evidence} without re-running first-meeting discovery.
                    </p>
                  </div>
                  <div className="glass-tint-indigo rounded-xl p-3.5">
                    <div className="font-bold text-[#8a223a]">Avoid &amp; Open Gaps</div>
                    <p className="mt-1 text-[#541625]">
                      Economic Buyer: <strong>{letters.E.status}</strong> · Paper Process: <strong>{letters.P.status}</strong>. Do not reference any flagged sensitive signals (Do Not Mention).
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="glass-inset rounded-xl p-3.5">
                    <div className="font-bold text-[#1c1013]">Installed Base &amp; Residency</div>
                    <p className="mt-1 text-[#4b3b36]">
                      {account.installedBase.join(' · ')} — {account.hqCity}, {account.region}.
                    </p>
                  </div>
                  <div className="glass-inset rounded-xl p-3.5">
                    <div className="font-bold text-[#1c1013]">Why Now Context</div>
                    <p className="mt-1 text-[#4b3b36]">{account.brief.sixtySecondCard.whyNow}</p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e3dace] pt-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(packText).catch(() => {});
                      setPocCopied(true);
                      setTimeout(() => setPocCopied(false), 1800);
                    }}
                    className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#27161a] cursor-pointer"
                  >
                    {pocCopied ? <Check className="h-3.5 w-3.5 text-[#2f7b55]" /> : <Copy className="h-3.5 w-3.5" />}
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
