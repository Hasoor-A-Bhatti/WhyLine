import React, { useEffect } from 'react';
import { AlertTriangle, Info, ShieldCheck, X } from 'lucide-react';
import { ClaimLabel, QualificationStatus, SourceType, TimingVerdict } from '../../types/whyline';
import { CLAIM_LABEL_STYLES, STATUS_META } from '../../services/frameworkMapper';
import { getCatalogueItem, SIGNAL_GROUPS } from '../../data/signalCatalogue';

const CLAIM_GLASS_STYLES: Record<ClaimLabel, string> = {
  Known: 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]',
  Assumed: 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]',
  Hypothesis: 'border-[#e6c5ce] bg-[#f9ecef] text-[#7c2238]',
  Gap: 'border-[#e7bec7] bg-[#fbecef] text-[#8e2138]',
  Unknown: 'border-[#ddd3c4] bg-[#f2ede4] text-[#6c5e58]',
  'Seller says': 'border-[#dbb8c2] bg-[#f5e7eb] text-[#541625]',
};

export function ClaimBadge({ label }: { label: ClaimLabel }) {
  const pillStyle = CLAIM_GLASS_STYLES[label] || CLAIM_LABEL_STYLES[label];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-tight ${pillStyle}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          label === 'Known'
            ? 'bg-[#2f7b55]'
            : label === 'Assumed'
              ? 'bg-[#b38225]'
              : label === 'Hypothesis'
                ? 'bg-[#942b44]'
                : label === 'Gap'
                  ? 'bg-[#a61c39]'
                  : label === 'Seller says'
                    ? 'bg-[#541625]'
                    : 'bg-[#a99c8e]'
        }`}
      />
      {label}
    </span>
  );
}

export function CatalogueBadge({ catalogueId }: { catalogueId?: string }) {
  if (!catalogueId) return null;
  const item = getCatalogueItem(catalogueId);
  const groupStyle = item ? SIGNAL_GROUPS[item.group].chipClass : 'bg-[#f2ede4] text-[#6c5e58] border-[#ddd3c4]';
  const label = item ? `${SIGNAL_GROUPS[item.group].short} · ${catalogueId}` : catalogueId;
  return (
    <span
      title={item ? `${item.id} · ${item.name} (Weight ${item.weight}/40)` : catalogueId}
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${groupStyle}`}
    >
      {label}
    </span>
  );
}

export function StatusPill({ status, compact = false }: { status: QualificationStatus; compact?: boolean }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-semibold ${meta.bg} ${meta.text} ${meta.border} ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-[2px] ${meta.dot}`} />
      {status}
    </span>
  );
}

const TIMING_VERDICT_STYLES: Record<TimingVerdict, string> = {
  'Approach now: sit alongside': 'border-[#c4dece] bg-[#eaf4ee] text-[#1f593c]',
  'Approach now: replace': 'border-[#e4cfd4] bg-[#f7eef0] text-[#5d1a2b]',
  'Approach now: tender open': 'border-[#e7d4b3] bg-[#f8efe3] text-[#7c3c1e]',
  Watch: 'border-[#dfd5c6] bg-[#f3eee5] text-[#5e514b]',
  'Leave until': 'border-[#dfd6c9] bg-[#f1ece4] text-[#6d605a]',
};

const LEGACY_TIMING_STYLES: Record<string, string> = {
  'Act now': 'border-[#e4cfd4] bg-[#f7eef0] text-[#5d1a2b]',
  'Build case': 'border-[#c4dece] bg-[#eaf4ee] text-[#1f593c]',
  Monitor: 'border-[#dfd5c6] bg-[#f3eee5] text-[#5e514b]',
};

export function TimingBadge({
  verdict,
  leaveLabel,
  onClick,
  hasSource,
  title,
  dark = false,
}: {
  verdict: TimingVerdict | string;
  leaveLabel?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  hasSource?: boolean;
  title?: string;
  dark?: boolean;
}) {
  const style = dark
    ? 'border-white/20 bg-white/10 text-[#fdfaf5] backdrop-blur-md'
    : TIMING_VERDICT_STYLES[verdict as TimingVerdict] ||
      LEGACY_TIMING_STYLES[verdict] ||
      'border-[#dfd6c9] bg-[#f1ece4] text-[#6d605a]';

  const displayLabel = verdict === 'Leave until' && leaveLabel ? leaveLabel : verdict;
  const showSourceCue = Boolean(onClick) || Boolean(hasSource);
  const dotColor =
    verdict === 'Approach now: sit alongside'
      ? dark
        ? 'bg-[#6bd49c]'
        : 'bg-[#2f7b55]'
      : verdict === 'Approach now: replace' || verdict === 'Act now'
        ? dark
          ? 'bg-[#f0b4c0]'
          : 'bg-[#6e1f33]'
        : verdict === 'Approach now: tender open'
          ? dark
            ? 'bg-[#ebd49c]'
            : 'bg-[#943d24]'
          : 'bg-[#9c8f83]';

  const baseClass = `inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold transition ${style}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        onDoubleClick={(e) => e.stopPropagation()}
        title={title || 'Click to inspect installed-base timing basis & public source'}
        className={`${baseClass} compact-pill cursor-pointer hover:brightness-[0.97] active:scale-[0.98]`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${dotColor}`} />
        <span>{displayLabel}</span>
        {showSourceCue && <Info className="h-3 w-3 shrink-0 opacity-70" />}
      </button>
    );
  }

  return (
    <span title={title} className={baseClass}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${dotColor}`} />
      <span>{displayLabel}</span>
      {hasSource && <Info className="h-3 w-3 shrink-0 opacity-70" />}
    </span>
  );
}

const SOURCE_TYPE_STYLES: Record<SourceType, string> = {
  'Official / Registry': 'border-[#c4dece] bg-[#eaf4ee] text-[#1f593c]',
  'Company release': 'border-[#e4cfd4] bg-[#f7eef0] text-[#5d1a2b]',
  'Major news': 'border-[#dfd5c6] bg-[#f4efe6] text-[#4b3d38]',
  'Job advert': 'border-[#dfd6c9] bg-[#f1ece4] text-[#6d605a]',
  'Industry data': 'border-[#d6e0d8] bg-[#eff4f0] text-[#2c5740]',
  'Blog / Opinion': 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]',
  'Rep context': 'border-[#dbb8c2] bg-[#f5e7eb] text-[#541625]',
};

export function SourceTypeBadge({ sourceType }: { sourceType?: SourceType }) {
  if (!sourceType) return null;
  const style = SOURCE_TYPE_STYLES[sourceType] || 'border-[#dfd6c9] bg-[#f4efe6] text-[#5c4c47]';
  return (
    <span
      title={
        sourceType === 'Blog / Opinion'
          ? 'Blog / Opinion source — cannot be labelled Known'
          : sourceType === 'Rep context'
            ? 'Direct rep context — overrides conflicting web findings'
            : `Source type: ${sourceType}`
      }
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold tracking-tight ${style}`}
    >
      {sourceType}
    </span>
  );
}

export function Behaviour13Badge({ context }: { context: 'brief' | 'outreach' }) {
  return (
    <span
      title={
        context === 'brief'
          ? 'Behaviour 13 enforced: Briefs and Qualification records use dated public primary sources only — never outreach contacts.'
          : 'Behaviour 13 enforced: People Finder & Enrichment data stays isolated for outreach only and never enters Brief evidence.'
      }
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
        context === 'brief'
          ? 'border-[#c4dece] bg-[#eaf4ee] text-[#1f593c]'
          : 'border-[#e4cfd4] bg-[#f7eef0] text-[#5d1a2b]'
      }`}
    >
      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
      {context === 'brief' ? 'Public primary sources only' : 'Outreach only · Isolated from brief'}
    </span>
  );
}

export function DoNotMentionBadge({ reason, dark = false }: { reason?: string; dark?: boolean }) {
  return (
    <span
      title={reason || 'Sensitive signal excluded from openers and outreach'}
      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${
        dark
          ? 'border-[#e8a3b3]/35 bg-[#7a1e34]/45 text-[#fbe8ec] backdrop-blur-md'
          : 'border-[#e9c5ce] bg-[#faecef] text-[#8a223a]'
      }`}
    >
      <AlertTriangle className="h-3 w-3 shrink-0" />
      Do not mention
    </span>
  );
}

export function GlassModal({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#230910]/40 p-2.5 sm:p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        className="glass-dock animate-glass-in relative flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl p-4 sm:p-6 text-[#1c1013]"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#e3dace] pb-3.5">
          <div className="min-w-0">
            <h3 className="font-display text-xl sm:text-2xl font-bold leading-tight tracking-tight text-[#1c1013]">
              {title}
            </h3>
            {subtitle && <p className="mt-1 text-xs text-[#6c5b55]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="glass-control compact-pill shrink-0 rounded-lg p-1.5 text-[#6c5b55] hover:text-[#1c1013] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3.5 min-h-0 flex-1 overflow-y-auto pr-0.5">{children}</div>
      </div>
    </div>
  );
}
