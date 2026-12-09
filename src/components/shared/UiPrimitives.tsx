import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Info, ShieldCheck, X } from 'lucide-react';
import { ClaimLabel, QualificationStatus, SourceType, TimingVerdict } from '../../types/whyline';
import { CLAIM_LABEL_STYLES, STATUS_META } from '../../services/frameworkMapper';
import { getCatalogueItem, SignalGroupId } from '../../data/signalCatalogue';

const GLASS_BADGE_BASE =
  'backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.92),0_1px_3px_rgba(14,14,16,0.06)]';

const CLAIM_GLASS_STYLES: Record<ClaimLabel, string> = {
  Known: 'border-[#14533C]/28 bg-[#EAF4EF]/88 text-[#114431]',
  Assumed: 'border-[#C9A45C]/45 bg-[#FBF4E4]/90 text-[#785718]',
  Hypothesis: 'border-[#B6825C]/38 bg-[#F7EFE9]/88 text-[#6B4024]',
  Gap: 'border-[#B87A4B]/42 bg-[#F5ECE4]/90 text-[#7A4420]',
  Unknown: 'border-[#D8D0C4] bg-[#F2EFE9]/88 text-[#665F56]',
  'Seller says': 'border-[#18171B]/25 bg-[#EFEDE9]/90 text-[#141316]',
};

export function ClaimBadge({ label }: { label: ClaimLabel }) {
  const pillStyle = CLAIM_GLASS_STYLES[label] || CLAIM_LABEL_STYLES[label];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-tight ${GLASS_BADGE_BASE} ${pillStyle}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          label === 'Known'
            ? 'bg-[#14533C]'
            : label === 'Assumed'
              ? 'bg-[#B88F3D]'
              : label === 'Hypothesis'
                ? 'bg-[#8A5634]'
                : label === 'Gap'
                  ? 'bg-[#9A5B2C]'
                  : label === 'Seller says'
                    ? 'bg-[#18171B]'
                    : 'bg-[#A69E92]'
        }`}
      />
      {label}
    </span>
  );
}

const CATALOGUE_HUMAN_GROUP: Record<SignalGroupId, string> = {
  people: 'Leadership',
  money: 'Financial',
  strategy: 'Strategy',
  tenders: 'Tender',
  rules: 'Regulatory',
  tech: 'Technology',
  seller: 'Field Note',
};

const CATALOGUE_GLASS_STYLES: Record<SignalGroupId, string> = {
  people: 'border-[#18171B]/22 bg-[#EFEDE9]/88 text-[#141316]',
  money: 'border-[#C9A45C]/45 bg-[#FBF4E4]/90 text-[#785718]',
  strategy: 'border-[#14533C]/28 bg-[#EAF4EF]/88 text-[#114431]',
  tenders: 'border-[#D8D0C4] bg-[#F2EFE9]/88 text-[#4A4640]',
  rules: 'border-[#B6825C]/38 bg-[#F7EFE9]/88 text-[#6B4024]',
  tech: 'border-[#14533C]/22 bg-[#EDF5F1]/88 text-[#14533C]',
  seller: 'border-[#C9A45C]/38 bg-[#F3F0EA]/90 text-[#141316]',
};

export function CatalogueBadge({ catalogueId }: { catalogueId?: string }) {
  if (!catalogueId) return null;
  const item = getCatalogueItem(catalogueId);
  const groupStyle = item
    ? CATALOGUE_GLASS_STYLES[item.group]
    : 'border-[#D8D0C4] bg-[#F2EFE9]/88 text-[#665F56]';
  const label = item
    ? item.id === 'P3' || item.id === 'X3' || item.id === 'X4'
      ? 'Hiring'
      : CATALOGUE_HUMAN_GROUP[item.group]
    : 'Signal';
  return (
    <span
      title={item ? `${item.id} · ${item.name} (Weight ${item.weight}/40)` : catalogueId}
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold tracking-tight ${GLASS_BADGE_BASE} ${groupStyle}`}
    >
      {label}
    </span>
  );
}

export function StatusPill({ status, compact = false }: { status: QualificationStatus; compact?: boolean }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-semibold ${GLASS_BADGE_BASE} ${meta.bg} ${meta.text} ${meta.border} ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-[2px] ${meta.dot}`} />
      {status}
    </span>
  );
}

const TIMING_VERDICT_STYLES: Record<TimingVerdict, string> = {
  'Approach now: sit alongside': 'border-[#14533C]/28 bg-[#EAF4EF]/88 text-[#114431]',
  'Approach now: replace': 'border-[#18171B]/25 bg-[#EFEDE9]/90 text-[#141316]',
  'Approach now: tender open': 'border-[#C9A45C]/45 bg-[#FBF4E4]/90 text-[#785718]',
  Watch: 'border-[#C9A45C]/30 bg-[#F5F2EB]/88 text-[#4A4640]',
  'Leave until': 'border-[#D8D0C4] bg-[#F2EFE9]/88 text-[#665F56]',
};

const LEGACY_TIMING_STYLES: Record<string, string> = {
  'Act now': 'border-[#18171B]/25 bg-[#EFEDE9]/90 text-[#141316]',
  'Build case': 'border-[#14533C]/28 bg-[#EAF4EF]/88 text-[#114431]',
  Monitor: 'border-[#C9A45C]/30 bg-[#F5F2EB]/88 text-[#4A4640]',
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
    ? 'border-[#DEC07C]/34 bg-white/[0.08] text-[#FAF8F4] backdrop-blur-md shadow-[inset_0_1px_0_rgba(246,234,202,0.28),0_4px_12px_-4px_rgba(7,7,9,0.48)]'
    : `${GLASS_BADGE_BASE} ${
        TIMING_VERDICT_STYLES[verdict as TimingVerdict] ||
        LEGACY_TIMING_STYLES[verdict] ||
        'border-[#D8D0C4] bg-[#F2EFE9]/88 text-[#665F56]'
      }`;

  const displayLabel = verdict === 'Leave until' && leaveLabel ? leaveLabel : verdict;
  const showSourceCue = Boolean(onClick) || Boolean(hasSource);
  const dotColor =
    verdict === 'Approach now: sit alongside'
      ? dark
        ? 'bg-[#5EC496]'
        : 'bg-[#14533C]'
      : verdict === 'Approach now: replace' || verdict === 'Act now'
        ? dark
          ? 'bg-[#F0DDB0]'
          : 'bg-[#18171B]'
        : verdict === 'Approach now: tender open'
          ? dark
            ? 'bg-[#C9A45C]'
            : 'bg-[#B88F3D]'
          : 'bg-[#A69E92]';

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
  'Official / Registry': 'border-[#14533C]/28 bg-[#EAF4EF]/88 text-[#114431]',
  'Company release': 'border-[#18171B]/22 bg-[#EFEDE9]/88 text-[#141316]',
  'Major news': 'border-[#C9A45C]/34 bg-[#FBF7EE]/88 text-[#4A4640]',
  'Job advert': 'border-[#D8D0C4] bg-[#F2EFE9]/88 text-[#665F56]',
  'Industry data': 'border-[#14533C]/22 bg-[#EDF5F1]/88 text-[#14533C]',
  'Blog / Opinion': 'border-[#B6825C]/38 bg-[#F7EFE9]/88 text-[#6B4024]',
  'Rep context': 'border-[#C9A45C]/40 bg-[#F3F0EA]/90 text-[#141316]',
};

export function SourceTypeBadge({ sourceType }: { sourceType?: SourceType }) {
  if (!sourceType) return null;
  const style =
    SOURCE_TYPE_STYLES[sourceType] || 'border-[#D8D0C4] bg-[#F2EFE9]/88 text-[#4A4640]';
  return (
    <span
      title={
        sourceType === 'Blog / Opinion'
          ? 'Blog / Opinion source — cannot be labelled Known'
          : sourceType === 'Rep context'
            ? 'Direct rep context — overrides conflicting web findings'
            : `Source type: ${sourceType}`
      }
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold tracking-tight ${GLASS_BADGE_BASE} ${style}`}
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
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${GLASS_BADGE_BASE} ${
        context === 'brief'
          ? 'border-[#14533C]/28 bg-[#EAF4EF]/88 text-[#114431]'
          : 'border-[#C9A45C]/40 bg-[#F3F0EA]/90 text-[#141316]'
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
          ? 'border-[#C9A45C]/45 bg-[#1C1915]/85 text-[#F0DDB0] backdrop-blur-md shadow-[inset_0_1px_0_rgba(240,221,176,0.24),0_4px_12px_-4px_rgba(7,7,9,0.52)]'
          : `${GLASS_BADGE_BASE} border-[#B87A4B]/42 bg-[#F5ECE4]/90 text-[#7A4420]`
      }`}
    >
      <AlertTriangle className="h-3 w-3 shrink-0" />
      Do not mention
    </span>
  );
}

function getLogoInitials(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length > 0 && !['the', 'of', 'and', 'for'].includes(w.toLowerCase()));
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'WL';
}

function normalizeLogoDomain(domain?: string): string {
  if (!domain) return '';
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .replace(/[^a-z0-9.-]/g, '');
}

const ACCOUNT_LOGO_SIZES = {
  sm: { box: 'h-8 w-8 rounded-lg', img: 'h-5 w-5', text: 'text-[11px]' },
  md: { box: 'h-9 w-9 rounded-xl', img: 'h-5 w-5', text: 'text-xs' },
  lg: { box: 'h-11 w-11 rounded-xl', img: 'h-6 w-6', text: 'text-sm' },
} as const;

/**
 * Corporate Account Logo with automatic clean monogram fallback when a domain
 * has no real public logo/favicon (or returns a generic 16px globe icon).
 */
export function AccountLogo({
  name,
  domain,
  size = 'md',
  muted = false,
  dark = false,
}: {
  name: string;
  domain?: string;
  size?: 'sm' | 'md' | 'lg';
  muted?: boolean;
  dark?: boolean;
}) {
  const cleanDomain = normalizeLogoDomain(domain);
  const [logoFailed, setLogoFailed] = useState(!cleanDomain || !cleanDomain.includes('.'));
  const [logoReady, setLogoReady] = useState(false);

  useEffect(() => {
    setLogoFailed(!cleanDomain || !cleanDomain.includes('.'));
    setLogoReady(false);
  }, [cleanDomain]);

  const dims = ACCOUNT_LOGO_SIZES[size];
  const initials = getLogoInitials(name);
  const faviconUrl = cleanDomain
    ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=128`
    : '';

  if (!logoFailed && faviconUrl) {
    return (
      <div
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden border ${dims.box} ${
          dark
            ? 'border-[#C9A45C]/35 bg-white/95'
            : muted
              ? 'border-[#D8D0C4] bg-[#F5F2EB]'
              : 'border-[#DFD8CC] bg-white shadow-2xs'
        }`}
      >
        {!logoReady && (
          <span
            className={`font-display font-semibold tracking-tight ${dims.text} ${
              muted ? 'text-[#787168]' : 'text-[#111114]'
            }`}
          >
            {initials}
          </span>
        )}
        <img
          src={faviconUrl}
          alt={`${name} logo`}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            // Google returns a 16x16 generic globe when no favicon exists for a domain
            if (e.currentTarget.naturalWidth <= 16 && e.currentTarget.naturalHeight <= 16) {
              setLogoFailed(true);
            } else {
              setLogoReady(true);
            }
          }}
          onError={() => setLogoFailed(true)}
          className={`${dims.img} object-contain ${logoReady ? 'opacity-100' : 'opacity-0 absolute'}`}
        />
      </div>
    );
  }

  return (
    <div
      className={`inline-flex shrink-0 items-center justify-center border font-display font-semibold tracking-tight ${dims.box} ${dims.text} ${
        muted
          ? 'border-[#D8D0C4] bg-[#ECE8E0] text-[#787168]'
          : dark
            ? 'border-[#C9A45C]/40 bg-[#18171B] text-[#E6CA8A]'
            : 'border-[#C9A45C]/40 bg-[#111114] text-[#E6CA8A]'
      }`}
    >
      {initials}
    </div>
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
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  const modalNode = (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-[#0E0E10]/55 p-2.5 sm:p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        className="animate-glass-in relative flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#C9A45C]/35 bg-[#FCFBF8]/96 p-4 sm:p-6 text-[#141316] shadow-[0_32px_72px_-18px_rgba(14,14,16,0.34),0_6px_20px_-6px_rgba(14,14,16,0.12)] backdrop-blur-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#C9A45C]/28 pb-3.5">
          <div className="min-w-0">
            <h3 className="font-display text-xl sm:text-2xl font-medium leading-tight tracking-tight text-[#141316]">
              {title}
            </h3>
            {subtitle && <p className="mt-1 text-xs text-[#736C63]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="glass-control compact-pill shrink-0 rounded-lg p-1.5 text-[#736C63] hover:text-[#141316] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3.5 min-h-0 flex-1 overflow-y-auto pr-0.5">{children}</div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
