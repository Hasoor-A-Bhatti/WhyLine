import React from 'react';
import {
  Activity,
  ArrowRight,
  ExternalLink,
  Layers,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AccountRecord } from '../../types/whyline';
import { AccountSignalScore } from '../../utils/signalScoring';
import { ClaimBadge, GlassModal } from './UiPrimitives';

interface SignalScoreBadgeProps {
  signalScore: AccountSignalScore;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  dark?: boolean;
  compact?: boolean;
}

export function SignalScoreBadge({
  signalScore,
  onClick,
  dark = false,
  compact = false,
}: SignalScoreBadgeProps) {
  const { score, tier, matchedCategoryCount, tierLabel, summaryLine } = signalScore;

  const toneClass =
    tier === 'parked'
      ? 'status-alert'
      : tier === 'high_convergence'
        ? 'status-info ring-1 ring-[#8B5CF6]/35'
        : tier === 'emerging'
          ? 'status-caution'
          : 'status-neutral';

  const triggerText =
    tier === 'parked'
      ? 'Parked'
      : `${matchedCategoryCount} ${matchedCategoryCount === 1 ? 'trigger' : 'triggers'}`;

  const content = (
    <>
      <span className="status-dot size-1.5 shrink-0 rounded-full" aria-hidden="true" />
      <span className="font-bold tabular-nums">{score}</span>
      {!compact && (
        <>
          <span className="opacity-45" aria-hidden="true">·</span>
          <span className="font-medium whitespace-nowrap">{triggerText}</span>
        </>
      )}
    </>
  );

  const baseClass = `compact-pill inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-tight status-pill transition hover:brightness-95 ${toneClass} ${dark ? 'status-pill-dark !ring-0' : ''}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={`${tierLabel} (${score}/100) — ${summaryLine} Click to inspect weighted signal breakdown.`}
        className={`${baseClass} cursor-pointer`}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      title={`${tierLabel} (${score}/100) — ${summaryLine}`}
      className={baseClass}
    >
      {content}
    </span>
  );
}

interface SignalScoreModalProps {
  open: boolean;
  onClose: () => void;
  account: AccountRecord | null;
  signalScore: AccountSignalScore | null;
  onOpenSignalsView?: (accountId: string) => void;
  onActNow?: (accountId: string) => void;
}

export function SignalScoreModal({
  open,
  onClose,
  account,
  signalScore,
  onOpenSignalsView,
  onActNow,
}: SignalScoreModalProps) {
  if (!account || !signalScore) {
    return (
      <GlassModal open={false} onClose={onClose} title="Signal Breakdown">
        <div />
      </GlassModal>
    );
  }

  const barGradient =
    signalScore.tier === 'high_convergence'
      ? 'from-[#8B5CF6] to-[#12804A]'
      : signalScore.tier === 'emerging'
        ? 'from-[#8B5CF6] to-[#C4B5FD]'
        : 'from-[#A1A1AA] to-[#8F877C]';

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title={`${account.name} · Multi-Signal Score`}
      subtitle={`${signalScore.verticalLabel} weighting · Converging public buying triggers`}
    >
      <div className="space-y-4">
        {/* Top Score Summary Card */}
        <div className="glass-inset rounded-xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2.5">
              <span className="font-display text-3xl font-semibold tracking-tight text-[#111827] tabular-nums">
                {signalScore.score}
              </span>
              <span className="text-xs font-medium text-[#6B7280]">/ 100</span>
              <SignalScoreBadge signalScore={signalScore} />
            </div>
            <span className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/35 bg-[#F3EFFE]/85 px-2 py-0.5 text-[10.5px] font-semibold text-[#5B21B6]">
              <Layers className="h-3 w-3" />
              {signalScore.verticalLabel}
            </span>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-[#ECEEF4]">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${barGradient} transition-all duration-300`}
              style={{ width: `${Math.max(4, signalScore.score)}%` }}
            />
          </div>

          <p className="text-xs leading-relaxed text-[#4B5563]">
            {signalScore.summaryLine}
          </p>

          {/* Transparent Formula Breakdown */}
          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="rounded-lg border border-white/70 bg-white/60 px-2.5 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6B7280]">
                Trigger Weight
              </div>
              <div className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
                +{signalScore.basePoints}
              </div>
            </div>
            <div className="rounded-lg border border-white/70 bg-white/60 px-2.5 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6B7280]">
                Convergence
              </div>
              <div className="mt-0.5 text-sm font-bold text-[#12804A] tabular-nums">
                {signalScore.convergenceBonus > 0 ? `+${signalScore.convergenceBonus}` : '0 (capped)'}
              </div>
            </div>
            <div className="rounded-lg border border-white/70 bg-white/60 px-2.5 py-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#6B7280]">
                ICP Fit
              </div>
              <div className="mt-0.5 text-sm font-bold text-[#6D28D9] tabular-nums">
                +{signalScore.icpFitBonus}
              </div>
            </div>
          </div>
        </div>

        {/* Matched Trigger Categories */}
        {signalScore.matchedCategories.length > 0 ? (
          <div className="max-h-[38vh] space-y-2 overflow-y-auto pr-1">
            {signalScore.matchedCategories.map((cat) => {
              const topEvidence = cat.signals[0];
              return (
                <div
                  key={cat.id}
                  className="rounded-xl border border-[#ECEEF4] bg-white/75 p-3 backdrop-blur-md"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Activity className="h-3.5 w-3.5 shrink-0 text-[#12804A]" />
                      <span className="truncate text-xs font-semibold text-[#111827]">
                        {cat.label}
                      </span>
                      {cat.corroborated && (
                        <span className="shrink-0 rounded-md border border-[#12804A]/25 bg-[#E7F8EE] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#12804A]">
                          {cat.signals.length} signals
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 rounded-md border border-[#8B5CF6]/35 bg-[#F3EFFE] px-2 py-0.5 text-[11px] font-bold text-[#5B21B6] tabular-nums">
                      +{cat.pointsEarned} pts
                    </span>
                  </div>

                  {topEvidence && (
                    <div className="mt-1.5 space-y-1">
                      <p className="text-xs leading-snug text-[#4B5563]">
                        {topEvidence.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-[#6B7280]">
                        <ClaimBadge label={topEvidence.label} />
                        <span>{topEvidence.recencyLabel}</span>
                        {topEvidence.sourceUrl ? (
                          <a
                            href={topEvidence.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#6D28D9] hover:text-[#111827] hover:underline"
                          >
                            {topEvidence.sourceName}
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ) : (
                          <span>{topEvidence.sourceName}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="glass-inset rounded-xl p-4 text-xs text-[#4B5563]">
            No active converging triggers detected yet. Run a Deep Brief refresh to gather fresh public signals.
          </div>
        )}

        {/* Unobserved Categories */}
        {signalScore.unobservedCategories.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#6B7280]">
            <span className="font-semibold uppercase tracking-[0.08em]">Not detected:</span>
            {signalScore.unobservedCategories.map((cat) => (
              <span
                key={cat.id}
                className="rounded-md border border-[#ECEEF4] bg-[#F8F9FC]/80 px-2 py-0.5"
              >
                {cat.shortLabel}
              </span>
            ))}
          </div>
        )}

        {/* Behaviour 12 Internal Awareness Footer */}
        {signalScore.sensitiveSignals.length > 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-[#8B5CF6]/35 bg-[#F3EFFE] px-3 py-2 text-[11px] text-[#5B21B6]">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>{signalScore.sensitiveSignals.length}</strong> sensitive{' '}
              {signalScore.sensitiveSignals.length === 1 ? 'signal' : 'signals'} excluded from positive score &amp; outreach openers (Behaviour 12).
            </span>
          </div>
        )}

        {/* Action Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#8B5CF6]/20 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="btn-parchment rounded-[10px] px-3.5 py-1.5 text-xs font-semibold text-[#4B5563] cursor-pointer"
          >
            Close
          </button>
          {onActNow && !signalScore.parkedByFreeze && (
            <button
              type="button"
              onClick={() => {
                const id = account.id;
                onClose();
                onActNow(id);
              }}
              className="btn-champagne inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <Send className="h-3 w-3" /> Act Now
            </button>
          )}
          {onOpenSignalsView && (
            <button
              type="button"
              onClick={() => {
                const id = account.id;
                onClose();
                onOpenSignalsView(id);
              }}
              className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-1.5 text-xs font-semibold cursor-pointer"
            >
              <Sparkles className="h-3 w-3 text-[#C4B5FD]" />
              Full Signals Breakdown
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </GlassModal>
  );
}
