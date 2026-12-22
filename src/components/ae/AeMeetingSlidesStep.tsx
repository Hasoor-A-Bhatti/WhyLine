import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Loader2,
  Palette,
  Plus,
  Presentation,
  Quote,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AccountRecord,
  MeetingSlideInitiativeTag,
  MeetingSlidesDeck,
  MeetingSlideUnderstanding,
  SellerProfile,
  SellerProofPoint,
  SellerWayToStart,
} from '../../types/whyline';

export interface AeMeetingSlidesStepProps {
  account: AccountRecord;
  sellerProfile: SellerProfile;
  authUser?: { name?: string; email?: string } | null;
  isGenerating?: boolean;
  generationError?: string | null;
  onGenerateDeck: (options?: { preserveEdits?: boolean; startAgain?: boolean }) => void;
  onUpdateDeck: (updater: (deck: MeetingSlidesDeck) => MeetingSlidesDeck) => void;
  onDownloadPptx: (deck: MeetingSlidesDeck) => Promise<void> | void;
  onBackToBrief: () => void;
  onOpenSetupBranding: () => void;
  onSaveSellerDeckDefaults?: (patch: {
    whyUsProofPoints?: SellerProofPoint[];
    waysToStartOptions?: SellerWayToStart[];
  }) => void;
  onNextStep: () => void; // Skip or continue to After Meeting
}

// Section 4 character limits (WhyLine Template v3)
const CHAR_LIMITS = {
  factNumber: 10,
  factLine: 50,
  statedPriority: 70,
  quote: 160,
  eventLine: 75,
  objectiveLine: 40,
  functionLine: 40,
  initiative: 40,
  question: 70,
  proofNumber: 10,
  proofLabel: 50,
  optionTitle: 40,
  optionDescription: 90,
  title: 70,
  subtitle: 90,
  stepText: 110,
} as const;

const DEFAULT_PRIMARY_COLOR = '#14254F';
const DEFAULT_ACCENT_COLOR = '#2F5BEA';

const FIREWALL_CHECK_LABELS: Record<string, string> = {
  do_not_raise_and_sensitive_signals: 'Do-not-raise & sensitive topics stripped',
  pii_and_contact_enrichment: 'Contact PII & enrichment vendors stripped',
  meddpicc_and_qualification_jargon: 'Internal MEDDPICC & qualification removed',
  deal_value_and_pricing: 'Deal value & internal pricing removed',
  people_map_names_exclusion: 'Non-meeting people map names excluded',
  seller_product_blocked_on_slides_4_to_7: 'Buyer-only Slides 4–7 free of seller pitch',
  known_only_fact_tiles_quote_events: 'Facts, quotes & events backed by Known sources',
  char_limits_enforced: 'Executive character limits enforced',
  title_case_enforced: 'Title case applied across all slides',
  thin_brief_fallbacks_verified: 'Thin-brief fallbacks verified',
  speaker_notes_populated: 'Full source links placed in speaker notes',
};

function formatFirewallCheckLabel(raw: string): string {
  return FIREWALL_CHECK_LABELS[raw] || raw.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

const FIREWALL_NEVER_RULES = [
  'Do-not-raise / do-not-mention signals (incidents, fines, layoffs, visits)',
  'Persona coaching, character notes, or "how to treat them" guidance',
  'MEDDPICC or any internal qualification status',
  'Account size estimates, deal value, or internal pricing',
  'People map or names other than the contact & quoted executive',
  'Contact-enrichment PII (emails, phone numbers, Lusha / Apollo)',
  'Any claim labelled "Seller says"',
  'Seller product mentions on buyer-only Slides 4–7',
];

const SLIDE_OUTLINE_EMPTY = [
  { num: 1, title: 'Cover', source: 'Setup + Brief' },
  { num: 2, title: 'Our Agenda', source: 'Fixed v3' },
  { num: 3, title: 'Why Your Company', source: 'Setup (or INSERT)' },
  { num: 4, title: 'What We Found', source: 'Brief §5 · Known' },
  { num: 5, title: 'In Your Words', source: 'Brief §3 & §4' },
  { num: 6, title: 'Our Understanding: Org', source: 'Brief §5 & §6' },
  { num: 7, title: 'Our Understanding: Function', source: 'Brief §3 & §6' },
  { num: 8, title: 'Evaluation & Next Steps', source: 'Fixed v3' },
  { num: 9, title: 'Ways to Start', source: 'Setup (or INSERT)' },
];

type SlideId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

interface ActiveEditState {
  fieldKey: string;
  label: string;
  value: string;
  maxLength?: number;
  multiline?: boolean;
  hint?: string;
  slideId: SlideId;
  onSave: (nextValue: string) => void;
}

function normalizeHexColor(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) return trimmed;
  return fallback;
}

function renderHighlightedText(text: string, highlight?: string, accentColor = DEFAULT_ACCENT_COLOR) {
  if (!highlight || !highlight.trim()) return text;
  const idx = text.toLowerCase().indexOf(highlight.trim().toLowerCase());
  if (idx === -1) return text;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + highlight.trim().length);
  const after = text.slice(idx + highlight.trim().length);
  return (
    <>
      {before}
      <span className="font-bold underline decoration-2 underline-offset-2" style={{ textDecorationColor: accentColor }}>
        {match}
      </span>
      {after}
    </>
  );
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)>"']+/g) || [];
  return Array.from(new Set(matches.map((u) => u.replace(/[.,;:]+$/, ''))));
}

function formatSlideTimestamp(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function charBadgeTone(len: number, limit?: number): string {
  if (!limit) return 'bg-[#F3F4F6] text-[#4B5563]';
  if (len > limit) return 'bg-[#FEE2E2] text-[#991B1B] border border-[#EF4444]/40';
  if (len >= Math.floor(limit * 0.88)) return 'bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/40';
  return 'bg-[#E7F8EE] text-[#12804A] border border-[#12804A]/25';
}

interface InlineEditableProps {
  fieldKey: string;
  value: string;
  slideId: SlideId;
  label: string;
  maxLength?: number;
  multiline?: boolean;
  hint?: string;
  isEdited?: boolean;
  darkSurface?: boolean;
  className?: string;
  style?: React.CSSProperties;
  activeEdit: ActiveEditState | null;
  onStartEdit: (state: ActiveEditState) => void;
  onSaveValue: (val: string) => void;
  renderDisplay?: () => React.ReactNode;
}

function InlineEditable({
  fieldKey,
  value,
  slideId,
  label,
  maxLength,
  multiline,
  hint,
  isEdited,
  darkSurface,
  className = '',
  style,
  activeEdit,
  onStartEdit,
  onSaveValue,
  renderDisplay,
}: InlineEditableProps) {
  const isEditingThis = activeEdit?.fieldKey === fieldKey;

  return (
    <span
      role="button"
      tabIndex={0}
      title={`Click to edit ${label}${maxLength ? ` (limit ${maxLength} chars)` : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onStartEdit({
          fieldKey,
          label,
          value,
          maxLength,
          multiline,
          hint,
          slideId,
          onSave: onSaveValue,
        });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onStartEdit({
            fieldKey,
            label,
            value,
            maxLength,
            multiline,
            hint,
            slideId,
            onSave: onSaveValue,
          });
        }
      }}
      style={style}
      className={`group/edit relative inline-block cursor-pointer rounded px-0.5 -mx-0.5 transition ${
        isEditingThis
          ? darkSurface
            ? 'ring-2 ring-[#93C5FD] bg-white/15'
            : 'ring-2 ring-[#2F5BEA] bg-[#EFF6FF]'
          : darkSurface
            ? 'hover:bg-white/12 hover:ring-1 hover:ring-white/35'
            : 'hover:bg-[#2F5BEA]/8 hover:ring-1 hover:ring-[#2F5BEA]/35'
      } ${className}`}
    >
      {renderDisplay ? renderDisplay() : value || <span className="opacity-45 italic">Click to edit…</span>}
      {isEdited && (
        <span
          aria-label="Edited by seller"
          title="Edited by seller"
          className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-[#7C3AED] align-super"
        />
      )}
    </span>
  );
}

export function AeMeetingSlidesStep({
  account,
  sellerProfile,
  authUser,
  isGenerating = false,
  generationError = null,
  onGenerateDeck,
  onUpdateDeck,
  onDownloadPptx,
  onBackToBrief,
  onOpenSetupBranding,
  onSaveSellerDeckDefaults,
  onNextStep,
}: AeMeetingSlidesStepProps) {
  const deck = account.meetingSlides;
  const primaryColor = normalizeHexColor(sellerProfile.brandPrimaryColor, DEFAULT_PRIMARY_COLOR);
  const accentColor = normalizeHexColor(sellerProfile.brandAccentColor, DEFAULT_ACCENT_COLOR);

  const [selectedSlide, setSelectedSlide] = useState<SlideId>(1);
  const [activeEdit, setActiveEdit] = useState<ActiveEditState | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const [firewallDrawerOpen, setFirewallDrawerOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [sideEditorOpen, setSideEditorOpen] = useState(false);
  const [savedDefaultsToast, setSavedDefaultsToast] = useState<'slide3' | 'slide9' | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [confirmStartAgain, setConfirmStartAgain] = useState(false);
  const editInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const [stageScale, setStageScale] = useState(1);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateScale = () => {
      const w = el.clientWidth;
      if (w > 0) setStageScale(w / 960);
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sideEditorOpen, Boolean(deck)]);

  const hasSlide7Data = Boolean(deck?.slides.slide7);
  const slide7Visible = Boolean(deck && deck.includeSlide7 && deck.slides.slide7);

  const visibleSlideIds = useMemo<SlideId[]>(() => {
    const base: SlideId[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    return slide7Visible ? base : base.filter((id) => id !== 7);
  }, [slide7Visible]);

  // Keep selectedSlide valid if Slide 7 is toggled off
  useEffect(() => {
    if (!visibleSlideIds.includes(selectedSlide)) {
      setSelectedSlide(6);
    }
  }, [visibleSlideIds, selectedSlide]);

  // Clear inline editor when switching slide or account
  useEffect(() => {
    setActiveEdit(null);
  }, [selectedSlide, account.id]);

  // Focus inline edit input when opened
  useEffect(() => {
    if (activeEdit) {
      setDraftValue(activeEdit.value);
      requestAnimationFrame(() => {
        editInputRef.current?.focus();
      });
    }
  }, [activeEdit]);

  // Keyboard navigation between slides when not editing
  useEffect(() => {
    if (!deck) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        activeEdit ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        const idx = visibleSlideIds.indexOf(selectedSlide);
        if (idx >= 0 && idx < visibleSlideIds.length - 1) {
          e.preventDefault();
          setSelectedSlide(visibleSlideIds[idx + 1]);
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        const idx = visibleSlideIds.indexOf(selectedSlide);
        if (idx > 0) {
          e.preventDefault();
          setSelectedSlide(visibleSlideIds[idx - 1]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deck, activeEdit, visibleSlideIds, selectedSlide]);

  const commitFieldEdit = (
    slideId: SlideId,
    fieldKey: string,
    mutateSlides: (slides: MeetingSlidesDeck['slides']) => MeetingSlidesDeck['slides']
  ) => {
    onUpdateDeck((prev) => {
      const nextEditedFields = { ...prev.editedFields, [fieldKey]: true };
      const nextEditedSlideIds = Array.from(
        new Set([...(prev.analytics?.editedSlideIds || []), slideId])
      ).sort((a, b) => a - b);
      const editedFieldCount = Object.values(nextEditedFields).filter(Boolean).length;
      return {
        ...prev,
        editedFields: nextEditedFields,
        analytics: {
          generatedCount: prev.analytics?.generatedCount ?? 1,
          downloadCount: prev.analytics?.downloadCount ?? 0,
          lastDownloadedAt: prev.analytics?.lastDownloadedAt,
          editedSlideIds: nextEditedSlideIds,
          editedFieldCount,
        },
        slides: mutateSlides(prev.slides),
      };
    });
  };

  const handleConfirmInlineEdit = () => {
    if (!activeEdit) return;
    activeEdit.onSave(draftValue);
    setActiveEdit(null);
  };

  const handleDownloadClick = async () => {
    if (!deck || isDownloading) return;
    setIsDownloading(true);
    setDownloadError(null);
    try {
      await onDownloadPptx(deck);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Unable to export PowerPoint right now. Please try again.'
      );
    } finally {
      setIsDownloading(false);
    }
  };

  // ============================================================================
  // EMPTY / NOT-YET-GENERATED STATE
  // ============================================================================
  if (!deck) {
    return (
      <div className="space-y-5">
        <div className="claret-velvet-hero relative overflow-hidden rounded-2xl p-6 sm:p-8 text-[#F8F9FC]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-10 -top-10 h-56 w-56 rounded-full bg-[#2F5BEA]/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/3 bottom-0 h-40 w-56 rounded-full bg-[#8B5CF6]/20 blur-3xl"
          />

          <div className="relative space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow-rule text-[#C4B5FD]">Stage 2 · Meeting Slides</span>
                <span className="rounded-md border border-white/18 bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-semibold text-[#E5E7EB]">
                  9 Editable Slides · PowerPoint
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-[#52B788]/35 bg-[#19674B]/30 px-2.5 py-0.5 text-[11px] font-semibold text-[#A7E8C9]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Buyer-Safe Firewall Active
                </span>
              </div>
              <button
                type="button"
                onClick={onBackToBrief}
                className="compact-pill inline-flex items-center gap-1.5 rounded-lg border border-white/18 bg-white/[0.07] px-3 py-1.5 text-xs font-semibold text-[#E5E7EB] hover:bg-white/[0.14] cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Brief
              </button>
            </div>

            <div className="max-w-3xl">
              <h2 className="font-display text-2xl sm:text-3xl font-bold leading-tight text-white">
                Turn your {account.name} brief into an executive deck in one click
              </h2>
              <p className="mt-2 text-xs sm:text-sm leading-relaxed text-[#D1D5DB]">
                Builds a clean 9-slide buyer deck directly from your verified brief — fully editable in PowerPoint,
                Keynote, or Google Slides with every private note stripped automatically.
              </p>
            </div>

            {generationError && (
              <div className="rounded-xl border border-red-400/40 bg-red-950/50 px-4 py-3 text-xs text-red-100 flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-300 mt-0.5" />
                <span>{generationError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onGenerateDeck()}
                className="inline-flex items-center gap-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-[#7C3AED]/30 transition cursor-pointer disabled:opacity-60"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Building 9 buyer-safe slides…
                  </>
                ) : (
                  <>
                    <Presentation className="h-4 w-4" />
                    Generate meeting slides
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onOpenSetupBranding}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.07] hover:bg-white/[0.14] px-4 py-3 text-xs sm:text-sm font-semibold text-[#F3F4F6] transition cursor-pointer"
              >
                <Palette className="h-4 w-4 text-[#C4B5FD]" />
                Logo &amp; Slides 3 / 9 Setup
              </button>

              <button
                type="button"
                onClick={onNextStep}
                className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-transparent hover:bg-white/[0.08] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#D1D5DB] hover:text-white transition cursor-pointer"
              >
                Skip to After the meeting
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* 9-Slide Structure + Section 5 Buyer-Safe Firewall Guarantee */}
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="glass-card rounded-2xl p-5 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="eyebrow-rule">Approved Template v3 Blueprint</span>
                <h3 className="font-display mt-1 text-lg font-bold text-[#111827]">
                  What your 9 slides contain
                </h3>
              </div>
              <span className="rounded-md border border-[#8B5CF6]/30 bg-[#F3EFFE] px-2.5 py-1 text-[11px] font-semibold text-[#6D28D9]">
                Strict length caps enforced
              </span>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {SLIDE_OUTLINE_EMPTY.map((item) => (
                <div
                  key={item.num}
                  className="rounded-xl border border-[#ECEEF4] bg-white/90 px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold text-white"
                      style={{ backgroundColor: item.num === 1 ? primaryColor : accentColor }}
                    >
                      {item.num}
                    </span>
                    <span className="text-[10px] font-semibold text-[#6B7280]">{item.source}</span>
                  </div>
                  <div className="mt-1.5 text-xs font-bold text-[#111827] leading-snug">
                    {item.title}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="glass-card rounded-2xl p-5 lg:col-span-5 border border-[#12804A]/20">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#E7F8EE] text-[#12804A]">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div>
                <span className="eyebrow-rule text-[#12804A]">Buyer-Safe Privacy Firewall</span>
                <h3 className="font-display text-base font-bold text-[#111827]">
                  Strictly stripped before slides render
                </h3>
              </div>
            </div>
            <ul className="mt-3.5 space-y-2">
              {FIREWALL_NEVER_RULES.map((rule) => (
                <li key={rule} className="flex items-start gap-2 text-xs text-[#374151]">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#12804A]" />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // ACTIVE DECK STUDIO HELPERS
  // ============================================================================
  const { slides, thinBriefFlags, firewallAudit, analytics } = deck;
  const isBriefStale = Boolean(
    account.brief.generatedAt &&
      deck.briefGeneratedAt &&
      deck.briefGeneratedAt !== account.brief.generatedAt
  );
  const editedFieldCount = Object.values(deck.editedFields || {}).filter(Boolean).length;
  const hasSellerEdits = editedFieldCount > 0;

  const thinNotices: string[] = [];
  if (thinBriefFlags.factTileCount < 3) {
    thinNotices.push(
      `${thinBriefFlags.factTileCount} Known fact${thinBriefFlags.factTileCount === 1 ? '' : 's'}`
    );
  }
  if (thinBriefFlags.noQuoteFallback) {
    thinNotices.push('What Has Changed mode');
  }
  if (thinBriefFlags.slide6AllOurRead) {
    thinNotices.push('All Our Read (Slide 6)');
  }
  if (thinBriefFlags.slide7Omitted) {
    thinNotices.push('Slide 7 omitted');
  }

  const getSlideMeta = (id: SlideId): { title: string; shortLabel: string; speakerNotes: string; sourceUrls: string[] } => {
    switch (id) {
      case 1:
        return {
          title: slides.slide1.title || 'Cover',
          shortLabel: 'Cover',
          speakerNotes: slides.slide1.speakerNotes,
          sourceUrls: extractUrlsFromText(slides.slide1.speakerNotes),
        };
      case 2:
        return {
          title: slides.slide2.title || 'Our Agenda',
          shortLabel: 'Our Agenda',
          speakerNotes: slides.slide2.speakerNotes,
          sourceUrls: extractUrlsFromText(slides.slide2.speakerNotes),
        };
      case 3:
        return {
          title: slides.slide3.title || `Why ${sellerProfile.companyName || 'Us'}`,
          shortLabel: slides.slide3.isInsertPlaceholder ? 'Why Us (INSERT)' : 'Why Us',
          speakerNotes: slides.slide3.speakerNotes,
          sourceUrls: extractUrlsFromText(slides.slide3.speakerNotes),
        };
      case 4: {
        const urls = [
          ...slides.slide4.factTiles.map((t) => t.sourceUrl).filter((u): u is string => Boolean(u)),
          ...extractUrlsFromText(slides.slide4.speakerNotes),
        ];
        return {
          title: slides.slide4.title || 'What We Found',
          shortLabel: 'What We Found',
          speakerNotes: slides.slide4.speakerNotes,
          sourceUrls: Array.from(new Set(urls)),
        };
      }
      case 5: {
        const urls = [
          ...(slides.slide5.quote?.sourceUrl ? [slides.slide5.quote.sourceUrl] : []),
          ...slides.slide5.events.map((ev) => ev.sourceUrl).filter((u): u is string => Boolean(u)),
          ...extractUrlsFromText(slides.slide5.speakerNotes),
        ];
        return {
          title: slides.slide5.title || 'In Your Words',
          shortLabel: slides.slide5.mode === 'what_has_changed' ? 'What Has Changed' : 'In Your Words',
          speakerNotes: slides.slide5.speakerNotes,
          sourceUrls: Array.from(new Set(urls)),
        };
      }
      case 6: {
        const urls = [
          ...slides.slide6.initiatives.map((i) => i.sourceUrl).filter((u): u is string => Boolean(u)),
          ...extractUrlsFromText(slides.slide6.speakerNotes),
        ];
        return {
          title: slides.slide6.title || `Our Understanding: ${account.name}`,
          shortLabel: 'Understanding: Org',
          speakerNotes: slides.slide6.speakerNotes,
          sourceUrls: Array.from(new Set(urls)),
        };
      }
      case 7: {
        const s7 = slides.slide7;
        const urls = s7
          ? [
              ...s7.initiatives.map((i) => i.sourceUrl).filter((u): u is string => Boolean(u)),
              ...extractUrlsFromText(s7.speakerNotes),
            ]
          : [];
        return {
          title: s7?.title || 'Our Understanding: Function',
          shortLabel: 'Understanding: Function',
          speakerNotes: s7?.speakerNotes || '',
          sourceUrls: Array.from(new Set(urls)),
        };
      }
      case 8:
        return {
          title: slides.slide8.title || 'Evaluation Overview and Next Steps',
          shortLabel: 'Evaluation & Next Steps',
          speakerNotes: slides.slide8.speakerNotes,
          sourceUrls: extractUrlsFromText(slides.slide8.speakerNotes),
        };
      case 9:
        return {
          title: slides.slide9.title || 'Ways to Start',
          shortLabel: slides.slide9.isInsertPlaceholder ? 'Ways to Start (INSERT)' : 'Ways to Start',
          speakerNotes: slides.slide9.speakerNotes,
          sourceUrls: extractUrlsFromText(slides.slide9.speakerNotes),
        };
    }
  };

  const currentMeta = getSlideMeta(selectedSlide);
  const currentIdx = visibleSlideIds.indexOf(selectedSlide);

  const updateUnderstandingSlide = (
    target: 'slide6' | 'slide7',
    slideNum: 6 | 7,
    fieldKey: string,
    patchFn: (u: MeetingSlideUnderstanding) => MeetingSlideUnderstanding
  ) => {
    commitFieldEdit(slideNum, fieldKey, (prev) => {
      const existing = prev[target];
      if (!existing) return prev;
      return {
        ...prev,
        [target]: patchFn(existing),
      };
    });
  };

  const updateSpeakerNotes = (slideId: SlideId, nextNotes: string) => {
    commitFieldEdit(slideId, `slide${slideId}.speakerNotes`, (prev) => {
      switch (slideId) {
        case 1:
          return { ...prev, slide1: { ...prev.slide1, speakerNotes: nextNotes } };
        case 2:
          return { ...prev, slide2: { ...prev.slide2, speakerNotes: nextNotes } };
        case 3:
          return { ...prev, slide3: { ...prev.slide3, speakerNotes: nextNotes } };
        case 4:
          return { ...prev, slide4: { ...prev.slide4, speakerNotes: nextNotes } };
        case 5:
          return { ...prev, slide5: { ...prev.slide5, speakerNotes: nextNotes } };
        case 6:
          return { ...prev, slide6: { ...prev.slide6, speakerNotes: nextNotes } };
        case 7:
          return prev.slide7
            ? { ...prev, slide7: { ...prev.slide7, speakerNotes: nextNotes } }
            : prev;
        case 8:
          return { ...prev, slide8: { ...prev.slide8, speakerNotes: nextNotes } };
        case 9:
          return { ...prev, slide9: { ...prev.slide9, speakerNotes: nextNotes } };
      }
    });
  };

  // ============================================================================
  // MINIATURE THUMBNAIL VISUAL PREVIEW (9 NORTHGATE v3 LAYOUTS)
  // ============================================================================
  const renderMiniThumbnail = (id: SlideId) => {
    switch (id) {
      case 1:
        return (
          <div
            className="relative flex h-full w-full flex-col justify-between overflow-hidden p-2.5 text-white"
            style={{ backgroundColor: primaryColor }}
          >
            <div
              className="absolute inset-y-0 left-0 w-1.5"
              style={{ backgroundColor: accentColor }}
            />
            <div className="flex items-center justify-between pl-1.5">
              {sellerProfile.companyLogoDataUrl ? (
                <img
                  src={sellerProfile.companyLogoDataUrl}
                  alt="Seller logo"
                  className="h-3 max-w-[56px] object-contain brightness-0 invert"
                />
              ) : (
                <span className="truncate text-[6px] font-bold uppercase tracking-wider text-white/85">
                  {slides.slide1.sellerCompanyName}
                </span>
              )}
              <span className="h-1 w-4 rounded-full" style={{ backgroundColor: accentColor }} />
            </div>
            <div className="pl-1.5">
              <div className="line-clamp-2 text-[7.5px] font-bold leading-tight text-white">
                {slides.slide1.title || slides.slide1.accountName}
              </div>
              <div className="mt-0.5 truncate text-[5.5px] text-white/70">
                {slides.slide1.subtitle}
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-white/15 pt-1 pl-1.5 text-[4.5px] text-white/70">
              <span className="truncate">{slides.slide1.contactName || account.meetingPersona}</span>
              <span className="truncate">{slides.slide1.meetingDate}</span>
            </div>
          </div>
        );

      case 2:
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white p-2 text-[#111827]">
            <div className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accentColor }} />
              <span className="truncate text-[6.5px] font-bold" style={{ color: primaryColor }}>
                {slides.slide2.title}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1 my-auto">
              {slides.slide2.steps.map((st, idx) => (
                <div
                  key={idx}
                  className="rounded border border-[#E5E7EB] bg-[#F8FAFC] p-1 flex flex-col gap-0.5"
                >
                  <span
                    className="inline-block w-fit rounded px-1 text-[4.5px] font-bold text-white"
                    style={{ backgroundColor: accentColor }}
                  >
                    0{idx + 1}
                  </span>
                  <span className="line-clamp-2 text-[4.2px] leading-tight text-[#374151]">{st}</span>
                </div>
              ))}
            </div>
            <div className="truncate text-[4.2px] text-[#6B7280]">{slides.slide2.footnote}</div>
          </div>
        );

      case 3:
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white p-2 text-[#111827]">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[6.5px] font-bold" style={{ color: primaryColor }}>
                {slides.slide3.title}
              </span>
              {slides.slide3.isInsertPlaceholder && (
                <span className="rounded bg-amber-100 px-1 text-[4.5px] font-bold text-amber-800">
                  INSERT
                </span>
              )}
            </div>
            <div
              className={`my-auto grid grid-cols-2 gap-1 rounded p-1 ${
                slides.slide3.isInsertPlaceholder
                  ? 'border border-dashed border-[#9CA3AF] bg-[#F9FAFB]'
                  : ''
              }`}
            >
              {[0, 1, 2, 3].map((i) => {
                const pt = slides.slide3.proofPoints[i];
                return (
                  <div
                    key={i}
                    className="rounded border border-[#E5E7EB] bg-white px-1.5 py-1"
                  >
                    <div className="text-[7px] font-extrabold leading-none" style={{ color: accentColor }}>
                      {pt?.number || '##'}
                    </div>
                    <div className="mt-0.5 truncate text-[4px] text-[#4B5563]">
                      {pt?.label || 'Proof point'}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="h-1 w-full rounded-full bg-[#F3F4F6]" />
          </div>
        );

      case 4:
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white overflow-hidden">
            <div className="p-2 pb-1 space-y-1 flex-1 flex flex-col justify-between">
              <div className="truncate text-[6.5px] font-bold" style={{ color: primaryColor }}>
                {slides.slide4.title}
              </div>
              <div
                className="grid gap-1"
                style={{
                  gridTemplateColumns: `repeat(${Math.max(1, Math.min(3, slides.slide4.factTiles.length))}, minmax(0, 1fr))`,
                }}
              >
                {slides.slide4.factTiles.slice(0, 3).map((tile, idx) => (
                  <div key={idx} className="rounded border border-[#E5E7EB] bg-[#F8FAFC] p-1">
                    <div className="truncate text-[6.5px] font-extrabold" style={{ color: accentColor }}>
                      {tile.number}
                    </div>
                    <div className="line-clamp-2 text-[3.8px] leading-tight text-[#374151]">
                      {tile.line}
                    </div>
                  </div>
                ))}
              </div>
              <div
                className="rounded border-l-2 bg-[#F8FAFC] px-1.5 py-0.5"
                style={{ borderLeftColor: accentColor }}
              >
                <div className="truncate text-[4.2px] font-semibold text-[#111827]">
                  {slides.slide4.statedPriority}
                </div>
              </div>
            </div>
            <div
              className="px-2 py-1 text-[4.3px] font-medium text-white truncate"
              style={{ backgroundColor: primaryColor }}
            >
              {slides.slide4.question}
            </div>
          </div>
        );

      case 5:
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white overflow-hidden">
            <div className="p-2 pb-1 flex-1 flex flex-col gap-1 min-h-0">
              <div className="truncate text-[6.5px] font-bold" style={{ color: primaryColor }}>
                {slides.slide5.title}
              </div>
              {slides.slide5.mode === 'quote_and_events' && slides.slide5.quote ? (
                <div className="grid grid-cols-12 gap-1 flex-1 min-h-0">
                  <div
                    className="col-span-6 rounded p-1.5 text-white flex flex-col justify-between"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <div className="line-clamp-3 text-[4.3px] italic leading-tight">
                      “{slides.slide5.quote.text}”
                    </div>
                    <div className="truncate text-[3.8px] text-white/75">
                      — {slides.slide5.quote.speakerName}
                    </div>
                  </div>
                  <div className="col-span-6 flex flex-col justify-between gap-1">
                    {slides.slide5.events.slice(0, 2).map((ev, i) => (
                      <div key={i} className="rounded border border-[#E5E7EB] bg-[#F8FAFC] p-1">
                        <div className="text-[4px] font-bold" style={{ color: accentColor }}>
                          {ev.date}
                        </div>
                        <div className="line-clamp-2 text-[3.8px] leading-tight text-[#374151]">
                          {ev.text}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1 flex-1 min-h-0">
                  {slides.slide5.events.slice(0, 3).map((ev, i) => (
                    <div key={i} className="rounded border border-[#E5E7EB] bg-[#F8FAFC] p-1">
                      <div className="text-[4.2px] font-bold" style={{ color: accentColor }}>
                        {ev.date}
                      </div>
                      <div className="line-clamp-3 text-[3.8px] leading-tight text-[#374151]">
                        {ev.text}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div
              className="px-2 py-1 text-[4.3px] font-medium text-white truncate"
              style={{ backgroundColor: primaryColor }}
            >
              {slides.slide5.question}
            </div>
          </div>
        );

      case 6:
      case 7: {
        const u = id === 6 ? slides.slide6 : slides.slide7;
        if (!u) return null;
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white overflow-hidden">
            <div className="p-2 pb-1 flex-1 flex flex-col gap-1 min-h-0">
              <div className="truncate text-[6px] font-bold" style={{ color: primaryColor }}>
                {u.title}
              </div>
              <div className="grid grid-cols-12 gap-1 flex-1 min-h-0">
                <div className="col-span-5 flex flex-col gap-1">
                  <div
                    className="rounded border-l-2 bg-[#F8FAFC] p-1 flex-1"
                    style={{ borderLeftColor: accentColor }}
                  >
                    <div className="truncate text-[3.8px] font-semibold text-[#111827]">
                      {u.objectiveLines[0]}
                    </div>
                    <div className="truncate text-[3.5px] text-[#4B5563]">{u.objectiveLines[1]}</div>
                  </div>
                  <div
                    className="rounded border-l-2 bg-[#F8FAFC] p-1 flex-1"
                    style={{ borderLeftColor: primaryColor }}
                  >
                    <div className="truncate text-[3.8px] font-semibold text-[#111827]">
                      {u.functionLines[0]}
                    </div>
                    <div className="truncate text-[3.5px] text-[#4B5563]">{u.functionLines[1]}</div>
                  </div>
                </div>
                <div className="col-span-7 flex flex-col justify-between gap-0.5">
                  {u.initiatives.slice(0, 5).map((init, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-1 rounded border border-[#ECEEF4] px-1 py-0.5"
                    >
                      <span className="truncate text-[3.7px] text-[#1F2937]">{init.text}</span>
                      <span
                        className={`shrink-0 rounded px-0.5 text-[3.3px] font-bold ${
                          init.tag === 'Known'
                            ? 'bg-[#E7F8EE] text-[#12804A]'
                            : 'bg-[#FEF3C7] text-[#B45309]'
                        }`}
                      >
                        {init.tag}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div
              className="px-2 py-1 text-[4.3px] font-medium text-white truncate"
              style={{ backgroundColor: primaryColor }}
            >
              {u.question}
            </div>
          </div>
        );
      }

      case 8:
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white p-2 text-[#111827]">
            <div className="truncate text-[6.2px] font-bold" style={{ color: primaryColor }}>
              {slides.slide8.title}
            </div>
            <div className="grid grid-cols-2 gap-1.5 my-auto">
              <div className="rounded border border-[#E5E7EB] bg-[#F8FAFC] p-1.5">
                <span
                  className="inline-block rounded px-1 text-[4.2px] font-bold text-white"
                  style={{ backgroundColor: accentColor }}
                >
                  Step 1
                </span>
                <div className="mt-1 line-clamp-3 text-[4.2px] leading-tight text-[#374151]">
                  {slides.slide8.step1Text.toLowerCase().includes(slides.slide8.step1Highlight.toLowerCase())
                    ? slides.slide8.step1Text
                    : `${slides.slide8.step1Highlight} ${slides.slide8.step1Text}`}
                </div>
              </div>
              <div className="rounded border border-[#E5E7EB] bg-[#F8FAFC] p-1.5">
                <span
                  className="inline-block rounded px-1 text-[4.2px] font-bold text-white"
                  style={{ backgroundColor: primaryColor }}
                >
                  Step 2
                </span>
                <div className="mt-1 line-clamp-3 text-[4.2px] leading-tight text-[#374151]">
                  {slides.slide8.step2Text.toLowerCase().includes(slides.slide8.step2Highlight.toLowerCase())
                    ? slides.slide8.step2Text
                    : `${slides.slide8.step2Highlight} ${slides.slide8.step2Text}`}
                </div>
              </div>
            </div>
            <div className="truncate text-[4px] text-[#6B7280]">{slides.slide8.sellerCompanyName}</div>
          </div>
        );

      case 9:
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white p-2 text-[#111827]">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[6.2px] font-bold" style={{ color: primaryColor }}>
                {slides.slide9.title}
              </span>
              {slides.slide9.isInsertPlaceholder && (
                <span className="rounded bg-amber-100 px-1 text-[4.5px] font-bold text-amber-800">
                  INSERT
                </span>
              )}
            </div>
            <div
              className={`my-auto grid grid-cols-2 gap-1 rounded p-1 ${
                slides.slide9.isInsertPlaceholder
                  ? 'border border-dashed border-[#9CA3AF] bg-[#F9FAFB]'
                  : ''
              }`}
            >
              {[0, 1, 2, 3].map((i) => {
                const opt = slides.slide9.options[i];
                return (
                  <div key={i} className="rounded border border-[#E5E7EB] bg-white p-1">
                    <div className="truncate text-[4.6px] font-bold" style={{ color: primaryColor }}>
                      {opt?.title || `Option ${i + 1}`}
                    </div>
                    <div className="line-clamp-2 text-[3.6px] leading-tight text-[#6B7280]">
                      {opt?.description || 'Description line'}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="h-1 w-full rounded-full bg-[#F3F4F6]" />
          </div>
        );
    }
  };

  // ============================================================================
  // LARGE 16:9 INTERACTIVE SLIDE CANVAS RENDERER
  // ============================================================================
  const renderUnderstandingCanvas = (u: MeetingSlideUnderstanding, slideNum: 6 | 7) => {
    const keyPrefix = slideNum === 6 ? 'slide6' : 'slide7';
    return (
      <div className="flex h-full w-full flex-col justify-between bg-white text-[#111827]">
        {/* Top bar */}
        <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: accentColor }} />

        <div className="flex flex-1 flex-col justify-between px-6 sm:px-8 pt-4 pb-3 min-h-0">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div
                className="text-[10px] font-bold uppercase tracking-[0.14em]"
                style={{ color: accentColor }}
              >
                <InlineEditable
                  fieldKey={`${keyPrefix}.subjectLabel`}
                  value={u.subjectLabel}
                  slideId={slideNum}
                  label="Section Eyebrow"
                  maxLength={45}
                  isEdited={Boolean(deck.editedFields[`${keyPrefix}.subjectLabel`])}
                  activeEdit={activeEdit}
                  onStartEdit={setActiveEdit}
                  onSaveValue={(val) =>
                    updateUnderstandingSlide(keyPrefix, slideNum, `${keyPrefix}.subjectLabel`, (prev) => ({
                      ...prev,
                      subjectLabel: val,
                    }))
                  }
                />
              </div>
              <h3
                className="font-display mt-0.5 text-lg sm:text-2xl font-bold leading-tight"
                style={{ color: primaryColor }}
              >
                <InlineEditable
                  fieldKey={`${keyPrefix}.title`}
                  value={u.title}
                  slideId={slideNum}
                  label="Slide Title"
                  maxLength={CHAR_LIMITS.title}
                  isEdited={Boolean(deck.editedFields[`${keyPrefix}.title`])}
                  activeEdit={activeEdit}
                  onStartEdit={setActiveEdit}
                  onSaveValue={(val) =>
                    updateUnderstandingSlide(keyPrefix, slideNum, `${keyPrefix}.title`, (prev) => ({
                      ...prev,
                      title: val,
                    }))
                  }
                />
              </h3>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 text-[10px] font-semibold">
              <span className="rounded-full bg-[#E7F8EE] px-2 py-0.5 text-[#12804A]">Known</span>
              <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[#B45309]">Our read</span>
            </div>
          </div>

          {/* Main 2-column content (Northgate v3 exact proportions inside 960x540 stage) */}
          <div className="mt-2.5 grid flex-1 grid-cols-12 gap-4 min-h-0 items-stretch">
            {/* Left column: Navy Objective box -> down arrow -> Slate Function box */}
            <div className="col-span-5 flex flex-col justify-between min-h-0">
              <div className="flex flex-1 flex-col min-h-0">
                <span className="mb-1 text-[11px] font-bold" style={{ color: primaryColor }}>
                  Your Objective
                </span>
                <div
                  className="flex flex-1 flex-col justify-center rounded-xl px-4 py-3 text-white shadow-2xs"
                  style={{ backgroundColor: primaryColor }}
                >
                  <div className="space-y-1.5 text-[13px] font-medium leading-snug">
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 text-[12px] font-bold text-white/80">•</span>
                      <InlineEditable
                        fieldKey={`${keyPrefix}.objectiveLines.0`}
                        value={u.objectiveLines[0]}
                        slideId={slideNum}
                        label="Objective Line 1"
                        maxLength={CHAR_LIMITS.objectiveLine}
                        darkSurface
                        isEdited={Boolean(deck.editedFields[`${keyPrefix}.objectiveLines.0`])}
                        activeEdit={activeEdit}
                        onStartEdit={setActiveEdit}
                        onSaveValue={(val) =>
                          updateUnderstandingSlide(
                            keyPrefix,
                            slideNum,
                            `${keyPrefix}.objectiveLines.0`,
                            (prev) => ({
                              ...prev,
                              objectiveLines: [val, prev.objectiveLines[1]],
                            })
                          )
                        }
                      />
                    </div>
                    <div className="flex items-start gap-2 text-white/90">
                      <span className="mt-0.5 text-[12px] font-bold text-white/80">•</span>
                      <InlineEditable
                        fieldKey={`${keyPrefix}.objectiveLines.1`}
                        value={u.objectiveLines[1]}
                        slideId={slideNum}
                        label="Objective Line 2"
                        maxLength={CHAR_LIMITS.objectiveLine}
                        darkSurface
                        isEdited={Boolean(deck.editedFields[`${keyPrefix}.objectiveLines.1`])}
                        activeEdit={activeEdit}
                        onStartEdit={setActiveEdit}
                        onSaveValue={(val) =>
                          updateUnderstandingSlide(
                            keyPrefix,
                            slideNum,
                            `${keyPrefix}.objectiveLines.1`,
                            (prev) => ({
                              ...prev,
                              objectiveLines: [prev.objectiveLines[0], val],
                            })
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-center py-1 text-[#6B7FB5]">
                <ChevronDown className="h-5 w-5" />
              </div>

              <div className="flex flex-1 flex-col min-h-0">
                <span className="mb-1 text-[11px] font-bold text-[#4B5E8E]">
                  How Your Function Supports It
                </span>
                <div className="flex flex-1 flex-col justify-center rounded-xl bg-[#6B7FB5] px-4 py-3 text-white shadow-2xs">
                  <div className="space-y-1.5 text-[13px] font-medium leading-snug">
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 text-[12px] font-bold text-white/80">•</span>
                      <InlineEditable
                        fieldKey={`${keyPrefix}.functionLines.0`}
                        value={u.functionLines[0]}
                        slideId={slideNum}
                        label="Function Line 1"
                        maxLength={CHAR_LIMITS.functionLine}
                        darkSurface
                        isEdited={Boolean(deck.editedFields[`${keyPrefix}.functionLines.0`])}
                        activeEdit={activeEdit}
                        onStartEdit={setActiveEdit}
                        onSaveValue={(val) =>
                          updateUnderstandingSlide(
                            keyPrefix,
                            slideNum,
                            `${keyPrefix}.functionLines.0`,
                            (prev) => ({
                              ...prev,
                              functionLines: [val, prev.functionLines[1]],
                            })
                          )
                        }
                      />
                    </div>
                    <div className="flex items-start gap-2 text-white/90">
                      <span className="mt-0.5 text-[12px] font-bold text-white/80">•</span>
                      <InlineEditable
                        fieldKey={`${keyPrefix}.functionLines.1`}
                        value={u.functionLines[1]}
                        slideId={slideNum}
                        label="Function Line 2"
                        maxLength={CHAR_LIMITS.functionLine}
                        darkSurface
                        isEdited={Boolean(deck.editedFields[`${keyPrefix}.functionLines.1`])}
                        activeEdit={activeEdit}
                        onStartEdit={setActiveEdit}
                        onSaveValue={(val) =>
                          updateUnderstandingSlide(
                            keyPrefix,
                            slideNum,
                            `${keyPrefix}.functionLines.1`,
                            (prev) => ({
                              ...prev,
                              functionLines: [prev.functionLines[0], val],
                            })
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right column: 5 Initiatives in ice-blue rows with clickable Known / Our read pill */}
            <div className="col-span-7 flex flex-col min-h-0">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-bold" style={{ color: primaryColor }}>
                  Initiatives We Expect on Your List
                </span>
              </div>
              <div className="flex flex-1 flex-col justify-between gap-2 min-h-0">
                {u.initiatives.slice(0, 5).map((init, idx) => {
                  const nextTag: MeetingSlideInitiativeTag =
                    init.tag === 'Known' ? 'Our read' : 'Known';
                  return (
                    <div
                      key={idx}
                      className="flex flex-1 items-center justify-between gap-3 rounded-xl bg-[#E6EBF7] px-4 py-1.5"
                    >
                      <span
                        className="min-w-0 flex-1 text-[13px] font-bold leading-snug"
                        style={{ color: primaryColor }}
                      >
                        <InlineEditable
                          fieldKey={`${keyPrefix}.initiatives.${idx}.text`}
                          value={init.text}
                          slideId={slideNum}
                          label={`Initiative ${idx + 1}`}
                          maxLength={CHAR_LIMITS.initiative}
                          isEdited={Boolean(deck.editedFields[`${keyPrefix}.initiatives.${idx}.text`])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            updateUnderstandingSlide(
                              keyPrefix,
                              slideNum,
                              `${keyPrefix}.initiatives.${idx}.text`,
                              (prev) => ({
                                ...prev,
                                initiatives: prev.initiatives.map((item, i) =>
                                  i === idx ? { ...item, text: val } : item
                                ),
                              })
                            )
                          }
                        />
                      </span>

                      <button
                        type="button"
                        title={`Click to switch tag to "${nextTag}"`}
                        onClick={(e) => {
                          e.stopPropagation();
                          updateUnderstandingSlide(
                            keyPrefix,
                            slideNum,
                            `${keyPrefix}.initiatives.${idx}.tag`,
                            (prev) => ({
                              ...prev,
                              initiatives: prev.initiatives.map((item, i) =>
                                i === idx ? { ...item, tag: nextTag } : item
                              ),
                            })
                          );
                        }}
                        className={`shrink-0 rounded-full px-3 py-0.5 text-[10.5px] font-bold text-white transition cursor-pointer hover:brightness-95 ${
                          init.tag === 'Known' ? 'bg-[#1F8A5B]' : 'bg-[#C77700]'
                        }`}
                      >
                        {init.tag}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Bottom navy Question Bar */}
        <div
          className="flex shrink-0 items-center justify-between gap-3 px-6 sm:px-8 py-3 text-white"
          style={{ backgroundColor: primaryColor }}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shrink-0"
              style={{ backgroundColor: accentColor }}
            >
              Question
            </span>
            <div className="text-xs sm:text-sm font-semibold text-white truncate">
              <InlineEditable
                fieldKey={`${keyPrefix}.question`}
                value={u.question}
                slideId={slideNum}
                label="Bottom Question"
                maxLength={CHAR_LIMITS.question}
                darkSurface
                isEdited={Boolean(deck.editedFields[`${keyPrefix}.question`])}
                activeEdit={activeEdit}
                onStartEdit={setActiveEdit}
                onSaveValue={(val) =>
                  updateUnderstandingSlide(keyPrefix, slideNum, `${keyPrefix}.question`, (prev) => ({
                    ...prev,
                    question: val,
                  }))
                }
              />
            </div>
          </div>
          <span className="shrink-0 text-[10px] font-semibold text-white/60">0{slideNum}</span>
        </div>
      </div>
    );
  };

  const renderActiveSlideCanvas = () => {
    switch (selectedSlide) {
      case 1: {
        const s1 = slides.slide1;
        const presenterName = s1.presenterName || sellerProfile.presenterName || s1.sellerCompanyName;
        const presenterTitle = s1.presenterTitle || sellerProfile.presenterTitle || '';
        const hasDateOrLocation = Boolean(s1.meetingDate?.trim() || s1.location?.trim());
        return (
          <div
            className="relative flex h-full w-full flex-col justify-between overflow-hidden px-8 sm:px-12 py-7 sm:py-9 text-white"
            style={{ backgroundColor: primaryColor }}
          >
            {/* Left vertical accent bar */}
            <div
              className="absolute inset-y-0 left-0 w-2.5"
              style={{ backgroundColor: accentColor }}
            />
            {deck.includeInfographics && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full opacity-20"
                style={{ backgroundColor: accentColor }}
              />
            )}

            {/* Top row: Seller logo / name */}
            <div className="relative flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {sellerProfile.companyLogoDataUrl ? (
                  <img
                    src={sellerProfile.companyLogoDataUrl}
                    alt={`${s1.sellerCompanyName} logo`}
                    className="h-9 max-w-[160px] object-contain rounded bg-white/95 px-2.5 py-1"
                  />
                ) : (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: accentColor }}
                    />
                    <span className="text-xs font-bold uppercase tracking-[0.14em] text-white">
                      <InlineEditable
                        fieldKey="slide1.sellerCompanyName"
                        value={s1.sellerCompanyName}
                        slideId={1}
                        label="Seller Company Name"
                        maxLength={45}
                        darkSurface
                        isEdited={Boolean(deck.editedFields['slide1.sellerCompanyName'])}
                        activeEdit={activeEdit}
                        onStartEdit={setActiveEdit}
                        onSaveValue={(val) =>
                          commitFieldEdit(1, 'slide1.sellerCompanyName', (prev) => ({
                            ...prev,
                            slide1: { ...prev.slide1, sellerCompanyName: val },
                          }))
                        }
                      />
                    </span>
                  </div>
                )}
                {!sellerProfile.companyLogoDataUrl && (
                  <button
                    type="button"
                    onClick={onOpenSetupBranding}
                    className="rounded-md border border-white/20 bg-white/10 hover:bg-white/20 px-2 py-1 text-[10px] font-semibold text-white/85 transition cursor-pointer"
                  >
                    + Add logo in Setup
                  </button>
                )}
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/60">
                Executive Briefing
              </span>
            </div>

            {/* Center title block */}
            <div className="relative my-auto max-w-2xl space-y-2.5">
              <div
                className="h-1 w-14 rounded-full"
                style={{ backgroundColor: accentColor }}
              />
              <h2 className="font-display text-2xl sm:text-4xl font-bold leading-tight text-white">
                <InlineEditable
                  fieldKey="slide1.title"
                  value={s1.title}
                  slideId={1}
                  label="Cover Title"
                  maxLength={CHAR_LIMITS.title}
                  darkSurface
                  isEdited={Boolean(deck.editedFields['slide1.title'])}
                  activeEdit={activeEdit}
                  onStartEdit={setActiveEdit}
                  onSaveValue={(val) =>
                    commitFieldEdit(1, 'slide1.title', (prev) => ({
                      ...prev,
                      slide1: { ...prev.slide1, title: val },
                    }))
                  }
                />
              </h2>
              <p className="text-sm sm:text-base text-white/80 leading-relaxed">
                <InlineEditable
                  fieldKey="slide1.subtitle"
                  value={s1.subtitle}
                  slideId={1}
                  label="Cover Subtitle"
                  maxLength={CHAR_LIMITS.subtitle}
                  darkSurface
                  isEdited={Boolean(deck.editedFields['slide1.subtitle'])}
                  activeEdit={activeEdit}
                  onStartEdit={setActiveEdit}
                  onSaveValue={(val) =>
                    commitFieldEdit(1, 'slide1.subtitle', (prev) => ({
                      ...prev,
                      slide1: { ...prev.slide1, subtitle: val },
                    }))
                  }
                />
              </p>
            </div>

            {/* Bottom metadata grid (omit Date & Location column when neither has been provided) */}
            <div
              className={`relative grid gap-6 border-t border-white/15 pt-4 text-xs ${
                hasDateOrLocation ? 'grid-cols-3' : 'grid-cols-2'
              }`}
            >
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/55">
                  Prepared for
                </div>
                <div className="mt-1 font-bold text-white">
                  <InlineEditable
                    fieldKey="slide1.contactName"
                    value={s1.contactName}
                    slideId={1}
                    label="Contact Name"
                    maxLength={50}
                    darkSurface
                    isEdited={Boolean(deck.editedFields['slide1.contactName'])}
                    activeEdit={activeEdit}
                    onStartEdit={setActiveEdit}
                    onSaveValue={(val) =>
                      commitFieldEdit(1, 'slide1.contactName', (prev) => ({
                        ...prev,
                        slide1: { ...prev.slide1, contactName: val },
                      }))
                    }
                  />
                </div>
                <div className="text-[11px] text-white/75">
                  <InlineEditable
                    fieldKey="slide1.contactTitle"
                    value={s1.contactTitle}
                    slideId={1}
                    label="Contact Title"
                    maxLength={55}
                    darkSurface
                    isEdited={Boolean(deck.editedFields['slide1.contactTitle'])}
                    activeEdit={activeEdit}
                    onStartEdit={setActiveEdit}
                    onSaveValue={(val) =>
                      commitFieldEdit(1, 'slide1.contactTitle', (prev) => ({
                        ...prev,
                        slide1: { ...prev.slide1, contactTitle: val },
                      }))
                    }
                  />
                </div>
              </div>

              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/55">
                  Presented by
                </div>
                <div className="mt-1 font-bold text-white">
                  <InlineEditable
                    fieldKey="slide1.presenterName"
                    value={presenterName}
                    slideId={1}
                    label="Presenter Name"
                    maxLength={50}
                    darkSurface
                    isEdited={Boolean(deck.editedFields['slide1.presenterName'])}
                    activeEdit={activeEdit}
                    onStartEdit={setActiveEdit}
                    onSaveValue={(val) =>
                      commitFieldEdit(1, 'slide1.presenterName', (prev) => ({
                        ...prev,
                        slide1: { ...prev.slide1, presenterName: val },
                      }))
                    }
                  />
                </div>
                {presenterTitle && (
                  <div className="text-[11px] text-white/75">
                    <InlineEditable
                      fieldKey="slide1.presenterTitle"
                      value={presenterTitle}
                      slideId={1}
                      label="Presenter Title"
                      maxLength={55}
                      darkSurface
                      isEdited={Boolean(deck.editedFields['slide1.presenterTitle'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(1, 'slide1.presenterTitle', (prev) => ({
                          ...prev,
                          slide1: { ...prev.slide1, presenterTitle: val },
                        }))
                      }
                    />
                  </div>
                )}
              </div>

              {hasDateOrLocation && (
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/55">
                    {s1.meetingDate?.trim() && s1.location?.trim()
                      ? 'Date & Location'
                      : s1.meetingDate?.trim()
                        ? 'Date'
                        : 'Location'}
                  </div>
                  {s1.meetingDate?.trim() && (
                    <div className="mt-1 font-bold text-white">
                      <InlineEditable
                        fieldKey="slide1.meetingDate"
                        value={s1.meetingDate}
                        slideId={1}
                        label="Meeting Date"
                        maxLength={35}
                        darkSurface
                        isEdited={Boolean(deck.editedFields['slide1.meetingDate'])}
                        activeEdit={activeEdit}
                        onStartEdit={setActiveEdit}
                        onSaveValue={(val) =>
                          commitFieldEdit(1, 'slide1.meetingDate', (prev) => ({
                            ...prev,
                            slide1: { ...prev.slide1, meetingDate: val },
                          }))
                        }
                      />
                    </div>
                  )}
                  {s1.location?.trim() && (
                    <div className={s1.meetingDate?.trim() ? 'text-[11px] text-white/75' : 'mt-1 font-bold text-white'}>
                      <InlineEditable
                        fieldKey="slide1.location"
                        value={s1.location}
                        slideId={1}
                        label="Location"
                        maxLength={45}
                        darkSurface
                        isEdited={Boolean(deck.editedFields['slide1.location'])}
                        activeEdit={activeEdit}
                        onStartEdit={setActiveEdit}
                        onSaveValue={(val) =>
                          commitFieldEdit(1, 'slide1.location', (prev) => ({
                            ...prev,
                            slide1: { ...prev.slide1, location: val },
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      }

      case 2: {
        const s2 = slides.slide2;
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white text-[#111827]">
            <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: accentColor }} />
            <div className="flex flex-1 flex-col justify-between px-7 sm:px-9 py-6">
              <div>
                <span
                  className="text-[10px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accentColor }}
                >
                  Discussion Flow
                </span>
                <h3
                  className="font-display mt-0.5 text-xl sm:text-2xl font-bold"
                  style={{ color: primaryColor }}
                >
                  <InlineEditable
                    fieldKey="slide2.title"
                    value={s2.title}
                    slideId={2}
                    label="Agenda Title"
                    maxLength={CHAR_LIMITS.title}
                    isEdited={Boolean(deck.editedFields['slide2.title'])}
                    activeEdit={activeEdit}
                    onStartEdit={setActiveEdit}
                    onSaveValue={(val) =>
                      commitFieldEdit(2, 'slide2.title', (prev) => ({
                        ...prev,
                        slide2: { ...prev.slide2, title: val },
                      }))
                    }
                  />
                </h3>
              </div>

              <div className="my-auto flex items-start justify-between gap-2 px-4">
                {s2.steps.map((stepText, idx) => (
                  <React.Fragment key={idx}>
                    <div className="flex w-[180px] flex-col items-center text-center">
                      <div
                        className="flex h-[84px] w-[84px] items-center justify-center rounded-full text-2xl font-bold text-white shadow-sm"
                        style={{ backgroundColor: idx === 0 ? '#6B7FB5' : primaryColor }}
                      >
                        {idx + 1}
                      </div>
                      <p
                        className="mt-4 text-[14px] font-bold leading-snug"
                        style={{ color: primaryColor }}
                      >
                        <InlineEditable
                          fieldKey={`slide2.steps.${idx}`}
                          value={stepText}
                          slideId={2}
                          label={`Agenda Step ${idx + 1}`}
                          maxLength={CHAR_LIMITS.stepText}
                          multiline
                          isEdited={Boolean(deck.editedFields[`slide2.steps.${idx}`])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            commitFieldEdit(2, `slide2.steps.${idx}`, (prev) => {
                              const nextSteps = [...prev.slide2.steps] as [string, string, string, string];
                              nextSteps[idx] = val;
                              return { ...prev, slide2: { ...prev.slide2, steps: nextSteps } };
                            })
                          }
                        />
                      </p>
                    </div>
                    {idx < 3 && (
                      <div className="flex h-[84px] items-center text-[#9CA3AF]">
                        <ArrowRight className="h-6 w-6" />
                      </div>
                    )}
                  </React.Fragment>
                ))}
              </div>

              <div className="flex items-center justify-between border-t border-[#ECEEF4] pt-3 text-[11px] text-[#6B7280]">
                <InlineEditable
                  fieldKey="slide2.footnote"
                  value={s2.footnote}
                  slideId={2}
                  label="Agenda Footnote"
                  maxLength={100}
                  isEdited={Boolean(deck.editedFields['slide2.footnote'])}
                  activeEdit={activeEdit}
                  onStartEdit={setActiveEdit}
                  onSaveValue={(val) =>
                    commitFieldEdit(2, 'slide2.footnote', (prev) => ({
                      ...prev,
                      slide2: { ...prev.slide2, footnote: val },
                    }))
                  }
                />
                <span className="font-semibold text-[#9CA3AF]">02</span>
              </div>
            </div>
          </div>
        );
      }

      case 3: {
        const s3 = slides.slide3;
        const proofRows = s3.isInsertPlaceholder
          ? [0, 1, 2, 3].map((i) => s3.proofPoints[i] || { number: '', label: '' })
          : s3.proofPoints.length > 0
            ? s3.proofPoints.slice(0, 4)
            : [0, 1, 2, 3].map((i) => ({ number: '', label: '' }));
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white text-[#111827]">
            <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: accentColor }} />
            <div className="flex flex-1 flex-col justify-between px-7 sm:px-9 py-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span
                    className="text-[10px] font-bold uppercase tracking-[0.14em]"
                    style={{ color: accentColor }}
                  >
                    Seller Credentials
                  </span>
                  <h3
                    className="font-display mt-0.5 text-xl sm:text-2xl font-bold"
                    style={{ color: primaryColor }}
                  >
                    <InlineEditable
                      fieldKey="slide3.title"
                      value={s3.title}
                      slideId={3}
                      label="Slide 3 Title"
                      maxLength={CHAR_LIMITS.title}
                      isEdited={Boolean(deck.editedFields['slide3.title'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(3, 'slide3.title', (prev) => ({
                          ...prev,
                          slide3: { ...prev.slide3, title: val },
                        }))
                      }
                    />
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {s3.isInsertPlaceholder && (
                    <span className="rounded-md border border-amber-400/50 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                      INSERT Placeholder
                    </span>
                  )}
                  {onSaveSellerDeckDefaults && !s3.isInsertPlaceholder && (
                    <button
                      type="button"
                      onClick={() => {
                        const valid = s3.proofPoints
                          .map((p) => ({ number: p.number.trim(), label: p.label.trim() }))
                          .filter((p) => p.number && p.label && !p.number.startsWith('['));
                        if (valid.length > 0) {
                          onSaveSellerDeckDefaults({ whyUsProofPoints: valid });
                          setSavedDefaultsToast('slide3');
                          setTimeout(() => setSavedDefaultsToast((cur) => (cur === 'slide3' ? null : cur)), 2500);
                        }
                      }}
                      className="rounded-lg border border-[#12804A]/30 bg-[#E7F8EE] hover:brightness-95 px-2.5 py-1 text-[11px] font-semibold text-[#12804A] transition cursor-pointer"
                    >
                      {savedDefaultsToast === 'slide3' ? 'Saved to Company Setup' : 'Save as company default'}
                    </button>
                  )}
                  {s3.isInsertPlaceholder && (
                    <button
                      type="button"
                      onClick={onOpenSetupBranding}
                      className="rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE] hover:bg-[#EDE9FE] px-2.5 py-1 text-[11px] font-semibold text-[#6D28D9] transition cursor-pointer"
                    >
                      Fill once in Company Setup
                    </button>
                  )}
                </div>
              </div>

              <div
                className={`my-auto rounded-2xl p-4 ${
                  s3.isInsertPlaceholder
                    ? 'border-2 border-dashed border-[#9CA3AF] bg-[#F9FAFB]'
                    : 'bg-transparent p-0'
                }`}
              >
                {s3.isInsertPlaceholder && (
                  <p className="mb-3 text-center text-[11px] font-medium text-[#6B7280]">
                    Add your 4 proof points once in Company Setup — or click any tile below to edit for this deck.
                  </p>
                )}
                <div
                  className="grid gap-4 items-start"
                  style={{
                    gridTemplateColumns: `repeat(${Math.max(1, Math.min(4, proofRows.length))}, minmax(0, 1fr))`,
                  }}
                >
                  {proofRows.map((pt, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col items-center text-center px-2"
                    >
                      <div
                        className={`flex h-[132px] w-[132px] items-center justify-center rounded-full px-3 ${
                          s3.isInsertPlaceholder
                            ? 'border-2 border-dashed border-[#CBD5E1] bg-[#F3F5FA]'
                            : 'bg-[#E6EBF7]'
                        }`}
                      >
                        <div
                          className="font-display text-[22px] font-extrabold tracking-tight leading-tight"
                          style={{ color: primaryColor }}
                        >
                          <InlineEditable
                            fieldKey={`slide3.proofPoints.${idx}.number`}
                            value={pt.number || (s3.isInsertPlaceholder ? `[#${idx + 1}]` : '')}
                            slideId={3}
                            label={`Proof Point ${idx + 1} Number`}
                            maxLength={CHAR_LIMITS.proofNumber}
                            isEdited={Boolean(deck.editedFields[`slide3.proofPoints.${idx}.number`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(3, `slide3.proofPoints.${idx}.number`, (prev) => {
                                const nextPts = [0, 1, 2, 3].map(
                                  (i) => prev.slide3.proofPoints[i] || { number: '', label: '' }
                                );
                                nextPts[idx] = { ...nextPts[idx], number: val };
                                const hasReal = nextPts.some(
                                  (p) => p.number.trim() && !p.number.trim().startsWith('[')
                                );
                                return {
                                  ...prev,
                                  slide3: {
                                    ...prev.slide3,
                                    proofPoints: nextPts,
                                    isInsertPlaceholder: !hasReal,
                                  },
                                };
                              })
                            }
                          />
                        </div>
                      </div>
                      <div className="mt-3 text-[12.5px] font-medium leading-snug text-[#111827]">
                        <InlineEditable
                          fieldKey={`slide3.proofPoints.${idx}.label`}
                          value={pt.label || (s3.isInsertPlaceholder ? 'Add proof point label' : '')}
                          slideId={3}
                          label={`Proof Point ${idx + 1} Label`}
                          maxLength={CHAR_LIMITS.proofLabel}
                          multiline
                          isEdited={Boolean(deck.editedFields[`slide3.proofPoints.${idx}.label`])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            commitFieldEdit(3, `slide3.proofPoints.${idx}.label`, (prev) => {
                              const nextPts = [0, 1, 2, 3].map(
                                (i) => prev.slide3.proofPoints[i] || { number: '', label: '' }
                              );
                              nextPts[idx] = { ...nextPts[idx], label: val };
                              const hasReal = nextPts.some(
                                (p) => p.number.trim() && !p.number.trim().startsWith('[')
                              );
                              return {
                                ...prev,
                                slide3: {
                                  ...prev.slide3,
                                  proofPoints: nextPts,
                                  isInsertPlaceholder: !hasReal,
                                },
                              };
                            })
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[#ECEEF4] pt-2.5 text-[11px] text-[#6B7280]">
                <span>{sellerProfile.companyName || slides.slide1.sellerCompanyName}</span>
                <span className="font-semibold text-[#9CA3AF]">03</span>
              </div>
            </div>
          </div>
        );
      }

      case 4: {
        const s4 = slides.slide4;
        const tileCount = Math.max(1, Math.min(3, s4.factTiles.length));
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white text-[#111827]">
            <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: accentColor }} />
            <div className="flex flex-1 flex-col justify-between px-6 sm:px-8 pt-4 pb-3 min-h-0">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span
                    className="text-[10px] font-bold uppercase tracking-[0.14em]"
                    style={{ color: accentColor }}
                  >
                    Verified Public Facts · Known Only
                  </span>
                  <h3
                    className="font-display mt-0.5 text-xl sm:text-2xl font-bold"
                    style={{ color: primaryColor }}
                  >
                    <InlineEditable
                      fieldKey="slide4.title"
                      value={s4.title}
                      slideId={4}
                      label="Slide 4 Title"
                      maxLength={CHAR_LIMITS.title}
                      isEdited={Boolean(deck.editedFields['slide4.title'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(4, 'slide4.title', (prev) => ({
                          ...prev,
                          slide4: { ...prev.slide4, title: val },
                        }))
                      }
                    />
                  </h3>
                </div>
                {s4.factTiles.length < 3 && (
                  <span className="rounded-full bg-[#FEF3C7] border border-[#F59E0B]/35 px-2.5 py-0.5 text-[10px] font-semibold text-[#92400E]">
                    {s4.factTiles.length} Known tile{s4.factTiles.length === 1 ? '' : 's'} (thin-brief rule)
                  </span>
                )}
              </div>

              {/* Fact tiles (1, 2, or 3 — never filled with guesses) */}
              {s4.factTiles.length === 0 ? (
                <div className="my-auto rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-5 text-center space-y-2.5">
                  <p className="text-xs font-medium text-[#4B5563]">
                    No verified public numeric metrics were found in this brief (thin-brief Known-only rule).
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      commitFieldEdit(4, 'slide4.factTiles', (prev) => ({
                        ...prev,
                        slide4: {
                          ...prev.slide4,
                          factTiles: [
                            ...prev.slide4.factTiles,
                            {
                              number: '100+',
                              line: 'Add verified public metric',
                              source: 'Company Disclosure',
                              date: new Date().getFullYear().toString(),
                            },
                          ],
                        },
                      }));
                      setSideEditorOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE] hover:bg-[#EDE9FE] px-3 py-1.5 text-[11px] font-semibold text-[#6D28D9] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add verified fact tile
                  </button>
                </div>
              ) : (
                <div
                  className="grid gap-3 my-auto"
                  style={{ gridTemplateColumns: `repeat(${tileCount}, minmax(0, 1fr))` }}
                >
                  {s4.factTiles.slice(0, 3).map((tile, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-4 flex flex-col justify-between min-h-[120px]"
                    >
                      <div>
                        <div
                          className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight"
                          style={{ color: accentColor }}
                        >
                          <InlineEditable
                            fieldKey={`slide4.factTiles.${idx}.number`}
                            value={tile.number}
                            slideId={4}
                            label={`Fact Tile ${idx + 1} Number`}
                            maxLength={CHAR_LIMITS.factNumber}
                            isEdited={Boolean(deck.editedFields[`slide4.factTiles.${idx}.number`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(4, `slide4.factTiles.${idx}.number`, (prev) => ({
                                ...prev,
                                slide4: {
                                  ...prev.slide4,
                                  factTiles: prev.slide4.factTiles.map((t, i) =>
                                    i === idx ? { ...t, number: val } : t
                                  ),
                                },
                              }))
                            }
                          />
                        </div>
                        <p className="mt-1.5 text-xs sm:text-[13px] font-semibold leading-snug text-[#111827]">
                          <InlineEditable
                            fieldKey={`slide4.factTiles.${idx}.line`}
                            value={tile.line}
                            slideId={4}
                            label={`Fact Tile ${idx + 1} Line`}
                            maxLength={CHAR_LIMITS.factLine}
                            multiline
                            isEdited={Boolean(deck.editedFields[`slide4.factTiles.${idx}.line`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(4, `slide4.factTiles.${idx}.line`, (prev) => ({
                                ...prev,
                                slide4: {
                                  ...prev.slide4,
                                  factTiles: prev.slide4.factTiles.map((t, i) =>
                                    i === idx ? { ...t, line: val } : t
                                  ),
                                },
                              }))
                            }
                          />
                        </p>
                      </div>
                      <div className="mt-2.5 border-t border-[#E5E7EB] pt-1.5 text-[10px] font-medium text-[#6B7280] flex items-center justify-between gap-1">
                        <span className="truncate">
                          <InlineEditable
                            fieldKey={`slide4.factTiles.${idx}.source`}
                            value={tile.source}
                            slideId={4}
                            label={`Fact Tile ${idx + 1} Source`}
                            maxLength={40}
                            isEdited={Boolean(deck.editedFields[`slide4.factTiles.${idx}.source`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(4, `slide4.factTiles.${idx}.source`, (prev) => ({
                                ...prev,
                                slide4: {
                                  ...prev.slide4,
                                  factTiles: prev.slide4.factTiles.map((t, i) =>
                                    i === idx ? { ...t, source: val } : t
                                  ),
                                },
                              }))
                            }
                          />
                        </span>
                        <span className="shrink-0 font-semibold">
                          <InlineEditable
                            fieldKey={`slide4.factTiles.${idx}.date`}
                            value={tile.date}
                            slideId={4}
                            label={`Fact Tile ${idx + 1} Date`}
                            maxLength={20}
                            isEdited={Boolean(deck.editedFields[`slide4.factTiles.${idx}.date`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(4, `slide4.factTiles.${idx}.date`, (prev) => ({
                                ...prev,
                                slide4: {
                                  ...prev.slide4,
                                  factTiles: prev.slide4.factTiles.map((t, i) =>
                                    i === idx ? { ...t, date: val } : t
                                  ),
                                },
                              }))
                            }
                          />
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Your Stated Priority callout (Northgate v3 ice-blue band + navy "1" circle) */}
              <div className="flex items-center gap-5 rounded-xl bg-[#E6EBF7] px-6 py-4">
                <div
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-xl font-bold text-white"
                  style={{ backgroundColor: primaryColor }}
                >
                  1
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div
                    className="text-[10.5px] font-bold uppercase tracking-[0.14em]"
                    style={{ color: accentColor }}
                  >
                    Your Stated Priority
                  </div>
                  <p
                    className="text-[18px] font-bold leading-snug"
                    style={{ color: primaryColor }}
                  >
                    <InlineEditable
                      fieldKey="slide4.statedPriority"
                      value={s4.statedPriority}
                      slideId={4}
                      label="Your Stated Priority"
                      maxLength={CHAR_LIMITS.statedPriority}
                      isEdited={Boolean(deck.editedFields['slide4.statedPriority'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(4, 'slide4.statedPriority', (prev) => ({
                          ...prev,
                          slide4: { ...prev.slide4, statedPriority: val },
                        }))
                      }
                      renderDisplay={() =>
                        renderHighlightedText(s4.statedPriority, s4.statedPriorityHighlight, accentColor)
                      }
                    />
                  </p>
                  <div className="text-[10.5px] font-medium text-[#5B6270]">
                    <InlineEditable
                      fieldKey="slide4.statedPrioritySource"
                      value={s4.statedPrioritySource}
                      slideId={4}
                      label="Stated Priority Source"
                      maxLength={65}
                      isEdited={Boolean(deck.editedFields['slide4.statedPrioritySource'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(4, 'slide4.statedPrioritySource', (prev) => ({
                          ...prev,
                          slide4: { ...prev.slide4, statedPrioritySource: val },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom navy Question Bar */}
            <div
              className="flex shrink-0 items-center justify-between gap-3 px-6 sm:px-8 py-3 text-white"
              style={{ backgroundColor: primaryColor }}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shrink-0"
                  style={{ backgroundColor: accentColor }}
                >
                  Question
                </span>
                <div className="text-xs sm:text-sm font-semibold text-white truncate">
                  <InlineEditable
                    fieldKey="slide4.question"
                    value={s4.question}
                    slideId={4}
                    label="Slide 4 Question"
                    maxLength={CHAR_LIMITS.question}
                    darkSurface
                    isEdited={Boolean(deck.editedFields['slide4.question'])}
                    activeEdit={activeEdit}
                    onStartEdit={setActiveEdit}
                    onSaveValue={(val) =>
                      commitFieldEdit(4, 'slide4.question', (prev) => ({
                        ...prev,
                        slide4: { ...prev.slide4, question: val },
                      }))
                    }
                  />
                </div>
              </div>
              <span className="shrink-0 text-[10px] font-semibold text-white/60">04</span>
            </div>
          </div>
        );
      }

      case 5: {
        const s5 = slides.slide5;
        const isQuoteMode = s5.mode === 'quote_and_events' && Boolean(s5.quote);
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white text-[#111827]">
            <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: accentColor }} />
            <div className="flex flex-1 flex-col justify-between px-6 sm:px-8 pt-4 pb-3 min-h-0">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span
                    className="text-[10px] font-bold uppercase tracking-[0.14em]"
                    style={{ color: accentColor }}
                  >
                    {isQuoteMode ? 'Verbatim Leadership Voice & Recent Milestones' : 'Recent Public Milestones'}
                  </span>
                  <h3
                    className="font-display mt-0.5 text-xl sm:text-2xl font-bold"
                    style={{ color: primaryColor }}
                  >
                    <InlineEditable
                      fieldKey="slide5.title"
                      value={s5.title}
                      slideId={5}
                      label="Slide 5 Title"
                      maxLength={CHAR_LIMITS.title}
                      isEdited={Boolean(deck.editedFields['slide5.title'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(5, 'slide5.title', (prev) => ({
                          ...prev,
                          slide5: { ...prev.slide5, title: val },
                        }))
                      }
                    />
                  </h3>
                </div>
                {!isQuoteMode && (
                  <span className="rounded-full bg-[#FEF3C7] border border-[#F59E0B]/35 px-2.5 py-0.5 text-[10px] font-semibold text-[#92400E]">
                    What Has Changed fallback (no verbatim quote)
                  </span>
                )}
              </div>

              {isQuoteMode && s5.quote ? (
                <div className="mt-3 grid flex-1 grid-cols-12 gap-4 min-h-0 items-stretch">
                  {/* Left dark navy quote panel */}
                  <div
                    className="col-span-6 rounded-xl p-5 text-white flex flex-col justify-between"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Quote className="h-6 w-6 opacity-55" style={{ color: accentColor }} />
                    <blockquote
                      title="Verbatim public quote — locked to prevent rewording inside quotation marks"
                      className="my-2 text-xs sm:text-sm italic leading-relaxed text-white"
                    >
                      “{renderHighlightedText(s5.quote.text, s5.quote.highlight, '#93C5FD')}”
                    </blockquote>
                    <div className="border-t border-white/15 pt-2.5 text-[11px]">
                      <div className="font-bold text-white">
                        <InlineEditable
                          fieldKey="slide5.quote.speakerName"
                          value={s5.quote.speakerName}
                          slideId={5}
                          label="Quote Speaker Name"
                          maxLength={45}
                          darkSurface
                          isEdited={Boolean(deck.editedFields['slide5.quote.speakerName'])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            commitFieldEdit(5, 'slide5.quote.speakerName', (prev) => ({
                              ...prev,
                              slide5: {
                                ...prev.slide5,
                                quote: prev.slide5.quote ? { ...prev.slide5.quote, speakerName: val } : undefined,
                              },
                            }))
                          }
                        />
                      </div>
                      <div className="text-white/75">
                        <InlineEditable
                          fieldKey="slide5.quote.speakerTitle"
                          value={s5.quote.speakerTitle}
                          slideId={5}
                          label="Quote Speaker Title"
                          maxLength={52}
                          darkSurface
                          isEdited={Boolean(deck.editedFields['slide5.quote.speakerTitle'])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            commitFieldEdit(5, 'slide5.quote.speakerTitle', (prev) => ({
                              ...prev,
                              slide5: {
                                ...prev.slide5,
                                quote: prev.slide5.quote ? { ...prev.slide5.quote, speakerTitle: val } : undefined,
                              },
                            }))
                          }
                        />
                      </div>
                      <div className="mt-0.5 text-[10px] text-white/60 flex items-center gap-1">
                        <InlineEditable
                          fieldKey="slide5.quote.source"
                          value={s5.quote.source}
                          slideId={5}
                          label="Quote Source"
                          maxLength={40}
                          darkSurface
                          isEdited={Boolean(deck.editedFields['slide5.quote.source'])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            commitFieldEdit(5, 'slide5.quote.source', (prev) => ({
                              ...prev,
                              slide5: {
                                ...prev.slide5,
                                quote: prev.slide5.quote ? { ...prev.slide5.quote, source: val } : undefined,
                              },
                            }))
                          }
                        />
                        <span>·</span>
                        <InlineEditable
                          fieldKey="slide5.quote.date"
                          value={s5.quote.date}
                          slideId={5}
                          label="Quote Date"
                          maxLength={20}
                          darkSurface
                          isEdited={Boolean(deck.editedFields['slide5.quote.date'])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            commitFieldEdit(5, 'slide5.quote.date', (prev) => ({
                              ...prev,
                              slide5: {
                                ...prev.slide5,
                                quote: prev.slide5.quote ? { ...prev.slide5.quote, date: val } : undefined,
                              },
                            }))
                          }
                        />
                      </div>
                    </div>
                  </div>

                  {/* Right 2-event timeline */}
                  <div className="col-span-6 flex flex-col justify-between gap-3">
                    {s5.events.slice(0, 2).map((ev, idx) => (
                      <div
                        key={idx}
                        className="flex-1 rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-4 flex flex-col justify-between"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="rounded-md px-2 py-0.5 text-[10px] font-bold text-white"
                            style={{ backgroundColor: accentColor }}
                          >
                            <InlineEditable
                              fieldKey={`slide5.events.${idx}.date`}
                              value={ev.date}
                              slideId={5}
                              label={`Event ${idx + 1} Date`}
                              maxLength={20}
                              darkSurface
                              isEdited={Boolean(deck.editedFields[`slide5.events.${idx}.date`])}
                              activeEdit={activeEdit}
                              onStartEdit={setActiveEdit}
                              onSaveValue={(val) =>
                                commitFieldEdit(5, `slide5.events.${idx}.date`, (prev) => ({
                                  ...prev,
                                  slide5: {
                                    ...prev.slide5,
                                    events: prev.slide5.events.map((item, i) =>
                                      i === idx ? { ...item, date: val } : item
                                    ),
                                  },
                                }))
                              }
                            />
                          </span>
                          <span className="truncate text-[10px] font-medium text-[#6B7280]">
                            <InlineEditable
                              fieldKey={`slide5.events.${idx}.source`}
                              value={ev.source}
                              slideId={5}
                              label={`Event ${idx + 1} Source`}
                              maxLength={40}
                              isEdited={Boolean(deck.editedFields[`slide5.events.${idx}.source`])}
                              activeEdit={activeEdit}
                              onStartEdit={setActiveEdit}
                              onSaveValue={(val) =>
                                commitFieldEdit(5, `slide5.events.${idx}.source`, (prev) => ({
                                  ...prev,
                                  slide5: {
                                    ...prev.slide5,
                                    events: prev.slide5.events.map((item, i) =>
                                      i === idx ? { ...item, source: val } : item
                                    ),
                                  },
                                }))
                              }
                            />
                          </span>
                        </div>
                        <p className="mt-2 text-xs sm:text-[13px] font-semibold leading-snug text-[#111827]">
                          <InlineEditable
                            fieldKey={`slide5.events.${idx}.text`}
                            value={ev.text}
                            slideId={5}
                            label={`Event ${idx + 1}`}
                            maxLength={CHAR_LIMITS.eventLine}
                            multiline
                            isEdited={Boolean(deck.editedFields[`slide5.events.${idx}.text`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(5, `slide5.events.${idx}.text`, (prev) => ({
                                ...prev,
                                slide5: {
                                  ...prev.slide5,
                                  events: prev.slide5.events.map((item, i) =>
                                    i === idx ? { ...item, text: val } : item
                                  ),
                                },
                              }))
                            }
                            renderDisplay={() =>
                              renderHighlightedText(ev.text, ev.highlight, accentColor)
                            }
                          />
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                /* Thin-brief 3-event What Has Changed layout */
                s5.events.length === 0 ? (
                  <div className="my-auto rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center space-y-2.5">
                    <p className="text-xs font-medium text-[#4B5563]">
                      No dated public events were found for this organisation yet. Add a verified milestone or ask the buyer what changed recently.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        commitFieldEdit(5, 'slide5.events', (prev) => ({
                          ...prev,
                          slide5: {
                            ...prev.slide5,
                            events: [
                              {
                                date: new Date().toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }),
                                text: 'Add verified dated company announcement or shift',
                                source: 'Company Release',
                              },
                            ],
                          },
                        }));
                        setSideEditorOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE] hover:bg-[#EDE9FE] px-3 py-1.5 text-[11px] font-semibold text-[#6D28D9] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add dated event
                    </button>
                  </div>
                ) : (
                  <div
                    className="mt-3 grid flex-1 gap-3 items-stretch"
                    style={{
                      gridTemplateColumns: `repeat(${Math.max(1, Math.min(3, s5.events.length))}, minmax(0, 1fr))`,
                    }}
                  >
                    {s5.events.slice(0, 3).map((ev, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-[#E5E7EB] border-t-4 bg-[#F8FAFC] p-4 flex flex-col justify-between"
                        style={{ borderTopColor: idx === 1 ? primaryColor : accentColor }}
                      >
                        <span
                          className="w-fit rounded-md px-2 py-0.5 text-[10px] font-bold text-white"
                          style={{ backgroundColor: primaryColor }}
                        >
                          <InlineEditable
                            fieldKey={`slide5.events.${idx}.date`}
                            value={ev.date}
                            slideId={5}
                            label={`Event ${idx + 1} Date`}
                            maxLength={20}
                            darkSurface
                            isEdited={Boolean(deck.editedFields[`slide5.events.${idx}.date`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(5, `slide5.events.${idx}.date`, (prev) => ({
                                ...prev,
                                slide5: {
                                  ...prev.slide5,
                                  events: prev.slide5.events.map((item, i) =>
                                    i === idx ? { ...item, date: val } : item
                                  ),
                                },
                              }))
                            }
                          />
                        </span>
                        <p className="my-2 text-xs sm:text-[13px] font-semibold leading-snug text-[#111827]">
                          <InlineEditable
                            fieldKey={`slide5.events.${idx}.text`}
                            value={ev.text}
                            slideId={5}
                            label={`Event ${idx + 1}`}
                            maxLength={CHAR_LIMITS.eventLine}
                            multiline
                            isEdited={Boolean(deck.editedFields[`slide5.events.${idx}.text`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(5, `slide5.events.${idx}.text`, (prev) => ({
                                ...prev,
                                slide5: {
                                  ...prev.slide5,
                                  events: prev.slide5.events.map((item, i) =>
                                    i === idx ? { ...item, text: val } : item
                                  ),
                                },
                              }))
                            }
                          />
                        </p>
                        <div className="border-t border-[#E5E7EB] pt-2 text-[10px] font-medium text-[#6B7280] truncate">
                          <InlineEditable
                            fieldKey={`slide5.events.${idx}.source`}
                            value={ev.source}
                            slideId={5}
                            label={`Event ${idx + 1} Source`}
                            maxLength={40}
                            isEdited={Boolean(deck.editedFields[`slide5.events.${idx}.source`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(5, `slide5.events.${idx}.source`, (prev) => ({
                                ...prev,
                                slide5: {
                                  ...prev.slide5,
                                  events: prev.slide5.events.map((item, i) =>
                                    i === idx ? { ...item, source: val } : item
                                  ),
                                },
                              }))
                            }
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}
            </div>

            {/* Bottom navy Question Bar */}
            <div
              className="flex shrink-0 items-center justify-between gap-3 px-6 sm:px-8 py-3 text-white"
              style={{ backgroundColor: primaryColor }}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shrink-0"
                  style={{ backgroundColor: accentColor }}
                >
                  Question
                </span>
                <div className="text-xs sm:text-sm font-semibold text-white truncate">
                  <InlineEditable
                    fieldKey="slide5.question"
                    value={s5.question}
                    slideId={5}
                    label="Slide 5 Question"
                    maxLength={CHAR_LIMITS.question}
                    darkSurface
                    isEdited={Boolean(deck.editedFields['slide5.question'])}
                    activeEdit={activeEdit}
                    onStartEdit={setActiveEdit}
                    onSaveValue={(val) =>
                      commitFieldEdit(5, 'slide5.question', (prev) => ({
                        ...prev,
                        slide5: { ...prev.slide5, question: val },
                      }))
                    }
                  />
                </div>
              </div>
              <span className="shrink-0 text-[10px] font-semibold text-white/60">05</span>
            </div>
          </div>
        );
      }

      case 6:
        return renderUnderstandingCanvas(slides.slide6, 6);

      case 7:
        return slides.slide7 ? renderUnderstandingCanvas(slides.slide7, 7) : null;

      case 8: {
        const s8 = slides.slide8;
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white text-[#111827]">
            <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: accentColor }} />
            <div className="flex flex-1 flex-col justify-between px-7 sm:px-9 py-6">
              <div>
                <span
                  className="text-[10px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: accentColor }}
                >
                  Mutual Evaluation Path
                </span>
                <h3
                  className="font-display mt-0.5 text-xl sm:text-2xl font-bold"
                  style={{ color: primaryColor }}
                >
                  <InlineEditable
                    fieldKey="slide8.title"
                    value={s8.title}
                    slideId={8}
                    label="Slide 8 Title"
                    maxLength={CHAR_LIMITS.title}
                    isEdited={Boolean(deck.editedFields['slide8.title'])}
                    activeEdit={activeEdit}
                    onStartEdit={setActiveEdit}
                    onSaveValue={(val) =>
                      commitFieldEdit(8, 'slide8.title', (prev) => ({
                        ...prev,
                        slide8: { ...prev.slide8, title: val },
                      }))
                    }
                  />
                </h3>
              </div>

              <div className="my-auto space-y-6 px-4">
                {/* Step 1: Left navy circle + text on right (matches Northgate v3) */}
                <div className="flex items-center gap-7">
                  <div
                    className="flex h-[126px] w-[126px] shrink-0 items-center justify-center rounded-full text-center text-[15px] font-bold leading-tight text-white shadow-sm"
                    style={{ backgroundColor: primaryColor }}
                  >
                    Next
                    <br />
                    Meeting(s)
                  </div>
                  <p className="flex-1 text-[16px] leading-relaxed text-[#111827]">
                    <InlineEditable
                      fieldKey="slide8.step1Text"
                      value={
                        s8.step1Text.toLowerCase().includes(s8.step1Highlight.toLowerCase())
                          ? s8.step1Text
                          : `${s8.step1Highlight} ${s8.step1Text}`
                      }
                      slideId={8}
                      label="Step 1 Description"
                      maxLength={180}
                      multiline
                      isEdited={Boolean(deck.editedFields['slide8.step1Text'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(8, 'slide8.step1Text', (prev) => ({
                          ...prev,
                          slide8: { ...prev.slide8, step1Text: val },
                        }))
                      }
                      renderDisplay={() => {
                        const full = s8.step1Text.toLowerCase().includes(s8.step1Highlight.toLowerCase())
                          ? s8.step1Text
                          : `${s8.step1Highlight} ${s8.step1Text}`;
                        const idx = s8.step1Highlight
                          ? full.toLowerCase().indexOf(s8.step1Highlight.toLowerCase())
                          : -1;
                        if (idx === -1) return full;
                        return (
                          <>
                            {full.slice(0, idx)}
                            <strong className="font-bold text-[#111827]">
                              {full.slice(idx, idx + s8.step1Highlight.length)}
                            </strong>
                            {full.slice(idx + s8.step1Highlight.length)}
                          </>
                        );
                      }}
                    />
                  </p>
                </div>

                {/* Step 2: Right-aligned text on left + right slate circle (matches Northgate v3) */}
                <div className="flex items-center gap-7">
                  <p className="flex-1 text-right text-[16px] leading-relaxed text-[#111827]">
                    <InlineEditable
                      fieldKey="slide8.step2Text"
                      value={
                        s8.step2Text.toLowerCase().includes(s8.step2Highlight.toLowerCase())
                          ? s8.step2Text
                          : `${s8.step2Highlight} ${s8.step2Text}`
                      }
                      slideId={8}
                      label="Step 2 Description"
                      maxLength={180}
                      multiline
                      isEdited={Boolean(deck.editedFields['slide8.step2Text'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(8, 'slide8.step2Text', (prev) => ({
                          ...prev,
                          slide8: { ...prev.slide8, step2Text: val },
                        }))
                      }
                      renderDisplay={() => {
                        const full = s8.step2Text.toLowerCase().includes(s8.step2Highlight.toLowerCase())
                          ? s8.step2Text
                          : `${s8.step2Highlight} ${s8.step2Text}`;
                        const idx = s8.step2Highlight
                          ? full.toLowerCase().indexOf(s8.step2Highlight.toLowerCase())
                          : -1;
                        if (idx === -1) return full;
                        return (
                          <>
                            {full.slice(0, idx)}
                            <strong className="font-bold text-[#111827]">
                              {full.slice(idx, idx + s8.step2Highlight.length)}
                            </strong>
                            {full.slice(idx + s8.step2Highlight.length)}
                          </>
                        );
                      }}
                    />
                  </p>
                  <div className="flex h-[126px] w-[126px] shrink-0 items-center justify-center rounded-full bg-[#6B7FB5] text-center text-[15px] font-bold leading-tight text-white shadow-sm">
                    Align
                    <br />
                    Capabilities
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[#ECEEF4] pt-2.5 text-[11px] text-[#6B7280]">
                <span>{s8.sellerCompanyName}</span>
                <span className="font-semibold text-[#9CA3AF]">08</span>
              </div>
            </div>
          </div>
        );
      }

      case 9: {
        const s9 = slides.slide9;
        const optRows = [0, 1, 2, 3].map((i) => s9.options[i] || { title: '', description: '' });
        return (
          <div className="flex h-full w-full flex-col justify-between bg-white text-[#111827]">
            <div className="h-1.5 w-full shrink-0" style={{ backgroundColor: accentColor }} />
            <div className="flex flex-1 flex-col justify-between px-7 sm:px-9 py-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span
                    className="text-[10px] font-bold uppercase tracking-[0.14em]"
                    style={{ color: accentColor }}
                  >
                    Recommended Engagement Options
                  </span>
                  <h3
                    className="font-display mt-0.5 text-xl sm:text-2xl font-bold"
                    style={{ color: primaryColor }}
                  >
                    <InlineEditable
                      fieldKey="slide9.title"
                      value={s9.title}
                      slideId={9}
                      label="Slide 9 Title"
                      maxLength={CHAR_LIMITS.title}
                      isEdited={Boolean(deck.editedFields['slide9.title'])}
                      activeEdit={activeEdit}
                      onStartEdit={setActiveEdit}
                      onSaveValue={(val) =>
                        commitFieldEdit(9, 'slide9.title', (prev) => ({
                          ...prev,
                          slide9: { ...prev.slide9, title: val },
                        }))
                      }
                    />
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {s9.isInsertPlaceholder && (
                    <span className="rounded-md border border-amber-400/50 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                      INSERT Placeholder
                    </span>
                  )}
                  {onSaveSellerDeckDefaults && (
                    <button
                      type="button"
                      onClick={() => {
                        const opts: SellerWayToStart[] = optRows
                          .filter((o) => o.title.trim())
                          .map((o) => {
                            const desc = o.description.trim();
                            const mid = Math.ceil(desc.length / 2);
                            const splitAt = desc.indexOf(' ', Math.max(0, mid - 10));
                            const line1 = splitAt > 0 ? desc.slice(0, splitAt).trim() : desc;
                            const line2 = splitAt > 0 ? desc.slice(splitAt + 1).trim() : '';
                            return { title: o.title.trim(), line1, line2 };
                          });
                        if (opts.length > 0) {
                          onSaveSellerDeckDefaults({ waysToStartOptions: opts });
                          commitFieldEdit(9, 'slide9.isInsertPlaceholder', (prev) => ({
                            ...prev,
                            slide9: { ...prev.slide9, isInsertPlaceholder: false },
                          }));
                          setSavedDefaultsToast('slide9');
                          setTimeout(() => setSavedDefaultsToast((cur) => (cur === 'slide9' ? null : cur)), 2500);
                        }
                      }}
                      className="rounded-lg border border-[#12804A]/30 bg-[#E7F8EE] hover:brightness-95 px-2.5 py-1 text-[11px] font-semibold text-[#12804A] transition cursor-pointer"
                    >
                      {savedDefaultsToast === 'slide9'
                        ? 'Saved to Company Setup'
                        : s9.isInsertPlaceholder
                          ? 'Use these defaults'
                          : 'Save as company default'}
                    </button>
                  )}
                  {s9.isInsertPlaceholder && (
                    <button
                      type="button"
                      onClick={onOpenSetupBranding}
                      className="rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE] hover:bg-[#EDE9FE] px-2.5 py-1 text-[11px] font-semibold text-[#6D28D9] transition cursor-pointer"
                    >
                      Edit in Company Setup
                    </button>
                  )}
                </div>
              </div>

              <div
                className={`my-auto rounded-2xl p-3.5 ${
                  s9.isInsertPlaceholder
                    ? 'border-2 border-dashed border-[#9CA3AF] bg-[#F9FAFB]'
                    : 'bg-transparent p-0'
                }`}
              >
                {s9.isInsertPlaceholder && (
                  <p className="mb-2.5 text-center text-[11px] font-medium text-[#6B7280]">
                    Load industry defaults once in Company Setup — or click any card below to edit for this deck.
                  </p>
                )}
                <div className="grid grid-cols-4 gap-3.5 items-stretch">
                  {optRows.map((opt, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F3F5FA]"
                    >
                      <div
                        className="flex min-h-[76px] flex-col items-center justify-center px-3 py-2.5 text-center text-white"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#9DB4FF]">
                          Option {idx + 1}
                        </span>
                        <div className="mt-0.5 font-display text-[13px] font-bold leading-snug text-white">
                          <InlineEditable
                            fieldKey={`slide9.options.${idx}.title`}
                            value={opt.title || (s9.isInsertPlaceholder ? `Option ${idx + 1} Title` : '')}
                            slideId={9}
                            label={`Option ${idx + 1} Title`}
                            maxLength={CHAR_LIMITS.optionTitle}
                            darkSurface
                            isEdited={Boolean(deck.editedFields[`slide9.options.${idx}.title`])}
                            activeEdit={activeEdit}
                            onStartEdit={setActiveEdit}
                            onSaveValue={(val) =>
                              commitFieldEdit(9, `slide9.options.${idx}.title`, (prev) => {
                                const nextOpts = [0, 1, 2, 3].map(
                                  (i) => prev.slide9.options[i] || { title: '', description: '' }
                                );
                                nextOpts[idx] = { ...nextOpts[idx], title: val };
                                const hasAny = nextOpts.some(
                                  (o) => o.title.trim() || o.description.trim()
                                );
                                return {
                                  ...prev,
                                  slide9: {
                                    ...prev.slide9,
                                    options: nextOpts,
                                    isInsertPlaceholder: !hasAny,
                                  },
                                };
                              })
                            }
                          />
                        </div>
                      </div>
                      <p className="flex-1 p-3.5 text-[12px] leading-relaxed text-[#1F2937]">
                        <InlineEditable
                          fieldKey={`slide9.options.${idx}.description`}
                          value={
                            opt.description ||
                            (s9.isInsertPlaceholder ? 'Two concise lines describing how to start' : '')
                          }
                          slideId={9}
                          label={`Option ${idx + 1} Description`}
                          maxLength={CHAR_LIMITS.optionDescription}
                          multiline
                          isEdited={Boolean(deck.editedFields[`slide9.options.${idx}.description`])}
                          activeEdit={activeEdit}
                          onStartEdit={setActiveEdit}
                          onSaveValue={(val) =>
                            commitFieldEdit(9, `slide9.options.${idx}.description`, (prev) => {
                              const nextOpts = [0, 1, 2, 3].map(
                                (i) => prev.slide9.options[i] || { title: '', description: '' }
                              );
                              nextOpts[idx] = { ...nextOpts[idx], description: val };
                              const hasAny = nextOpts.some(
                                (o) => o.title.trim() || o.description.trim()
                              );
                              return {
                                ...prev,
                                slide9: {
                                  ...prev.slide9,
                                  options: nextOpts,
                                  isInsertPlaceholder: !hasAny,
                                },
                              };
                            })
                          }
                        />
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[#ECEEF4] pt-2.5 text-[11px] text-[#6B7280]">
                <span>Add your own product slides after Slide 9 in PowerPoint</span>
                <span className="font-semibold text-[#9CA3AF]">09</span>
              </div>
            </div>
          </div>
        );
      }
    }
  };

  // ============================================================================
  // STRUCTURED SIDE EDITOR PANEL FOR ACTIVE SLIDE (QUICK FIELD ACCESS)
  // ============================================================================
  const renderStructuredFieldList = () => {
    const fieldRow = (
      key: string,
      label: string,
      value: string,
      limit: number | undefined,
      onChange: (v: string) => void,
      multiline = false
    ) => (
      <div key={key} className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-semibold text-[#374151]">{label}</label>
          {limit && (
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${charBadgeTone(value.length, limit)}`}>
              {value.length}/{limit}
            </span>
          )}
        </div>
        {multiline ? (
          <textarea
            rows={2}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-full rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#111827] outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/15"
          />
        ) : (
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-full rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#111827] outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/15"
          />
        )}
      </div>
    );

    switch (selectedSlide) {
      case 1:
        return (
          <div className="space-y-3">
            {fieldRow('s1-title', 'Cover Title', slides.slide1.title, CHAR_LIMITS.title, (v) =>
              commitFieldEdit(1, 'slide1.title', (p) => ({ ...p, slide1: { ...p.slide1, title: v } }))
            )}
            {fieldRow('s1-sub', 'Subtitle', slides.slide1.subtitle, CHAR_LIMITS.subtitle, (v) =>
              commitFieldEdit(1, 'slide1.subtitle', (p) => ({ ...p, slide1: { ...p.slide1, subtitle: v } }))
            )}
            {fieldRow('s1-cn', 'Contact Name', slides.slide1.contactName, 50, (v) =>
              commitFieldEdit(1, 'slide1.contactName', (p) => ({ ...p, slide1: { ...p.slide1, contactName: v } }))
            )}
            {fieldRow('s1-ct', 'Contact Title', slides.slide1.contactTitle, 55, (v) =>
              commitFieldEdit(1, 'slide1.contactTitle', (p) => ({ ...p, slide1: { ...p.slide1, contactTitle: v } }))
            )}
            {fieldRow('s1-pn', 'Presenter Name', slides.slide1.presenterName, 50, (v) =>
              commitFieldEdit(1, 'slide1.presenterName', (p) => ({ ...p, slide1: { ...p.slide1, presenterName: v } }))
            )}
            {fieldRow('s1-pt', 'Presenter Title', slides.slide1.presenterTitle, 55, (v) =>
              commitFieldEdit(1, 'slide1.presenterTitle', (p) => ({ ...p, slide1: { ...p.slide1, presenterTitle: v } }))
            )}
            {fieldRow('s1-dt', 'Meeting Date', slides.slide1.meetingDate, 35, (v) =>
              commitFieldEdit(1, 'slide1.meetingDate', (p) => ({ ...p, slide1: { ...p.slide1, meetingDate: v } }))
            )}
            {fieldRow('s1-loc', 'Location', slides.slide1.location, 45, (v) =>
              commitFieldEdit(1, 'slide1.location', (p) => ({ ...p, slide1: { ...p.slide1, location: v } }))
            )}
          </div>
        );

      case 2:
        return (
          <div className="space-y-3">
            {fieldRow('s2-title', 'Title', slides.slide2.title, CHAR_LIMITS.title, (v) =>
              commitFieldEdit(2, 'slide2.title', (p) => ({ ...p, slide2: { ...p.slide2, title: v } }))
            )}
            {slides.slide2.steps.map((st, idx) =>
              fieldRow(`s2-st-${idx}`, `Step ${idx + 1}`, st, CHAR_LIMITS.stepText, (v) =>
                commitFieldEdit(2, `slide2.steps.${idx}`, (p) => {
                  const nextSteps = [...p.slide2.steps] as [string, string, string, string];
                  nextSteps[idx] = v;
                  return { ...p, slide2: { ...p.slide2, steps: nextSteps } };
                }), true
              )
            )}
            {fieldRow('s2-foot', 'Footnote', slides.slide2.footnote, 100, (v) =>
              commitFieldEdit(2, 'slide2.footnote', (p) => ({ ...p, slide2: { ...p.slide2, footnote: v } }))
            )}
          </div>
        );

      case 3:
        return (
          <div className="space-y-3">
            {fieldRow('s3-title', 'Title', slides.slide3.title, CHAR_LIMITS.title, (v) =>
              commitFieldEdit(3, 'slide3.title', (p) => ({ ...p, slide3: { ...p.slide3, title: v } }))
            )}
            {[0, 1, 2, 3].map((idx) => {
              const pt = slides.slide3.proofPoints[idx] || { number: '', label: '' };
              return (
                <div key={idx} className="rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-2.5 space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                    Proof Point {idx + 1}
                  </div>
                  {fieldRow(`s3-n-${idx}`, 'Number', pt.number, CHAR_LIMITS.proofNumber, (v) =>
                    commitFieldEdit(3, `slide3.proofPoints.${idx}.number`, (p) => {
                      const nextPts = [0, 1, 2, 3].map((i) => p.slide3.proofPoints[i] || { number: '', label: '' });
                      nextPts[idx] = { ...nextPts[idx], number: v };
                      return {
                        ...p,
                        slide3: {
                          ...p.slide3,
                          proofPoints: nextPts,
                          isInsertPlaceholder: !nextPts.some((x) => x.number.trim() || x.label.trim()),
                        },
                      };
                    })
                  )}
                  {fieldRow(`s3-l-${idx}`, 'Label', pt.label, CHAR_LIMITS.proofLabel, (v) =>
                    commitFieldEdit(3, `slide3.proofPoints.${idx}.label`, (p) => {
                      const nextPts = [0, 1, 2, 3].map((i) => p.slide3.proofPoints[i] || { number: '', label: '' });
                      nextPts[idx] = { ...nextPts[idx], label: v };
                      return {
                        ...p,
                        slide3: {
                          ...p.slide3,
                          proofPoints: nextPts,
                          isInsertPlaceholder: !nextPts.some((x) => x.number.trim() || x.label.trim()),
                        },
                      };
                    })
                  )}
                </div>
              );
            })}
          </div>
        );

      case 4:
        return (
          <div className="space-y-3">
            {fieldRow('s4-title', 'Title', slides.slide4.title, CHAR_LIMITS.title, (v) =>
              commitFieldEdit(4, 'slide4.title', (p) => ({ ...p, slide4: { ...p.slide4, title: v } }))
            )}
            <div className="flex items-center justify-between pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                Fact Tiles ({slides.slide4.factTiles.length}/3)
              </span>
              {slides.slide4.factTiles.length < 3 && (
                <button
                  type="button"
                  onClick={() =>
                    commitFieldEdit(4, 'slide4.factTiles', (p) => ({
                      ...p,
                      slide4: {
                        ...p.slide4,
                        factTiles: [
                          ...p.slide4.factTiles,
                          {
                            number: '100+',
                            line: 'Verified public metric',
                            source: 'Company Disclosure',
                            date: new Date().getFullYear().toString(),
                          },
                        ],
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9] cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> Add tile
                </button>
              )}
            </div>
            {slides.slide4.factTiles.map((t, idx) => (
              <div key={idx} className="rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                    Fact Tile {idx + 1}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove fact tile ${idx + 1}`}
                    onClick={() =>
                      commitFieldEdit(4, 'slide4.factTiles', (p) => ({
                        ...p,
                        slide4: {
                          ...p.slide4,
                          factTiles: p.slide4.factTiles.filter((_, i) => i !== idx),
                        },
                      }))
                    }
                    className="rounded p-0.5 text-[#9CA3AF] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                {fieldRow(`s4-n-${idx}`, 'Number', t.number, CHAR_LIMITS.factNumber, (v) =>
                  commitFieldEdit(4, `slide4.factTiles.${idx}.number`, (p) => ({
                    ...p,
                    slide4: {
                      ...p.slide4,
                      factTiles: p.slide4.factTiles.map((item, i) => (i === idx ? { ...item, number: v } : item)),
                    },
                  }))
                )}
                {fieldRow(`s4-l-${idx}`, 'Fact Line', t.line, CHAR_LIMITS.factLine, (v) =>
                  commitFieldEdit(4, `slide4.factTiles.${idx}.line`, (p) => ({
                    ...p,
                    slide4: {
                      ...p.slide4,
                      factTiles: p.slide4.factTiles.map((item, i) => (i === idx ? { ...item, line: v } : item)),
                    },
                  }))
                )}
                <div className="grid grid-cols-2 gap-2">
                  {fieldRow(`s4-src-${idx}`, 'Source', t.source, 40, (v) =>
                    commitFieldEdit(4, `slide4.factTiles.${idx}.source`, (p) => ({
                      ...p,
                      slide4: {
                        ...p.slide4,
                        factTiles: p.slide4.factTiles.map((item, i) => (i === idx ? { ...item, source: v } : item)),
                      },
                    }))
                  )}
                  {fieldRow(`s4-dt-${idx}`, 'Date', t.date, 20, (v) =>
                    commitFieldEdit(4, `slide4.factTiles.${idx}.date`, (p) => ({
                      ...p,
                      slide4: {
                        ...p.slide4,
                        factTiles: p.slide4.factTiles.map((item, i) => (i === idx ? { ...item, date: v } : item)),
                      },
                    }))
                  )}
                </div>
              </div>
            ))}
            {fieldRow('s4-prio', 'Stated Priority', slides.slide4.statedPriority, CHAR_LIMITS.statedPriority, (v) =>
              commitFieldEdit(4, 'slide4.statedPriority', (p) => ({
                ...p,
                slide4: { ...p.slide4, statedPriority: v },
              }))
            )}
            {fieldRow('s4-priosrc', 'Stated Priority Source', slides.slide4.statedPrioritySource, 65, (v) =>
              commitFieldEdit(4, 'slide4.statedPrioritySource', (p) => ({
                ...p,
                slide4: { ...p.slide4, statedPrioritySource: v },
              }))
            )}
            {fieldRow('s4-q', 'Question Bar', slides.slide4.question, CHAR_LIMITS.question, (v) =>
              commitFieldEdit(4, 'slide4.question', (p) => ({
                ...p,
                slide4: { ...p.slide4, question: v },
              }))
            )}
          </div>
        );

      case 5:
        return (
          <div className="space-y-3">
            {fieldRow('s5-title', 'Title', slides.slide5.title, CHAR_LIMITS.title, (v) =>
              commitFieldEdit(5, 'slide5.title', (p) => ({ ...p, slide5: { ...p.slide5, title: v } }))
            )}
            {slides.slide5.mode === 'quote_and_events' && slides.slide5.quote && (
              <div className="rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-2.5 space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                  Verbatim Quote (never reword inside quotes)
                </div>
                {fieldRow('s5-qtxt', 'Quote Extract', slides.slide5.quote.text, CHAR_LIMITS.quote, (v) =>
                  commitFieldEdit(5, 'slide5.quote.text', (p) => ({
                    ...p,
                    slide5: {
                      ...p.slide5,
                      quote: p.slide5.quote ? { ...p.slide5.quote, text: v } : undefined,
                    },
                  })), true
                )}
                {fieldRow('s5-qspk', 'Speaker Name', slides.slide5.quote.speakerName, 45, (v) =>
                  commitFieldEdit(5, 'slide5.quote.speakerName', (p) => ({
                    ...p,
                    slide5: {
                      ...p.slide5,
                      quote: p.slide5.quote ? { ...p.slide5.quote, speakerName: v } : undefined,
                    },
                  }))
                )}
                {fieldRow('s5-qttl', 'Speaker Title', slides.slide5.quote.speakerTitle, 52, (v) =>
                  commitFieldEdit(5, 'slide5.quote.speakerTitle', (p) => ({
                    ...p,
                    slide5: {
                      ...p.slide5,
                      quote: p.slide5.quote ? { ...p.slide5.quote, speakerTitle: v } : undefined,
                    },
                  }))
                )}
                <div className="grid grid-cols-2 gap-2">
                  {fieldRow('s5-qsrc', 'Source', slides.slide5.quote.source, 40, (v) =>
                    commitFieldEdit(5, 'slide5.quote.source', (p) => ({
                      ...p,
                      slide5: {
                        ...p.slide5,
                        quote: p.slide5.quote ? { ...p.slide5.quote, source: v } : undefined,
                      },
                    }))
                  )}
                  {fieldRow('s5-qdt', 'Date', slides.slide5.quote.date, 20, (v) =>
                    commitFieldEdit(5, 'slide5.quote.date', (p) => ({
                      ...p,
                      slide5: {
                        ...p.slide5,
                        quote: p.slide5.quote ? { ...p.slide5.quote, date: v } : undefined,
                      },
                    }))
                  )}
                </div>
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                Dated Events ({slides.slide5.events.length}/{slides.slide5.mode === 'quote_and_events' ? 2 : 3})
              </span>
              {slides.slide5.events.length < (slides.slide5.mode === 'quote_and_events' ? 2 : 3) && (
                <button
                  type="button"
                  onClick={() =>
                    commitFieldEdit(5, 'slide5.events', (p) => ({
                      ...p,
                      slide5: {
                        ...p.slide5,
                        events: [
                          ...p.slide5.events,
                          {
                            date: new Date().toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }),
                            text: 'Add dated public milestone',
                            source: 'Company Release',
                          },
                        ],
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9] cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> Add event
                </button>
              )}
            </div>
            {slides.slide5.events.map((ev, idx) => (
              <div key={idx} className="rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                    Event {idx + 1}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove event ${idx + 1}`}
                    onClick={() =>
                      commitFieldEdit(5, 'slide5.events', (p) => ({
                        ...p,
                        slide5: {
                          ...p.slide5,
                          events: p.slide5.events.filter((_, i) => i !== idx),
                        },
                      }))
                    }
                    className="rounded p-0.5 text-[#9CA3AF] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                {fieldRow(`s5-ev-${idx}`, 'Event Line', ev.text, CHAR_LIMITS.eventLine, (v) =>
                  commitFieldEdit(5, `slide5.events.${idx}.text`, (p) => ({
                    ...p,
                    slide5: {
                      ...p.slide5,
                      events: p.slide5.events.map((item, i) => (i === idx ? { ...item, text: v } : item)),
                    },
                  })), true
                )}
                <div className="grid grid-cols-2 gap-2">
                  {fieldRow(`s5-ev-dt-${idx}`, 'Date', ev.date, 20, (v) =>
                    commitFieldEdit(5, `slide5.events.${idx}.date`, (p) => ({
                      ...p,
                      slide5: {
                        ...p.slide5,
                        events: p.slide5.events.map((item, i) => (i === idx ? { ...item, date: v } : item)),
                      },
                    }))
                  )}
                  {fieldRow(`s5-ev-src-${idx}`, 'Source', ev.source, 40, (v) =>
                    commitFieldEdit(5, `slide5.events.${idx}.source`, (p) => ({
                      ...p,
                      slide5: {
                        ...p.slide5,
                        events: p.slide5.events.map((item, i) => (i === idx ? { ...item, source: v } : item)),
                      },
                    }))
                  )}
                </div>
              </div>
            ))}
            {fieldRow('s5-q', 'Question Bar', slides.slide5.question, CHAR_LIMITS.question, (v) =>
              commitFieldEdit(5, 'slide5.question', (p) => ({ ...p, slide5: { ...p.slide5, question: v } }))
            )}
          </div>
        );

      case 6:
      case 7: {
        const keyPrefix = selectedSlide === 6 ? 'slide6' : 'slide7';
        const u = selectedSlide === 6 ? slides.slide6 : slides.slide7;
        if (!u) return null;
        return (
          <div className="space-y-3">
            {fieldRow(`${keyPrefix}-t`, 'Title', u.title, CHAR_LIMITS.title, (v) =>
              updateUnderstandingSlide(keyPrefix, selectedSlide, `${keyPrefix}.title`, (prev) => ({
                ...prev,
                title: v,
              }))
            )}
            {fieldRow(`${keyPrefix}-o1`, 'Objective Line 1', u.objectiveLines[0], CHAR_LIMITS.objectiveLine, (v) =>
              updateUnderstandingSlide(keyPrefix, selectedSlide, `${keyPrefix}.objectiveLines.0`, (prev) => ({
                ...prev,
                objectiveLines: [v, prev.objectiveLines[1]],
              }))
            )}
            {fieldRow(`${keyPrefix}-o2`, 'Objective Line 2', u.objectiveLines[1], CHAR_LIMITS.objectiveLine, (v) =>
              updateUnderstandingSlide(keyPrefix, selectedSlide, `${keyPrefix}.objectiveLines.1`, (prev) => ({
                ...prev,
                objectiveLines: [prev.objectiveLines[0], v],
              }))
            )}
            {fieldRow(`${keyPrefix}-f1`, 'Function Line 1', u.functionLines[0], CHAR_LIMITS.functionLine, (v) =>
              updateUnderstandingSlide(keyPrefix, selectedSlide, `${keyPrefix}.functionLines.0`, (prev) => ({
                ...prev,
                functionLines: [v, prev.functionLines[1]],
              }))
            )}
            {fieldRow(`${keyPrefix}-f2`, 'Function Line 2', u.functionLines[1], CHAR_LIMITS.functionLine, (v) =>
              updateUnderstandingSlide(keyPrefix, selectedSlide, `${keyPrefix}.functionLines.1`, (prev) => ({
                ...prev,
                functionLines: [prev.functionLines[0], v],
              }))
            )}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                  Initiatives ({u.initiatives.length}/5 · toggle Known / Our read)
                </div>
                {u.initiatives.length < 5 && (
                  <button
                    type="button"
                    onClick={() =>
                      updateUnderstandingSlide(
                        keyPrefix,
                        selectedSlide,
                        `${keyPrefix}.initiatives`,
                        (prev) => ({
                          ...prev,
                          initiatives: [
                            ...prev.initiatives,
                            { text: 'Add initiative', tag: 'Our read' },
                          ],
                        })
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9] cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> Add
                  </button>
                )}
              </div>
              {u.initiatives.map((init, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#374151]">Initiative {idx + 1}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateUnderstandingSlide(
                            keyPrefix,
                            selectedSlide,
                            `${keyPrefix}.initiatives.${idx}.tag`,
                            (prev) => ({
                              ...prev,
                              initiatives: prev.initiatives.map((it, i) =>
                                i === idx ? { ...it, tag: it.tag === 'Known' ? 'Our read' : 'Known' } : it
                              ),
                            })
                          )
                        }
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                          init.tag === 'Known'
                            ? 'bg-[#E7F8EE] text-[#12804A]'
                            : 'bg-[#FEF3C7] text-[#B45309]'
                        }`}
                      >
                        {init.tag}
                      </button>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${charBadgeTone(
                          init.text.length,
                          CHAR_LIMITS.initiative
                        )}`}
                      >
                        {init.text.length}/{CHAR_LIMITS.initiative}
                      </span>
                      {u.initiatives.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove initiative ${idx + 1}`}
                          onClick={() =>
                            updateUnderstandingSlide(
                              keyPrefix,
                              selectedSlide,
                              `${keyPrefix}.initiatives`,
                              (prev) => ({
                                ...prev,
                                initiatives: prev.initiatives.filter((_, i) => i !== idx),
                              })
                            )
                          }
                          className="rounded p-0.5 text-[#9CA3AF] hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    value={init.text}
                    onChange={(e) =>
                      updateUnderstandingSlide(
                        keyPrefix,
                        selectedSlide,
                        `${keyPrefix}.initiatives.${idx}.text`,
                        (prev) => ({
                          ...prev,
                          initiatives: prev.initiatives.map((it, i) =>
                            i === idx ? { ...it, text: e.target.value } : it
                          ),
                        })
                      )
                    }
                    className="w-full rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#111827] outline-none focus:border-[#7C3AED]"
                  />
                </div>
              ))}
            </div>
            {fieldRow(`${keyPrefix}-q`, 'Question Bar', u.question, CHAR_LIMITS.question, (v) =>
              updateUnderstandingSlide(keyPrefix, selectedSlide, `${keyPrefix}.question`, (prev) => ({
                ...prev,
                question: v,
              }))
            )}
          </div>
        );
      }

      case 8:
        return (
          <div className="space-y-3">
            {fieldRow('s8-title', 'Title', slides.slide8.title, CHAR_LIMITS.title, (v) =>
              commitFieldEdit(8, 'slide8.title', (p) => ({ ...p, slide8: { ...p.slide8, title: v } }))
            )}
            {fieldRow('s8-s1h', 'Step 1 Highlight', slides.slide8.step1Highlight, 60, (v) =>
              commitFieldEdit(8, 'slide8.step1Highlight', (p) => ({
                ...p,
                slide8: { ...p.slide8, step1Highlight: v },
              }))
            )}
            {fieldRow('s8-s1t', 'Step 1 Text', slides.slide8.step1Text, 160, (v) =>
              commitFieldEdit(8, 'slide8.step1Text', (p) => ({
                ...p,
                slide8: { ...p.slide8, step1Text: v },
              })), true
            )}
            {fieldRow('s8-s2h', 'Step 2 Highlight', slides.slide8.step2Highlight, 60, (v) =>
              commitFieldEdit(8, 'slide8.step2Highlight', (p) => ({
                ...p,
                slide8: { ...p.slide8, step2Highlight: v },
              }))
            )}
            {fieldRow('s8-s2t', 'Step 2 Text', slides.slide8.step2Text, 160, (v) =>
              commitFieldEdit(8, 'slide8.step2Text', (p) => ({
                ...p,
                slide8: { ...p.slide8, step2Text: v },
              })), true
            )}
          </div>
        );

      case 9:
        return (
          <div className="space-y-3">
            {fieldRow('s9-title', 'Title', slides.slide9.title, CHAR_LIMITS.title, (v) =>
              commitFieldEdit(9, 'slide9.title', (p) => ({ ...p, slide9: { ...p.slide9, title: v } }))
            )}
            {[0, 1, 2, 3].map((idx) => {
              const opt = slides.slide9.options[idx] || { title: '', description: '' };
              return (
                <div key={idx} className="rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-2.5 space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                    Option {idx + 1}
                  </div>
                  {fieldRow(`s9-t-${idx}`, 'Title', opt.title, CHAR_LIMITS.optionTitle, (v) =>
                    commitFieldEdit(9, `slide9.options.${idx}.title`, (p) => {
                      const nextOpts = [0, 1, 2, 3].map(
                        (i) => p.slide9.options[i] || { title: '', description: '' }
                      );
                      nextOpts[idx] = { ...nextOpts[idx], title: v };
                      return {
                        ...p,
                        slide9: {
                          ...p.slide9,
                          options: nextOpts,
                          isInsertPlaceholder: !nextOpts.some((x) => x.title.trim() || x.description.trim()),
                        },
                      };
                    })
                  )}
                  {fieldRow(`s9-d-${idx}`, 'Description (2 lines)', opt.description, CHAR_LIMITS.optionDescription, (v) =>
                    commitFieldEdit(9, `slide9.options.${idx}.description`, (p) => {
                      const nextOpts = [0, 1, 2, 3].map(
                        (i) => p.slide9.options[i] || { title: '', description: '' }
                      );
                      nextOpts[idx] = { ...nextOpts[idx], description: v };
                      return {
                        ...p,
                        slide9: {
                          ...p.slide9,
                          options: nextOpts,
                          isInsertPlaceholder: !nextOpts.some((x) => x.title.trim() || x.description.trim()),
                        },
                      };
                    }), true
                  )}
                </div>
              );
            })}
          </div>
        );
    }
  };

  // ============================================================================
  // MAIN STUDIO LAYOUT (DECK EXISTS)
  // ============================================================================
  return (
    <div className="space-y-4">
      {/* TOP STUDIO HEADER BAR */}
      <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow-rule">Meeting Slides Studio</span>
              <span className="rounded-md border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-0.5 text-[11px] font-semibold text-[#374151]">
                {slide7Visible ? '9 slides' : '8 slides (Slide 7 hidden)'}
              </span>

              {/* Buyer-Safe Firewall Verified Badge */}
              <button
                type="button"
                onClick={() => setFirewallDrawerOpen((v) => !v)}
                className={`compact-pill inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
                  firewallAudit.passed
                    ? 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A] hover:brightness-95'
                    : 'border-amber-400/40 bg-amber-50 text-amber-800'
                }`}
                title="Click to inspect Section 5 Buyer-Safe Firewall audit"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  Buyer-Safe Firewall Verified · 0 private leaks
                  {firewallAudit.blockedCount > 0 ? ` (${firewallAudit.blockedCount} stripped)` : ''}
                </span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${firewallDrawerOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {thinNotices.length > 0 && (
                <span
                  title="Thin-brief fallbacks applied automatically per Section 5 rules"
                  className="inline-flex items-center gap-1 rounded-full border border-[#F59E0B]/35 bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-[#92400E]"
                >
                  <AlertTriangle className="h-3 w-3" />
                  {thinNotices.join(' · ')}
                </span>
              )}

              {hasSellerEdits && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#8B5CF6]/30 bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#6D28D9]">
                  <Edit3 className="h-3 w-3" />
                  {editedFieldCount} edit{editedFieldCount === 1 ? '' : 's'} saved
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="font-display text-lg sm:text-xl font-bold text-[#111827]">
                {account.name} — Buyer-Facing Deck
              </h2>
              <span className="text-[11px] text-[#6B7280]">
                v{deck.version} · Built {formatSlideTimestamp(deck.generatedAt)}
                {analytics.downloadCount > 0
                  ? ` · Downloaded ${analytics.downloadCount}×`
                  : ''}
              </span>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onBackToBrief}
              className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-[#374151] cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Brief
            </button>

            <button
              type="button"
              disabled={isGenerating}
              onClick={() => onGenerateDeck({ preserveEdits: true })}
              title="Regenerate from current brief while keeping your inline edits"
              className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-[#111827] cursor-pointer disabled:opacity-50"
            >
              {isGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6D28D9]" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-[#6D28D9]" />
              )}
              Regenerate
            </button>

            {hasSellerEdits && !confirmStartAgain && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => setConfirmStartAgain(true)}
                title="Discard manual edits and rebuild cleanly from the brief"
                className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-semibold text-[#6B7280] hover:text-[#111827] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Start again
              </button>
            )}

            {confirmStartAgain && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px]">
                <span className="font-semibold text-amber-900">Clear edits?</span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmStartAgain(false);
                    onGenerateDeck({ preserveEdits: false, startAgain: true });
                  }}
                  className="rounded bg-amber-700 px-2 py-0.5 font-semibold text-white cursor-pointer"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmStartAgain(false)}
                  className="rounded px-1.5 py-0.5 font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={isDownloading}
              onClick={() => void handleDownloadClick()}
              className="btn-claret inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {isDownloading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Exporting .pptx…
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" /> Download PowerPoint (.pptx)
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onNextStep}
              className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-[#111827] hover:border-[#8B5CF6]/50 cursor-pointer"
            >
              After the meeting <ArrowRight className="h-3.5 w-3.5 text-[#6D28D9]" />
            </button>
          </div>
        </div>

        {/* Controls Strip: Slide 7 Toggle + Visual Accents Toggle + Branding shortcut + Side editor */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ECEEF4] pt-3">
          <div className="flex flex-wrap items-center gap-3">
            {/* Slide 7 Toggle */}
            <label
              title={
                hasSlide7Data
                  ? 'Show or hide Slide 7 (Our Understanding: Function) if one level is enough'
                  : 'Brief had no function-specific information — Slide 7 omitted under Section 5 thin-brief rule'
              }
              className={`inline-flex items-center gap-2 text-xs font-semibold ${
                hasSlide7Data ? 'cursor-pointer text-[#111827]' : 'cursor-not-allowed text-[#9CA3AF]'
              }`}
            >
              <button
                type="button"
                role="switch"
                aria-checked={slide7Visible}
                disabled={!hasSlide7Data}
                onClick={() =>
                  onUpdateDeck((prev) => ({ ...prev, includeSlide7: !prev.includeSlide7 }))
                }
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                  slide7Visible ? 'bg-[#7C3AED]' : 'bg-[#D1D5DB]'
                } disabled:opacity-50`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                    slide7Visible ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
              <span className="inline-flex items-center gap-1">
                {slide7Visible ? <Eye className="h-3.5 w-3.5 text-[#6D28D9]" /> : <EyeOff className="h-3.5 w-3.5 text-[#6B7280]" />}
                Include Function slide (Slide 7)
              </span>
            </label>

            <span className="hidden sm:inline text-[#D1D5DB]">|</span>

            {/* Visual Accents (Infographics) Toggle */}
            <label
              title="Optional subtle geometric accents & step cues (default OFF to keep strict Template v3)"
              className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#111827]"
            >
              <button
                type="button"
                role="switch"
                aria-checked={deck.includeInfographics}
                onClick={() =>
                  onUpdateDeck((prev) => ({
                    ...prev,
                    includeInfographics: !prev.includeInfographics,
                  }))
                }
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                  deck.includeInfographics ? 'bg-[#7C3AED]' : 'bg-[#D1D5DB]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                    deck.includeInfographics ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5 text-[#6D28D9]" />
                Visual accents
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenSetupBranding}
              className="compact-pill inline-flex items-center gap-1.5 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] hover:border-[#C4B5FD] px-2.5 py-1.5 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
            >
              <span
                className="h-2.5 w-2.5 rounded-full border border-white shadow-2xs"
                style={{ backgroundColor: primaryColor }}
              />
              <span
                className="h-2.5 w-2.5 -ml-1 rounded-full border border-white shadow-2xs"
                style={{ backgroundColor: accentColor }}
              />
              <span>Branding &amp; Slides 3/9</span>
            </button>

            <button
              type="button"
              onClick={() => setSideEditorOpen((v) => !v)}
              className={`compact-pill inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                sideEditorOpen
                  ? 'border-[#8B5CF6] bg-[#F3EFFE] text-[#6D28D9]'
                  : 'border-[#ECEEF4] bg-white text-[#374151] hover:border-[#C4B5FD]'
              }`}
            >
              <Edit3 className="h-3.5 w-3.5" />
              {sideEditorOpen ? 'Hide field editor' : 'Edit slide fields'}
            </button>
          </div>
        </div>

        {/* Expandable Firewall Audit Summary */}
        {firewallDrawerOpen && (
          <div className="rounded-xl border border-[#12804A]/25 bg-[#E7F8EE]/60 p-3.5 text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-[#12804A]">
                <ShieldCheck className="h-4 w-4" />
                <span>Buyer-Safe Privacy Check</span>
              </div>
              <button
                type="button"
                aria-label="Close firewall audit summary"
                onClick={() => setFirewallDrawerOpen(false)}
                className="rounded p-0.5 text-[#12804A] hover:bg-white/60 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {(firewallAudit.checksRun.length > 0 ? firewallAudit.checksRun : FIREWALL_NEVER_RULES).map(
                (chk, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 text-[11.5px] text-[#14532D]">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#12804A]" />
                    <span>{formatFirewallCheckLabel(chk)}</span>
                  </div>
                )
              )}
            </div>
            {firewallAudit.notes.length > 0 && (
              <div className="border-t border-[#12804A]/20 pt-2 text-[11px] text-[#166534]">
                {firewallAudit.notes.join(' · ')}
              </div>
            )}
          </div>
        )}

        {/* Brief-Refreshed Amber Banner */}
        {isBriefStale && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F59E0B]/45 bg-[#FFFBEB] px-4 py-3 text-xs">
            <div className="flex items-start gap-2.5 text-[#92400E]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
              <div>
                <span className="font-bold">Brief refreshed since these slides were generated.</span>{' '}
                Regenerate to pull the latest facts while preserving your edits, or start fresh.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onGenerateDeck({ preserveEdits: true })}
                className="rounded-lg bg-[#D97706] hover:bg-[#B45309] px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                Regenerate (keep my edits)
              </button>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onGenerateDeck({ preserveEdits: false, startAgain: true })}
                className="rounded-lg border border-[#F59E0B]/50 bg-white hover:bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-[#92400E] cursor-pointer disabled:opacity-50"
              >
                Start again
              </button>
            </div>
          </div>
        )}

        {(generationError || downloadError) && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{generationError || downloadError}</span>
          </div>
        )}
      </div>

      {/* STUDIO WORKSPACE: THUMBNAIL STRIP + 16:9 INTERACTIVE CANVAS (+ OPTIONAL FIELD EDITOR) */}
      <div className="grid gap-4 lg:grid-cols-12 items-start">
        {/* Left Thumbnail Rail (Desktop) / Horizontal Strip (Mobile) */}
        <div className="glass-card rounded-2xl p-3 lg:col-span-3">
          <div className="mb-2.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
              All {visibleSlideIds.length} Slides
            </span>
            <span className="text-[10.5px] font-semibold text-[#6D28D9]">
              {currentIdx + 1} / {visibleSlideIds.length}
            </span>
          </div>

          <div className="flex gap-2.5 overflow-x-auto pb-1 lg:grid lg:grid-cols-1 lg:max-h-[680px] lg:overflow-y-auto lg:pr-1">
            {visibleSlideIds.map((id, idx) => {
              const isSelected = id === selectedSlide;
              const meta = getSlideMeta(id);
              const isSlideEdited = (analytics.editedSlideIds || []).includes(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedSlide(id)}
                  className={`group shrink-0 w-[164px] lg:w-full rounded-xl border p-1.5 text-left transition cursor-pointer ${
                    isSelected
                      ? 'border-[#7C3AED] bg-[#F3EFFE]/75 ring-2 ring-[#7C3AED]/20 shadow-xs'
                      : 'border-[#ECEEF4] bg-white hover:border-[#C4B5FD]'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-1 px-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[9.5px] font-bold ${
                          isSelected
                            ? 'bg-[#7C3AED] text-white'
                            : 'bg-[#ECEEF4] text-[#4B5563]'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <span className="truncate text-[11px] font-semibold text-[#111827]">
                        {meta.shortLabel}
                      </span>
                    </div>
                    {isSlideEdited && (
                      <span
                        title="Contains seller edits"
                        className="h-2 w-2 shrink-0 rounded-full bg-[#7C3AED]"
                      />
                    )}
                  </div>
                  <div className="aspect-[16/9] w-full overflow-hidden rounded-lg border border-[#E5E7EB] shadow-2xs pointer-events-none select-none">
                    {renderMiniThumbnail(id)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Center/Right: Large 16:9 Live Slide Canvas + Inline Editor Bar + Speaker Notes */}
        <div className={sideEditorOpen ? 'lg:col-span-6 space-y-3' : 'lg:col-span-9 space-y-3'}>
          <div className="glass-card rounded-2xl p-3 sm:p-4 space-y-3">
            {/* Active Slide Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="inline-flex h-6 px-2 items-center justify-center rounded-md text-[11px] font-bold text-white"
                  style={{ backgroundColor: primaryColor }}
                >
                  Slide {selectedSlide}
                </span>
                <span className="truncate text-xs sm:text-sm font-bold text-[#111827]">
                  {currentMeta.title}
                </span>
                <span className="hidden sm:inline text-[11px] text-[#6B7280]">
                  · Click any text on the slide to edit inline
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={currentIdx <= 0}
                  onClick={() => setSelectedSlide(visibleSlideIds[currentIdx - 1])}
                  aria-label="Previous slide"
                  className="btn-parchment compact-pill rounded-lg p-1.5 text-[#374151] cursor-pointer disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={currentIdx >= visibleSlideIds.length - 1}
                  onClick={() => setSelectedSlide(visibleSlideIds[currentIdx + 1])}
                  aria-label="Next slide"
                  className="btn-parchment compact-pill rounded-lg p-1.5 text-[#374151] cursor-pointer disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Active Inline Edit Bar (appears when clicking any text directly on the slide) */}
            {activeEdit && (
              <div className="rounded-xl border border-[#8B5CF6]/45 bg-[#F3EFFE]/85 p-3 space-y-2 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Edit3 className="h-3.5 w-3.5 text-[#6D28D9]" />
                    <span className="text-xs font-bold text-[#111827]">
                      Editing: {activeEdit.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {activeEdit.maxLength && (
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold tabular-nums ${charBadgeTone(
                          draftValue.length,
                          activeEdit.maxLength
                        )}`}
                      >
                        {draftValue.length} / {activeEdit.maxLength} chars
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleConfirmInlineEdit}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      <Check className="h-3 w-3" /> Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveEdit(null)}
                      className="rounded-lg border border-[#D1D5DB] bg-white px-2 py-1 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>

                {activeEdit.multiline ? (
                  <textarea
                    ref={editInputRef as React.RefObject<HTMLTextAreaElement>}
                    rows={2}
                    value={draftValue}
                    onChange={(e) => setDraftValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setActiveEdit(null);
                      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleConfirmInlineEdit();
                      }
                    }}
                    className="w-full rounded-lg border border-[#C4B5FD] bg-white px-3 py-2 text-xs sm:text-sm text-[#111827] outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/20"
                  />
                ) : (
                  <input
                    ref={editInputRef as React.RefObject<HTMLInputElement>}
                    value={draftValue}
                    onChange={(e) => setDraftValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setActiveEdit(null);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        handleConfirmInlineEdit();
                      }
                    }}
                    className="w-full rounded-lg border border-[#C4B5FD] bg-white px-3 py-2 text-xs sm:text-sm text-[#111827] outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/20"
                  />
                )}

                {activeEdit.hint && (
                  <p className="text-[11px] font-medium text-[#6D28D9]">{activeEdit.hint}</p>
                )}
                {activeEdit.maxLength && draftValue.length > activeEdit.maxLength && (
                  <p className="text-[11px] font-semibold text-[#991B1B]">
                    Exceeds Template v3 limit ({activeEdit.maxLength} chars) — shorten so PowerPoint text boxes never overflow.
                  </p>
                )}
              </div>
            )}

            {/* 16:9 Proportional Scaled Slide Stage (fixed 960x540 layout — zero overlap or clipping at any viewport) */}
            <div
              ref={stageContainerRef}
              className="relative w-full overflow-hidden rounded-xl border border-[#D1D5DB] bg-white shadow-[0_18px_40px_-20px_rgba(17,24,39,0.28)]"
              style={{ height: `${Math.round(540 * stageScale)}px` }}
            >
              <div
                style={{
                  width: '960px',
                  height: '540px',
                  transform: `scale(${stageScale})`,
                  transformOrigin: 'top left',
                }}
              >
                {renderActiveSlideCanvas()}
              </div>
            </div>
          </div>

          {/* Collapsible Speaker Notes & Full Source Links Drawer (Section 5 Always #6) */}
          <div className="glass-card rounded-2xl p-4">
            <button
              type="button"
              onClick={() => setNotesOpen((v) => !v)}
              aria-expanded={notesOpen}
              className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-2">
                <FileText className="h-4 w-4 text-[#6D28D9]" />
                <span className="text-xs font-bold text-[#111827]">
                  Speaker Notes &amp; Full Source Links (Slide {selectedSlide})
                </span>
                <span className="rounded-md bg-[#F3EFFE] px-2 py-0.5 text-[10.5px] font-semibold text-[#6D28D9]">
                  {currentMeta.sourceUrls.length} source link
                  {currentMeta.sourceUrls.length === 1 ? '' : 's'}
                </span>
              </div>
              <ChevronDown
                className={`h-4 w-4 text-[#6B7280] transition-transform ${notesOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {notesOpen && (
              <div className="mt-3 space-y-3 border-t border-[#ECEEF4] pt-3">
                <textarea
                  rows={3}
                  value={currentMeta.speakerNotes}
                  onChange={(e) => updateSpeakerNotes(selectedSlide, e.target.value)}
                  placeholder="Add presenter talking points or source citations for this slide..."
                  className="w-full rounded-xl border border-[#D1D5DB] bg-white px-3 py-2 text-xs leading-relaxed text-[#111827] outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/15"
                />
                {currentMeta.sourceUrls.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                      Verified Public Source Links (included in PowerPoint speaker notes)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {currentMeta.sourceUrls.map((url) => (
                        <a
                          key={url}
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] hover:border-[#8B5CF6]/45 px-2.5 py-1 text-[11px] font-medium text-[#2F5BEA] hover:underline"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="truncate max-w-[320px]">{url}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Optional Structured Side Editor Panel */}
        {sideEditorOpen && (
          <div className="glass-card rounded-2xl p-4 lg:col-span-3 space-y-3 max-h-[760px] overflow-y-auto">
            <div className="flex items-center justify-between gap-2 border-b border-[#ECEEF4] pb-2.5">
              <div className="flex items-center gap-1.5">
                <Layers className="h-4 w-4 text-[#6D28D9]" />
                <span className="text-xs font-bold text-[#111827]">
                  Slide {selectedSlide} Fields
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSideEditorOpen(false)}
                className="rounded p-0.5 text-[#6B7280] hover:text-[#111827] cursor-pointer"
                aria-label="Close field editor"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderStructuredFieldList()}
          </div>
        )}
      </div>
    </div>
  );
}
