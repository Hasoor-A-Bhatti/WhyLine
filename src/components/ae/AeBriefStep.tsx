import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Clock,
  Compass,
  Cpu,
  ExternalLink,
  FileText,
  GitBranch,
  Info,
  Layers,
  Loader2,
  MessageSquareQuote,
  MoreHorizontal,
  Presentation,
  Printer,
  RefreshCw,
  SearchX,
  Send,
  ShieldAlert,
  Sparkles,
  Target,
  UserCheck,
  Users,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  AccountRecord,
  BriefKpiTile,
  BriefSourceItem,
  ClaimLabel,
  FrameworkKey,
  SellerProfile,
  SignalItem,
  SourceType,
} from '../../types/whyline';
import {
  AccountLogo,
  ClaimBadge,
  DoNotMentionBadge,
  GlassModal,
  LiquidGlassTrack,
  SourceTypeBadge,
  StatusPill,
  TimingBadge,
} from '../shared/UiPrimitives';
import { OutreachMessageModal } from '../shared/OutreachMessageModal';
import { SignalScoreBadge } from '../shared/SignalScoreBadge';
import { AeSignalsPanel } from './AeSignalsPanel';
import { AccountFastFactsStrip, resolveSafeHqCity } from './AccountFastFactsStrip';
import { BriefHighlightText, sanitizeBriefText, stripHighlightMarkup } from './BriefHighlightText';
import { buildDoNotRaiseMatcher } from '../../utils/doNotRaise';
import { computeAccountSignalScore } from '../../utils/signalScoring';
import { FRAMEWORK_LABELS, mapQualificationToFramework } from '../../services/frameworkMapper';
import { searchPublicSignals } from '../../services/exaService';
import {
  applyLiveBriefToAccount,
  buildBriefFromPublicSignals,
} from '../../services/dealIntelligence/briefBuilder';
import { upsertCrmField } from '../../utils/crmFields';
import {
  ApiConnectionsConfig,
  BriefProgressMeta,
  generateLiveBriefV12,
  hasLiveExa,
  hasLiveLlm,
  hasLiveSalesmotion,
} from '../../services/liveApiClient';

interface AeBriefStepProps {
  account: AccountRecord;
  sellerProfile: SellerProfile;
  /** False when the account is active but outside the top act-now list (matches the Accounts page). */
  isTopActNow?: boolean;
  framework: FrameworkKey;
  customFrameworkName?: string;
  exaApiKey: string;
  connections: ApiConnectionsConfig;
  viewMode?: 'light' | 'full' | 'signals';
  onChangeViewMode?: (mode: 'light' | 'full' | 'signals') => void;
  onUpdateAccount: (updater: (acc: AccountRecord) => AccountRecord) => void;
  onNextStep: () => void;
  isGeneratingSlides?: boolean;
  onOpenMeetingSlides?: (options?: { autoGenerate?: boolean; preserveEdits?: boolean }) => void;
}

/**
 * Removes duplicated statusNote suffix from a stakeholder title (e.g. "Group CISO · In the meeting" + "In the meeting").
 */
function cleanStakeholderTitle(title: string, statusNote?: string): string {
  if (!statusNote) return title;
  const escaped = statusNote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return title.replace(new RegExp(`\\s*[·\\-–—|]\\s*${escaped}\\s*$`, 'i'), '').trim() || title;
}

/**
 * Strips leading "1. " / "2. " numbering when rendering a dedicated numbered badge beside a question.
 */
function stripLeadingNumber(text: string): string {
  return text.replace(/^\s*\d+\.\s+/, '').trim();
}

// ---------------------------------------------------------------------------
// Defensive UI Audits: Dates & Period Mismatch, Do-Not-Raise Consistency,
// Elapsed Target Years, and Unfilled Proof-Point Placeholders
// ---------------------------------------------------------------------------

type ExtendedKpiTile = BriefKpiTile & {
  sourceDate?: string;
  period?: string;
};

function extractReportingYears(text?: string | null): number[] {
  if (!text) return [];
  const years = new Set<number>();
  const fourDigit = text.matchAll(/\b(20\d{2})\b/g);
  for (const m of fourDigit) {
    const y = Number(m[1]);
    if (y >= 2005 && y <= 2040) years.add(y);
  }
  const fySlash = text.matchAll(/\bFY\s*['’]?(\d{2})\s*\/\s*(\d{2})\b/gi);
  for (const m of fySlash) {
    years.add(2000 + Number(m[1]));
    years.add(2000 + Number(m[2]));
  }
  const shortPeriod = text.matchAll(/\b(?:FY|H[12]|Q[1-4])\s*['’]?(\d{2})\b/gi);
  for (const m of shortPeriod) {
    const y = 2000 + Number(m[1]);
    if (y >= 2015 && y <= 2040) years.add(y);
  }
  return Array.from(years);
}

function extractExplicitPeriodLabel(text?: string | null): string | null {
  if (!text) return null;
  const periodMatch = text.match(
    /\b(?:(?:H[12]|Q[1-4])\s*20\d{2}|FY\s*['’]?(?:20)?\d{2}(?:\/\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2})\b/i
  );
  if (periodMatch) return periodMatch[0].replace(/\s+/g, ' ').trim();
  const yearMatch = text.match(/\b(20\d{2})\b/);
  return yearMatch ? yearMatch[1] : null;
}

function isForwardLookingTargetText(text: string): boolean {
  return /\b(?:target|targets|vision|roadmap|plan|plans|guidance|forecast|goal|goals|by\s+20\d{2}|until\s+20\d{2}|through\s+20\d{2}|freeze)\b/i.test(
    text
  );
}

interface KpiTileAuditResult {
  effectiveLabel: ClaimLabel;
  displayDate: string;
  sourceUrl?: string;
  sourceName?: string;
  hasDateMismatch: boolean;
  mismatchNote?: string;
}

function resolveKpiTileAudit(
  tile: ExtendedKpiTile,
  sources: BriefSourceItem[]
): KpiTileAuditResult {
  const combinedText = `${tile.value || ''} ${tile.label || ''} ${tile.sourceName || ''}`;
  const citeMatch = combinedText.match(/\[(\d{1,2})(?:\s*,|\])/);
  let matchedSource: BriefSourceItem | undefined;

  if (citeMatch) {
    const num = Number(citeMatch[1]);
    matchedSource = sources.find((s) => s.number === num);
  }
  if (!matchedSource && tile.sourceUrl) {
    const normUrl = tile.sourceUrl.trim().replace(/\/+$/, '').toLowerCase();
    matchedSource = sources.find(
      (s) => s.url && s.url.trim().replace(/\/+$/, '').toLowerCase() === normUrl
    );
  }
  if (!matchedSource && tile.sourceName) {
    const needle = tile.sourceName.trim().toLowerCase();
    matchedSource = sources.find(
      (s) =>
        s.sourceName.toLowerCase().includes(needle) ||
        needle.includes(s.sourceName.toLowerCase()) ||
        s.title.toLowerCase().includes(needle)
    );
  }

  const rawTilePeriod = (tile.period || '').trim();
  const rawSourceDate = (tile.sourceDate || matchedSource?.publishedDate || '').trim();
  const sourceTitlePeriod = extractExplicitPeriodLabel(matchedSource?.title) || '';
  const displayDate = rawTilePeriod || rawSourceDate || sourceTitlePeriod || '';

  const claimText = `${tile.value || ''} ${tile.label || ''} ${rawTilePeriod}`;
  const claimedYears = extractReportingYears(claimText);
  const sourceTitleYears = extractReportingYears(
    `${matchedSource?.title || ''} ${tile.sourceName || ''}`
  );
  const sourcePublishedYears = extractReportingYears(rawSourceDate);
  const hasExplicitReportingPeriod = /\b(?:H[12]|Q[1-4]|FY)\s*['’]?(?:20)?\d{2}\b/i.test(claimText);

  let hasDateMismatch = false;
  if (claimedYears.length > 0) {
    const maxClaimed = Math.max(...claimedYears);
    if (
      sourceTitleYears.length > 0 &&
      !claimedYears.some((y) => sourceTitleYears.includes(y))
    ) {
      hasDateMismatch = true;
    } else if (
      sourcePublishedYears.length > 0 &&
      maxClaimed > Math.max(...sourcePublishedYears) &&
      (hasExplicitReportingPeriod || !isForwardLookingTargetText(claimText))
    ) {
      hasDateMismatch = true;
    }
  }

  const actualSourceDateRef =
    rawSourceDate ||
    sourceTitlePeriod ||
    (sourceTitleYears.length > 0 ? String(Math.max(...sourceTitleYears)) : '');

  const effectiveLabel: ClaimLabel =
    hasDateMismatch && tile.claimLabel === 'Known' ? 'Hypothesis' : tile.claimLabel;

  return {
    effectiveLabel,
    displayDate,
    sourceUrl: tile.sourceUrl || matchedSource?.url,
    sourceName: tile.sourceName || matchedSource?.sourceName,
    hasDateMismatch,
    mismatchNote: hasDateMismatch
      ? `Period mismatch — source dated ${actualSourceDateRef || 'earlier period'}`
      : undefined,
  };
}

function resolveClaimDateAudit(
  claimText: string,
  claimLabel: ClaimLabel,
  sourceDate?: string,
  sourceName?: string
): { effectiveLabel: ClaimLabel; mismatchNote?: string } {
  if (claimLabel !== 'Known') return { effectiveLabel: claimLabel };
  const hasExplicitReportingPeriod = /\b(?:H[12]|Q[1-4]|FY)\s*['’]?(?:20)?\d{2}\b/i.test(claimText);
  if (!hasExplicitReportingPeriod) return { effectiveLabel: claimLabel };
  const claimedYears = extractReportingYears(claimText);
  const sourceYears = extractReportingYears(`${sourceDate || ''} ${sourceName || ''}`);
  if (
    claimedYears.length > 0 &&
    sourceYears.length > 0 &&
    Math.max(...claimedYears) > Math.max(...sourceYears)
  ) {
    return {
      effectiveLabel: 'Hypothesis',
      mismatchNote: `Period mismatch — source dated ${sourceDate || sourceYears[0]}`,
    };
  }
  return { effectiveLabel: claimLabel };
}


function detectElapsedTargetYear(
  text?: string | null,
  nowYear: number = new Date().getFullYear()
): number | null {
  if (!text) return null;
  const plain = stripHighlightMarkup(text);
  const candidates: number[] = [];

  const targetPrepositionRe =
    /\b(?:by|for|through|until|into|towards?|ahead\s+of|targets?\s+(?:for\s+)?|kpis?\s+(?:for\s+)?|plan\s+(?:for\s+)?|roadmap\s+(?:for\s+)?|strategy\s+(?:for\s+)?|goals?\s+(?:for\s+)?|priorit(?:y|ies)\s+(?:for\s+)?|budget\s+(?:for\s+)?|fy\s*)\s*(202\d)\b/gi;
  for (const m of plain.matchAll(targetPrepositionRe)) {
    const y = Number(m[1]);
    if (y >= 2020 && y < nowYear) candidates.push(y);
  }

  const yearTargetNounRe =
    /\b(202\d)\s+(?:targets?|goals?|kpis?|plan|roadmap|strategy|priorit(?:y|ies)|vision|budget|mandate|commitments?|objectives?|ambition)\b/gi;
  for (const m of plain.matchAll(yearTargetNounRe)) {
    const y = Number(m[1]);
    if (y >= 2020 && y < nowYear) candidates.push(y);
  }

  const shortFyRe = /\bFY\s*['’]?(2\d)\b/gi;
  for (const m of plain.matchAll(shortFyRe)) {
    const y = 2000 + Number(m[1]);
    if (y >= 2020 && y < nowYear) candidates.push(y);
  }

  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

function ElapsedTargetYearPill({ year, dark = false }: { year: number; dark?: boolean }) {
  return (
    <span
      title={`Target year ${year} has already elapsed — ask what replaced it for the next planning cycle`}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-tight ${
        dark
          ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
          : 'border-amber-600/30 bg-amber-50 text-amber-800'
      }`}
    >
      <Clock className="h-2.5 w-2.5 shrink-0" />
      Past target year ({year}) — ask about next plan
    </span>
  );
}

const PROOF_PLACEHOLDER_RE =
  /\[(?:Process|Metric|Outcome|X%|N\s*weeks?|Similar[^\]]*|core\s+platform|specific\s+bottleneck|target\s+workflow|Customer(?:\s+Name)?|Client|Result|Timeframe|Industry|Company|Account|Role|Vendor|Tool|Number|Percent|KPI|Pain|Value|Insert[^\]]*|\.{2,}|_+)\]/i;

function hasUnfilledProofPlaceholders(text?: string | null): boolean {
  if (!text) return true;
  const stripped = sanitizeBriefText(text, { preserveNewlines: true })
    .replace(
      /\s*\[(?:win-\d+(?:\s*,\s*win-\d+)*|dossier|Product\s*Spec|Wins|Profile|Services|Seller\s*Profile|Rep\s*Context|Hypothesis|Assumed|Known|Gap|Unknown)\]/gi,
      ''
    )
    .trim();
  if (!stripped) return true;
  if (PROOF_PLACEHOLDER_RE.test(stripped)) return true;
  // Catch any other bracketed fill-in-the-blank placeholder (excluding numeric [1] / [1, 2] citations and URLs)
  const withoutUrlsAndCitations = stripped
    .replace(/\[https?:\/\/[^\]]+\]/gi, '')
    .replace(/\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/g, '');
  return /\[[A-Za-z%$€£][^\]\n]{0,44}\]/.test(withoutUrlsAndCitations);
}

/**
 * AE / BD Step 1: Flagship Executive Pre-Call Brief (60-Sec Brief + Complete Extended Brief)
 * ----------------------------------------------------------------------------------------------------
 * Opens in Light (60-Sec) view first; Full Brief is 1 click; Persona Do & Do Not is protected.
 * Strictly read-only brief — zero editable form controls inside this view.
 * Zero single % deal health score.
 * Flagged signals marked Do Not Mention and excluded from openers & 60s card.
 * Public primary sources ONLY (0 outreach contacts).
 */
function formatRelationshipStatus(raw?: string | null): string {
  const cleaned = stripHighlightMarkup(raw || '')
    .replace(/\s*\[\d{1,2}\]/g, '')
    // Strip long parenthetical explanations the LLM sometimes stuffs into the short status pill
    .replace(/\s*\([^)]{16,}\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s,;:\-–—]+$/, '')
    .trim();
  if (!cleaned) return 'Relationship status to confirm';
  if (cleaned.length <= 60) return cleaned;
  const cut = cleaned.slice(0, 60);
  const lastBreak = Math.max(cut.lastIndexOf(' · '), cut.lastIndexOf(' — '), cut.lastIndexOf(' '));
  return (lastBreak >= 20 ? cut.slice(0, lastBreak) : cut).replace(/[\s,;:\-–—·]+$/, '').trim();
}

export function AeBriefStep({
  account,
  sellerProfile,
  isTopActNow,
  framework,
  customFrameworkName,
  exaApiKey,
  connections,
  viewMode: controlledViewMode,
  onChangeViewMode,
  onUpdateAccount,
  onNextStep,
  isGeneratingSlides = false,
  onOpenMeetingSlides,
}: AeBriefStepProps) {
  const existingDeck = account.meetingSlides;
  const deckNeedsRegenerate = Boolean(
    existingDeck && existingDeck.briefGeneratedAt !== account.brief.generatedAt
  );
  const slidesCtaLabel = isGeneratingSlides
    ? 'Building slides...'
    : deckNeedsRegenerate
      ? 'Regenerate slides'
      : existingDeck
        ? `Meeting slides (${existingDeck.includeSlide7 && existingDeck.slides.slide7 ? 9 : 8})`
        : 'Generate meeting slides';
  // Behaviour 1: Always opens in 60-Sec Brief (Light) view first
  const [localViewMode, setLocalViewMode] = useState<'light' | 'full' | 'signals'>('light');
  const viewMode = controlledViewMode ?? localViewMode;
  const setViewMode = (mode: 'light' | 'full' | 'signals') => {
    setLocalViewMode(mode);
    onChangeViewMode?.(mode);
  };
  const signalScore = useMemo(
    () => computeAccountSignalScore(account, sellerProfile),
    [account, sellerProfile]
  );
  const [expandedClaims, setExpandedClaims] = useState<Record<string, boolean>>({});
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    account.brief.sections.forEach((sec) => {
      initial[sec.id] = sec.number === 1;
    });
    return initial;
  });
  // Keep 60-Sec Brief truly scannable in 60 seconds: Meeting Script collapsed with preview, Persona protected & open
  const [bridgeOpen, setBridgeOpen] = useState(false);
  const [personaOpen, setPersonaOpen] = useState(true);
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(true);
  const [objectionsOpen, setObjectionsOpen] = useState(true);
  const [alternativesOpen, setAlternativesOpen] = useState(true);
  const [searchedNotFoundOpen, setSearchedNotFoundOpen] = useState(true);
  const [claimsEvidenceOpen, setClaimsEvidenceOpen] = useState(false);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [outreachOpen, setOutreachOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [readingKeyOpen, setReadingKeyOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshStageLabel, setRefreshStageLabel] = useState<string | null>(null);
  const [refreshProgressMeta, setRefreshProgressMeta] = useState<BriefProgressMeta | null>(null);
  const [exaNote, setExaNote] = useState<string | null>(null);
  const [refreshMode, setRefreshMode] = useState<'live' | 'fallback' | null>(null);

  const moreActionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const next: Record<string, boolean> = {};
    account.brief.sections.forEach((sec) => {
      next[sec.id] = sec.number === 1;
    });
    setExpandedSections(next);
    setBridgeOpen(false);
    setPersonaOpen(true);
    setSnapshotOpen(false);
    setPlanOpen(true);
    setObjectionsOpen(true);
    setAlternativesOpen(true);
    setSearchedNotFoundOpen(true);
    setClaimsEvidenceOpen(false);
    setMoreActionsOpen(false);
    setReadingKeyOpen(false);
  }, [account.id]);

  // Close Actions popover on outside click or Escape key
  useEffect(() => {
    if (!moreActionsOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (moreActionsRef.current && !moreActionsRef.current.contains(event.target as Node)) {
        setMoreActionsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreActionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreActionsOpen]);

  const brief = account.brief;
  const llmLive = hasLiveLlm(connections);
  const resolvedCustomName = customFrameworkName || sellerProfile.customFrameworkName;
  const activeFrameworkLabel =
    framework === 'CUSTOM' && resolvedCustomName
      ? resolvedCustomName
      : FRAMEWORK_LABELS[framework];
  const frameworkItems = mapQualificationToFramework(
    account.qualification.letters,
    framework,
    sellerProfile.customFrameworkCriteria
  );
  const flaggedSignals = account.signals.filter((s) => s.doNotMention);
  const safeSignals = account.signals.filter((s) => !s.doNotMention);
  const currentYear = new Date().getFullYear();

  const accountCountry = (account.region || '').trim() || 'your country';
  const safeHqCity = resolveSafeHqCity(account.hqCity, account.region);
  const accountLocationLabel =
    [safeHqCity, account.region].filter((p) => Boolean(p && p.trim())).join(', ') || accountCountry;
  const accountLocationIndustryLine = [accountLocationLabel, account.industry]
    .filter((p) => Boolean(p && p.trim()))
    .join(' · ');

  const intakeGaps =
    brief.intakeGaps && brief.intakeGaps.length > 0
      ? brief.intakeGaps
      : account.repIntake?.skippedFields && account.repIntake.skippedFields.length > 0
        ? account.repIntake.skippedFields
        : [];

  // Numbered Sources Directory (powers clickable inline [1] [2] superscripts across EVERY section)
  const rawBriefSources =
    (brief.sourcesDirectory && brief.sourcesDirectory.length > 0
      ? brief.sourcesDirectory
      : (brief as { sources?: BriefSourceItem[] }).sources) || [];
  const resolvedSources: BriefSourceItem[] =
    rawBriefSources.length > 0
      ? rawBriefSources
      : account.signals
          .filter((s) => Boolean(s.sourceUrl))
          .slice(0, 22)
          .map((s, idx) => ({
            number: idx + 1,
            title: s.title,
            sourceName: s.sourceName,
            sourceType: (s.sourceType || 'Major news') as SourceType,
            publishedDate: s.publishedDate,
            url: s.sourceUrl,
          }));

  // Deterministic Do-Not-Raise consistency matcher (keeps hooks, openers, and questions aligned with Do Not Raise)
  const doNotRaiseMatcher = useMemo(
    () =>
      buildDoNotRaiseMatcher(
        brief.personaDoAndDoNot?.doNotRaise || [],
        flaggedSignals,
        [account.name, sellerProfile.companyName]
      ),
    [brief.personaDoAndDoNot?.doNotRaise, flaggedSignals, account.name, sellerProfile.companyName]
  );

  const safeSignalsForHooks = safeSignals.filter(
    (s) => !doNotRaiseMatcher.matches(`${s.title} ${s.summary}`)
  );

  // "The fact you could not have known" — suppressed if it conflicts with Do Not Raise
  const factCallout: {
    text: string;
    label: ClaimLabel;
    sourceName: string;
    sourceType: SourceType;
    sourceUrl?: string;
  } | null = (() => {
    if (
      brief.factYouCouldNotHaveKnown &&
      !doNotRaiseMatcher.matches(brief.factYouCouldNotHaveKnown.text)
    ) {
      return {
        ...brief.factYouCouldNotHaveKnown,
        label:
          brief.factYouCouldNotHaveKnown.label ||
          (brief.factYouCouldNotHaveKnown.sourceUrl ||
          brief.factYouCouldNotHaveKnown.sourceType === 'Rep context'
            ? 'Known'
            : 'Assumed'),
      };
    }
    if (
      account.installedBaseTiming &&
      !doNotRaiseMatcher.matches(account.installedBaseTiming.basisLine)
    ) {
      return {
        text: account.installedBaseTiming.basisLine,
        label: account.installedBaseTiming.basisLabel || 'Assumed',
        sourceName: account.installedBaseTiming.basisSourceName,
        sourceType: account.installedBaseTiming.basisSourceType,
        sourceUrl: account.installedBaseTiming.basisSourceUrl || undefined,
      };
    }
    const fallbackSig = safeSignalsForHooks[0];
    if (fallbackSig) {
      return {
        text: `${fallbackSig.title} — ${fallbackSig.summary}`,
        label: fallbackSig.label || (fallbackSig.sourceUrl ? 'Known' : 'Assumed'),
        sourceName: fallbackSig.sourceName,
        sourceType: fallbackSig.sourceType || 'Major news',
        sourceUrl: fallbackSig.sourceUrl || undefined,
      };
    }
    return null;
  })();

  // "YOU LEAVE WITH"
  const youLeaveWithText =
    brief.sixtySecondCard.leaveWith ||
    brief.youLeaveWith ||
    `Agreement to a ==focused working session== with the architecture/programme lead and clarity on who owns budget sign-off (${brief.sixtySecondCard.timingActBy}).`;

  // Meeting Bridge (Open with -> ordered questions -> Close) — filtered against Do Not Raise
  const rawBridge = brief.meetingBridge || {
    openWith:
      brief.sayThisThenAskThis[0]?.sayThis ||
      `We saw the public update on ${account.name} (${brief.sixtySecondCard.whyNowSource}) — I wanted to hear how you are approaching it before I say anything about ${sellerProfile.companyName}.`,
    openWithLabel: (brief.sayThisThenAskThis[0]?.label || 'Assumed') as ClaimLabel,
    questions: [
      brief.sayThisThenAskThis[0]?.thenAsk ||
        brief.mappingRows?.[0]?.questionToTest ||
        'Where is the biggest friction today between moving fast and keeping core systems clean?',
      brief.sayThisThenAskThis[1]?.thenAsk ||
        brief.mappingRows?.[1]?.questionToTest ||
        `What are your non-negotiable residency, security, or cost-offset gates in ${accountCountry} before any new initiative?`,
      brief.mappingRows?.[2]?.questionToTest ||
        'If an initial phase proves measurable impact, who besides you needs to co-sign the business case?',
    ],
    questionLabels: ['Known', 'Assumed', 'Hypothesis'] as ClaimLabel[],
    closeWith: `Book the next technical & sponsor alignment date on the calendar (${brief.sixtySecondCard.timingActBy}).`,
  };

  const filteredBridgePairs = (rawBridge.questions || [])
    .map((q, idx) => ({
      question: q,
      label: rawBridge.questionLabels?.[idx],
    }))
    .filter((item) => Boolean(item.question?.trim()) && !doNotRaiseMatcher.matches(item.question));

  const fallbackSafeQuestions = [
    'Where is the biggest friction today between moving fast and keeping core systems clean?',
    `What are your non-negotiable residency, security, or cost-offset gates in ${accountCountry} before any new initiative?`,
    'If an initial phase proves measurable impact, who besides you needs to co-sign the business case?',
  ];

  const resolvedBridge = {
    openWith: doNotRaiseMatcher.matches(rawBridge.openWith)
      ? `We reviewed ${account.name}'s latest public priorities in ${accountCountry} — I wanted to hear how you are approaching them before I say anything about ${sellerProfile.companyName}.`
      : rawBridge.openWith,
    openWithLabel: doNotRaiseMatcher.matches(rawBridge.openWith)
      ? ('Assumed' as ClaimLabel)
      : rawBridge.openWithLabel,
    questions:
      filteredBridgePairs.length > 0
        ? filteredBridgePairs.map((p) => p.question)
        : fallbackSafeQuestions,
    questionLabels:
      filteredBridgePairs.length > 0
        ? filteredBridgePairs.map((p) => p.label || ('Hypothesis' as ClaimLabel))
        : (['Assumed', 'Assumed', 'Hypothesis'] as ClaimLabel[]),
    closeWith: rawBridge.closeWith,
  };

  const filteredRapportHooks = (brief.rapportHooks || []).filter(
    (hook) => !doNotRaiseMatcher.matches(hook.text)
  );

  // Real WhyLine 4-Quadrant 60-Second Brief content (honest labels + Do-Not-Raise guarded)
  const sixtyWho =
    brief.sixtySecondCard.who ||
    `${account.meetingPersona}${account.repIntake?.attendees ? ` (${account.repIntake.attendees})` : ''} at ${account.name}. ${brief.sixtySecondCard.stakeholderFocus}`;
  const sixtyWhoLabel: ClaimLabel =
    brief.sixtySecondCard.whoLabel || (account.repIntake?.attendees ? 'Known' : 'Assumed');

  const rawSixtyYourView =
    brief.sixtySecondCard.yourView ||
    `${brief.sixtySecondCard.whyNow} ${brief.sixtySecondCard.commercialAngle}`;
  const sixtyYourView = (() => {
    if (!doNotRaiseMatcher.matches(rawSixtyYourView)) return rawSixtyYourView;
    const stripped = doNotRaiseMatcher.stripMatchingSentences(rawSixtyYourView);
    if (stripped) return stripped;
    const safeWhyNow = doNotRaiseMatcher.matches(brief.sixtySecondCard.whyNow)
      ? ''
      : brief.sixtySecondCard.whyNow;
    const safeAngle = doNotRaiseMatcher.matches(brief.sixtySecondCard.commercialAngle)
      ? ''
      : brief.sixtySecondCard.commercialAngle;
    return (
      [safeWhyNow, safeAngle].filter(Boolean).join(' ') ||
      `${account.name} is prioritising measurable operational and compliance progress in ${accountCountry}.`
    );
  })();

  const rawSixtyAskThem =
    brief.sixtySecondCard.askThem ||
    `"${resolvedBridge.questions[0] || 'Where is the hardest operational bottleneck today?'}"`;
  const sixtyAskThem = doNotRaiseMatcher.matches(rawSixtyAskThem)
    ? `"${resolvedBridge.questions[0] || 'Where is the hardest operational bottleneck today?'}"`
    : rawSixtyAskThem;

  const sixtyGoldenRule =
    brief.sixtySecondCard.goldenRule ||
    `Never present ${sellerProfile.companyName} as ==one more tool==. Anchor every point on what it lets ${account.name} ==simplify, retire, or accelerate== before ${brief.sixtySecondCard.timingActBy}.`;
  const dealTypeSummary =
    brief.sixtySecondCard.dealTypeSummary ||
    (account.repIntake?.dealType === 'renewal'
      ? 'Renewal · confirm expansion scope'
      : account.repIntake?.dealType === 'add_on'
        ? 'Expansion / add-on · sit alongside'
        : `${account.timingVerdict}`);
  const disclaimerText = sanitizeBriefText(
    brief.disclaimerNote ||
      `Built from public sources on ${brief.generatedAt}. Meeting date, place, and length are assumed until you confirm them. ${account.name} has not reviewed this brief.`
  );

  const personDisplayName =
    brief.personProfile?.name ||
    account.repIntake?.attendees ||
    brief.personaDoAndDoNot.personaTitle;

  const isRoleTitleFallback = (() => {
    const clean = (personDisplayName || '').trim().toLowerCase();
    if (!clean) return true;
    if (clean === (account.meetingPersona || '').trim().toLowerCase()) return true;
    return /^(group\s+)?(chief\s+|c[ietfo]o\b|ciso\b|cdo\b|cio\b|cto\b|cfo\b|ceo\b|vp\b|svp\b|evp\b|vice\s+president\b|head\s+of\b|director\s+of\b|senior\s+|executive\s+|target\s+|unconfirmed\b|unknown\b)/i.test(
      clean
    );
  })();

  const personMatchType: 'confirmed' | 'suggested' | 'role_fallback' = isRoleTitleFallback
    ? 'role_fallback'
    : brief.personProfile?.matchType === 'suggested' ||
        (!brief.personProfile?.matchType && !account.repIntake?.attendees?.trim())
      ? 'suggested'
      : 'confirmed';

  const personFirstName =
    personMatchType === 'role_fallback'
      ? /^the\s+/i.test(personDisplayName)
        ? personDisplayName
        : `the ${personDisplayName}`
      : (() => {
          const rawName = (brief.personProfile?.name || account.repIntake?.attendees || '').trim();
          const cleaned = rawName.replace(/^(?:Dr|Eng|Mr|Ms|Mrs|Prof|Sheikh)\.?\s+/i, '').trim();
          const firstToken = cleaned.split(/\s+/)[0] || '';
          const honorific = rawName.match(/^(Dr\.?|Eng\.?|Prof\.?|Sheikh)\s+/i)?.[1];
          if (honorific && firstToken) return `${honorific.replace(/\.$/, '')}. ${firstToken}`;
          return firstToken || account.meetingPersona;
        })();

  const personRoleSubtitle =
    brief.personProfile?.roleSubtitle ||
    `${account.meetingPersona}, ${account.name}${safeHqCity ? ` · ${safeHqCity}` : account.region ? ` · ${account.region}` : ''}`;

  const resolvedHeaderRole = (() => {
    const raw = (brief.personProfile?.roleSubtitle || '').trim();
    if (!raw) return account.meetingPersona;
    const primary = raw.split(/\s*[·|]\s*/)[0].split(/,\s*/)[0].trim();
    return primary && primary.length >= 3 && primary.length <= 72 ? primary : account.meetingPersona;
  })();

  const headerMeetingLabel =
    personMatchType !== 'role_fallback' &&
    personDisplayName &&
    personDisplayName.toLowerCase() !== resolvedHeaderRole.toLowerCase()
      ? `${personDisplayName}, ${resolvedHeaderRole}`
      : resolvedHeaderRole;

  // Meeting Objectives (with jump links mapped cleanly to sections 01..08, Do-Not-Raise guarded)
  const rawObjectives =
    brief.meetingObjectives && brief.meetingObjectives.length > 0
      ? brief.meetingObjectives
      : [
          {
            title: 'Build rapport and trust',
            detail: `Show you did your homework on ==${account.name}== and ==${personDisplayName}==. Ask about their priorities before mentioning ${sellerProfile.companyName}, and listen more than you talk.`,
            label: 'Seller says' as ClaimLabel,
            jumpTarget: 'brief-m3',
            jumpLabel: 'Who they are →',
          },
          {
            title: 'Bring a point of view',
            detail: `Put it to them as a view to correct: ${sixtyYourView}`,
            label: 'Hypothesis' as ClaimLabel,
            jumpTarget: 'brief-m6',
            jumpLabel: 'How we got there →',
          },
          {
            title: 'Show you have done it before',
            detail: `Bring ==one 60-second peer story== with a concrete result, then earn the next working session.`,
            label: 'Seller says' as ClaimLabel,
            jumpTarget: 'brief-m1-proof',
            jumpLabel: 'Your proof point →',
          },
        ];

  const resolvedObjectives = rawObjectives.map((obj) => {
    if (!doNotRaiseMatcher.matches(obj.detail)) return obj;
    const stripped = doNotRaiseMatcher.stripMatchingSentences(obj.detail);
    return {
      ...obj,
      detail:
        stripped ||
        `Anchor on ==${account.name}=='s active public priorities in ${accountCountry} and let ${personFirstName} steer the conversation.`,
    };
  });

  const qualifyWithItems = [
    ...frameworkItems.filter((item) => item.status !== 'Confirmed'),
    ...frameworkItems.filter((item) => item.status === 'Confirmed'),
  ]
    .slice(0, 3)
    .map((item) =>
      doNotRaiseMatcher.matches(item.closingQuestion)
        ? {
            ...item,
            closingQuestion:
              resolvedBridge.questions[0] ||
              'What criteria matter most before committing to a focused pilot?',
          }
        : item
    );

  const safePointOfViewTestQuestion =
    brief.pointOfView?.testQuestion && !doNotRaiseMatcher.matches(brief.pointOfView.testQuestion)
      ? brief.pointOfView.testQuestion
      : resolvedBridge.questions[0] || '';

  const toggleClaimDetail = (id: string) => {
    setExpandedClaims((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleRefreshWithExa = async () => {
    setRefreshing(true);
    setExaNote(null);
    setRefreshMode(null);
    try {
      const effectiveConnections: ApiConnectionsConfig =
        !connections.exaApiKey.trim() && exaApiKey.trim()
          ? { ...connections, exaApiKey: exaApiKey.trim() }
          : connections;

      if (
        exaApiKey.trim() ||
        hasLiveExa(effectiveConnections) ||
        hasLiveSalesmotion(effectiveConnections) ||
        hasLiveLlm(effectiveConnections)
      ) {
        setRefreshStageLabel('Stage 1/5 (12%)');
        setRefreshProgressMeta({
          step: 1,
          totalSteps: 5,
          percent: 12,
          title: 'Stage 1 of 5 · Deep Primary-Source Research',
          detail: `Scanning financials, tech estate, executive bios, verbatim quotes & partner signals for ${account.name}...`,
        });
        const liveRes = await generateLiveBriefV12(effectiveConnections, {
          account,
          sellerProfile,
          researchDepth: 'deep',
          onProgress: (_stage, _detail, meta) => {
            if (meta) {
              setRefreshProgressMeta(meta);
              setRefreshStageLabel(`Stage ${meta.step}/${meta.totalSteps} (${meta.percent}%)`);
            }
          },
        });
        if (liveRes?.brief) {
          const hasExistingRichBrief = Boolean(
            account.brief.liveExaEnriched || (account.brief.sourcesDirectory?.length || 0) >= 5
          );
          if (liveRes.mode !== 'live' && hasExistingRichBrief) {
            setRefreshMode('fallback');
            setExaNote(
              'Live AI synthesis was temporarily busy — kept your existing verified Full Brief intact so nothing was overwritten. Please retry in a moment.'
            );
            return;
          }
          onUpdateAccount((acc) => {
            const hydrated = applyLiveBriefToAccount(
              acc,
              liveRes.brief,
              liveRes.signals,
              sellerProfile.companyName
            );
            return {
              ...hydrated,
              crmFields: upsertCrmField(
                hydrated.crmFields,
                hydrated.id,
                'brief_summary',
                stripHighlightMarkup(hydrated.brief.sixtySecondCard.whyNow)
              ),
            };
          });
          setRefreshMode(liveRes.mode === 'live' ? 'live' : 'fallback');
          setExaNote(liveRes.note);
          return;
        }
      }

      const res = await searchPublicSignals(account.name, account.domain, exaApiKey);
      const mergedSignals = [...res.signals, ...account.signals.filter((s) => s.origin !== 'public_exa')];
      const rebuilt = buildBriefFromPublicSignals(
        account.id,
        account.name,
        account.domain,
        account.meetingPersona,
        mergedSignals,
        res.mode === 'live_exa',
        account.brief,
        account.repIntake
      );
      onUpdateAccount((acc) => ({
        ...acc,
        signals: mergedSignals,
        brief: rebuilt,
        crmFields: upsertCrmField(
          acc.crmFields,
          acc.id,
          'brief_summary',
          stripHighlightMarkup(rebuilt.sixtySecondCard.whyNow)
        ),
      }));
      setRefreshMode(res.mode === 'live_exa' ? 'live' : 'fallback');
      setExaNote(res.note);
    } catch (err) {
      setRefreshMode('fallback');
      setExaNote(err instanceof Error ? err.message : 'Unable to refresh signals from Deep Search.');
    } finally {
      setRefreshing(false);
      setRefreshStageLabel(null);
      setRefreshProgressMeta(null);
    }
  };

  const allSectionsExpanded =
    brief.sections.length > 0 && brief.sections.every((sec) => Boolean(expandedSections[sec.id]));

  const toggleSection = (sectionId: string) => {
    setExpandedSections((prev) => ({ ...prev, [sectionId]: !prev[sectionId] }));
  };

  const handleToggleAllSections = () => {
    const nextVal = !allSectionsExpanded;
    const nextMap: Record<string, boolean> = {};
    brief.sections.forEach((sec) => {
      nextMap[sec.id] = nextVal;
    });
    setExpandedSections(nextMap);
    setPlanOpen(nextVal);
    setObjectionsOpen(nextVal);
    setAlternativesOpen(nextVal);
    setSearchedNotFoundOpen(nextVal);
    setClaimsEvidenceOpen(nextVal);
  };

  const resolveObjectiveJumpTarget = (target: string, label?: string): string => {
    const lower = (label || '').toLowerCase();
    if (target === 'brief-m1-proof' || lower.includes('proof')) return 'brief-m1-proof';
    if (lower.includes('who he') || lower.includes('who she') || lower.includes('who they') || lower.includes('person')) {
      return 'brief-m3';
    }
    if (lower.includes('how we got there') || lower.includes('point of view') || lower.includes('pov')) {
      return 'brief-m6';
    }
    if (lower.includes('who decides') || lower.includes('committee') || lower.includes('stakeholder')) {
      return 'brief-m7';
    }
    if (lower.includes('this year') || lower.includes('timeline')) return 'brief-m4';
    if (lower.includes('account') || lower.includes('tech')) return 'brief-m5';
    return target;
  };

  const briefRootRef = useRef<HTMLDivElement | null>(null);
  const stickyNavRef = useRef<HTMLDivElement | null>(null);
  const [activeSectionId, setActiveSectionId] = useState<string>('brief-m1');
  const [showScrollTop, setShowScrollTop] = useState<boolean>(false);

  const FULL_BRIEF_SECTION_IDS = useMemo(
    () => [
      'brief-m1',
      'brief-m2',
      'brief-m3',
      'brief-m4',
      'brief-m5',
      'brief-m6',
      'brief-m7',
      'brief-m8',
      'brief-sources',
    ],
    []
  );

  const getScrollParent = (): HTMLElement | null => {
    let node: HTMLElement | null = briefRootRef.current?.parentElement || null;
    while (node) {
      const style = window.getComputedStyle(node);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        node.scrollHeight > node.clientHeight + 4
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  };

  useEffect(() => {
    const scrollParent = getScrollParent();
    const target: HTMLElement | Window = scrollParent || window;

    const handleScroll = () => {
      const scrollTop = scrollParent ? scrollParent.scrollTop : window.scrollY;
      setShowScrollTop(scrollTop > 220);

      if (viewMode !== 'full') return;
      const containerTop = scrollParent ? scrollParent.getBoundingClientRect().top : 0;
      const stickyOffset = (stickyNavRef.current?.offsetHeight || 96) + 28;
      let current = FULL_BRIEF_SECTION_IDS[0];
      for (const id of FULL_BRIEF_SECTION_IDS) {
        const el = document.getElementById(id);
        if (!el) continue;
        const relTop = el.getBoundingClientRect().top - containerTop;
        if (relTop <= stickyOffset) {
          current = id;
        }
      }
      setActiveSectionId(current);
    };

    handleScroll();
    target.addEventListener('scroll', handleScroll, { passive: true });
    return () => target.removeEventListener('scroll', handleScroll);
  }, [viewMode, account.id, FULL_BRIEF_SECTION_IDS]);

  const handleScrollToTop = () => {
    const scrollParent = getScrollParent();
    if (scrollParent) {
      scrollParent.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setActiveSectionId('brief-m1');
  };

  const handleJumpToAnchor = (anchorId: string) => {
    if (viewMode !== 'full') {
      setViewMode('full');
    }
    if (anchorId === 'brief-evidence-sections') {
      setClaimsEvidenceOpen(true);
    }
    if (FULL_BRIEF_SECTION_IDS.includes(anchorId)) {
      setActiveSectionId(anchorId);
    }
    setTimeout(() => {
      const el = document.getElementById(anchorId);
      if (!el) return;
      const scrollParent = getScrollParent();
      const stickyOffset = (stickyNavRef.current?.offsetHeight || 96) + 20;
      if (scrollParent) {
        const parentRect = scrollParent.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const targetTop = Math.max(0, scrollParent.scrollTop + (elRect.top - parentRect.top) - stickyOffset);
        scrollParent.scrollTo({ top: targetTop, behavior: 'smooth' });
      } else {
        const targetTop = Math.max(0, window.scrollY + el.getBoundingClientRect().top - stickyOffset);
        window.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
    }, 80);
  };

  // Export clean Extended Full PDF without duplicating raw categorized evidence claims
  const handleExportPdf = (mode: 'short' | 'full') => {
    if (mode === 'full') {
      setPlanOpen(true);
      setObjectionsOpen(true);
      setAlternativesOpen(true);
      setSearchedNotFoundOpen(true);
      setClaimsEvidenceOpen(false);
      if (viewMode !== 'full') {
        setViewMode('full');
      }
      setTimeout(() => window.print(), 220);
    } else if (viewMode !== 'light') {
      setViewMode('light');
      setTimeout(() => window.print(), 200);
    } else {
      window.print();
    }
  };

  const personMonogram =
    personDisplayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'EX';

  const exaModeBadge =
    brief.exaResearchMode === 'deep'
      ? 'Deep Search'
      : brief.exaResearchMode === 'deep-lite'
        ? 'Deep Search Lite'
        : brief.liveExaEnriched
          ? 'Deep Search'
          : null;

  // Editorial section header helper (matches PDF numbered `01`..`08` crisp gold hairline dividers)
  const renderSectionHeader = (
    num: string,
    title: string,
    subtitle?: React.ReactNode,
    rightSlot?: React.ReactNode
  ) => (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#8B5CF6]/30 pb-3.5">
      <div className="min-w-0 flex-1">
        <h3 className="font-display flex items-baseline gap-2.5 text-xl sm:text-[23px] font-bold tracking-tight text-[#111827]">
          <span className="text-[12px] font-bold tracking-[0.16em] text-[#6D28D9] tabular-nums shrink-0">
            {num}
          </span>
          <span className="break-words">{title}</span>
        </h3>
        {subtitle && (
          <div className="mt-1.5 text-[13px] leading-[1.62] text-[#4B5563]">{subtitle}</div>
        )}
      </div>
      {rightSlot && <div className="shrink-0">{rightSlot}</div>}
    </div>
  );

  // Reusable: Audited KPI Tiles Grid (every number carries its own source period/date + blocks Known on date mismatch)
  const renderKpiTilesGrid = (tiles: BriefKpiTile[], variant: 'compact' | 'full') => (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map((tile, idx) => {
        const audit = resolveKpiTileAudit(tile as ExtendedKpiTile, resolvedSources);
        return (
          <div
            key={idx}
            className={`${
              variant === 'full' ? 'print-avoid-break p-4' : 'p-3.5'
            } rounded-xl border ${
              audit.hasDateMismatch
                ? 'border-amber-500/45 bg-amber-50/35'
                : 'border-[#E9E3FC] bg-[#F8F9FC]'
            } space-y-1.5`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-1.5">
              <div className="font-display text-xl font-bold text-[#111827] tabular-nums">
                {sanitizeBriefText(tile.value)}
              </div>
              {audit.displayDate && (
                <span
                  title={
                    audit.sourceName
                      ? `Source period / date from ${audit.sourceName}`
                      : 'Source period / date'
                  }
                  className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                    audit.hasDateMismatch
                      ? 'border-amber-500/40 bg-amber-100/70 text-amber-900'
                      : 'border-[#E9E3FC] bg-white text-[#6D28D9]'
                  }`}
                >
                  {audit.displayDate}
                </span>
              )}
            </div>
            <div
              className={`${
                variant === 'full' ? 'text-[12.5px]' : 'text-[12px]'
              } leading-snug text-[#4A4640]`}
            >
              {sanitizeBriefText(tile.label)}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <ClaimBadge label={audit.effectiveLabel} />
              {audit.sourceName &&
                (audit.sourceUrl ? (
                  <a
                    href={audit.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-[#6D28D9] hover:underline truncate max-w-full"
                    title={audit.sourceName}
                  >
                    <span className="truncate">{audit.sourceName}</span>
                    <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                  </a>
                ) : (
                  <span className="text-[10.5px] text-[#6B7280] truncate">{audit.sourceName}</span>
                ))}
            </div>
            {audit.hasDateMismatch && audit.mismatchNote && (
              <div className="flex items-start gap-1 rounded-md border border-amber-500/35 bg-amber-50 px-2 py-1 text-[10.5px] font-medium leading-snug text-amber-900">
                <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" />
                <span>{audit.mismatchNote}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  // Reusable: Dark Obsidian 4-Quadrant "THE BRIEF IN 60 SECONDS" Card (rendered in BOTH Light & Full)
  const renderSixtySecondObsidianCard = (showFullLink: boolean) => {
    const viewElapsedYear = detectElapsedTargetYear(sixtyYourView, currentYear);
    const askElapsedYear = detectElapsedTargetYear(sixtyAskThem, currentYear);
    return (
      <div className="claret-velvet-hero print-avoid-break rounded-2xl p-5 sm:p-7 text-[#F8F9FC]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="eyebrow-rule !text-[#C4B5FD]">The Brief in 60 Seconds</span>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#A1A1AA]">
            {brief.sixtySecondCard.whyNowSourceUrl ? (
              <a
                href={brief.sixtySecondCard.whyNowSourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#C4B5FD] hover:underline"
              >
                {(() => {
                  // Show the publisher, not a generated label such as "Earnings Report / Job Advert"
                  try {
                    return new URL(brief.sixtySecondCard.whyNowSourceUrl).hostname.replace(/^www\./, '');
                  } catch {
                    return sanitizeBriefText(brief.sixtySecondCard.whyNowSource);
                  }
                })()}
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <span>{sanitizeBriefText(brief.sixtySecondCard.whyNowSource)}</span>
            )}
          </div>
        </div>

        {/* 2×2 Real WhyLine 60-Second Executive Grid: WHO · YOUR VIEW · ASK THEM · LEAVE WITH */}
        <div className="mt-4 grid gap-3.5 md:grid-cols-2">
          <div className="rounded-xl border border-white/12 bg-white/[0.045] p-4 sm:p-5 backdrop-blur-sm space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C4B5FD]">Who</span>
              <ClaimBadge label={sixtyWhoLabel} />
            </div>
            <BriefHighlightText
              text={sixtyWho}
              dark
              multiline
              sources={resolvedSources}
              className="text-[13.5px] sm:text-sm text-[#F8F9FC]"
            />
          </div>

          <div className="rounded-xl border border-white/12 bg-white/[0.045] p-4 sm:p-5 backdrop-blur-sm space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C4B5FD]">Your View</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {viewElapsedYear && <ElapsedTargetYearPill year={viewElapsedYear} dark />}
                <ClaimBadge label="Hypothesis" />
              </div>
            </div>
            <BriefHighlightText
              text={sixtyYourView}
              dark
              multiline
              sources={resolvedSources}
              className="text-[13.5px] sm:text-sm text-[#F8F9FC]"
            />
          </div>

          <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#8B5CF6]/[0.08] p-4 sm:p-5 backdrop-blur-sm space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C4B5FD]">Ask Them</span>
              <div className="flex items-center gap-1.5">
                {askElapsedYear && <ElapsedTargetYearPill year={askElapsedYear} dark />}
                <MessageSquareQuote className="h-3.5 w-3.5 text-[#C4B5FD]" />
              </div>
            </div>
            <BriefHighlightText
              text={sixtyAskThem}
              dark
              multiline
              sources={resolvedSources}
              className="font-display text-[14.5px] sm:text-[15.5px] font-medium text-[#F8F9FC]"
            />
          </div>

          <div className="rounded-xl border border-white/12 bg-white/[0.045] p-4 sm:p-5 backdrop-blur-sm space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C4B5FD]">Leave With</span>
              <Target className="h-3.5 w-3.5 text-[#C4B5FD]" />
            </div>
            <BriefHighlightText
              text={youLeaveWithText}
              dark
              multiline
              sources={resolvedSources}
              className="text-[13.5px] sm:text-sm text-[#F8F9FC]"
            />
          </div>
        </div>

        {/* Bottom Tactical Golden Rule Strip */}
        <div className="mt-4 flex flex-col gap-2.5 rounded-xl border border-[#8B5CF6]/35 bg-black/35 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs sm:text-[13px] leading-[1.68] text-[#ECEEF4]">
            <BriefHighlightText text={sixtyGoldenRule} dark sources={resolvedSources} />
          </p>
          {showFullLink && (
            <button
              type="button"
              onClick={() => setViewMode('full')}
              className="no-print shrink-0 inline-flex items-center gap-1 text-[11.5px] font-bold text-[#C4B5FD] hover:text-white cursor-pointer"
            >
              Read Extended Brief <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  // Reusable: 01 Your objective for this meeting + YOU LEAVE WITH + The Fact You Could Not Have Known
  const renderObjectivesCard = (withAnchorId: boolean) => (
    <section
      id={withAnchorId ? 'brief-m1' : undefined}
      className="glass-card print-avoid-break scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-5"
    >
      {renderSectionHeader(
        '01',
        'Your objective for this meeting',
        <>
          First meeting with <strong className="text-[#111827]">{personFirstName}</strong>. You are
          not here to sell in meeting one. You are here to{' '}
          <strong className="text-[#111827]">earn a second meeting</strong>.
        </>
      )}

      <div className="space-y-3">
        {resolvedObjectives.map((obj, idx) => (
          <div
            key={idx}
            className="flex items-start gap-3.5 rounded-xl border border-[#ECEEF4] bg-[#F3EFFE] px-4 py-3.5"
          >
            <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#8B5CF6]/55 bg-[#111827] text-xs font-bold text-[#C4B5FD]">
              {idx + 1}
            </span>
            <div className="min-w-0 flex-1 text-[13px] sm:text-[14px] leading-[1.68] text-[#272438]">
              <strong className="text-[#111827]">{obj.title}.</strong>{' '}
              <BriefHighlightText text={obj.detail} sources={resolvedSources} />
              {obj.label && (
                <span className="ml-2 inline-flex align-middle">
                  <ClaimBadge label={obj.label} />
                </span>
              )}
              {obj.jumpTarget && obj.jumpLabel && (
                <button
                  type="button"
                  onClick={() =>
                    handleJumpToAnchor(resolveObjectiveJumpTarget(obj.jumpTarget!, obj.jumpLabel))
                  }
                  className="no-print ml-2 inline-flex items-center text-[12px] font-bold text-[#6D28D9] hover:text-[#111827] hover:underline cursor-pointer"
                >
                  {obj.jumpLabel}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* PDF-style Left-Label YOU LEAVE WITH Box */}
      <div className="grid gap-2 sm:grid-cols-[140px_1fr] sm:items-baseline rounded-xl border border-[#12804A]/22 bg-[#EEF6F2] px-4 py-3.5">
        <div className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#12804A]">
          You Leave With
        </div>
        <BriefHighlightText
          text={youLeaveWithText}
          multiline
          sources={resolvedSources}
          className="text-[13px] sm:text-[14px] text-[#14392B]"
        />
      </div>

      {/* 18K Champagne Gold Callout: The Fact You Could Not Have Known (E6) */}
      {factCallout && (
        <div className="glass-tint-violet rounded-xl border-[#8B5CF6]/45 p-4 sm:p-5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#6D28D9]">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                The Fact You Could Not Have Known
              </span>
              <ClaimBadge label={factCallout.label} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 text-[11px]">
              {factCallout.sourceUrl ? (
                <a
                  href={factCallout.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-w-0 max-w-full items-center gap-1 font-semibold text-[#6D28D9] hover:text-[#111827] hover:underline break-words"
                >
                  <span className="break-words">{factCallout.sourceName}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : (
                <span className="min-w-0 break-words font-semibold text-[#6D28D9]">
                  {factCallout.sourceName}
                </span>
              )}
              <SourceTypeBadge sourceType={factCallout.sourceType} />
            </div>
          </div>
          <BriefHighlightText
            text={factCallout.text}
            multiline
            sources={resolvedSources}
            className="font-display text-[15px] sm:text-[16.5px] font-medium text-[#111827]"
          />
        </div>
      )}
    </section>
  );

  // Reusable: How to Treat Them (Do / Do Not / Before You Go In: Verify / Do Not Raise) — rendered in BOTH Light & Full
  const renderHowToTreatThemGrid = (includeQualifyWith: boolean) => (
    <div className="space-y-3.5">
      <div className={`grid gap-3.5 ${includeQualifyWith ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
        {/* DO */}
        <div className="min-w-0 rounded-xl border border-[#12804A]/25 bg-[#EFF7F3] p-4 sm:p-5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.15em] text-[#12804A]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#19674B]" /> Do
          </div>
          <ul className="mt-3 space-y-2 text-[13px] leading-[1.64] text-[#14392B]">
            {brief.personaDoAndDoNot.dos.map((d, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#12804A]" />
                <span className="min-w-0 break-words">
                  <BriefHighlightText text={d} sources={resolvedSources} />
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* DO NOT */}
        <div className="min-w-0 rounded-xl border border-[#8C2434]/22 bg-[#FDF3F4] p-4 sm:p-5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.15em] text-[#8C2434]">
            <XCircle className="h-4 w-4 shrink-0 text-[#8C2434]" /> Do Not
          </div>
          <ul className="mt-3 space-y-2 text-[13px] leading-[1.64] text-[#5C1A25]">
            {brief.personaDoAndDoNot.doNots.map((d, i) => (
              <li key={i} className="flex items-start gap-2.5">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8C2434]" />
                <span className="min-w-0 break-words">
                  <BriefHighlightText text={d} sources={resolvedSources} />
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* QUALIFY WITH (Light View only — connects directly to Deal Framework) */}
        {includeQualifyWith && (
          <div className="glass-tint-violet min-w-0 rounded-xl border-[#8B5CF6]/35 p-4 sm:p-5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
              <Target className="h-4 w-4 shrink-0 text-[#7C3AED]" /> Qualify With
            </div>
            <div className="mt-3 space-y-2.5">
              {qualifyWithItems.map((item) => {
                const elapsedYear = detectElapsedTargetYear(item.closingQuestion, currentYear);
                return (
                  <div
                    key={item.displayCode + item.displayName}
                    className="rounded-lg border border-[#8B5CF6]/30 bg-[#F8F9FC]/95 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-bold text-[#111827] break-words">
                        {item.displayCode} · {item.displayName}
                      </span>
                      <StatusPill status={item.status} compact />
                    </div>
                    <p className="text-[12px] leading-[1.58] text-[#4B5563] break-words">
                      &ldquo;{sanitizeBriefText(item.closingQuestion)}&rdquo;
                    </p>
                    {elapsedYear && <ElapsedTargetYearPill year={elapsedYear} />}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Before You Go In: Verify + Do Not Raise (PDF Page 6) */}
      {(brief.personaDoAndDoNot.beforeYouGoInVerify?.length ||
        brief.personaDoAndDoNot.doNotRaise?.length) && (
        <div className="grid gap-3.5 md:grid-cols-2">
          {brief.personaDoAndDoNot.beforeYouGoInVerify &&
            brief.personaDoAndDoNot.beforeYouGoInVerify.length > 0 && (
              <div className="rounded-xl border border-[#8B5CF6]/40 bg-[#F3EFFE] p-4 sm:p-5">
                <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                  Before You Go In: Verify
                </div>
                <ul className="mt-2.5 space-y-1.5 text-[13px] leading-[1.64] text-[#272438]">
                  {brief.personaDoAndDoNot.beforeYouGoInVerify.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8B5CF6]" />
                      <span className="min-w-0 break-words">
                        <BriefHighlightText text={item} sources={resolvedSources} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          {brief.personaDoAndDoNot.doNotRaise &&
            brief.personaDoAndDoNot.doNotRaise.length > 0 && (
              <div className="rounded-xl border border-[#8C2434]/22 bg-[#FDF3F4] p-4 sm:p-5">
                <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#8C2434]">
                  Do Not Raise
                </div>
                <ul className="mt-2.5 space-y-1.5 text-[13px] leading-[1.64] text-[#5C1A25]">
                  {brief.personaDoAndDoNot.doNotRaise.map((item, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8C2434]" />
                      <span className="min-w-0 break-words">
                        <BriefHighlightText text={item} sources={resolvedSources} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
        </div>
      )}
    </div>
  );

  // Reusable: Compact Light-View Meeting Script (`OPEN WITH` → `THEN ASK` → `CLOSE WITH`)
  const renderLightMeetingScriptBody = () => (
    <div className="space-y-3.5">
      <div className="rounded-xl border border-[#12804A]/20 bg-[#F3EFFE] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#12804A]">
            Open With
          </span>
          {resolvedBridge.openWithLabel && <ClaimBadge label={resolvedBridge.openWithLabel} />}
        </div>
        <p className="mt-1.5 text-[14px] font-semibold leading-[1.68] text-[#111827] break-words">
          &ldquo;<BriefHighlightText text={resolvedBridge.openWith} sources={resolvedSources} />&rdquo;
        </p>
      </div>

      <div className="space-y-2">
        <div className="px-1 text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#19674B]">
          Then Ask (In Order)
        </div>
        {resolvedBridge.questions.slice(0, 5).map((q, idx) => {
          const elapsedYear = detectElapsedTargetYear(q, currentYear);
          return (
            <div
              key={idx}
              className="flex items-start gap-3 rounded-xl border border-[#12804A]/18 bg-[#F3EFFE] px-3.5 py-3"
            >
              <span className="compact-pill mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[#8B5CF6]/35 bg-[#191626] text-[11px] font-bold text-[#C4B5FD]">
                {idx + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-[13px] sm:text-[13.5px] font-medium leading-[1.66] text-[#111827] break-words">
                  &ldquo;<BriefHighlightText text={q} sources={resolvedSources} />&rdquo;
                </p>
                {elapsedYear && <ElapsedTargetYearPill year={elapsedYear} />}
              </div>
              {resolvedBridge.questionLabels?.[idx] && (
                <ClaimBadge label={resolvedBridge.questionLabels[idx]} />
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-[#12804A]/25 bg-[#E7F8EE] px-4 py-3">
        <CalendarCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-[#12804A]" />
        <div className="min-w-0 flex-1 text-[13px] leading-[1.66] text-[#12804A] break-words">
          <span className="font-bold uppercase tracking-[0.12em] text-[#12804A]">Close With: </span>
          <span className="font-semibold">
            <BriefHighlightText text={resolvedBridge.closeWith} sources={resolvedSources} />
          </span>
        </div>
      </div>
    </div>
  );

  // Reusable: Company Check Disambiguation Strip
  const renderCompanyCheckStrip = () =>
    brief.companyCheck ? (
      <div className="print-avoid-break flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECEEF4] bg-[#F3EFFE] px-4 py-3 text-[13px] leading-[1.6]">
        <div className="flex flex-wrap items-center gap-2 text-[#4A4640]">
          <Building2 className="h-4 w-4 shrink-0 text-[#12804A]" />
          <span>
            <strong className="text-[#111827]">Company check:</strong>{' '}
            <strong className="text-[#111827]">{stripHighlightMarkup(brief.companyCheck.matchedEntity)}</strong>
            {brief.companyCheck.parentGroup &&
            !/^n\/?a$/i.test(brief.companyCheck.parentGroup.trim())
              ? ` (${brief.companyCheck.parentGroup.replace(/^n\/?a\s*\(([^)]+)\)$/i, '$1').trim()})`
              : ''}
          </span>
        </div>
        {brief.companyCheck.excludedNamesakes && brief.companyCheck.excludedNamesakes.length > 0 && (
          <span className="text-xs text-[#6B7280]">
            Not: {brief.companyCheck.excludedNamesakes.join(' · ')}
          </span>
        )}
      </div>
    ) : null;

  return (
    <div ref={briefRootRef} className="space-y-4">
      {/* ============================================================
          PRINT-ONLY BRANDED EXECUTIVE HEADER (Headless PDF Exports)
      ============================================================ */}
      <div className="print-only claret-velvet-hero rounded-2xl p-5 text-[#F8F9FC] mb-4">
        <div className="flex items-center justify-between border-b border-[#8B5CF6]/30 pb-2.5 mb-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[#8B5CF6]/60 bg-[#191626] text-[11px] font-bold text-[#C4B5FD]">
              WL
            </span>
            <span className="font-display text-sm font-bold tracking-[0.14em] uppercase text-[#F8F9FC]">
              WHYLINE · EXECUTIVE PRE-CALL BRIEF
            </span>
          </div>
          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#C4B5FD]">
            PREPARED FOR {sellerProfile.companyName}
          </span>
        </div>
        <h1 className="font-display text-2xl font-bold text-[#F8F9FC]">
          {account.name}. <span className="text-[#C4B5FD]">Meeting {headerMeetingLabel}.</span>
        </h1>
        <p className="mt-1 text-[11px] text-[#ECEEF4]">
          Every fact comes from a dated public source. Click any numbered citation [1] to open its source.
        </p>
        <div className="mt-3 grid grid-cols-4 gap-2 text-[10.5px]">
          <div className="rounded-lg border border-white/15 bg-white/5 p-2">
            <div className="font-bold uppercase tracking-wider text-[#C4B5FD]">Meeting</div>
            <div className="mt-0.5 text-[#F8F9FC]">{account.meetingDate || 'First meeting · 45 min'}</div>
          </div>
          <div className="rounded-lg border border-white/15 bg-white/5 p-2">
            <div className="font-bold uppercase tracking-wider text-[#C4B5FD]">You Are Meeting</div>
            <div className="mt-0.5 text-[#F8F9FC]">{headerMeetingLabel}</div>
          </div>
          <div className="rounded-lg border border-white/15 bg-white/5 p-2">
            <div className="font-bold uppercase tracking-wider text-[#C4B5FD]">The Seller</div>
            <div className="mt-0.5 text-[#F8F9FC]">{sellerProfile.companyName}</div>
          </div>
          <div className="rounded-lg border border-white/15 bg-white/5 p-2">
            <div className="font-bold uppercase tracking-wider text-[#C4B5FD]">Deal Type</div>
            <div className="mt-0.5 text-[#F8F9FC]">{dealTypeSummary}</div>
          </div>
        </div>
        <div className="mt-2.5 text-[10px] text-[#A1A1AA]">
          {disclaimerText} · <strong>How to read it:</strong> Known = public source · Assumed = follows from facts · Hypothesis = test live · Gap = not public
        </div>
      </div>

      {/* ============================================================
          EXECUTIVE BRIEF HEADER (Calm Dark Glass with Account Logo)
      ============================================================ */}
      <div className="claret-velvet-hero no-print relative z-20 rounded-2xl p-4 sm:p-5 text-[#F8F9FC]">
        {/* Row 1: Account Logo + Identity + 4 Executive Meta Tiles */}
        <div className="relative flex min-w-0 items-start gap-3">
          <div className="mt-0.5">
            <AccountLogo name={account.name} domain={account.domain} size="lg" dark />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl sm:text-[26px] font-bold leading-tight text-[#F8F9FC] break-words">
                {account.name}.{' '}
                <span className="font-medium text-[#C4B5FD]">Meeting {headerMeetingLabel}.</span>
              </h2>
              {exaModeBadge && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#8B5CF6]/50 bg-[#8B5CF6]/20 px-2 py-0.5 text-[10px] font-semibold text-[#E9E3FC] backdrop-blur-md">
                  <Sparkles className="h-2.5 w-2.5" /> {exaModeBadge}
                </span>
              )}
              {llmLive && !exaModeBadge && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#8B5CF6]/45 bg-[#8B5CF6]/18 px-2 py-0.5 text-[10px] font-semibold text-[#C4B5FD] backdrop-blur-md">
                  <Sparkles className="h-2.5 w-2.5" /> Live AI
                </span>
              )}
            </div>

            {/* 4 Executive Meta Tiles (compact so 60-Sec Card sits cleanly above the fold) */}
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 backdrop-blur-sm">
                <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#8B5CF6]">Meeting</div>
                <div className="mt-0.5 truncate text-[11.5px] font-medium text-[#F8F9FC] leading-snug">
                  {account.meetingDate || 'First meeting · 45 min assumed'}
                </div>
              </div>
              <div className="rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 backdrop-blur-sm">
                <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#8B5CF6]">You Are Meeting</div>
                <div
                  className="mt-0.5 truncate text-[11.5px] font-medium text-[#F8F9FC] leading-snug"
                  title={headerMeetingLabel}
                >
                  {headerMeetingLabel}
                  {personMatchType === 'role_fallback' && safeHqCity ? ` · ${safeHqCity}` : ''}
                </div>
              </div>
              <div className="rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 backdrop-blur-sm">
                <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#8B5CF6]">The Seller</div>
                <div
                  className="mt-0.5 truncate text-[11.5px] font-medium text-[#F8F9FC] leading-snug"
                  title={`${sellerProfile.companyName}${sellerProfile.servicesProvided ? ` · ${sellerProfile.servicesProvided}` : ''}`}
                >
                  {sellerProfile.companyName}
                  {sellerProfile.servicesProvided ? ` · ${sellerProfile.servicesProvided}` : ''}
                </div>
              </div>
              <div className="rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 backdrop-blur-sm">
                <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#8B5CF6]">Deal Type</div>
                <div
                  className="mt-0.5 truncate text-[11.5px] font-medium text-[#F8F9FC] leading-snug"
                  title={dealTypeSummary}
                >
                  {dealTypeSummary}
                </div>
              </div>
            </div>

            {/* Compact Signals + Sources + Inline Reading Key Popover */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <TimingBadge
                  verdict={account.timingVerdict}
                  leaveLabel={account.leaveUntilLabel}
                  labelOverride={
                    isTopActNow === false && /^approach now/i.test(account.timingVerdict)
                      ? `Active · Queue · ${account.timingVerdict.replace(/^approach now:\s*/i, '')}`
                      : undefined
                  }
                  dark
                />
                <SignalScoreBadge
                  signalScore={signalScore}
                  dark
                  onClick={() => setViewMode('signals')}
                />
                {flaggedSignals.length > 0 && (
                  <DoNotMentionBadge
                    reason={sanitizeBriefText(flaggedSignals[0]?.doNotMentionReason)}
                    dark
                  />
                )}
                {accountLocationIndustryLine && (
                  <span className="text-[11px] font-medium text-[#A1A1AA]">
                    {accountLocationIndustryLine}
                  </span>
                )}
              </div>

              <div className="relative flex items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 font-semibold text-[#C4B5FD]">
                  {brief.rechecked24h && <Clock className="h-3 w-3 shrink-0" />}
                  {resolvedSources.length || brief.sourceCount} public sources
                </span>
                <button
                  type="button"
                  onClick={() => setReadingKeyOpen((v) => !v)}
                  aria-expanded={readingKeyOpen}
                  title={disclaimerText}
                  className="compact-pill inline-flex items-center gap-1 rounded-lg border border-white/14 bg-white/[0.06] px-2 py-0.5 text-[10.5px] font-medium text-[#D4D4D8] transition hover:border-[#C4B5FD]/45 hover:bg-white/[0.12] hover:text-white cursor-pointer"
                >
                  <Info className="h-3 w-3 text-[#C4B5FD]" />
                  <span>Reading key</span>
                </button>
                {readingKeyOpen && (
                  <div className="animate-glass-in absolute right-0 top-full z-40 mt-2 w-[310px] sm:w-[360px] rounded-xl border border-[#C4B5FD]/35 bg-[#171324]/96 p-3 text-[11px] text-[#D4D4D8] shadow-[0_20px_44px_-12px_rgba(0,0,0,0.65)] backdrop-blur-xl space-y-2">
                    <p className="leading-relaxed text-[#A1A1AA]">{disclaimerText}</p>
                    <div className="grid grid-cols-2 gap-1.5 border-t border-white/10 pt-2 text-[10.5px]">
                      <span>
                        <strong className="text-[#6ED3A5]">Known</strong> = dated public source
                      </span>
                      <span>
                        <strong className="text-[#C4B5FD]">Assumed</strong> = follows from facts
                      </span>
                      <span>
                        <strong className="text-[#C4B5FD]">Hypothesis</strong> = test in meeting
                      </span>
                      <span>
                        <strong className="text-[#F59CA7]">Gap</strong> = searched &amp; not public
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Row 2: View Switch · Actions (Re-run Deep Brief Analysis) · Primary CTA */}
        <div className="claret-refracted-bar relative mt-3 flex flex-col gap-2.5 rounded-xl px-3 py-2 lg:flex-row lg:items-center lg:justify-between">
          <LiquidGlassTrack
            activeKey={viewMode}
            variant="light"
            pillClassName="rounded-[9px]"
            role="tablist"
            aria-label="Brief views"
            className="grid grid-cols-3 gap-1 rounded-xl border border-[#8B5CF6]/25 bg-[#111827]/55 p-1 backdrop-blur-md lg:inline-flex"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'light'}
              data-liquid-key="light"
              onClick={() => setViewMode('light')}
              className={`compact-pill inline-flex items-center justify-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                viewMode === 'light'
                  ? 'text-[#111827]'
                  : 'text-[#A1A1AA] hover:text-[#F8F9FC]'
              }`}
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>60-Sec Overview</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'full'}
              data-liquid-key="full"
              onClick={() => setViewMode('full')}
              className={`compact-pill inline-flex items-center justify-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                viewMode === 'full'
                  ? 'text-[#111827]'
                  : 'text-[#A1A1AA] hover:text-[#F8F9FC]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0" />
              <span>Full Brief</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'signals'}
              data-liquid-key="signals"
              onClick={() => setViewMode('signals')}
              className={`compact-pill inline-flex items-center justify-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                viewMode === 'signals'
                  ? 'text-[#111827]'
                  : 'text-[#A1A1AA] hover:text-[#F8F9FC]'
              }`}
            >
              <Activity className="h-3.5 w-3.5 shrink-0" />
              <span>Buying Signals</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums transition-colors ${
                  viewMode === 'signals'
                    ? 'bg-[#12804A] text-white'
                    : 'bg-white/12 text-[#C4B5FD]'
                }`}
              >
                {signalScore.score}
              </span>
            </button>
          </LiquidGlassTrack>

          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
            {onOpenMeetingSlides && (
              <button
                type="button"
                disabled={isGeneratingSlides}
                onClick={() =>
                  onOpenMeetingSlides({
                    autoGenerate: !existingDeck || deckNeedsRegenerate,
                    preserveEdits: deckNeedsRegenerate,
                  })
                }
                className="compact-pill inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-[#C4B5FD]/55 bg-[#7C3AED] px-3.5 py-2 text-xs font-bold text-white shadow-[0_8px_20px_-8px_rgba(124,58,237,0.75)] transition hover:bg-[#6D28D9] cursor-pointer disabled:opacity-70 shrink-0"
              >
                {isGeneratingSlides ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <Presentation className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{slidesCtaLabel}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setOutreachOpen(true)}
              className="btn-sage compact-pill inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold cursor-pointer shrink-0"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>Act Now</span>
            </button>
            <div ref={moreActionsRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={moreActionsOpen}
                onClick={() => setMoreActionsOpen((open) => !open)}
                className="compact-pill inline-flex items-center gap-1.5 rounded-[10px] border border-[#8B5CF6]/30 bg-[#191626]/75 px-3 py-2 text-xs font-semibold text-[#F8F9FC] backdrop-blur-md transition hover:border-[#8B5CF6]/55 hover:bg-[#191626] cursor-pointer"
              >
                {refreshing ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#C4B5FD]" />
                ) : (
                  <MoreHorizontal className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
                )}
                <span>{refreshing ? (refreshStageLabel || 'Running Deep Brief...') : 'Actions'}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[#C4B5FD] transition-transform ${
                    moreActionsOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {moreActionsOpen && (
                <div
                  role="menu"
                  aria-label="More brief actions"
                  className="glass-surface animate-glass-in absolute left-0 sm:left-auto sm:right-0 top-full z-40 mt-2 w-68 rounded-2xl border-[#8B5CF6]/30 p-1.5 text-[#111827] shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    disabled={refreshing}
                    onClick={() => {
                      setMoreActionsOpen(false);
                      handleRefreshWithExa();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-[#111827] transition hover:bg-[#F3EFFE] hover:text-[#6D28D9] cursor-pointer disabled:opacity-50"
                  >
                    {refreshing ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#7C3AED]" />
                    ) : (
                      <RefreshCw className="h-4 w-4 shrink-0 text-[#12804A]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div>Re-run Deep Brief Analysis</div>
                      <div className="text-[10.5px] font-normal text-[#6B7280]">
                        5-stage verified Deep Search + audited brief
                      </div>
                    </div>
                  </button>

                  {brief.mappingRows && brief.mappingRows.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreActionsOpen(false);
                        setMappingOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold text-[#111827] transition hover:bg-[#F3EFFE] hover:text-[#6D28D9] cursor-pointer"
                    >
                      <GitBranch className="h-4 w-4 shrink-0 text-[#7C3AED]" />
                      <div className="min-w-0 flex-1">
                        <div>Goal-to-Question Map (3 Rows)</div>
                        <div className="text-[10.5px] font-normal text-[#6B7280]">
                          CEO goals → buyer priority → live question
                        </div>
                      </div>
                    </button>
                  )}

                  <div className="my-1 border-t border-[#ECEEF4]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreActionsOpen(false);
                      handleExportPdf('short');
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#111827] transition hover:bg-[#F3EFFE] hover:text-[#6D28D9] cursor-pointer"
                  >
                    <Printer className="h-4 w-4 shrink-0 text-[#6D28D9]" />
                    <span>Export 60-Sec PDF</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreActionsOpen(false);
                      handleExportPdf('full');
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#111827] transition hover:bg-[#F3EFFE] hover:text-[#6D28D9] cursor-pointer"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-[#6D28D9]" />
                    <span>Export Extended Full PDF (~5–6p)</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onNextStep}
              className="btn-champagne inline-flex items-center justify-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-bold cursor-pointer shrink-0"
            >
              Next: After Meeting <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {refreshing && refreshProgressMeta && (
        <div className="no-print animate-glass-in rounded-2xl border border-[#8B5CF6]/40 bg-[#191626] p-4 text-[#F8F9FC] shadow-[0_14px_34px_-16px_rgba(17,15,24,0.45)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold min-w-0">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#C4B5FD]" />
              <span className="truncate">{refreshProgressMeta.title}</span>
            </div>
            <span className="shrink-0 rounded-md border border-[#C4B5FD]/40 bg-[#8B5CF6]/20 px-2 py-0.5 text-[10.5px] font-bold text-[#C4B5FD] tabular-nums">
              {refreshProgressMeta.percent}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-[#7C3AED] transition-all duration-500"
              style={{ width: `${Math.max(8, Math.min(100, refreshProgressMeta.percent))}%` }}
            />
          </div>
          <div className="grid grid-cols-5 gap-1.5 pt-0.5">
            {[
              { num: 1, label: 'Research' },
              { num: 2, label: 'Fact Spine' },
              { num: 3, label: 'Dossier' },
              { num: 4, label: 'Committee' },
              { num: 5, label: 'Audit' },
            ].map((st) => {
              const done =
                refreshProgressMeta.step > st.num || refreshProgressMeta.percent === 100;
              const active =
                refreshProgressMeta.step === st.num && refreshProgressMeta.percent < 100;
              return (
                <div
                  key={st.num}
                  className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                    done
                      ? 'bg-[#278A64]/25 text-[#6EE7B7] border border-[#278A64]/40'
                      : active
                        ? 'bg-[#8B5CF6]/30 text-white border border-[#C4B5FD]/50'
                        : 'bg-white/[0.04] text-[#71717A] border border-white/10'
                  }`}
                >
                  <span className="tabular-nums">{done ? '✓' : st.num}</span>
                  <span className="truncate">{st.label}</span>
                </div>
              );
            })}
          </div>
          <p className="text-[11.5px] leading-relaxed text-[#D4D4D8]">
            {refreshProgressMeta.detail}
          </p>
        </div>
      )}

      {exaNote && (
        <div
          className={`no-print flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            refreshMode === 'live'
              ? 'glass-tint-sky border-[#12804A]/25 text-[#12804A]'
              : 'glass-tint-violet border-[#8B5CF6]/35 text-[#6D28D9]'
          }`}
        >
          <Sparkles
            className={`h-4 w-4 shrink-0 ${refreshMode === 'live' ? 'text-[#19674B]' : 'text-[#7C3AED]'}`}
          />
          {refreshMode && (
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                refreshMode === 'live' ? 'bg-[#12804A] text-[#F8F9FC]' : 'bg-[#191626] text-[#C4B5FD]'
              }`}
            >
              {refreshMode === 'live' ? 'Deep Search Live' : 'Smart Local'}
            </span>
          )}
          <span className="flex-1">{sanitizeBriefText(exaNote)}</span>
        </div>
      )}

      {/* Sensitive Signal Guardrail Banner */}
      {flaggedSignals.length > 0 && (
        <div
          title="Flagged sensitive signals (incidents, fines, layoffs, website visits) are excluded from openers and outreach"
          className="print-avoid-break rounded-2xl border border-[#8C2434]/22 bg-[#FAF0F1]/92 p-4 backdrop-blur-xl"
        >
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#8C2434]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#8C2434]">
              Sensitive Signal Hidden from Openers
            </span>
            <DoNotMentionBadge />
          </div>
          {flaggedSignals.map((sig) => (
            <p key={sig.id} className="mt-1.5 text-xs leading-relaxed text-[#5C1A25]">
              <strong>{sanitizeBriefText(sig.title)}:</strong>{' '}
              {sanitizeBriefText(sig.doNotMentionReason) || 'Do not mention directly in outreach or openers.'}
            </p>
          ))}
        </div>
      )}

      {/* Standardized Account Fast Facts Strip (Firmographics · Ticker · Fiscal Window · 30/90/180d Signals · Quick Links) */}
      <AccountFastFactsStrip
        account={account}
        onOpenSignals={() => setViewMode('signals')}
      />

      {/* ============================================================
          BUYING SIGNALS VIEW — MULTI-SIGNAL WEIGHTED BREAKDOWN
      ============================================================ */}
      {viewMode === 'signals' && (
        <AeSignalsPanel
          account={account}
          sellerProfile={sellerProfile}
          onOpenOutreach={() => setOutreachOpen(true)}
        />
      )}

      {/* ============================================================
          LIGHT VIEW — TRUE 60-SECOND EXECUTIVE BRIEF + STANDARDIZED ACCOUNT OVERVIEW
      ============================================================ */}
      {viewMode === 'light' && (
        <div className="space-y-4">
          {/* Seller-Account Commercial Relationship Callout (Partner / Customer / Alliance) */}
          {brief.sellerRelationship && (
            <div
              className={`rounded-2xl border px-5 py-4 space-y-2 ${
                brief.sellerRelationship.isExistingPartnerOrCustomer
                  ? 'border-[#8B5CF6]/55 bg-[#F3EFFE]'
                  : 'border-[#E9E3FC] bg-[#F8F9FC]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center rounded-md bg-[#111827] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#C4B5FD]">
                  {brief.sellerRelationship.isExistingPartnerOrCustomer
                    ? 'Existing Partner / Customer'
                    : 'Account Relationship Status'}
                </span>
                <ClaimBadge label={brief.sellerRelationship.label} />
              </div>
              <div className="font-display text-[15px] font-semibold leading-snug text-[#111827]">
                {formatRelationshipStatus(brief.sellerRelationship.status)}
              </div>
              <div className="text-[13px] leading-relaxed text-[#374151]">
                <BriefHighlightText text={brief.sellerRelationship.detail} sources={resolvedSources} />
              </div>
            </div>
          )}

          {/* Floating over clean frosted surface */}
          {renderSixtySecondObsidianCard(true)}

          {/* Standardized Account Overview (Quick Account At A Glance) */}
          <div className="rr-band-white mt-6 pt-7 pb-10 space-y-6">
            <section className="glass-card rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E9E3FC] pb-3">
                <div>
                  <span className="eyebrow-rule !text-[#6D28D9]">Standardized Account Overview</span>
                  <h3 className="font-display mt-1 text-lg sm:text-xl font-bold text-[#111827]">
                    {account.name} at a glance
                  </h3>
                </div>
                {accountLocationIndustryLine && (
                  <span className="rounded-md border border-[#ECEEF4] bg-[#F8F9FC] px-2.5 py-1 text-[11px] font-semibold text-[#4B5563]">
                    {accountLocationIndustryLine}
                  </span>
                )}
              </div>

              {brief.accountAtAGlance?.entitySummary ? (
                <div className="text-[13.5px] leading-[1.68] text-[#272438]">
                  <BriefHighlightText
                    text={brief.accountAtAGlance.entitySummary}
                    multiline
                    sources={resolvedSources}
                  />
                </div>
              ) : (
                <p className="text-[13.5px] leading-[1.68] text-[#272438]">
                  {account.name} ({account.domain}) — {account.industry || 'Company'} in {accountLocationLabel}.
                </p>
              )}

              {brief.accountAtAGlance?.kpiTiles &&
                brief.accountAtAGlance.kpiTiles.length > 0 &&
                renderKpiTilesGrid(brief.accountAtAGlance.kpiTiles, 'compact')}

              {brief.accountAtAGlance?.datedExecutiveQuotes &&
                brief.accountAtAGlance.datedExecutiveQuotes.length > 0 && (
                  <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#F3EFFE] p-4 space-y-2.5">
                    <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                      Their words, dated · Use two of these and you sound like an insider
                    </div>
                    <div className="space-y-2">
                      {brief.accountAtAGlance.datedExecutiveQuotes.map((q, idx) => (
                        <div
                          key={idx}
                          className="grid gap-1.5 sm:grid-cols-[minmax(0,0.42fr)_minmax(0,0.58fr)] items-baseline border-t border-[#8B5CF6]/20 pt-2 first:border-t-0 first:pt-0 text-[12.5px]"
                        >
                          <span className="font-semibold text-[#111827]">
                            &ldquo;{sanitizeBriefText(q.quote).replace(/^["“]|["”]$/g, '')}&rdquo;
                          </span>
                          <span className="text-[#4A4640]">
                            <BriefHighlightText text={q.speakerAndContext} sources={resolvedSources} />
                            {q.date && !q.speakerAndContext.includes(q.date) ? (
                              <span className="ml-1.5 inline-block rounded bg-white/80 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#6D28D9] tabular-nums">
                                {q.date}
                              </span>
                            ) : null}{' '}
                            <ClaimBadge label={q.label} />
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </section>

            {(brief.companyCheck || intakeGaps.length > 0) && (
              <div className="space-y-2.5">
                {renderCompanyCheckStrip()}
                {intakeGaps.length > 0 && (
                  <div className="glass-tint-violet flex flex-wrap items-center gap-2 rounded-xl border-[#8B5CF6]/30 px-4 py-2.5 text-xs text-[#6D28D9]">
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/35 bg-[#F8F9FC] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
                      <AlertCircle className="h-3 w-3" /> Unanswered Pre-Call Context
                    </span>
                    <span className="text-[#4B5563]">
                      <strong className="text-[#111827]">{intakeGaps.join(' · ')}</strong> — Confirm live in the meeting.
                    </span>
                  </div>
                )}
              </div>
            )}

            {renderObjectivesCard(false)}

            {/* SAY THIS, THEN ASK THIS — Compact Preview + 1-Click Expand */}
            <div className="glass-tint-sky print-avoid-break overflow-hidden rounded-2xl border-[#12804A]/25">
              <button
                type="button"
                onClick={() => setBridgeOpen((v) => !v)}
                aria-expanded={bridgeOpen}
                className="flex w-full items-center justify-between gap-3 p-5 sm:p-6 text-left transition hover:bg-white/35 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <MessageSquareQuote className="h-4 w-4 shrink-0 text-[#12804A]" />
                    <h3 className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#12804A]">
                      Say This, Then Ask This · Meeting Script
                    </h3>
                    <span className="text-[11.5px] font-medium text-[#19674B]">
                      Open → {Math.min(resolvedBridge.questions.length, 5)} Qs in Order → Close
                    </span>
                  </div>
                  {!bridgeOpen && (
                    <p className="mt-2 line-clamp-1 text-[13px] font-medium text-[#19674B]">
                      Open: &ldquo;{stripHighlightMarkup(resolvedBridge.openWith)}&rdquo;
                    </p>
                  )}
                </div>
                <span className="no-print inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#12804A]/25 bg-[#F8F9FC]/95 px-3 py-1.5 text-[11.5px] font-semibold text-[#12804A]">
                  {bridgeOpen ? 'Hide' : 'Open Script'}
                  {bridgeOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </span>
              </button>

              {bridgeOpen && (
                <div className="animate-accordion border-t border-[#12804A]/18 px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
                  {renderLightMeetingScriptBody()}
                </div>
              )}
            </div>

            {/* DO / DO NOT / QUALIFY WITH — Protected Persona Section (Behaviour 1: NEVER Cut from Light View) */}
            <div className="glass-card print-avoid-break overflow-hidden rounded-2xl !p-0">
              <button
                type="button"
                onClick={() => setPersonaOpen((v) => !v)}
                aria-expanded={personaOpen}
                className="flex w-full items-center justify-between gap-3 p-5 sm:p-6 text-left transition hover:bg-[#F8F9FC]/70 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="eyebrow-rule !text-[#6D28D9]">
                      Protected Section · How to Treat Them
                    </span>
                    <span className="rounded-md border border-[#8B5CF6]/35 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9]">
                      {activeFrameworkLabel}
                    </span>
                  </div>
                  <h3 className="font-display mt-1.5 text-lg sm:text-xl font-bold text-[#111827] break-words">
                    Do / Do Not / Qualify With — {brief.personaDoAndDoNot.personaTitle}
                  </h3>
                </div>
                <span className="no-print btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold text-[#111827]">
                  {personaOpen ? 'Hide' : 'Open'}
                  {personaOpen ? <ChevronUp className="h-3.5 w-3.5 text-[#6D28D9]" /> : <ChevronDown className="h-3.5 w-3.5 text-[#6D28D9]" />}
                </span>
              </button>

              {personaOpen && (
                <div className="animate-accordion border-t border-[#ECEEF4] px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
                  {renderHowToTreatThemGrid(true)}
                </div>
              )}
            </div>

            {/* Collapsible Qualification Framework Snapshot (Behaviour 8: zero % score) */}
            <div className="glass-card no-print overflow-hidden rounded-2xl !p-0">
              <button
                type="button"
                onClick={() => setSnapshotOpen((v) => !v)}
                aria-expanded={snapshotOpen}
                className="flex w-full items-center justify-between gap-3 p-5 sm:p-6 text-left transition hover:bg-[#F8F9FC]/70 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-base sm:text-lg font-bold text-[#111827]">
                      {activeFrameworkLabel} Evidence Snapshot
                    </h3>
                    <span className="rounded-md border border-[#8B5CF6]/30 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-bold text-[#6D28D9] tabular-nums">
                      {frameworkItems.filter((i) => i.status === 'Confirmed').length}/{frameworkItems.length} confirmed
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#6B7280]">
                    Pre-meeting letter baseline (no percentage score — tap to inspect letters).
                  </p>
                </div>
                <span className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold text-[#111827]">
                  {snapshotOpen ? 'Hide' : 'Letters'}
                  {snapshotOpen ? <ChevronUp className="h-3.5 w-3.5 text-[#6D28D9]" /> : <ChevronDown className="h-3.5 w-3.5 text-[#6D28D9]" />}
                </span>
              </button>
              {snapshotOpen && (
                <div className="animate-accordion flex flex-wrap gap-2 border-t border-[#ECEEF4] px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
                  {frameworkItems.map((item) => (
                    <div
                      key={item.displayCode + item.displayName}
                      className="glass-inset inline-flex max-w-full items-center gap-2 rounded-xl px-3 py-1.5"
                    >
                      <span className="truncate text-xs font-bold text-[#111827]">
                        {item.displayCode} · {item.displayName}
                      </span>
                      <StatusPill status={item.status} compact />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="no-print flex flex-wrap items-center justify-between gap-2.5 border-t border-[#ECEEF4] pt-5">
              <button
                type="button"
                onClick={() => setViewMode('full')}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2.5 text-xs font-semibold text-[#111827] cursor-pointer"
              >
                <BookOpen className="h-3.5 w-3.5 text-[#6D28D9]" />
                Open Complete Extended Brief (Sections 01–08)
              </button>
              <div className="flex flex-wrap items-center gap-2.5">
                {onOpenMeetingSlides && (
                  <button
                    type="button"
                    disabled={isGeneratingSlides}
                    onClick={() =>
                      onOpenMeetingSlides({
                        autoGenerate: !existingDeck || deckNeedsRegenerate,
                        preserveEdits: deckNeedsRegenerate,
                      })
                    }
                    className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-70"
                  >
                    {isGeneratingSlides ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Presentation className="h-4 w-4 text-[#C4B5FD]" />
                    )}
                    {slidesCtaLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onNextStep}
                  className="btn-parchment inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#111827] cursor-pointer"
                >
                  Skip to After Meeting <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          EXTENDED FULL BRIEF — EXACT RS GROUP PDF EDITORIAL STRUCTURE
          Top over unblurred sunset: Quick Jump Bar + 60-Second Card
          Followed by 4 alternating Rolls-Royce Scroll-Curtain Bands:
            Band 1 (.rr-band-white):     01 Objective · 02 Running the meeting
            Band 2 (.rr-band-champagne): 03 The person · 04 What happened this year
            Band 3 (.rr-band-white):     05 Account in five answers · 06 Our point of view
            Band 4 (.rr-band-champagne): 07 Who decides · 08 After the meeting · Sources
      ============================================================ */}
      {viewMode === 'full' && (
        <div className="space-y-4">
          {/* Floating Sticky Full Brief Section Nav Bar (follows user on scroll + live active highlight + Scroll to Top) */}
          <nav
            ref={stickyNavRef}
            aria-label="Full brief sections"
            className={`no-print sticky top-3 z-30 rounded-2xl border px-3.5 py-3 sm:px-4 sm:py-3.5 transition-all duration-200 ${
              showScrollTop
                ? 'border-[#C4B5FD]/90 bg-white/94 backdrop-blur-xl shadow-[0_16px_36px_-16px_rgba(17,24,39,0.22),0_4px_12px_-4px_rgba(124,58,237,0.12)]'
                : 'border-[#E5E7F0] bg-white/92 backdrop-blur-md shadow-[0_8px_24px_-14px_rgba(17,24,39,0.1)]'
            }`}
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                <FileText className="h-3.5 w-3.5 text-[#7C3AED]" />
                <span>Complete Extended Executive Brief · Sections 01–08 &amp; Sources</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleAllSections}
                  className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11px] font-semibold text-[#111827] cursor-pointer"
                >
                  <ChevronsUpDown className="h-3.5 w-3.5 text-[#6D28D9]" />
                  {allSectionsExpanded ? 'Collapse details' : 'Expand all'}
                </button>
                <button
                  type="button"
                  onClick={handleScrollToTop}
                  title="Scroll to top of brief"
                  aria-label="Scroll to top of brief"
                  className="compact-pill inline-flex items-center gap-1 rounded-[10px] border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 py-1 text-[11px] font-semibold text-[#6D28D9] transition hover:border-[#7C3AED] hover:bg-[#7C3AED] hover:text-white cursor-pointer"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  <span>Top</span>
                </button>
              </div>
            </div>
            <LiquidGlassTrack
              activeKey={activeSectionId}
              variant="violet"
              pillClassName="rounded-lg"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 lg:flex-wrap lg:overflow-visible"
            >
              {[
                { id: 'brief-m1', label: '01 Objective' },
                { id: 'brief-m2', label: '02 Running the meeting' },
                { id: 'brief-m3', label: '03 The person' },
                { id: 'brief-m4', label: '04 This year' },
                { id: 'brief-m5', label: '05 Five answers & tech' },
                { id: 'brief-m6', label: '06 Point of view' },
                { id: 'brief-m7', label: '07 Who decides' },
                { id: 'brief-m8', label: '08 After the meeting' },
                { id: 'brief-sources', label: `Sources (${resolvedSources.length})` },
              ].map((nav) => {
                const isActive = activeSectionId === nav.id;
                return (
                  <button
                    key={nav.id}
                    type="button"
                    data-liquid-key={nav.id}
                    aria-current={isActive ? 'location' : undefined}
                    onClick={() => handleJumpToAnchor(nav.id)}
                    className={`compact-pill shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                      isActive
                        ? 'border-transparent bg-transparent text-white'
                        : 'border-[#8B5CF6]/25 bg-[#F8F9FC]/75 text-[#272438] hover:border-[#7C3AED]/60 hover:bg-[#F3EFFE]/85 hover:text-[#6D28D9]'
                    }`}
                  >
                    {nav.label}
                  </button>
                );
              })}
            </LiquidGlassTrack>
          </nav>

          {/* Floating over clean header surface */}
          {renderSixtySecondObsidianCard(false)}

          {/* ============================================================
              CUT-OFF BAND 1 (.rr-band-white): 01 Objective + 02 Running the meeting
          ============================================================ */}
          <div className="rr-band-white mt-6 pt-7 pb-8 space-y-6">
            {/* 01 · YOUR OBJECTIVE FOR THIS MEETING */}
            {renderObjectivesCard(true)}

            {/* 02 · RUNNING THE MEETING */}
            <section id="brief-m2" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-6">
              {renderSectionHeader(
                '02',
                'Running the meeting',
                brief.meetingPlan?.shortCallRule
                  ? sanitizeBriefText(brief.meetingPlan.shortCallRule)
                  : 'A rough plan for 45 minutes. Let them talk most. If they give you 20 minutes, keep the opener, questions 1 and 2, and the close.',
                brief.meetingPlan && brief.meetingPlan.blocks.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setPlanOpen((v) => !v)}
                    className="no-print btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                  >
                    {planOpen ? 'Hide 45-min plan' : 'Open 45-min plan'}
                    {planOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                ) : undefined
              )}

              {/* 5-Block Visual Strip + Collapsible 45-Min Plan Guidance (PDF Page 2) */}
              {brief.meetingPlan && brief.meetingPlan.blocks.length > 0 && (
                <div className="space-y-3.5">
                  <div className="grid gap-2.5 sm:grid-cols-5">
                    {brief.meetingPlan.blocks.map((blk, i) => (
                      <div
                        key={i}
                        className="rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] px-3.5 py-3"
                      >
                        <div className="text-[11px] font-bold text-[#6D28D9] tabular-nums">
                          {blk.window}
                        </div>
                        <div className="mt-0.5 text-[12.5px] font-semibold leading-snug text-[#111827]">
                          {blk.phase}
                        </div>
                      </div>
                    ))}
                  </div>

                  {planOpen && (
                    <div className="animate-accordion rounded-xl border border-[#ECEEF4] bg-[#F3EFFE] p-4 sm:p-5 divide-y divide-[#ECEEF4]">
                      {brief.meetingPlan.blocks.map((blk, i) => (
                        <div
                          key={i}
                          className="print-avoid-break py-3.5 first:pt-0 last:pb-0 space-y-1.5"
                        >
                          <div className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                            {blk.window} · {blk.phase}
                          </div>
                          <div className="text-[13px] font-bold text-[#111827]">
                            Goal:{' '}
                            <BriefHighlightText text={blk.goal} sources={resolvedSources} />
                          </div>
                          <BriefHighlightText
                            text={blk.guidance}
                            multiline
                            sources={resolvedSources}
                            className="text-[13px] text-[#272438]"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* PDF-Style 2-Column Left-Label Editorial Script Grid (PDF Pages 2–4) */}
              <div className="rounded-2xl border border-[#E9E3FC] bg-[#FFFFFF] px-4 sm:px-6 divide-y divide-[#ECEEF4]">
                {/* RAPPORT */}
                {filteredRapportHooks.length > 0 && (
                  <div className="print-avoid-break grid gap-2.5 py-5 md:grid-cols-[148px_1fr] md:gap-6">
                    <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9] md:pt-1">
                      Rapport
                    </div>
                    <ul className="space-y-3 text-[13.5px] leading-[1.68] text-[#272438]">
                      {filteredRapportHooks.map((hook, i) => (
                        <li key={i} className="flex items-start gap-2.5">
                          <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8B5CF6]" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div>
                              <BriefHighlightText text={hook.text} sources={resolvedSources} />{' '}
                              <span className="inline-flex align-middle gap-1.5 ml-1">
                                <ClaimBadge label={hook.label} />
                                {hook.sourceName &&
                                  (hook.sourceUrl ? (
                                    <a
                                      href={hook.sourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                                    >
                                      {hook.sourceName} <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  ) : (
                                    <span className="text-[11px] text-[#6B7280]">{hook.sourceName}</span>
                                  ))}
                              </span>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* OPEN WITH */}
                <div className="print-avoid-break grid gap-2.5 py-5 md:grid-cols-[148px_1fr] md:gap-6">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#12804A] md:pt-1">
                    Open With
                  </div>
                  <div className="text-[14px] sm:text-[14.5px] font-semibold leading-[1.68] text-[#111827] break-words">
                    &ldquo;<BriefHighlightText text={resolvedBridge.openWith} sources={resolvedSources} />&rdquo;
                    {resolvedBridge.openWithLabel && (
                      <span className="ml-2 inline-flex align-middle">
                        <ClaimBadge label={resolvedBridge.openWithLabel} />
                      </span>
                    )}
                  </div>
                </div>

                {/* THEN ASK */}
                <div className="print-avoid-break grid gap-2.5 py-5 md:grid-cols-[148px_1fr] md:gap-6">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9] md:pt-1">
                    Then Ask
                  </div>
                  <ol className="space-y-3 text-[13.5px] leading-[1.68] text-[#272438]">
                    {resolvedBridge.questions.slice(0, 5).map((q, idx) => {
                      const elapsedYear = detectElapsedTargetYear(q, currentYear);
                      return (
                        <li key={idx} className="flex items-start gap-2.5">
                          <span className="mt-0.5 shrink-0 font-bold text-[#6D28D9] tabular-nums">
                            {idx + 1}.
                          </span>
                          <div className="min-w-0 flex-1 space-y-1.5 break-words">
                            <div>
                              <BriefHighlightText text={q} sources={resolvedSources} />
                              {resolvedBridge.questionLabels?.[idx] && (
                                <span className="ml-2 inline-flex align-middle">
                                  <ClaimBadge label={resolvedBridge.questionLabels[idx]} />
                                </span>
                              )}
                            </div>
                            {elapsedYear && <ElapsedTargetYearPill year={elapsedYear} />}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>

                {/* YOUR PROOF POINT (id="brief-m1-proof") */}
                {brief.proofPoint && (() => {
                  const templateHasPlaceholders = hasUnfilledProofPlaceholders(
                    brief.proofPoint.template
                  );
                  const sellerHasWins = (sellerProfile.wins || []).some((w) => w && (w.customer || w.outcome));
                  const permissionNoteText =
                    sellerHasWins && /add one customer win/i.test(brief.proofPoint.permissionNote || '')
                      ? 'Pick the win from Workspace Setup closest to this account and confirm you may name the customer.'
                      : brief.proofPoint.permissionNote;
                  const hasVerifiedPublicExample = Boolean(
                    brief.proofPoint.publicExample &&
                      !hasUnfilledProofPlaceholders(brief.proofPoint.publicExample)
                  );
                  return (
                    <div
                      id="brief-m1-proof"
                      className="print-avoid-break scroll-mt-24 grid gap-2.5 py-5 md:grid-cols-[148px_1fr] md:gap-6"
                    >
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9] md:pt-2">
                        Your Proof Point
                      </div>
                      {templateHasPlaceholders && !hasVerifiedPublicExample ? (
                        <div className="rounded-xl border border-dashed border-[#D1D5DB] bg-[#F8F9FC] px-4 py-3.5 text-[13px] leading-[1.64] text-[#6B7280] flex items-start gap-2.5">
                          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#6B7280]" />
                          <span>
                            Proof point hidden — add one customer win in Workspace Setup to include a tailored proof point here.
                          </span>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-[#8B5CF6]/70 bg-[#F3EFFE] p-4 sm:p-5 space-y-3 text-[13.5px] leading-[1.68]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#4B5563]">
                              One similar customer, one problem, one result. Bring it ready to tell in 60 seconds.
                            </span>
                            <ClaimBadge label={brief.proofPoint.label} />
                          </div>
                          {!templateHasPlaceholders ? (
                            <BriefHighlightText
                              text={brief.proofPoint.template}
                              multiline
                              sources={resolvedSources}
                              className="font-medium text-[#111827]"
                            />
                          ) : (
                            <p className="text-xs text-[#6B7280]">
                              {sellerHasWins
                                ? 'None of your Workspace Setup wins matched this account closely enough to draft a story. Pick the nearest one and tell it in 60 seconds.'
                                : 'Add one customer win in Workspace Setup to include a tailored proof point alongside this public reference.'}
                            </p>
                          )}
                          {hasVerifiedPublicExample && brief.proofPoint.publicExample && (
                            <div className="rounded-lg border border-[#8B5CF6]/30 bg-white/85 px-3.5 py-3 text-[13px] leading-[1.66] text-[#272438]">
                              <strong className="text-[#6D28D9]">What is public: </strong>
                              <BriefHighlightText
                                text={brief.proofPoint.publicExample}
                                sources={resolvedSources}
                              />
                              {brief.proofPoint.sourceUrl && (
                                <>
                                  {' '}
                                  <a
                                    href={brief.proofPoint.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 font-semibold text-[#6D28D9] hover:underline"
                                  >
                                    Source <ExternalLink className="h-3 w-3" />
                                  </a>
                                </>
                              )}
                            </div>
                          )}
                          <p className="text-xs italic text-[#4B5563]">
                            <BriefHighlightText
                              text={permissionNoteText}
                              sources={resolvedSources}
                            />
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* IF THEY SAY (Objections) */}
                {brief.objections && brief.objections.length > 0 && (
                  <div className="grid gap-2.5 py-5 md:grid-cols-[148px_1fr] md:gap-6">
                    <div className="space-y-1.5 md:pt-1">
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                        If They Say
                      </div>
                      <button
                        type="button"
                        onClick={() => setObjectionsOpen((v) => !v)}
                        className="no-print text-[11px] font-semibold text-[#6D28D9] hover:underline cursor-pointer"
                      >
                        {objectionsOpen ? `Hide (${brief.objections.length})` : `Show ${brief.objections.length}`}
                      </button>
                    </div>
                    {objectionsOpen ? (
                      <div className="space-y-4">
                        {brief.objections.map((obj, idx) => (
                          <div
                            key={idx}
                            className="print-avoid-break space-y-1 border-b border-[#ECEEF4] pb-3.5 last:border-b-0 last:pb-0"
                          >
                            <div className="text-[13.5px] sm:text-[14px] font-bold leading-snug text-[#111827]">
                              <BriefHighlightText text={obj.objection} sources={resolvedSources} />
                            </div>
                            <BriefHighlightText
                              text={obj.response}
                              multiline
                              sources={resolvedSources}
                              className="text-[13.5px] text-[#272438]"
                            />
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <ClaimBadge label={obj.label} />
                              {obj.sourceName &&
                                (obj.sourceUrl ? (
                                  <a
                                    href={obj.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                                  >
                                    {obj.sourceName} <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                ) : (
                                  <span className="text-[11px] text-[#6B7280]">{obj.sourceName}</span>
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs italic text-[#6B7280]">
                        {brief.objections.length} sourced objection counters ready — click Show to expand.
                      </div>
                    )}
                  </div>
                )}

                {/* CLOSE WITH */}
                <div className="print-avoid-break grid gap-2.5 py-5 md:grid-cols-[148px_1fr] md:gap-6">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#12804A] md:pt-1">
                    Close With
                  </div>
                  <div className="text-[13.5px] sm:text-[14px] font-semibold leading-[1.68] text-[#14392B] break-words">
                    <BriefHighlightText text={resolvedBridge.closeWith} sources={resolvedSources} />
                    <span className="ml-2 inline-flex align-middle">
                      <ClaimBadge label="Seller says" />
                    </span>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* ============================================================
              CUT-OFF BAND 2 (.rr-band-champagne): 03 The person + 04 What happened this year
          ============================================================ */}
          <div className="rr-band-champagne !mt-0 pt-8 pb-8 space-y-6">
            {/* 03 · THE PERSON YOU ARE MEETING */}
            <section id="brief-m3" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-6">
              {renderSectionHeader(
                '03',
                'The person you are meeting',
                personMatchType === 'role_fallback'
                  ? `Target persona profile (${personDisplayName}) — no named individual was specified in Step 2 or confirmed in public sources.`
                  : personMatchType === 'suggested'
                    ? `Suggested contact from public sources — who ${personFirstName} is, where they have come from, and how they will likely want to be treated.`
                    : `Who ${personFirstName} is, where they have come from, and how they will likely want to be treated.`
              )}

              {/* Identity Header Card (PDF Page 5: Monogram + Name + Role Subtitle + Summary + Title Discrepancy) */}
              <div className="print-avoid-break rounded-2xl border border-[#E9E3FC] bg-[#F8F9FC] p-5 flex items-start gap-4">
                <div className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-full border border-[#8B5CF6]/55 bg-[#111827] font-display text-base sm:text-lg font-bold text-[#C4B5FD] shadow-sm">
                  {personMatchType === 'role_fallback' ? (
                    <Users className="h-5 w-5 sm:h-6 sm:w-6 text-[#C4B5FD]" />
                  ) : (
                    personMonogram
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div>
                    <div className="font-display flex flex-wrap items-center gap-2 text-lg sm:text-xl font-bold text-[#111827]">
                      <span>{personDisplayName}</span>
                      {personMatchType === 'confirmed' ? (
                        <UserCheck className="h-4 w-4 text-[#6D28D9] shrink-0" />
                      ) : personMatchType === 'suggested' ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#8B5CF6]/45 bg-[#F3EFFE] px-2.5 py-0.5 font-sans text-[11px] font-semibold text-[#51228C]">
                          <Sparkles className="h-3 w-3 text-[#7C3AED]" />
                          Suggested contact · confirm attendee
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#C4B5FD] bg-[#F3EFFE] px-2.5 py-0.5 font-sans text-[11px] font-semibold text-[#51228C]">
                          <AlertCircle className="h-3 w-3 text-[#7C3AED]" />
                          Target role · name to confirm
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[13px] font-medium text-[#6D28D9]">
                      {personRoleSubtitle}
                    </div>
                  </div>
                  {brief.personProfile?.summary && (
                    <BriefHighlightText
                      text={brief.personProfile.summary}
                      multiline
                      sources={resolvedSources}
                      className="text-[13.5px] text-[#272438]"
                    />
                  )}
                  {brief.personProfile?.titleDiscrepancyNote && (
                    <div className="flex flex-wrap items-start gap-2 border-t border-[#E9E3FC] pt-2.5 text-[12.5px] leading-[1.6] text-[#51228C]">
                      {/* The label must agree with the note: a note confirming the title is Known, not Assumed */}
                      <ClaimBadge
                        label={
                          /\b(?:confirmed|verified)\b/i.test(brief.personProfile.titleDiscrepancyNote) &&
                          !/\b(?:discrepan\w*|differs?|conflict\w*|unclear|unconfirmed|not\s+confirmed|mismatch\w*|unverified|could\s+not)\b/i.test(
                            brief.personProfile.titleDiscrepancyNote
                          )
                            ? 'Known'
                            : 'Assumed'
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <BriefHighlightText
                          text={brief.personProfile.titleDiscrepancyNote}
                          sources={resolvedSources}
                        />
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {brief.personProfile && (
                <>
                  {/* Where they have come from — Structured Dated Career Timeline (PDF Page 5) */}
                  {(brief.personProfile.careerTimeline?.length ||
                    brief.personProfile.careerHighlights.length > 0) && (
                    <div className="space-y-3">
                      <h4 className="font-display text-base font-bold text-[#111827]">
                        Where they have come from
                      </h4>
                      <div className="relative space-y-3.5 pl-6 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-[2px] before:bg-[#DDD6FE]">
                        {brief.personProfile.careerTimeline &&
                        brief.personProfile.careerTimeline.length > 0
                          ? brief.personProfile.careerTimeline.map((ms, i, arr) => {
                              const isRecent = i >= arr.length - 2;
                              return (
                                <div key={i} className="print-avoid-break relative text-[13.5px] leading-[1.68] text-[#272438]">
                                  <span
                                    aria-hidden="true"
                                    className={`absolute -left-[24px] top-1.5 h-3.5 w-3.5 rounded-full ${
                                      isRecent
                                        ? 'bg-[#8B5CF6] ring-4 ring-[#8B5CF6]/20'
                                        : 'border-2 border-[#8B5CF6] bg-white'
                                    }`}
                                  />
                                  <div>
                                    <span className="mr-2 inline-block rounded bg-[#F3EFFE] border border-[#8B5CF6]/45 px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-[#6D28D9] align-baseline">
                                      {ms.period}
                                    </span>
                                    <BriefHighlightText text={ms.detail} sources={resolvedSources} />
                                    {(ms.label || ms.sourceName) && (
                                      <span className="ml-2 inline-flex flex-wrap items-center gap-1.5 align-middle">
                                        {ms.label && <ClaimBadge label={ms.label} />}
                                        {ms.sourceName &&
                                          (ms.sourceUrl ? (
                                            <a
                                              href={ms.sourceUrl}
                                              target="_blank"
                                              rel="noreferrer"
                                              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                                            >
                                              {ms.sourceName} <ExternalLink className="h-2.5 w-2.5" />
                                            </a>
                                          ) : (
                                            <span className="text-[11px] text-[#6B7280]">{ms.sourceName}</span>
                                          ))}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          : brief.personProfile.careerHighlights.map((item, i, arr) => {
                              const isRecent = i >= arr.length - 2;
                              return (
                                <div key={i} className="print-avoid-break relative text-[13.5px] leading-[1.68] text-[#272438]">
                                  <span
                                    aria-hidden="true"
                                    className={`absolute -left-[24px] top-1.5 h-3.5 w-3.5 rounded-full ${
                                      isRecent
                                        ? 'bg-[#8B5CF6] ring-4 ring-[#8B5CF6]/20'
                                        : 'border-2 border-[#8B5CF6] bg-white'
                                    }`}
                                  />
                                  <BriefHighlightText text={item} sources={resolvedSources} />
                                </div>
                              );
                            })}
                      </div>
                    </div>
                  )}

                  {/* NOT NEW IN ROLE Callout Box (PDF Page 5) */}
                  {brief.personProfile.tenureWarning && (
                    <div className="print-avoid-break rounded-xl border border-[#8B5CF6]/45 bg-[#F3EFFE] p-4 sm:p-5 space-y-2">
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#6D28D9]">
                        {brief.personProfile.tenureHeading || 'Not New in Role'}
                      </div>
                      <BriefHighlightText
                        text={brief.personProfile.tenureWarning}
                        multiline
                        sources={resolvedSources}
                        className="text-[13.5px] text-[#191626]"
                      />
                    </div>
                  )}

                  {/* What they are known for: 2-Column TRACK RECORD & PUBLIC VOICE (PDF Page 5) */}
                  {(brief.personProfile.trackRecord || brief.personProfile.publicVoice) && (
                    <div className="space-y-3">
                      <h4 className="font-display text-base font-bold text-[#111827]">
                        What they are known for
                      </h4>
                      <div className="grid gap-3.5 md:grid-cols-2">
                        {brief.personProfile.trackRecord && (
                          <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] p-4 sm:p-5 space-y-1.5">
                            <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                              Track Record
                            </div>
                            <BriefHighlightText
                              text={brief.personProfile.trackRecord}
                              multiline
                              sources={resolvedSources}
                              className="text-[13.5px] text-[#272438]"
                            />
                          </div>
                        )}
                        {brief.personProfile.publicVoice && (
                          <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] p-4 sm:p-5 space-y-1.5">
                            <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                              Public Voice
                            </div>
                            <BriefHighlightText
                              text={brief.personProfile.publicVoice}
                              multiline
                              sources={resolvedSources}
                              className="text-[13.5px] text-[#272438]"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* WHAT THEY KNOW COLD Callout */}
                  {brief.personProfile.whatTheyKnowCold && (
                    <div className="print-avoid-break rounded-xl border border-[#8B5CF6]/45 bg-[#F3EFFE] p-4 sm:p-5 space-y-1.5">
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#6D28D9]">
                        What They Know Cold
                      </div>
                      <BriefHighlightText
                        text={brief.personProfile.whatTheyKnowCold}
                        multiline
                        sources={resolvedSources}
                        className="text-[13.5px] text-[#191626]"
                      />
                    </div>
                  )}

                  {/* IN THEIR OWN WORDS (PDF Page 5) */}
                  <div className="print-avoid-break rounded-xl border border-[#8B5CF6]/40 bg-[#F3EFFE] p-4 sm:p-5 space-y-2.5">
                    <div className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#6D28D9]">
                      In Their Own Words
                    </div>
                    {brief.personProfile.inTheirOwnWords ? (
                      <>
                        <BriefHighlightText
                          text={`"${brief.personProfile.inTheirOwnWords.replace(/^["“”']+/, '').replace(/["“”']+$/, '').trim()}"`}
                          multiline
                          sources={resolvedSources}
                          className="font-display text-[15px] sm:text-[16px] italic text-[#111827]"
                        />
                        {brief.personProfile.inTheirOwnWordsSource && (
                          <div className="text-xs font-semibold text-[#6D28D9]">
                            — {brief.personProfile.inTheirOwnWordsSource}
                          </div>
                        )}
                        {brief.personProfile.inTheirOwnWordsCoaching && (
                          <div className="border-t border-[#8B5CF6]/25 pt-2.5">
                            <BriefHighlightText
                              text={brief.personProfile.inTheirOwnWordsCoaching}
                              multiline
                              sources={resolvedSources}
                              className="text-[13px] font-medium text-[#272438]"
                            />
                          </div>
                        )}
                      </>
                    ) : (
                      <BriefHighlightText
                        text={
                          brief.personProfile.inTheirOwnWordsCoaching ||
                          'No direct verbatim public quote was located in public primary sources — mirror ==their exact words== from the first 10 minutes instead of pitching slides.'
                        }
                        multiline
                        sources={resolvedSources}
                        className="text-[13.5px] text-[#272438]"
                      />
                    )}
                  </div>

                  {/* Likely persona: 6 Trait Cards (PDF Page 6) */}
                  {brief.personProfile.traits.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <h4 className="font-display text-base font-bold text-[#111827]">
                          Likely persona
                        </h4>
                        <ClaimBadge label="Assumed" />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {brief.personProfile.traits.map((tr, i) => (
                          <div
                            key={i}
                            className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] p-4 space-y-1.5"
                          >
                            <div className="text-[13.5px] font-bold text-[#111827]">{tr.title}</div>
                            <p className="text-[13px] leading-[1.64] text-[#4A4640]">
                              <BriefHighlightText text={tr.detail} sources={resolvedSources} />
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* How to treat them: 4-Quadrant DO / DO NOT / BEFORE YOU GO IN: VERIFY / DO NOT RAISE */}
              <div className="space-y-3 border-t border-[#E9E3FC] pt-5">
                <h4 className="font-display text-base font-bold text-[#111827]">
                  How to treat them
                </h4>
                {renderHowToTreatThemGrid(false)}
              </div>
            </section>

            {/* 04 · WHAT HAPPENED THIS YEAR */}
            {brief.yearTimeline && brief.yearTimeline.length > 0 && (
              <section id="brief-m4" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-5">
                {renderSectionHeader(
                  '04',
                  'What happened this year',
                  <BriefHighlightText
                    text={
                      brief.yearTimelineHygieneCheck ||
                      'No public cyber incident, regulator action, or change of technology leadership was found in the last 12 months.'
                    }
                    sources={resolvedSources}
                  />
                )}

                <div className="relative space-y-4 pl-6 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-[2px] before:bg-[#DDD6FE]">
                  {brief.yearTimeline.map((item, idx) => (
                    <div
                      key={idx}
                      className="print-avoid-break relative rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] p-4 space-y-2"
                    >
                      {/* Solid gold dot for isMajor vs hollow gold ring for standard events (PDF pp. 6–7) */}
                      <span
                        aria-hidden="true"
                        className={`absolute -left-[24px] top-5 h-3.5 w-3.5 rounded-full ${
                          item.isMajor
                            ? 'bg-[#8B5CF6] ring-4 ring-[#8B5CF6]/25'
                            : 'border-2 border-[#8B5CF6] bg-white'
                        }`}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`rounded-md px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider tabular-nums ${
                            item.isMajor
                              ? 'bg-[#111827] text-[#C4B5FD]'
                              : 'border border-[#8B5CF6]/45 bg-[#F3EFFE] text-[#6D28D9]'
                          }`}
                        >
                          {item.date}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ClaimBadge label={item.label} />
                          <SourceTypeBadge sourceType={item.sourceType} />
                          {item.sourceName &&
                            (item.sourceUrl ? (
                              <a
                                href={item.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                              >
                                {item.sourceName} <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ) : (
                              <span className="text-[11px] text-[#6B7280]">{item.sourceName}</span>
                            ))}
                        </div>
                      </div>
                      <BriefHighlightText
                        text={item.event}
                        multiline
                        sources={resolvedSources}
                        className="text-[13.5px] text-[#191626]"
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* ============================================================
              CUT-OFF BAND 3 (.rr-band-white): 05 Account in five answers + 06 Our point of view
          ============================================================ */}
          <div className="rr-band-white !mt-0 pt-8 pb-8 space-y-6">
            {/* 05 · THE ACCOUNT IN FIVE ANSWERS */}
            {(brief.fiveAnswers?.length || brief.techEstate?.tiles?.length) && (
              <section id="brief-m5" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-6">
                {renderSectionHeader('05', 'The account in five answers')}

                {renderCompanyCheckStrip()}

                {/* Account At A Glance KPI Tiles & Dated Leadership Quotes inside Full Brief Section 05 */}
                {brief.accountAtAGlance && (
                  <div className="space-y-4">
                    {brief.accountAtAGlance.entitySummary && (
                      <div className="text-[13.5px] leading-[1.68] text-[#272438]">
                        <BriefHighlightText
                          text={brief.accountAtAGlance.entitySummary}
                          multiline
                          sources={resolvedSources}
                        />
                      </div>
                    )}
                    {brief.accountAtAGlance.kpiTiles.length > 0 &&
                      renderKpiTilesGrid(brief.accountAtAGlance.kpiTiles, 'full')}
                    {brief.accountAtAGlance.datedExecutiveQuotes &&
                      brief.accountAtAGlance.datedExecutiveQuotes.length > 0 && (
                        <div className="print-avoid-break rounded-xl border border-[#8B5CF6]/40 bg-[#F3EFFE] p-4 sm:p-5 space-y-2.5">
                          <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                            Their words, dated · Use two of these and you sound like an insider
                          </div>
                          <div className="space-y-2.5">
                            {brief.accountAtAGlance.datedExecutiveQuotes.map((q, idx) => (
                              <div
                                key={idx}
                                className="grid gap-2 sm:grid-cols-[minmax(0,0.42fr)_minmax(0,0.58fr)] items-baseline border-t border-[#8B5CF6]/20 pt-2.5 first:border-t-0 first:pt-0 text-[13px]"
                              >
                                <span className="font-semibold text-[#111827]">
                                  &ldquo;{sanitizeBriefText(q.quote).replace(/^["“]|["”]$/g, '')}&rdquo;
                                </span>
                                <span className="text-[#4A4640]">
                                  <BriefHighlightText text={q.speakerAndContext} sources={resolvedSources} />
                                  {q.date && !q.speakerAndContext.includes(q.date) ? (
                                    <span className="ml-1.5 inline-block rounded bg-white/80 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#6D28D9] tabular-nums">
                                      {q.date}
                                    </span>
                                  ) : null}{' '}
                                  <ClaimBadge label={q.label} />
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                )}

                {brief.sellerRelationship && (
                  <div
                    className={`print-avoid-break rounded-xl border p-4 space-y-2 ${
                      brief.sellerRelationship.isExistingPartnerOrCustomer
                        ? 'border-[#8B5CF6]/55 bg-[#F3EFFE]'
                        : 'border-[#E9E3FC] bg-[#F8F9FC]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                        Relationship With {sellerProfile.companyName}
                      </span>
                      <ClaimBadge label={brief.sellerRelationship.label} />
                    </div>
                    <div className="font-display text-[15px] font-semibold leading-snug text-[#111827]">
                      {formatRelationshipStatus(brief.sellerRelationship.status)}
                    </div>
                    <BriefHighlightText
                      text={brief.sellerRelationship.detail}
                      multiline
                      sources={resolvedSources}
                      className="text-[13px] text-[#374151]"
                    />
                  </div>
                )}

                {/* 5 Numbered Q&A Cards (PDF Pages 7–8) */}
                {brief.fiveAnswers && brief.fiveAnswers.length > 0 && (
                  <div className="space-y-3.5">
                    {brief.fiveAnswers.map((item, idx) => {
                      const elapsedYear = detectElapsedTargetYear(
                        `${item.answer} ${item.implication || ''}`,
                        currentYear
                      );
                      return (
                        <div
                          key={idx}
                          className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] p-4 sm:p-5 flex items-start gap-3.5"
                        >
                          <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#8B5CF6]/50 bg-[#111827] text-xs font-bold text-[#C4B5FD]">
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="font-display text-[15px] sm:text-base font-bold text-[#111827]">
                                {sanitizeBriefText(stripLeadingNumber(item.question))}
                              </h4>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {elapsedYear && <ElapsedTargetYearPill year={elapsedYear} />}
                                <ClaimBadge label={item.label} />
                                {item.sourceName &&
                                  (item.sourceUrl ? (
                                    <a
                                      href={item.sourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                                    >
                                      {item.sourceName} <ExternalLink className="h-2.5 w-2.5" />
                                    </a>
                                  ) : (
                                    <span className="text-[11px] text-[#6B7280]">{item.sourceName}</span>
                                  ))}
                              </div>
                            </div>
                            <BriefHighlightText
                              text={item.answer}
                              multiline
                              sources={resolvedSources}
                              className="text-[13.5px] text-[#272438]"
                            />
                            {item.implication && (
                              <div className="border-l-2 border-[#8B5CF6] pl-3 pt-0.5 space-y-1">
                                <BriefHighlightText
                                  text={item.implication}
                                  multiline
                                  sources={resolvedSources}
                                  className="text-[13px] font-medium text-[#51228C]"
                                />
                                {item.implicationLabel && (
                                  <div className="pt-0.5">
                                    <ClaimBadge label={item.implicationLabel} />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Their technology, from public sources (PDF Page 8) */}
                {brief.techEstate && brief.techEstate.tiles.length > 0 && (
                  <div className="space-y-4 border-t border-[#E9E3FC] pt-5">
                    <div className="flex items-center gap-2">
                      <Cpu className="h-4 w-4 text-[#6D28D9]" />
                      <h4 className="font-display text-base sm:text-lg font-bold text-[#111827]">
                        Their technology, from public sources
                      </h4>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {brief.techEstate.tiles.map((tile, i) => (
                        <div
                          key={i}
                          className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] p-4 space-y-2 flex flex-col justify-between"
                        >
                          <div className="space-y-2">
                            <div className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
                              {tile.category}
                            </div>
                            <p className="text-[13px] leading-[1.64] text-[#272438]">
                              <BriefHighlightText text={tile.detail} sources={resolvedSources} />
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <ClaimBadge label={tile.label} />
                            {tile.sourceName &&
                              (tile.sourceUrl ? (
                                <a
                                  href={tile.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-[#6D28D9] hover:underline"
                                >
                                  {tile.sourceName} <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              ) : (
                                <span className="text-[10.5px] text-[#6B7280]">{tile.sourceName}</span>
                              ))}
                          </div>
                        </div>
                      ))}
                    </div>

                    {brief.techEstate.clearOutNote && (
                      <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] px-4 py-3.5 text-[13px] text-[#4A4640]">
                        <BriefHighlightText
                          text={brief.techEstate.clearOutNote}
                          multiline
                          sources={resolvedSources}
                        />
                      </div>
                    )}

                    <div className="glass-tint-violet print-avoid-break rounded-xl border-[#8B5CF6]/40 p-4 sm:p-5 text-[13.5px] text-[#111827]">
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9] mb-1">
                        What it means for you
                      </div>
                      <BriefHighlightText
                        text={brief.techEstate.whatItMeansForYou}
                        multiline
                        sources={resolvedSources}
                      />
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* 06 · OUR POINT OF VIEW */}
            {(brief.pointOfView || (brief.mappingRows && brief.mappingRows.length > 0)) && (
              <section id="brief-m6" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-6">
                {renderSectionHeader(
                  '06',
                  'Our point of view',
                  `It sits where three things meet: what ${account.name}'s leaders want, what the numbers allow, and where ${sellerProfile.companyName} fits.`,
                  <Compass className="h-5 w-5 text-[#6D28D9] hidden sm:block" />
                )}

                {brief.pointOfView && (() => {
                  const wantElapsedYear = detectElapsedTargetYear(
                    brief.pointOfView.whatTheyWant,
                    currentYear
                  );
                  const thesisElapsedYear = detectElapsedTargetYear(
                    brief.pointOfView.thesis,
                    currentYear
                  );
                  const testQElapsedYear = detectElapsedTargetYear(
                    safePointOfViewTestQuestion,
                    currentYear
                  );
                  return (
                    <div className="space-y-4">
                      {/* 3 Editorial Pillars: WHAT THEY WANT · WHAT THE NUMBERS ALLOW · WHERE YOU FIT */}
                      <div className="grid gap-3.5 md:grid-cols-3">
                        <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] p-4 sm:p-5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                              What They Want
                            </span>
                            {wantElapsedYear && <ElapsedTargetYearPill year={wantElapsedYear} />}
                          </div>
                          <BriefHighlightText
                            text={brief.pointOfView.whatTheyWant}
                            multiline
                            sources={resolvedSources}
                            className="text-[13.5px] text-[#191626]"
                          />
                        </div>
                        <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] p-4 sm:p-5 space-y-2">
                          <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                            What the Numbers Allow
                          </div>
                          <BriefHighlightText
                            text={brief.pointOfView.whatNumbersAllow}
                            multiline
                            sources={resolvedSources}
                            className="text-[13.5px] text-[#191626]"
                          />
                        </div>
                        <div className="print-avoid-break rounded-xl border border-[#12804A]/22 bg-[#F2F8F5] p-4 sm:p-5 space-y-2">
                          <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#12804A]">
                            Where You Fit
                          </div>
                          <BriefHighlightText
                            text={brief.pointOfView.whereYouFit}
                            multiline
                            sources={resolvedSources}
                            className="text-[13.5px] text-[#191626]"
                          />
                        </div>
                      </div>

                      {/* Obsidian OUR POINT OF VIEW & TEST IT (PDF Page 9) */}
                      <div className="claret-velvet-hero print-avoid-break rounded-2xl p-5 sm:p-6 text-[#F8F9FC] space-y-4">
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#C4B5FD]">
                              Our Point of View
                            </span>
                            <ClaimBadge label="Hypothesis" />
                            {thesisElapsedYear && <ElapsedTargetYearPill year={thesisElapsedYear} dark />}
                          </div>
                          <BriefHighlightText
                            text={brief.pointOfView.thesis}
                            dark
                            multiline
                            sources={resolvedSources}
                            className="font-display text-[15px] sm:text-[17px] font-medium text-[#F8F9FC]"
                          />
                        </div>
                        {safePointOfViewTestQuestion && (
                          <div className="rounded-xl border border-[#8B5CF6]/40 bg-black/45 px-4 py-3.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C4B5FD]">
                                Test It
                              </span>
                              {testQElapsedYear && <ElapsedTargetYearPill year={testQElapsedYear} dark />}
                            </div>
                            <p className="text-[13.5px] sm:text-[14.5px] font-semibold leading-[1.66] text-[#F8F9FC]">
                              <BriefHighlightText
                                text={safePointOfViewTestQuestion}
                                dark
                                sources={resolvedSources}
                              />
                            </p>
                          </div>
                        )}
                      </div>

                      {brief.pointOfView.fallbackPivot && (
                        <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] px-4 py-3.5 text-[13px] text-[#4A4640]">
                          <span className="font-bold text-[#111827]">Fallback pivot: </span>
                          <BriefHighlightText
                            text={brief.pointOfView.fallbackPivot}
                            sources={resolvedSources}
                          />
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* From the CEO's goals to your questions — Clean 3-Row 5-Column Table (PDF Pages 9–10) */}
                {brief.mappingRows && brief.mappingRows.length > 0 && (
                  <div className="space-y-3 border-t border-[#E9E3FC] pt-5">
                    <div>
                      <h4 className="font-display text-base sm:text-lg font-bold text-[#111827]">
                        From the CEO&apos;s goals to your questions
                      </h4>
                      <p className="mt-0.5 text-[13px] text-[#4B5563]">
                        What leadership wants, followed down to {personFirstName}, their likely problem, where you fit, and the question that tests it.
                      </p>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[#E9E3FC] bg-white">
                      <table className="w-full min-w-[720px] border-collapse text-left text-[12.5px] leading-[1.6]">
                        <thead>
                          <tr className="border-b border-[#E9E3FC] bg-[#F3EFFE] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                            <th className="px-4 py-3 w-[20%]">CEO Goal</th>
                            <th className="px-4 py-3 w-[19%]">Buyer Priority</th>
                            <th className="px-4 py-3 w-[21%]">Likely Problem</th>
                            <th className="px-4 py-3 w-[19%]">Where You Fit</th>
                            <th className="px-4 py-3 w-[21%]">Question to Test It</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#ECEEF4]">
                          {brief.mappingRows.map((row, idx) => {
                            const goalElapsedYear = detectElapsedTargetYear(row.companyGoal, currentYear);
                            const priorityElapsedYear = detectElapsedTargetYear(
                              row.personaPriority,
                              currentYear
                            );
                            const safeRowQuestion = doNotRaiseMatcher.matches(row.questionToTest)
                              ? resolvedBridge.questions[idx] ||
                                resolvedBridge.questions[0] ||
                                'Which active priority has executive sponsorship this quarter?'
                              : row.questionToTest;
                            const questionElapsedYear = detectElapsedTargetYear(
                              safeRowQuestion,
                              currentYear
                            );
                            return (
                              <tr key={idx} className="print-avoid-break align-top hover:bg-[#F3EFFE]">
                                <td className="px-4 py-4 space-y-2">
                                  <div className="flex items-start gap-2">
                                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#111827] text-[10px] font-bold text-[#C4B5FD]">
                                      {idx + 1}
                                    </span>
                                    <span className="font-bold text-[#111827]">
                                      <BriefHighlightText text={row.companyGoal} sources={resolvedSources} />
                                    </span>
                                  </div>
                                  <div className="pl-7 flex flex-wrap items-center gap-1.5">
                                    <ClaimBadge label={row.goalLabel} />
                                    {goalElapsedYear && <ElapsedTargetYearPill year={goalElapsedYear} />}
                                  </div>
                                </td>
                                <td className="px-4 py-4 space-y-2 text-[#272438]">
                                  <div>
                                    <BriefHighlightText text={row.personaPriority} sources={resolvedSources} />
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {row.personaPriorityLabel && (
                                      <ClaimBadge label={row.personaPriorityLabel} />
                                    )}
                                    {priorityElapsedYear && (
                                      <ElapsedTargetYearPill year={priorityElapsedYear} />
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-4 space-y-2 text-[#272438]">
                                  <div>
                                    <BriefHighlightText text={row.likelyProblem} sources={resolvedSources} />
                                  </div>
                                  {row.likelyProblemLabel && (
                                    <div>
                                      <ClaimBadge label={row.likelyProblemLabel} />
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-4 text-[#14392B]">
                                  <BriefHighlightText text={row.whereYouFit} sources={resolvedSources} />
                                </td>
                                <td className="px-4 py-4 bg-[#F3EFFE] space-y-2 font-semibold text-[#111827]">
                                  <div>
                                    &ldquo;
                                    <BriefHighlightText
                                      text={safeRowQuestion.replace(/^["“”']+/, '').replace(/["“”']+$/, '').trim()}
                                      sources={resolvedSources}
                                    />
                                    &rdquo;
                                  </div>
                                  {questionElapsedYear && (
                                    <ElapsedTargetYearPill year={questionElapsedYear} />
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <p className="text-[12.5px] font-medium italic text-[#4B5563]">
                      {brief.mappingRows.length > 1
                        ? `Bring row 1 to the meeting. Keep rows 2–${brief.mappingRows.length} for when they open the door.`
                        : brief.pointOfView?.mappingCue ||
                          'Bring row 1 to the meeting and test it before pitching.'}
                    </p>
                  </div>
                )}
              </section>
            )}
          </div>

          {/* ============================================================
              CUT-OFF BAND 4 (.rr-band-champagne): 07 Who decides + 08 After the meeting + Sources
          ============================================================ */}
          <div className="rr-band-champagne !mt-0 pt-8 pb-10 space-y-6">
            {/* 07 · WHO DECIDES */}
            <section id="brief-m7" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-6">
              {renderSectionHeader(
                '07',
                'Who decides',
                'Buying committee, sponsor path, and what they could choose instead.',
                <Users className="h-5 w-5 text-[#6D28D9] hidden sm:block" />
              )}

              {/* Buying Committee Table (PDF Page 10) */}
              {brief.decisionMakers && brief.decisionMakers.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-[#E9E3FC] bg-white">
                  <table className="w-full min-w-[600px] border-collapse text-left text-[13px] leading-[1.64]">
                    <thead>
                      <tr className="border-b border-[#E9E3FC] bg-[#F3EFFE] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                        <th className="px-4 py-3 w-[30%]">Person</th>
                        <th className="px-4 py-3 w-[50%]">Role in the Decision</th>
                        <th className="px-4 py-3 w-[20%]">Evidence</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECEEF4]">
                      {brief.decisionMakers.map((dm, idx) => (
                        <tr key={idx} className="print-avoid-break align-top hover:bg-[#F3EFFE]">
                          <td className="px-4 py-3.5 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-[#111827]">{dm.name}</span>
                              {dm.badgeTag && (
                                <span className="rounded bg-[#111827] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-[#C4B5FD]">
                                  {dm.badgeTag}
                                </span>
                              )}
                            </div>
                            <div className="text-[12px] text-[#4A4640]">
                              {cleanStakeholderTitle(dm.title, dm.statusNote)}
                            </div>
                            {dm.statusNote && (
                              <div className="text-[11px] font-semibold text-[#6D28D9]">
                                {dm.statusNote}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-[#272438]">
                            <BriefHighlightText
                              text={dm.roleInDecision}
                              multiline
                              sources={resolvedSources}
                            />
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <ClaimBadge label={dm.label} />
                              {dm.sourceName &&
                                (dm.sourceUrl ? (
                                  <a
                                    href={dm.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                                  >
                                    {dm.sourceName} <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                ) : (
                                  <span className="text-[11px] text-[#6B7280]">{dm.sourceName}</span>
                                ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Who else to reach — Ordered Sponsor-Path List (PDF Pages 10–11) */}
              {brief.whoElseToReach && brief.whoElseToReach.length > 0 && (
                <div className="space-y-3 border-t border-[#E9E3FC] pt-5">
                  <div>
                    <h4 className="font-display text-base font-bold text-[#111827]">
                      Who else to reach
                    </h4>
                    <p className="mt-0.5 text-[13px] text-[#4B5563]">
                      Keep {personFirstName} as your sponsor and do not go around them. Open these threads with their help, in this order.
                    </p>
                  </div>
                  <div className="space-y-2.5">
                    {brief.whoElseToReach.map((w, idx) => (
                      <div
                        key={idx}
                        className="print-avoid-break flex items-start gap-3.5 rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] px-4 py-3.5"
                      >
                        <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#8B5CF6]/45 bg-[#111827] text-xs font-bold text-[#C4B5FD]">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[13.5px] font-bold text-[#111827]">{w.role}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <ClaimBadge label={w.label} />
                              {w.sourceUrl && (
                                <a
                                  href={w.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#6D28D9] hover:underline"
                                >
                                  Source <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              )}
                            </div>
                          </div>
                          <p className="text-[13px] leading-[1.64] text-[#4A4640]">
                            <BriefHighlightText text={w.reason} sources={resolvedSources} />
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* People Map Structural Insights, Missing Roles (GAP), Profile Warning & Internal Warm Intro */}
              {brief.peopleMapInsights && (
                <div className="space-y-4">
                  {brief.peopleMapInsights.structuralFact && (
                    <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] px-4 py-3 text-[13px] text-[#272438]">
                      <strong className="text-[#111827]">The structural fact worth carrying in:</strong>{' '}
                      <BriefHighlightText text={brief.peopleMapInsights.structuralFact} sources={resolvedSources} />
                    </div>
                  )}

                  {brief.peopleMapInsights.missingRoles &&
                    brief.peopleMapInsights.missingRoles.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6B7280]">
                          Key roles not publicly named
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          {brief.peopleMapInsights.missingRoles.map((mr, idx) => (
                            <div
                              key={idx}
                              className="print-avoid-break rounded-xl border border-dashed border-[#8B5CF6]/60 bg-[#F3EFFE] p-4 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[13.5px] text-[#111827]">{mr.roleTitle}</span>
                                <span className="rounded bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#6D28D9]">
                                  {mr.actionTag || 'ASK'}
                                </span>
                              </div>
                              <p className="text-[12.5px] leading-relaxed text-[#4A4640]">
                                <BriefHighlightText text={mr.whyItMatters} sources={resolvedSources} />
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {brief.peopleMapInsights.profileVerificationWarning && (
                    <div className="print-avoid-break rounded-xl border border-[#8B5CF6]/50 bg-[#F3EFFE] p-4 space-y-1">
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                        Before You Name Anyone · Profile Warning
                      </div>
                      <BriefHighlightText
                        text={brief.peopleMapInsights.profileVerificationWarning}
                        multiline
                        sources={resolvedSources}
                        className="text-[13px] text-[#272438]"
                      />
                    </div>
                  )}

                  {brief.peopleMapInsights.internalWarmIntroTip && (
                    <div className="print-avoid-break rounded-xl border border-[#12804A]/25 bg-[#F3F9F6] p-4 space-y-1">
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#12804A]">
                        One For Your Own Side
                      </div>
                      <BriefHighlightText
                        text={brief.peopleMapInsights.internalWarmIntroTip}
                        multiline
                        sources={resolvedSources}
                        className="text-[13px] text-[#18382B]"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Dark Obsidian ASK [NAME] Verbatim Referral Box (PDF Page 11) */}
              {brief.whoElseToReachReferralAsk && (
                <div className="claret-velvet-hero print-avoid-break rounded-xl px-5 py-4 text-[#F8F9FC]">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C4B5FD]">
                    Ask {personFirstName}
                  </div>
                  <p className="font-display mt-1.5 text-[14.5px] sm:text-[15.5px] font-medium leading-[1.62] text-[#F8F9FC]">
                    <BriefHighlightText text={brief.whoElseToReachReferralAsk} dark sources={resolvedSources} />
                  </p>
                </div>
              )}

              {/* What they could choose instead — Competitive Alternatives */}
              {brief.alternatives && brief.alternatives.length > 0 && (
                <div className="space-y-3 border-t border-[#E9E3FC] pt-5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-display text-base font-bold text-[#111827]">
                      What they could choose instead
                    </h4>
                    <button
                      type="button"
                      onClick={() => setAlternativesOpen((v) => !v)}
                      className="no-print text-xs font-semibold text-[#6D28D9] hover:underline cursor-pointer"
                    >
                      {alternativesOpen ? 'Hide' : `Show ${brief.alternatives.length}`}
                    </button>
                  </div>
                  {alternativesOpen && (
                    <div className="grid gap-3 md:grid-cols-2">
                      {brief.alternatives.map((alt) => (
                        <div
                          key={alt.name}
                          className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F8F9FC] p-4 text-[13px] leading-[1.64] space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#111827]">{alt.name}</span>
                            <ClaimBadge label={alt.label} />
                          </div>
                          <p className="text-[#4A4640]">
                            <strong className="text-[#111827]">Why them:</strong>{' '}
                            <BriefHighlightText text={alt.whyThem} sources={resolvedSources} />
                          </p>
                          <p className="text-[#12804A]">
                            <strong>Where you win:</strong>{' '}
                            <BriefHighlightText text={alt.whereYouWin} sources={resolvedSources} />
                          </p>
                          <p className="text-[#6D28D9]">
                            <strong>At risk:</strong>{' '}
                            <BriefHighlightText text={alt.whereAtRisk} sources={resolvedSources} />
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 08 · AFTER THE MEETING: IS THERE A DEAL? (PDF Page 11) */}
            {brief.postMeetingCheck && (
              <section id="brief-m8" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-5">
                {renderSectionHeader(
                  '08',
                  'After the meeting: is there a deal?',
                  'Fill this in within an hour of leaving. Three answers decide whether to pursue.'
                )}

                {/* Strategic Missing Document Insight (from Account At A Glance) */}
                {brief.accountAtAGlance?.missingDocumentInsight && (
                  <div className="print-avoid-break rounded-xl border border-[#8B5CF6]/50 bg-[#F3EFFE] p-4 sm:p-5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.15em] text-[#6D28D9]">
                        A Document That Should Exist and Does Not
                      </span>
                      {brief.accountAtAGlance.missingDocumentLabel && (
                        <ClaimBadge label={brief.accountAtAGlance.missingDocumentLabel} />
                      )}
                    </div>
                    <BriefHighlightText
                      text={brief.accountAtAGlance.missingDocumentInsight}
                      multiline
                      sources={resolvedSources}
                      className="text-[13px] text-[#272438]"
                    />
                  </div>
                )}

                {/* Pre-Meeting Qualification as Evidence Table (MEDDPICC / BANT) */}
                {brief.qualificationEvidence && brief.qualificationEvidence.length > 0 && (
                  <div className="space-y-3 border-t border-[#E9E3FC] pt-5">
                    <div>
                      <h4 className="font-display text-base sm:text-lg font-bold text-[#111827]">
                        Qualification, as evidence ({activeFrameworkLabel})
                      </h4>
                      <p className="mt-0.5 text-[12.5px] text-[#4B5563]">
                        Before the meeting, nothing can be higher than Hypothesis. The right column is what must be true before commit.
                      </p>
                    </div>
                    <div className="overflow-x-auto rounded-xl border border-[#E9E3FC] bg-white">
                      <table className="w-full min-w-[640px] border-collapse text-left text-[12.5px] leading-[1.6]">
                        <thead>
                          <tr className="border-b border-[#E9E3FC] bg-[#F3EFFE] text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                            <th className="px-4 py-3 w-[18%]">Element</th>
                            <th className="px-4 py-3 w-[54%]">Where it stands now &amp; the question that moves it</th>
                            <th className="px-4 py-3 w-[28%]">Evidence needed before commit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#ECEEF4]">
                          {brief.qualificationEvidence.map((row, idx) => {
                            const showQuestion =
                              Boolean(row.questionToMoveIt) &&
                              !doNotRaiseMatcher.matches(row.questionToMoveIt);
                            const qElapsedYear = showQuestion
                              ? detectElapsedTargetYear(row.questionToMoveIt, currentYear)
                              : null;
                            return (
                              <tr key={idx} className="print-avoid-break align-top hover:bg-[#F3EFFE]">
                                <td className="px-4 py-3.5 space-y-1.5">
                                  <div className="font-bold text-[#111827]">{row.element}</div>
                                  <span
                                    className={`inline-block rounded px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider ${
                                      row.status === 'HYPOTHESIS'
                                        ? 'bg-[#F3EFFE] text-[#6D28D9] border border-[#8B5CF6]/40'
                                        : row.status === 'KNOWN'
                                          ? 'bg-[#E7F8EE] text-[#12804A] border border-[#12804A]/25'
                                          : 'bg-[#F3EFFE] text-[#4B5563] border border-[#ECEEF4]'
                                    }`}
                                  >
                                    {row.status}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5 space-y-1.5 text-[#272438]">
                                  <div>
                                    <BriefHighlightText text={row.whereItStands} sources={resolvedSources} />
                                  </div>
                                  {showQuestion && row.questionToMoveIt && (
                                    <div className="space-y-1 text-[#111827]">
                                      <div>
                                        <strong className="font-semibold">Ask:</strong> &ldquo;
                                        {sanitizeBriefText(row.questionToMoveIt).replace(/^["“]|["”]$/g, '')}&rdquo;
                                      </div>
                                      {qElapsedYear && <ElapsedTargetYearPill year={qElapsedYear} />}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 text-[#4A4640]">
                                  {sanitizeBriefText(row.evidenceNeededBeforeCommit)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="space-y-3 print-avoid-break">
                  <div className="rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] p-4 sm:p-5 space-y-2">
                    <div className="text-[14px] font-bold text-[#111827]">
                      1. The pain, in their words
                    </div>
                    <BriefHighlightText
                      text={brief.postMeetingCheck.painPrompt}
                      multiline
                      sources={resolvedSources}
                      className="text-[13px] text-[#4A4640]"
                    />
                    <div aria-hidden="true" className="pt-2 border-b border-dashed border-[#C4B5FD]" />
                  </div>

                  <div className="rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] p-4 sm:p-5 space-y-2">
                    <div className="text-[14px] font-bold text-[#111827]">
                      2. Who owns the budget and who signs
                    </div>
                    <BriefHighlightText
                      text={brief.postMeetingCheck.budgetPrompt}
                      multiline
                      sources={resolvedSources}
                      className="text-[13px] text-[#4A4640]"
                    />
                    <div aria-hidden="true" className="pt-2 border-b border-dashed border-[#C4B5FD]" />
                  </div>

                  <div className="rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] p-4 sm:p-5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[14px] font-bold text-[#111827]">3. When it lands</div>
                      {brief.postMeetingCheck.timingLabel && (
                        <ClaimBadge label={brief.postMeetingCheck.timingLabel} />
                      )}
                    </div>
                    <BriefHighlightText
                      text={brief.postMeetingCheck.timingPrompt}
                      multiline
                      sources={resolvedSources}
                      className="text-[13px] text-[#4A4640]"
                    />
                    <div aria-hidden="true" className="pt-2 border-b border-dashed border-[#C4B5FD]" />
                  </div>
                </div>

                {/* Pursue / Nurture / Drop for now Verdict Cards */}
                <div className="grid gap-3.5 md:grid-cols-3 text-[13px] leading-[1.64]">
                  <div className="print-avoid-break rounded-xl border border-[#12804A]/25 bg-[#EFF7F3] p-4">
                    <div className="font-bold text-[#12804A]">Pursue</div>
                    <p className="mt-1.5 text-[#14392B]">
                      <BriefHighlightText text={brief.postMeetingCheck.pursueCriteria} sources={resolvedSources} />
                    </p>
                  </div>
                  <div className="print-avoid-break rounded-xl border border-[#8B5CF6]/40 bg-[#F3EFFE] p-4">
                    <div className="font-bold text-[#6D28D9]">Nurture</div>
                    <p className="mt-1.5 text-[#51228C]">
                      <BriefHighlightText text={brief.postMeetingCheck.nurtureCriteria} sources={resolvedSources} />
                    </p>
                  </div>
                  <div className="print-avoid-break rounded-xl border border-[#8C2434]/22 bg-[#FDF3F4] p-4">
                    <div className="font-bold text-[#8C2434]">Drop for now</div>
                    <p className="mt-1.5 text-[#5C1A25]">
                      <BriefHighlightText text={brief.postMeetingCheck.dropCriteria} sources={resolvedSources} />
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* SOURCES · EVERY CLAIM, WITH ITS SOURCE (PDF Page 13) */}
            <section id="brief-sources" className="glass-card scroll-mt-24 rounded-2xl p-5 sm:p-7 space-y-5">
              <div className="border-b border-[#8B5CF6]/30 pb-3.5">
                <h3 className="font-display flex flex-wrap items-baseline gap-2.5 text-xl sm:text-[23px] font-bold tracking-tight text-[#111827]">
                  <span className="text-[11.5px] font-bold uppercase tracking-[0.18em] text-[#6D28D9]">
                    Sources
                  </span>
                  <span>Every claim, with its source</span>
                </h3>
              </div>

              {resolvedSources.length > 0 && (
                <ol className="space-y-3">
                  {resolvedSources.map((src) => (
                    <li
                      key={src.number + src.url}
                      id={`source-${src.number}`}
                      className="print-avoid-break flex items-start gap-2.5 text-[13px] leading-[1.6] border-b border-[#F3EFFE] pb-2.5 last:border-b-0 last:pb-0"
                    >
                      <span className="shrink-0 font-bold text-[#6D28D9] tabular-nums w-7">
                        {src.number}.
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-[#111827] underline decoration-[#8B5CF6]/65 underline-offset-2 hover:text-[#6D28D9] break-words"
                          >
                            {src.title}
                          </a>
                          <span className="text-[#6B7280]">· {src.sourceName}</span>
                          <SourceTypeBadge sourceType={src.sourceType} />
                          <span className="text-[#6B7280]">· {src.publishedDate}</span>
                        </div>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[#6D28D9] hover:underline break-all"
                        >
                          <span>{src.url}</span>
                          <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                        </a>
                      </div>
                    </li>
                  ))}
                </ol>
              )}

              {/* Searched and not found Honesty Log (PDF Pages 13–14) */}
              {brief.searchedNotFound && brief.searchedNotFound.length > 0 && (
                <div className="print-avoid-break rounded-xl border border-[#E9E3FC] bg-[#F3EFFE] p-4 sm:p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-[#111827]">
                      <SearchX className="h-4 w-4 text-[#6D28D9]" />
                      Searched and not found
                    </div>
                    <button
                      type="button"
                      onClick={() => setSearchedNotFoundOpen((v) => !v)}
                      className="no-print text-[11.5px] font-semibold text-[#6D28D9] hover:underline cursor-pointer"
                    >
                      {searchedNotFoundOpen ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  {searchedNotFoundOpen && (
                    <div className="space-y-1.5 text-[12.5px] leading-[1.64] text-[#4B5563]">
                      <p className="text-[12px] text-[#6B7280]">
                        Directory and contact-database sites were not used as evidence.
                      </p>
                      <ul className="space-y-1.5">
                        {brief.searchedNotFound.map((item, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#8B5CF6]" />
                            <span>
                              <BriefHighlightText text={item} sources={resolvedSources} />
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Categorized Evidence Log (Interactive Explorer — hidden from PDF print via no-print) */}
            <section
              id="brief-evidence-sections"
              className="glass-card no-print scroll-mt-24 overflow-hidden rounded-2xl !p-0"
            >
              <button
                type="button"
                aria-expanded={claimsEvidenceOpen}
                onClick={() => setClaimsEvidenceOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 px-5 py-4 sm:px-7 sm:py-5 text-left transition hover:bg-[#F8F9FC]/70 cursor-pointer"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-[#6D28D9]" />
                    <h3 className="font-display text-base sm:text-lg font-bold text-[#111827]">
                      Categorized Evidence Log ({brief.sections.length} Sections)
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-[#6B7280]">
                    Inspect every individual claim grouped by section with verification label, source category, date, and direct link.
                  </p>
                </div>
                <span className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold">
                  {claimsEvidenceOpen ? 'Hide Claims' : 'Inspect Claims'}
                  {claimsEvidenceOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </span>
              </button>

              {claimsEvidenceOpen && (
                <div className="animate-accordion space-y-2.5 border-t border-[#ECEEF4] p-4 sm:p-6">
                  {brief.sections.map((sec) => {
                    const isSectionOpen = Boolean(expandedSections[sec.id]);
                    return (
                      <div
                        key={sec.id}
                        id={sec.id}
                        className={`rounded-xl border border-[#ECEEF4] bg-[#F8F9FC]/90 overflow-hidden transition ${
                          isSectionOpen ? 'ring-1 ring-[#8B5CF6]/35 border-[#8B5CF6]/45' : ''
                        }`}
                      >
                        <button
                          type="button"
                          aria-expanded={isSectionOpen}
                          onClick={() => toggleSection(sec.id)}
                          className="flex w-full items-center justify-between gap-2.5 px-4 py-3 text-left transition hover:bg-white/70 cursor-pointer"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span
                              className={`compact-pill inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${
                                isSectionOpen
                                  ? 'bg-[#191626] text-[#C4B5FD]'
                                  : 'border border-[#8B5CF6]/35 bg-[#F3EFFE] text-[#6D28D9]'
                              }`}
                            >
                              {sec.number}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="font-display text-sm font-bold text-[#111827] truncate">{sec.title}</div>
                              <div className="text-[11px] text-[#6B7280] truncate">
                                {stripHighlightMarkup(sec.summary)}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="rounded-md border border-[#ECEEF4] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#4B5563]">
                              {sec.claims.length} {sec.claims.length === 1 ? 'claim' : 'claims'}
                            </span>
                            {isSectionOpen ? (
                              <ChevronUp className="h-4 w-4 text-[#6D28D9]" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-[#6B7280]" />
                            )}
                          </div>
                        </button>

                        {isSectionOpen && (
                          <div className="space-y-2.5 border-t border-[#ECEEF4] p-4">
                            {sec.claims.map((claim) => {
                              const isOpen = !!expandedClaims[claim.id];
                              const claimDateAudit = resolveClaimDateAudit(
                                claim.text,
                                claim.label,
                                claim.sourceDate,
                                claim.sourceName
                              );
                              return (
                                <div key={claim.id} className="glass-inset min-w-0 rounded-xl p-3.5">
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                                      <ClaimBadge label={claimDateAudit.effectiveLabel} />
                                      <SourceTypeBadge sourceType={claim.sourceType} />
                                      {claim.sourceName &&
                                        (claim.sourceUrl ? (
                                          <a
                                            href={claim.sourceUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] font-semibold text-[#6D28D9] hover:text-[#111827] hover:underline break-words"
                                          >
                                            <span className="break-words">
                                              {claim.sourceName} {claim.sourceDate ? `(${claim.sourceDate})` : ''}
                                            </span>
                                            <ExternalLink className="h-3 w-3 shrink-0" />
                                          </a>
                                        ) : (
                                          <span className="min-w-0 break-words text-[11px] font-medium text-[#6B7280]">
                                            {claim.sourceName} {claim.sourceDate ? `(${claim.sourceDate})` : ''}
                                          </span>
                                        ))}
                                      {claimDateAudit.mismatchNote && (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                          <AlertCircle className="h-2.5 w-2.5 shrink-0 text-amber-700" />
                                          {claimDateAudit.mismatchNote}
                                        </span>
                                      )}
                                    </div>
                                    {claim.moreDetail && (
                                      <button
                                        type="button"
                                        onClick={() => toggleClaimDetail(claim.id)}
                                        className="compact-pill shrink-0 inline-flex items-center gap-1 rounded-md border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-0.5 text-[11px] font-semibold text-[#4B5563] hover:border-[#8B5CF6]/45 hover:text-[#6D28D9] cursor-pointer"
                                      >
                                        More {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                      </button>
                                    )}
                                  </div>

                                  <div className="mt-2">
                                    <BriefHighlightText
                                      text={claim.text}
                                      multiline
                                      sources={resolvedSources}
                                      className="text-[13px] text-[#111827]"
                                    />
                                  </div>

                                  {isOpen && claim.moreDetail && (
                                    <div className="mt-2 rounded-lg border border-[#8B5CF6]/28 bg-[#F8F9FC] p-3 text-xs text-[#4B5563] break-words">
                                      <BriefHighlightText text={claim.moreDetail} multiline sources={resolvedSources} />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="no-print flex flex-wrap items-center justify-between gap-2.5 border-t border-[#C4B5FD] pt-5">
              <button
                type="button"
                onClick={() => setViewMode('light')}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2.5 text-xs font-semibold text-[#111827] cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5 text-[#6D28D9]" />
                Back to 60-Sec Brief
              </button>
              <div className="flex flex-wrap items-center gap-2.5">
                {onOpenMeetingSlides && (
                  <button
                    type="button"
                    disabled={isGeneratingSlides}
                    onClick={() =>
                      onOpenMeetingSlides({
                        autoGenerate: !existingDeck || deckNeedsRegenerate,
                        preserveEdits: deckNeedsRegenerate,
                      })
                    }
                    className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-70"
                  >
                    {isGeneratingSlides ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Presentation className="h-4 w-4 text-[#C4B5FD]" />
                    )}
                    {slidesCtaLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onNextStep}
                  className="btn-parchment inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#111827] cursor-pointer"
                >
                  Skip to After Meeting <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3-Row Strategy-to-Question Mapping Modal ("From the CEO's goals to your questions") */}
      <GlassModal
        open={mappingOpen}
        onClose={() => setMappingOpen(false)}
        title={`From the CEO's Goals to Your Questions — ${account.name}`}
        subtitle="Three rows is the rule: maps public company goals to the executive's priority, likely problem, your fit, and the exact question to test."
      >
        <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1">
          {(brief.mappingRows || []).map((row, idx) => {
            const goalElapsedYear = detectElapsedTargetYear(row.companyGoal, currentYear);
            const priorityElapsedYear = detectElapsedTargetYear(row.personaPriority, currentYear);
            const safeModalQuestion = doNotRaiseMatcher.matches(row.questionToTest)
              ? resolvedBridge.questions[idx] ||
                resolvedBridge.questions[0] ||
                'Which active priority has executive sponsorship this quarter?'
              : row.questionToTest;
            const questionElapsedYear = detectElapsedTargetYear(safeModalQuestion, currentYear);
            return (
              <div key={idx} className="glass-inset rounded-xl p-4 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#6D28D9]">Row {idx + 1} · CEO Goal</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {goalElapsedYear && <ElapsedTargetYearPill year={goalElapsedYear} />}
                    <ClaimBadge label={row.goalLabel} />
                  </div>
                </div>
                <p className="text-sm font-semibold leading-relaxed text-[#111827]">
                  <BriefHighlightText text={row.companyGoal} sources={resolvedSources} />
                </p>
                <div className="grid gap-2.5 pt-1 sm:grid-cols-2">
                  <div className="rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] p-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
                        Buyer Priority
                      </span>
                      <div className="flex flex-wrap items-center gap-1">
                        {priorityElapsedYear && <ElapsedTargetYearPill year={priorityElapsedYear} />}
                        {row.personaPriorityLabel && <ClaimBadge label={row.personaPriorityLabel} />}
                      </div>
                    </div>
                    <p className="leading-relaxed text-[#191626]">
                      <BriefHighlightText text={row.personaPriority} sources={resolvedSources} />
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#8B5CF6]/30 bg-[#F3EFFE]/75 p-3 space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
                        Likely Problem
                      </span>
                      {row.likelyProblemLabel && <ClaimBadge label={row.likelyProblemLabel} />}
                    </div>
                    <p className="leading-relaxed text-[#191626]">
                      <BriefHighlightText text={row.likelyProblem} sources={resolvedSources} />
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#12804A]/25 bg-[#E7F8EE]/80 p-3 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#12804A]">Where You Fit</div>
                    <p className="leading-relaxed text-[#14392B]">
                      <BriefHighlightText text={row.whereYouFit} sources={resolvedSources} />
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE] p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
                        Question to Test It
                      </span>
                      {questionElapsedYear && <ElapsedTargetYearPill year={questionElapsedYear} />}
                    </div>
                    <p className="font-semibold leading-relaxed text-[#111827]">
                      &ldquo;<BriefHighlightText text={safeModalQuestion} sources={resolvedSources} />&rdquo;
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </GlassModal>
      {/* Act Now Outreach Message Generator Modal */}
      <OutreachMessageModal
        open={outreachOpen}
        onClose={() => setOutreachOpen(false)}
        account={account}
        sellerProfile={sellerProfile}
      />

      {/* Floating Scroll-to-Top UP Arrow Button (appears once scrolled down) */}
      {showScrollTop &&
        typeof document !== 'undefined' &&
        createPortal(
          <button
            type="button"
            onClick={handleScrollToTop}
            title="Scroll back to top"
            aria-label="Scroll back to top"
            className="no-print fixed bottom-20 right-5 lg:bottom-6 lg:right-6 z-40 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#C4B5FD]/60 bg-[#110F18]/92 text-white shadow-[0_14px_30px_-10px_rgba(17,15,24,0.55),0_4px_12px_-4px_rgba(124,58,237,0.45)] backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:border-[#8B5CF6] hover:bg-[#7C3AED] cursor-pointer"
          >
            <ArrowUp className="h-5 w-5" />
          </button>,
          document.body
        )}
    </div>
  );
}
