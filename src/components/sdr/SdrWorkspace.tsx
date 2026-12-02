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
            ? `Found ${res.prospects.length} public executive profiles via Exa People Finder (stored in isolated Outreach DB).`
            : `Loaded ${res.prospects.length} decision-maker candidates (add Exa key in top bar for live Exa people search).`,
      }));
    } catch (err) {
      setFinderStatusByAccount((prev) => ({
        ...prev,
        [selectedAccount.id]: err instanceof Error ? err.message : 'Exa People Finder error.',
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
          note: res.note,
        },
      }));
    } catch (err) {
      setLoggedSyncByAccount((prev) => ({
        ...prev,
        [accountId]: {
          outcome,
          mode: 'fallback',
          note: err instanceof Error ? err.message : 'Logged locally in preview mode.',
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

  return (
    <div className="space-y-5">
      {/* ====================================================================
          SDR STEP 1: CALL QUEUE (Editorial Serif + Hairline KPI Strip)
         ==================================================================== */}
      {step === 1 && (
        <div className="space-y-5">
          {/* Editorial Header */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="eyebrow-rule">SDR · Step 1 of 3 · Call Queue</span>
                <span className="rounded-md border border-[#dfd5c6] bg-white/85 px-2.5 py-0.5 text-[11px] font-semibold text-[#5c4c47]">
                  {profile.hubspotPortalName.split('(')[0].trim()}
                </span>
              </div>
              <h2 className="font-display mt-2 text-3xl sm:text-4xl font-bold leading-tight text-[#1c1013]">
                Today&rsquo;s Call Queue
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
                Click any ranked account to open its live Call Card — every reason cites a dated public source and frozen accounts sink automatically.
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

          {/* Framed Architectural Parchment KPI Strip — Matches Homepage */}
          <div className="rounded-2xl border border-[#e5ddd0] bg-[#fffdf9]/75 px-4 py-3 md:px-6 md:py-4 backdrop-blur-md">
            <div className="grid grid-cols-3 keep-3-col divide-x divide-[#e5ddd0]">
              <div className="pr-2 sm:pr-6 min-w-0">
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                  Approach Now
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#1e5a3d] tabular-nums">
                    {approachNowCount}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#6c5b55] leading-tight">Calls today</span>
                </div>
              </div>
              <div className="px-2 sm:px-6 min-w-0">
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                  Ranked Queue
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#1c1013] tabular-nums">
                    {sortedAccounts.length}
                  </span>
                  <span className="text-[10.5px] sm:text-xs text-[#6c5b55] leading-tight">Frozen at bottom</span>
                </div>
              </div>
              <div className="pl-2 sm:pl-6 min-w-0">
                <div className="truncate text-[9.5px] sm:text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                  Contact Reveals ($)
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-display kpi-numeral text-3xl sm:text-4xl font-bold leading-none text-[#541625] tabular-nums">
                    ${totalSpend.toFixed(2)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10.5px] sm:text-xs text-[#6c5b55] leading-tight">
                    <Coins className="h-3 w-3 shrink-0 text-[#8f6920]" />
                    At cost · {profile.enrichmentProvider}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Desktop Ranked Queue Cards (Architectural Parchment Glass) */}
          <div className="desktop-only-view space-y-2.5">
            <div className="grid grid-cols-12 gap-3 px-5 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#8a7972]">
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
                    isSelected ? 'border-[#541625]/35 ring-1 ring-[#541625]/15' : ''
                  } ${isLeave ? 'opacity-70' : ''}`}
                >
                  <div className="grid grid-cols-12 items-center gap-3 px-5 py-4">
                    {/* Account + Claret Monogram */}
                    <div className="col-span-4 flex items-center gap-3.5 min-w-0">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold tracking-tight ${
                          isLeave
                            ? 'bg-[#e9e1d5] text-[#6c5b55]'
                            : 'bg-[#4f1323] text-[#fdfaf5] shadow-sm'
                        }`}
                      >
                        {getCompanyInitials(acc.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-display truncate text-base font-bold text-[#1c1013]">
                            {acc.name}
                          </span>
                          <span className="shrink-0 rounded-md border border-[#dfd5c6] bg-[#f7f2e9] px-1.5 py-0.5 text-[10px] font-bold text-[#6c5b55] tabular-nums">
                            #{idx + 1}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[#6c5b55]">
                          {acc.hqCity} · {acc.industry}
                        </div>
                      </div>
                    </div>

                    {/* Why Now + TimingBadge + DoNotMentionBadge */}
                    <div className="col-span-4 min-w-0 space-y-1.5">
                      <div className="line-clamp-1 text-xs font-semibold text-[#2d1d20]">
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
                      <div className="truncate text-xs font-bold text-[#1c1013]">
                        {firstProspect ? firstProspect.fullName : acc.meetingPersona}
                      </div>
                      {firstProspect?.checkStillInRole ? (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#e8d39f] bg-[#faf2de] px-2 py-0.5 text-[10px] font-bold text-[#835e18]">
                          Check still in role
                        </span>
                      ) : firstProspect ? (
                        <div className="mt-0.5 truncate text-[11px] text-[#6c5b55]">
                          {firstProspect.title}
                        </div>
                      ) : (
                        <div className="mt-0.5 truncate text-[11px] text-[#7c6b65]">Target persona</div>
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
                        className="btn-parchment compact-pill inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6c5b55] hover:text-[#1c1013] cursor-pointer"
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
                          isSelected ? 'btn-claret' : 'btn-parchment text-[#541625]'
                        }`}
                      >
                        Call card <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* Collapsible Queue Detail Tray */}
                  {isExpanded && (
                    <div className="animate-accordion border-t border-[#e3dace] bg-[#faf6ef]/70 px-5 py-3.5">
                      <div className="grid gap-3 md:grid-cols-3 text-xs">
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                            Public Trigger Source
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {safeSig && <ClaimBadge label={safeSig.label} />}
                            {safeSig?.catalogueId && <CatalogueBadge catalogueId={safeSig.catalogueId} />}
                            <span className="text-[11px] font-medium text-[#5c4c47]">
                              {safeSig?.sourceName || acc.brief.sixtySecondCard.whyNowSource}
                            </span>
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                            Installed Base
                          </div>
                          <p className="mt-1 text-xs font-medium text-[#2d1d20]">
                            {acc.installedBaseTiming?.currentTools || acc.installedBase.join(' · ')}
                          </p>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                            Act-by Posture
                          </div>
                          <p className="mt-1 text-xs text-[#5c4c47]">{acc.actByLine}</p>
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
                    isSelected ? 'border-[#541625]/40 ring-1 ring-[#541625]/15' : ''
                  } ${isLeave ? 'opacity-70' : ''}`}
                >
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-display text-xs font-bold ${
                            isLeave
                              ? 'bg-[#e9e1d5] text-[#6c5b55]'
                              : 'bg-[#4f1323] text-[#fdfaf5]'
                          }`}
                        >
                          {getCompanyInitials(acc.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-display truncate text-base font-bold text-[#1c1013] leading-snug">
                              {acc.name}
                            </span>
                            <span className="rounded border border-[#dfd5c6] bg-[#f7f2e9] px-1.5 py-0.5 text-[10px] font-bold text-[#6c5b55] tabular-nums">
                              #{idx + 1}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#6c5b55]">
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
                        className="compact-pill rounded-lg p-1 text-[#7c6b65] hover:text-[#1c1013] cursor-pointer"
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
                          <div className="text-xs font-semibold leading-snug text-[#1c1013]">
                            {safeSig?.title || acc.brief.sixtySecondCard.whyNow}
                          </div>
                          {safeSig && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <ClaimBadge label={safeSig.label} />
                              <span className="text-[11px] font-medium text-[#6c5b55]">
                                {safeSig.sourceName}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#e3dace]/80">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-[#1c1013]">
                          {firstProspect ? firstProspect.fullName : acc.meetingPersona}
                        </div>
                        {firstProspect?.checkStillInRole ? (
                          <span className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-[#e8d39f] bg-[#faf2de] px-2 py-0.5 text-[10px] font-bold text-[#835e18]">
                            Check still in role
                          </span>
                        ) : firstProspect ? (
                          <div className="truncate text-[11px] text-[#6c5b55]">{firstProspect.title}</div>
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
                          isSelected ? 'btn-claret' : 'btn-parchment text-[#541625]'
                        }`}
                      >
                        Call card <ArrowRight className="h-3.5 w-3.5" />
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
          SDR STEP 2: CALL CARD — PARCHMENT CONTEXT + CLARET VELVET CONSOLE
         ==================================================================== */}
      {step === 2 && (
        <div className="space-y-4">
          {/* Editorial Header */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="eyebrow-rule">SDR · Step 2 of 3 · Call Card</span>
              <h2 className="font-display mt-1.5 text-3xl sm:text-4xl font-bold leading-tight text-[#1c1013]">
                {selectedAccount.name}
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
                Run the 4-step script, reveal direct contact details if needed, then log the call outcome.
              </p>
            </div>
            <div className="mobile-only-view w-full">
              <div className="relative">
                <select
                  aria-label="Switch account"
                  value={selectedAccount.id}
                  onChange={(e) => onSelectAccount(e.target.value)}
                  className="w-full appearance-none rounded-xl border border-[#ded5c7] bg-white/95 py-2 pl-3 pr-8 text-xs font-semibold text-[#1c1013] shadow-xs outline-none focus:border-[#541625] focus:ring-2 focus:ring-[#541625]/15 cursor-pointer"
                >
                  {sortedAccounts.map((acc, idx) => (
                    <option key={acc.id} value={acc.id}>
                      #{idx + 1} · {acc.name} ({acc.hqCity})
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6c5b55]" />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDraftModalOpen(true)}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <Send className="h-3.5 w-3.5 text-[#541625]" /> Draft Outreach (EN / AR)
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Log Call Outcome → HubSpot <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Behaviour 12 Guardrail Banner (when flagged signals exist) */}
          {doNotMentionSignals.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e9c5ce] bg-[#faecef] px-4 py-2.5 text-xs text-[#7a1b31]">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-[#8a223a]" />
                <span>
                  <strong>Excluded from script &amp; outreach:</strong> {doNotMentionSignals[0].title}
                </span>
              </div>
              <DoNotMentionBadge reason={doNotMentionSignals[0].doNotMentionReason} />
            </div>
          )}

          {/* Split-Tone 2-Column Layout */}
          <div className="grid gap-5 lg:grid-cols-12 items-start">
            {/* LEFT COLUMN: Crisp Parchment Context + Isolated People Finder + Champagne Pushback */}
            <div className="lg:col-span-6 space-y-4">
              {/* Account Context Card (Architectural Parchment) */}
              <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold ${
                        selectedAccount.timingVerdict === 'Leave until'
                          ? 'bg-[#e9e1d5] text-[#6c5b55]'
                          : 'bg-[#4f1323] text-[#fdfaf5] shadow-sm'
                      }`}
                    >
                      {getCompanyInitials(selectedAccount.name)}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-xl font-bold tracking-tight text-[#1c1013]">
                        {selectedAccount.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-[#6c5b55]">{selectedAccount.actByLine}</p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md border border-[#e8d39f] bg-[#faf2de] px-2.5 py-1 text-[11px] font-bold text-[#835e18] tabular-nums">
                    #{selectedRank} today
                  </span>
                </div>

                {/* WHY YOU */}
                <div>
                  <div className="eyebrow-rule">Why You</div>
                  <p className="mt-1.5 text-sm font-medium text-[#2d1d20]">
                    {selectedAccount.industry} · {selectedAccount.hqCity}, {selectedAccount.region} (
                    {selectedAccount.employeeBand})
                  </p>
                </div>

                {/* WHY NOW */}
                <div className="border-t border-[#e3dace] pt-4">
                  <div className="eyebrow-rule">Why Now</div>
                  <p className="mt-1.5 text-sm font-semibold leading-snug text-[#1c1013]">
                    {primarySafeSignal?.title || selectedAccount.brief.sixtySecondCard.whyNow}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <ClaimBadge
                      label={primarySafeSignal?.label || selectedAccount.brief.sixtySecondCard.whyNowLabel}
                    />
                    {primarySafeSignal?.catalogueId && (
                      <CatalogueBadge catalogueId={primarySafeSignal.catalogueId} />
                    )}
                    <span className="text-xs font-medium text-[#6c5b55]">
                      · {primarySafeSignal?.sourceName || selectedAccount.brief.sixtySecondCard.whyNowSource}
                    </span>
                  </div>
                </div>

                {/* WHAT THEY RUN, AND TIMING (E25 Installed-Base Timing) */}
                <div className="border-t border-[#e3dace] pt-4">
                  <div className="eyebrow-rule">What They Run &amp; Timing</div>
                  <p className="mt-1.5 text-sm font-medium text-[#2d1d20]">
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
                    <p className="mt-2 text-xs leading-relaxed text-[#6c5b55]">
                      <span className="font-semibold text-[#3f2f2c]">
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
                    ? 'border-[#541625] ring-2 ring-[#541625]/25'
                    : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e3dace] pb-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#f7eef0] border border-[#e4cfd4] text-[#541625]">
                      <UserCheck className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div className="text-xs font-bold text-[#1c1013]">
                        People Finder &amp; Enrichment
                      </div>
                      <div className="text-[11px] text-[#6c5b55]">Who to call at {selectedAccount.name}</div>
                    </div>
                  </div>
                  <Behaviour13Badge context="outreach" />
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6c5b55] tabular-nums">
                    <Coins className="h-3.5 w-3.5 text-[#8f6920]" />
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
                      <Sparkles className="h-3 w-3 text-[#ead49e]" />
                    )}
                    {exaApiKey ? 'Find via Exa' : 'Find people'}
                  </button>
                </div>

                {!profile.peopleFinderEnabled && (
                  <p className="mt-2 text-[11px] text-[#7c6b65]">
                    People Finder is turned off in Workspace Set up → Step 3
                  </p>
                )}

                {finderStatus && (
                  <div className="mt-3 rounded-xl border border-[#e4cfd4] bg-[#f7eef0]/80 px-3 py-2 text-[11px] font-medium text-[#541625]">
                    {finderStatus}
                  </div>
                )}

                <div className="mt-3.5 space-y-2.5">
                  {accountProspects.length === 0 ? (
                    <div className="glass-inset rounded-xl p-3.5 text-xs text-[#5c4c47]">
                      <div className="font-bold text-[#1c1013]">{selectedAccount.meetingPersona}</div>
                      <p className="mt-0.5 text-[11px] text-[#6c5b55]">
                        No contacts loaded yet. Click <strong>Find people</strong> to search public profiles via Exa.
                      </p>
                    </div>
                  ) : (
                    accountProspects.map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl border border-[#e3dace] bg-white p-3.5 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-display text-sm font-bold text-[#1c1013]">
                                {p.fullName}
                              </span>
                              <span className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-2 py-0.5 text-[10px] font-semibold text-[#5d1a2b]">
                                {p.decisionMakerRank}
                              </span>
                            </div>
                            <div className="mt-0.5 text-xs text-[#5c4c47]">{p.title}</div>
                            {p.checkStillInRole && (
                              <span className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-[#e8d39f] bg-[#faf2de] px-2 py-0.5 text-[10px] font-bold text-[#835e18]">
                                <AlertCircle className="h-3 w-3 text-[#8f6920]" />
                                Check still in role
                              </span>
                            )}
                          </div>
                          <a
                            href={p.publicProfileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="compact-pill shrink-0 rounded-lg p-1.5 text-[#541625] hover:bg-[#f7eef0]"
                            title="Public profile source"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>

                        {profile.contactEnrichmentEnabled && (
                          <div className="glass-inset mt-3 rounded-xl p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="space-y-0.5 font-mono text-[11px] text-[#3f2f2c]">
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
                                  <span className="rounded-lg border border-[#dfd5c6] bg-[#f7f2e9] px-2.5 py-1 text-[10.5px] font-semibold text-[#6c5b55]">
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
                                    <Eye className="h-3 w-3 text-[#ead49e]" />
                                  )}
                                  {revealingId === p.id
                                    ? 'Revealing...'
                                    : `Reveal Contact ($${p.revealCostUsd.toFixed(2)})`}
                                </button>
                              )}
                            </div>
                            <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#7c6b65]">
                              <span>{p.provider} · Isolated outreach</span>
                              <span>Pulled {p.pulledDate}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* BELOW LEFT: IF THEY PUSH BACK (Collapsible Antique Champagne Crystal) */}
              <div ref={pushbackRef} className="glass-tint-violet rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPushbackOpen((v) => !v)}
                  aria-expanded={pushbackOpen}
                  className="flex w-full items-center justify-between gap-2 p-4 sm:p-5 text-left transition hover:bg-white/35 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#835e18]">
                        If they push back
                      </span>
                      <span className="rounded-md bg-white/85 border border-[#e8d39f] px-2 py-0.5 text-[10px] font-bold text-[#835e18] tabular-nums">
                        {objections.length} responses
                      </span>
                    </div>
                    {!pushbackOpen && (
                      <p className="mt-1 truncate text-xs text-[#5c4c47]">
                        &ldquo;Send me an email&rdquo; · &ldquo;Already use Prisma&rdquo; · &ldquo;Not a priority&rdquo;
                      </p>
                    )}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/85 border border-[#e8d39f] px-2.5 py-1 text-[11px] font-semibold text-[#835e18]">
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
                          className="rounded-xl border border-[#e8d39f]/70 bg-white/85 transition"
                        >
                          <button
                            type="button"
                            onClick={() => setOpenObjectionIdx(isOpen ? -1 : idx)}
                            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left cursor-pointer"
                          >
                            <span className="text-xs font-bold text-[#1c1013]">{obj.prompt}</span>
                            {isOpen ? (
                              <ChevronUp className="h-3.5 w-3.5 shrink-0 text-[#835e18]" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8a7972]" />
                            )}
                          </button>
                          {isOpen && (
                            <div className="animate-accordion px-4 pb-3.5 text-xs leading-relaxed text-[#4a3a37]">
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

            {/* RIGHT COLUMN: Flagship CLARET VELVET "RUN THE CALL" Console + Forest Sage Rules */}
            <div className="lg:col-span-6 space-y-4">
              {/* RUN THE CALL (claret-velvet-hero) */}
              <div className="claret-velvet-hero relative overflow-hidden rounded-2xl p-4 sm:p-6 text-[#fdfaf5]">
                {/* Subtle editorial light wash echoing the mockup */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-12 bottom-10 h-44 w-44 rounded-full bg-[#2f7b55]/25 blur-3xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/3 bottom-6 h-32 w-40 rounded-full bg-[#dcc07e]/18 blur-3xl"
                />

                <div className="relative space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="eyebrow-rule text-[#ead49e]">Run the Call · Live Script</span>
                      <div className="font-display mt-0.5 text-lg sm:text-xl font-bold text-[#fdfaf5] truncate">
                        {selectedAccount.name}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCallStep(1);
                        setBusyBranch(false);
                      }}
                      className="compact-pill inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#f5e6bf] hover:bg-white/15 hover:text-white transition cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Start again
                    </button>
                  </div>

                  {/* Behaviour 12 Do-Not-Mention Dark Rose-Blush Warning inside Console */}
                  {doNotMentionSignals.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8a3b3]/35 bg-[#7a1e34]/45 px-3 py-2 text-xs text-[#fbe8ec] backdrop-blur-md">
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f3b0c0]" />
                        <span className="min-w-0 break-words leading-snug">
                          <strong className="text-white">Off-limits:</strong> {doNotMentionSignals[0].title}
                        </span>
                      </div>
                      <DoNotMentionBadge dark reason={doNotMentionSignals[0].doNotMentionReason} />
                    </div>
                  )}

                  {/* 4-Step Interactive Script Stepper */}
                  <div className="space-y-2">
                    {/* STEP 1 — Champagne Gold Opener Highlight */}
                    <div
                      className={`rounded-xl border transition-all ${
                        callStep === 1
                          ? 'border-[#ead49e]/45 bg-[#2a0812]/65 p-3.5 sm:p-4 shadow-lg shadow-black/25'
                          : 'border-white/15 bg-white/[0.05] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.09]'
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
                              ? 'bg-[#ead49e] text-[#2b0a13] shadow-xs'
                              : callStep > 1
                                ? 'bg-[#2f7b55]/35 text-[#8ce0b3] border border-[#6bd49c]/40'
                                : 'bg-white/10 text-[#f0dde2]/80 border border-white/15'
                          }`}
                        >
                          {callStep > 1 ? <Check className="h-3.5 w-3.5" /> : '1'}
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            callStep === 1 ? 'text-[#ead49e]' : 'text-[#f4e7ea]/85'
                          }`}
                        >
                          Open: name, then own the cold call
                        </span>
                      </button>

                      {callStep === 1 && (
                        <div className="mt-3 space-y-2.5 pl-0 sm:pl-9">
                          <div className="rounded-lg border border-[#ead49e]/25 bg-[#ead49e]/[0.08] px-3 py-2.5">
                            <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#fdfaf5]">
                              &ldquo;Hi {prospectFirstName}, it&rsquo;s {repFirstName} from{' '}
                              {profile.companyName}. I know I&rsquo;m calling out of the blue. Can I
                              take 30 seconds to tell you why, and you decide if we keep talking?&rdquo;
                            </p>
                          </div>
                          <div className="space-y-0.5 text-[11px]">
                            <div className="font-semibold text-[#ead49e]">
                              Pause. Let them answer.
                            </div>
                            <div className="text-[#e5d2d7]/85">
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
                                  ? 'border-[#ead49e]/55 bg-[#ead49e]/20 text-[#fdfaf5]'
                                  : 'border-white/20 bg-white/10 text-[#f5e8eb] hover:bg-white/15'
                              }`}
                            >
                              I&rsquo;m busy
                            </button>
                          </div>

                          {busyBranch && (
                            <div className="rounded-xl border border-[#ead49e]/35 bg-[#ead49e]/12 p-3 space-y-2">
                              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#ead49e]">
                                <CalendarClock className="h-3.5 w-3.5" />
                                Respect &amp; pivot branch
                              </div>
                              <p className="text-xs leading-relaxed text-[#fdfaf5]">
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
                                  className="compact-pill rounded-lg bg-[#ead49e]/25 border border-[#ead49e]/45 px-2.5 py-1 text-[11px] font-semibold text-[#fdfaf5] hover:bg-[#ead49e]/35 cursor-pointer"
                                >
                                  Log reschedule &rarr;
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDraftModalOpen(true)}
                                  className="compact-pill rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/15 cursor-pointer"
                                >
                                  3-line draft
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBusyBranch(false);
                                    setCallStep(2);
                                  }}
                                  className="text-[11px] font-semibold text-[#ead49e] underline underline-offset-2 hover:text-white cursor-pointer"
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
                          ? 'border-[#ead49e]/45 bg-[#2a0812]/65 p-3.5 sm:p-4 shadow-lg shadow-black/25'
                          : 'border-white/15 bg-white/[0.05] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.09]'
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
                              ? 'bg-[#ead49e] text-[#2b0a13] shadow-xs'
                              : callStep > 2
                                ? 'bg-[#2f7b55]/35 text-[#8ce0b3] border border-[#6bd49c]/40'
                                : 'bg-white/10 text-[#f0dde2]/80 border border-white/15'
                          }`}
                        >
                          {callStep > 2 ? <Check className="h-3.5 w-3.5" /> : '2'}
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            callStep === 2 ? 'text-[#ead49e]' : 'text-[#f4e7ea]/85'
                          }`}
                        >
                          The reason for my call
                        </span>
                      </button>

                      {callStep === 2 && (
                        <div className="mt-3 space-y-2.5 pl-0 sm:pl-9">
                          <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#fdfaf5]">
                            &ldquo;The reason for my call is {safeReasonText}. Peer{' '}
                            {selectedAccount.region} {selectedAccount.industry.toLowerCase()} teams
                            running {selectedAccount.installedBase[0] || 'multi-cloud'} tell us
                            continuous audit evidence still consumes weeks of engineering time every
                            quarter.&rdquo;
                          </p>
                          <div className="text-[11px] text-[#ead49e]/90">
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
                          ? 'border-[#ead49e]/45 bg-[#2a0812]/65 p-3.5 sm:p-4 shadow-lg shadow-black/25'
                          : 'border-white/15 bg-white/[0.05] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.09]'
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
                              ? 'bg-[#ead49e] text-[#2b0a13] shadow-xs'
                              : callStep > 3
                                ? 'bg-[#2f7b55]/35 text-[#8ce0b3] border border-[#6bd49c]/40'
                                : 'bg-white/10 text-[#f0dde2]/80 border border-white/15'
                          }`}
                        >
                          {callStep > 3 ? <Check className="h-3.5 w-3.5" /> : '3'}
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            callStep === 3 ? 'text-[#ead49e]' : 'text-[#f4e7ea]/85'
                          }`}
                        >
                          One question, then listen
                        </span>
                      </button>

                      {callStep === 3 && (
                        <div className="mt-3 space-y-2.5 pl-0 sm:pl-9">
                          <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#fdfaf5]">
                            &ldquo;{tailoredQuestion}&rdquo;
                          </p>
                          <div className="text-[11px] text-[#ead49e]/90">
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
                          ? 'border-[#ead49e]/45 bg-[#2a0812]/65 p-3.5 sm:p-4 shadow-lg shadow-black/25'
                          : 'border-white/15 bg-white/[0.05] px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-white/[0.09]'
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
                              ? 'bg-[#ead49e] text-[#2b0a13] shadow-xs'
                              : 'bg-white/10 text-[#f0dde2]/80 border border-white/15'
                          }`}
                        >
                          4
                        </span>
                        <span
                          className={`text-xs font-bold ${
                            callStep === 4 ? 'text-[#ead49e]' : 'text-[#f4e7ea]/85'
                          }`}
                        >
                          Ask for the meeting
                        </span>
                      </button>

                      {callStep === 4 && (
                        <div className="mt-3 space-y-2 pl-0 sm:pl-9">
                          <p className="text-sm sm:text-[15px] font-medium leading-relaxed text-[#fdfaf5]">
                            &ldquo;Worth a 15-minute briefing next week to share how {proofPhrase}{' '}
                            &mdash; and see if sitting read-only alongside your current stack makes
                            sense?&rdquo;
                          </p>
                          <div className="text-[11px] text-[#8ce0b3]">
                            Low-friction ask: offer two specific slots, then lock the calendar invite
                            live.
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Frosted Claret Objection Pills (Horizontally scrollable one-row quick jump) */}
                  <div className="space-y-1.5 pt-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#e5d2d7]/75">
                      Quick objection pivots
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 whitespace-nowrap">
                      {objections.map((obj, idx) => (
                        <button
                          key={obj.short}
                          type="button"
                          onClick={() => handleJumpToObjection(idx)}
                          className="compact-pill shrink-0 whitespace-nowrap rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-[#fdfaf5] backdrop-blur-md hover:bg-white/18 transition cursor-pointer"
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
                      className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] border border-white/25 bg-white/12 px-3 py-2 text-xs font-semibold text-[#fdfaf5] hover:bg-white/20 transition cursor-pointer"
                    >
                      <span className="truncate">Log this call</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                    </button>
                  </div>
                </div>
              </div>

              {/* BELOW RIGHT: COLD-CALL RULES (Collapsible Botanical Forest Sage Crystal) */}
              <div className="glass-tint-sky rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setRulesOpen((v) => !v)}
                  aria-expanded={rulesOpen}
                  className="flex w-full items-center justify-between gap-2 p-4 sm:p-5 text-left transition hover:bg-white/35 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#1e5a3d]">
                        Cold-call rules
                      </span>
                      <span className="rounded-md bg-white/85 border border-[#bedbc9] px-2 py-0.5 text-[10px] font-bold text-[#1e5a3d]">
                        3 rules · Sensitive signals excluded
                      </span>
                    </div>
                    {!rulesOpen && (
                      <p className="mt-1 truncate text-xs text-[#4a3a37]">
                        Skip &ldquo;bad time?&rdquo; · State reason early · Never mention flagged signals
                      </p>
                    )}
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/85 border border-[#bedbc9] px-2.5 py-1 text-[11px] font-semibold text-[#1e5a3d]">
                    {rulesOpen ? 'Hide' : 'View'}
                    {rulesOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>

                {rulesOpen && (
                  <ul className="animate-accordion space-y-2.5 px-4 pb-4 sm:px-5 sm:pb-5 text-xs leading-relaxed text-[#3f2f2c]">
                    <li>
                      <strong className="text-[#1c1013]">
                        Never open with &ldquo;Did I catch you at a bad time?&rdquo;
                      </strong>{' '}
                      It invites an easy no. Calls that open with it book 0.9% of the time.
                    </li>
                    <li>
                      <strong className="text-[#1c1013]">
                        Say &ldquo;The reason for my call is...&rdquo; early.
                      </strong>{' '}
                      Stating the reason lifts success 2.1 times.
                    </li>
                    <li>
                      <strong className="text-[#1c1013]">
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
                        draftChannel === ch ? 'btn-claret' : 'text-[#5c4c47] hover:text-[#1c1013]'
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
                        draftLang === lg ? 'btn-claret' : 'text-[#5c4c47] hover:text-[#1c1013]'
                      }`}
                    >
                      {lg === 'en' ? 'English' : 'العربية'}
                    </button>
                  ))}
                </div>
              </div>

              {draftChannel === 'whatsapp' && (
                <div className="rounded-xl border border-[#e8d39f] bg-[#faf2de] px-3 py-2 text-[11px] text-[#6d4d12]">
                  <strong>Warm-intro rule:</strong> Use WhatsApp only after a warm introduction.
                  Replace <code>[Introducer]</code> before sending.
                </div>
              )}

              <div
                dir={draftLang === 'ar' ? 'rtl' : 'ltr'}
                className={`glass-inset rounded-xl p-4 text-xs leading-relaxed text-[#2d1d20] whitespace-pre-line ${
                  draftLang === 'ar' ? 'font-arabic text-right' : ''
                }`}
              >
                {activeText}
              </div>

              {draftChannel === 'linkedin' && (
                <div
                  className={`text-[11px] font-semibold ${
                    liLen > 300 ? 'text-[#8a223a]' : 'text-[#6c5b55]'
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
                      <Mail className="h-3.5 w-3.5 text-[#8a223a]" /> Open in Gmail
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
              <span className="eyebrow-rule">SDR · Step 3 of 3 · Call Outcome</span>
              <h2 className="font-display mt-1.5 text-3xl sm:text-4xl font-bold leading-tight text-[#1c1013]">
                Log the Call
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
                Tap one outcome to log the HubSpot activity and re-rank tomorrow&rsquo;s queue automatically.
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
                  className="w-full appearance-none rounded-xl border border-[#ded5c7] bg-white/95 py-2 pl-3 pr-8 text-xs font-semibold text-[#1c1013] shadow-xs outline-none focus:border-[#541625] focus:ring-2 focus:ring-[#541625]/15 cursor-pointer"
                >
                  {sortedAccounts.map((acc, idx) => (
                    <option key={acc.id} value={acc.id}>
                      #{idx + 1} · {acc.name} ({acc.hqCity})
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6c5b55]" />
              </div>
            </div>
          </div>

          <div className="glass-card rounded-2xl p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4f1323] font-display text-sm font-bold text-[#fdfaf5]">
                {getCompanyInitials(selectedAccount.name)}
              </div>
              <div>
                <div className="font-display text-lg font-bold text-[#1c1013]">
                  How did the call with {selectedAccount.name} go?
                </div>
                <div className="text-xs text-[#6c5b55]">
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

            <div className="glass-inset mt-5 rounded-xl px-4 py-3 text-xs text-[#5c4c47]">
              <strong className="text-[#1c1013]">Goes to HubSpot automatically:</strong> a call
              activity on company{' '}
              <code className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-1.5 py-0.5 text-[11px] font-semibold text-[#541625]">
                {selectedAccount.hubspotCompanyId}
              </code>{' '}
              with the outcome. &ldquo;Meeting booked&rdquo; also creates a follow-up task for the
              AE. Contact details never enter briefs.
            </div>

            {loggedOutcome && (
              <div
                className={`mt-4 rounded-xl border p-4 text-xs ${
                  loggedSync?.mode === 'live'
                    ? 'glass-tint-sky border-[#bedbc9] text-[#1e5a3d]'
                    : 'border-[#e8d39f] bg-[#faf2de] text-[#6d4d12]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold">
                    {loggingOutcome ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2
                        className={`h-4 w-4 ${
                          loggedSync?.mode === 'live' ? 'text-[#2f7b55]' : 'text-[#8f6920]'
                        }`}
                      />
                    )}
                    <span>
                      {loggingOutcome
                        ? `Logging "${loggedOutcome}"…`
                        : loggedSync?.mode === 'live'
                          ? `Logged to HubSpot — ${loggedOutcome}`
                          : `Recorded in Preview — ${loggedOutcome}`}
                    </span>
                  </div>
                  {!loggingOutcome && loggedSync && (
                    <span
                      className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                        loggedSync.mode === 'live'
                          ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]'
                          : 'border-[#e6d19a] bg-white/85 text-[#835e18]'
                      }`}
                    >
                      {loggedSync.mode === 'live'
                        ? 'Live HubSpot Activity'
                        : 'Preview Mode (connect HubSpot in APIs to log live)'}
                    </span>
                  )}
                </div>
                <p
                  className={`mt-1.5 ${
                    loggedSync?.mode === 'live' ? 'text-[#2c5740]' : 'text-[#6d4d12]'
                  }`}
                >
                  {loggedSync?.note ||
                    `Recorded on ${selectedAccount.name} (${selectedAccount.hubspotCompanyId}). No team-owned CRM fields were overwritten.`}
                </p>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#e3dace] pt-4">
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
