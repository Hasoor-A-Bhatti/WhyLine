import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Copy,
  ExternalLink,
  Eye,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  PhoneCall,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  AccountRecord,
  CreditLedgerEntry,
  EnrichmentProvider,
  OutreachProspect,
  SellerProfile,
  TimingVerdict,
} from '../../types/whyline';
import {
  Behaviour13Badge,
  CatalogueBadge,
  ClaimBadge,
  DoNotMentionBadge,
  GlassModal,
  TimingBadge,
} from '../shared/UiPrimitives';
import { isApproachNowVerdict } from '../../services/frameworkMapper';
import { searchOutreachPeople } from '../../services/exaService';
import { ApiConnectionsConfig, revealContactLive, syncHubspotWriteBack } from '../../services/liveApiClient';

interface SdrWorkspaceProps {
  step: number;
  setStep: (s: number) => void;
  accounts: AccountRecord[];
  selectedAccount: AccountRecord;
  onSelectAccount: (id: string) => void;
  profile: SellerProfile;
  exaApiKey: string;
  connections: ApiConnectionsConfig;
  outreachProspects: OutreachProspect[];
  creditLedger: CreditLedgerEntry[];
  onRevealContact: (
    prospect: OutreachProspect,
    accountName: string,
    enriched?: { email?: string; phone?: string; provider?: EnrichmentProvider }
  ) => void;
  onAddOutreachProspects: (prospects: OutreachProspect[]) => void;
}

const VERDICT_SORT: Record<TimingVerdict, number> = {
  'Approach now: sit alongside': 0,
  'Approach now: replace': 1,
  'Approach now: tender open': 2,
  Watch: 3,
  'Leave until': 4,
};

function getVerdictRank(verdict: TimingVerdict): number {
  return VERDICT_SORT[verdict] ?? 3;
}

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

export function SdrWorkspace({
  step,
  setStep,
  accounts,
  selectedAccount,
  onSelectAccount,
  profile,
  exaApiKey,
  connections,
  outreachProspects,
  creditLedger,
  onRevealContact,
  onAddOutreachProspects,
}: SdrWorkspaceProps) {
  const [findingPeople, setFindingPeople] = useState(false);
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [finderStatusByAccount, setFinderStatusByAccount] = useState<Record<string, string>>({});
  const [loggedOutcomeByAccount, setLoggedOutcomeByAccount] = useState<Record<string, string>>({});
  const [loggingOutcome, setLoggingOutcome] = useState(false);
  const [loggedSyncByAccount, setLoggedSyncByAccount] = useState<
    Record<string, { outcome: string; mode: 'live' | 'fallback'; note: string }>
  >({});
  const [expandedQueueIds, setExpandedQueueIds] = useState<Record<string, boolean>>({});
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [draftChannel, setDraftChannel] = useState<'email' | 'linkedin' | 'whatsapp'>('email');
  const [draftLang, setDraftLang] = useState<'en' | 'ar'>('en');
  const [draftCopied, setDraftCopied] = useState(false);

  // Interactive "RUN THE CALL" state (Prototype p. 2)
  const [callStep, setCallStep] = useState<1 | 2 | 3 | 4>(1);
  const [busyBranch, setBusyBranch] = useState(false);
  const [openObjectionIdx, setOpenObjectionIdx] = useState<number>(0);
  const [pushbackOpen, setPushbackOpen] = useState<boolean>(false);
  const [rulesOpen, setRulesOpen] = useState<boolean>(false);
  const [highlightReveal, setHighlightReveal] = useState(false);
  const whoToCallRef = useRef<HTMLDivElement | null>(null);
  const pushbackRef = useRef<HTMLDivElement | null>(null);

  const toggleQueueCard = (id: string, defaultOpen: boolean) => {
    setExpandedQueueIds((prev) => ({
      ...prev,
      [id]: !(id in prev ? prev[id] : defaultOpen),
    }));
  };

  useEffect(() => {
    setCallStep(1);
    setBusyBranch(false);
    setOpenObjectionIdx(0);
    setHighlightReveal(false);
  }, [selectedAccount.id]);

  const finderStatus = finderStatusByAccount[selectedAccount.id] || null;
  const loggedOutcome = loggedOutcomeByAccount[selectedAccount.id] || null;
  const loggedSync = loggedSyncByAccount[selectedAccount.id] || null;

  const sortedAccounts = useMemo(
    () => [...accounts].sort((a, b) => getVerdictRank(a.timingVerdict) - getVerdictRank(b.timingVerdict)),
    [accounts]
  );

  const selectedRank = useMemo(() => {
    const idx = sortedAccounts.findIndex((a) => a.id === selectedAccount.id);
    return idx >= 0 ? idx + 1 : 1;
  }, [sortedAccounts, selectedAccount.id]);

  const approachNowCount = useMemo(
    () => sortedAccounts.filter((a) => isApproachNowVerdict(a.timingVerdict)).length,
    [sortedAccounts]
  );

  const accountProspects = outreachProspects.filter((p) => p.accountId === selectedAccount.id);
  const primaryProspect = accountProspects[0] || null;
  const revealedProspect = accountProspects.find((p) => p.isRevealed) || null;
  const totalSpend = creditLedger.reduce((sum, entry) => sum + entry.costUsd, 0);

  const handleRunExaPeopleFinder = async () => {
    setFindingPeople(true);
    setFinderStatusByAccount((prev) => ({ ...prev, [selectedAccount.id]: '' }));
    try {
      const res = await searchOutreachPeople(
        selectedAccount.id,
        selectedAccount.name,
        selectedAccount.domain,
        profile.enrichmentProvider,
        profile.enrichmentUnitCostUsd,
        exaApiKey
      );
      onAddOutreachProspects(res.prospects);
      setFinderStatusByAccount((prev) => ({
        ...prev,
        [selectedAccount.id]:
          res.mode === 'live_exa'
            ? `Found ${res.prospects.length} public executive profiles via People Discovery (outreach contacts only — never added to briefs).`
            : `Loaded ${res.prospects.length} decision-maker candidates (connect Deep Search in APIs for live people discovery).`,
      }));
    } catch (err) {
      setFinderStatusByAccount((prev) => ({
        ...prev,
        [selectedAccount.id]: err instanceof Error ? err.message : 'People Discovery error.',
      }));
    } finally {
      setFindingPeople(false);
    }
  };

  const handleRevealClick = async (prospect: OutreachProspect) => {
    setRevealingId(prospect.id);
    try {
      const res = await revealContactLive(connections, {
        prospect,
        domain: selectedAccount.domain,
      });
      const providerTyped: EnrichmentProvider =
        res?.provider === 'Apollo' ? 'Apollo' : res?.provider === 'Lusha' ? 'Lusha' : prospect.provider;
      onRevealContact(prospect, selectedAccount.name, {
        email: res?.mode === 'live' ? res.email || '' : res?.email || prospect.revealedEmail,
        phone: res?.mode === 'live' ? res.phone || '' : res?.phone || prospect.revealedPhone,
        provider: providerTyped,
      });
      if (res?.note) {
        setFinderStatusByAccount((prev) => ({
          ...prev,
          [selectedAccount.id]: res.note,
        }));
      }
    } catch (err) {
      onRevealContact(prospect, selectedAccount.name);
      setFinderStatusByAccount((prev) => ({
        ...prev,
        [selectedAccount.id]:
          err instanceof Error ? err.message : 'Revealed preview contact (live enrichment unavailable).',
      }));
    } finally {
      setRevealingId(null);
    }
  };

  const handleScrollToReveal = () => {
    setHighlightReveal(true);
    whoToCallRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => setHighlightReveal(false), 2200);
  };

  const handleJumpToObjection = (idx: number) => {
    setPushbackOpen(true);
    setOpenObjectionIdx(idx);
    requestAnimationFrame(() => {
      pushbackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const handleLogCallOutcome = async (outcome: string) => {
    const accountId = selectedAccount.id;
    setLoggedOutcomeByAccount((prev) => ({
      ...prev,
      [accountId]: outcome,
    }));
    setLoggingOutcome(true);
    try {
      const res = await syncHubspotWriteBack(connections, {
        hubspotCompanyId: selectedAccount.hubspotCompanyId,
        hubspotDealId: selectedAccount.hubspotDealId,
        fields: [
          {
            hubspotProperty: 'whyline_sdr_call_outcome',
            value: `${outcome} — ${selectedAccount.name}`,
            ownerType: 'Activity Note',
          },
        ],
      });
      setLoggedSyncByAccount((prev) => ({
        ...prev,
        [accountId]: {
          outcome,
          mode: res.mode,
          note: res.note.replace(/hubspot/gi, 'CRM'),
        },
      }));
    } catch (err) {
      setLoggedSyncByAccount((prev) => ({
        ...prev,
        [accountId]: {
          outcome,
          mode: 'fallback',
          note:
            err instanceof Error
              ? err.message.replace(/hubspot/gi, 'CRM')
              : 'Logged locally in preview mode.',
        },
      }));
    } finally {
      setLoggingOutcome(false);
    }
  };

  const handleNextAccount = () => {
    const idx = sortedAccounts.findIndex((a) => a.id === selectedAccount.id);
    const nextAcc = sortedAccounts[(idx + 1) % sortedAccounts.length];
    if (nextAcc) {
      onSelectAccount(nextAcc.id);
      setStep(2);
    }
  };

  // Behaviour 12: NEVER fall back to a doNotMention signal in talk track or outreach drafts
  const primarySafeSignal = selectedAccount.signals.find((s) => !s.doNotMention) || null;
  const doNotMentionSignals = selectedAccount.signals.filter((s) => s.doNotMention);
  const topWin = profile.wins[0];

  const prospectFirstName = primaryProspect
    ? primaryProspect.fullName.replace(/^Dr\.\s+/i, '').split(' ')[0]
    : '[name]';
  const repFirstName = selectedAccount.qualification.ownerName.split(' ')[0] || 'Mohy';
  const safeReasonText = primarySafeSignal
    ? `we read the ${primarySafeSignal.sourceName} update on "${primarySafeSignal.title}"`
    : selectedAccount.brief.sixtySecondCard.whyNow;
  const tailoredQuestion =
    selectedAccount.brief.meetingBridge?.questions[0] ||
    selectedAccount.brief.sayThisThenAskThis[0]?.thenAsk ||
    `When audit asks for continuous drift evidence across ${selectedAccount.installedBase[0] || 'your cloud estate'}, how many weeks of engineering time does that still take?`;
  const proofPhrase = topWin
    ? `${topWin.permission === 'Public' ? topWin.customer : `a ${selectedAccount.region} enterprise peer`} ${topWin.outcome.charAt(0).toLowerCase()}${topWin.outcome.slice(1)}`
    : 'a regional peer cut audit prep from 6 weeks to 4 days inside UAE/KSA residency';

  const objections = [
    {
      short: 'Send me an email',
      prompt: '“Send me an email.”',
      response:
        '“Happy to. Which one number should it show to be worth 20 minutes — audit prep weeks saved, or multi-cloud drift coverage?”',
    },
    {
      short: 'Already use Prisma',
      prompt: '“We already use Prisma / Sentinel.”',
      response:
        '“That’s actually why I called — we sit read-only alongside existing tools strictly to automate regional CBUAE/NCA audit evidence, not replace them.”',
    },
    {
      short: 'Not a priority',
      prompt: '“Not a priority this quarter.”',
      response:
        '“Understood. Before I hang up — is that because your audit window is already locked, or because another rollout has the team’s focus right now?”',
    },
  ];

  const sdrFlowSteps = [
    {
      num: 1,
      title: 'Step 1 · Pick Account',
      shortTitle: '1. Pick Account',
      hint: 'Choose today’s highest-timing account',
    },
    {
      num: 2,
      title: 'Step 2 · Run the Call',
      shortTitle: '2. Run the Call',
      hint: 'Follow the 4-step script & reveal contacts',
    },
    {
      num: 3,
      title: 'Step 3 · Log Outcome',
      shortTitle: '3. Log Outcome',
      hint: 'One-tap CRM activity log & next account',
    },
  ] as const;

  return (
    <div className="space-y-5">
      {/* ====================================================================
          INLINE 3-STEP SDR FLOW BAR (Desktop + Phone)
         ==================================================================== */}
      <div className="glass-card rounded-2xl p-2 sm:p-2.5">
        <div className="grid grid-cols-3 keep-3-col gap-1.5 sm:gap-2">
          {sdrFlowSteps.map((flowStep) => {
            const isActive = step === flowStep.num;
            const isDone = step > flowStep.num;
            return (
              <button
                key={flowStep.num}
                type="button"
                onClick={() => setStep(flowStep.num)}
                className={`compact-pill group flex min-w-0 items-center gap-2 sm:gap-2.5 rounded-xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 text-left transition cursor-pointer ${
                  isActive
                    ? 'btn-claret shadow-sm'
                    : isDone
                      ? 'border border-[#14533C]/25 bg-[#EAF4EF]/85 text-[#14533C] hover:bg-[#E1F0E8]'
                      : 'border border-transparent bg-white/55 text-[#5C5750] hover:border-[#DFD8CC] hover:bg-white/90'
                }`}
              >
                <span
                  className={`inline-flex h-5 w-5 sm:h-6 sm:w-6 shrink-0 items-center justify-center rounded-md text-[10px] sm:text-xs font-bold tabular-nums ${
                    isActive
                      ? 'bg-[#E6CA8A] text-[#111114]'
                      : isDone
                        ? 'bg-[#19674B] text-white'
                        : 'border border-[#DFD8CC] bg-[#F5F1EA] text-[#5C5750]'
                  }`}
                >
                  {isDone ? <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> : flowStep.num}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-[11px] sm:text-xs font-bold leading-tight ${
                      isActive ? 'text-[#FAF8F4]' : isDone ? 'text-[#14533C]' : 'text-[#111114]'
                    }`}
                  >
                    <span className="desktop-only-view">{flowStep.title}</span>
                    <span className="mobile-only-view">{flowStep.shortTitle}</span>
                  </div>
                  <div
                    className={`desktop-only-view mt-0.5 truncate text-[11px] leading-tight ${
                      isActive ? 'text-[#E6CA8A]/90' : isDone ? 'text-[#19674B]' : 'text-[#787168]'
                    }`}
                  >
                    {flowStep.hint}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ====================================================================
          SDR STEP 1: CALL QUEUE (Liquid Glass Executive KPI Strip + Queue)
         ==================================================================== */}
      {step === 1 && (
        <div className="space-y-5">
          {/* Editorial Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="eyebrow-rule">Step 1 · Pick Account</span>
                <span className="rounded-md border border-[#DFD8CC] bg-white/85 px-2.5 py-0.5 text-[11px] font-semibold text-[#5C5750]">
                  {profile.companyName}
                </span>
              </div>
              <h2 className="font-display mt-2 text-3xl sm:text-4xl font-bold leading-tight text-[#111114]">
                Today&rsquo;s Call Queue
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#5C5750]">
                Pick any ranked account to open its live Call Card. Every reason cites a dated public source and paused accounts sink to the bottom.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Behaviour13Badge context="outreach" />
              <button
                type="button"
                onClick={() => setStep(2)}
                className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2.5 text-xs font-semibold cursor-pointer"
              >
                Open Call Card <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Glossy Liquid Glass KPI Strip */}
          <div className="glass-card rounded-2xl px-4 py-3.5 md:px-6 md:py-4">
            <div className="grid grid-cols-3 keep-3-col divide-x divide-[#DFD8CC]">
              <div className="pr-2 sm:pr-6 min-w-0">
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
                  Approach Now
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#14533C] tabular-nums">
                    {approachNowCount}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#5C5750] leading-tight">Calls today</span>
                </div>
              </div>
              <div className="px-2 sm:px-6 min-w-0">
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
                  Ranked Queue
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#111114] tabular-nums">
                    {sortedAccounts.length}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#5C5750] leading-tight">Frozen at bottom</span>
                </div>
              </div>
              <div className="pl-2 sm:pl-6 min-w-0">
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
                  Contact Reveals ($)
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#9A742B] tabular-nums">
                    ${totalSpend.toFixed(2)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10.5px] sm:text-xs text-[#5C5750] leading-tight">
                    <Coins className="h-3 w-3 shrink-0 text-[#9A742B]" />
                    At cost · {profile.enrichmentProvider}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Desktop Ranked Queue Cards (Architectural Travertine Glass) */}
          <div className="desktop-only-view space-y-2.5">
            <div className="grid grid-cols-12 gap-3 px-5 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#787168]">
              <div className="col-span-4">Account</div>
              <div className="col-span-4">Why Now · Posture</div>
              <div className="col-span-2">Who to Call</div>
              <div className="col-span-2 text-right">Action</div>
            </div>

            {sortedAccounts.map((acc, idx) => {
              const firstProspect = outreachProspects.find((p) => p.accountId === acc.id);
              const safeSig = acc.signals.find((s) => !s.doNotMention) || null;
              const flaggedSigs = acc.signals.filter((s) => s.doNotMention);
              const isSelected = acc.id === selectedAccount.id;
              const isLeave = acc.timingVerdict === 'Leave until';
              const isExpanded = Boolean(expandedQueueIds[acc.id]);

              return (
                <div
                  key={acc.id}
                  onClick={() => {
                    onSelectAccount(acc.id);
                    setStep(2);
                  }}
                  className={`glass-card rounded-2xl overflow-hidden cursor-pointer ${
                    isSelected ? 'border-[#C9A45C]/55 ring-1 ring-[#C9A45C]/25' : ''
                  } ${isLeave ? 'opacity-70' : ''}`}
                >
                  <div className="grid grid-cols-12 items-center gap-3 px-5 py-4">
                    {/* Account + Obsidian Gold Monogram */}
                    <div className="col-span-4 flex items-center gap-3.5 min-w-0">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold tracking-tight ${
                          isLeave
                            ? 'border border-[#DFD8CC] bg-[#EAE3D7] text-[#5C5750]'
                            : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm'
                        }`}
                      >
                        {getCompanyInitials(acc.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-display truncate text-base font-bold text-[#111114]">
                            {acc.name}
                          </span>
                          <span className="shrink-0 rounded-md border border-[#DFD8CC] bg-[#F5F1EA] px-1.5 py-0.5 text-[10px] font-bold text-[#5C5750] tabular-nums">
                            #{idx + 1}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[#5C5750]">
                          {acc.hqCity} · {acc.industry}
                        </div>
                      </div>
                    </div>

                    {/* Why Now + TimingBadge + DoNotMentionBadge */}
                    <div className="col-span-4 min-w-0 space-y-1.5">
                      <div className="line-clamp-1 text-xs font-semibold text-[#18171B]">
                        {safeSig?.title || acc.brief.sixtySecondCard.whyNow}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <TimingBadge verdict={acc.timingVerdict} leaveLabel={acc.leaveUntilLabel} />
                        {flaggedSigs.length > 0 && (
                          <DoNotMentionBadge reason={flaggedSigs[0].doNotMentionReason} />
                        )}
                      </div>
                    </div>

                    {/* Who to call */}
                    <div className="col-span-2 min-w-0">
                      <div className="truncate text-xs font-bold text-[#111114]">
                        {firstProspect ? firstProspect.fullName : acc.meetingPersona}
                      </div>
                      {firstProspect?.checkStillInRole ? (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2 py-0.5 text-[10px] font-bold text-[#8A6520]">
                          Check still in role
                        </span>
                      ) : firstProspect ? (
                        <div className="mt-0.5 truncate text-[11px] text-[#5C5750]">
                          {firstProspect.title}
                        </div>
                      ) : (
                        <div className="mt-0.5 truncate text-[11px] text-[#787168]">Target persona</div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="col-span-2 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleQueueCard(acc.id, false);
                        }}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `Hide ${acc.name} details` : `Show ${acc.name} details`}
                        className="btn-parchment compact-pill inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#5C5750] hover:text-[#111114] cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount(acc.id);
                          setStep(2);
                        }}
                        className={`inline-flex items-center gap-1 rounded-[10px] px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                          isSelected ? 'btn-claret' : 'btn-parchment text-[#111114] hover:text-[#8A6520]'
                        }`}
                      >
                        Call card <ArrowRight className={`h-3 w-3 ${isSelected ? 'text-[#E6CA8A]' : 'text-[#9A742B]'}`} />
                      </button>
                    </div>
                  </div>

                  {/* Collapsible Queue Detail Tray */}
                  {isExpanded && (
                    <div className="animate-accordion border-t border-[#DFD8CC] bg-[#FAF7F2]/75 px-5 py-3.5">
                      <div className="grid gap-3 md:grid-cols-3 text-xs">
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#787168]">
                            Public Trigger Source
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {safeSig && <ClaimBadge label={safeSig.label} />}
                            {safeSig?.catalogueId && <CatalogueBadge catalogueId={safeSig.catalogueId} />}
                            <span className="text-[11px] font-medium text-[#5C5750]">
                              {safeSig?.sourceName || acc.brief.sixtySecondCard.whyNowSource}
                            </span>
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#787168]">
                            Installed Base
                          </div>
                          <p className="mt-1 text-xs font-medium text-[#18171B]">
                            {acc.installedBaseTiming?.currentTools || acc.installedBase.join(' · ')}
                          </p>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#787168]">
                            Act-by Posture
                          </div>
                          <p className="mt-1 text-xs text-[#5C5750]">{acc.actByLine}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Mobile & iPhone 16 Pro Max Compact Collapsible Queue Cards */}
          <div className="mobile-only-view space-y-2.5">
            {sortedAccounts.map((acc, idx) => {
              const firstProspect = outreachProspects.find((p) => p.accountId === acc.id);
              const safeSig = acc.signals.find((s) => !s.doNotMention) || null;
              const flaggedSigs = acc.signals.filter((s) => s.doNotMention);
              const isSelected = acc.id === selectedAccount.id;
              const isLeave = acc.timingVerdict === 'Leave until';
              const defaultOpen = idx === 0;
              const isOpen = acc.id in expandedQueueIds ? expandedQueueIds[acc.id] : defaultOpen;

              return (
                <div
                  key={`mob-${acc.id}`}
                  onClick={() => {
                    onSelectAccount(acc.id);
                    setStep(2);
                  }}
                  className={`glass-card rounded-2xl overflow-hidden !p-0 cursor-pointer ${
                    isSelected ? 'border-[#C9A45C]/55 ring-1 ring-[#C9A45C]/25' : ''
                  } ${isLeave ? 'opacity-70' : ''}`}
                >
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-xs font-bold ${
                            isLeave
                              ? 'border border-[#DFD8CC] bg-[#EAE3D7] text-[#5C5750]'
                              : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm'
                          }`}
                        >
                          {getCompanyInitials(acc.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-display truncate text-base font-bold text-[#111114] leading-snug">
                              {acc.name}
                            </span>
                            <span className="rounded border border-[#DFD8CC] bg-[#F5F1EA] px-1.5 py-0.5 text-[10px] font-bold text-[#5C5750] tabular-nums">
                              #{idx + 1}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#5C5750]">
                            {acc.industry} · {acc.hqCity}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleQueueCard(acc.id, defaultOpen);
                        }}
                        aria-expanded={isOpen}
                        className="compact-pill rounded-lg p-1 text-[#787168] hover:text-[#111114] cursor-pointer"
                      >
                        {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <TimingBadge verdict={acc.timingVerdict} leaveLabel={acc.leaveUntilLabel} />
                      {flaggedSigs.length > 0 && (
                        <DoNotMentionBadge reason={flaggedSigs[0].doNotMentionReason} />
                      )}
                    </div>

                    {isOpen && (
                      <div className="animate-accordion space-y-2.5">
                        <div className="glass-inset rounded-xl p-3 space-y-1.5">
                          <div className="text-xs font-semibold leading-snug text-[#111114]">
                            {safeSig?.title || acc.brief.sixtySecondCard.whyNow}
                          </div>
                          {safeSig && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <ClaimBadge label={safeSig.label} />
                              <span className="text-[11px] font-medium text-[#5C5750]">
                                {safeSig.sourceName}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#DFD8CC]/80">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-[#111114]">
                          {firstProspect ? firstProspect.fullName : acc.meetingPersona}
                        </div>
                        {firstProspect?.checkStillInRole ? (
                          <span className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2 py-0.5 text-[10px] font-bold text-[#8A6520]">
                            Check still in role
                          </span>
                        ) : firstProspect ? (
                          <div className="truncate text-[11px] text-[#5C5750]">{firstProspect.title}</div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount(acc.id);
                          setStep(2);
                        }}
                        className={`shrink-0 inline-flex items-center gap-1 rounded-[10px] px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                          isSelected ? 'btn-claret' : 'btn-parchment text-[#111114] hover:text-[#8A6520]'
                        }`}
                      >
                        Call card <ArrowRight className={`h-3.5 w-3.5 ${isSelected ? 'text-[#E6CA8A]' : 'text-[#9A742B]'}`} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ====================================================================
          SDR STEP 2: RUN THE CALL — TRAVERTINE CONTEXT + OBSIDIAN LACQUER CONSOLE
         ==================================================================== */}
      {step === 2 && (
        <div className="space-y-4">
          {/* Clean Top Header + Actions */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow-rule">Step 2 · Run the Call</span>
                <span className="rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2 py-0.5 text-[10.5px] font-bold text-[#8A6520] tabular-nums">
                  Rank #{selectedRank}
                </span>
              </div>
              <h2 className="font-display mt-1.5 text-3xl sm:text-4xl font-bold leading-tight text-[#111114] truncate">
                {selectedAccount.name}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#5C5750]">
                Work through the 4-step script, reveal a direct contact if needed, then log the outcome.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDraftModalOpen(true)}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <Send className="h-3.5 w-3.5 text-[#9A742B]" /> Draft Outreach (EN / AR)
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Log Outcome <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Clean Mobile Account Switcher */}
          <div className="mobile-only-view">
            <div className="relative">
              <select
                aria-label="Switch account"
                value={selectedAccount.id}
                onChange={(e) => onSelectAccount(e.target.value)}
                className="w-full appearance-none rounded-xl border border-[#D9CEBC] bg-white/95 py-2.5 pl-3.5 pr-9 text-xs font-semibold text-[#111114] shadow-xs outline-none focus:border-[#C9A45C] focus:ring-4 focus:ring-[#C9A45C]/18 cursor-pointer"
              >
                {sortedAccounts.map((acc, idx) => (
                  <option key={acc.id} value={acc.id}>
                    #{idx + 1} · {acc.name} ({acc.hqCity})
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C5750]" />
            </div>
          </div>

          {/* Behaviour 12 Guardrail Banner (when flagged signals exist) */}
          {doNotMentionSignals.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#8C2434]/22 bg-[#FAF0F1] px-4 py-2.5 text-xs text-[#8C2434]">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-[#8C2434]" />
                <span>
                  <strong>Excluded from script &amp; outreach:</strong> {doNotMentionSignals[0].title}
                </span>
              </div>
              <DoNotMentionBadge reason={doNotMentionSignals[0].doNotMentionReason} />
            </div>
          )}

          {/* Split-Tone 2-Column Layout */}
          <div className="grid gap-5 lg:grid-cols-12 items-start">
            {/* LEFT COLUMN: Travertine Silk Context + Isolated People Finder + Champagne Pushback */}
            <div className="lg:col-span-6 space-y-4">
              {/* Account Context Card (Architectural Travertine) */}
              <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold ${
                        selectedAccount.timingVerdict === 'Leave until'
                          ? 'border border-[#DFD8CC] bg-[#EAE3D7] text-[#5C5750]'
                          : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm'
                      }`}
                    >
                      {getCompanyInitials(selectedAccount.name)}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-xl font-bold tracking-tight text-[#111114]">
                        {selectedAccount.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-[#5C5750]">{selectedAccount.actByLine}</p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2.5 py-1 text-[11px] font-bold text-[#8A6520] tabular-nums">
                    #{selectedRank} today
                  </span>
                </div>

                {/* WHY YOU */}
                <div>
                  <div className="eyebrow-rule">Why You</div>
                  <p className="mt-1.5 text-sm font-medium text-[#18171B]">
                    {selectedAccount.industry} · {selectedAccount.hqCity}, {selectedAccount.region} (
                    {selectedAccount.employeeBand})
                  </p>
                </div>

                {/* WHY NOW */}
                <div className="border-t border-[#DFD8CC] pt-4">
                  <div className="eyebrow-rule">Why Now</div>
                  <p className="mt-1.5 text-sm font-semibold leading-snug text-[#111114]">
                    {primarySafeSignal?.title || selectedAccount.brief.sixtySecondCard.whyNow}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <ClaimBadge
                      label={primarySafeSignal?.label || selectedAccount.brief.sixtySecondCard.whyNowLabel}
                    />
                    {primarySafeSignal?.catalogueId && (
                      <CatalogueBadge catalogueId={primarySafeSignal.catalogueId} />
                    )}
                    <span className="text-xs font-medium text-[#5C5750]">
                      · {primarySafeSignal?.sourceName || selectedAccount.brief.sixtySecondCard.whyNowSource}
                    </span>
                  </div>
                </div>

                {/* WHAT THEY RUN, AND TIMING (E25 Installed-Base Timing) */}
                <div className="border-t border-[#DFD8CC] pt-4">
                  <div className="eyebrow-rule">What They Run &amp; Timing</div>
                  <p className="mt-1.5 text-sm font-medium text-[#18171B]">
                    {selectedAccount.installedBaseTiming
                      ? `${selectedAccount.installedBaseTiming.currentTools}. ${selectedAccount.installedBaseTiming.rolloutStatus}`
                      : selectedAccount.installedBase.join(' · ')}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <TimingBadge
                      verdict={selectedAccount.timingVerdict}
                      leaveLabel={selectedAccount.leaveUntilLabel}
                    />
                    {selectedAccount.installedBaseTiming && (
                      <ClaimBadge label={selectedAccount.installedBaseTiming.basisLabel} />
                    )}
                  </div>
                  {selectedAccount.installedBaseTiming && (
                    <p className="mt-2 text-xs leading-relaxed text-[#5C5750]">
                      <span className="font-semibold text-[#18171B]">
                        {selectedAccount.installedBaseTiming.basisSourceType},{' '}
                        {selectedAccount.installedBaseTiming.basisDate}
                      </span>{' '}
                      ({selectedAccount.installedBaseTiming.basisSourceName}).{' '}
                      {selectedAccount.installedBaseTiming.basisLine}
                    </p>
                  )}
                </div>
              </div>

              {/* ISOLATED PEOPLE FINDER & ENRICHMENT PANEL (Behaviour 13) */}
              <div
                ref={whoToCallRef}
                id="sdr-who-to-call"
                className={`glass-card rounded-2xl p-4 sm:p-5 transition-all ${
                  highlightReveal
                    ? 'border-[#C9A45C] ring-2 ring-[#C9A45C]/30'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DFD8CC] pb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm">
                      <UserCheck className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#111114]">
                        People Finder &amp; Contact Reveal
                      </div>
                      <div className="text-[11px] font-medium text-[#8A6520]">
                        Outreach contacts only — never added to briefs
                      </div>
                    </div>
                  </div>
                  <Behaviour13Badge context="outreach" />
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5C5750] tabular-nums">
                    <Coins className="h-3.5 w-3.5 text-[#9A742B]" />
                    {profile.enrichmentProvider} · ${profile.enrichmentUnitCostUsd.toFixed(2)}/reveal · Spent ${totalSpend.toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={handleRunExaPeopleFinder}
                    disabled={findingPeople || !profile.peopleFinderEnabled}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {findingPeople ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3 text-[#E6CA8A]" />
                    )}
                    {exaApiKey ? 'Find via Deep Search' : 'Find people'}
                  </button>
                </div>

                {!profile.peopleFinderEnabled && (
                  <p className="mt-2 text-[11px] text-[#787168]">
                    People Finder is turned off in Admin Setup → Accounts.
                  </p>
                )}

                {finderStatus && (
                  <div className="mt-3 rounded-xl border border-[#C9A45C]/35 bg-[#FBF5E8]/90 px-3 py-2 text-[11px] font-medium text-[#8A6520]">
                    {finderStatus}
                  </div>
                )}

                <div className="mt-3.5 space-y-2.5">
                  {accountProspects.length === 0 ? (
                    <div className="glass-inset rounded-xl p-3.5 text-xs text-[#5C5750]">
                      <div className="font-bold text-[#111114]">{selectedAccount.meetingPersona}</div>
                      <p className="mt-0.5 text-[11px] text-[#5C5750]">
                        No contacts loaded yet. Click <strong>{exaApiKey ? 'Find via Deep Search' : 'Find people'}</strong> to search public executive profiles.
                      </p>
                    </div>
                  ) : (
                    accountProspects.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl border border-[#DFD8CC] bg-white p-3.5 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-display text-sm font-bold text-[#111114]">
                                {p.fullName}
                              </span>
                              <span className="rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2 py-0.5 text-[10px] font-semibold text-[#8A6520]">
                                {p.decisionMakerRank}
                              </span>
                            </div>
                            <div className="mt-0.5 text-xs text-[#5C5750]">{p.title}</div>
                            {p.checkStillInRole && (
                              <span className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-[#C9A45C]/40 bg-[#FBF5E8] px-2 py-0.5 text-[10px] font-bold text-[#8A6520]">
                                <AlertCircle className="h-3 w-3 text-[#9A742B]" />
                                Check still in role
                              </span>
                            )}
                          </div>
                          <a
                            href={p.publicProfileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="compact-pill shrink-0 rounded-lg p-1.5 text-[#8A6520] hover:bg-[#FBF5E8]"
                            title="Public profile source"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>

                        {profile.contactEnrichmentEnabled && (
                          <div className="glass-inset mt-3 rounded-xl p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="space-y-0.5 font-mono text-[11px] text-[#2A2724]">
                                <div>
                                  {p.isRevealed ? p.revealedEmail || 'No work email returned' : p.maskedEmail}
                                </div>
                                <div>
                                  {p.isRevealed ? p.revealedPhone || 'No direct phone returned' : p.maskedPhone}
                                </div>
                              </div>
                              {p.isRevealed ? (
                                p.revealedPhone ? (
                                  <a
                                    href={`tel:${p.revealedPhone.replace(/\s+/g, '')}`}
                                    className="btn-sage inline-flex items-center gap-1 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold"
                                  >
                                    <PhoneCall className="h-3 w-3" /> Call now
                                  </a>
                                ) : (
                                  <span className="rounded-lg border border-[#DFD8CC] bg-[#F5F1EA] px-2.5 py-1 text-[10.5px] font-semibold text-[#5C5750]">
                                    Email only
                                  </span>
                                )
                              ) : (
                                <button
                                  type="button"
                                  disabled={revealingId === p.id}
                                  onClick={() => handleRevealClick(p)}
                                  className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {revealingId === p.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Eye className="h-3 w-3 text-[#E6CA8A]" />
                                  )}
                                  {revealingId === p.id
                                    ? 'Revealing...'
                                    : `Reveal Contact ($${p.revealCostUsd.toFixed(2)})`}
                                </button>
                              )}
                            </div>
                            <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#787168]">
                              <span>{p.provider} · Outreach contacts only</span>
                              <span>Pulled {p.pulledDate}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* BELOW LEFT: IF THEY PUSH BACK (Collapsible 18K Champagne Silk) */}
              <div ref={pushbackRef} className="glass-tint-violet rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPushbackOpen((v) => !v)}
                  aria-expanded={pushbackOpen}
                  className="flex w-full items-center justify-between gap-2 p-4 sm:p-5 text-left transition hover:bg-white/35 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8A6520]">
                        If they push back
                      </span>
                      <span className="rounded-md bg-white/85 border border-[#C9A45C]/40 px-2 py-0.5 text-[10px] font-bold text-[#8A6520] tabular-nums">
                        {objections.length} responses
                      </span>
                    </div>
                    {!pushbackOpen && (
                      <p className="mt-1 truncate text-xs text-[#5C5750]">
                        &ldquo;Send me an email&rdquo; · &ldquo;Already use Prisma&rdquo; · &ldquo;Not a priority&rdquo;
                      </p>
                    )}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/85 border border-[#C9A45C]/40 px-2.5 py-1 text-[11px] font-semibold text-[#8A6520]">
                    {pushbackOpen ? 'Hide' : 'Open'}
                    {pushbackOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>

                {pushbackOpen && (
                  <div className="animate-accordion space-y-2 px-4 pb-4 sm:px-5 sm:pb-5">
                    {objections.map((obj, idx) => {
                      const isOpen = openObjectionIdx === idx;
                      return (
                        <div
                          key={obj.prompt}
                          className="rounded-xl border border-[#C9A45C]/30 bg-white/88 transition"
                        >
                          <button
                            type="button"
                            onClick={() => setOpenObjectionIdx(isOpen ? -1 : idx)}
                            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left cursor-pointer"
                          >
                            <span className="text-xs font-bold text-[#111114]">{obj.prompt}</span>
                            {isOpen ? (
                              <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[#8A6520]" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#787168]" />
                            )}
                          </button>
                          {isOpen && (
                            <div className="animate-accordion px-4 pb-3.5 text-xs leading-relaxed text-[#2A2724]">
                              {obj.response}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: Flagship OBSIDIAN LACQUER "RUN THE CALL" Console + Sovereign Emerald Rules */}
            <div className="lg:col-span-6 space-y-4">
              {/* RUN THE CALL (claret-velvet-hero — Dark Piano-Lacquer Obsidian Console) */}
              <div className="claret-velvet-hero relative overflow-hidden rounded-2xl p-4 sm:p-6 text-[#FAF8F4]">
                {/* Subtle luxury ambient light wash */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-12 bottom-10 h-44 w-44 rounded-full bg-[#19674B]/22 blur-3xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/3 bottom-6 h-32 w-40 rounded-full bg-[#C9A45C]/18 blur-3xl"
                />

                <div className="relative space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="eyebrow-rule text-[#E6CA8A]">Run the Call · Live Script</span>
                      <div className="font-display mt-0.5 text-lg sm:text-xl font-bold text-[#FAF8F4] truncate">
                        {selectedAccount.name}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCallStep(1);
                        setBusyBranch(false);
                      }}
                      className="compact-pill inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#C9A45C]/30 bg-white/[0.07] px-2.5 py-1.5 text-[11px] font-semibold text-[#E6CA8A] hover:bg-white/[0.13] hover:text-[#FAF8F4] transition cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Start again
                    </button>
                  </div>

                  {/* Behaviour 12 Do-Not-Mention Muted Venetian Crimson Warning inside Console */}
                  {doNotMentionSignals.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E08A98]/35 bg-[#8C2434]/35 px-3 py-2 text-xs text-[#FCECEE] backdrop-blur-md">
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F2A7B3]" />
                        <span className="min-w-0 break-words leading-snug">
                          <strong className="text-white">Off-limits:</strong> {doNotMentionSignals[0].title}
                        </span>
                      </div>
                      <DoNotMentionBadge dark reason={doNotMentionSignals[0].doNotMentionReason} />
                    </div>
                  )}

                  {/* Scannable 4-Beat Script Progress Strip */}
                  <div className="grid grid-cols-4 keep-4-col gap-1.5 rounded-xl border border-[#C9A45C]/20 bg-white/[0.05] p-1">
                    {(
                      [
                        { num: 1 as const, label: '1. Opener' },
                        { num: 2 as const, label: '2. Relevance Hook' },
                        { num: 3 as const, label: '3. Discovery Ask' },
                        { num: 4 as const, label: '4. Close for Meeting' },
                      ] as const
                    ).map((beat) => {
                      const activeBeat = callStep === beat.num;
                      const doneBeat = callStep > beat.num;
                      return (
                        <button
                          key={beat.num}
                          type="button"
                          onClick={() => setCallStep(beat.num)}
                          className={`compact-pill truncate rounded-lg px-2 py-1.5 text-center text-[10.5px] font-semibold transition cursor-pointer ${
                            activeBeat
                              ? 'bg-[#E6CA8A] text-[#111114] shadow-xs'
                              : doneBeat
                                ? 'bg-[#19674B]/40 text-[#9FE0C3]'
                                : 'text-[#C8C2B8] hover:bg-white/10 hover:text-[#FAF8F4]'
                          }`}
                        >
                          {beat.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* 4-Step Interactive Script Stepper */}
                  <div className="space-y-2">
                    {/* STEP 1 — 1. Opener */}
                    <div
                      className={`rounded-xl border transition-all ${
                        callStep === 1
                          ? 'border-[#C9A45C]/50 bg-[#18171B]/85 p-3.5 sm:p-4 shadow-lg shadow-black/30'
                          : 'border-white/12 bg-white/[0.04] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.08]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setCallStep(1)}
                        className="flex w-full items-center gap-3 text-left cursor-pointer"
                      >
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-xs font-bold tabular-nums ${
                            callStep === 1
                              ? 'bg-[#E6CA8A] text-[#111114] shadow-xs'
                              : callStep > 1
                                ? 'bg-[#19674B]/40 text-[#9FE0C3] border border-[#52B788]/35'
                                : 'bg-white/10 text-[#C8C2B8] border border-white/15'
                          }`}
                        >
                          {callStep > 1 ? <Check className="h-3.5 w-3.5" /> : '1'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span
                            className={`text-xs font-bold ${
                              callStep === 1 ? 'text-[#E6CA8A]' : 'text-[#FAF8F4]/90'
                            }`}
                          >
                            1. Opener
                          </span>
                          <span className="ml-2 text-[11px] text-[#C8C2B8]/80">
                            Earn 30 seconds honestly
                          </span>
                        </div>
                      </button>

                      {callStep === 1 && (
                        <div className="mt-3 space-y-2.5 pl-0 sm:pl-9">
                          <div className="rounded-lg border border-[#C9A45C]/30 bg-[#C9A45C]/[0.08] px-3 py-2.5">
                            <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#FAF8F4]">
                              &ldquo;Hi {prospectFirstName}, it&rsquo;s {repFirstName} from{' '}
                              {profile.companyName}. I know I&rsquo;m calling out of the blue. Can I
                              take 30 seconds to tell you why, and you decide if we keep talking?&rdquo;
                            </p>
                          </div>
                          <div className="space-y-0.5 text-[11px]">
                            <div className="font-semibold text-[#E6CA8A]">
                              Pause. Let them answer.
                            </div>
                            <div className="text-[#C8C2B8]">
                              Why: Honest about the interruption, and gives them control. The
                              permission opener books 11.2% of the time.
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setBusyBranch(false);
                                setCallStep(2);
                              }}
                              className="btn-champagne compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                            >
                              Go ahead <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setBusyBranch((b) => !b)}
                              className={`compact-pill inline-flex items-center gap-1.5 rounded-[10px] border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                                busyBranch
                                  ? 'border-[#E6CA8A]/55 bg-[#C9A45C]/20 text-[#FAF8F4]'
                                  : 'border-white/20 bg-white/[0.08] text-[#FAF8F4] hover:bg-white/[0.14]'
                              }`}
                            >
                              I&rsquo;m busy
                            </button>
                          </div>

                          {busyBranch && (
                            <div className="rounded-xl border border-[#C9A45C]/40 bg-[#C9A45C]/12 p-3 space-y-2">
                              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#E6CA8A]">
                                <CalendarClock className="h-3.5 w-3.5" />
                                Respect &amp; pivot branch
                              </div>
                              <p className="text-xs leading-relaxed text-[#FAF8F4]">
                                &ldquo;Totally fair &mdash; I&rsquo;ll let you go. Is Thursday at
                                10:00 better for 2 minutes, or should I send a 3-line note on{' '}
                                {primarySafeSignal
                                  ? primarySafeSignal.title.slice(0, 56)
                                  : selectedAccount.installedBase[0] || 'your cloud compliance timeline'}
                                ?&rdquo;
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setStep(3)}
                                  className="compact-pill rounded-lg bg-[#C9A45C]/25 border border-[#E6CA8A]/45 px-2.5 py-1 text-[11px] font-semibold text-[#FAF8F4] hover:bg-[#C9A45C]/35 cursor-pointer"
                                >
                                  Log reschedule &rarr;
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDraftModalOpen(true)}
                                  className="compact-pill rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-[#FAF8F4] hover:bg-white/15 cursor-pointer"
                                >
                                  3-line draft
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBusyBranch(false);
                                    setCallStep(2);
                                  }}
                                  className="text-[11px] font-semibold text-[#E6CA8A] underline underline-offset-2 hover:text-white cursor-pointer"
                                >
                                  They gave 30s &rarr; Step 2
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* STEP 2 */}
                    <div
                      className={`rounded-xl border transition-all ${
                        callStep === 2
                          ? 'border-[#C9A45C]/50 bg-[#18171B]/85 p-3.5 sm:p-4 shadow-lg shadow-black/30'
                          : 'border-white/12 bg-white/[0.04] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.08]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setCallStep(2)}
                        className="flex w-full items-center gap-3 text-left cursor-pointer"
                      >
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-xs font-bold tabular-nums ${
                            callStep === 2
                              ? 'bg-[#E6CA8A] text-[#111114] shadow-xs'
                              : callStep > 2
                                ? 'bg-[#19674B]/40 text-[#9FE0C3] border border-[#52B788]/35'
                                : 'bg-white/10 text-[#C8C2B8] border border-white/15'
                          }`}
                        >
                          {callStep > 2 ? <Check className="h-3.5 w-3.5" /> : '2'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span
                            className={`text-xs font-bold ${
                              callStep === 2 ? 'text-[#E6CA8A]' : 'text-[#FAF8F4]/90'
                            }`}
                          >
                            2. Relevance Hook
                          </span>
                          <span className="ml-2 text-[11px] text-[#C8C2B8]/80">
                            Cite one dated public signal
                          </span>
                        </div>
                      </button>

                      {callStep === 2 && (
                        <div className="mt-3 space-y-2.5 pl-0 sm:pl-9">
                          <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#FAF8F4]">
                            &ldquo;The reason for my call is {safeReasonText}. Peer{' '}
                            {selectedAccount.region} {selectedAccount.industry.toLowerCase()} teams
                            running {selectedAccount.installedBase[0] || 'multi-cloud'} tell us
                            continuous audit evidence still consumes weeks of engineering time every
                            quarter.&rdquo;
                          </p>
                          <div className="text-[11px] text-[#E6CA8A]/90">
                            Public source only — sensitive signals excluded. Stating &ldquo;The reason for
                            my call is...&rdquo; lifts success 2.1x.
                          </div>
                          <button
                            type="button"
                            onClick={() => setCallStep(3)}
                            className="btn-champagne compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                          >
                            Next <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* STEP 3 */}
                    <div
                      className={`rounded-xl border transition-all ${
                        callStep === 3
                          ? 'border-[#C9A45C]/50 bg-[#18171B]/85 p-3.5 sm:p-4 shadow-lg shadow-black/30'
                          : 'border-white/12 bg-white/[0.04] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.08]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setCallStep(3)}
                        className="flex w-full items-center gap-3 text-left cursor-pointer"
                      >
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-xs font-bold tabular-nums ${
                            callStep === 3
                              ? 'bg-[#E6CA8A] text-[#111114] shadow-xs'
                              : callStep > 3
                                ? 'bg-[#19674B]/40 text-[#9FE0C3] border border-[#52B788]/35'
                                : 'bg-white/10 text-[#C8C2B8] border border-white/15'
                          }`}
                        >
                          {callStep > 3 ? <Check className="h-3.5 w-3.5" /> : '3'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span
                            className={`text-xs font-bold ${
                              callStep === 3 ? 'text-[#E6CA8A]' : 'text-[#FAF8F4]/90'
                            }`}
                          >
                            3. Discovery Ask
                          </span>
                          <span className="ml-2 text-[11px] text-[#C8C2B8]/80">
                            One sharp question, then listen
                          </span>
                        </div>
                      </button>

                      {callStep === 3 && (
                        <div className="mt-3 space-y-2.5 pl-0 sm:pl-9">
                          <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#FAF8F4]">
                            &ldquo;{tailoredQuestion}&rdquo;
                          </p>
                          <div className="text-[11px] text-[#E6CA8A]/90">
                            Ask one sharp question, then stay silent for 5 seconds. Let the buyer
                            confirm or correct your read.
                          </div>
                          <button
                            type="button"
                            onClick={() => setCallStep(4)}
                            className="btn-champagne compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                          >
                            Next <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* STEP 4 */}
                    <div
                      className={`rounded-xl border transition-all ${
                        callStep === 4
                          ? 'border-[#C9A45C]/50 bg-[#18171B]/85 p-3.5 sm:p-4 shadow-lg shadow-black/30'
                          : 'border-white/12 bg-white/[0.04] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.08]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setCallStep(4)}
                        className="flex w-full items-center gap-3 text-left cursor-pointer"
                      >
                        <span
                          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-xs font-bold tabular-nums ${
                            callStep === 4
                              ? 'bg-[#E6CA8A] text-[#111114] shadow-xs'
                              : 'bg-white/10 text-[#C8C2B8] border border-white/15'
                          }`}
                        >
                          4
                        </span>
                        <div className="min-w-0 flex-1">
                          <span
                            className={`text-xs font-bold ${
                              callStep === 4 ? 'text-[#E6CA8A]' : 'text-[#FAF8F4]/90'
                            }`}
                          >
                            4. Close for Meeting
                          </span>
                          <span className="ml-2 text-[11px] text-[#C8C2B8]/80">
                            Offer two concrete time slots
                          </span>
                        </div>
                      </button>

                      {callStep === 4 && (
                        <div className="mt-3 space-y-2 pl-0 sm:pl-9">
                          <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#FAF8F4]">
                            &ldquo;Worth a 15-minute briefing next week to share how {proofPhrase}{' '}
                            &mdash; and see if sitting read-only alongside your current stack makes
                            sense?&rdquo;
                          </p>
                          <div className="text-[11px] text-[#9FE0C3]">
                            Low-friction ask: offer two specific slots, then lock the calendar invite
                            live.
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Frosted Obsidian Objection Pills (Horizontally scrollable one-row quick jump) */}
                  <div className="space-y-1.5 pt-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#C8C2B8]">
                      Quick objection pivots
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 whitespace-nowrap">
                      {objections.map((obj, idx) => (
                        <button
                          key={obj.short}
                          type="button"
                          onClick={() => handleJumpToObjection(idx)}
                          className="compact-pill shrink-0 whitespace-nowrap rounded-lg border border-[#C9A45C]/30 bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-[#FAF8F4] backdrop-blur-md hover:border-[#E6CA8A]/55 hover:bg-white/[0.14] transition cursor-pointer"
                        >
                          &ldquo;{obj.short}&rdquo;
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Compact Refracted Action Footer — Zero overlapping badges */}
                  <div
                    className={`claret-refracted-bar grid gap-2 rounded-xl p-2.5 ${
                      profile.contactEnrichmentEnabled ? 'grid-cols-2 keep-2-col' : 'grid-cols-1'
                    }`}
                  >
                    {profile.contactEnrichmentEnabled &&
                      (revealedProspect && revealedProspect.revealedPhone ? (
                        <a
                          href={`tel:${revealedProspect.revealedPhone.replace(/\s+/g, '')}`}
                          className="btn-champagne inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-bold"
                        >
                          <PhoneCall className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Call {revealedProspect.revealedPhone}</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={handleScrollToReveal}
                          className="btn-champagne inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-bold cursor-pointer"
                        >
                          <PhoneCall className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">Reveal &amp; Call</span>
                        </button>
                      ))}

                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] border border-[#C9A45C]/35 bg-white/[0.08] px-3 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-white/[0.15] transition cursor-pointer"
                    >
                      <span className="truncate">Log this call</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#E6CA8A]" />
                    </button>
                  </div>
                </div>
              </div>

              {/* BELOW RIGHT: COLD-CALL RULES (Collapsible Sovereign Emerald Crystal) */}
              <div className="glass-tint-sky rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setRulesOpen((v) => !v)}
                  aria-expanded={rulesOpen}
                  className="flex w-full items-center justify-between gap-2 p-4 sm:p-5 text-left transition hover:bg-white/35 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#14533C]">
                        Cold-call rules
                      </span>
                      <span className="rounded-md bg-white/85 border border-[#14533C]/25 px-2 py-0.5 text-[10px] font-bold text-[#14533C]">
                        3 rules · Sensitive signals excluded
                      </span>
                    </div>
                    {!rulesOpen && (
                      <p className="mt-1 truncate text-xs text-[#2A2724]">
                        Skip &ldquo;bad time?&rdquo; · State reason early · Never mention flagged signals
                      </p>
                    )}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/85 border border-[#14533C]/25 px-2.5 py-1 text-[11px] font-semibold text-[#14533C]">
                    {rulesOpen ? 'Hide' : 'View'}
                    {rulesOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>

                {rulesOpen && (
                  <ul className="animate-accordion space-y-2.5 px-4 pb-4 sm:px-5 sm:pb-5 text-xs leading-relaxed text-[#2A2724]">
                    <li>
                      <strong className="text-[#111114]">
                        Never open with &ldquo;Did I catch you at a bad time?&rdquo;
                      </strong>{' '}
                      It invites an easy no. Calls that open with it book 0.9% of the time.
                    </li>
                    <li>
                      <strong className="text-[#111114]">
                        Say &ldquo;The reason for my call is...&rdquo; early.
                      </strong>{' '}
                      Stating the reason lifts success 2.1 times.
                    </li>
                    <li>
                      <strong className="text-[#111114]">
                        Never mention flagged sensitive signals.
                      </strong>{' '}
                      Incidents, fines, job cuts, or website visits stay strictly off the call
                      (sensitive signals excluded).
                    </li>
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          3-CHANNEL OUTREACH DRAFTS MODAL (Email · LinkedIn ≤300 · WhatsApp)
         ==================================================================== */}
      <GlassModal
        open={draftModalOpen}
        onClose={() => setDraftModalOpen(false)}
        title={`Draft Outreach — ${selectedAccount.name}`}
        subtitle="One public signal, one question. Review and send from your own app — WhyLine never sends."
      >
        {(() => {
          const sigTitle =
            primarySafeSignal?.title || `${selectedAccount.region} cloud & compliance priorities`;
          const sigSrc = primarySafeSignal?.sourceName || selectedAccount.domain;
          const proofLine = topWin
            ? `${topWin.permission === 'Public' ? topWin.customer : `a ${selectedAccount.region} enterprise peer`} — ${topWin.outcome}`
            : 'a regional peer cut audit prep from weeks to days with 100% in-country hosting';
          const drafts = {
            en: {
              emailSubject: `${selectedAccount.name} — ${sigTitle.slice(0, 52)}`,
              emailBody: `Hi ${prospectFirstName === '[name]' ? selectedAccount.meetingPersona.split(' ')[0] + ' team' : prospectFirstName},\n\n${primarySafeSignal ? `I saw the ${sigSrc} update on "${sigTitle}".` : `Reaching out to ${selectedAccount.region} ${selectedAccount.industry} leaders modernizing ${selectedAccount.installedBase[0] || 'hybrid cloud'}.`}\n\nPeer teams running ${selectedAccount.installedBase[0] || 'hybrid cloud'} tell us continuous audit evidence still takes 4–6 weeks a quarter manually.\n\nWorth a brief 15-minute exchange next week on how ${proofLine}?\n\nBest regards,`,
              linkedin: `${primarySafeSignal ? `Saw the ${sigSrc} update on ${selectedAccount.name}'s ${sigTitle.slice(0, 52)}.` : `Following ${selectedAccount.name}'s ${selectedAccount.region} cloud roadmap.`} Helping regional leaders automate in-country compliance evidence—would love to connect.`,
              whatsapp: `Hi — [Introducer] suggested I reach out regarding ${selectedAccount.name}'s upcoming ${selectedAccount.installedBase[0] || 'cloud'} compliance priorities. Would a 10-min call next week work?`,
            },
            ar: {
              emailSubject: `${selectedAccount.name} — أولويات الامتثال السحابي`,
              emailBody: `تحية طيبة،\n\nاطلعت على التحديث المنشور حول ${selectedAccount.name} وتوسع أعمالكم السحابية.\n\nتشير تجارب فرق الأمن السيبراني في المنطقة إلى أن تجهيز أدلة التدقيق يدوياً يستهلك عدة أسابيع كل ربع سنة.\n\nهل يناسبكم لقاء مختصر لمدة 15 دقيقة الأسبوع القادم لمشاركة تجربة ${topWin ? (topWin.permission === 'Public' ? `${topWin.customer} (${topWin.outcome})` : `عميل إقليمي رائد (${topWin.outcome})`) : 'عميل إقليمي رائد'}؟\n\nمع خالص التحية،`,
              linkedin: `اطلعت على مستجدات ${selectedAccount.name} في التحول السحابي. نعمل مع قيادات الأمن السيبراني بالمنطقة على أتمتة الامتثال داخل الدولة. يسعدني التواصل.`,
              whatsapp: `مرحباً، اقترح [الوسيط] أن أتواصل معكم بخصوص أولويات الامتثال السحابي في ${selectedAccount.name}. هل يناسبكم اتصال سريع لمدة 10 دقائق الأسبوع القادم؟`,
            },
          };
          const cur = drafts[draftLang];
          const activeText =
            draftChannel === 'email'
              ? `Subject: ${cur.emailSubject}\n\n${cur.emailBody}`
              : draftChannel === 'linkedin'
                ? cur.linkedin
                : cur.whatsapp;
          const liLen = cur.linkedin.length;

          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="glass-pill inline-flex rounded-xl p-1">
                  {(['email', 'linkedin', 'whatsapp'] as const).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setDraftChannel(ch)}
                      className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold capitalize cursor-pointer ${
                        draftChannel === ch ? 'btn-claret' : 'text-[#5C5750] hover:text-[#111114]'
                      }`}
                    >
                      {ch === 'whatsapp' ? 'WhatsApp' : ch === 'linkedin' ? 'LinkedIn' : 'Email'}
                    </button>
                  ))}
                </div>

                <div className="glass-pill inline-flex rounded-xl p-1">
                  {(['en', 'ar'] as const).map((lg) => (
                    <button
                      key={lg}
                      type="button"
                      onClick={() => setDraftLang(lg)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        draftLang === lg ? 'btn-claret' : 'text-[#5C5750] hover:text-[#111114]'
                      }`}
                    >
                      {lg === 'en' ? 'English' : 'العربية'}
                    </button>
                  ))}
                </div>
              </div>

              {draftChannel === 'whatsapp' && (
                <div className="rounded-xl border border-[#C9A45C]/40 bg-[#FBF5E8] px-3 py-2 text-[11px] text-[#5C4415]">
                  <strong className="text-[#111114]">Warm-intro rule:</strong> Use WhatsApp only after a warm introduction.
                  Replace <code>[Introducer]</code> before sending.
                </div>
              )}

              <div
                dir={draftLang === 'ar' ? 'rtl' : 'ltr'}
                className={`glass-inset rounded-xl p-4 text-xs leading-relaxed text-[#18171B] whitespace-pre-line ${
                  draftLang === 'ar' ? 'font-arabic text-right' : ''
                }`}
              >
                {activeText}
              </div>

              {draftChannel === 'linkedin' && (
                <div
                  className={`text-[11px] font-semibold ${
                    liLen > 300 ? 'text-[#8C2434]' : 'text-[#5C5750]'
                  }`}
                >
                  {liLen} of 300 characters (LinkedIn invitation limit) · You send from your own
                  LinkedIn.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(activeText).catch(() => {});
                      setDraftCopied(true);
                      setTimeout(() => setDraftCopied(false), 1800);
                    }}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
                  >
                    {draftCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {draftCopied ? 'Copied' : 'Copy'}
                  </button>
                  {draftChannel === 'email' && (
                    <a
                      href={`https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(
                        cur.emailSubject
                      )}&body=${encodeURIComponent(cur.emailBody)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold"
                    >
                      <Mail className="h-3.5 w-3.5 text-[#9A742B]" /> Open in Gmail
                    </a>
                  )}
                  {draftChannel === 'whatsapp' && (
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(cur.whatsapp)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> Open WhatsApp
                    </a>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setDraftModalOpen(false)}
                  className="btn-parchment rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          );
        })()}
      </GlassModal>

      {/* ====================================================================
          SDR STEP 3: LOG THE CALL
         ==================================================================== */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="eyebrow-rule">Step 3 · Log Outcome</span>
              <h2 className="font-display mt-1.5 text-3xl sm:text-4xl font-bold leading-tight text-[#111114]">
                Log Call Outcome
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#5C5750]">
                Tap one outcome to log a CRM activity note and re-rank tomorrow&rsquo;s call queue automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Call Card
            </button>
            <div className="mobile-only-view w-full">
              <div className="relative">
                <select
                  aria-label="Switch account"
                  value={selectedAccount.id}
                  onChange={(e) => onSelectAccount(e.target.value)}
                  className="w-full appearance-none rounded-xl border border-[#D9CEBC] bg-white/95 py-2 pl-3 pr-8 text-xs font-semibold text-[#111114] shadow-xs outline-none focus:border-[#C9A45C] focus:ring-4 focus:ring-[#C9A45C]/18 cursor-pointer"
                >
                  {sortedAccounts.map((acc, idx) => (
                    <option key={acc.id} value={acc.id}>
                      #{idx + 1} · {acc.name} ({acc.hqCity})
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C5750]" />
              </div>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#C9A45C]/45 bg-[#111114] font-display text-sm font-bold text-[#E6CA8A] shadow-sm">
                {getCompanyInitials(selectedAccount.name)}
              </div>
              <div>
                <div className="font-display text-lg font-bold text-[#111114]">
                  How did the call with {selectedAccount.name} go?
                </div>
                <div className="text-xs text-[#5C5750]">
                  One tap logs the activity and feeds your leader&rsquo;s capacity view.
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-2.5">
              {[
                'Connected',
                'Meeting booked',
                'Not now',
                'Wrong person',
                'Voicemail / WhatsApp sent',
              ].map((outcome) => {
                const active = loggedOutcome === outcome;
                return (
                  <button
                    key={outcome}
                    type="button"
                    disabled={loggingOutcome}
                    onClick={() => handleLogCallOutcome(outcome)}
                    className={`inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-60 ${
                      active ? 'btn-claret' : 'btn-parchment'
                    }`}
                  >
                    {loggingOutcome && active ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Phone className="h-3.5 w-3.5" />
                    )}
                    {outcome}
                  </button>
                );
              })}
            </div>

            <div className="glass-inset mt-5 rounded-xl px-4 py-3 text-xs text-[#5C5750]">
              <strong className="text-[#111114]">Saved to your CRM timeline:</strong> a call
              activity on{' '}
              <span className="font-semibold text-[#111114]">{selectedAccount.name}</span> with the
              outcome. &ldquo;Meeting booked&rdquo; also creates a follow-up task for the AE.
              Contact details never enter briefs.
            </div>

            {loggedOutcome && (
              <div className="glass-tint-sky mt-4 rounded-xl border border-[#14533C]/25 p-4 text-xs text-[#14533C]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    {loggingOutcome ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#19674B]" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 text-[#19674B]" />
                    )}
                    <span>
                      {loggingOutcome
                        ? `Logging "${loggedOutcome}"…`
                        : `Logged to CRM — ${loggedOutcome}`}
                    </span>
                  </div>
                  {!loggingOutcome && loggedSync && (
                    <span className="inline-flex items-center rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#14533C]">
                      Activity Logged
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-[#19674B]">
                  {`Recorded on ${selectedAccount.name} in your CRM timeline. No team-owned CRM fields were overwritten.`}
                </p>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#DFD8CC] pt-4">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Call Queue
              </button>
              <button
                type="button"
                onClick={handleNextAccount}
                className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2.5 text-xs font-semibold cursor-pointer"
              >
                Next Account <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
