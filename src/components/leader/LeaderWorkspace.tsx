import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Layers,
  ShieldCheck,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { AccountRecord, FrameworkKey, MeddpiccLetter } from '../../types/whyline';
import {
  FRAMEWORK_LABELS,
  mapQualificationToFramework,
  STATUS_META,
} from '../../services/frameworkMapper';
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

function formatCompactUsd(value: number): string {
  if (value >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(1)}M`;
  }
  return `$${Math.round(value / 1000)}k`;
}

function isConfirmedOrVerbal(status: string): boolean {
  return status === 'Confirmed' || status === 'Confirmed verbal';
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
    if (!isConfirmedOrVerbal(item.status)) {
      return item.whatIsMissing && item.whatIsMissing !== 'None.'
        ? item.whatIsMissing
        : `${item.name} not confirmed`;
    }
  }
  const mapped = mapQualificationToFramework(acc.qualification.letters, framework, customCriteria);
  const firstGap = mapped.find((m) => !isConfirmedOrVerbal(m.status));
  return firstGap ? `${firstGap.displayName} not confirmed` : 'All letters verified by buyer';
}

function getEffectiveStage(acc: AccountRecord): 'Commit' | 'Best case' | 'Pipeline' {
  return acc.qualification.dealStage || (acc.timingVerdict === 'Leave until' ? 'Pipeline' : 'Best case');
}

function getStageBadgeClass(stage: 'Commit' | 'Best case' | 'Pipeline', isUnverifiedCommit: boolean): string {
  if (stage === 'Commit') {
    return isUnverifiedCommit
      ? 'border-[#8C2434]/22 bg-[#FAF0F1] text-[#8C2434]'
      : 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]';
  }
  if (stage === 'Best case') {
    return 'border-[#8B5CF6]/40 bg-[#F3EFFE] text-[#6D28D9]';
  }
  return 'border-[#ECEEF4] bg-[#F3EFFE] text-[#4B5563]';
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
  const [selectedLetterFilter, setSelectedLetterFilter] = useState<string | null>(null);
  const [expandedDealIds, setExpandedDealIds] = useState<Record<string, boolean>>({});
  const [expandedRepOwners, setExpandedRepOwners] = useState<Record<string, boolean>>({});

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

  const activeDeals = useMemo(
    () => accounts.filter((a) => a.timingVerdict !== 'Leave until'),
    [accounts]
  );

  const orderedDeals = useMemo(
    () =>
      [...accounts].sort((a, b) => {
        const sA = STAGE_ORDER[getEffectiveStage(a)];
        const sB = STAGE_ORDER[getEffectiveStage(b)];
        if (sA !== sB) return sA - sB;
        return b.qualification.dealValueUsd - a.qualification.dealValueUsd;
      }),
    [accounts]
  );

  const countConfirmedMeddpicc = (a: AccountRecord) =>
    Object.values(a.qualification.letters).filter((l) => isConfirmedOrVerbal(l.status)).length;

  const totalPipeline = activeDeals.reduce((sum, a) => sum + a.qualification.dealValueUsd, 0);

  const commitDeals = accounts.filter((a) => getEffectiveStage(a) === 'Commit');
  const totalCommitValue = commitDeals.reduce((s, a) => s + a.qualification.dealValueUsd, 0);

  // Commit deals with >= 6 of 8 confirmed/verbal letters count as evidence-backed Commit
  const commitBackedDeals = commitDeals.filter((a) => countConfirmedMeddpicc(a) >= 6);
  const commitAtRiskDeals = commitDeals.filter((a) => countConfirmedMeddpicc(a) < 6);
  const commitBackedValue = commitBackedDeals.reduce((s, a) => s + a.qualification.dealValueUsd, 0);

  // Representative team breakdown (every cell clickable) — uses activeDeals to match Pipeline Added KPI
  const reps = useMemo(() => {
    const owners = Array.from(new Set(activeDeals.map((a) => a.qualification.ownerName)));
    return owners.map((owner, idx) => {
      const repDeals = activeDeals.filter((a) => a.qualification.ownerName === owner);
      const pipeline = repDeals.reduce((s, a) => s + a.qualification.dealValueUsd, 0);
      const totalPossibleLetters = repDeals.reduce(
        (s, a) => s + mapQualificationToFramework(a.qualification.letters, framework, customCriteria).length,
        0
      );
      const confirmedLetters = repDeals.reduce((s, a) => {
        const mapped = mapQualificationToFramework(a.qualification.letters, framework, customCriteria);
        return s + mapped.filter((m) => isConfirmedOrVerbal(m.status)).length;
      }, 0);
      const callsMade = 64 + repDeals.length * 14 - idx * 5;
      const meetingsBooked = Math.max(2, repDeals.length * 2 + 1);
      const hoursBack = 5 + repDeals.length;
      return {
        owner,
        deals: repDeals,
        pipeline,
        confirmedLetters,
        totalPossibleLetters,
        callsMade,
        meetingsBooked,
        hoursBack,
      };
    });
  }, [activeDeals, framework, customCriteria]);

  const totalHoursBack = reps.reduce((s, r) => s + r.hoursBack, 0);
  const totalCallsMade = reps.reduce((s, r) => s + r.callsMade, 0);
  const totalMeetingsBooked = reps.reduce((s, r) => s + r.meetingsBooked, 0);

  const managerPipelineRollup = useMemo(() => {
    const totalPipelineUsd = accounts.reduce((s, a) => s + (a.qualification?.dealValueUsd || 0), 0);
    let confirmed = 0;
    let total = 0;
    let pendingCrm = 0;
    for (const acc of accounts) {
      const mapped = mapQualificationToFramework(acc.qualification.letters, framework, customCriteria);
      total += mapped.length;
      confirmed += mapped.filter((m) => isConfirmedOrVerbal(m.status)).length;
      pendingCrm += acc.crmFields.filter((f) => f.status === 'Pending').length;
    }
    const qualPct = total > 0 ? Math.round((confirmed / total) * 100) : 0;
    return { totalPipelineUsd, confirmed, total, qualPct, pendingCrm };
  }, [accounts, framework, customCriteria]);

  const sampleFrameworkItems = orderedDeals[0]
    ? mapQualificationToFramework(orderedDeals[0].qualification.letters, framework, customCriteria)
    : [];

  const leaderFlowSteps = [
    {
      num: 1,
      title: 'Step 1 · Team Activity & Pipeline',
      shortTitle: '1. Team & Pipeline',
      hint: 'Calls, meetings, hours saved & commit coverage',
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

      {/* Sales Manager Pipeline & Qualification Rollup Bar (moved from Rep Accounts dashboard) */}
      <section
        aria-label="Manager pipeline and qualification rollup"
        className="gong-glass-sheet overflow-hidden rounded-2xl"
      >
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 divide-x divide-[#E9E3FC]/80">
          <div className="flex flex-col justify-center px-4 py-3.5">
            <span className="text-[11px] font-semibold text-[#4B5563]">Total Pipeline</span>
            <span className="mt-1 text-lg font-semibold leading-none text-[#111827] tabular-nums">
              {formatCompactUsd(managerPipelineRollup.totalPipelineUsd)}
            </span>
            <span className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
              {accounts.length} active accounts
            </span>
          </div>

          <div className="flex flex-col justify-center px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#4B5563]">Team Qualification</span>
              <span className="text-[10.5px] font-medium text-[#6B7280] tabular-nums">
                {managerPipelineRollup.total} criteria
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#ECEEF4]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#A78BFA] to-[#7C3AED]"
                style={{ width: `${Math.min(100, Math.max(4, managerPipelineRollup.qualPct))}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5 text-[11px] tabular-nums">
              <span className="font-semibold text-[#111827]">
                {managerPipelineRollup.confirmed} verified
              </span>
              <span className="font-semibold text-[#12804A]">
                ({managerPipelineRollup.qualPct}%)
              </span>
            </div>
          </div>

          <div className="flex flex-col justify-center px-4 py-3.5">
            <span className="text-[11px] font-semibold text-[#4B5563]">Meetings &amp; Calls</span>
            <span className="mt-1 text-lg font-semibold leading-none text-[#111827] tabular-nums">
              {totalMeetingsBooked} booked
            </span>
            <span className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
              {totalCallsMade} calls · {totalHoursBack}h saved
            </span>
          </div>

          <div className="flex flex-col justify-center px-4 py-3.5">
            <span className="text-[11px] font-semibold text-[#4B5563]">Pending CRM Queue</span>
            <span className="mt-1 text-lg font-semibold leading-none text-[#111827] tabular-nums">
              {managerPipelineRollup.pendingCrm}
            </span>
            <span className="mt-1 text-[11px] text-[#6B7280]">
              fields awaiting rep approval
            </span>
          </div>
        </div>
      </section>

      {/* ====================================================================
          STEP 1: TEAM PERFORMANCE (Glossy Liquid Glass Clickable KPIs)
         ==================================================================== */}
      {step === 1 && (
        <div className="space-y-5">
          {/* Editorial Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow-rule">Step 1 · Team Activity &amp; Pipeline</span>
                <span className="rounded-md border border-[#ECEEF4] bg-white/85 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#4B5563]">
                  Live buyer proof
                </span>
              </div>
              <h2 className="font-display mt-2 text-3xl sm:text-4xl font-bold leading-tight text-[#111827]">
                Team Activity &amp; Pipeline
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
                Every team metric and seller figure is interactive — click to open the underlying deals and verified buyer evidence.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2.5 text-xs font-semibold cursor-pointer"
            >
              Deal Evidence Review <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Glossy Liquid Glass KPI Strip (Every metric clickable — Behaviour 9) */}
          <div className="glass-card rounded-2xl px-4 py-3.5 md:px-6 md:py-4">
            <div className="grid grid-cols-2 keep-2-col gap-3 lg:grid-cols-5 lg:gap-0 lg:divide-x lg:divide-[#ECEEF4]">
              {[
                {
                  label: 'Hours Back',
                  value: `${totalHoursBack}h`,
                  sub: `This week · team of ${reps.length}`,
                  deals: activeDeals,
                  icon: Clock,
                  accent: 'text-[#111827]',
                },
                {
                  label: 'Calls Made',
                  value: String(totalCallsMade),
                  sub: 'From ranked call list',
                  deals: activeDeals,
                  icon: Users,
                  accent: 'text-[#111827]',
                },
                {
                  label: 'Meetings Booked',
                  value: String(totalMeetingsBooked),
                  sub: 'With voice debriefs',
                  deals: activeDeals,
                  icon: Layers,
                  accent: 'text-[#111827]',
                },
                {
                  label: 'Pipeline Added',
                  value: formatCompactUsd(totalPipeline),
                  sub: `${activeDeals.length} active deals`,
                  deals: activeDeals,
                  icon: TrendingUp,
                  accent: 'text-[#12804A]',
                },
                {
                  label: 'Commit Backed',
                  value: formatCompactUsd(commitBackedValue),
                  sub: `of ${formatCompactUsd(totalCommitValue || totalPipeline)} in commit`,
                  deals: commitBackedDeals,
                  icon: ShieldCheck,
                  accent: 'text-[#7C3AED]',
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

          {/* Desktop Team Table */}
          <div className="desktop-only-view glass-card overflow-hidden rounded-2xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F6F7FB]">
                  <tr className="border-b border-[#ECEEF4] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                    <th className="px-5 py-3.5">Seller</th>
                    <th className="px-5 py-3.5 text-right">Calls</th>
                    <th className="px-5 py-3.5 text-right">Meetings</th>
                    <th className="px-5 py-3.5 text-right">Hours back</th>
                    <th className="px-5 py-3.5 text-right">Pipeline added</th>
                    <th className="px-5 py-3.5">
                      {activeFrameworkLabel} letters confirmed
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
                              setDrawer({
                                title: `${r.owner} — ${r.deals.length} Deal${r.deals.length > 1 ? 's' : ''}`,
                                subtitle: 'Click any deal below to inspect evidence in AE workspace.',
                                deals: r.deals,
                              })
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
                                title: `${r.owner} — ${r.callsMade} Calls Logged`,
                                subtitle: `Across ${r.deals.length} owned account${r.deals.length > 1 ? 's' : ''}.`,
                                deals: r.deals,
                              })
                            }
                            className="font-semibold text-[#2A2724] hover:text-[#6D28D9] cursor-pointer tabular-nums"
                          >
                            {r.callsMade}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — ${r.meetingsBooked} Meetings Held`,
                                subtitle: 'Meetings with structured debriefs captured.',
                                deals: r.deals,
                              })
                            }
                            className="font-semibold text-[#2A2724] hover:text-[#6D28D9] cursor-pointer tabular-nums"
                          >
                            {r.meetingsBooked}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — ${r.hoursBack} h Saved This Week`,
                                subtitle: 'Returned from automated prep, recaps, and CRM write-back.',
                                deals: r.deals,
                              })
                            }
                            className="font-semibold text-[#2A2724] hover:text-[#6D28D9] cursor-pointer tabular-nums"
                          >
                            {r.hoursBack} h
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — ${formatCompactUsd(r.pipeline)} Pipeline`,
                                subtitle: 'Active accounts contributing to rep pipeline.',
                                deals: r.deals,
                              })
                            }
                            className="font-bold text-[#7C3AED] hover:underline cursor-pointer tabular-nums"
                          >
                            {formatCompactUsd(r.pipeline)}
                          </button>
                        </td>
                        <td className="px-5 py-3.5 align-middle min-w-[240px]">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawer({
                                title: `${r.owner} — ${r.confirmedLetters} of ${r.totalPossibleLetters} Confirmed`,
                                subtitle: `Buyer-confirmed letters across ${r.deals.length} deal${r.deals.length > 1 ? 's' : ''} (${activeFrameworkLabel}).`,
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
                              {r.confirmedLetters} of {r.totalPossibleLetters} across {r.deals.length}{' '}
                              deal{r.deals.length > 1 ? 's' : ''}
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

          {/* Mobile & iPhone 16 Pro Max Compact Collapsible Team Performance Cards (Every number clickable — Behaviour 9) */}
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
                          setDrawer({
                            title: `${r.owner} — ${r.deals.length} Deal${r.deals.length > 1 ? 's' : ''}`,
                            subtitle: 'Click any deal below to inspect evidence in AE workspace.',
                            deals: r.deals,
                          })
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
                              title: `${r.owner} — ${formatCompactUsd(r.pipeline)} Pipeline`,
                              subtitle: 'Active accounts contributing to rep pipeline.',
                              deals: r.deals,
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
                          subtitle: `Buyer-confirmed letters across ${r.deals.length} deal${r.deals.length > 1 ? 's' : ''} (${activeFrameworkLabel}).`,
                          deals: r.deals,
                        })
                      }
                      className="w-full space-y-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#4B5563]">
                          {activeFrameworkLabel} confirmed
                        </span>
                        <span className="font-bold text-[#6D28D9] tabular-nums">
                          {r.confirmedLetters}/{r.totalPossibleLetters} ({r.deals.length} deal{r.deals.length > 1 ? 's' : ''})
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
                              title: `${r.owner} — ${r.callsMade} Calls Logged`,
                              subtitle: `Across ${r.deals.length} active account${r.deals.length > 1 ? 's' : ''}.`,
                              deals: r.deals,
                            })
                          }
                          className="glass-inset rounded-xl px-2.5 py-2 text-left cursor-pointer"
                        >
                          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                            Calls
                          </div>
                          <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                            {r.callsMade}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: `${r.owner} — ${r.meetingsBooked} Meetings Held`,
                              subtitle: 'Meetings with structured debriefs captured.',
                              deals: r.deals,
                            })
                          }
                          className="glass-inset rounded-xl px-2.5 py-2 text-left cursor-pointer"
                        >
                          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                            Meetings
                          </div>
                          <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                            {r.meetingsBooked}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: `${r.owner} — ${r.hoursBack} h Saved This Week`,
                              subtitle: 'Returned from automated prep, recaps, and CRM write-back.',
                              deals: r.deals,
                            })
                          }
                          className="glass-inset rounded-xl px-2.5 py-2 text-left cursor-pointer"
                        >
                          <div className="text-[9.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                            Hours back
                          </div>
                          <div className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
                            {r.hoursBack} h / wk
                          </div>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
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
            <div className="grid grid-cols-3 keep-3-col divide-x divide-[#ECEEF4]">
              <button
                type="button"
                onClick={() =>
                  setDrawer({
                    title: `Active Deals (${activeDeals.length})`,
                    subtitle: `${formatCompactUsd(totalPipeline)} total active pipeline under review`,
                    deals: activeDeals,
                  })
                }
                className="group min-w-0 pr-2 sm:pr-6 text-left cursor-pointer"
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
                className="group min-w-0 px-2 sm:px-6 text-left cursor-pointer"
              >
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                  Need Proof
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span
                    className={`font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none tabular-nums ${
                      commitAtRiskDeals.length > 0 ? 'text-[#8C2434]' : 'text-[#111827]'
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
                className="group min-w-0 pl-2 sm:pl-6 text-left cursor-pointer"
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

          {/* Desktop Single-Row Deal Evidence Table */}
          <div className="desktop-only-view glass-card overflow-hidden rounded-2xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#F6F7FB]">
                  <tr className="border-b border-[#ECEEF4] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                    <th className="px-5 py-3.5">Deal</th>
                    <th className="px-5 py-3.5 text-right">Value</th>
                    <th className="px-5 py-3.5">Stage</th>
                    <th className="px-5 py-3.5">
                      {activeFrameworkLabel}, letter by letter
                    </th>
                    <th className="px-5 py-3.5">Biggest gap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECEEF4]">
                  {orderedDeals.map((acc) => {
                    const items = mapQualificationToFramework(
                      acc.qualification.letters,
                      framework,
                      customCriteria
                    );
                    const confirmedCount = items.filter((i) => isConfirmedOrVerbal(i.status)).length;
                    const stage = getEffectiveStage(acc);
                    const isUnverifiedCommit =
                      stage === 'Commit' && countConfirmedMeddpicc(acc) < 6;
                    const stageStyle = getStageBadgeClass(stage, isUnverifiedCommit);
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
                            subtitle: `${acc.qualification.ownerName} · ${formatCompactUsd(acc.qualification.dealValueUsd)} · ${stage} · ${acc.qualification.targetCloseQuarter}`,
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
                              <div className="mt-0.5 text-[11px] text-[#4B5563]">
                                {acc.qualification.ownerName}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 align-middle text-right whitespace-nowrap text-xs font-bold text-[#111827] tabular-nums">
                          {formatCompactUsd(acc.qualification.dealValueUsd)}
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${stageStyle}`}
                          >
                            {stage}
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
                                {confirmedCount} of {items.length}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3.5 align-middle text-xs leading-snug text-[#4B5563] min-w-[215px]">
                          {deriveBiggestGap(acc, framework, customCriteria)}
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
                {(
                  ['Confirmed', 'Confirmed verbal', 'Buyer stated', 'Hypothesis', 'Unknown'] as const
                ).map((st) => (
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
              const confirmedCount = items.filter((i) => isConfirmedOrVerbal(i.status)).length;
              const stage = getEffectiveStage(acc);
              const isUnverifiedCommit = stage === 'Commit' && countConfirmedMeddpicc(acc) < 6;
              const stageStyle = getStageBadgeClass(stage, isUnverifiedCommit);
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
                              subtitle: `${acc.qualification.ownerName} · ${stage} · ${acc.qualification.targetCloseQuarter}`,
                              deals: [acc],
                              highlightLetter: selectedLetterFilter || undefined,
                            });
                          }}
                          className="compact-pill rounded-md px-1.5 py-0.5 text-xs font-bold text-[#111827] hover:text-[#6D28D9] hover:underline tabular-nums cursor-pointer"
                        >
                          {formatCompactUsd(acc.qualification.dealValueUsd)}
                        </button>
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${stageStyle}`}
                        >
                          {stage}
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
                        <div className="glass-tint-violet rounded-xl p-3 text-xs">
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                            Biggest gap
                          </div>
                          <p className="mt-0.5 font-medium text-[#2A2724] leading-snug">
                            {deriveBiggestGap(acc, framework, customCriteria)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDrawer({
                              title: acc.qualification.dealName,
                              subtitle: `${acc.qualification.ownerName} · ${formatCompactUsd(acc.qualification.dealValueUsd)} · ${stage} · ${acc.qualification.targetCloseQuarter}`,
                              deals: [acc],
                              highlightLetter: selectedLetterFilter || undefined,
                            })
                          }
                          className="btn-sage flex w-full items-center justify-center gap-1.5 rounded-[10px] py-2 text-xs font-semibold cursor-pointer"
                        >
                          Inspect Deal Evidence <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Mobile Legend Pill Strip */}
            <div className="glass-inset flex flex-wrap items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[11px] text-[#4B5563]">
              {(
                ['Confirmed', 'Confirmed verbal', 'Buyer stated', 'Hypothesis', 'Unknown'] as const
              ).map((st) => (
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
                          const needsCoaching = !isConfirmedOrVerbal(it.status);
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
