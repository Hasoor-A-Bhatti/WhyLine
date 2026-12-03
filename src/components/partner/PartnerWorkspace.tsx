import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Handshake,
  Sparkles,
  X,
} from 'lucide-react';
import { AccountRecord, TimingVerdict } from '../../types/whyline';
import { TimingBadge } from '../shared/UiPrimitives';

interface PartnerWorkspaceProps {
  accounts: AccountRecord[];
  onOpenAccount: (id: string) => void;
}

type VendorScore = 'Easy win' | 'Possible' | 'No fit';

const DEFAULT_VENDORS = ['AWS UAE', 'CrowdStrike', 'Oracle Cloud', 'Snowflake'];

const VERDICT_SORT: Record<TimingVerdict, number> = {
  'Approach now: sit alongside': 0,
  'Approach now: replace': 1,
  'Approach now: tender open': 2,
  Watch: 3,
  'Leave until': 4,
};

const SCORE_META: Record<
  VendorScore,
  {
    label: string;
    detailLabel: string;
    pillClass: string;
    dotClass: string;
  }
> = {
  'Easy win': {
    label: 'Joint active',
    detailLabel: 'Joint active · Active partner overlap',
    pillClass:
      'border-[#14533C]/25 bg-[#EAF4EF] text-[#14533C] hover:bg-[#DFEFE7]',
    dotClass: 'bg-[#19674B]',
  },
  Possible: {
    label: 'Co-sell ready',
    detailLabel: 'Co-sell ready · Warm intro path',
    pillClass:
      'border-[#C9A45C]/40 bg-[#FBF5E8] text-[#8A6520] hover:bg-[#F5E9CE]',
    dotClass: 'bg-[#B38834]',
  },
  'No fit': {
    label: 'Not a fit',
    detailLabel: 'Not a fit · No current overlap',
    pillClass:
      'border-[#DFD8CC] bg-[#F5F1EA] text-[#5C5750] hover:bg-[#ECE5DA]',
    dotClass: 'bg-[#A1978A]',
  },
};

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

function getScoreForVendor(acc: AccountRecord, vendor: string): VendorScore {
  const direct = acc.vendorScores?.[vendor];
  if (direct) return direct;
  const match = acc.vendorMatches.find((vm) =>
    vm.vendor.toLowerCase().includes(vendor.toLowerCase())
  );
  if (!match) return 'No fit';
  return match.coSellReady ? 'Easy win' : 'Possible';
}

export function PartnerWorkspace({ accounts, onOpenAccount }: PartnerWorkspaceProps) {
  const [drawerState, setDrawerState] = useState<{
    account: AccountRecord;
    focusedVendor?: string;
  } | null>(null);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});

  const toggleAccountCard = (id: string, defaultOpen: boolean) => {
    setExpandedCards((prev) => ({
      ...prev,
      [id]: !(id in prev ? prev[id] : defaultOpen),
    }));
  };

  useEffect(() => {
    if (!drawerState) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerState(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerState]);

  // Dynamically derive vendor columns from vendorScores, preserving the 4 core vendors first
  const vendors = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const v of DEFAULT_VENDORS) {
      if (accounts.some((a) => a.vendorScores && v in a.vendorScores)) {
        seen.add(v);
        list.push(v);
      }
    }
    for (const acc of accounts) {
      if (acc.vendorScores) {
        for (const key of Object.keys(acc.vendorScores)) {
          if (!seen.has(key)) {
            seen.add(key);
            list.push(key);
          }
        }
      }
    }
    return list.length > 0 ? list : DEFAULT_VENDORS;
  }, [accounts]);

  // Sort: Leave until ALWAYS at bottom; above that, most "Easy win" matches first, then "Possible", then E25 timing rank
  const sortedAccounts = useMemo(() => {
    const countScore = (acc: AccountRecord, target: VendorScore) =>
      vendors.filter((v) => getScoreForVendor(acc, v) === target).length;

    return [...accounts].sort((a, b) => {
      const aLeave = a.timingVerdict === 'Leave until' ? 1 : 0;
      const bLeave = b.timingVerdict === 'Leave until' ? 1 : 0;
      if (aLeave !== bLeave) return aLeave - bLeave;

      const easyDiff = countScore(b, 'Easy win') - countScore(a, 'Easy win');
      if (easyDiff !== 0) return easyDiff;

      const possibleDiff = countScore(b, 'Possible') - countScore(a, 'Possible');
      if (possibleDiff !== 0) return possibleDiff;

      return (VERDICT_SORT[a.timingVerdict] ?? 3) - (VERDICT_SORT[b.timingVerdict] ?? 3);
    });
  }, [accounts, vendors]);

  const totalJointActive = useMemo(
    () =>
      sortedAccounts.reduce(
        (sum, acc) => sum + vendors.filter((v) => getScoreForVendor(acc, v) === 'Easy win').length,
        0
      ),
    [sortedAccounts, vendors]
  );

  const totalCoSellReady = useMemo(
    () =>
      sortedAccounts.reduce(
        (sum, acc) => sum + vendors.filter((v) => getScoreForVendor(acc, v) === 'Possible').length,
        0
      ),
    [sortedAccounts, vendors]
  );

  return (
    <div className="space-y-5">
      {/* Editorial Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <span className="eyebrow-rule">Partner Manager · Co-Sell Matrix</span>
          <h2 className="font-display mt-2 text-3xl sm:text-4xl font-bold leading-tight text-[#111114]">
            Partner Fit Matrix
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[#5C5750]">
            See which partners already fit your target accounts and launch a joint brief in 1 click.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-3 py-1.5 text-xs font-semibold text-[#8A6520]">
            <Handshake className="h-3.5 w-3.5 text-[#9A742B]" /> Active co-sell ranking
          </span>
        </div>
      </div>

      {/* Glossy Liquid Glass KPI Strip */}
      <div className="glass-card rounded-2xl px-4 py-3.5 md:px-6 md:py-4">
        <div className="grid grid-cols-3 keep-3-col divide-x divide-[#DFD8CC]">
          <div className="min-w-0 pr-2 sm:pr-6">
            <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
              Joint Active
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#14533C] tabular-nums">
                {totalJointActive}
              </span>
              <span className="text-[10.5px] sm:text-xs text-[#5C5750] leading-tight">Active plays</span>
            </div>
          </div>
          <div className="min-w-0 px-2 sm:px-6">
            <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
              Co-Sell Ready
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#9A742B] tabular-nums">
                {totalCoSellReady}
              </span>
              <span className="text-[10.5px] sm:text-xs text-[#5C5750] leading-tight">Warm intro fit</span>
            </div>
          </div>
          <div className="min-w-0 pl-2 sm:pl-6">
            <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
              Portfolio
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#111114] tabular-nums">
                {sortedAccounts.length}
              </span>
              <span className="text-[10.5px] sm:text-xs text-[#5C5750] leading-tight">{vendors.length} partners</span>
            </div>
          </div>
        </div>
      </div>

      {/* Warm Champagne Silk Ranking Note */}
      <div className="glass-tint-violet rounded-xl px-4 py-2.5 text-xs font-medium text-[#5C4415]">
        <strong className="text-[#111114]">Ranked by partner overlap &amp; timing.</strong> Joint active matches appear first; paused accounts sink to the bottom automatically.
      </div>

      {/* Desktop Account × Vendor Matrix (Crisp Architectural Glass Card) */}
      <div className="desktop-only-view glass-card overflow-hidden rounded-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#DFD8CC] text-[10px] font-bold uppercase tracking-[0.14em] text-[#787168]">
                <th className="px-5 py-3.5">Account</th>
                {vendors.map((vendor) => (
                  <th key={vendor} className="w-[140px] min-w-[132px] px-3 py-3.5 text-center whitespace-nowrap">
                    {vendor}
                  </th>
                ))}
                <th className="px-5 py-3.5 text-right">Brief</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFD8CC]">
              {sortedAccounts.map((acc) => {
                const isLeave = acc.timingVerdict === 'Leave until';
                return (
                  <tr
                    key={acc.id}
                    onClick={() => setDrawerState({ account: acc })}
                    className={`cursor-pointer transition-colors hover:bg-[#FAF7F2]/80 ${
                      isLeave ? 'opacity-65' : ''
                    }`}
                  >
                    <td className="px-5 py-3.5 align-middle min-w-[235px]">
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-xs font-bold ${
                            isLeave
                              ? 'border border-[#DFD8CC] bg-[#EAE3D7] text-[#5C5750]'
                              : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm'
                          }`}
                        >
                          {getCompanyInitials(acc.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-sm font-bold text-[#111114]">
                            {acc.name}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-[#5C5750]">
                              {acc.hqCity} · {acc.industry}
                            </span>
                            <TimingBadge
                              verdict={acc.timingVerdict}
                              leaveLabel={acc.leaveUntilLabel}
                            />
                          </div>
                        </div>
                      </div>
                    </td>

                    {vendors.map((vendor) => {
                      const score = getScoreForVendor(acc, vendor);
                      const meta = SCORE_META[score];
                      return (
                        <td
                          key={vendor}
                          className="w-[140px] min-w-[132px] px-3 py-3.5 align-middle text-center whitespace-nowrap"
                        >
                          <button
                            type="button"
                            title={`${vendor}: ${meta.detailLabel}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrawerState({ account: acc, focusedVendor: vendor });
                            }}
                            className={`inline-flex min-w-[108px] items-center justify-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition hover:shadow-xs cursor-pointer ${meta.pillClass}`}
                          >
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${meta.dotClass}`} />
                            {meta.label}
                          </button>
                        </td>
                      );
                    })}

                    <td className="px-5 py-3.5 align-middle text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenAccount(acc.id);
                        }}
                        className="btn-parchment inline-flex items-center gap-1 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#111114] hover:text-[#8A6520] transition cursor-pointer"
                      >
                        Joint brief <ArrowRight className="h-3 w-3 text-[#9A742B]" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Matrix Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DFD8CC] bg-[#F5F1EA]/70 px-5 py-3 text-[11px] text-[#5C5750]">
          <div className="flex flex-wrap items-center gap-4">
            {(['Easy win', 'Possible', 'No fit'] as VendorScore[]).map((score) => (
              <span key={score} className="inline-flex items-center gap-1.5 font-medium">
                <span className={`h-2 w-2 rounded-[2px] ${SCORE_META[score].dotClass}`} />
                {SCORE_META[score].detailLabel}
              </span>
            ))}
          </div>
          <span className="text-[#787168]">Click any cell to inspect partner rationale</span>
        </div>
      </div>

      {/* Mobile & iPhone 16 Pro Max Collapsible Account × Vendor Cards (430px safe) */}
      <div className="mobile-only-view space-y-2.5">
        {sortedAccounts.map((acc, idx) => {
          const isLeave = acc.timingVerdict === 'Leave until';
          const jointActiveCount = vendors.filter(
            (v) => getScoreForVendor(acc, v) === 'Easy win'
          ).length;
          const defaultOpen = idx === 0;
          const isOpen = acc.id in expandedCards ? expandedCards[acc.id] : defaultOpen;

          return (
            <div
              key={`mob-partner-${acc.id}`}
              className={`glass-card rounded-2xl overflow-hidden !p-0 ${isLeave ? 'opacity-70' : ''}`}
            >
              <button
                type="button"
                onClick={() => toggleAccountCard(acc.id, defaultOpen)}
                aria-expanded={isOpen}
                className="flex w-full items-start justify-between gap-2 p-3.5 text-left transition hover:bg-[#FAF7F2]/50 cursor-pointer"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl font-display text-[11px] font-bold ${
                      isLeave
                        ? 'border border-[#DFD8CC] bg-[#EAE3D7] text-[#5C5750]'
                        : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm'
                    }`}
                  >
                    {getCompanyInitials(acc.name)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-display truncate text-sm sm:text-base font-bold text-[#111114]">
                      {acc.name}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[11px] text-[#5C5750]">
                        {acc.hqCity} · {acc.industry}
                      </span>
                      <TimingBadge verdict={acc.timingVerdict} leaveLabel={acc.leaveUntilLabel} />
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                  {jointActiveCount > 0 && (
                    <span className="rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-bold text-[#14533C] tabular-nums">
                      {jointActiveCount} active
                    </span>
                  )}
                  <span className="rounded-lg p-1 text-[#787168]">
                    {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </span>
                </div>
              </button>

              {isOpen && (
                <div className="animate-accordion space-y-2.5 border-t border-[#DFD8CC] px-3.5 pb-3.5 pt-2.5">
                  <div className="grid grid-cols-2 keep-2-col gap-2">
                    {vendors.map((vendor) => {
                      const score = getScoreForVendor(acc, vendor);
                      const meta = SCORE_META[score];
                      return (
                        <button
                          key={`mob-${acc.id}-${vendor}`}
                          type="button"
                          onClick={() => setDrawerState({ account: acc, focusedVendor: vendor })}
                          className="glass-inset flex min-w-0 flex-col items-start gap-1 rounded-xl p-2.5 text-left transition hover:bg-white cursor-pointer active:scale-[0.98]"
                        >
                          <span className="truncate w-full text-[11px] font-bold text-[#111114]">
                            {vendor}
                          </span>
                          <span
                            className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${meta.pillClass}`}
                          >
                            <span className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${meta.dotClass}`} />
                            <span className="truncate">{meta.label}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-2 keep-2-col gap-2">
                    <button
                      type="button"
                      onClick={() => setDrawerState({ account: acc })}
                      className="btn-parchment rounded-[10px] px-3 py-2 text-xs font-semibold cursor-pointer"
                    >
                      Co-sell details
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenAccount(acc.id)}
                      className="btn-claret inline-flex items-center justify-center gap-1 rounded-[10px] px-3 py-2 text-xs font-semibold cursor-pointer"
                    >
                      Joint brief <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Mobile Compact Color Legend Strip */}
        <div className="glass-inset flex flex-wrap items-center gap-3 rounded-xl px-3.5 py-2.5 text-[11px] text-[#5C5750]">
          {(['Easy win', 'Possible', 'No fit'] as VendorScore[]).map((score) => (
            <span key={`mob-leg-${score}`} className="inline-flex items-center gap-1.5 font-medium">
              <span className={`h-2 w-2 rounded-[2px] ${SCORE_META[score].dotClass}`} />
              {SCORE_META[score].label}
            </span>
          ))}
        </div>
      </div>

      {/* ====================================================================
          SLIDE-OVER CO-SELL DETAIL DRAWER (Travertine Silk Dock)
         ==================================================================== */}
      {drawerState && (
        <div
          onClick={() => setDrawerState(null)}
          className="fixed inset-0 z-50 flex justify-end bg-[#111114]/45 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="glass-dock animate-glass-in h-full w-full max-w-md overflow-y-auto p-6 text-[#111114]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#DFD8CC] pb-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#C9A45C]/45 bg-[#111114] font-display text-sm font-bold text-[#E6CA8A] shadow-sm">
                  {getCompanyInitials(drawerState.account.name)}
                </div>
                <div>
                  <span className="eyebrow-rule">Partner Co-Sell Match</span>
                  <h3 className="font-display mt-0.5 text-xl font-bold text-[#111114]">
                    {drawerState.account.name}
                  </h3>
                  <p className="mt-0.5 text-xs text-[#5C5750]">
                    {drawerState.account.hqCity}, {drawerState.account.region} ·{' '}
                    {drawerState.account.industry}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerState(null)}
                className="btn-parchment compact-pill rounded-lg p-1.5 text-[#5C5750] hover:text-[#111114] cursor-pointer"
                aria-label="Close drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {/* Timing & Installed Base */}
              <div className="glass-tint-indigo rounded-xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8A6520]">
                    Installed base &amp; timing
                  </span>
                  <TimingBadge
                    verdict={drawerState.account.timingVerdict}
                    leaveLabel={drawerState.account.leaveUntilLabel}
                  />
                </div>
                <p className="text-xs font-semibold text-[#111114]">
                  {drawerState.account.installedBaseTiming?.currentTools ||
                    drawerState.account.installedBase.join(' · ')}
                </p>
                {drawerState.account.installedBaseTiming && (
                  <p className="text-[11px] leading-relaxed text-[#5C5750]">
                    {drawerState.account.installedBaseTiming.basisLine}
                  </p>
                )}
              </div>

              {/* Matrix Score Breakdown */}
              <div className="space-y-2">
                <div className="eyebrow-rule">Vendor Ecosystem Fit</div>
                <div className="grid grid-cols-2 keep-2-col gap-2">
                  {vendors.map((vendor) => {
                    const score = getScoreForVendor(drawerState.account, vendor);
                    const meta = SCORE_META[score];
                    const isFocused = drawerState.focusedVendor === vendor;
                    return (
                      <div
                        key={vendor}
                        className={`rounded-xl border p-3 transition ${
                          isFocused
                            ? 'border-[#C9A45C]/55 bg-[#FBF5E8] ring-1 ring-[#C9A45C]/25'
                            : 'glass-inset'
                        }`}
                      >
                        <div className="text-xs font-bold text-[#111114]">{vendor}</div>
                        <div className="mt-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${meta.pillClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-[2px] ${meta.dotClass}`} />
                            {meta.label}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Co-Sell Rationale Cards */}
              <div className="space-y-2">
                <div className="eyebrow-rule">Co-Sell Plays &amp; Handoff</div>
                {drawerState.account.vendorMatches.map((vm) => (
                  <div key={vm.vendor} className="glass-tint-sky rounded-xl p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#111114]">{vm.vendor}</span>
                      {vm.coSellReady ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-bold text-[#14533C]">
                          <CheckCircle2 className="h-3 w-3 text-[#19674B]" /> Joint active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2 py-0.5 text-[10px] font-semibold text-[#8A6520]">
                          <Sparkles className="h-3 w-3 text-[#9A742B]" /> Co-sell ready
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#2A2724]">{vm.matchReason}</p>
                  </div>
                ))}
              </div>

              {/* Primary Jump-to-Brief CTA */}
              <button
                type="button"
                onClick={() => {
                  const id = drawerState.account.id;
                  setDrawerState(null);
                  onOpenAccount(id);
                }}
                className="btn-claret flex w-full items-center justify-center gap-2 rounded-[10px] py-2.5 text-xs font-semibold cursor-pointer"
              >
                Open Joint Account Brief <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
