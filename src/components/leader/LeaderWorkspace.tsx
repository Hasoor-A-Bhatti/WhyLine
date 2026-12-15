import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  Layers,
  Mic,
  MicOff,
  ShieldCheck,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { AccountRecord, FrameworkKey, MeddpiccLetter } from '../../types/whyline';
import {
  FRAMEWORK_LABELS,
  mapQualificationToFramework,
  normalizeDisplayStatus,
  STATUS_META,
} from '../../services/frameworkMapper';
import { isCrmFieldPlaceholder } from '../../utils/crmFields';
import { StatusPill } from '../shared/UiPrimitives';

export interface CustomFrameworkCriterion {
  code: string;
  name: string;
  definition: string;
}

interface LeaderWorkspaceProps {
  step: number;
  setStep: (s: number) => void;
  accounts: AccountRecord[];
  framework: FrameworkKey;
  customCriteria?: CustomFrameworkCriterion[];
  customFrameworkName?: string;
  onJumpToAccountBrief: (accountId: string) => void;
}

interface DrawerState {
  title: string;
  subtitle: string;
  deals: AccountRecord[];
  highlightLetter?: string;
}

const STAGE_ORDER: Record<'Commit' | 'Best case' | 'Pipeline', number> = {
  Commit: 0,
  'Best case': 1,
  Pipeline: 2,
};

type CommitVerdict = 'Commit · Verified' | 'Commit · At Risk' | 'Best case' | 'Pipeline';
type DebriefStatus = 'Captured' | 'Overdue debrief' | 'Upcoming' | 'Not due';

const PLACEHOLDER_MEETING_DATE_RE = /^this week\s*[·,\-–]\s*11:00\s*gst$/i;
const MONTH_INDEX_MAP: Record<string, number> = {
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

function formatCompactUsd(value: number): string {
  if (value >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(1)}M`;
  }
  return `$${Math.round(value / 1000)}k`;
}

function isWrittenConfirmed(status: string | undefined): boolean {
  return normalizeDisplayStatus(status) === 'Confirmed';
}

function countConfirmedMeddpicc(a: AccountRecord): number {
  return Object.values(a.qualification.letters).filter((l) => isWrittenConfirmed(l.status)).length;
}

function getCommitVerdict(acc: AccountRecord): CommitVerdict {
  const stage = getEffectiveStage(acc);
  if (stage === 'Commit') {
    return countConfirmedMeddpicc(acc) >= 6 ? 'Commit · Verified' : 'Commit · At Risk';
  }
  return stage;
}

function getCommitVerdictBadgeClass(verdict: CommitVerdict): string {
  if (verdict === 'Commit · Verified') {
    return 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]';
  }
  if (verdict === 'Commit · At Risk') {
    return 'border-[#8C2434]/25 bg-[#FAF0F1] text-[#8C2434]';
  }
  if (verdict === 'Best case') {
    return 'border-[#8B5CF6]/40 bg-[#F3EFFE] text-[#6D28D9]';
  }
  return 'border-[#ECEEF4] bg-[#F3F4F6] text-[#4B5563]';
}

function classifyScheduledMeeting(meetingDate?: string): 'past' | 'future' | 'none' {
  const raw = String(meetingDate || '').trim();
  if (!raw) return 'none';

  const cleaned = raw
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'none';
  if (PLACEHOLDER_MEETING_DATE_RE.test(cleaned) || PLACEHOLDER_MEETING_DATE_RE.test(raw)) {
    return 'none';
  }

  const hasIsoDate = /\b\d{4}-\d{1,2}-\d{1,2}\b/.test(cleaned);
  const hasSlashDate = /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.test(cleaned);
  const hasMonthDay =
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\b/i.test(
      cleaned
    ) ||
    /\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(
      cleaned
    );
  const hasClockTime =
    /\b\d{1,2}:\d{2}\b/.test(cleaned) || /\b\d{1,2}\s*(?:am|pm)\b/i.test(cleaned);
  const hasDayWord =
    /\b(?:yesterday|today|tomorrow|(?:last|next|this)\s+(?:week|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?)\b/i.test(
      cleaned
    );
  const hasExplicitPastWord =
    /\b(?:yesterday|last\s+(?:week|month|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|held|completed|past|ago)\b/i.test(
      cleaned
    );

  // Non-date goal strings (e.g. "First discovery & pain validation") are not scheduled meetings
  if (
    !hasIsoDate &&
    !hasSlashDate &&
    !hasMonthDay &&
    !hasClockTime &&
    !hasDayWord &&
    !hasExplicitPastWord
  ) {
    return 'none';
  }

  if (hasExplicitPastWord) {
    return 'past';
  }

  const isExplicitFutureWord =
    /\b(?:next\s+(?:week|month|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|tomorrow|upcoming|tbd)\b/i.test(
      cleaned
    );
  if (isExplicitFutureWord) {
    return 'future';
  }

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  let hours: number | null = null;
  let minutes = 0;
  const hmMatch = cleaned.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
  if (hmMatch) {
    let h = Number(hmMatch[1]);
    const m = Number(hmMatch[2]);
    const meridiem = hmMatch[3]?.toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      hours = h;
      minutes = m;
    }
  } else {
    const ampmMatch = cleaned.match(/\b(\d{1,2})\s*(am|pm)\b/i);
    if (ampmMatch) {
      let h = Number(ampmMatch[1]);
      const meridiem = ampmMatch[2].toLowerCase();
      if (meridiem === 'pm' && h < 12) h += 12;
      if (meridiem === 'am' && h === 12) h = 0;
      if (h >= 0 && h <= 23) {
        hours = h;
        minutes = 0;
      }
    }
  }

  let parsedDate: Date | null = null;
  const isoMatch = cleaned.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    parsedDate = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  } else {
    const dmyMonthMatch = cleaned.match(
      /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?\b/i
    );
    const mdyMonthMatch = cleaned.match(
      /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/i
    );
    if (dmyMonthMatch) {
      const day = Number(dmyMonthMatch[1]);
      const month = MONTH_INDEX_MAP[dmyMonthMatch[2].toLowerCase()];
      const year = dmyMonthMatch[3] ? Number(dmyMonthMatch[3]) : now.getFullYear();
      if (month !== undefined && day >= 1 && day <= 31) {
        parsedDate = new Date(year, month, day);
      }
    } else if (mdyMonthMatch) {
      const month = MONTH_INDEX_MAP[mdyMonthMatch[1].toLowerCase()];
      const day = Number(mdyMonthMatch[2]);
      const year = mdyMonthMatch[3] ? Number(mdyMonthMatch[3]) : now.getFullYear();
      if (month !== undefined && day >= 1 && day <= 31) {
        parsedDate = new Date(year, month, day);
      }
    } else if (/\btoday\b/i.test(cleaned)) {
      parsedDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
  }

  if (parsedDate && !Number.isNaN(parsedDate.getTime())) {
    const dateDayStart = parsedDate.getTime();
    if (dateDayStart < startOfToday) return 'past';
    if (dateDayStart > startOfToday) return 'future';
    if (hours !== null) {
      const scheduledMs = new Date(
        parsedDate.getFullYear(),
        parsedDate.getMonth(),
        parsedDate.getDate(),
        hours,
        minutes
      ).getTime();
      return scheduledMs < now.getTime() ? 'past' : 'future';
    }
    return 'future';
  }

  return 'future';
}

function getDebriefStatus(acc: AccountRecord): DebriefStatus {
  const hasDebrief = Boolean(
    acc.debrief?.transcript && acc.debrief.transcript.trim().length > 0
  );
  if (hasDebrief) return 'Captured';

  if (acc.timingVerdict === 'Leave until') return 'Not due';

  const meetingTemporal = classifyScheduledMeeting(acc.meetingDate);
  const isExplicitCommit = acc.qualification.dealStage === 'Commit';

  if (meetingTemporal === 'past' || isExplicitCommit) {
    return 'Overdue debrief';
  }

  if (meetingTemporal === 'future') {
    return 'Upcoming';
  }

  return 'Not due';
}

function getDebriefBadgeClass(status: DebriefStatus): string {
  if (status === 'Captured') {
    return 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]';
  }
  if (status === 'Overdue debrief') {
    return 'border-[#F59E0B]/40 bg-[#FEF3C7] text-[#92400E]';
  }
  if (status === 'Upcoming') {
    return 'border-[#8B5CF6]/30 bg-[#F3EFFE] text-[#6D28D9]';
  }
  return 'border-[#ECEEF4] bg-[#F3F4F6] text-[#6B7280]';
}

function summarizeEvidence(
  items: ReturnType<typeof mapQualificationToFramework>
): {
  writtenConfirmed: number;
  confirmed: number;
  buyerStated: number;
  missing: number;
  total: number;
} {
  let writtenConfirmed = 0;
  let buyerStated = 0;
  let missing = 0;
  for (const item of items) {
    const normalized = normalizeDisplayStatus(item.status);
    if (normalized === 'Confirmed') {
      writtenConfirmed += 1;
    } else if (normalized === 'Buyer stated') {
      buyerStated += 1;
    } else {
      missing += 1;
    }
  }
  return {
    writtenConfirmed,
    confirmed: writtenConfirmed,
    buyerStated,
    missing,
    total: items.length,
  };
}

function getCompanyInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length > 0 && !['the', 'of', 'and', 'for'].includes(w.toLowerCase()));
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function deriveBiggestGap(
  acc: AccountRecord,
  framework: FrameworkKey,
  customCriteria?: CustomFrameworkCriterion[]
): string {
  if (acc.qualification.biggestGap && acc.qualification.biggestGap.trim().length > 0) {
    return acc.qualification.biggestGap;
  }
  const coreOrder: MeddpiccLetter[] = ['E', 'M', 'I', 'C1', 'D1', 'D2', 'P', 'C2'];
  for (const key of coreOrder) {
    const item = acc.qualification.letters[key];
    if (!isWrittenConfirmed(item.status)) {
      return item.whatIsMissing && item.whatIsMissing !== 'None.'
        ? item.whatIsMissing
        : `${item.name} not confirmed`;
    }
  }
  const mapped = mapQualificationToFramework(acc.qualification.letters, framework, customCriteria);
  const firstGap = mapped.find((m) => !isWrittenConfirmed(m.status));
  return firstGap ? `${firstGap.displayName} not confirmed` : 'All letters verified by buyer';
}

function getEffectiveStage(acc: AccountRecord): 'Commit' | 'Best case' | 'Pipeline' {
  return acc.qualification.dealStage || (acc.timingVerdict === 'Leave until' ? 'Pipeline' : 'Best case');
}

/**
 * Sales Leader View (Steps 1 & 2 — Prototype p. 9 & 10, E22)
 * ------------------------------------------------------------------
 * Behaviour 7: Automatically follows the team's Qualification Framework setting.
 * Behaviour 8: NO single score or deal health % — renders colored letter badges!
 * Behaviour 9: EVERY number a leader sees is clickable and opens the deals behind it.
 */
export function LeaderWorkspace({
  step,
  setStep,
  accounts,
  framework,
  customCriteria,
  customFrameworkName,
  onJumpToAccountBrief,
}: LeaderWorkspaceProps) {
  const activeFrameworkLabel =
    framework === 'CUSTOM' && customFrameworkName
      ? customFrameworkName
      : FRAMEWORK_LABELS[framework];
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [selectedRep, setSelectedRep] = useState<string>('ALL');
  const [selectedLetterFilter, setSelectedLetterFilter] = useState<string | null>(null);
  const [expandedDealIds, setExpandedDealIds] = useState<Record<string, boolean>>({});
  const [expandedRepOwners, setExpandedRepOwners] = useState<Record<string, boolean>>({});

  const allRepOwners = useMemo(
    () =>
      Array.from(
        new Set(
          accounts
            .map((a) => a.qualification?.ownerName?.trim())
            .filter((name): name is string => Boolean(name))
        )
      ),
    [accounts]
  );

  useEffect(() => {
    if (selectedRep !== 'ALL' && !allRepOwners.includes(selectedRep)) {
      setSelectedRep('ALL');
    }
  }, [allRepOwners, selectedRep]);

  const toggleDealCard = (id: string, defaultOpen: boolean) => {
    setExpandedDealIds((prev) => ({
      ...prev,
      [id]: !(id in prev ? prev[id] : defaultOpen),
    }));
  };

  const toggleRepCard = (owner: string, defaultOpen: boolean) => {
    setExpandedRepOwners((prev) => ({
      ...prev,
      [owner]: !(owner in prev ? prev[owner] : defaultOpen),
    }));
  };

  useEffect(() => {
    setSelectedLetterFilter(null);
  }, [framework]);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawer(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const filteredAccounts = useMemo(
    () =>
      selectedRep === 'ALL'
        ? accounts
        : accounts.filter((a) => a.qualification.ownerName === selectedRep),
    [accounts, selectedRep]
  );

  const activeDeals = useMemo(
    () => filteredAccounts.filter((a) => a.timingVerdict !== 'Leave until'),
    [filteredAccounts]
  );

  const orderedDeals = useMemo(
    () =>
      [...filteredAccounts].sort((a, b) => {
        const sA = STAGE_ORDER[getEffectiveStage(a)];
        const sB = STAGE_ORDER[getEffectiveStage(b)];
        if (sA !== sB) return sA - sB;
        return b.qualification.dealValueUsd - a.qualification.dealValueUsd;
      }),
    [filteredAccounts]
  );

  const totalPipeline = activeDeals.reduce((sum, a) => sum + a.qualification.dealValueUsd, 0);

  const commitDeals = filteredAccounts.filter((a) => getEffectiveStage(a) === 'Commit');
  const totalCommitValue = commitDeals.reduce((s, a) => s + a.qualification.dealValueUsd, 0);

  // Commit deals with >= 6 of 8 confirmed/verbal letters count as evidence-backed Commit
  const commitBackedDeals = commitDeals.filter((a) => countConfirmedMeddpicc(a) >= 6);
  const commitAtRiskDeals = commitDeals.filter((a) => countConfirmedMeddpicc(a) < 6);
  const commitBackedValue = commitBackedDeals.reduce((s, a) => s + a.qualification.dealValueUsd, 0);
  const commitAtRiskValue = commitAtRiskDeals.reduce((s, a) => s + a.qualification.dealValueUsd, 0);

  const overdueDebriefDeals = useMemo(
    () => filteredAccounts.filter((a) => getDebriefStatus(a) === 'Overdue debrief'),
    [filteredAccounts]
  );
  const capturedDebriefDeals = useMemo(
    () => filteredAccounts.filter((a) => getDebriefStatus(a) === 'Captured'),
    [filteredAccounts]
  );

  // Representative team breakdown — 100% auditable workspace metrics (zero synthetic formulas)
  const reps = useMemo(() => {
    const owners = Array.from(new Set(filteredAccounts.map((a) => a.qualification.ownerName)));
    return owners.map((owner) => {
      const repAllDeals = filteredAccounts.filter((a) => a.qualification.ownerName === owner);
      const repActiveDeals = repAllDeals.filter((a) => a.timingVerdict !== 'Leave until');
      const pipeline = repActiveDeals.reduce((s, a) => s + a.qualification.dealValueUsd, 0);
      let totalPossibleLetters = 0;
      let confirmedLetters = 0;
      let writtenConfirmedLetters = 0;
      let buyerStatedLetters = 0;
      for (const a of repAllDeals) {
        const summary = summarizeEvidence(
          mapQualificationToFramework(a.qualification.letters, framework, customCriteria)
        );
        totalPossibleLetters += summary.total;
        confirmedLetters += summary.confirmed;
        writtenConfirmedLetters += summary.writtenConfirmed;
        buyerStatedLetters += summary.buyerStated;
      }
      const repCommitDeals = repAllDeals.filter((a) => getEffectiveStage(a) === 'Commit');
      const repCommitBacked = repCommitDeals.filter((a) => countConfirmedMeddpicc(a) >= 6);
      const repCommitAtRisk = repCommitDeals.filter((a) => countConfirmedMeddpicc(a) < 6);
      const repCapturedDebriefs = repAllDeals.filter((a) => getDebriefStatus(a) === 'Captured');
      const repOverdueDebriefs = repAllDeals.filter(
        (a) => getDebriefStatus(a) === 'Overdue debrief'
      );
      return {
        owner,
        deals: repAllDeals,
        activeDeals: repActiveDeals,
        pipeline,
        confirmedLetters,
        writtenConfirmedLetters,
        buyerStatedLetters,
        totalPossibleLetters,
        commitDeals: repCommitDeals,
        commitBackedDeals: repCommitBacked,
        commitAtRiskDeals: repCommitAtRisk,
        capturedDebriefDeals: repCapturedDebriefs,
        overdueDebriefDeals: repOverdueDebriefs,
      };
    });
  }, [filteredAccounts, framework, customCriteria]);

  const managerPipelineRollup = useMemo(() => {
    const totalPipelineUsd = filteredAccounts.reduce(
      (s, a) => s + (a.qualification?.dealValueUsd || 0),
      0
    );
    let writtenConfirmed = 0;
    let confirmed = 0;
    let buyerStated = 0;
    let missing = 0;
    let total = 0;
    let pendingCrm = 0;
    for (const acc of filteredAccounts) {
      const summary = summarizeEvidence(
        mapQualificationToFramework(acc.qualification.letters, framework, customCriteria)
      );
      total += summary.total;
      writtenConfirmed += summary.writtenConfirmed;
      confirmed += summary.confirmed;
      buyerStated += summary.buyerStated;
      missing += summary.missing;
      pendingCrm += acc.crmFields.filter(
        (f) => f.status === 'Pending' && !isCrmFieldPlaceholder(f.value)
      ).length;
    }
    const qualPct = total > 0 ? Math.round((confirmed / total) * 100) : 0;
    return {
      totalPipelineUsd,
      writtenConfirmed,
      confirmed,
      buyerStated,
      missing,
      total,
      qualPct,
      pendingCrm,
    };
  }, [filteredAccounts, framework, customCriteria]);

  const sampleFrameworkItems = orderedDeals[0]
    ? mapQualificationToFramework(orderedDeals[0].qualification.letters, framework, customCriteria)
    : [];

  const leaderFlowSteps = [
    {
      num: 1,
      title: 'Step 1 · Team Pipeline & Debriefs',
      shortTitle: '1. Team & Pipeline',
      hint: 'Active deals, verified evidence, commit coverage & overdue debriefs',
    },
    {
      num: 2,
      title: 'Step 2 · Deal Evidence Review',
      shortTitle: '2. Deal Evidence',
      hint: `Inspect every deal letter by letter (${activeFrameworkLabel})`,
    },
  ] as const;

  return (
    <div className="space-y-5">
      {/* ====================================================================
          2-STEP LEADER FLOW STRIP (Every number clickable — Behaviour 9)
         ==================================================================== */}
      <div className="glass-card rounded-2xl p-2 sm:p-2.5 space-y-2">
        <div className="grid grid-cols-2 keep-2-col gap-1.5 sm:gap-2">
          {leaderFlowSteps.map((flowStep) => {
            const isActive = step === flowStep.num;
            const isDone = step > flowStep.num;
            return (
              <button
                key={flowStep.num}
                type="button"
                onClick={() => setStep(flowStep.num)}
                className={`compact-pill group flex min-w-0 items-center gap-2 sm:gap-2.5 rounded-xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 text-left transition cursor-pointer ${
                  isActive
                    ? 'btn-claret shadow-sm'
                    : isDone
                      ? 'border border-[#12804A]/25 bg-[#E7F8EE]/85 text-[#12804A] hover:bg-[#E1F0E8]'
                      : 'border border-transparent bg-white/55 text-[#4B5563] hover:border-[#ECEEF4] hover:bg-white/90'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 sm:h-6 sm:w-6 shrink-0 items-center justify-center rounded-md text-[10px] sm:text-xs font-bold tabular-nums ${
                    isActive
                      ? 'bg-[#C4B5FD] text-[#111827]'
                      : isDone
                        ? 'bg-[#19674B] text-white'
                        : 'border border-[#ECEEF4] bg-[#F3EFFE] text-[#4B5563]'
                  }`}
                >
                  {isDone ? <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> : flowStep.num}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-[11px] sm:text-xs font-bold leading-tight ${
                      isActive ? 'text-[#F8F9FC]' : isDone ? 'text-[#12804A]' : 'text-[#111827]'
                    }`}
                  >
                    <span className="desktop-only-view">{flowStep.title}</span>
                    <span className="mobile-only-view">{flowStep.shortTitle}</span>
                  </div>
                  <div
                    className={`desktop-only-view mt-0.5 truncate text-[11px] leading-tight ${
                      isActive ? 'text-[#C4B5FD]/90' : isDone ? 'text-[#19674B]' : 'text-[#6B7280]'
                    }`}
                  >
                    {flowStep.hint}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-2 px-2 pb-0.5 text-[11px] text-[#4B5563]">
          <span>Sales Manager View · Click any number or deal row to inspect underlying buyer proof.</span>
          <span className="desktop-only-view shrink-0 rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9]">
            {activeFrameworkLabel}
          </span>
        </div>
      </div>

      {/* Rep Filter Bar — filters Team & Deal Evidence views cleanly */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
            <Users className="h-3.5 w-3.5 text-[#6D28D9]" />
            Rep filter
          </span>
          <button
            type="button"
            onClick={() => setSelectedRep('ALL')}
            className={`compact-pill shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
              selectedRep === 'ALL' ? 'btn-claret' : 'btn-parchment text-[#4B5563]'
            }`}
          >
            All reps ({accounts.length})
          </button>
          {allRepOwners.map((owner) => {
            const count = accounts.filter((a) => a.qualification.ownerName === owner).length;
            const active = selectedRep === owner;
            return (
              <button
                key={owner}
                type="button"
                onClick={() => setSelectedRep(active ? 'ALL' : owner)}
                className={`compact-pill shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                  active ? 'btn-claret' : 'btn-parchment text-[#2A2724]'
                }`}
              >
                {owner}{' '}
                <span className={active ? 'text-[#C4B5FD]' : 'text-[#6B7280]'}>({count})</span>
              </button>
            );
          })}
        </div>
        {allRepOwners.length > 1 && (
          <label className="hidden sm:inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-[#4B5563]">
            <span className="sr-only">Filter by rep</span>
            <select
              aria-label="Filter deals by rep"
              value={selectedRep}
              onChange={(e) => setSelectedRep(e.target.value)}
              className="rounded-lg border border-[#E5E7EB] bg-white/90 px-2.5 py-1 text-xs font-semibold text-[#111827] outline-none focus:border-[#8B5CF6]"
            >
              <option value="ALL">All reps ({accounts.length} deals)</option>
              {allRepOwners.map((owner) => (
                <option key={owner} value={owner}>
                  {owner}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Sales Manager Auditable Pipeline & Qualification Rollup Bar */}
      <section
        aria-label="Manager pipeline and qualification rollup"
        className="gong-glass-sheet overflow-hidden rounded-2xl"
      >
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 divide-x divide-[#E9E3FC]/80">
          <div className="flex flex-col justify-center px-4 py-3.5">
            <span className="text-[11px] font-semibold text-[#4B5563]">Active Deals</span>
            <span className="mt-1 text-lg font-semibold leading-none text-[#111827] tabular-nums">
              {activeDeals.length}{' '}
              <span className="text-xs font-medium text-[#6B7280]">
                ({formatCompactUsd(totalPipeline)})
              </span>
            </span>
            <span className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
              {filteredAccounts.length} total accounts · {formatCompactUsd(managerPipelineRollup.totalPipelineUsd)} book
            </span>
          </div>

          <div className="flex flex-col justify-center px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#4B5563]">Verified Evidence</span>
              <span className="text-[10.5px] font-medium text-[#6B7280] tabular-nums">
                {managerPipelineRollup.total} criteria
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#ECEEF4]">
              <div
                className="h-full rounded-full bg-[#7C3AED]"
                style={{
                  width: `${managerPipelineRollup.total > 0 ? Math.min(100, Math.max(4, managerPipelineRollup.qualPct)) : 0}%`,
                }}
              />
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-[11px] tabular-nums">
              <span className="font-semibold text-[#111827]">
                {managerPipelineRollup.qualPct}%
              </span>
              <span className="text-[#4B5563]">
                ({managerPipelineRollup.writtenConfirmed} written · {managerPipelineRollup.buyerStated} stated)
              </span>
            </div>
          </div>

          <div className="flex flex-col justify-center px-4 py-3.5">
            <span className="text-[11px] font-semibold text-[#4B5563]">Commit-Backed Deals</span>
            <span className="mt-1 text-lg font-semibold leading-none text-[#111827] tabular-nums">
              {commitBackedDeals.length} of {commitDeals.length}
            </span>
            <span className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
              {formatCompactUsd(commitBackedValue)} backed
              {commitAtRiskDeals.length > 0 ? ` · ${commitAtRiskDeals.length} at risk` : ''}
            </span>
          </div>

          <div className="flex flex-col justify-center px-4 py-3.5">
            <span className="text-[11px] font-semibold text-[#4B5563]">Overdue Debriefs</span>
            <span
              className={`mt-1 text-lg font-semibold leading-none tabular-nums ${
                overdueDebriefDeals.length > 0 ? 'text-[#B45309]' : 'text-[#12804A]'
              }`}
            >
              {overdueDebriefDeals.length}
            </span>
            <span className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
              {capturedDebriefDeals.length} captured · {managerPipelineRollup.pendingCrm} pending CRM
            </span>
          </div>
        </div>
      </section>

      {/* ====================================================================
          STEP 1: TEAM PIPELINE, EVIDENCE & DEBRIEFS (100% Auditable Metrics)
         ==================================================================== */}
      {step === 1 && (
        <div className="space-y-5">
          {/* Editorial Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow-rule">Step 1 · Team Pipeline &amp; Debriefs</span>
                <span className="rounded-md border border-[#ECEEF4] bg-white/85 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#4B5563]">
                  Auditable workspace proof
                </span>
              </div>
              <h2 className="font-display mt-2 text-3xl sm:text-4xl font-bold leading-tight text-[#111827]">
                Team Pipeline &amp; Deal Evidence
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
                Every metric is derived directly from live deal records, buyer evidence, and captured debriefs — click any number to inspect the deals behind it.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2.5 text-xs font-semibold cursor-pointer"
            >
              Letter-by-Letter Matrix <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Glossy Liquid Glass KPI Strip (Every metric clickable — Behaviour 9) */}
          <div className="glass-card rounded-2xl px-4 py-3.5 md:px-6 md:py-4">
            <div className="grid grid-cols-2 keep-2-col gap-3 lg:grid-cols-5 lg:gap-0 lg:divide-x lg:divide-[#ECEEF4]">
              {[
                {
                  label: 'Active Deals',
                  value: String(activeDeals.length),
                  sub: `${formatCompactUsd(totalPipeline)} active pipeline`,
                  deals: activeDeals,
                  icon: TrendingUp,
                  accent: 'text-[#111827]',
                },
                {
                  label: 'Verified Evidence',
                  value: `${managerPipelineRollup.qualPct}%`,
                  sub: `${managerPipelineRollup.writtenConfirmed} confirmed · ${managerPipelineRollup.buyerStated} buyer stated of ${managerPipelineRollup.total}`,
                  deals: filteredAccounts,
                  icon: Layers,
                  accent: 'text-[#7C3AED]',
                },
                {
                  label: 'Commit Backed',
                  value: `${commitBackedDeals.length}/${commitDeals.length}`,
                  sub: `${formatCompactUsd(commitBackedValue)} of ${formatCompactUsd(totalCommitValue)} commit`,
                  deals: commitBackedDeals,
                  icon: ShieldCheck,
                  accent: 'text-[#12804A]',
                },
                {
                  label: 'Commit At Risk',
                  value: String(commitAtRiskDeals.length),
                  sub:
                    commitAtRiskDeals.length > 0
                      ? `${formatCompactUsd(commitAtRiskValue)} <6/8 proof`
                      : 'All commit deals backed',
                  deals: commitAtRiskDeals,
                  icon: AlertTriangle,
                  accent: commitAtRiskDeals.length > 0 ? 'text-[#8C2434]' : 'text-[#12804A]',
                },
                {
                  label: 'Overdue Debriefs',
                  value: String(overdueDebriefDeals.length),
                  sub: `${capturedDebriefDeals.length} debrief${capturedDebriefDeals.length === 1 ? '' : 's'} captured`,
                  deals: overdueDebriefDeals,
                  icon: Clock,
                  accent: overdueDebriefDeals.length > 0 ? 'text-[#B45309]' : 'text-[#12804A]',
                  focal: true,
                },
              ].map((tile, idx) => {
                const Icon = tile.icon;
                return (
                  <button
                    key={tile.label}
                    type="button"
                    onClick={() =>
                      setDrawer({
                        title: `${tile.label}: ${tile.value}`,
                        subtitle: tile.sub,
                        deals: tile.deals,
                      })
                    }
                    className={`group rounded-xl lg:rounded-none px-2.5 py-2 lg:py-0.5 text-left transition hover:bg-[#F3EFFE]/80 lg:hover:bg-transparent cursor-pointer min-w-0 ${
                      idx === 0 ? 'lg:pl-0 lg:pr-5' : idx === 4 ? 'lg:pl-5 lg:pr-0' : 'lg:px-5'
                    } ${tile.focal ? 'col-span-2 lg:col-span-1 iphone-span-2 border-t border-[#ECEEF4] pt-3 lg:border-t-0 lg:pt-0.5' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                        {tile.label}
                      </span>
                      <Icon className="h-3.5 w-3.5 shrink-0 text-[#6B7280] group-hover:text-[#7C3AED] transition-colors" />
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 lg:block">
                      <div className={`font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none tabular-nums ${tile.accent}`}>
                        {tile.value}
                      </div>
                      <div className="text-[10.5px] sm:text-[11px] text-[#4B5563] leading-snug lg:mt-1.5">
                        {tile.sub}
                      </div>
                    </div>
                    <div className="desktop-only-view mt-1.5 inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#6D28D9] group-hover:translate-x-0.5 transition-transform">
                      Inspect deals <ArrowRight className="h-3 w-3" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Desktop Team Rep Rollup Table (Auditable Metrics Only) */}
          <div className="desktop-only-view glass-card overflow-hidden rounded-2xl">
            <div className="flex items-center justify-between border-b border-[#ECEEF4] bg-[#F8F9FC]/70 px-5 py-3">
              <span className="text-xs font-bold text-[#111827]">Rep Breakdown</span>
              <span className="text-[11px] text-[#6B7280]">
                Click a rep name to filter, or click any metric to inspect deals
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F6F7FB]">
                  <tr className="border-b border-[#ECEEF4] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                    <th className="px-5 py-3.5">Rep</th>
                    <th className="px-5 py-3.5 text-right">Active Deals</th>
                    <th className="px-5 py-3.5 text-right">Active Pipeline</th>
                    <th className="px-5 py-3.5 text-right">Commit Backed</th>
                    <th className="px-5 py-3.5 text-right">Debriefs</th>
                    <th className="px-5 py-3.5">
                      Verified Evidence ({activeFrameworkLabel})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF4] text-xs">
                  {reps.map((r) => {
                    const ratio =
                      r.totalPossibleLetters > 0
                        ? Math.min(100, Math.round((r.confirmedLetters / r.totalPossibleLetters) * 100))
                        : 0;
                    return (
                      <tr key={r.owner} className="hover:bg-[#F3EFFE]/70 transition-colors">
                        <td className="px-5 py-3.5 align-middle">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedRep(selectedRep === r.owner ? 'ALL' : r.owner)
                            }
                            className="font-display text-sm font-bold text-[#111827] hover:text-[#6D28D9] hover:underline cursor-pointer"
                          >
                            {r.owner}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — ${r.activeDeals.length} Active Deal${r.activeDeals.length === 1 ? '' : 's'}`,
                                subtitle: `${r.deals.length} total assigned account${r.deals.length === 1 ? '' : 's'}.`,
                                deals: r.activeDeals.length > 0 ? r.activeDeals : r.deals,
                              })
                            }
                            className="font-semibold text-[#111827] hover:text-[#6D28D9] cursor-pointer tabular-nums"
                          >
                            {r.activeDeals.length}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — ${formatCompactUsd(r.pipeline)} Active Pipeline`,
                                subtitle: 'Active accounts contributing to rep pipeline.',
                                deals: r.activeDeals.length > 0 ? r.activeDeals : r.deals,
                              })
                            }
                            className="font-bold text-[#7C3AED] hover:underline cursor-pointer tabular-nums"
                          >
                            {formatCompactUsd(r.pipeline)}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right">
                          {r.commitDeals.length === 0 ? (
                            <span className="text-[#6B7280]">No commit</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setDrawer({
                                  title: `${r.owner} — Commit Deals (${r.commitBackedDeals.length}/${r.commitDeals.length} Backed)`,
                                  subtitle:
                                    r.commitAtRiskDeals.length > 0
                                      ? `${r.commitAtRiskDeals.length} commit deal${r.commitAtRiskDeals.length === 1 ? '' : 's'} under 6/8 buyer-confirmed letters.`
                                      : 'All commit deals backed by 6+ confirmed letters.',
                                  deals: r.commitDeals,
                                })
                              }
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold cursor-pointer tabular-nums ${
                                r.commitAtRiskDeals.length > 0
                                  ? 'border-[#8C2434]/25 bg-[#FAF0F1] text-[#8C2434]'
                                  : 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
                              }`}
                            >
                              {r.commitBackedDeals.length}/{r.commitDeals.length}
                              {r.commitAtRiskDeals.length > 0 ? ' · At risk' : ' · Verified'}
                            </button>
                          )}
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — Debrief Coverage`,
                                subtitle: `${r.capturedDebriefDeals.length} captured · ${r.overdueDebriefDeals.length} overdue`,
                                deals:
                                  r.overdueDebriefDeals.length > 0
                                    ? r.overdueDebriefDeals
                                    : r.deals,
                              })
                            }
                            className="inline-flex items-center gap-1.5 font-semibold cursor-pointer tabular-nums"
                          >
                            <span className="text-[#12804A]">
                              {r.capturedDebriefDeals.length} captured
                            </span>
                            {r.overdueDebriefDeals.length > 0 && (
                              <span className="rounded-md border border-[#F59E0B]/40 bg-[#FEF3C7] px-1.5 py-0.5 text-[10.5px] font-bold text-[#92400E]">
                                {r.overdueDebriefDeals.length} overdue
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle min-w-[240px]">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — ${r.confirmedLetters} of ${r.totalPossibleLetters} Confirmed`,
                                subtitle: `${r.writtenConfirmedLetters} written confirmed · ${r.buyerStatedLetters} buyer stated (${activeFrameworkLabel}).`,
                                deals: r.deals,
                              })
                            }
                            className="flex w-full items-center gap-3 text-left group cursor-pointer"
                          >
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#ECEEF4]">
                              <div
                                className="h-full rounded-full bg-[#19674B] transition-all duration-300"
                                style={{ width: `${ratio}%` }}
                              />
                            </div>
                            <span className="shrink-0 text-[11px] font-semibold text-[#111827] group-hover:text-[#6D28D9] group-hover:underline tabular-nums">
                              {ratio}% ({r.confirmedLetters}/{r.totalPossibleLetters})
                            </span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Collapsible Rep Cards (Auditable Metrics Only) */}
          <div className="mobile-only-view space-y-2.5">
            {reps.map((r, idx) => {
              const ratio =
                r.totalPossibleLetters > 0
                  ? Math.min(100, Math.round((r.confirmedLetters / r.totalPossibleLetters) * 100))
                  : 0;
              const defaultOpen = idx === 0;
              const isOpen = r.owner in expandedRepOwners ? expandedRepOwners[r.owner] : defaultOpen;

              return (
                <div key={`mob-rep-${r.owner}`} className="glass-card overflow-hidden rounded-2xl !p-0">
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedRep(selectedRep === r.owner ? 'ALL' : r.owner)
                        }
                        className="min-w-0 truncate font-display text-sm sm:text-base font-bold text-[#111827] hover:text-[#6D28D9] hover:underline cursor-pointer text-left"
                      >
                        {r.owner}
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: `${r.owner} — ${formatCompactUsd(r.pipeline)} Active Pipeline`,
                              subtitle: 'Active accounts contributing to rep pipeline.',
                              deals: r.activeDeals.length > 0 ? r.activeDeals : r.deals,
                            })
                          }
                          className="compact-pill rounded-md bg-[#F3EFFE] border border-[#8B5CF6]/40 px-2 py-0.5 text-[11px] font-bold text-[#6D28D9] tabular-nums cursor-pointer"
                        >
                          {formatCompactUsd(r.pipeline)}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleRepCard(r.owner, defaultOpen)}
                          aria-expanded={isOpen}
                          aria-label={isOpen ? `Collapse ${r.owner}` : `Expand ${r.owner}`}
                          className="compact-pill rounded-lg p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                        >
                          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setDrawer({
                          title: `${r.owner} — ${r.confirmedLetters} of ${r.totalPossibleLetters} Confirmed`,
                          subtitle: `${r.writtenConfirmedLetters} written · ${r.buyerStatedLetters} buyer stated (${activeFrameworkLabel}).`,
                          deals: r.deals,
                        })
                      }
                      className="w-full space-y-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#4B5563]">
                          Verified Evidence ({activeFrameworkLabel})
                        </span>
                        <span className="font-bold text-[#6D28D9] tabular-nums">
                          {ratio}% ({r.confirmedLetters}/{r.totalPossibleLetters})
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#ECEEF4]">
                        <div
                          className="h-full rounded-full bg-[#19674B] transition-all duration-300"
                          style={{ width: `${ratio}%` }}
                        />
                      </div>
                    </button>

                    {isOpen && (
                      <div className="animate-accordion grid grid-cols-3 keep-3-col gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: `${r.owner} — ${r.activeDeals.length} Active Deals`,
                              subtitle: `${r.deals.length} total accounts assigned.`,
                              deals: r.activeDeals.length > 0 ? r.activeDeals : r.deals,
                            })
                          }
                          className="glass-inset rounded-xl px-2.5 py-2 text-left cursor-pointer"
                        >
                          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                            Active
                          </div>
                          <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                            {r.activeDeals.length} deals
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: `${r.owner} — Commit Coverage`,
                              subtitle: `${r.commitBackedDeals.length} of ${r.commitDeals.length} backed by 6+ confirmed letters.`,
                              deals: r.commitDeals,
                            })
                          }
                          className="glass-inset rounded-xl px-2.5 py-2 text-left cursor-pointer"
                        >
                          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                            Commit
                          </div>
                          <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                            {r.commitBackedDeals.length}/{r.commitDeals.length}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: `${r.owner} — Overdue Debriefs`,
                              subtitle: `${r.capturedDebriefDeals.length} captured · ${r.overdueDebriefDeals.length} overdue`,
                              deals:
                                r.overdueDebriefDeals.length > 0
                                  ? r.overdueDebriefDeals
                                  : r.deals,
                            })
                          }
                          className="glass-inset rounded-xl px-2.5 py-2 text-left cursor-pointer"
                        >
                          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                            Overdue
                          </div>
                          <div
                            className={`mt-0.5 text-xs font-bold tabular-nums ${
                              r.overdueDebriefDeals.length > 0 ? 'text-[#B45309]' : 'text-[#12804A]'
                            }`}
                          >
                            {r.overdueDebriefDeals.length} debriefs
                          </div>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Deal-by-Deal Evidence & Debrief Table (VP Sales Core Audit View) */}
          <div className="glass-card overflow-hidden rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEEF4] bg-[#F8F9FC]/70 px-5 py-3.5">
              <div>
                <h3 className="font-display text-base font-bold text-[#111827]">
                  Deal Evidence &amp; Debrief Status
                </h3>
                <p className="text-[11px] text-[#4B5563]">
                  One row per deal — buyer-confirmed written proof vs. verbal claims vs. missing assumptions, commit verdict, and debrief status.
                </p>
              </div>
              <span className="rounded-md border border-[#8B5CF6]/35 bg-[#F3EFFE] px-2.5 py-1 text-[11px] font-semibold text-[#6D28D9] tabular-nums">
                {orderedDeals.length} deal{orderedDeals.length === 1 ? '' : 's'}
                {selectedRep !== 'ALL' ? ` · ${selectedRep}` : ''}
              </span>
            </div>

            {/* Desktop Deal Evidence & Debrief Table */}
            <div className="desktop-only-view overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F6F7FB]">
                  <tr className="border-b border-[#ECEEF4] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                    <th className="px-5 py-3">Account &amp; Rep</th>
                    <th className="px-5 py-3">Evidence Confirmed vs. Missing</th>
                    <th className="px-5 py-3">Commit Verdict</th>
                    <th className="px-5 py-3">Debrief Status</th>
                    <th className="px-5 py-3 text-right">Deal Brief</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF4] text-xs">
                  {orderedDeals.map((acc) => {
                    const items = mapQualificationToFramework(
                      acc.qualification.letters,
                      framework,
                      customCriteria
                    );
                    const ev = summarizeEvidence(items);
                    const verdict = getCommitVerdict(acc);
                    const debriefStatus = getDebriefStatus(acc);
                    const isLeave = acc.timingVerdict === 'Leave until';

                    return (
                      <tr
                        key={`s1-deal-${acc.id}`}
                        onClick={() =>
                          setDrawer({
                            title: acc.qualification.dealName,
                            subtitle: `${acc.qualification.ownerName} · ${formatCompactUsd(acc.qualification.dealValueUsd)} · ${verdict} · ${acc.qualification.targetCloseQuarter}`,
                            deals: [acc],
                          })
                        }
                        className={`cursor-pointer transition-colors hover:bg-[#F3EFFE]/70 ${
                          isLeave ? 'opacity-75' : ''
                        }`}
                      >
                        <td className="px-5 py-3.5 align-middle min-w-[210px]">
                          <div className="flex items-center gap-3">
                            <div
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-xs font-bold ${
                                isLeave
                                  ? 'border border-[#ECEEF4] bg-[#ECEEF4] text-[#4B5563]'
                                  : 'border border-[#8B5CF6]/45 bg-[#111827] text-[#C4B5FD] shadow-sm'
                              }`}
                            >
                              {getCompanyInitials(acc.name)}
                            </div>
                            <div className="min-w-0">
                              <div className="font-display text-sm font-bold text-[#111827]">
                                {acc.name}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#4B5563] tabular-nums">
                                {acc.qualification.ownerName} · {formatCompactUsd(acc.qualification.dealValueUsd)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 align-middle min-w-[260px]">
                          <div className="space-y-1.5">
                            {/* 4-state stacked bar */}
                            <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#ECEEF4]">
                              {ev.writtenConfirmed > 0 && (
                                <div
                                  title={`${ev.writtenConfirmed} Confirmed`}
                                  className="h-full bg-[#12804A]"
                                  style={{ width: `${(ev.writtenConfirmed / Math.max(1, ev.total)) * 100}%` }}
                                />
                              )}
                              {ev.buyerStated > 0 && (
                                <div
                                  title={`${ev.buyerStated} Buyer stated`}
                                  className="h-full bg-[#F59E0B]"
                                  style={{ width: `${(ev.buyerStated / Math.max(1, ev.total)) * 100}%` }}
                                />
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] tabular-nums">
                              <span
                                className={`font-semibold ${
                                  ev.confirmed > 0 ? 'text-[#12804A]' : 'text-[#6B7280]'
                                }`}
                              >
                                {ev.confirmed}/{ev.total} confirmed
                              </span>
                              <span className="text-[#D1D5DB]">·</span>
                              <span className="font-medium text-[#986108]">
                                {ev.buyerStated} buyer stated
                              </span>
                              <span className="text-[#D1D5DB]">·</span>
                              <span
                                className={
                                  ev.missing > 0
                                    ? 'font-semibold text-[#8C2434]'
                                    : 'text-[#6B7280]'
                                }
                              >
                                {ev.missing} missing
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${getCommitVerdictBadgeClass(verdict)}`}
                          >
                            {verdict === 'Commit · At Risk' && (
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                            )}
                            {verdict === 'Commit · Verified' && (
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                            )}
                            {verdict}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${getDebriefBadgeClass(debriefStatus)}`}
                          >
                            {debriefStatus === 'Captured' ? (
                              <Mic className="h-3 w-3 shrink-0" />
                            ) : debriefStatus === 'Overdue debrief' ? (
                              <MicOff className="h-3 w-3 shrink-0" />
                            ) : (
                              <Clock className="h-3 w-3 shrink-0" />
                            )}
                            {debriefStatus}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onJumpToAccountBrief(acc.id);
                            }}
                            className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#111827] hover:text-[#6D28D9] cursor-pointer"
                          >
                            Open Brief
                            <ExternalLink className="h-3 w-3 text-[#6D28D9]" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Deal Evidence & Debrief Cards */}
            <div className="mobile-only-view divide-y divide-[#ECEEF4]">
              {orderedDeals.map((acc) => {
                const items = mapQualificationToFramework(
                  acc.qualification.letters,
                  framework,
                  customCriteria
                );
                const ev = summarizeEvidence(items);
                const verdict = getCommitVerdict(acc);
                const debriefStatus = getDebriefStatus(acc);

                return (
                  <div key={`mob-s1-deal-${acc.id}`} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-[#111827] truncate">
                          {acc.name}
                        </div>
                        <div className="text-[11px] text-[#4B5563]">
                          {acc.qualification.ownerName} · {formatCompactUsd(acc.qualification.dealValueUsd)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onJumpToAccountBrief(acc.id)}
                        className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111827] cursor-pointer"
                      >
                        Brief <ExternalLink className="h-3 w-3 text-[#6D28D9]" />
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${getCommitVerdictBadgeClass(verdict)}`}
                      >
                        {verdict}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${getDebriefBadgeClass(debriefStatus)}`}
                      >
                        {debriefStatus}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#4B5563] tabular-nums">
                      <strong className="text-[#12804A]">{ev.confirmed}/{ev.total} confirmed</strong>
                      {ev.writtenConfirmed > 0 ? ` (${ev.writtenConfirmed} written)` : ''} ·{' '}
                      <span className="text-[#986108]">{ev.buyerStated} buyer stated</span> ·{' '}
                      <span className={ev.missing > 0 ? 'font-semibold text-[#8C2434]' : ''}>
                        {ev.missing} missing
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 2: DEAL EVIDENCE — EXECUTIVE TABLE (Zero % Deal Health Score)
         ==================================================================== */}
      {step === 2 && (
        <div className="space-y-5">
          {/* Editorial Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <span className="eyebrow-rule">Step 2 · Deal Evidence Review</span>
              <h2 className="font-display mt-2 text-3xl sm:text-4xl font-bold leading-tight text-[#111827]">
                Deal Evidence Review
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
                Review every deal letter by letter — click any colored square or row to read the buyer&rsquo;s exact words and coaching prompts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-3 py-1.5 text-xs font-semibold text-[#6D28D9]">
                Methodology: {activeFrameworkLabel}
              </span>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Team &amp; Pipeline
              </button>
            </div>
          </div>

          {/* Glossy Liquid Glass KPI Strip (Every number clickable — Behaviour 9) */}
          <div className="glass-card rounded-2xl px-4 py-3.5 md:px-6 md:py-4">
            <div className="grid grid-cols-2 keep-2-col gap-3 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-[#ECEEF4]">
              <button
                type="button"
                onClick={() =>
                  setDrawer({
                    title: `Active Deals (${activeDeals.length})`,
                    subtitle: `${formatCompactUsd(totalPipeline)} total active pipeline under review`,
                    deals: activeDeals,
                  })
                }
                className="group min-w-0 lg:pr-5 text-left cursor-pointer"
              >
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                  Active Deals
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#111827] tabular-nums group-hover:text-[#7C3AED] transition-colors">
                    {activeDeals.length}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#4B5563] leading-tight">
                    {formatCompactUsd(totalPipeline)}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setDrawer({
                    title: `Commit At Risk (${commitAtRiskDeals.length})`,
                    subtitle: 'Commit deals with fewer than 6 of 8 buyer-confirmed letters.',
                    deals: commitAtRiskDeals,
                  })
                }
                className="group min-w-0 lg:px-5 text-left cursor-pointer"
              >
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                  Commit At Risk
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span
                    className={`font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none tabular-nums ${
                      commitAtRiskDeals.length > 0 ? 'text-[#8C2434]' : 'text-[#12804A]'
                    }`}
                  >
                    {commitAtRiskDeals.length}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#4B5563] leading-tight">&lt;6/8 letters</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setDrawer({
                    title: `Evidence-Backed Commit (${commitBackedDeals.length})`,
                    subtitle: `${formatCompactUsd(commitBackedValue)} backed by 6+ confirmed letters`,
                    deals: commitBackedDeals,
                  })
                }
                className="group min-w-0 lg:px-5 text-left cursor-pointer"
              >
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                  Backed Commit
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#12804A] tabular-nums">
                    {commitBackedDeals.length}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#4B5563] leading-tight">
                    {formatCompactUsd(commitBackedValue)}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setDrawer({
                    title: `Overdue Debriefs (${overdueDebriefDeals.length})`,
                    subtitle: `${capturedDebriefDeals.length} debrief${capturedDebriefDeals.length === 1 ? '' : 's'} captured across current view`,
                    deals: overdueDebriefDeals,
                  })
                }
                className="group min-w-0 lg:pl-5 text-left cursor-pointer"
              >
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                  Overdue Debriefs
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span
                    className={`font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none tabular-nums ${
                      overdueDebriefDeals.length > 0 ? 'text-[#B45309]' : 'text-[#12804A]'
                    }`}
                  >
                    {overdueDebriefDeals.length}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#4B5563] leading-tight">
                    {capturedDebriefDeals.length} captured
                  </span>
                </div>
              </button>
            </div>
          </div>

          {/* Muted Venetian Crimson Commit Warning Banner (clickable!) */}
          {commitAtRiskDeals.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setDrawer({
                  title: `Commit warning — ${commitAtRiskDeals.length} deal${commitAtRiskDeals.length > 1 ? 's' : ''}`,
                  subtitle:
                    'Commit deals with fewer than 6 of 8 buyer-confirmed letters. Ask for the buyer’s words before keeping in forecast.',
                  deals: commitAtRiskDeals,
                })
              }
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#8C2434]/22 bg-[#FAF0F1] px-4 py-3.5 text-left text-xs text-[#8C2434] shadow-xs transition hover:bg-[#F5E4E6] cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#8C2434]" />
                <span>
                  {commitAtRiskDeals.length === 1 ? (
                    <>
                      <strong>
                        {commitAtRiskDeals[0].name} (
                        {formatCompactUsd(commitAtRiskDeals[0].qualification.dealValueUsd)},{' '}
                        {countConfirmedMeddpicc(commitAtRiskDeals[0])} of 8 confirmed)
                      </strong>{' '}
                      is in commit with fewer than 6 in 8 letters confirmed by the buyer. Ask for
                      the buyer&rsquo;s words before it stays in the forecast.
                    </>
                  ) : (
                    <>
                      <strong>
                        {commitAtRiskDeals.length} Commit deals (
                        {formatCompactUsd(
                          commitAtRiskDeals.reduce((s, d) => s + d.qualification.dealValueUsd, 0)
                        )}
                        )
                      </strong>{' '}
                      have fewer than 6 in 8 letters confirmed by the buyer. Ask for the buyer&rsquo;s
                      words before they stay in the forecast.
                    </>
                  )}
                </span>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#8C2434]" />
            </button>
          )}

          {/* "SEE EVERY DEAL ON ONE LETTER" Architectural Filter Bar — Sleek 1-row horizontal scroll on phone */}
          <div className="glass-card flex items-center gap-2 rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3">
            <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
              Filter
            </span>
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap py-0.5">
              <button
                type="button"
                onClick={() => setSelectedLetterFilter(null)}
                className={`compact-pill shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                  selectedLetterFilter === null ? 'btn-claret' : 'btn-parchment text-[#4B5563]'
                }`}
              >
                All
              </button>
              {sampleFrameworkItems.map((it) => {
                const key = `${it.displayCode}-${it.displayName}`;
                const active = selectedLetterFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    title={`${it.displayCode} — ${it.displayName}`}
                    onClick={() => setSelectedLetterFilter(active ? null : key)}
                    className={`compact-pill shrink-0 inline-flex items-center justify-center rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                      active ? 'btn-claret' : 'btn-parchment text-[#2A2724]'
                    }`}
                  >
                    <span>{it.displayCode}</span>
                    {active && (
                      <span className="ml-1.5 text-[11px] font-semibold text-[#C4B5FD]">
                        · {it.displayName}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Desktop Single-Row Deal Evidence & Debrief Table */}
          <div className="desktop-only-view glass-card overflow-hidden rounded-2xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F6F7FB]">
                  <tr className="border-b border-[#ECEEF4] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                    <th className="px-5 py-3.5">Account &amp; Rep</th>
                    <th className="px-5 py-3.5">Commit Verdict</th>
                    <th className="px-5 py-3.5">
                      {activeFrameworkLabel}, Confirmed vs. Missing
                    </th>
                    <th className="px-5 py-3.5">Debrief Status</th>
                    <th className="px-5 py-3.5">Biggest Gap &amp; Brief</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF4]">
                  {orderedDeals.map((acc) => {
                    const items = mapQualificationToFramework(
                      acc.qualification.letters,
                      framework,
                      customCriteria
                    );
                    const ev = summarizeEvidence(items);
                    const verdict = getCommitVerdict(acc);
                    const debriefStatus = getDebriefStatus(acc);
                    const isLeave = acc.timingVerdict === 'Leave until';

                    const filteredSingle = selectedLetterFilter
                      ? items.find((i) => `${i.displayCode}-${i.displayName}` === selectedLetterFilter)
                      : null;

                    return (
                      <tr
                        key={acc.id}
                        onClick={() =>
                          setDrawer({
                            title: acc.qualification.dealName,
                            subtitle: `${acc.qualification.ownerName} · ${formatCompactUsd(acc.qualification.dealValueUsd)} · ${verdict} · ${acc.qualification.targetCloseQuarter}`,
                            deals: [acc],
                            highlightLetter: selectedLetterFilter || undefined,
                          })
                        }
                        className={`cursor-pointer transition-colors hover:bg-[#F3EFFE]/75 ${
                          isLeave ? 'opacity-70' : ''
                        }`}
                      >
                        <td className="px-5 py-3.5 align-middle min-w-[210px]">
                          <div className="flex items-center gap-3">
                            <div
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-xs font-bold ${
                                isLeave
                                  ? 'border border-[#ECEEF4] bg-[#ECEEF4] text-[#4B5563]'
                                  : 'border border-[#8B5CF6]/45 bg-[#111827] text-[#C4B5FD] shadow-sm'
                              }`}
                            >
                              {getCompanyInitials(acc.name)}
                            </div>
                            <div className="min-w-0">
                              <div className="font-display text-sm font-bold text-[#111827] hover:text-[#6D28D9] hover:underline">
                                {acc.name}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#4B5563] tabular-nums">
                                {acc.qualification.ownerName} · {formatCompactUsd(acc.qualification.dealValueUsd)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${getCommitVerdictBadgeClass(verdict)}`}
                          >
                            {verdict === 'Commit · At Risk' && (
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                            )}
                            {verdict === 'Commit · Verified' && (
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                            )}
                            {verdict}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 align-middle min-w-[310px]">
                          {filteredSingle ? (
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDrawer({
                                    title: `${acc.name} — ${filteredSingle.displayCode}: ${filteredSingle.displayName}`,
                                    subtitle: `Status: ${filteredSingle.status}`,
                                    deals: [acc],
                                    highlightLetter: `${filteredSingle.displayCode}-${filteredSingle.displayName}`,
                                  });
                                }}
                                title={`${filteredSingle.displayName}: ${filteredSingle.status}`}
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[11px] font-bold text-white shadow-xs cursor-pointer"
                                style={{ backgroundColor: STATUS_META[filteredSingle.status].hex }}
                              >
                                {filteredSingle.displayCode}
                              </button>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <StatusPill status={filteredSingle.status} compact />
                                </div>
                                <p className="mt-0.5 line-clamp-1 text-[11px] text-[#4B5563]">
                                  {filteredSingle.evidence}
                                </p>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              <div className="flex flex-nowrap items-center gap-2">
                                <div className="inline-flex flex-nowrap items-center gap-1">
                                  {items.map((it) => (
                                    <button
                                      key={`${it.displayCode}-${it.displayName}`}
                                      type="button"
                                      title={`${it.displayName} — ${it.status}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setDrawer({
                                          title: `${acc.name} — ${it.displayCode}: ${it.displayName}`,
                                          subtitle: `Status: ${it.status} · ${acc.qualification.ownerName}`,
                                          deals: [acc],
                                          highlightLetter: `${it.displayCode}-${it.displayName}`,
                                        });
                                      }}
                                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[11px] font-bold text-white shadow-xs transition hover:scale-105 cursor-pointer"
                                      style={{ backgroundColor: STATUS_META[it.status].hex }}
                                    >
                                      {it.displayCode}
                                    </button>
                                  ))}
                                </div>
                                <span className="ml-1 min-w-[44px] text-xs font-bold text-[#2A2724] whitespace-nowrap tabular-nums">
                                  {ev.confirmed}/{ev.total}
                                </span>
                              </div>
                              <div className="text-[10.5px] text-[#4B5563] tabular-nums">
                                <span className="font-semibold text-[#12804A]">
                                  {ev.writtenConfirmed} written
                                </span>
                                {' · '}
                                <span className="font-medium text-[#986108]">
                                  {ev.buyerStated} buyer stated
                                </span>
                                {' · '}
                                <span className={ev.missing > 0 ? 'font-semibold text-[#8C2434]' : ''}>
                                  {ev.missing} missing
                                </span>
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${getDebriefBadgeClass(debriefStatus)}`}
                          >
                            {debriefStatus === 'Captured' ? (
                              <Mic className="h-3 w-3 shrink-0" />
                            ) : debriefStatus === 'Overdue debrief' ? (
                              <MicOff className="h-3 w-3 shrink-0" />
                            ) : (
                              <Clock className="h-3 w-3 shrink-0" />
                            )}
                            {debriefStatus}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-xs leading-snug text-[#4B5563] min-w-[230px]">
                          <div className="flex items-center justify-between gap-2.5">
                            <span className="line-clamp-2 min-w-0 flex-1">
                              {deriveBiggestGap(acc, framework, customCriteria)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToAccountBrief(acc.id);
                              }}
                              className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111827] hover:text-[#6D28D9] cursor-pointer"
                            >
                              Brief <ExternalLink className="h-3 w-3 text-[#6D28D9]" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Bottom Legend Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEEF4] bg-[#F3EFFE]/70 px-5 py-3 text-[11px] text-[#4B5563]">
              <div className="flex flex-wrap items-center gap-3.5">
                {(['Confirmed', 'Buyer stated', 'Hypothesis', 'Unknown'] as const).map((st) => (
                  <span key={st} className="inline-flex items-center gap-1.5 font-medium">
                    <span
                      className="h-2.5 w-2.5 rounded-[3px]"
                      style={{ backgroundColor: STATUS_META[st].hex }}
                    />
                    {st}
                  </span>
                ))}
              </div>
              <span className="text-[#6B7280]">Backed by buyer evidence — no arbitrary percentage score</span>
            </div>
          </div>

          {/* Mobile & iPhone 16 Pro Max Collapsible Deal Evidence Cards */}
          <div className="mobile-only-view space-y-2.5">
            {orderedDeals.map((acc, idx) => {
              const items = mapQualificationToFramework(
                acc.qualification.letters,
                framework,
                customCriteria
              );
              const ev = summarizeEvidence(items);
              const confirmedCount = ev.confirmed;
              const verdict = getCommitVerdict(acc);
              const debriefStatus = getDebriefStatus(acc);
              const isLeave = acc.timingVerdict === 'Leave until';
              const filteredSingle = selectedLetterFilter
                ? items.find((i) => `${i.displayCode}-${i.displayName}` === selectedLetterFilter)
                : null;
              const defaultOpen = idx === 0 || Boolean(filteredSingle);
              const isOpen = acc.id in expandedDealIds ? expandedDealIds[acc.id] : defaultOpen;

              return (
                <div
                  key={`mob-deal-${acc.id}`}
                  className={`glass-card rounded-2xl overflow-hidden !p-0 ${isLeave ? 'opacity-70' : ''}`}
                >
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleDealCard(acc.id, defaultOpen)}
                        className="flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl font-display text-[11px] font-bold ${
                            isLeave
                              ? 'border border-[#ECEEF4] bg-[#ECEEF4] text-[#4B5563]'
                              : 'border border-[#8B5CF6]/45 bg-[#111827] text-[#C4B5FD] shadow-sm'
                          }`}
                        >
                          {getCompanyInitials(acc.name)}
                        </div>
                        <div className="min-w-0">
                          <span className="font-display block truncate text-sm sm:text-base font-bold text-[#111827]">
                            {acc.name}
                          </span>
                          <div className="mt-0.5 truncate text-[11px] text-[#4B5563]">
                            {acc.qualification.ownerName} · {acc.qualification.targetCloseQuarter}
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDrawer({
                              title: `${acc.name} — ${formatCompactUsd(acc.qualification.dealValueUsd)}`,
                              subtitle: `${acc.qualification.ownerName} · ${verdict} · ${acc.qualification.targetCloseQuarter}`,
                              deals: [acc],
                              highlightLetter: selectedLetterFilter || undefined,
                            });
                          }}
                          className="compact-pill rounded-md px-1.5 py-0.5 text-xs font-bold text-[#111827] hover:text-[#6D28D9] hover:underline tabular-nums cursor-pointer"
                        >
                          {formatCompactUsd(acc.qualification.dealValueUsd)}
                        </button>
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${getCommitVerdictBadgeClass(verdict)}`}
                        >
                          {verdict}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleDealCard(acc.id, defaultOpen)}
                          aria-expanded={isOpen}
                          aria-label={isOpen ? `Collapse ${acc.name}` : `Expand ${acc.name}`}
                          className="compact-pill rounded-lg p-1 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                        >
                          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    {/* Interactive Colored Letter Squares Row — Compact 1-line fit on 430px */}
                    {filteredSingle ? (
                      <div className="glass-inset flex items-start gap-2.5 rounded-xl p-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: `${acc.name} — ${filteredSingle.displayCode}: ${filteredSingle.displayName}`,
                              subtitle: `Status: ${filteredSingle.status}`,
                              deals: [acc],
                              highlightLetter: `${filteredSingle.displayCode}-${filteredSingle.displayName}`,
                            })
                          }
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[10px] font-bold text-white shadow-xs cursor-pointer"
                          style={{ backgroundColor: STATUS_META[filteredSingle.status].hex }}
                        >
                          {filteredSingle.displayCode}
                        </button>
                        <div className="min-w-0 flex-1">
                          <StatusPill status={filteredSingle.status} compact />
                          <p className="mt-1 text-xs leading-snug text-[#2A2724] break-words">
                            {filteredSingle.evidence}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1 overflow-x-auto no-scrollbar">
                          {items.map((it) => (
                            <button
                              key={`mob-sq-${it.displayCode}-${it.displayName}`}
                              type="button"
                              title={`${it.displayName} — ${it.status}`}
                              onClick={() =>
                                setDrawer({
                                  title: `${acc.name} — ${it.displayCode}: ${it.displayName}`,
                                  subtitle: `Status: ${it.status} · ${acc.qualification.ownerName}`,
                                  deals: [acc],
                                  highlightLetter: `${it.displayCode}-${it.displayName}`,
                                })
                              }
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[10px] font-bold text-white shadow-xs transition active:scale-95 cursor-pointer"
                              style={{ backgroundColor: STATUS_META[it.status].hex }}
                            >
                              {it.displayCode}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDrawer({
                              title: `${acc.name} — ${confirmedCount} of ${items.length} Confirmed`,
                              subtitle: `${acc.qualification.ownerName} · ${formatCompactUsd(acc.qualification.dealValueUsd)} · ${activeFrameworkLabel}`,
                              deals: [acc],
                            });
                          }}
                          className="compact-pill shrink-0 rounded-md bg-white border border-[#ECEEF4] px-2 py-0.5 text-[10.5px] font-bold text-[#2A2724] hover:border-[#8B5CF6]/50 hover:text-[#6D28D9] tabular-nums cursor-pointer"
                        >
                          {confirmedCount}/{items.length}
                        </button>
                      </div>
                    )}

                    {/* Collapsible Detail Section */}
                    {isOpen && (
                      <div className="animate-accordion space-y-2.5 border-t border-[#ECEEF4] pt-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${getDebriefBadgeClass(debriefStatus)}`}
                          >
                            {debriefStatus}
                          </span>
                          <span className="text-[#4B5563] tabular-nums">
                            {ev.writtenConfirmed} written · {ev.buyerStated} stated · {ev.missing} missing
                          </span>
                        </div>
                        <div className="glass-tint-violet rounded-xl p-3 text-xs">
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                            Biggest gap
                          </div>
                          <p className="mt-0.5 font-medium text-[#2A2724] leading-snug">
                            {deriveBiggestGap(acc, framework, customCriteria)}
                          </p>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: acc.qualification.dealName,
                                subtitle: `${acc.qualification.ownerName} · ${formatCompactUsd(acc.qualification.dealValueUsd)} · ${verdict} · ${acc.qualification.targetCloseQuarter}`,
                                deals: [acc],
                                highlightLetter: selectedLetterFilter || undefined,
                              })
                            }
                            className="btn-parchment flex items-center justify-center gap-1.5 rounded-[10px] py-2 text-xs font-semibold cursor-pointer"
                          >
                            Evidence
                          </button>
                          <button
                            type="button"
                            onClick={() => onJumpToAccountBrief(acc.id)}
                            className="btn-sage flex items-center justify-center gap-1.5 rounded-[10px] py-2 text-xs font-semibold cursor-pointer"
                          >
                            Open Brief <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Mobile Legend Pill Strip */}
            <div className="glass-inset flex flex-wrap items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[11px] text-[#4B5563]">
              {(['Confirmed', 'Buyer stated', 'Hypothesis', 'Unknown'] as const).map((st) => (
                <span key={`mob-leg-${st}`} className="inline-flex items-center gap-1 font-medium">
                  <span
                    className="h-2.5 w-2.5 rounded-[3px]"
                    style={{ backgroundColor: STATUS_META[st].hex }}
                  />
                  {st}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          COACHING & RISK SLIDE-OVER DRAWER (Travertine Silk & 18K Gold Dock)
         ==================================================================== */}
      {drawer && (
        <div
          onClick={() => setDrawer(null)}
          className="fixed inset-0 z-50 flex justify-end bg-[#111827]/45 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="glass-dock animate-glass-in h-full w-full max-w-md overflow-y-auto p-6 sm:p-7 text-[#111827]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#ECEEF4] pb-4">
              <div className="min-w-0">
                <span className="eyebrow-rule">Evidence &amp; Coaching Review</span>
                <h3 className="font-display mt-1 text-xl font-bold leading-snug text-[#111827]">{drawer.title}</h3>
                <p className="mt-1 text-xs text-[#4B5563]">{drawer.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setDrawer(null)}
                className="btn-parchment compact-pill shrink-0 rounded-lg p-1.5 text-[#4B5563] hover:text-[#111827] cursor-pointer"
                aria-label="Close drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              {drawer.deals.length === 0 ? (
                <div className="glass-inset rounded-xl p-6 text-center text-xs text-[#4B5563]">
                  No deals currently meet this criteria. Confirm buyer evidence in the AE
                  Qualification Wheel to back Commit with proof.
                </div>
              ) : (
                drawer.deals.map((deal) => {
                  const items = mapQualificationToFramework(
                    deal.qualification.letters,
                    framework,
                    customCriteria
                  );
                  const visible = items.filter(
                    (i) =>
                      !drawer.highlightLetter ||
                      `${i.displayCode}-${i.displayName}` === drawer.highlightLetter
                  );
                  return (
                    <div key={deal.id} className="glass-inset rounded-2xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#8B5CF6]/45 bg-[#111827] font-display text-xs font-bold text-[#C4B5FD] shadow-sm">
                            {getCompanyInitials(deal.name)}
                          </div>
                          <div className="font-display truncate text-base font-bold text-[#111827]">
                            {deal.name}
                          </div>
                        </div>
                        <span className="text-xs font-bold text-[#7C3AED] tabular-nums">
                          {formatCompactUsd(deal.qualification.dealValueUsd)}
                        </span>
                      </div>
                      <div className="text-xs text-[#4B5563]">
                        Owner: {deal.qualification.ownerName} · Stage: {getEffectiveStage(deal)} ·{' '}
                        {deal.qualification.targetCloseQuarter}
                      </div>

                      <div className="space-y-2 pt-0.5">
                        {visible.map((it) => {
                          const needsCoaching = !isWrittenConfirmed(it.status);
                          return (
                            <div
                              key={`${it.displayCode}-${it.displayName}`}
                              className={`rounded-xl p-3 text-xs ${
                                needsCoaching
                                  ? 'glass-tint-violet'
                                  : 'border border-[#ECEEF4] bg-white'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[#111827]">
                                  {it.displayCode} · {it.displayName}
                                </span>
                                <StatusPill status={it.status} compact />
                              </div>
                              <p className="mt-1.5 text-[#2A2724] leading-relaxed">{it.evidence}</p>
                              {needsCoaching && (
                                <div className="mt-2 space-y-1 border-t border-[#8B5CF6]/30 pt-2 text-[11px]">
                                  <p className="font-semibold text-[#6D28D9]">
                                    Missing: {it.whatIsMissing}
                                  </p>
                                  <p className="font-medium text-[#111827]">
                                    Coach rep to ask: &ldquo;{it.closingQuestion}&rdquo;
                                  </p>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setDrawer(null);
                          onJumpToAccountBrief(deal.id);
                        }}
                        className="btn-claret w-full rounded-[10px] py-2.5 text-xs font-semibold cursor-pointer"
                      >
                        Inspect Deal in AE Workspace
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
