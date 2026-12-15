import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Calendar,
  Clock,
  ExternalLink,
  Globe,
  Send,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { AccountRecord, SignalItem } from '../../types/whyline';
import { AccountSignalScore } from '../../utils/signalScoring';
import { formatAccountPlace } from '../../utils/accountNormalization';
import {
  isBoilerplateSignal,
  isGeoMismatchSignal,
  resolveSignalEventDate,
  sanitizeSignalText,
  displaySignalSummary,
  displaySignalTitle,
} from '../../utils/signalHygiene';

export { isBoilerplateSignal, isGeoMismatchSignal, resolveSignalEventDate, sanitizeSignalText };
export type { ResolvedSignalDate } from '../../utils/signalHygiene';
import {
  AccountLogo,
  CatalogueBadge,
  ClaimBadge,
  SourceTypeBadge,
  TimingBadge,
} from '../shared/UiPrimitives';
import { SignalScoreBadge } from '../shared/SignalScoreBadge';

export interface SignalDetailDrawerProps {
  open: boolean;
  account: AccountRecord | null;
  signal: SignalItem | null;
  signalScore: AccountSignalScore | null;
  referenceNowMs?: number;
  onClose: () => void;
  onSelectSignal?: (signal: SignalItem) => void;
  onActNow: (accountId: string) => void;
  onOpenBrief: (accountId: string) => void;
  onInspectTiming?: (accountId: string) => void;
  onInspectScore?: (accountId: string) => void;
}


function extractCleanHostname(url?: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return url.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] || url;
  }
}

export function SignalDetailDrawer({
  open,
  account,
  signal,
  signalScore,
  referenceNowMs,
  onClose,
  onSelectSignal,
  onActNow,
  onOpenBrief,
  onInspectTiming,
  onInspectScore,
}: SignalDetailDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const otherSignals = useMemo(() => {
    if (!account || !signal) return [];
    const candidates = account.signals.filter(
      (s) =>
        !s.doNotMention &&
        s.id !== signal.id &&
        !isBoilerplateSignal(s) &&
        !isGeoMismatchSignal(account, s)
    );
    return candidates
      .slice()
      .sort((a, b) => {
        const tsA = resolveSignalEventDate(a.publishedDate, a.title, a.summary, referenceNowMs).timestamp ?? 0;
        const tsB = resolveSignalEventDate(b.publishedDate, b.title, b.summary, referenceNowMs).timestamp ?? 0;
        return tsB - tsA;
      })
      .slice(0, 4);
  }, [account, signal, referenceNowMs]);

  if (!open || !account || !signal) return null;

  const eventDate = resolveSignalEventDate(
    signal.publishedDate,
    signal.title,
    signal.summary,
    referenceNowMs
  );
  const cleanTitle = displaySignalTitle(signal.title, signal.summary);
  const cleanSummary = displaySignalSummary(signal.summary, signal.title);
  const hostname = extractCleanHostname(signal.sourceUrl);

  const recencyPillClass =
    eventDate.ageDays !== null && eventDate.ageDays <= 30
      ? 'border-[#12804A]/28 bg-[#E7F8EE] text-[#12804A]'
      : eventDate.ageDays !== null && eventDate.ageDays <= 90
        ? 'border-[#8B5CF6]/45 bg-[#F3EFFE] text-[#5B21B6]'
        : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#4B5563]';

  const drawerNode = (
    <div
      className="fixed inset-0 z-[90] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="signal-detail-drawer-title"
    >
      {/* Frosted Obsidian Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="signal-detail-backdrop fixed inset-0 cursor-pointer"
      />

      {/* Right-Side Frosted Crystal Liquid Glass Slide-Over Drawer */}
      <aside className="signal-detail-drawer relative z-10 flex h-full w-full max-w-[540px] flex-col overflow-hidden text-[#111827] ring-1 ring-[#8B5CF6]/20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-px bg-gradient-to-r from-transparent via-white to-transparent opacity-95"
        />
        {/* Sticky Top Header: Eyebrow + Account Context + Badges */}
        <header className="shrink-0 border-b border-[#8B5CF6]/18 bg-white/76 px-6 pb-5 pt-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.96)] backdrop-blur-2xl backdrop-saturate-[185%]">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#6D28D9]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#8B5CF6] shadow-[0_0_8px_rgba(139,92,246,0.75)]" aria-hidden="true" />
              Buying Signal Detail
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close signal detail drawer"
              className="glass-control compact-pill inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#4B5563] hover:text-[#111827] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Account Identity Row */}
          <div className="mt-4 flex items-center gap-3.5">
            <AccountLogo
              name={account.name}
              domain={account.domain}
              size="md"
              muted={account.timingVerdict === 'Leave until'}
            />
            <div className="min-w-0 flex-1">
              <h2 className="font-display truncate text-[19px] font-semibold leading-tight text-[#111827]">
                {account.name}
              </h2>
              <p className="mt-0.5 truncate text-xs text-[#4B5563]">
                {formatAccountPlace(account)}
              </p>
            </div>
          </div>

          {/* Timing & Multi-Signal Score Badges */}
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <TimingBadge
              verdict={account.timingVerdict}
              leaveLabel={account.leaveUntilLabel}
              hasSource={Boolean(account.installedBaseTiming)}
              onClick={
                onInspectTiming
                  ? (e) => {
                      e.stopPropagation();
                      onInspectTiming(account.id);
                    }
                  : undefined
              }
            />
            {signalScore && (
              <SignalScoreBadge
                signalScore={signalScore}
                onClick={
                  onInspectScore
                    ? (e) => {
                        e.stopPropagation();
                        onInspectScore(account.id);
                      }
                    : undefined
                }
              />
            )}
          </div>
        </header>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {/* Date & Provenance Metadata Strip */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              title={eventDate.hasDate ? `Event date: ${eventDate.eventDateLabel}` : 'No publication date reported on source'}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                eventDate.hasDate
                  ? 'border-white/90 bg-white/85 text-[#191626] shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_1px_4px_-1px_rgba(17,15,24,0.08)] ring-1 ring-[#8B5CF6]/15'
                  : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#6B7280]'
              }`}
            >
              <Calendar className={`h-3 w-3 ${eventDate.hasDate ? 'text-[#6D28D9]' : 'text-[#9CA3AF]'}`} />
              {eventDate.eventDateLabel}
            </span>
            {eventDate.hasDate && eventDate.recencyLabel && (
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${recencyPillClass}`}
              >
                <Clock className="h-3 w-3" />
                {eventDate.recencyLabel}
              </span>
            )}
            <CatalogueBadge catalogueId={signal.catalogueId} />
            <ClaimBadge label={signal.label} />
            {signal.sourceType && <SourceTypeBadge sourceType={signal.sourceType} />}
          </div>

          {/* Bold Signal Headline + Complete Summary */}
          <div className="space-y-3">
            <h3
              id="signal-detail-drawer-title"
              className="font-display text-[21px] font-semibold leading-[1.3] tracking-[-0.02em] text-[#111827]"
            >
              {cleanTitle}
            </h3>
            <p className="text-[14px] leading-[1.72] text-[#374151]">
              {cleanSummary}
            </p>
          </div>

          {/* Recommended Action Window & Target Stakeholder */}
          <div className="glass-inset grid gap-3 rounded-2xl p-4 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                <Sparkles className="h-3 w-3" />
                Action Window
              </div>
              <p className="text-xs font-semibold leading-snug text-[#111827]">
                {account.actByLine}
              </p>
            </div>
            <div className="space-y-1 sm:border-l sm:border-[#E9E3FC]/80 sm:pl-3.5">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#4B5563]">
                <User className="h-3 w-3 text-[#6D28D9]" />
                Primary Persona
              </div>
              <p className="text-xs font-semibold leading-snug text-[#111827]">
                {account.meetingPersona}
              </p>
            </div>
          </div>

          {/* Direct External Source Card */}
          <div className="space-y-2">
            <div className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
              Verified Primary Source
            </div>
            {signal.sourceUrl ? (
              <a
                href={signal.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="group flex items-center justify-between gap-3 rounded-2xl border border-white/90 bg-white/82 p-4 ring-1 ring-[#8B5CF6]/24 shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.96),0_8px_22px_-12px_rgba(17,15,24,0.14)] backdrop-blur-xl transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/95 hover:ring-[#8B5CF6]/55 hover:shadow-[inset_0_1px_0.5px_rgba(255,255,255,1),0_14px_30px_-14px_rgba(124,58,237,0.24)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#8B5CF6]/28 bg-[#F3EFFE]/90 text-[#6D28D9] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
                    <Globe className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#111827] group-hover:text-[#6D28D9] transition-colors">
                      {signal.sourceName || 'Public Primary Source'}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[#6B7280]">
                      {hostname}
                    </div>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#8B5CF6]/35 bg-[#F3EFFE]/90 px-3 py-1.5 text-[11.5px] font-semibold text-[#5B21B6] shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] transition group-hover:bg-[#110F18] group-hover:border-[#110F18] group-hover:text-[#C4B5FD]">
                  Open Source
                  <ExternalLink className="h-3 w-3" />
                </span>
              </a>
            ) : (
              <div className="glass-inset rounded-2xl p-4">
                <div className="text-xs font-semibold text-[#111827]">
                  {signal.sourceName || 'Field Intelligence Note'}
                </div>
                <p className="mt-1 text-[11.5px] text-[#4B5563]">
                  Captured directly as rep context ({signal.label}). No external URL attached.
                </p>
              </div>
            )}
          </div>

          {/* Other Recent Signals at This Account (Quick Switch) */}
          {otherSignals.length > 0 && onSelectSignal && (
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                  More Signals at {account.name}
                </span>
                <span className="text-[11px] font-medium text-[#6B7280] tabular-nums">
                  {otherSignals.length} more
                </span>
              </div>
              <div className="space-y-2">
                {otherSignals.map((other) => {
                  const otherDate = resolveSignalEventDate(
                    other.publishedDate,
                    other.title,
                    other.summary,
                    referenceNowMs
                  );
                  return (
                    <button
                      key={other.id}
                      type="button"
                      onClick={() => onSelectSignal(other)}
                      className="group flex w-full items-start justify-between gap-3 rounded-xl border border-white/90 bg-white/76 px-3.5 py-2.5 text-left ring-1 ring-[#8B5CF6]/16 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_4px_12px_-8px_rgba(17,15,24,0.10)] backdrop-blur-lg transition-all duration-200 hover:-translate-y-0.5 hover:bg-white/95 hover:ring-[#8B5CF6]/42 hover:shadow-[inset_0_1px_0_rgba(255,255,255,1),0_10px_22px_-12px_rgba(124,58,237,0.20)] cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <CatalogueBadge catalogueId={other.catalogueId} />
                          <span className="text-[10.5px] font-medium text-[#6B7280] tabular-nums">
                            {otherDate.eventDateLabel}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-1 text-xs font-semibold text-[#191626] group-hover:text-[#6D28D9] transition-colors">
                          {displaySignalTitle(other.title, other.summary)}
                        </p>
                      </div>
                      <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-[#A1A1AA] transition group-hover:translate-x-0.5 group-hover:text-[#6D28D9]" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer CTAs */}
        <footer className="shrink-0 border-t border-[#8B5CF6]/18 bg-white/80 px-6 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.96)] backdrop-blur-2xl backdrop-saturate-[185%]">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => {
                const id = account.id;
                onClose();
                onActNow(id);
              }}
              className="btn-champagne inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              Act Now on this Signal
            </button>
            <button
              type="button"
              onClick={() => {
                const id = account.id;
                onClose();
                onOpenBrief(id);
              }}
              className="btn-claret inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Open Full Brief
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
            </button>
          </div>
        </footer>
      </aside>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(drawerNode, document.body) : drawerNode;
}
