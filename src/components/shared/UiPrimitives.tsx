import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Info, ShieldCheck, X } from 'lucide-react';
import { ClaimLabel, QualificationStatus, SourceType, TimingVerdict } from '../../types/whyline';
import { STATUS_META } from '../../services/frameworkMapper';
import { getCatalogueItem, SignalGroupId } from '../../data/signalCatalogue';

const PILL_CLASS = 'status-pill inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold';
const DOT_CLASS = 'status-dot size-1.5 shrink-0 rounded-full';

const CLAIM_TONES: Record<ClaimLabel, string> = {
  Known: 'status-positive',
  Assumed: 'status-caution',
  Hypothesis: 'status-info',
  Gap: 'status-alert',
  Unknown: 'status-neutral',
  'Seller says': 'status-info',
};

export function ClaimBadge({ label }: { label: ClaimLabel }) {
  return (
    <span className={`${PILL_CLASS} ${CLAIM_TONES[label] || 'status-neutral'}`}>
      <span className={DOT_CLASS} aria-hidden="true" />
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

export function CatalogueBadge({ catalogueId }: { catalogueId?: string }) {
  if (!catalogueId) return null;
  const item = getCatalogueItem(catalogueId);
  const label = item
    ? item.id === 'P3' || item.id === 'X3' || item.id === 'X4'
      ? 'Hiring'
      : CATALOGUE_HUMAN_GROUP[item.group]
    : 'Signal';
  return (
    <span
      title={item ? `${item.id} · ${item.name} (Weight ${item.weight}/40)` : catalogueId}
      className={`${PILL_CLASS} status-info`}
    >
      <span className={DOT_CLASS} aria-hidden="true" />
      {label}
    </span>
  );
}

export function StatusPill({ status, compact = false }: { status: QualificationStatus; compact?: boolean }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-semibold ${meta.bg} ${meta.text} ${meta.border} ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${meta.dot}`} />
      {status}
    </span>
  );
}

const TIMING_TONES: Record<string, string> = {
  'Approach now: sit alongside': 'status-positive',
  'Approach now: replace': 'status-positive',
  'Approach now: tender open': 'status-positive',
  'Act now': 'status-positive',
  'Build case': 'status-positive',
  Watch: 'status-caution',
  Monitor: 'status-caution',
  'Leave until': 'status-alert',
};

export function TimingBadge({
  verdict,
  leaveLabel,
  onClick,
  hasSource,
  title,
  dark = false,
  labelOverride,
}: {
  /** Shown instead of the verdict text (e.g. "Active · Queue" when not in the top act-now list). */
  labelOverride?: string;
  verdict: TimingVerdict | string;
  leaveLabel?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  hasSource?: boolean;
  title?: string;
  dark?: boolean;
}) {
  const tone = TIMING_TONES[verdict] || 'status-neutral';
  const displayLabel = labelOverride || (verdict === 'Leave until' && leaveLabel ? leaveLabel : verdict);
  const showSourceCue = Boolean(onClick) || Boolean(hasSource);
  const baseClass = `${PILL_CLASS} ${tone} transition ${dark ? 'status-pill-dark' : ''}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        onDoubleClick={(e) => e.stopPropagation()}
        title={title || 'Click to inspect installed-base timing basis & public source'}
        className={`${baseClass} compact-pill cursor-pointer hover:brightness-[0.97] active:scale-[0.98]`}
      >
        <span className={DOT_CLASS} aria-hidden="true" />
        <span className="min-w-0 truncate">{displayLabel}</span>
        {showSourceCue && <Info className="h-3 w-3 shrink-0 opacity-70" />}
      </button>
    );
  }

  return (
    <span title={title} className={baseClass}>
      <span className={DOT_CLASS} aria-hidden="true" />
      <span className="min-w-0 truncate">{displayLabel}</span>
      {hasSource && <Info className="h-3 w-3 shrink-0 opacity-70" />}
    </span>
  );
}

const SOURCE_TONES: Record<SourceType, string> = {
  'Official / Registry': 'status-positive',
  'Company release': 'status-info',
  'Major news': 'status-info',
  'Job advert': 'status-neutral',
  'Industry data': 'status-info',
  'Blog / Opinion': 'status-caution',
  'Rep context': 'status-info',
};

export function SourceTypeBadge({ sourceType }: { sourceType?: SourceType }) {
  if (!sourceType) return null;
  const tone = SOURCE_TONES[sourceType] || 'status-neutral';
  return (
    <span
      title={
        sourceType === 'Blog / Opinion'
          ? 'Blog / Opinion source — cannot be labelled Known'
          : sourceType === 'Rep context'
            ? 'Direct rep context — overrides conflicting web findings'
            : `Source type: ${sourceType}`
      }
      className={`${PILL_CLASS} ${tone}`}
    >
      <span className={DOT_CLASS} aria-hidden="true" />
      {sourceType}
    </span>
  );
}

export function Behaviour13Badge({ context }: { context: 'brief' | 'outreach' }) {
  return (
    <span
      title={
        context === 'brief'
          ? 'Public primary sources only — kept separate from outreach contacts.'
          : 'Outreach contacts stay isolated from briefs and deal evidence.'
      }
      className={`${PILL_CLASS} ${context === 'brief' ? 'status-positive' : 'status-info'}`}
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
      className={`${PILL_CLASS} status-alert ${dark ? 'status-pill-dark' : ''}`}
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

const NON_PUBLIC_LOGO_DOMAINS = new Set([
  'almizanbank.ae',
  'gulfgrid.sa',
  'crescentcloud.qa',
  'duneslogistics.ae',
  'desertretail.ae',
  'aegiscloud.ae',
  'alnoorholdings.com',
  'gulfhorizongroup.com',
  'crescentpeakindustries.com',
  'meridiancapitalpartners.com',
  'atlasbaylogistics.com',
  'sovereigngridenergy.com',
  'falconcresttelecom.com',
  'oasiscarehealthsystems.com',
  'dunelineinfrastructure.com',
  'redseacommercialbank.com',
  'example.com',
  'example.org',
  'example.net',
  'localhost',
  '127.0.0.1',
]);

const NON_PUBLIC_LOGO_TLDS = ['.local', '.localhost', '.internal', '.test', '.invalid', '.example'];

// Session-level cache so a domain whose favicon fails once is never requested again
const FAILED_LOGO_DOMAINS = new Set<string>();

function shouldUseMonogramOnly(cleanDomain: string): boolean {
  if (!cleanDomain || !cleanDomain.includes('.')) return true;
  if (FAILED_LOGO_DOMAINS.has(cleanDomain)) return true;
  if (NON_PUBLIC_LOGO_DOMAINS.has(cleanDomain)) return true;
  for (const blocked of NON_PUBLIC_LOGO_DOMAINS) {
    if (cleanDomain.endsWith(`.${blocked}`)) return true;
  }
  for (const tld of NON_PUBLIC_LOGO_TLDS) {
    if (cleanDomain.endsWith(tld)) return true;
  }
  return false;
}

const ACCOUNT_LOGO_SIZES = {
  sm: { box: 'h-8 w-8 rounded-full', img: 'h-5 w-5', text: 'text-[11px]' },
  md: { box: 'h-9 w-9 rounded-full', img: 'h-5 w-5', text: 'text-xs' },
  lg: { box: 'h-11 w-11 rounded-full', img: 'h-6 w-6', text: 'text-sm' },
} as const;

/**
 * Corporate Account Logo with automatic clean monogram fallback when a domain
 * is a demo/non-public domain or has no real public logo/favicon.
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
  const monogramOnly = shouldUseMonogramOnly(cleanDomain);
  const [logoFailed, setLogoFailed] = useState(monogramOnly);
  const [logoReady, setLogoReady] = useState(false);

  useEffect(() => {
    setLogoFailed(shouldUseMonogramOnly(cleanDomain));
    setLogoReady(false);
  }, [cleanDomain]);

  const dims = ACCOUNT_LOGO_SIZES[size];
  const initials = getLogoInitials(name);
  const faviconUrl =
    !monogramOnly && cleanDomain
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=128`
      : '';

  if (!logoFailed && faviconUrl) {
    return (
      <div
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden border ${dims.box} ${
          dark
            ? 'border-[#8B5CF6]/35 bg-white/95'
            : muted
              ? 'border-[#ECEEF4] bg-[#F3EFFE]'
              : 'border-[#ECEEF4] bg-white shadow-2xs'
        }`}
      >
        {!logoReady && (
          <span
            className={`font-display font-semibold tracking-tight ${dims.text} ${
              muted ? 'text-[#6B7280]' : 'text-[#111827]'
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
              FAILED_LOGO_DOMAINS.add(cleanDomain);
              setLogoFailed(true);
            } else {
              setLogoReady(true);
            }
          }}
          onError={() => {
            FAILED_LOGO_DOMAINS.add(cleanDomain);
            setLogoFailed(true);
          }}
          className={`${dims.img} object-contain ${logoReady ? 'opacity-100' : 'opacity-0 absolute'}`}
        />
      </div>
    );
  }

  return (
    <div
      className={`inline-flex shrink-0 items-center justify-center border font-display font-semibold tracking-tight ${dims.box} ${dims.text} ${
        muted
          ? 'border-[#ECEEF4] bg-[#ECEEF4] text-[#6B7280]'
          : dark
            ? 'border-[#8B5CF6]/40 bg-[#191626] text-[#C4B5FD]'
            : 'border-[#DDD6FE] bg-[#F3EFFE] text-[#6D28D9]'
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
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-[#110F18]/48 p-2.5 sm:p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        className="glass-modal-sheet animate-glass-in relative flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/90 bg-white/88 p-4 sm:p-6 text-[#111827] ring-1 ring-[#8B5CF6]/25 shadow-[inset_0_1px_0.5px_rgba(255,255,255,0.98),inset_0_-0.5px_0_rgba(139,92,246,0.14),0_32px_72px_-18px_rgba(17,15,24,0.34),0_8px_24px_-6px_rgba(124,58,237,0.16)] backdrop-blur-2xl backdrop-saturate-[185%]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent opacity-95"
        />
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#8B5CF6]/18 pb-3.5">
          <div className="min-w-0">
            <h3 className="font-display text-xl sm:text-2xl font-medium leading-tight tracking-tight text-[#111827]">
              {title}
            </h3>
            {subtitle && <p className="mt-1 text-xs text-[#6B7280]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="glass-control compact-pill shrink-0 rounded-lg p-1.5 text-[#6B7280] hover:text-[#111827] cursor-pointer"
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

/* ============================================================================
   LIQUID GLASS GLIDING INDICATOR TRACK
   Smoothly slides a frosted optical lens between toggled buttons.
============================================================================ */
export type LiquidGlassVariant = 'light' | 'obsidian' | 'violet' | 'sidebar' | 'tab';

interface LiquidPillGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
  visible: boolean;
}

const LIQUID_GLASS_VARIANT_CLASS: Record<LiquidGlassVariant, string> = {
  light: 'liquid-glass-pill-light',
  obsidian: 'liquid-glass-pill-obsidian',
  violet: 'liquid-glass-pill-violet',
  sidebar: 'liquid-glass-pill-sidebar',
  tab: 'liquid-glass-pill-tab',
};

function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

export function LiquidGlassTrack({
  activeKey,
  variant = 'light',
  pillClassName = 'rounded-lg',
  className = '',
  as = 'div',
  role,
  'aria-label': ariaLabel,
  children,
}: {
  activeKey: string | number | null | undefined;
  variant?: LiquidGlassVariant;
  pillClassName?: string;
  className?: string;
  as?: 'div' | 'nav';
  role?: React.AriaRole;
  'aria-label'?: string;
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement & HTMLElement>(null);
  const hasPositionedRef = useRef(false);
  const prevKeyRef = useRef<string | null>(null);
  const glideTimerRef = useRef<number | null>(null);

  const [geom, setGeom] = useState<LiquidPillGeometry>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    visible: false,
  });
  const [animateReady, setAnimateReady] = useState(false);
  const [isGliding, setIsGliding] = useState(false);

  const keyStr = activeKey === null || activeKey === undefined ? '' : String(activeKey);

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container || !keyStr) {
      setGeom((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const target = container.querySelector<HTMLElement>(
      `[data-liquid-key="${escapeAttrValue(keyStr)}"]`
    );
    if (!target || target.offsetWidth === 0 || target.offsetHeight === 0) {
      setGeom((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const cRect = container.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    const scaleX = container.offsetWidth > 0 ? cRect.width / container.offsetWidth : 1;
    const scaleY = container.offsetHeight > 0 ? cRect.height / container.offsetHeight : 1;

    const left = (tRect.left - cRect.left) / scaleX + container.scrollLeft - container.clientLeft;
    const top = (tRect.top - cRect.top) / scaleY + container.scrollTop - container.clientTop;
    const width = tRect.width / scaleX;
    const height = tRect.height / scaleY;

    setGeom((prev) => {
      if (
        prev.visible &&
        Math.abs(prev.left - left) < 0.5 &&
        Math.abs(prev.top - top) < 0.5 &&
        Math.abs(prev.width - width) < 0.5 &&
        Math.abs(prev.height - height) < 0.5
      ) {
        return prev;
      }
      return { left, top, width, height, visible: true };
    });

    if (!hasPositionedRef.current) {
      hasPositionedRef.current = true;
      requestAnimationFrame(() => setAnimateReady(true));
    }
  }, [keyStr]);

  useLayoutEffect(() => {
    const prevKey = prevKeyRef.current;
    measure();

    if (prevKey !== null && prevKey !== keyStr && keyStr) {
      setIsGliding(true);
      if (glideTimerRef.current) window.clearTimeout(glideTimerRef.current);
      glideTimerRef.current = window.setTimeout(() => {
        setIsGliding(false);
        glideTimerRef.current = null;
      }, 340);
    }
    prevKeyRef.current = keyStr;
  }, [keyStr, measure]);

  useEffect(() => {
    return () => {
      if (glideTimerRef.current) window.clearTimeout(glideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleResize = () => measure();
    window.addEventListener('resize', handleResize);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measure());
      ro.observe(container);
      if (keyStr) {
        const target = container.querySelector<HTMLElement>(
          `[data-liquid-key="${escapeAttrValue(keyStr)}"]`
        );
        if (target) ro.observe(target);
      }
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      ro?.disconnect();
    };
  }, [keyStr, measure]);

  const Tag = as;

  return (
    <Tag
      ref={containerRef as React.RefObject<HTMLDivElement>}
      role={role}
      aria-label={ariaLabel}
      className={`liquid-glass-track relative ${className}`}
    >
      <span
        aria-hidden="true"
        data-ready={animateReady ? 'true' : 'false'}
        data-gliding={isGliding ? 'true' : 'false'}
        className={`liquid-glass-pill ${LIQUID_GLASS_VARIANT_CLASS[variant]} ${pillClassName}`}
        style={{
          transform: `translate3d(${geom.left}px, ${geom.top}px, 0)`,
          width: `${geom.width}px`,
          height: `${geom.height}px`,
          opacity: geom.visible ? 1 : 0,
        }}
      />
      {children}
    </Tag>
  );
}
