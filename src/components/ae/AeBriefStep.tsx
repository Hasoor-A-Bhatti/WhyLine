import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Clock,
  ExternalLink,
  FileText,
  GitBranch,
  Loader2,
  MessageSquareQuote,
  Printer,
  RefreshCw,
  SearchX,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  XCircle,
  Zap,
} from 'lucide-react';
import { AccountRecord, FrameworkKey, SellerProfile, SourceType } from '../../types/whyline';
import {
  ClaimBadge,
  DoNotMentionBadge,
  GlassModal,
  SourceTypeBadge,
  StatusPill,
  TimingBadge,
} from '../shared/UiPrimitives';
import { FRAMEWORK_LABELS, mapQualificationToFramework } from '../../services/frameworkMapper';
import { searchPublicSignals } from '../../services/exaService';
import { buildBriefFromPublicSignals } from '../../services/dealIntelligence/briefBuilder';
import { upsertCrmField } from '../../utils/crmFields';
import {
  ApiConnectionsConfig,
  generateLiveBriefV12,
  hasLiveLlm,
} from '../../services/liveApiClient';

interface AeBriefStepProps {
  account: AccountRecord;
  sellerProfile: SellerProfile;
  framework: FrameworkKey;
  customFrameworkName?: string;
  exaApiKey: string;
  connections: ApiConnectionsConfig;
  onUpdateAccount: (updater: (acc: AccountRecord) => AccountRecord) => void;
  onNextStep: () => void;
}

/**
 * AE / BD Step 2: Pre-Call Brief (v12 Standard)
 * ------------------------------------------------------------------
 * Behaviour 1: Opens in Light view first; Full is 1 click; Persona Do & Do Not is PROTECTED.
 * Behaviour 2 (Rule 12m): ZERO input fields inside the brief. The seller types nothing to read a brief.
 * Behaviour 12: Flagged signals marked Do Not Mention and excluded from openers.
 * Behaviour 13: Public primary sources ONLY (0 outreach contacts).
 */
export function AeBriefStep({
  account,
  sellerProfile,
  framework,
  customFrameworkName,
  exaApiKey,
  connections,
  onUpdateAccount,
  onNextStep,
}: AeBriefStepProps) {
  // Behaviour 1: Always opens in Light view first
  const [viewMode, setViewMode] = useState<'light' | 'full'>('light');
  const [expandedClaims, setExpandedClaims] = useState<Record<string, boolean>>({});
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    account.brief.sections.forEach((sec) => {
      initial[sec.id] = sec.number === 1;
    });
    return initial;
  });
  const [bridgeOpen, setBridgeOpen] = useState(true);
  const [personaOpen, setPersonaOpen] = useState(true);
  const [snapshotOpen, setSnapshotOpen] = useState(false);
  const [alternativesOpen, setAlternativesOpen] = useState(false);
  const [searchedNotFoundOpen, setSearchedNotFoundOpen] = useState(false);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [exaNote, setExaNote] = useState<string | null>(null);
  const [refreshMode, setRefreshMode] = useState<'live' | 'fallback' | null>(null);

  useEffect(() => {
    const next: Record<string, boolean> = {};
    account.brief.sections.forEach((sec) => {
      next[sec.id] = sec.number === 1;
    });
    setExpandedSections(next);
    setBridgeOpen(true);
    setPersonaOpen(true);
    setSnapshotOpen(false);
    setAlternativesOpen(false);
    setSearchedNotFoundOpen(false);
  }, [account.id]);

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

  const intakeGaps =
    brief.intakeGaps && brief.intakeGaps.length > 0
      ? brief.intakeGaps
      : account.repIntake?.skippedFields && account.repIntake.skippedFields.length > 0
        ? account.repIntake.skippedFields
        : [];

  // E6: "The fact you could not have known" with graceful fallback for legacy seed accounts
  const factCallout: {
    text: string;
    sourceName: string;
    sourceType: SourceType;
    sourceUrl?: string;
  } | null =
    brief.factYouCouldNotHaveKnown ||
    (account.installedBaseTiming
      ? {
          text: account.installedBaseTiming.basisLine,
          sourceName: account.installedBaseTiming.basisSourceName,
          sourceType: account.installedBaseTiming.basisSourceType,
          sourceUrl: account.installedBaseTiming.basisSourceUrl || undefined,
        }
      : safeSignals[0]
        ? {
            text: `${safeSignals[0].title} — ${safeSignals[0].summary}`,
            sourceName: safeSignals[0].sourceName,
            sourceType: safeSignals[0].sourceType || 'Major news',
            sourceUrl: safeSignals[0].sourceUrl || undefined,
          }
        : null);

  // E6: "YOU LEAVE WITH" with crisp fallback
  const youLeaveWithText =
    brief.youLeaveWith ||
    `Leave with a confirmed date for the next technical/residency review and clarity on who co-signs a 90-day pilot (${brief.sixtySecondCard.timingActBy}).`;

  // E20: Meeting Bridge (Open with -> 3 numbered questions in order -> Close)
  const resolvedBridge = brief.meetingBridge || {
    openWith:
      brief.sayThisThenAskThis[0]?.sayThis ||
      `We saw the public update on ${account.name} (${brief.sixtySecondCard.whyNowSource}) — peer teams tell us the hardest part is scaling fast without slowing audit readiness.`,
    questions: [
      brief.sayThisThenAskThis[0]?.thenAsk ||
        brief.mappingRows?.[0]?.questionToTest ||
        'Where is the biggest friction today between moving fast and proving continuous compliance?',
      brief.sayThisThenAskThis[1]?.thenAsk ||
        brief.mappingRows?.[1]?.questionToTest ||
        'What are your non-negotiable residency or InfoSec gates before a scoped pilot?',
      brief.mappingRows?.[2]?.questionToTest ||
        'If a 90-day pilot proves measurable impact, who besides you needs to co-sign the business case?',
    ],
    closeWith: `Book the next technical & sponsor alignment date on the calendar (${brief.sixtySecondCard.timingActBy}).`,
  };

  // Top 3 unconfirmed criteria for the "Qualify With" column
  const qualifyWithItems = [
    ...frameworkItems.filter((item) => item.status !== 'Confirmed'),
    ...frameworkItems.filter((item) => item.status === 'Confirmed'),
  ].slice(0, 3);

  const toggleClaimDetail = (id: string) => {
    setExpandedClaims((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleRefreshWithExa = async () => {
    setRefreshing(true);
    setExaNote(null);
    setRefreshMode(null);
    try {
      const liveRes = await generateLiveBriefV12(connections, {
        account,
        sellerProfile,
      });
      if (liveRes?.brief) {
        const mergedBrief = {
          ...liveRes.brief,
          companyCheck: liveRes.brief.companyCheck || account.brief.companyCheck,
          factYouCouldNotHaveKnown:
            liveRes.brief.factYouCouldNotHaveKnown || account.brief.factYouCouldNotHaveKnown,
          youLeaveWith: liveRes.brief.youLeaveWith || account.brief.youLeaveWith,
          meetingBridge: liveRes.brief.meetingBridge || account.brief.meetingBridge,
          intakeGaps:
            liveRes.brief.intakeGaps && liveRes.brief.intakeGaps.length > 0
              ? liveRes.brief.intakeGaps
              : account.brief.intakeGaps,
          mappingRows:
            liveRes.brief.mappingRows && liveRes.brief.mappingRows.length > 0
              ? liveRes.brief.mappingRows
              : account.brief.mappingRows,
          alternatives:
            liveRes.brief.alternatives && liveRes.brief.alternatives.length > 0
              ? liveRes.brief.alternatives
              : account.brief.alternatives,
          searchedNotFound:
            liveRes.brief.searchedNotFound && liveRes.brief.searchedNotFound.length > 0
              ? liveRes.brief.searchedNotFound
              : account.brief.searchedNotFound,
        };
        const mergedSignals =
          liveRes.signals && liveRes.signals.length > 0 ? liveRes.signals : account.signals;

        onUpdateAccount((acc) => ({
          ...acc,
          signals: mergedSignals,
          brief: mergedBrief,
          crmFields: upsertCrmField(
            acc.crmFields,
            acc.id,
            'brief_summary',
            mergedBrief.sixtySecondCard.whyNow
          ),
        }));
        setRefreshMode(liveRes.mode === 'live' ? 'live' : 'fallback');
        setExaNote(liveRes.note);
        return;
      }

      // Direct client Exa fallback if server route unavailable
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
          rebuilt.sixtySecondCard.whyNow
        ),
      }));
      setRefreshMode(res.mode === 'live_exa' ? 'live' : 'fallback');
      setExaNote(res.note);
    } catch (err) {
      setRefreshMode('fallback');
      setExaNote(err instanceof Error ? err.message : 'Unable to refresh signals from Exa + AI.');
    } finally {
      setRefreshing(false);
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
    setAlternativesOpen(nextVal);
    setSearchedNotFoundOpen(nextVal);
  };

  const handleJumpToSection = (sectionId: string) => {
    setExpandedSections((prev) => ({ ...prev, [sectionId]: true }));
    setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleExportPdf = (mode: 'short' | 'full') => {
    if (mode === 'full') {
      const allOpen: Record<string, boolean> = {};
      brief.sections.forEach((sec) => {
        allOpen[sec.id] = true;
      });
      setExpandedSections(allOpen);
      setAlternativesOpen(true);
      setSearchedNotFoundOpen(true);
      if (viewMode !== 'full') {
        setViewMode('full');
      }
      setTimeout(() => window.print(), 180);
    } else if (viewMode !== 'light') {
      setViewMode('light');
      setTimeout(() => window.print(), 180);
    } else {
      window.print();
    }
  };

  const accountMonogram = account.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'WL';

  return (
    <div className="space-y-4">
      {/* Deep Claret Velvet Executive Header (ZERO input fields anywhere in the Brief — Rule 12m!) */}
      <div className="claret-velvet-hero no-print relative overflow-hidden rounded-2xl p-4 sm:p-6 text-[#fdfaf5]">
        {/* Subtle atmospheric refraction washes */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-[#2f7b55]/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/3 h-28 w-56 bg-[#dec280]/14 blur-3xl"
        />

        {/* Row 1: Monogram + Identity + Light/Full Frosted Segmented Toggle */}
        <div className="relative flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <div className="flex h-11 w-11 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 font-display text-base sm:text-lg font-bold tracking-wide text-[#fdfaf5] shadow-inner backdrop-blur-md">
              {accountMonogram}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow-rule !text-[#e8d5c8]">
                  Stage 1 of 4 · Pre-Call Brief
                </span>
                <span
                  title="Behaviour 13 enforced: Briefs and Qualification records use dated public primary sources only — never outreach contacts."
                  className="inline-flex items-center gap-1 rounded-md border border-[#6bd49c]/35 bg-[#2f7b55]/35 px-2 py-0.5 text-[10px] font-semibold text-[#e6f7ee] backdrop-blur-md"
                >
                  <ShieldCheck className="h-3 w-3 shrink-0 text-[#7fe0ab]" />
                  Public primary sources only
                </span>
                {llmLive && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#eedba6]/35 bg-[#dec280]/20 px-2 py-0.5 text-[10px] font-semibold text-[#f7e7ba] backdrop-blur-md">
                    <Sparkles className="h-2.5 w-2.5" /> Live AI
                  </span>
                )}
              </div>

              <h2 className="font-display mt-1 text-2xl sm:text-[32px] font-bold leading-tight text-[#fdfaf5] break-words">
                {account.name}
              </h2>

              <p className="mt-1 text-xs text-[#e3d2c9]">
                Read this 60-second card before you walk in — zero typing, dated public sources only.
              </p>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <TimingBadge
                  verdict={account.timingVerdict}
                  leaveLabel={account.leaveUntilLabel}
                  dark
                />
                {flaggedSignals.length > 0 && (
                  <DoNotMentionBadge
                    reason={flaggedSignals[0]?.doNotMentionReason}
                    dark
                  />
                )}
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#dcc8bf] break-words">
                  {brief.rechecked24h && <Clock className="h-3 w-3 shrink-0 text-[#eedba6]" />}
                  {account.hqCity}, {account.region} · {brief.sourceCount} sources · Updated {brief.generatedAt}
                </span>
              </div>
            </div>
          </div>

          {/* Light vs Full Frosted Segmented Control (Behaviour 1) */}
          <div className="grid grid-cols-2 keep-2-col gap-1 shrink-0 rounded-xl border border-white/18 bg-black/25 p-1 backdrop-blur-md lg:inline-flex">
            <button
              type="button"
              onClick={() => setViewMode('light')}
              className={`compact-pill inline-flex items-center justify-center gap-1.5 rounded-[9px] px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                viewMode === 'light'
                  ? 'bg-[#fffdf9] text-[#2b0a13] shadow-sm'
                  : 'text-[#e8d7ce] hover:text-white'
              }`}
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>Light (60s)</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('full')}
              className={`compact-pill inline-flex items-center justify-center gap-1.5 rounded-[9px] px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                viewMode === 'full'
                  ? 'bg-[#fffdf9] text-[#2b0a13] shadow-sm'
                  : 'text-[#e8d7ce] hover:text-white'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 shrink-0" />
              <span>Full ({brief.sections.length})</span>
            </button>
          </div>
        </div>

        {/* Row 2: Crisp Executive Frosted Action Strip */}
        <div className="claret-refracted-bar relative mt-3 flex flex-col gap-2 rounded-xl px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {brief.mappingRows && brief.mappingRows.length > 0 && (
              <button
                type="button"
                onClick={() => setMappingOpen(true)}
                className="compact-pill inline-flex items-center gap-1.5 rounded-[9px] border border-white/20 bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#fdfaf5] transition hover:bg-white/18 cursor-pointer"
              >
                <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#eedba6]" />
                <span>Why We Fit (3-Row Map)</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleRefreshWithExa}
              disabled={refreshing}
              className="compact-pill inline-flex items-center gap-1.5 rounded-[9px] border border-white/20 bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#fdfaf5] transition hover:bg-white/18 cursor-pointer disabled:opacity-50"
            >
              {refreshing ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#eedba6]" /> : <RefreshCw className="h-3.5 w-3.5 shrink-0 text-[#eedba6]" />}
              <span>{refreshing ? 'Refreshing...' : 'Refresh Exa + AI'}</span>
            </button>

            <div className="inline-flex rounded-[9px] border border-white/20 bg-black/20 p-0.5">
              <button
                type="button"
                onClick={() => handleExportPdf('short')}
                className="compact-pill inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11px] font-semibold text-[#f3e6df] transition hover:bg-white/15 cursor-pointer"
                title="Print or save 60-second executive card as PDF"
              >
                <Printer className="h-3 w-3 text-[#eedba6]" /> 1-Pg PDF
              </button>
              <button
                type="button"
                onClick={() => handleExportPdf('full')}
                className="compact-pill inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11px] font-semibold text-[#f3e6df] transition hover:bg-white/15 cursor-pointer"
                title="Print or save full 10-section brief as PDF"
              >
                Full PDF
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onNextStep}
            className="btn-champagne inline-flex items-center justify-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-bold cursor-pointer shrink-0"
          >
            Go to After Meeting <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {exaNote && (
        <div
          className={`flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            refreshMode === 'live'
              ? 'glass-tint-sky border-[#bedbc9] text-[#1e5a3d]'
              : 'glass-tint-violet border-[#e8d39f] text-[#5c3e0d]'
          }`}
        >
          <Sparkles
            className={`h-4 w-4 shrink-0 ${refreshMode === 'live' ? 'text-[#2f7b55]' : 'text-[#8f6920]'}`}
          />
          {refreshMode && (
            <span
              className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                refreshMode === 'live' ? 'bg-[#2f7b55] text-white' : 'bg-[#541625] text-[#fdfaf5]'
              }`}
            >
              {refreshMode === 'live' ? 'Live AI' : 'Smart Local'}
            </span>
          )}
          <span className="flex-1">{exaNote}</span>
        </div>
      )}

      {/* Sensitive Signal Guardrail Banner */}
      {flaggedSignals.length > 0 && (
        <div
          title="Flagged sensitive signals (incidents, fines, layoffs, website visits) are excluded from openers and outreach"
          className="glass-tint-indigo rounded-2xl border-[#e6c5ce] p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#8a223a]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#7c2238]">
              Sensitive Signal Hidden from Openers
            </span>
            <DoNotMentionBadge />
          </div>
          {flaggedSignals.map((sig) => (
            <p key={sig.id} className="mt-1.5 text-xs text-[#541625]">
              <strong>{sig.title}:</strong> {sig.doNotMentionReason || 'Do not mention directly in outreach or openers.'}
            </p>
          ))}
        </div>
      )}

      {/* ============================================================
          LIGHT VIEW (Default — Prototype p. 5 & Roadmap E6/E20)
          Strictly ZERO input fields anywhere in the Brief (Rule 12m)
      ============================================================ */}
      {viewMode === 'light' && (
        <div className="space-y-4">
          {/* Top Strip: Entity Disambiguation (Company Check) + E2 Intake Gaps Notice */}
          {(brief.companyCheck || intakeGaps.length > 0) && (
            <div className="space-y-2">
              {brief.companyCheck && (
                <div className="glass-inset flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 text-[#4b3b36]">
                    <Building2 className="h-3.5 w-3.5 text-[#2f7b55]" />
                    <span>
                      <strong className="text-[#1c1013]">Company check:</strong> Matched{' '}
                      <strong className="text-[#1c1013]">{brief.companyCheck.matchedEntity}</strong>
                      {brief.companyCheck.parentGroup ? ` (Group: ${brief.companyCheck.parentGroup})` : ''}
                    </span>
                  </div>
                  {brief.companyCheck.excludedNamesakes && brief.companyCheck.excludedNamesakes.length > 0 && (
                    <span className="text-[11px] text-[#7c6b65]">
                      Excluded namesakes: {brief.companyCheck.excludedNamesakes.join(' · ')}
                    </span>
                  )}
                </div>
              )}

              {intakeGaps.length > 0 && (
                <div className="glass-tint-violet flex flex-wrap items-center gap-2 rounded-xl px-4 py-2 text-xs text-[#5c3e0d]">
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#e8d39f] bg-[#fffdf9] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#835e18]">
                    <AlertCircle className="h-3 w-3" /> Unanswered Pre-Call Context
                  </span>
                  <span className="text-[#4b3b36]">
                    <strong className="text-[#1c1013]">{intakeGaps.join(' · ')}</strong> — Skipped before research — confirm live in the meeting.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* THE BRIEF IN 60 SECONDS (3-Column Executive Layout + Antique Champagne Callout) */}
          <div className="glass-card rounded-2xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="eyebrow-rule">
                  The Brief in 60 Seconds
                </span>
                <ClaimBadge label={brief.sixtySecondCard.whyNowLabel} />
              </div>
              <span className="min-w-0 break-words text-[11px] sm:text-xs font-medium text-[#7c6b65]">
                {brief.sixtySecondCard.whyNowSource} ·{' '}
                <strong className="text-[#8f6920]">{brief.sixtySecondCard.timingActBy}</strong>
              </span>
            </div>

            <div className="mt-3 grid gap-2.5 md:grid-cols-3">
              {/* Column 1: WHO */}
              <div className="glass-inset min-w-0 rounded-xl p-3 sm:p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                    Who
                  </span>
                  <ClaimBadge label="Known" />
                </div>
                <p className="text-sm font-bold leading-snug text-[#1c1013] break-words">
                  {account.meetingPersona}
                </p>
                {account.repIntake?.attendees && (
                  <p className="text-xs font-semibold text-[#541625] break-words">
                    In room: {account.repIntake.attendees}
                  </p>
                )}
                <p className="text-xs leading-relaxed text-[#5c4c47] break-words">
                  {brief.sixtySecondCard.stakeholderFocus}
                </p>
              </div>

              {/* Column 2: YOUR VIEW */}
              <div className="glass-inset min-w-0 rounded-xl p-3 sm:p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                    Your View
                  </span>
                  <ClaimBadge label="Hypothesis" />
                </div>
                <p className="text-sm font-semibold leading-snug text-[#1c1013] break-words">
                  {brief.sixtySecondCard.whyNow}
                </p>
                <p className="text-xs leading-relaxed text-[#5c4c47] break-words">
                  {brief.sixtySecondCard.commercialAngle}
                </p>
              </div>

              {/* Column 3: YOU LEAVE WITH */}
              <div className="glass-inset min-w-0 rounded-xl p-3 sm:p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#541625]">
                    You Leave With
                  </span>
                  <Target className="h-3.5 w-3.5 shrink-0 text-[#541625]" />
                </div>
                <p className="text-sm font-semibold leading-relaxed text-[#1c1013] break-words">
                  {youLeaveWithText}
                </p>
              </div>
            </div>

            {/* Antique Champagne Crystal Callout: The fact you could not have known (E6) */}
            {factCallout && (
              <div className="glass-tint-violet mt-3 rounded-xl p-3.5 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#835e18]">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#8f6920]" />
                      The Fact You Could Not Have Known
                    </span>
                    <SourceTypeBadge sourceType={factCallout.sourceType} />
                  </div>
                  {factCallout.sourceUrl ? (
                    <a
                      href={factCallout.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] font-semibold text-[#541625] hover:underline break-words"
                    >
                      <span className="break-words">{factCallout.sourceName}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <span className="min-w-0 break-words text-[11px] font-semibold text-[#7c5b1e]">
                      {factCallout.sourceName}
                    </span>
                  )}
                </div>
                <p className="font-display mt-1.5 text-[15px] sm:text-[17px] font-medium italic leading-relaxed text-[#1c1013] break-words">
                  &ldquo;{factCallout.text}&rdquo;
                </p>
              </div>
            )}
          </div>

          {/* SAY THIS, THEN ASK THIS — Collapsible Meeting Bridge in Botanical Forest Sage Crystal (E20 · Prototype p. 5) */}
          <div className="glass-tint-sky overflow-hidden rounded-2xl">
            <button
              type="button"
              onClick={() => setBridgeOpen((v) => !v)}
              aria-expanded={bridgeOpen}
              className="flex w-full items-center justify-between gap-3 p-4 sm:p-5 text-left transition hover:bg-white/30 cursor-pointer"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <MessageSquareQuote className="h-4 w-4 shrink-0 text-[#236142]" />
                  <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#1e5a3d]">
                    Say This, Then Ask This · Meeting Bridge
                  </h3>
                  <span className="rounded-md border border-[#bedbc9] bg-[#fffdf9]/85 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1e5a3d]">
                    Open → 3 Qs → Close
                  </span>
                </div>
                {!bridgeOpen && (
                  <p className="mt-1.5 line-clamp-1 text-xs font-medium text-[#2c5740]">
                    Open: &ldquo;{resolvedBridge.openWith}&rdquo;
                  </p>
                )}
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#bedbc9] bg-[#fffdf9]/90 px-2.5 py-1 text-[11px] font-semibold text-[#1e5a3d]">
                {bridgeOpen ? 'Hide' : 'Open'}
                {bridgeOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </span>
            </button>

            {bridgeOpen && (
              <div className="animate-accordion border-t border-[#bedbc9]/70 px-4 pb-4 pt-3.5 sm:px-5 sm:pb-5">
                {/* Open with */}
                <div className="rounded-xl border border-[#d6e6dc] bg-[#fffdf9]/90 p-3.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#236142]">
                    Open With
                  </div>
                  <p className="mt-1 text-sm font-bold leading-relaxed text-[#1c1013] break-words">
                    &ldquo;{resolvedBridge.openWith}&rdquo;
                  </p>
                </div>

                {/* 3 Numbered Questions in Order */}
                <div className="mt-3 space-y-2">
                  <div className="px-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#2c5740]">
                    Ask In Order
                  </div>
                  {resolvedBridge.questions.slice(0, 3).map((q, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2.5 rounded-xl border border-[#d6e6dc] bg-[#fffdf9]/80 px-3 py-2.5"
                    >
                      <span className="btn-claret compact-pill mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] font-bold">
                        {idx + 1}
                      </span>
                      <p className="min-w-0 flex-1 text-xs sm:text-sm font-medium leading-relaxed text-[#1c1013] break-words">
                        &ldquo;{q}&rdquo;
                      </p>
                    </div>
                  ))}
                </div>

                {/* Close */}
                <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-[#bedbc9] bg-[#eaf4ee] px-3 py-2.5">
                  <CalendarCheck2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2f7b55]" />
                  <div className="min-w-0 flex-1 text-xs leading-relaxed text-[#1e5a3d] break-words">
                    <span className="font-bold uppercase tracking-[0.12em] text-[#236142]">Close: </span>
                    <span className="font-semibold">{resolvedBridge.closeWith}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* DO / DON'T / QUALIFY WITH — Collapsible Protected Persona Section (Never Cut from Light View!) */}
          <div className="glass-card overflow-hidden rounded-2xl !p-0">
            <button
              type="button"
              onClick={() => setPersonaOpen((v) => !v)}
              aria-expanded={personaOpen}
              className="flex w-full items-center justify-between gap-3 p-4 sm:p-5 text-left transition hover:bg-[#faf6ef]/60 cursor-pointer"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="eyebrow-rule !text-[#8f6920]">
                    Protected Section · Never Cut
                  </span>
                  <span className="rounded-md border border-[#e8d39f] bg-[#faf2de] px-2 py-0.5 text-[10px] font-semibold text-[#835e18]">
                    {activeFrameworkLabel}
                  </span>
                </div>
                <h3 className="font-display mt-1 text-lg sm:text-xl font-bold text-[#1c1013] break-words">
                  Do / Don&rsquo;t / Qualify With — {brief.personaDoAndDoNot.personaTitle}
                </h3>
              </div>
              <span className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#541625]">
                {personaOpen ? 'Hide' : 'Open'}
                {personaOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </span>
            </button>

            {personaOpen && (
              <div className="animate-accordion border-t border-[#e3dace] px-4 pb-4 pt-3.5 sm:px-5 sm:pb-5">
                <div className="grid gap-3 md:grid-cols-3">
                  {/* Column 1: DO (Botanical Forest Sage Accent) */}
                  <div className="min-w-0 rounded-xl border border-[#bedbc9] bg-[#eef6f1] p-3.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#1e5a3d]">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2f7b55]" /> Do
                    </div>
                    <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#1c3a2b]">
                      {brief.personaDoAndDoNot.dos.map((d, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-[2px] bg-[#2f7b55]" />
                          <span className="min-w-0 break-words">{d}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Column 2: DON'T (Soft Claret Blush Accent) */}
                  <div className="min-w-0 rounded-xl border border-[#e6c5ce] bg-[#faecef] p-3.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#7c2238]">
                      <XCircle className="h-4 w-4 shrink-0 text-[#8a223a]" /> Don&rsquo;t
                    </div>
                    <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#4f1625]">
                      {brief.personaDoAndDoNot.doNots.map((d, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-[2px] bg-[#8a223a]" />
                          <span className="min-w-0 break-words">{d}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Column 3: QUALIFY WITH (Warm Antique Champagne Crystal) */}
                  <div className="glass-tint-violet min-w-0 rounded-xl p-3.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#835e18]">
                      <Target className="h-4 w-4 shrink-0 text-[#8f6920]" /> Qualify With
                    </div>
                    <div className="mt-2 space-y-2">
                      {qualifyWithItems.map((item) => (
                        <div
                          key={item.displayCode + item.displayName}
                          className="rounded-lg border border-[#e8d8b5] bg-[#fffdf9]/85 p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-bold text-[#1c1013] break-words">
                              {item.displayCode} · {item.displayName}
                            </span>
                            <StatusPill status={item.status} compact />
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-[#5c4c47] break-words">
                            &ldquo;{item.closingQuestion}&rdquo;
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Qualification Framework Snapshot */}
          <div className="glass-card overflow-hidden rounded-2xl !p-0">
            <button
              type="button"
              onClick={() => setSnapshotOpen((v) => !v)}
              aria-expanded={snapshotOpen}
              className="flex w-full items-center justify-between gap-3 p-4 sm:p-5 text-left transition hover:bg-[#faf6ef]/60 cursor-pointer"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-base sm:text-lg font-bold text-[#1c1013]">
                    {activeFrameworkLabel} Evidence Snapshot
                  </h3>
                  <span className="rounded-md border border-[#e3dace] bg-[#f7f2e9] px-2 py-0.5 text-[10px] font-bold text-[#541625] tabular-nums">
                    {frameworkItems.filter((i) => i.status === 'Confirmed').length}/{frameworkItems.length} confirmed
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[#7c6b65]">
                  Pre-meeting letter baseline (no percentage score — tap to inspect letters).
                </p>
              </div>
              <span className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#541625]">
                {snapshotOpen ? 'Hide' : 'Letters'}
                {snapshotOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </span>
            </button>
            {snapshotOpen && (
              <div className="animate-accordion flex flex-wrap gap-1.5 border-t border-[#e3dace] px-4 pb-4 pt-3.5 sm:px-5 sm:pb-5">
                {frameworkItems.map((item) => (
                  <div
                    key={item.displayCode + item.displayName}
                    className="glass-inset inline-flex max-w-full items-center gap-2 rounded-xl px-2.5 py-1.5"
                  >
                    <span className="truncate text-xs font-bold text-[#1c1013]">
                      {item.displayCode} · {item.displayName}
                    </span>
                    <StatusPill status={item.status} compact />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Clean Bottom Stage Navigation Bar */}
          <div className="no-print flex items-center justify-end border-t border-[#e3dace] pt-4">
            <button
              type="button"
              onClick={onNextStep}
              className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Next: After the Meeting <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ============================================================
          FULL VIEW (10 Collapsible v12 Parchment Accordions + Contents Strip)
      ============================================================ */}
      {viewMode === 'full' && (
        <div className="space-y-3">
          {/* Contents Strip + Expand/Collapse All Control */}
          <div className="glass-card no-print rounded-2xl p-4 sm:p-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                <FileText className="h-3.5 w-3.5 text-[#541625]" />
                Brief v12 Contents ({brief.sections.length} Sections)
              </div>
              <button
                type="button"
                onClick={handleToggleAllSections}
                className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1 text-[11px] font-semibold text-[#541625] cursor-pointer"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
                {allSectionsExpanded ? 'Collapse all' : 'Expand all'}
              </button>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 lg:flex-wrap lg:overflow-visible">
              {brief.sections.map((sec) => {
                const isOpen = Boolean(expandedSections[sec.id]);
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => handleJumpToSection(sec.id)}
                    className={`compact-pill shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] sm:text-xs font-medium transition cursor-pointer ${
                      isOpen
                        ? 'border-[#dbb8c2] bg-[#f7eef0] text-[#541625]'
                        : 'border-[#e3dace] bg-[#fffdf9] text-[#5c4c47] hover:border-[#541625]/30 hover:text-[#1c1013]'
                    }`}
                  >
                    {sec.number}. {sec.title}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 10 Collapsible Section Accordions (Section 1 open by default) */}
          <div className="space-y-2.5">
            {brief.sections.map((sec) => {
              const isSectionOpen = Boolean(expandedSections[sec.id]);
              return (
                <div
                  key={sec.id}
                  id={sec.id}
                  className={`glass-card scroll-mt-24 overflow-hidden rounded-2xl !p-0 transition ${
                    isSectionOpen ? 'ring-1 ring-[#541625]/20 border-[#541625]/20' : ''
                  }`}
                >
                  <button
                    type="button"
                    aria-expanded={isSectionOpen}
                    onClick={() => toggleSection(sec.id)}
                    className="flex w-full items-center justify-between gap-2.5 px-3.5 py-3 sm:px-5 sm:py-3.5 text-left transition hover:bg-[#faf6ef]/70 cursor-pointer"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
                      <span
                        className={`compact-pill inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold shadow-xs transition ${
                          isSectionOpen
                            ? 'btn-claret'
                            : 'border border-[#e4cfd4] bg-[#f7eef0] text-[#541625]'
                        }`}
                      >
                        {sec.number}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display text-sm sm:text-[17px] font-bold text-[#1c1013] truncate">{sec.title}</h3>
                        <p
                          className={`mt-0.5 text-xs text-[#7c6b65] ${
                            isSectionOpen ? 'break-words' : 'line-clamp-1'
                          }`}
                        >
                          {sec.summary}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                      <span className="rounded-md border border-[#e3dace] bg-[#f7f2e9] px-2 py-0.5 text-[10px] sm:text-[11px] font-semibold text-[#5c4c47] whitespace-nowrap">
                        {sec.claims.length} {sec.claims.length === 1 ? 'claim' : 'claims'}
                      </span>
                      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#e3dace] bg-[#fffdf9] text-[#6c5b55]">
                        {isSectionOpen ? (
                          <ChevronUp className="h-4 w-4 text-[#541625]" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </span>
                    </div>
                  </button>

                  {isSectionOpen && (
                    <div className="animate-glass-in space-y-2.5 border-t border-[#e3dace] px-3.5 pb-4 pt-3 sm:px-5 sm:pb-5 sm:pt-4">
                      {sec.claims.map((claim) => {
                        const isOpen = !!expandedClaims[claim.id];
                        return (
                          <div key={claim.id} className="glass-inset min-w-0 rounded-xl p-3 sm:p-3.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                                <ClaimBadge label={claim.label} />
                                <SourceTypeBadge sourceType={claim.sourceType} />
                                {claim.sourceName && (
                                  claim.sourceUrl ? (
                                    <a
                                      href={claim.sourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] font-semibold text-[#541625] hover:underline break-words"
                                    >
                                      <span className="break-words">{claim.sourceName} {claim.sourceDate ? `(${claim.sourceDate})` : ''}</span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </a>
                                  ) : (
                                    <span className="min-w-0 break-words text-[11px] font-medium text-[#7c6b65]">
                                      {claim.sourceName} {claim.sourceDate ? `(${claim.sourceDate})` : ''}
                                    </span>
                                  )
                                )}
                              </div>

                              {claim.moreDetail && (
                                <button
                                  type="button"
                                  onClick={() => toggleClaimDetail(claim.id)}
                                  className="compact-pill shrink-0 inline-flex items-center gap-1 rounded-md border border-[#dfd5c6] bg-[#fffdf9] px-2 py-0.5 text-[11px] font-semibold text-[#5c4c47] hover:text-[#541625] cursor-pointer"
                                >
                                  More {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                </button>
                              )}
                            </div>

                            <p className="mt-2 text-xs sm:text-sm leading-relaxed text-[#1c1013] break-words">{claim.text}</p>

                            {isOpen && claim.moreDetail && (
                              <div className="mt-2 rounded-lg border border-[#e3dace] bg-[#fffdf9] p-2.5 text-xs text-[#4b3b36] break-words">
                                {claim.moreDetail}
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

          {/* Collapsible Alternatives & Searched-Not-Found Honesty Block (Full View) */}
          {(brief.alternatives?.length || brief.searchedNotFound?.length) && (
            <div className="grid gap-3 md:grid-cols-2 items-start">
              {brief.alternatives && brief.alternatives.length > 0 && (
                <div className="glass-card overflow-hidden rounded-2xl">
                  <button
                    type="button"
                    aria-expanded={alternativesOpen}
                    onClick={() => setAlternativesOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-2 px-5 py-3.5 text-left transition hover:bg-[#faf6ef]/70 cursor-pointer"
                  >
                    <div>
                      <h3 className="font-display text-base font-bold text-[#1c1013]">What They Could Choose Instead</h3>
                      <p className="text-[11px] text-[#7c6b65]">
                        Competitive positioning &amp; risk tradeoffs
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-md border border-[#e3dace] bg-[#f7f2e9] px-2.5 py-0.5 text-[11px] font-semibold text-[#5c4c47]">
                        {brief.alternatives.length} options
                      </span>
                      {alternativesOpen ? (
                        <ChevronUp className="h-4 w-4 text-[#541625]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[#8c7b74]" />
                      )}
                    </div>
                  </button>

                  {alternativesOpen && (
                    <div className="animate-glass-in space-y-2.5 border-t border-[#e3dace] px-5 pb-5 pt-3.5">
                      {brief.alternatives.map((alt) => (
                        <div key={alt.name} className="glass-inset rounded-xl p-3.5 text-xs space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#1c1013]">{alt.name}</span>
                            <ClaimBadge label={alt.label} />
                          </div>
                          <p className="text-[#5c4c47]">
                            <strong className="text-[#1c1013]">Why them:</strong> {alt.whyThem}
                          </p>
                          <p className="text-[#1e5a3d]">
                            <strong>Where you win:</strong> {alt.whereYouWin}
                          </p>
                          <p className="text-[#835e18]">
                            <strong>At risk:</strong> {alt.whereAtRisk}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {brief.searchedNotFound && brief.searchedNotFound.length > 0 && (
                <div className="glass-card overflow-hidden rounded-2xl">
                  <button
                    type="button"
                    aria-expanded={searchedNotFoundOpen}
                    onClick={() => setSearchedNotFoundOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-2 px-5 py-3.5 text-left transition hover:bg-[#faf6ef]/70 cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 font-display text-base font-bold text-[#1c1013]">
                        <SearchX className="h-4 w-4 text-[#7c6b65]" />
                        Searched &amp; Not Found (Anti-Hallucination Log)
                      </div>
                      <p className="text-[11px] text-[#7c6b65]">
                        Checked in public sources — verify live in discovery
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-md border border-[#e3dace] bg-[#f7f2e9] px-2.5 py-0.5 text-[11px] font-semibold text-[#5c4c47]">
                        {brief.searchedNotFound.length} gaps
                      </span>
                      {searchedNotFoundOpen ? (
                        <ChevronUp className="h-4 w-4 text-[#541625]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[#8c7b74]" />
                      )}
                    </div>
                  </button>

                  {searchedNotFoundOpen && (
                    <div className="animate-glass-in border-t border-[#e3dace] px-5 pb-5 pt-3.5">
                      <ul className="space-y-2 text-xs text-[#4b3b36]">
                        {brief.searchedNotFound.map((item, i) => (
                          <li key={i} className="glass-inset rounded-lg p-3">
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="no-print flex justify-end border-t border-[#e3dace] pt-4">
            <button
              type="button"
              onClick={onNextStep}
              className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Next: After the Meeting <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* 3-Row Strategy-to-Question Mapping Modal ("How the mapping works") */}
      <GlassModal
        open={mappingOpen}
        onClose={() => setMappingOpen(false)}
        title={`How the Mapping Works — ${account.name}`}
        subtitle="Three rows is the rule: maps public company goals to the executive's priority, likely problem, your fit, and the exact question to test."
      >
        <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1">
          {(brief.mappingRows || []).map((row, idx) => (
            <div key={idx} className="glass-inset rounded-xl p-4 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#541625]">Row {idx + 1} · Public Goal</span>
                <ClaimBadge label={row.goalLabel} />
              </div>
              <p className="text-sm font-semibold text-[#1c1013]">{row.companyGoal}</p>
              <div className="grid gap-2 pt-1 sm:grid-cols-2">
                <div className="rounded-lg border border-[#e3dace] bg-[#fffdf9] p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">Executive Priority</div>
                  <p className="mt-0.5 text-[#3a282d]">{row.personaPriority}</p>
                </div>
                <div className="rounded-lg border border-[#e8d39f] bg-[#faf2de]/70 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#835e18]">Likely Problem</div>
                  <p className="mt-0.5 text-[#3a282d]">{row.likelyProblem}</p>
                </div>
                <div className="rounded-lg border border-[#bedbc9] bg-[#eaf4ee]/75 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#1e5a3d]">Where You Fit</div>
                  <p className="mt-0.5 text-[#1c3a2b]">{row.whereYouFit}</p>
                </div>
                <div className="rounded-lg border border-[#e4cfd4] bg-[#f7eef0] p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#541625]">Question to Test Live</div>
                  <p className="mt-0.5 font-semibold text-[#2b0912]">&ldquo;{row.questionToTest}&rdquo;</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </GlassModal>
    </div>
  );
}
