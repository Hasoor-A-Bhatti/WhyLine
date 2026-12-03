import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Layers,
  Loader2,
  MessageSquarePlus,
  Plus,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  User,
  X,
} from 'lucide-react';
import { AccountRecord, RepContextIntake, SellerProfile } from '../../types/whyline';
import {
  CatalogueBadge,
  ClaimBadge,
  DoNotMentionBadge,
  GlassModal,
  SourceTypeBadge,
  TimingBadge,
} from '../shared/UiPrimitives';
import { isApproachNowVerdict } from '../../services/frameworkMapper';
import { searchPublicSignals } from '../../services/exaService';
import { createNewAccountFromExa } from '../../services/dealIntelligence/briefBuilder';
import {
  ApiConnectionsConfig,
  generateLiveBriefV12,
  hasLiveLlm,
} from '../../services/liveApiClient';
import { computeDealProgress, DealProgress, DealStageNumber } from '../../utils/dealProgress';

interface AeAccountsStepProps {
  accounts: AccountRecord[];
  selectedAccountId?: string;
  onSelectAccount?: (accountId: string) => void;
  sellerProfile: SellerProfile;
  connections: ApiConnectionsConfig;
  exaApiKey: string;
  isCompactPhone?: boolean;
  calmMode?: boolean;
  onOpenDeal: (
    accountId: string,
    stage?: DealStageNumber,
    subTab?: 'debrief' | 'recap' | 'reply'
  ) => void;
  onAddAccount: (acc: AccountRecord) => void;
  onUpdateAccountById: (id: string, updater: (acc: AccountRecord) => AccountRecord) => void;
  onOpenConnections?: () => void;
}

type PortfolioTab = 'all' | 'approach_now' | 'pending_crm';
type KpiFocusFilter = 'none' | 'meetings' | 'debriefs' | 'waiting';

const VERDICT_SORT_ORDER: Record<AccountRecord['timingVerdict'], number> = {
  'Approach now: sit alongside': 0,
  'Approach now: replace': 1,
  'Approach now: tender open': 2,
  Watch: 3,
  'Leave until': 4, // Behaviour 11: "Leave until" accounts always sink to the bottom
};

const BUYER_STAGE_OPTIONS: Array<{ value: RepContextIntake['buyerStage']; label: string }> = [
  { value: 'new_entrant', label: 'New entrant' },
  { value: 'existing_customer', label: 'Existing customer' },
  { value: 'replacing_system', label: 'Replacing a system' },
];

const DEAL_TYPE_OPTIONS: Array<{ value: RepContextIntake['dealType']; label: string }> = [
  { value: 'new_business', label: 'New business' },
  { value: 'add_on', label: 'Add-on / layered app' },
  { value: 'renewal', label: 'Renewal' },
];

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

interface ParsedMeeting {
  eyebrowDay: string;
  heroTime: string;
  heroMeta: string;
  dateTimeLine: string;
  venueLine: string;
}

function parseMeetingDate(meetingDate?: string): ParsedMeeting | null {
  if (!meetingDate) return null;
  const venueMatch = meetingDate.match(/\(([^)]+)\)/);
  const venueLine = venueMatch ? venueMatch[1].trim() : '';
  const dateTimeLine = meetingDate.replace(/\s*\([^)]*\)\s*/, '').trim();

  const dotParts = dateTimeLine.split('·').map((s) => s.trim());
  const dayPart = dotParts[0] || 'TODAY';
  const timeAndTz = dotParts[1] || '';
  const timeMatch = timeAndTz.match(/(\d{1,2}:\d{2})/);
  const heroTime = timeMatch ? timeMatch[1] : '14:30';
  const tzPart = timeAndTz.replace(/\d{1,2}:\d{2}/, '').trim();

  const heroMetaParts = [tzPart, venueLine].filter(Boolean);
  return {
    eyebrowDay: dayPart.toUpperCase(),
    heroTime,
    heroMeta: heroMetaParts.join(' · ') || dateTimeLine,
    dateTimeLine,
    venueLine,
  };
}

const DEAL_FLOW_GUIDE_STEPS = [
  {
    num: 1,
    title: 'Prepare Brief',
    hint: '60-sec research',
  },
  {
    num: 2,
    title: 'After Meeting',
    hint: 'voice debrief, recap & reply check',
  },
  {
    num: 3,
    title: 'Qualify Deal',
    hint: 'visual evidence wheel',
  },
  {
    num: 4,
    title: 'Sync CRM',
    hint: 'safe approval gate',
  },
] as const;

const FLOW_GUIDE_STORAGE_KEY = 'whyline_flow_guide_dismissed_v1';

function getCtaVariantClass(progress: DealProgress, isParked: boolean): string {
  if (progress.nextAction.label === 'View Deal') return 'btn-sage';
  if (isParked || progress.nextAction.label === 'Record Debrief') return 'btn-parchment';
  return 'btn-claret';
}

export function AeAccountsStep({
  accounts,
  selectedAccountId,
  onSelectAccount,
  sellerProfile,
  connections,
  exaApiKey,
  isCompactPhone = false,
  calmMode = true,
  onOpenDeal,
  onAddAccount,
  onUpdateAccountById,
}: AeAccountsStepProps) {
  const [activeTab, setActiveTab] = useState<PortfolioTab>('all');
  const [kpiFilter, setKpiFilter] = useState<KpiFocusFilter>('none');
  const [flowGuideDismissed, setFlowGuideDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(FLOW_GUIDE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [heroDetailsOpen, setHeroDetailsOpen] = useState(false);
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [intakeStep, setIntakeStep] = useState<1 | 2>(1);
  const [timingAccountId, setTimingAccountId] = useState<string | null>(null);
  const [noteAccountId, setNoteAccountId] = useState<string | null>(null);
  const [sellerNoteText, setSellerNoteText] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [domain, setDomain] = useState('');
  const [industry, setIndustry] = useState('Banking & Financial Services');
  const [region, setRegion] = useState('UAE');
  const [persona, setPersona] = useState('Group CISO');

  // E2 Pre-Research Rep Context Intake (Step 2 — 6 fast skippable fields)
  const [intakeAttendees, setIntakeAttendees] = useState('');
  const [intakeBuyerStage, setIntakeBuyerStage] = useState<RepContextIntake['buyerStage']>('new_entrant');
  const [intakeDealType, setIntakeDealType] = useState<RepContextIntake['dealType']>('new_business');
  const [intakeStageTouched, setIntakeStageTouched] = useState(false);
  const [intakeDealTypeTouched, setIntakeDealTypeTouched] = useState(false);
  const [intakeRepKnown, setIntakeRepKnown] = useState('');
  const [intakeMeetingGoal, setIntakeMeetingGoal] = useState('');
  const [intakeAvoidTopics, setIntakeAvoidTopics] = useState('');

  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const llmLive = hasLiveLlm(connections);

  const timingAccount = useMemo(
    () => accounts.find((a) => a.id === timingAccountId) || null,
    [accounts, timingAccountId]
  );

  const enrichedAccounts = useMemo(() => {
    return [...accounts]
      .sort(
        (a, b) =>
          (VERDICT_SORT_ORDER[a.timingVerdict] ?? 3) - (VERDICT_SORT_ORDER[b.timingVerdict] ?? 3)
      )
      .map((acc) => ({ acc, progress: computeDealProgress(acc) }));
  }, [accounts]);

  // Flagship dark claret hero account: next upcoming priority meeting
  const heroEntry = useMemo(() => {
    return (
      enrichedAccounts.find(
        ({ acc }) => Boolean(acc.meetingDate) && acc.timingVerdict !== 'Leave until'
      ) || enrichedAccounts[0]
    );
  }, [enrichedAccounts]);

  const focusCounts = useMemo(() => {
    const meetings = enrichedAccounts.filter(
      ({ acc }) => Boolean(acc.meetingDate) && acc.timingVerdict !== 'Leave until'
    ).length;
    const debriefs = enrichedAccounts.filter(
      ({ acc, progress }) => !progress.debriefDone && acc.timingVerdict !== 'Leave until'
    ).length;
    const waiting = enrichedAccounts.filter(
      ({ acc, progress }) =>
        acc.timingVerdict !== 'Leave until' &&
        ((progress.debriefDone && !progress.replyVerified) || progress.crmPendingCount > 0)
    ).length;
    const approachNow = enrichedAccounts.filter(({ acc }) =>
      isApproachNowVerdict(acc.timingVerdict)
    ).length;
    const pendingCrmAccounts = enrichedAccounts.filter(
      ({ progress }) => progress.crmPendingCount > 0
    ).length;
    return { meetings, debriefs, waiting, approachNow, pendingCrmAccounts };
  }, [enrichedAccounts]);

  const hideHeroFromList = Boolean(heroEntry) && activeTab === 'all' && kpiFilter === 'none';

  const visibleAccounts = useMemo(() => {
    let list = enrichedAccounts;

    if (activeTab === 'approach_now') {
      list = list.filter(({ acc }) => isApproachNowVerdict(acc.timingVerdict));
    } else if (activeTab === 'pending_crm') {
      list = list.filter(({ progress }) => progress.crmPendingCount > 0);
    }

    if (kpiFilter === 'meetings') {
      list = list.filter(({ acc }) => Boolean(acc.meetingDate) && acc.timingVerdict !== 'Leave until');
    } else if (kpiFilter === 'debriefs') {
      list = list.filter(({ acc, progress }) => !progress.debriefDone && acc.timingVerdict !== 'Leave until');
    } else if (kpiFilter === 'waiting') {
      list = list.filter(
        ({ acc, progress }) =>
          acc.timingVerdict !== 'Leave until' &&
          ((progress.debriefDone && !progress.replyVerified) || progress.crmPendingCount > 0)
      );
    }

    // Eliminate Hero / Row #1 duplication on default unfiltered load
    if (hideHeroFromList && heroEntry) {
      list = list.filter(({ acc }) => acc.id !== heroEntry.acc.id);
    }

    return list;
  }, [enrichedAccounts, activeTab, kpiFilter, hideHeroFromList, heroEntry]);

  const handleDismissFlowGuide = () => {
    setFlowGuideDismissed(true);
    try {
      localStorage.setItem(FLOW_GUIDE_STORAGE_KEY, 'true');
    } catch {
      // ignore storage errors
    }
  };

  const handleSaveSellerNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteAccountId || !sellerNoteText.trim()) return;
    const today = new Date().toISOString().slice(0, 10);
    onUpdateAccountById(noteAccountId, (acc) => ({
      ...acc,
      signals: [
        {
          id: `o1-${Date.now()}`,
          catalogueId: 'O1',
          group: 'seller',
          title: 'Field note from seller',
          summary: sellerNoteText.trim(),
          label: 'Seller says',
          sourceName: 'Your field note',
          sourceType: 'Rep context',
          sourceUrl: '',
          publishedDate: today,
          doNotMention: false,
          origin: 'seller_note',
        },
        ...acc.signals,
      ],
    }));
    setSellerNoteText('');
    setNoteAccountId(null);
  };

  const closeFieldNoteModal = () => {
    setNoteAccountId(null);
    setSellerNoteText('');
  };

  const resetResearchModal = () => {
    setModalOpen(false);
    setIntakeStep(1);
    setCompanyName('');
    setDomain('');
    setIntakeAttendees('');
    setIntakeBuyerStage('new_entrant');
    setIntakeDealType('new_business');
    setIntakeStageTouched(false);
    setIntakeDealTypeTouched(false);
    setIntakeRepKnown('');
    setIntakeMeetingGoal('');
    setIntakeAvoidTopics('');
    setStatusMsg(null);
  };

  const runAccountResearch = async (skipIntake: boolean) => {
    if (!companyName.trim() || !domain.trim()) return;
    setLoading(true);
    setStatusMsg(null);

    const skippedFields: string[] = [];
    if (skipIntake) {
      if (!intakeAttendees.trim()) skippedFields.push('Who is in the room');
      if (!intakeStageTouched) skippedFields.push('Buyer stage');
      if (!intakeDealTypeTouched) skippedFields.push('Deal type');
      if (!intakeRepKnown.trim()) skippedFields.push('What you already know');
      if (!intakeMeetingGoal.trim()) skippedFields.push('Meeting date & goal');
      if (!intakeAvoidTopics.trim()) skippedFields.push('Anything to avoid');
    } else {
      if (!intakeAttendees.trim()) skippedFields.push('Who is in the room');
      if (!intakeRepKnown.trim()) skippedFields.push('What you already know');
      if (!intakeMeetingGoal.trim()) skippedFields.push('Meeting date & goal');
      if (!intakeAvoidTopics.trim()) skippedFields.push('Anything to avoid');
    }

    const repIntake: RepContextIntake = {
      attendees: skipIntake ? '' : intakeAttendees.trim(),
      buyerStage: intakeBuyerStage,
      dealType: intakeDealType,
      repKnownContext: skipIntake ? '' : intakeRepKnown.trim(),
      meetingDateGoal: skipIntake ? '' : intakeMeetingGoal.trim(),
      avoidTopics: skipIntake ? '' : intakeAvoidTopics.trim(),
      skippedFields,
    };

    try {
      const cleanDomain = domain.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const res = await searchPublicSignals(companyName.trim(), cleanDomain, exaApiKey);
      let newAcc = createNewAccountFromExa(
        companyName.trim(),
        cleanDomain,
        industry,
        region,
        persona,
        res.signals,
        res.mode === 'live_exa',
        repIntake
      );

      // If a live LLM key is configured, immediately synthesize a live Brief v12!
      if (llmLive) {
        try {
          const liveBriefRes = await generateLiveBriefV12(connections, {
            account: newAcc,
            sellerProfile,
            researchDepth: 'deep',
          });
          if (liveBriefRes?.brief) {
            newAcc = {
              ...newAcc,
              signals:
                liveBriefRes.signals && liveBriefRes.signals.length > 0
                  ? liveBriefRes.signals
                  : newAcc.signals,
              brief: {
                ...liveBriefRes.brief,
                intakeGaps:
                  liveBriefRes.brief.intakeGaps && liveBriefRes.brief.intakeGaps.length > 0
                    ? liveBriefRes.brief.intakeGaps
                    : newAcc.brief.intakeGaps,
              },
            };
          }
        } catch {
          // Keep Exa / deterministic baseline brief if LLM call fails
        }
      }

      onAddAccount(newAcc);
      resetResearchModal();
      onOpenDeal(newAcc.id, 1);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Account research failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleResearchStepSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim() || !domain.trim()) return;
    if (intakeStep === 1) {
      setIntakeStep(2);
      return;
    }
    await runAccountResearch(false);
  };

  const toggleCardExpanded = (id: string) => {
    setExpandedCardIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderExpandedDetails = (acc: AccountRecord) => {
    const primarySignal = acc.signals.find((s) => !s.doNotMention) || acc.signals[0];
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-accordion mt-3.5 space-y-3 border-t border-[#C9A45C]/25 pt-3.5 cursor-default"
      >
        {/* Full WhyNow Signal Card */}
        {primarySignal && (
          <div className="glass-inset rounded-xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9A742B]">
                  Why Now
                </span>
                <CatalogueBadge catalogueId={primarySignal.catalogueId} />
                <ClaimBadge label={primarySignal.label} />
                <SourceTypeBadge sourceType={primarySignal.sourceType} />
                {primarySignal.sourceUrl ? (
                  <a
                    href={primarySignal.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#9A742B] hover:text-[#111114] hover:underline"
                  >
                    {primarySignal.sourceName} ({primarySignal.publishedDate})
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-[11px] font-medium text-[#5C5750]">
                    {primarySignal.sourceName} ({primarySignal.publishedDate})
                  </span>
                )}
              </div>
              <span className="rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2.5 py-0.5 text-[11px] font-semibold text-[#7D5E22]">
                {acc.actByLine}
              </span>
            </div>
            <p className="mt-1.5 text-sm font-semibold text-[#111114]">{primarySignal.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#5C5750]">{primarySignal.summary}</p>
          </div>
        )}

        {/* Persona, Installed Base Stack Chips, Account Record & Seller Actions */}
        <div className="glass-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[#5C5750]">
            <span className="inline-flex items-center gap-1">
              <User className="h-3.5 w-3.5 text-[#9A742B]" />
              <strong className="text-[#111114]">{acc.meetingPersona}</strong>
            </span>

            {acc.installedBase.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <Layers className="h-3 w-3 text-[#787168]" />
                {acc.installedBase.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-md border border-[#D8D0C4] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#18171B]"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            )}

            <span className="font-mono text-[10px] text-[#787168]">
              {acc.domain} · {acc.hubspotDealId ? 'Deal linked' : 'Account-first'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNoteAccountId(acc.id)}
              className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#C9A45C]/40 bg-[#FBF5E8] px-2.5 py-1 text-[11px] font-semibold text-[#7D5E22] hover:bg-[#F5E9CE] cursor-pointer"
              title="Add what you already know — saved as Seller says (never elevated to Known)"
            >
              <MessageSquarePlus className="h-3 w-3" /> Add Field Note
            </button>

            {isApproachNowVerdict(acc.timingVerdict) && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-[#C9A45C]/30 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateAccountById(acc.id, (a) => ({
                      ...a,
                      callFeedback: a.callFeedback === 'right_call' ? null : 'right_call',
                    }));
                  }}
                  className={`compact-pill inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition cursor-pointer ${
                    acc.callFeedback === 'right_call'
                      ? 'bg-[#14533C] text-white'
                      : 'text-[#5C5750] hover:bg-[#FBF5E8]'
                  }`}
                >
                  <ThumbsUp className="h-2.5 w-2.5" /> Right call
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateAccountById(acc.id, (a) => ({
                      ...a,
                      callFeedback: a.callFeedback === 'not_relevant' ? null : 'not_relevant',
                    }));
                  }}
                  className={`compact-pill inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition cursor-pointer ${
                    acc.callFeedback === 'not_relevant'
                      ? 'bg-[#111114] text-[#E6CA8A]'
                      : 'text-[#5C5750] hover:bg-[#FBF5E8]'
                  }`}
                >
                  <ThumbsDown className="h-2.5 w-2.5" /> Not relevant
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const heroParsedMeeting = heroEntry ? parseMeetingDate(heroEntry.acc.meetingDate) : null;
  const heroHasDoNotMention = heroEntry ? heroEntry.acc.signals.some((s) => s.doNotMention) : false;
  const heroPrimarySignal = heroEntry
    ? heroEntry.acc.signals.find((s) => !s.doNotMention) || heroEntry.acc.signals[0] || null
    : null;

  return (
    <div
      className={
        isCompactPhone
          ? 'space-y-3.5'
          : calmMode
            ? 'space-y-5 md:space-y-7'
            : 'space-y-4 md:space-y-5'
      }
    >
      {/* ============================================================
          EDITORIAL HEADER BLOCK (Clean Left/Right Baseline Alignment)
      ============================================================ */}
      <section>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-6">
          <div className="min-w-0">
            <h1 className="font-display text-[28px] md:text-[40px] font-bold tracking-tight text-[#111114] leading-[1.08] drop-shadow-[0_1px_14px_rgba(255,250,242,0.72)]">
              Your Deal Portfolio
            </h1>
          </div>

          {/* Desktop Right Control (Flagship Research New Account CTA) */}
          <div className="desktop-only-view flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="btn-claret inline-flex h-10 items-center gap-1.5 rounded-[10px] px-4.5 text-xs font-semibold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 text-[#E6CA8A]" />
              Research New Account
            </button>
          </div>

          {/* Phone Flagship Action Row */}
          <div className="mobile-only-view">
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="btn-claret inline-flex w-full items-center justify-center gap-1.5 rounded-[10px] px-3 py-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 text-[#E6CA8A]" />
              <span>Research New Account</span>
            </button>
          </div>
        </div>
        <hr className="luxury-divider mt-4 hidden md:block" />
      </section>

      {/* ============================================================
          DISMISSIBLE 1-ROW "HOW EVERY DEAL FLOWS" GUIDE STRIP
      ============================================================ */}
      {!flowGuideDismissed && (
        <section aria-label="How every deal flows">
          <div className="glass-card relative rounded-2xl px-3.5 py-2.5 md:px-4 md:py-3">
            {/* Desktop 1-Row Connected Flow Strip */}
            <div className="desktop-only-view flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="shrink-0 rounded-md border border-[#C9A45C]/35 bg-[#FBF5E8]/90 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.13em] text-[#9A742B]">
                  How every deal flows
                </span>
                <div className="flex min-w-0 flex-1 items-center justify-between gap-1.5">
                  {DEAL_FLOW_GUIDE_STEPS.map((step, idx) => (
                    <React.Fragment key={step.num}>
                      {idx > 0 && (
                        <ChevronRight
                          className="h-3.5 w-3.5 shrink-0 text-[#C9A45C]/70"
                          aria-hidden="true"
                        />
                      )}
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="btn-claret inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-[#E6CA8A]">
                          {step.num}
                        </span>
                        <div className="min-w-0 leading-tight">
                          <div className="truncate text-[11.5px] font-bold text-[#111114]">
                            {step.title}
                          </div>
                          <div className="truncate text-[10.5px] text-[#5C5750]">
                            {step.hint}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={handleDismissFlowGuide}
                title="Dismiss workflow guide"
                aria-label="Dismiss workflow guide"
                className="compact-pill inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-transparent text-[#787168] transition hover:border-[#C9A45C]/35 hover:bg-white/80 hover:text-[#111114] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Compact Phone 2x2 Flow Strip (Zero Overflow on 430px) */}
            <div className="mobile-only-view space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9.5px] font-bold uppercase tracking-[0.13em] text-[#9A742B]">
                  How every deal flows
                </span>
                <button
                  type="button"
                  onClick={handleDismissFlowGuide}
                  title="Dismiss workflow guide"
                  aria-label="Dismiss workflow guide"
                  className="compact-pill inline-flex h-5 w-5 items-center justify-center rounded-md text-[#787168] hover:bg-white/80 hover:text-[#111114] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="grid grid-cols-2 keep-2-col gap-1.5">
                {DEAL_FLOW_GUIDE_STEPS.map((step) => (
                  <div
                    key={step.num}
                    className="glass-inset flex min-w-0 items-start gap-1.5 rounded-xl px-2 py-1.5"
                  >
                    <span className="btn-claret mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[9px] font-bold text-[#E6CA8A]">
                      {step.num}
                    </span>
                    <div className="min-w-0 leading-tight">
                      <div className="truncate text-[10.5px] font-bold text-[#111114]">
                        {step.title}
                      </div>
                      <div className="truncate text-[9.5px] text-[#5C5750]">
                        {step.hint}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ============================================================
          SIGNATURE FLAGSHIP PIANO-LACQUER OBSIDIAN "UP NEXT · TODAY" CHRONOMETER HERO
      ============================================================ */}
      {heroEntry && (
        <section className="luxury-stagger-item" style={{ '--stagger-idx': 0 } as React.CSSProperties}>
          <div
            onMouseEnter={() => onSelectAccount?.(heroEntry.acc.id)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const xPct = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 100;
              const yPct = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
              e.currentTarget.style.setProperty('--hero-x', `${xPct.toFixed(1)}%`);
              e.currentTarget.style.setProperty('--hero-y', `${yPct.toFixed(1)}%`);
            }}
            onClick={() => {
              onSelectAccount?.(heroEntry.acc.id);
              onOpenDeal(heroEntry.acc.id, 1);
            }}
            className="claret-velvet-hero group/hero relative overflow-hidden rounded-[22px] p-5 sm:p-6 text-[#FAF8F4] cursor-pointer hover:-translate-y-[3px]"
          >
            {/* Orbiting Molten 18K Gold Conic Bezel Ring */}
            <div aria-hidden="true" className="hero-orbit-ring" />

            {/* Rolls-Royce Starlight Headliner Floating 18K Gold Motes */}
            {[
              { top: '16%', left: '14%', size: 3.5, dur: '6.8s', delay: '0s' },
              { top: '28%', left: '46%', size: 2.5, dur: '8.4s', delay: '1.2s' },
              { top: '14%', left: '74%', size: 3, dur: '7.5s', delay: '2.4s' },
              { top: '52%', left: '24%', size: 2.5, dur: '9.2s', delay: '0.8s' },
              { top: '44%', left: '86%', size: 3.5, dur: '6.5s', delay: '3.1s' },
              { top: '66%', left: '60%', size: 2, dur: '8.8s', delay: '1.7s' },
              { top: '22%', left: '92%', size: 2.5, dur: '7.1s', delay: '2.9s' },
            ].map((mote, mIdx) => (
              <span
                key={mIdx}
                aria-hidden="true"
                className="luxury-starlight-mote"
                style={
                  {
                    top: mote.top,
                    left: mote.left,
                    width: `${mote.size}px`,
                    height: `${mote.size}px`,
                    '--mote-dur': mote.dur,
                    '--mote-delay': mote.delay,
                  } as React.CSSProperties
                }
              />
            ))}

            {/* Ultra-Refined Dark Architectural Glass Depth & Drifting 18K Gold / Sovereign Emerald Refraction */}
            <div
              aria-hidden="true"
              className="luxury-orb-float pointer-events-none absolute -bottom-10 left-[26%] sm:left-[30%] h-40 w-48 rounded-full bg-[#C9A45C]/24 blur-xl"
            />
            <div
              aria-hidden="true"
              className="luxury-orb-float-slow pointer-events-none absolute -bottom-10 right-2 h-44 w-56 rounded-full bg-[#19674B]/30 blur-xl"
            />
            <div
              aria-hidden="true"
              className="luxury-orb-float pointer-events-none absolute -top-24 -left-24 h-64 w-64 rounded-full bg-[#C9A45C]/12 blur-3xl"
            />

            {/* Desktop Top 2-Column Content Row */}
            <div className="desktop-only-view relative z-10 flex flex-row items-stretch justify-between gap-6 lg:gap-8">
              {/* Left: Meaningful Priority Focus · Why Now Public Signal Spotlight */}
              <div className="flex w-[42%] shrink-0 flex-col justify-between">
                <span className="eyebrow-rule !text-[#E6CA8A]">
                  <span className="luxury-pulse inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#E6CA8A]" />
                  PRIORITY FOCUS · WHY NOW
                </span>
                <div className="mt-2.5 flex-1 rounded-xl border border-[#C9A45C]/28 bg-white/[0.045] p-3.5 backdrop-blur-md">
                  <p className="line-clamp-2 text-[14px] font-medium leading-snug text-[#FAF8F4]">
                    {heroPrimarySignal?.title || heroEntry.acc.brief.sixtySecondCard.whyNow}
                  </p>
                  <p className="mt-2 line-clamp-1 text-[11px] font-semibold text-[#E6CA8A]">
                    {heroEntry.acc.actByLine}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/10 pt-2 text-[10.5px] text-[#C7BEB0]">
                    <span className="truncate">
                      {heroPrimarySignal?.sourceName || 'Public Signal'}
                      {heroPrimarySignal?.publishedDate ? ` · ${heroPrimarySignal.publishedDate}` : ''}
                    </span>
                    <span className="shrink-0 font-medium text-[#E6CA8A]/90">
                      {heroEntry.acc.meetingPersona}
                    </span>
                  </div>
                </div>
              </div>

              {/* Right: Account Name + Badges + Readiness + 18K Champagne Gold CTA + Details Toggle */}
              <div className="flex min-w-0 flex-1 flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-display text-[25px] lg:text-[27px] font-medium leading-tight text-[#FAF8F4]">
                        {heroEntry.acc.name}
                      </h2>
                      <p className="mt-1 text-xs text-[#C7BEB0]">
                        {heroEntry.acc.hqCity}, {heroEntry.acc.region} · {heroEntry.acc.industry}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-lg border border-[#C9A45C]/35 bg-[#C9A45C]/12 px-2.5 py-1 text-[11px] font-semibold text-[#E6CA8A] tabular-nums">
                      {heroEntry.progress.confirmedLettersCount}/{heroEntry.progress.totalLettersCount} Verified
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <TimingBadge
                      verdict={heroEntry.acc.timingVerdict}
                      leaveLabel={heroEntry.acc.leaveUntilLabel}
                      hasSource={Boolean(heroEntry.acc.installedBaseTiming)}
                      dark
                      onClick={(e) => {
                        e.stopPropagation();
                        setTimingAccountId(heroEntry.acc.id);
                      }}
                    />
                    {heroHasDoNotMention && <DoNotMentionBadge dark />}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectAccount?.(heroEntry.acc.id);
                      onOpenDeal(
                        heroEntry.acc.id,
                        heroEntry.progress.nextAction.stage,
                        heroEntry.progress.nextAction.subTab
                      );
                    }}
                    className="btn-champagne inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-bold cursor-pointer"
                  >
                    {heroEntry.progress.nextAction.label}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    aria-expanded={heroDetailsOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      setHeroDetailsOpen((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#C9A45C]/30 bg-white/10 px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] backdrop-blur-md transition hover:border-[#C9A45C]/55 hover:bg-white/18 cursor-pointer"
                  >
                    Details
                    {heroDetailsOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Phone Compact Hero Top Band (Meaningful Why-Now Spotlight, Zero Clock Clutter) */}
            <div className="mobile-only-view relative z-10">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <span className="eyebrow-rule !text-[9.5px] !text-[#E6CA8A]">
                    <span className="luxury-pulse inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#E6CA8A]" />
                    PRIORITY FOCUS · WHY NOW
                  </span>
                  <h2 className="font-display mt-1 text-[19px] font-medium leading-tight text-[#FAF8F4]">
                    {heroEntry.acc.name}
                  </h2>
                  <p className="mt-0.5 truncate text-[11px] text-[#C7BEB0]">
                    {heroEntry.acc.hqCity}, {heroEntry.acc.region} · {heroEntry.acc.industry}
                  </p>
                </div>

                <span className="shrink-0 rounded-lg border border-[#C9A45C]/35 bg-[#C9A45C]/12 px-2 py-1 text-[10px] font-semibold text-[#E6CA8A] tabular-nums">
                  {heroEntry.progress.confirmedLettersCount}/{heroEntry.progress.totalLettersCount} Verified
                </span>
              </div>

              <div className="mt-2 rounded-xl border border-[#C9A45C]/25 bg-white/[0.045] px-2.5 py-2">
                <p className="line-clamp-2 text-[11.5px] font-medium leading-snug text-[#FAF8F4]">
                  {heroPrimarySignal?.title || heroEntry.acc.brief.sixtySecondCard.whyNow}
                </p>
                <p className="mt-1 truncate text-[10px] font-semibold text-[#E6CA8A]">
                  {heroEntry.acc.actByLine}
                </p>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <TimingBadge
                  verdict={heroEntry.acc.timingVerdict}
                  leaveLabel={heroEntry.acc.leaveUntilLabel}
                  hasSource={Boolean(heroEntry.acc.installedBaseTiming)}
                  dark
                  onClick={(e) => {
                    e.stopPropagation();
                    setTimingAccountId(heroEntry.acc.id);
                  }}
                />
                {heroHasDoNotMention && <DoNotMentionBadge dark />}
              </div>

              <div className="mt-2.5 grid grid-cols-2 keep-2-col gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAccount?.(heroEntry.acc.id);
                    onOpenDeal(
                      heroEntry.acc.id,
                      heroEntry.progress.nextAction.stage,
                      heroEntry.progress.nextAction.subTab
                    );
                  }}
                  className="btn-champagne inline-flex items-center justify-center gap-1 rounded-[10px] px-2.5 py-2 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                >
                  <span className="truncate">{heroEntry.progress.nextAction.label}</span>
                  <ArrowRight className="h-3 w-3 shrink-0" />
                </button>

                <button
                  type="button"
                  aria-expanded={heroDetailsOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHeroDetailsOpen((v) => !v);
                  }}
                  className="inline-flex items-center justify-center gap-1 rounded-[10px] border border-[#C9A45C]/30 bg-white/10 px-2.5 py-2 text-[11px] font-semibold text-[#FAF8F4] backdrop-blur-md transition hover:border-[#C9A45C]/55 hover:bg-white/18 cursor-pointer"
                >
                  Details
                  {heroDetailsOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Bottom Refracted Frosted Dark-Obsidian 5-Step Progress Bar */}
            <div
              onClick={(e) => e.stopPropagation()}
              className={
                isCompactPhone
                  ? 'claret-refracted-bar relative z-10 mt-3 rounded-2xl px-2 py-2.5'
                  : 'claret-refracted-bar relative z-10 mt-4 md:mt-5 rounded-2xl px-2 py-2.5 sm:px-5 sm:py-3.5'
              }
            >
              <div className="relative grid grid-cols-5 keep-5-col items-start gap-0.5">
                {/* Connecting dashed horizontal rail + flowing molten 18K gold pulse beam */}
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute left-[10%] right-[10%] z-0 border-t border-dashed border-[#E6CA8A]/30 ${
                    isCompactPhone ? 'top-[9px]' : 'top-[9px] sm:top-[10px]'
                  }`}
                />
                <div
                  aria-hidden="true"
                  className={`hero-rail-pulse ${
                    isCompactPhone ? 'top-[8.5px]' : 'top-[8.5px] sm:top-[9.5px]'
                  }`}
                />

                {[
                  {
                    key: 'brief',
                    label: 'Brief',
                    sub: '',
                    state: heroEntry.progress.briefReady ? 'done' : 'attention',
                    onClick: () => onOpenDeal(heroEntry.acc.id, 1),
                  },
                  {
                    key: 'debrief',
                    label: 'Debrief',
                    sub: heroEntry.progress.debriefDone ? '' : 'Pending',
                    state: heroEntry.progress.debriefDone ? 'done' : 'attention',
                    onClick: () => onOpenDeal(heroEntry.acc.id, 2, 'debrief'),
                  },
                  {
                    key: 'recap',
                    label: 'Recap',
                    sub: heroEntry.progress.replyVerified
                      ? 'Verified'
                      : heroEntry.progress.debriefDone
                        ? 'Reply due'
                        : 'Not sent',
                    state: heroEntry.progress.replyVerified
                      ? 'done'
                      : heroEntry.progress.debriefDone
                        ? 'attention'
                        : 'idle',
                    onClick: () =>
                      onOpenDeal(
                        heroEntry.acc.id,
                        2,
                        heroEntry.progress.debriefDone && !heroEntry.progress.replyVerified
                          ? 'reply'
                          : 'recap'
                      ),
                  },
                  {
                    key: 'wheel',
                    label: 'Wheel',
                    sub: `${heroEntry.progress.confirmedLettersCount}/${heroEntry.progress.totalLettersCount}`,
                    state:
                      heroEntry.progress.confirmedLettersCount >= 4
                        ? 'done'
                        : heroEntry.progress.confirmedLettersCount > 0
                          ? 'active'
                          : 'idle',
                    onClick: () => onOpenDeal(heroEntry.acc.id, 3),
                  },
                  {
                    key: 'crm',
                    label: 'CRM',
                    sub: heroEntry.progress.crmSynced
                      ? 'Synced'
                      : heroEntry.progress.crmPendingCount > 0
                        ? `${heroEntry.progress.crmPendingCount} pending`
                        : 'No fields',
                    state: heroEntry.progress.crmSynced
                      ? 'done'
                      : heroEntry.progress.crmPendingCount > 0
                        ? 'attention'
                        : 'idle',
                    onClick: () => onOpenDeal(heroEntry.acc.id, 4),
                  },
                ].map((step) => (
                  <button
                    key={step.key}
                    type="button"
                    onClick={step.onClick}
                    className="compact-pill group relative z-10 flex min-w-0 flex-col items-center text-center transition hover:opacity-100 cursor-pointer"
                  >
                    <span
                      className={`relative z-10 inline-flex items-center justify-center rounded-[5px] transition group-hover:scale-105 ${
                        isCompactPhone ? 'h-[18px] w-[18px]' : 'h-[18px] w-[18px] sm:h-5 sm:w-5'
                      } ${
                        step.state === 'done'
                          ? 'bg-[#1C7C58] text-white shadow-xs ring-1 ring-[#C9A45C]/30'
                          : step.state === 'attention'
                            ? 'border-[1.5px] border-[#E6CA8A] bg-[#1E1A12]/90 text-[#E6CA8A]'
                            : step.state === 'active'
                              ? 'border-[1.5px] border-[#E6CA8A]/80 bg-[#18171B] text-[#FAF8F4]'
                              : 'border border-white/30 bg-[#18171B]/80 text-white/55'
                      }`}
                    >
                      {step.state === 'done' ? (
                        <Check className="h-2.5 w-2.5 sm:h-3 sm:w-3 stroke-[2.8]" />
                      ) : step.state === 'attention' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-[#E6CA8A]" />
                      ) : step.state === 'active' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-[#E6CA8A]" />
                      ) : (
                        <span className="h-1 w-1 rounded-[1px] bg-white/40" />
                      )}
                    </span>
                    <span
                      className={`mt-1.5 font-semibold leading-tight tracking-tight text-[#FAF8F4] whitespace-nowrap ${
                        isCompactPhone ? 'text-[10px]' : 'text-[10px] sm:text-[11px]'
                      }`}
                    >
                      {step.label}
                    </span>
                    {step.sub && (
                      <span
                        className={`max-w-full truncate font-medium leading-tight text-[#D8CFC0]/90 ${
                          isCompactPhone ? 'text-[9px]' : 'text-[9px] sm:text-[10px]'
                        }`}
                      >
                        {step.sub}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Collapsible Hero Details Drawer */}
          {heroDetailsOpen && (
            <div className="glass-card animate-accordion mt-2.5 rounded-2xl px-4 pb-4 pt-1">
              {renderExpandedDetails(heroEntry.acc)}
            </div>
          )}
        </section>
      )}

      {/* ============================================================
          3. EXECUTIVE KPI FOCUS STRIP (FROSTED GLASS OVER SKYLINE)
      ============================================================ */}
      <section aria-label="Today's portfolio focus">
        <div className="glass-card rounded-2xl p-2 md:p-3">
          <div className="grid grid-cols-3 keep-3-col divide-x divide-[#C9A45C]/25">
            {[
              {
                id: 'meetings' as const,
                eyebrow: 'MEETINGS UPCOMING',
                shortEyebrow: 'MEETINGS',
                count: focusCounts.meetings,
                sub: 'Review 60-sec Brief',
                numColor: 'text-[#111114]',
              },
              {
                id: 'debriefs' as const,
                eyebrow: 'DEBRIEFS NEEDED',
                shortEyebrow: 'DEBRIEFS',
                count: focusCounts.debriefs,
                sub: 'Voice note or photo',
                numColor: 'text-[#8F6B29]',
              },
              {
                id: 'waiting' as const,
                eyebrow: 'REPLIES / CRM WAITING',
                shortEyebrow: 'WAITING',
                count: focusCounts.waiting,
                sub: 'Verify or approve sync',
                numColor: 'text-[#14533C]',
              },
            ].map((kpi) => {
              const active = kpiFilter === kpi.id;
              return (
                <button
                  key={kpi.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setKpiFilter((f) => (f === kpi.id ? 'none' : kpi.id))}
                  title={
                    active
                      ? `Showing ${kpi.eyebrow.toLowerCase()} — click to clear filter`
                      : `Click to filter accounts by ${kpi.eyebrow.toLowerCase()}`
                  }
                  className={`kpi-gold-tile group flex min-w-0 flex-col items-start text-left transition cursor-pointer ${
                    isCompactPhone ? 'px-2 py-1.5' : 'px-2.5 py-1.5 md:px-5 md:py-2'
                  } ${
                    active
                      ? 'rounded-xl bg-[#FBF5E8]/90 ring-1 ring-[#C9A45C]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]'
                      : 'rounded-xl hover:bg-white/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="desktop-only-view truncate text-[10px] font-bold uppercase tracking-[0.13em] text-[#5C5750]">
                      {kpi.eyebrow}
                    </span>
                    <span className="mobile-only-view truncate text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#5C5750]">
                      {kpi.shortEyebrow}
                    </span>
                    {active ? (
                      <>
                        <span className="desktop-only-view shrink-0 rounded-md border border-[#C9A45C]/40 bg-[#111114] px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-[#E6CA8A]">
                          Showing filtered · Clear
                        </span>
                        <span
                          aria-label="Filtered"
                          className="mobile-only-view h-1.5 w-1.5 shrink-0 rounded-full bg-[#9A742B]"
                        />
                      </>
                    ) : (
                      <span className="desktop-only-view shrink-0 text-[10px] font-semibold text-[#787168] opacity-0 transition group-hover:opacity-100 group-hover:text-[#9A742B]">
                        Click to filter
                      </span>
                    )}
                  </div>
                  <div className="mt-1 md:mt-1.5 flex items-baseline gap-2.5">
                    <span
                      className={`kpi-numeral font-display inline-block text-2xl sm:text-[34px] font-semibold leading-none tabular-nums transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:scale-105 ${kpi.numColor}`}
                    >
                      {kpi.count}
                    </span>
                    <span className="desktop-only-view truncate text-xs font-medium text-[#5C5750] group-hover:text-[#111114]">
                      {kpi.sub}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* ============================================================
          4. PORTFOLIO ACCOUNT VAULT (FROSTED GLASS OVER SKYLINE)
      ============================================================ */}
      <section
        className={`portfolio-compartment rounded-[24px] ${
          isCompactPhone ? 'p-3 space-y-3' : 'p-3.5 sm:p-5 md:p-6 space-y-3.5'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C9A45C]/30 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-4 w-1 rounded-full bg-[#111114] ring-1 ring-[#C9A45C]/60" />
            <h2 className="font-display text-base md:text-lg font-semibold tracking-tight text-[#111114]">
              {hideHeroFromList ? 'Other Accounts in Portfolio' : 'Matching Accounts'}
            </h2>
            <span className="inline-flex items-center rounded-full border border-[#C9A45C]/45 bg-[#111114] px-2.5 py-0.5 text-[11px] font-semibold text-[#E6CA8A] tabular-nums shadow-2xs">
              {hideHeroFromList
                ? `${accounts.length} total`
                : `${visibleAccounts.length} of ${accounts.length}`}
            </span>
          </div>

          {kpiFilter !== 'none' && (
            <button
              type="button"
              onClick={() => setKpiFilter('none')}
              className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#9A742B] cursor-pointer"
            >
              <X className="h-3 w-3" />
              Clear filter
            </button>
          )}
        </div>

        <div className="flex min-h-[40px] flex-wrap items-center justify-between gap-2">
          {/* Segmented Frosted Glass Filter Tabs — Single-Row Scrollable on Phone */}
          <div className="glass-pill flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap rounded-xl p-1">
            {[
              {
                id: 'all' as const,
                label: 'All Accounts',
                shortLabel: 'All Accounts',
                count: accounts.length,
              },
              {
                id: 'approach_now' as const,
                label: 'Approach now',
                shortLabel: 'Approach now',
                count: focusCounts.approachNow,
              },
              {
                id: 'pending_crm' as const,
                label: 'Pending CRM',
                shortLabel: 'Pending CRM',
                count: focusCounts.pendingCrmAccounts,
              },
            ].map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`compact-pill inline-flex shrink-0 items-center gap-1.5 rounded-lg whitespace-nowrap transition cursor-pointer ${
                    isCompactPhone
                      ? 'h-7 px-2.5 text-[11px]'
                      : 'h-7 px-2.5 text-[11px] sm:h-8 sm:px-3 sm:text-xs'
                  } ${
                    isActive
                      ? 'bg-white/95 font-semibold text-[#111114] shadow-xs ring-1 ring-[#C9A45C]/25'
                      : 'font-medium text-[#5C5750] hover:text-[#111114]'
                  }`}
                >
                  <span className="desktop-only-view">{tab.label}</span>
                  <span className="mobile-only-view">{tab.shortLabel}</span>
                  <span
                    className={`inline-flex min-w-[18px] items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                      isActive
                        ? 'bg-[#111114] text-[#E6CA8A]'
                        : 'bg-white/75 text-[#5C5750]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <span className="desktop-only-view text-[11px] font-medium text-[#5C5750]">
            Click a row for its Brief · Use button for next step
          </span>
        </div>

        {/* Desktop Column Headers */}
        <div
          className={`desktop-only-view hidden md:grid items-center px-5 pt-1.5 pb-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#787168] ${
            calmMode
              ? 'md:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_auto] gap-5'
              : 'md:grid-cols-[minmax(0,1.45fr)_minmax(0,1.1fr)_minmax(0,0.85fr)_auto] gap-4'
          }`}
        >
          <div>ACCOUNT</div>
          <div>POSTURE</div>
          {!calmMode && <div>NEXT MEETING</div>}
          <div className="text-right pr-1">{calmMode ? 'NEXT STEP' : 'BRIEF → CRM'}</div>
        </div>

        {/* Account Cards */}
        <div className={isCompactPhone ? 'space-y-2.5' : calmMode ? 'space-y-2.5 md:space-y-3' : 'space-y-2.5 md:space-y-2.5'}>
          {visibleAccounts.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center">
              <p className="text-sm font-semibold text-[#18171B]">
                No accounts match this filter right now.
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('all');
                  setKpiFilter('none');
                }}
                className="btn-claret mt-3 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Show All Accounts
              </button>
            </div>
          ) : (
            visibleAccounts.map(({ acc, progress }, idx) => {
              const isParked = acc.timingVerdict === 'Leave until';
              const hasDoNotMention = acc.signals.some((s) => s.doNotMention);
              const isAlternateTone = idx % 2 === 1;
              const isExpanded = Boolean(expandedCardIds[acc.id]);
              const isSelected = selectedAccountId === acc.id;
              const initials = getCompanyInitials(acc.name);
              const parsedMeeting = parseMeetingDate(acc.meetingDate);
              const ctaClass = getCtaVariantClass(progress, isParked);

              const stepperNodes: Array<{
                key: string;
                title: string;
                state: 'done' | 'attention' | 'active' | 'idle';
                onClick: () => void;
              }> = [
                {
                  key: 'brief',
                  title: progress.briefReady ? 'Brief · Complete' : 'Brief · Draft',
                  state: progress.briefReady ? 'done' : 'attention',
                  onClick: () => onOpenDeal(acc.id, 1),
                },
                {
                  key: 'debrief',
                  title: progress.debriefDone ? 'Debrief · Complete' : 'Debrief · Pending',
                  state: progress.debriefDone ? 'done' : acc.meetingDate ? 'attention' : 'idle',
                  onClick: () => onOpenDeal(acc.id, 2, 'debrief'),
                },
                {
                  key: 'recap',
                  title: progress.replyVerified
                    ? 'Recap · Verified'
                    : progress.debriefDone
                      ? 'Recap · Reply due'
                      : 'Recap · Not sent',
                  state: progress.replyVerified
                    ? 'done'
                    : progress.debriefDone
                      ? 'attention'
                      : 'idle',
                  onClick: () =>
                    onOpenDeal(acc.id, 2, progress.debriefDone && !progress.replyVerified ? 'reply' : 'recap'),
                },
                {
                  key: 'wheel',
                  title: `Wheel · ${progress.confirmedLettersCount}/${progress.totalLettersCount}`,
                  state:
                    progress.confirmedLettersCount >= 4
                      ? 'done'
                      : progress.confirmedLettersCount > 0
                        ? 'active'
                        : 'idle',
                  onClick: () => onOpenDeal(acc.id, 3),
                },
                {
                  key: 'crm',
                  title: progress.crmSynced
                    ? 'CRM Sync · Synced'
                    : progress.crmPendingCount > 0
                      ? `CRM Sync · ${progress.crmPendingCount} pending`
                      : 'CRM Sync · No fields',
                  state: progress.crmSynced
                    ? 'done'
                    : progress.crmPendingCount > 0
                      ? 'attention'
                      : 'idle',
                  onClick: () => onOpenDeal(acc.id, 4),
                },
              ];

              const compactMeetingSummary = parsedMeeting
                ? `${acc.hqCity} · ${parsedMeeting.dateTimeLine.replace(/\s*·\s*/, ' ')}`
                : `${acc.hqCity}, ${acc.region}`;

              return (
                <div
                  key={acc.id}
                  style={{ '--stagger-idx': Math.min(idx + 1, 10) } as React.CSSProperties}
                  onMouseEnter={() => onSelectAccount?.(acc.id)}
                  onClick={() => {
                    onSelectAccount?.(acc.id);
                    onOpenDeal(acc.id, 1);
                  }}
                  className={`luxury-stagger-item ${
                    isAlternateTone ? 'glass-card-travertine' : 'glass-card'
                  } group cursor-pointer rounded-2xl ${
                    isCompactPhone ? 'p-3.5' : 'px-4 py-3.5 md:px-5 md:py-4'
                  } ${
                    isParked
                      ? 'opacity-85 hover:opacity-100'
                      : ''
                  } ${
                    !calmMode && isSelected
                      ? 'border-[#C9A45C]/50 ring-1 ring-[#C9A45C]/25'
                      : ''
                  }`}
                >
                  {/* Desktop Row — Centered 3-Column OR Side-by-Side 4-Column when Deal Panel is open */}
                  {calmMode ? (
                    <div className="desktop-only-view grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_auto] items-center gap-5">
                      {/* Column 1: ACCOUNT + Next Meeting on one calm sub-line */}
                      <div className="flex min-w-0 items-center gap-3.5">
                        <div
                          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-semibold tracking-tight transition-all duration-300 group-hover:-rotate-3 group-hover:scale-110 ${
                            isParked
                              ? 'border border-[#D8D0C4] bg-[#ECE8E0] text-[#787168]'
                              : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm group-hover:border-[#E6CA8A]/85 group-hover:shadow-[0_10px_22px_-6px_rgba(201,164,92,0.52)]'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display truncate text-[17px] font-semibold leading-snug text-[#111114] transition-colors group-hover:text-[#9A742B]">
                            {acc.name}
                          </h3>
                          <p className="mt-0.5 truncate text-xs text-[#5C5750]">
                            {acc.hqCity}, {acc.region}
                            {parsedMeeting ? ` · ${parsedMeeting.dateTimeLine}` : ''}
                          </p>
                        </div>
                      </div>

                      {/* Column 2: POSTURE (single calm anchor + subtle sensitive flag) */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <TimingBadge
                          verdict={acc.timingVerdict}
                          leaveLabel={acc.leaveUntilLabel}
                          hasSource={Boolean(acc.installedBaseTiming)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setTimingAccountId(acc.id);
                          }}
                        />
                        {hasDoNotMention && <DoNotMentionBadge />}
                      </div>

                      {/* Column 3: Concise Progress + Primary Next Step CTA + Details Toggle */}
                      <div className="flex items-center justify-end gap-2">
                        <span className="hidden xl:inline-block text-[11px] font-medium text-[#787168] tabular-nums whitespace-nowrap">
                          {progress.confirmedLettersCount}/{progress.totalLettersCount} wheel
                          {progress.crmPendingCount > 0 ? ` · ${progress.crmPendingCount} CRM` : ''}
                        </span>
                        <button
                          type="button"
                          title={progress.nextAction.subHint}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectAccount?.(acc.id);
                            onOpenDeal(acc.id, progress.nextAction.stage, progress.nextAction.subTab);
                          }}
                          className={`${ctaClass} group/cta inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap`}
                        >
                          {progress.nextAction.label}
                          <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover/cta:translate-x-1" />
                        </button>
                        <button
                          type="button"
                          title={isExpanded ? 'Hide inline details' : 'Expand signal & notes preview'}
                          aria-expanded={isExpanded}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCardExpanded(acc.id);
                          }}
                          className={`compact-pill inline-flex h-8 items-center gap-1 rounded-[10px] border px-2.5 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                            isExpanded
                              ? 'border-[#C9A45C]/45 bg-[#FBF5E8]/90 text-[#7D5E22]'
                              : 'btn-parchment text-[#5C5750] hover:text-[#111114]'
                          }`}
                        >
                          <span>Details</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  ) : (
                  <div className="desktop-only-view grid grid-cols-[minmax(0,1.45fr)_minmax(0,1.1fr)_minmax(0,0.85fr)_auto] items-center gap-4">
                    {/* Column 1: ACCOUNT (Monogram + Name + Subtitle + CTA) */}
                    <div className="min-w-0 space-y-2.5">
                      <div className="flex items-start gap-3">
                        <div
                          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-semibold tracking-tight transition-all duration-300 group-hover:-rotate-3 group-hover:scale-110 ${
                            isParked
                              ? 'border border-[#D8D0C4] bg-[#ECE8E0] text-[#787168]'
                              : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm group-hover:border-[#E6CA8A]/85 group-hover:shadow-[0_10px_22px_-6px_rgba(201,164,92,0.52)]'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display truncate text-[16.5px] font-semibold leading-snug text-[#111114] transition-colors group-hover:text-[#9A742B]">
                            {acc.name}
                          </h3>
                          <p className="mt-0.5 truncate text-[11px] leading-snug text-[#5C5750]">
                            {acc.hqCity}, {acc.region} · {acc.industry}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          title={progress.nextAction.subHint}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectAccount?.(acc.id);
                            onOpenDeal(acc.id, progress.nextAction.stage, progress.nextAction.subTab);
                          }}
                          className={`${ctaClass} group/cta inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3.5 text-xs font-semibold cursor-pointer`}
                        >
                          {progress.nextAction.label}
                          <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover/cta:translate-x-1" />
                        </button>
                      </div>
                    </div>

                    {/* Column 2: POSTURE */}
                    <div className="flex flex-col items-start gap-1.5">
                      <TimingBadge
                        verdict={acc.timingVerdict}
                        leaveLabel={acc.leaveUntilLabel}
                        hasSource={Boolean(acc.installedBaseTiming)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTimingAccountId(acc.id);
                        }}
                      />
                      {hasDoNotMention && <DoNotMentionBadge />}
                      {acc.brief.liveExaEnriched && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#14533C]/25 bg-[#EAF4EF]/85 px-2 py-0.5 text-[10px] font-bold text-[#14533C]">
                          <Sparkles className="h-2.5 w-2.5" /> Deep Search
                        </span>
                      )}
                    </div>

                    {/* Column 3: NEXT MEETING */}
                    <div className="min-w-0">
                      {parsedMeeting ? (
                        <>
                          <div className="text-xs font-bold leading-snug text-[#111114]">
                            {parsedMeeting.dateTimeLine}
                          </div>
                          {parsedMeeting.venueLine && (
                            <div className="mt-0.5 truncate text-[11px] text-[#5C5750]">
                              {parsedMeeting.venueLine}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-xs font-medium text-[#787168]">No meeting</span>
                      )}
                    </div>

                    {/* Column 4: BRIEF -> CRM 5-Node Inline Rounded-Square Stepper + Details Toggle */}
                    <div className="flex items-center justify-end gap-2.5">
                      <div
                        className="inline-flex items-center"
                        onClick={(e) => e.stopPropagation()}
                        aria-label="Deal stages progress"
                      >
                        {stepperNodes.map((node, nIdx) => (
                          <React.Fragment key={node.key}>
                            {nIdx > 0 && (
                              <span
                                aria-hidden="true"
                                className={`h-[1.5px] w-2.5 ${
                                  stepperNodes[nIdx - 1].state === 'done' && node.state === 'done'
                                    ? 'bg-[#14533C]'
                                    : 'bg-[#D8D0C4]'
                                }`}
                              />
                            )}
                            <button
                              type="button"
                              title={node.title}
                              onClick={node.onClick}
                              className={`compact-pill inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3.5px] transition hover:scale-125 cursor-pointer ${
                                node.state === 'done'
                                  ? 'border border-[#14533C] bg-[#14533C]'
                                  : node.state === 'attention'
                                    ? 'border-[1.5px] border-[#C9A45C] bg-[#FBF5E8]'
                                    : node.state === 'active'
                                      ? 'border-[1.5px] border-[#111114] bg-[#FBF5E8]'
                                      : 'border border-[#D8D0C4] bg-white'
                              }`}
                            >
                              {node.state === 'attention' && (
                                <span className="h-1 w-1 rounded-[1px] bg-[#9A742B]" />
                              )}
                              {node.state === 'active' && (
                                <span className="h-1 w-1 rounded-[1px] bg-[#111114]" />
                              )}
                            </button>
                          </React.Fragment>
                        ))}
                      </div>

                      <button
                        type="button"
                        title={isExpanded ? 'Hide inline details' : 'Expand signal & notes preview'}
                        aria-expanded={isExpanded}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCardExpanded(acc.id);
                        }}
                        className={`compact-pill inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                          isExpanded
                            ? 'border-[#C9A45C]/45 bg-[#FBF5E8]/90 text-[#7D5E22]'
                            : 'btn-parchment text-[#5C5750] hover:text-[#111114]'
                        }`}
                      >
                        <span>Details</span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  )}

                  {/* Phone Compact Account Card (Card Body Opens Brief; Action Button Jumps to Pending Step; Details Expands Inline) */}
                  <div className="mobile-only-view space-y-2">
                    {/* Row 1: Monogram + Company Name + Location/Meeting + Details Button */}
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] font-display text-xs font-semibold tracking-tight ${
                          isParked
                            ? 'border border-[#D8D0C4] bg-[#ECE8E0] text-[#787168]'
                            : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm'
                        }`}
                      >
                        {initials}
                      </div>

                      <div className="min-w-0 flex-1">
                        <h3 className="font-display truncate text-[15px] font-semibold leading-tight text-[#111114]">
                          {acc.name}
                        </h3>
                        <p className="mt-0.5 truncate text-[11px] leading-tight text-[#5C5750]">
                          {compactMeetingSummary}
                        </p>
                      </div>

                      <button
                        type="button"
                        title={isExpanded ? 'Hide inline details' : 'Expand signal & notes preview'}
                        aria-expanded={isExpanded}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCardExpanded(acc.id);
                        }}
                        className={`compact-pill inline-flex h-7 shrink-0 items-center gap-0.5 rounded-lg border px-2 text-[10.5px] font-semibold transition cursor-pointer ${
                          isExpanded
                            ? 'border-[#C9A45C]/45 bg-[#FBF5E8]/90 text-[#7D5E22]'
                            : 'btn-parchment text-[#5C5750]'
                        }`}
                      >
                        <span>Details</span>
                        {isExpanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    </div>

                    {/* Row 2: Compact Posture Badges */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <TimingBadge
                        verdict={acc.timingVerdict}
                        leaveLabel={acc.leaveUntilLabel}
                        hasSource={Boolean(acc.installedBaseTiming)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTimingAccountId(acc.id);
                        }}
                      />
                      {hasDoNotMention && <DoNotMentionBadge />}
                      {acc.brief.liveExaEnriched && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10px] font-bold text-[#14533C]">
                          <Sparkles className="h-2.5 w-2.5" /> Deep Search
                        </span>
                      )}
                    </div>

                    {/* Row 3: Left Primary CTA + Right 5-Square Mini Stepper */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        title={progress.nextAction.subHint}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount?.(acc.id);
                          onOpenDeal(acc.id, progress.nextAction.stage, progress.nextAction.subTab);
                        }}
                        className={`${ctaClass} compact-pill inline-flex items-center gap-1 rounded-[9px] px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap cursor-pointer`}
                      >
                        {progress.nextAction.label}
                        <ArrowRight className="h-3 w-3 shrink-0" />
                      </button>

                      <div
                        className="inline-flex shrink-0 items-center"
                        onClick={(e) => e.stopPropagation()}
                        aria-label="Deal stages progress"
                      >
                        {stepperNodes.map((node, nIdx) => (
                          <React.Fragment key={node.key}>
                            {nIdx > 0 && (
                              <span
                                aria-hidden="true"
                                className={`h-[1.5px] w-1.5 ${
                                  stepperNodes[nIdx - 1].state === 'done' && node.state === 'done'
                                    ? 'bg-[#14533C]'
                                    : 'bg-[#D8D0C4]'
                                }`}
                              />
                            )}
                            <button
                              type="button"
                              title={node.title}
                              aria-label={node.title}
                              onClick={node.onClick}
                              className="compact-pill inline-flex items-center justify-center p-1 -m-0.5 transition active:scale-110 cursor-pointer"
                            >
                              <span
                                className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3.5px] ${
                                  node.state === 'done'
                                    ? 'border border-[#14533C] bg-[#14533C]'
                                    : node.state === 'attention'
                                      ? 'border-[1.5px] border-[#C9A45C] bg-[#FBF5E8]'
                                      : node.state === 'active'
                                        ? 'border-[1.5px] border-[#111114] bg-[#FBF5E8]'
                                        : 'border border-[#D8D0C4] bg-white'
                                }`}
                              >
                                {node.state === 'attention' && (
                                  <span className="h-1 w-1 rounded-[1px] bg-[#9A742B]" />
                                )}
                                {node.state === 'active' && (
                                  <span className="h-1 w-1 rounded-[1px] bg-[#111114]" />
                                )}
                              </span>
                            </button>
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Expanded Executive Details Drawer */}
                  {isExpanded && renderExpandedDetails(acc)}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* ============================================================
          O1 "ADD WHAT YOU KNOW" SELLER SAYS MODAL
      ============================================================ */}
      <GlassModal
        open={!!noteAccountId}
        onClose={closeFieldNoteModal}
        title="Add What You Already Know"
        subtitle="Saved strictly as Seller says — never promoted to Known, and kept across Deep Search refreshes."
      >
        <form onSubmit={handleSaveSellerNote} className="space-y-4">
          <textarea
            required
            rows={4}
            value={sellerNoteText}
            onChange={(e) => setSellerNoteText(e.target.value)}
            placeholder="e.g. Met their CIO at GITEX — they plan to review cloud compliance vendors before Q1 steering committee."
            className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] p-3.5 text-sm text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70 focus:ring-4 focus:ring-[#C9A45C]/15"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeFieldNoteModal}
              className="btn-parchment rounded-[10px] px-4 py-2 text-xs font-semibold text-[#5C5750] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-claret rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer"
            >
              Save as &ldquo;Seller says&rdquo;
            </button>
          </div>
        </form>
      </GlassModal>

      {/* ============================================================
          INSTALLED-BASE TIMING BASIS MODAL (CLICKED FROM TIMINGBADGE)
      ============================================================ */}
      <GlassModal
        open={Boolean(timingAccount)}
        onClose={() => setTimingAccountId(null)}
        title={timingAccount ? `${timingAccount.name} · Timing Basis` : 'Timing Basis'}
        subtitle="Installed-base timing & public source."
      >
        {timingAccount && (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TimingBadge
                verdict={timingAccount.timingVerdict}
                leaveLabel={timingAccount.leaveUntilLabel}
              />
              <span className="text-xs font-semibold text-[#9A742B]">
                {timingAccount.actByLine}
              </span>
            </div>

            {timingAccount.installedBaseTiming ? (
              <>
                <div className="glass-inset rounded-xl p-3.5 space-y-2.5 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#5C5750]">
                      <Layers className="h-3 w-3 text-[#9A742B]" /> What They Run
                    </div>
                    <p className="mt-1 font-semibold text-[#111114]">
                      {timingAccount.installedBaseTiming.currentTools}
                    </p>
                  </div>
                  <div className="border-t border-[#C9A45C]/25 pt-2">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#5C5750]">
                      Rollout Status
                    </div>
                    <p className="mt-0.5 text-[#18171B]">
                      {timingAccount.installedBaseTiming.rolloutStatus}
                    </p>
                  </div>
                </div>

                <div className="glass-tint-indigo rounded-xl p-4 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9A742B]">
                      Verdict Basis
                    </span>
                    <ClaimBadge label={timingAccount.installedBaseTiming.basisLabel} />
                    <SourceTypeBadge sourceType={timingAccount.installedBaseTiming.basisSourceType} />
                  </div>
                  <p className="text-xs leading-relaxed text-[#18171B]">
                    {timingAccount.installedBaseTiming.basisLine}
                  </p>
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {timingAccount.installedBaseTiming.basisSourceUrl ? (
                      <a
                        href={timingAccount.installedBaseTiming.basisSourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#9A742B] hover:text-[#111114] hover:underline"
                      >
                        {timingAccount.installedBaseTiming.basisSourceName}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="font-medium text-[#5C5750]">
                        {timingAccount.installedBaseTiming.basisSourceName}
                      </span>
                    )}
                    <span className="text-[#787168]">
                      Dated {timingAccount.installedBaseTiming.basisDate}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <div className="glass-inset rounded-xl p-4 text-xs text-[#5C5750] space-y-1.5">
                <div className="font-semibold text-[#111114]">
                  Observed stack: {timingAccount.installedBase.join(', ') || 'Not yet disclosed'}
                </div>
                <p>No separate rollout timing note recorded yet — inspect the Brief for full public triggers.</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTimingAccountId(null)}
                className="btn-parchment rounded-[10px] px-4 py-1.5 text-xs font-semibold text-[#5C5750] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = timingAccount.id;
                  setTimingAccountId(null);
                  onOpenDeal(id, 1);
                }}
                className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-1.5 text-xs font-semibold cursor-pointer"
              >
                Open Brief <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </GlassModal>

      {/* ============================================================
          ADD / RESEARCH LIVE ACCOUNT MODAL — 2-STEP REP CONTEXT INTAKE (E2)
      ============================================================ */}
      <GlassModal
        open={modalOpen}
        onClose={resetResearchModal}
        title="Research Account via Deep Search"
        subtitle={
          intakeStep === 1
            ? 'Step 1 of 2 · Account basics (public primary sources only — Behaviour 13).'
            : 'Step 2 of 2 · Pre-research rep context (<2 min, completely optional — skipped fields show as Brief gaps).'
        }
      >
        <form onSubmit={handleResearchStepSubmit} className="space-y-4">
          {/* 2-Step Progress Pill Bar */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIntakeStep(1)}
              className={`compact-pill inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
                intakeStep === 1
                  ? 'border-[#C9A45C]/45 bg-[#FBF5E8] text-[#111114]'
                  : 'border-[#14533C]/25 bg-[#EAF4EF] text-[#14533C]'
              }`}
            >
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-[5px] text-[10px] font-bold ${
                  intakeStep === 2 ? 'bg-[#14533C] text-white' : 'bg-[#111114] text-[#E6CA8A]'
                }`}
              >
                {intakeStep === 2 ? <Check className="h-2.5 w-2.5" /> : '1'}
              </span>
              Account Basics
            </button>
            <span className="h-px flex-1 bg-[#C9A45C]/30" />
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-semibold ${
                intakeStep === 2
                  ? 'border-[#C9A45C]/45 bg-[#FBF5E8] text-[#111114]'
                  : 'border-[#D8D0C4] bg-[#FAF8F4] text-[#5C5750]'
              }`}
            >
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-[5px] text-[10px] font-bold ${
                  intakeStep === 2 ? 'bg-[#111114] text-[#E6CA8A]' : 'bg-[#ECE8E0] text-[#5C5750]'
                }`}
              >
                2
              </span>
              Your Meeting Context (Optional)
            </span>
          </div>

          {statusMsg && (
            <div className="rounded-xl border border-[#B45309]/30 bg-[#FEF5EC] p-3 text-xs text-[#9A3412]">
              {statusMsg}
            </div>
          )}

          {intakeStep === 1 ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#18171B]">Company name</label>
                  <input
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Emirates NBD"
                    className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3.5 py-2 text-sm text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#18171B]">Company domain</label>
                  <input
                    required
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder="e.g. emiratesnbd.com"
                    className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3.5 py-2 text-sm text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#18171B]">Industry</label>
                  <input
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3 py-2 text-xs text-[#111114] outline-none focus:border-[#C9A45C]/70"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#18171B]">Region</label>
                  <select
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3 py-2 text-xs text-[#111114] outline-none focus:border-[#C9A45C]/70"
                  >
                    <option value="UAE">UAE</option>
                    <option value="Saudi Arabia (KSA)">Saudi Arabia (KSA)</option>
                    <option value="Qatar">Qatar</option>
                    <option value="Bahrain">Bahrain</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#18171B]">Target Persona</label>
                  <input
                    value={persona}
                    onChange={(e) => setPersona(e.target.value)}
                    className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3 py-2 text-xs text-[#111114] outline-none focus:border-[#C9A45C]/70"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#C9A45C]/25 pt-3">
                <span className="text-[11px] text-[#5C5750]">
                  {llmLive && exaApiKey
                    ? 'Live Deep Search + Deep Analysis Brief synthesis enabled'
                    : llmLive
                      ? 'Live Deep Analysis Brief synthesis enabled'
                      : exaApiKey
                        ? 'Live Deep Search enabled'
                        : 'Smart local mode (connect Live APIs in top bar for live web + AI)'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading || !companyName.trim() || !domain.trim()}
                    onClick={() => runAccountResearch(true)}
                    className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#18171B] cursor-pointer disabled:opacity-45"
                  >
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#9A742B]" />}
                    {loading ? 'Generating...' : 'Skip & Generate Brief'}
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-45"
                  >
                    Next: Rep Context <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="max-h-[54vh] space-y-3 overflow-y-auto pr-1">
                {/* Q1: Who is in the room */}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#18171B]">
                    1. Who is in the room <span className="font-normal text-[#787168]">(names &amp; roles)</span>
                  </label>
                  <input
                    value={intakeAttendees}
                    onChange={(e) => setIntakeAttendees(e.target.value)}
                    placeholder="e.g. Tariq Al-Mansoori (Group CISO), Reem Haddad (Head of Cloud Risk)"
                    className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3.5 py-2 text-xs text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70"
                  />
                </div>

                {/* Q2: Buyer stage */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#18171B]">2. Buyer stage</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {BUYER_STAGE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setIntakeBuyerStage(opt.value);
                          setIntakeStageTouched(true);
                        }}
                        className={`rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition cursor-pointer ${
                          intakeBuyerStage === opt.value
                            ? 'border-[#C9A45C]/55 bg-[#FBF5E8] text-[#111114] ring-1 ring-[#C9A45C]/30'
                            : 'border-[#D8D0C4] bg-white/80 text-[#5C5750] hover:bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Q3: Deal type */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#18171B]">3. Deal type</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {DEAL_TYPE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setIntakeDealType(opt.value);
                          setIntakeDealTypeTouched(true);
                        }}
                        className={`rounded-xl border px-2.5 py-2 text-[11px] font-semibold transition cursor-pointer ${
                          intakeDealType === opt.value
                            ? 'border-[#C9A45C]/55 bg-[#FBF5E8] text-[#111114] ring-1 ring-[#C9A45C]/30'
                            : 'border-[#D8D0C4] bg-white/80 text-[#5C5750] hover:bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Q4: What you already know */}
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[#18171B]">
                      4. What you already know
                    </label>
                    <SourceTypeBadge sourceType="Rep context" />
                  </div>
                  <textarea
                    rows={2}
                    value={intakeRepKnown}
                    onChange={(e) => setIntakeRepKnown(e.target.value)}
                    placeholder="Saved as Known (Rep context) — overrides conflicting web results."
                    className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3.5 py-2 text-xs text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70"
                  />
                </div>

                {/* Q5 & Q6 */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#18171B]">
                      5. Meeting date &amp; goal
                    </label>
                    <input
                      value={intakeMeetingGoal}
                      onChange={(e) => setIntakeMeetingGoal(e.target.value)}
                      placeholder="e.g. Thu 14:00 · Agree 90-day pilot scope"
                      className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3 py-2 text-xs text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#18171B]">
                      6. Anything to avoid
                    </label>
                    <input
                      value={intakeAvoidTopics}
                      onChange={(e) => setIntakeAvoidTopics(e.target.value)}
                      placeholder="e.g. Legacy ERP migration delay"
                      className="w-full rounded-xl border border-[#D8D0C4] bg-[#FAF8F4] px-3 py-2 text-xs text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#C9A45C]/25 pt-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setIntakeStep(1)}
                  className="btn-parchment inline-flex items-center gap-1 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#18171B] cursor-pointer disabled:opacity-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => runAccountResearch(true)}
                    className="btn-sage rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Skip &amp; Generate Brief
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-[#E6CA8A]" />}
                    Generate v12 Brief
                  </button>
                </div>
              </div>
            </>
          )}
        </form>
      </GlassModal>
    </div>
  );
}
