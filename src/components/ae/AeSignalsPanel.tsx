import React, { useState } from 'react';
import {
  Activity,
  Briefcase,
  CheckCircle2,
  Cpu,
  ExternalLink,
  FileCheck2,
  Landmark,
  Layers,
  Scale,
  Send,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  UserCheck,
} from 'lucide-react';
import { AccountRecord, SellerProfile } from '../../types/whyline';
import {
  computeAccountSignalScore,
  SignalCategoryId,
} from '../../utils/signalScoring';
import { ClaimBadge, SourceTypeBadge } from '../shared/UiPrimitives';
import { SignalScoreBadge } from '../shared/SignalScoreBadge';

interface AeSignalsPanelProps {
  account: AccountRecord;
  sellerProfile: SellerProfile;
  onOpenOutreach?: () => void;
}

const CATEGORY_ICONS: Record<SignalCategoryId, typeof Activity> = {
  leadership_change: UserCheck,
  rfp_tender: FileCheck2,
  digital_ai_initiative: Cpu,
  strategic_hiring: Briefcase,
  financial_fiscal: Landmark,
  regulatory_compliance: Scale,
};

export function AeSignalsPanel({
  account,
  sellerProfile,
  onOpenOutreach,
}: AeSignalsPanelProps) {
  const signalScore = computeAccountSignalScore(account, sellerProfile);
  const [feedbackById, setFeedbackById] = useState<Record<string, 'valuable' | 'noise'>>({});

  const toggleFeedback = (id: string, vote: 'valuable' | 'noise') => {
    setFeedbackById((prev) => {
      if (prev[id] === vote) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: vote };
    });
  };

  const valuableCount = Object.values(feedbackById).filter((v) => v === 'valuable').length;

  const progressFill =
    signalScore.tier === 'high_convergence'
      ? 'from-[#8B5CF6] via-[#6D28D9] to-[#12804A]'
      : signalScore.tier === 'emerging'
        ? 'from-[#8B5CF6] to-[#C4B5FD]'
        : 'from-[#A1A1AA] to-[#8F877C]';

  return (
    <div className="space-y-5">
      {/* Executive Multi-Signal Convergence Rollup Strip */}
      <section className="gong-glass-sheet overflow-hidden rounded-2xl">
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#E9E3FC]/80">
          {/* Left: Overall Score & Convergence Verdict */}
          <div className="lg:col-span-6 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="eyebrow-rule">Multi-Signal Convergence</span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#8B5CF6]/35 bg-[#F3EFFE]/85 px-2.5 py-0.5 text-[11px] font-semibold text-[#5B21B6]">
                <Layers className="h-3 w-3" />
                {signalScore.verticalLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-baseline gap-3">
              <span className="font-display text-4xl font-semibold tracking-tight text-[#111827] tabular-nums">
                {signalScore.score}
              </span>
              <span className="text-sm font-medium text-[#6B7280]">/ 100</span>
              <SignalScoreBadge signalScore={signalScore} />
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-[#E9E3FC]">
              <div
                className={`h-full rounded-full bg-gradient-to-r ${progressFill} transition-all duration-300`}
                style={{ width: `${Math.max(4, signalScore.score)}%` }}
              />
            </div>

            <p className="text-xs leading-relaxed text-[#4F4B45]">
              {signalScore.summaryLine}
            </p>
          </div>

          {/* Right: Auditable Formula Compartments + Act Now */}
          <div className="lg:col-span-6 flex flex-col justify-between p-5 gap-4">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="glass-inset rounded-xl p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6B7280]">
                  Trigger Points
                </div>
                <div className="mt-1 text-xl font-semibold text-[#111827] tabular-nums">
                  +{signalScore.basePoints}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[#4B5563]">
                  {signalScore.matchedCategoryCount} of 6 categories
                </div>
              </div>

              <div className="glass-inset rounded-xl p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6B7280]">
                  Convergence
                </div>
                <div className="mt-1 text-xl font-semibold text-[#12804A] tabular-nums">
                  {signalScore.convergenceBonus > 0 ? `+${signalScore.convergenceBonus}` : '0'}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[#4B5563]">
                  {signalScore.cappedBySingleSignal
                    ? 'Single-signal cap'
                    : signalScore.parkedByFreeze
                      ? 'Freeze cap'
                      : 'Multi-trigger boost'}
                </div>
              </div>

              <div className="glass-inset rounded-xl p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#6B7280]">
                  ICP Fit
                </div>
                <div className="mt-1 text-xl font-semibold text-[#6D28D9] tabular-nums">
                  +{signalScore.icpFitBonus}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[#4B5563]">
                  {signalScore.totalSafeSignalCount} dated sources
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#E9E3FC]/70 pt-3">
              <span className="text-[11px] text-[#4B5563]">
                {valuableCount > 0 ? (
                  <strong className="text-[#12804A]">
                    {valuableCount} {valuableCount === 1 ? 'signal' : 'signals'} marked high-value
                  </strong>
                ) : (
                  'Isolated single mentions are capped — only converging triggers rank high.'
                )}
              </span>

              {onOpenOutreach && !signalScore.parkedByFreeze && (
                <button
                  type="button"
                  onClick={onOpenOutreach}
                  className="btn-champagne compact-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  Act Now on These Signals
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Matched Trigger Category Cards (Clean 2-Column Glass Grid) */}
      {signalScore.matchedCategories.length > 0 ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {signalScore.matchedCategories.map((cat) => {
            const Icon = CATEGORY_ICONS[cat.id];
            const fillPct = Math.min(100, Math.round((cat.pointsEarned / Math.max(1, cat.verticalWeight)) * 100));

            return (
              <section
                key={cat.id}
                className="gong-glass-sheet flex flex-col justify-between overflow-hidden rounded-2xl"
              >
                <div>
                  {/* Category Header */}
                  <div className="flex items-start justify-between gap-3 border-b border-[#E9E3FC]/80 bg-white/30 px-4 py-3.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#8B5CF6]/35 bg-[#141317] text-[#C4B5FD]">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="font-display text-sm font-semibold text-[#111827]">
                            {cat.label}
                          </h3>
                          {cat.corroborated && (
                            <span className="inline-flex items-center gap-0.5 rounded-md border border-[#12804A]/25 bg-[#E7F8EE] px-1.5 py-0.5 text-[10px] font-semibold text-[#12804A]">
                              <CheckCircle2 className="h-2.5 w-2.5" /> Corroborated
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#4B5563]">{cat.description}</p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="inline-block rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE]/90 px-2.5 py-0.5 text-xs font-bold text-[#5B21B6] tabular-nums">
                        +{cat.pointsEarned} pts
                      </span>
                      <div className="mt-1 h-1 w-16 overflow-hidden rounded-full bg-[#ECEEF4] ml-auto">
                        <div
                          className="h-full rounded-full bg-[#12804A]"
                          style={{ width: `${fillPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Evidence Items Inside Category */}
                  <div className="divide-y divide-[#E9E3FC]/80">
                    {cat.signals.slice(0, 4).map((sig) => {
                      const vote = feedbackById[sig.id];
                      return (
                        <div key={sig.id} className="px-4 py-3 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold leading-snug text-[#111827]">
                              {sig.title}
                            </p>
                            <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[#ECEEF4] bg-white/70 p-0.5">
                              <button
                                type="button"
                                title="Mark this signal as valuable"
                                onClick={() => toggleFeedback(sig.id, 'valuable')}
                                className={`compact-pill inline-flex h-6 w-6 items-center justify-center rounded-md transition cursor-pointer ${
                                  vote === 'valuable'
                                    ? 'bg-[#12804A] text-white'
                                    : 'text-[#6B7280] hover:bg-[#E7F8EE] hover:text-[#12804A]'
                                }`}
                              >
                                <ThumbsUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title="Mark this signal as low relevance"
                                onClick={() => toggleFeedback(sig.id, 'noise')}
                                className={`compact-pill inline-flex h-6 w-6 items-center justify-center rounded-md transition cursor-pointer ${
                                  vote === 'noise'
                                    ? 'bg-[#111827] text-[#C4B5FD]'
                                    : 'text-[#6B7280] hover:bg-[#F3EFFE] hover:text-[#111827]'
                                }`}
                              >
                                <ThumbsDown className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          {sig.summary && sig.summary !== sig.title && (
                            <p className="text-[11.5px] leading-relaxed text-[#4B5563] line-clamp-2">
                              {sig.summary}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10.5px] text-[#6B7280]">
                            <ClaimBadge label={sig.label} />
                            <SourceTypeBadge sourceType={sig.sourceType} />
                            <span className="font-medium">{sig.recencyLabel}</span>
                            {sig.sourceUrl ? (
                              <a
                                href={sig.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-[#6D28D9] hover:text-[#111827] hover:underline"
                              >
                                {sig.sourceName}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ) : (
                              <span>{sig.sourceName}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <section className="gong-glass-sheet rounded-2xl p-8 text-center">
          <p className="text-sm font-semibold text-[#111827]">
            No active public buying triggers detected yet for {account.name}.
          </p>
          <p className="mt-1 text-xs text-[#4B5563]">
            Use <strong>Refresh Brief</strong> above to pull fresh public filings, leadership updates, hiring, and news triggers.
          </p>
        </section>
      )}

      {/* Checked & Not Observed Categories */}
      {signalScore.unobservedCategories.length > 0 && (
        <section className="glass-inset flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-4 py-3 text-xs">
          <span className="font-semibold text-[#4B5563]">
            Checked trigger categories with no public match yet:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {signalScore.unobservedCategories.map((cat) => (
              <span
                key={cat.id}
                className="rounded-lg border border-[#ECEEF4] bg-white/65 px-2.5 py-1 text-[11px] font-medium text-[#6B7280]"
              >
                {cat.label}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Behaviour 12 Internal Awareness Section (Excluded from Positive Score & Outreach) */}
      {signalScore.sensitiveSignals.length > 0 && (
        <section className="rounded-2xl border border-[#8B5CF6]/40 bg-[#F3EFFE]/80 p-4 backdrop-blur-md space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#5B21B6]">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              Internal Awareness Only · Excluded from Signal Score &amp; Outreach Openers (Behaviour 12)
            </span>
          </div>
          <div className="space-y-1.5">
            {signalScore.sensitiveSignals.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#8B5CF6]/25 bg-white/70 px-3 py-2 text-xs"
              >
                <span className="font-medium text-[#191626]">{item.title}</span>
                <span className="text-[11px] text-[#5B21B6]">
                  {item.sourceName} {item.publishedDate ? `· ${item.publishedDate}` : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
