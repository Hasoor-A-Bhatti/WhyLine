import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  MessageSquarePlus,
  Plus,
  Search,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  User,
} from 'lucide-react';
import { AccountRecord, RepContextIntake, SellerProfile } from '../../types/whyline';
import {
  AccountLogo,
  CatalogueBadge,
  ClaimBadge,
  GlassModal,
  SourceTypeBadge,
  TimingBadge,
} from '../shared/UiPrimitives';
import { OutreachMessageModal } from '../shared/OutreachMessageModal';
import { SignalScoreBadge, SignalScoreModal } from '../shared/SignalScoreBadge';
import { isApproachNowVerdict } from '../../services/frameworkMapper';
import { computeAccountSignalScore } from '../../utils/signalScoring';
import { searchPublicSignals } from '../../services/exaService';
import {
  applyLiveBriefToAccount,
  createNewAccountFromExa,
} from '../../services/dealIntelligence/briefBuilder';
import {
  ApiConnectionsConfig,
  generateLiveBriefV12,
  hasLiveExa,
  hasLiveLlm,
  hasLiveSalesmotion,
} from '../../services/liveApiClient';
import { computeDealProgress, DealProgress, DealStageNumber } from '../../utils/dealProgress';
import { stripHighlightMarkup } from './BriefHighlightText';

export type AePortfolioTab = 'all' | 'approach_now' | 'meetings' | 'debriefs' | 'pending_crm';

interface AeAccountsStepProps {
  accounts: AccountRecord[];
  selectedAccountId?: string;
  onSelectAccount?: (accountId: string) => void;
  sellerProfile: SellerProfile;
  connections: ApiConnectionsConfig;
  exaApiKey: string;
  isCompactPhone?: boolean;
  calmMode?: boolean;
  activeTab?: AePortfolioTab;
  onChangeTab?: (tab: AePortfolioTab) => void;
  externalSearchQuery?: string;
  onChangeSearchQuery?: (query: string) => void;
  onOpenDeal: (
    accountId: string,
    stage?: DealStageNumber,
    subTab?: 'debrief' | 'recap' | 'reply',
    briefTab?: 'light' | 'full' | 'signals'
  ) => void;
  onAddAccount: (acc: AccountRecord) => void;
  onUpdateAccountById: (id: string, updater: (acc: AccountRecord) => AccountRecord) => void;
  onOpenConnections?: () => void;
}

function formatCompactUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  if (amount >= 1_000_000) {
    const m = amount / 1_000_000;
    return `$${m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (amount >= 1_000) {
    const k = amount / 1_000;
    return `$${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `$${Math.round(amount)}`;
}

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

interface ParsedMeeting {
  dateTimeLine: string;
  venueLine: string;
}

function parseMeetingDate(meetingDate?: string): ParsedMeeting | null {
  if (!meetingDate) return null;
  const venueMatch = meetingDate.match(/\(([^)]+)\)/);
  const venueLine = venueMatch ? venueMatch[1].trim() : '';
  const dateTimeLine = meetingDate.replace(/\s*\([^)]*\)\s*/, '').trim();
  return {
    dateTimeLine,
    venueLine,
  };
}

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
  activeTab: controlledTab,
  onChangeTab,
  externalSearchQuery,
  onChangeSearchQuery,
  onOpenDeal,
  onAddAccount,
  onUpdateAccountById,
}: AeAccountsStepProps) {
  const [localTab, setLocalTab] = useState<AePortfolioTab>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedRegionFilter, setSelectedRegionFilter] = useState<string>('all');
  const activeTab = controlledTab ?? localTab;
  const setActiveTab = (tab: AePortfolioTab) => {
    setLocalTab(tab);
    onChangeTab?.(tab);
  };
  const searchQuery = externalSearchQuery ?? localSearch;
  const setSearchQuery = (q: string) => {
    setLocalSearch(q);
    onChangeSearchQuery?.(q);
  };
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [modalOpen, setModalOpen] = useState(false);
  const [intakeStep, setIntakeStep] = useState<1 | 2>(1);
  const [timingAccountId, setTimingAccountId] = useState<string | null>(null);
  const [signalModalAccountId, setSignalModalAccountId] = useState<string | null>(null);
  const [outreachAccountId, setOutreachAccountId] = useState<string | null>(null);
  const [noteAccountId, setNoteAccountId] = useState<string | null>(null);
  const [sellerNoteText, setSellerNoteText] = useState('');
  const defaultIndustry = sellerProfile.icpIndustries[0] || 'Banking & Financial Services';
  const defaultRegion = sellerProfile.icpRegions[0] || 'UAE';
  const defaultPersona = sellerProfile.icpRoles[0] || 'Group CISO';
  const regionOptions = useMemo(() => {
    const base = [
      'UAE',
      'Saudi Arabia (KSA)',
      'Qatar',
      'Bahrain',
      'Kuwait',
      'Oman',
      'United Kingdom',
      'Europe',
      'United States',
      'Global',
    ];
    return Array.from(new Set([...sellerProfile.icpRegions, ...base]));
  }, [sellerProfile.icpRegions]);

  const [companyName, setCompanyName] = useState('');
  const [domain, setDomain] = useState('');
  const [industry, setIndustry] = useState(defaultIndustry);
  const [region, setRegion] = useState(defaultRegion);
  const [persona, setPersona] = useState(defaultPersona);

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
  const [researchStage, setResearchStage] = useState<'research' | 'synthesis' | null>(null);
  const [researchProgressText, setResearchProgressText] = useState<string>('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const llmLive = hasLiveLlm(connections);

  const timingAccount = useMemo(
    () => accounts.find((a) => a.id === timingAccountId) || null,
    [accounts, timingAccountId]
  );

  const outreachAccount = useMemo(
    () => accounts.find((a) => a.id === outreachAccountId) || null,
    [accounts, outreachAccountId]
  );

  const enrichedAccounts = useMemo(() => {
    return accounts
      .map((acc) => ({
        acc,
        progress: computeDealProgress(acc),
        signalScore: computeAccountSignalScore(acc, sellerProfile),
      }))
      .sort((a, b) => {
        const verdictDiff =
          (VERDICT_SORT_ORDER[a.acc.timingVerdict] ?? 3) -
          (VERDICT_SORT_ORDER[b.acc.timingVerdict] ?? 3);
        if (verdictDiff !== 0) return verdictDiff;
        // Within the same timing tier, rank highest multi-signal convergence first
        return b.signalScore.score - a.signalScore.score;
      });
  }, [accounts, sellerProfile]);

  const signalModalEntry = useMemo(
    () => enrichedAccounts.find((e) => e.acc.id === signalModalAccountId) || null,
    [enrichedAccounts, signalModalAccountId]
  );

  const focusCounts = useMemo(() => {
    const meetings = enrichedAccounts.filter(
      ({ acc }) => Boolean(acc.meetingDate) && acc.timingVerdict !== 'Leave until'
    ).length;
    const debriefs = enrichedAccounts.filter(
      ({ acc, progress }) => !progress.debriefDone && acc.timingVerdict !== 'Leave until'
    ).length;
    const approachNow = enrichedAccounts.filter(({ acc }) =>
      isApproachNowVerdict(acc.timingVerdict)
    ).length;
    const pendingCrmAccounts = enrichedAccounts.filter(
      ({ progress }) => progress.crmPendingCount > 0
    ).length;
    return { meetings, debriefs, approachNow, pendingCrmAccounts };
  }, [enrichedAccounts]);

  const availableRegionFilters = useMemo(() => {
    const regions = Array.from(new Set(accounts.map((a) => a.region).filter(Boolean)));
    return regions.sort();
  }, [accounts]);

  const portfolioRollup = useMemo(() => {
    let totalPipelineUsd = 0;
    let actNowValueUsd = 0;
    let meetingsValueUsd = 0;
    let debriefsValueUsd = 0;
    let totalConfirmedLetters = 0;
    let totalPossibleLetters = 0;
    let totalPendingCrm = 0;

    for (const { acc, progress } of enrichedAccounts) {
      const value = acc.qualification?.dealValueUsd || 0;
      totalPipelineUsd += value;
      totalConfirmedLetters += progress.confirmedLettersCount;
      totalPossibleLetters += progress.totalLettersCount;
      totalPendingCrm += progress.crmPendingCount;

      if (isApproachNowVerdict(acc.timingVerdict)) {
        actNowValueUsd += value;
      }
      if (Boolean(acc.meetingDate) && acc.timingVerdict !== 'Leave until') {
        meetingsValueUsd += value;
      }
      if (!progress.debriefDone && acc.timingVerdict !== 'Leave until') {
        debriefsValueUsd += value;
      }
    }

    const qualificationPct =
      totalPossibleLetters > 0
        ? Math.round((totalConfirmedLetters / totalPossibleLetters) * 100)
        : 0;

    return {
      totalPipelineUsd,
      actNowValueUsd,
      meetingsValueUsd,
      debriefsValueUsd,
      totalConfirmedLetters,
      totalPossibleLetters,
      qualificationPct,
      totalPendingCrm,
    };
  }, [enrichedAccounts]);

  const visibleAccounts = useMemo(() => {
    let list = enrichedAccounts;

    if (activeTab === 'approach_now') {
      list = list.filter(({ acc }) => isApproachNowVerdict(acc.timingVerdict));
    } else if (activeTab === 'meetings') {
      list = list.filter(({ acc }) => Boolean(acc.meetingDate) && acc.timingVerdict !== 'Leave until');
    } else if (activeTab === 'debriefs') {
      list = list.filter(({ acc, progress }) => !progress.debriefDone && acc.timingVerdict !== 'Leave until');
    } else if (activeTab === 'pending_crm') {
      list = list.filter(({ progress }) => progress.crmPendingCount > 0);
    }

    if (selectedRegionFilter !== 'all') {
      list = list.filter(({ acc }) => acc.region === selectedRegionFilter);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        ({ acc }) =>
          acc.name.toLowerCase().includes(q) ||
          acc.domain.toLowerCase().includes(q) ||
          acc.industry.toLowerCase().includes(q) ||
          acc.region.toLowerCase().includes(q) ||
          acc.hqCity.toLowerCase().includes(q)
      );
    }

    return list;
  }, [enrichedAccounts, activeTab, selectedRegionFilter, searchQuery]);

  const visibleRollup = useMemo(() => {
    let pipelineUsd = 0;
    let actNowCount = 0;
    let confirmed = 0;
    let possible = 0;
    for (const { acc, progress } of visibleAccounts) {
      pipelineUsd += acc.qualification?.dealValueUsd || 0;
      if (isApproachNowVerdict(acc.timingVerdict)) actNowCount += 1;
      confirmed += progress.confirmedLettersCount;
      possible += progress.totalLettersCount;
    }
    return {
      pipelineUsd,
      actNowCount,
      qualPct: possible > 0 ? Math.round((confirmed / possible) * 100) : 0,
    };
  }, [visibleAccounts]);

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

  const openResearchModal = () => {
    setIndustry(defaultIndustry);
    setRegion(defaultRegion);
    setPersona(defaultPersona);
    setStatusMsg(null);
    setResearchStage(null);
    setResearchProgressText('');
    setModalOpen(true);
  };

  const resetResearchModal = () => {
    setModalOpen(false);
    setIntakeStep(1);
    setCompanyName('');
    setDomain('');
    setIndustry(defaultIndustry);
    setRegion(defaultRegion);
    setPersona(defaultPersona);
    setIntakeAttendees('');
    setIntakeBuyerStage('new_entrant');
    setIntakeDealType('new_business');
    setIntakeStageTouched(false);
    setIntakeDealTypeTouched(false);
    setIntakeRepKnown('');
    setIntakeMeetingGoal('');
    setIntakeAvoidTopics('');
    setResearchStage(null);
    setResearchProgressText('');
    setStatusMsg(null);
  };

  const runAccountResearch = async (skipIntake: boolean) => {
    if (!companyName.trim() || !domain.trim()) return;
    setLoading(true);
    setStatusMsg(null);
    setResearchStage('research');
    setResearchProgressText(
      `Phase 1 of 2 · Running Deep Search on ${companyName.trim()} (filings, news, leadership & tech estate)...`
    );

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
      const cleanDomain = domain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .replace(/\/.*$/, '');

      const effectiveConnections: ApiConnectionsConfig =
        !connections.exaApiKey.trim() && exaApiKey.trim()
          ? { ...connections, exaApiKey: exaApiKey.trim() }
          : connections;

      // Always run the full 2-stage Deep Pipeline (Exa + SalesMotion + Gemini) so manual
      // Research Account NEVER silently produces a short deterministic baseline brief.
      const seedBase = createNewAccountFromExa(
        companyName.trim(),
        cleanDomain,
        industry,
        region,
        persona,
        [],
        true,
        repIntake
      );
      let newAcc: AccountRecord = {
        ...seedBase,
        installedBase: [],
      };

      const liveBriefRes = await generateLiveBriefV12(effectiveConnections, {
        account: newAcc,
        sellerProfile,
        researchDepth: 'deep',
        requireFullDeep: true,
        onProgress: (stage, detail) => {
          setResearchStage(stage);
          setResearchProgressText(detail);
        },
      });

      newAcc = applyLiveBriefToAccount(
        newAcc,
        liveBriefRes.brief,
        liveBriefRes.signals,
        sellerProfile.companyName
      );

      onAddAccount(newAcc);
      resetResearchModal();
      onOpenDeal(newAcc.id, 1);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Account research failed.');
    } finally {
      setLoading(false);
      setResearchStage(null);
      setResearchProgressText('');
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
    const primarySignal = acc.signals.find((s) => !s.doNotMention);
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

  const pipelineTabs: Array<{ id: AePortfolioTab; label: string; count: number }> = [
    { id: 'all', label: 'All Accounts', count: accounts.length },
    { id: 'approach_now', label: 'Act Now', count: focusCounts.approachNow },
    { id: 'meetings', label: 'Meetings', count: focusCounts.meetings },
    { id: 'debriefs', label: 'Debriefs Due', count: focusCounts.debriefs },
    { id: 'pending_crm', label: 'Pending CRM', count: focusCounts.pendingCrmAccounts },
  ];

  const workspaceInitials = useMemo(() => {
    const words = (sellerProfile.companyName || 'WL').trim().split(/\s+/);
    if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
    return (sellerProfile.companyName || 'WL').slice(0, 2).toUpperCase();
  }, [sellerProfile.companyName]);

  const hasUrgentActions = focusCounts.debriefs > 0 || portfolioRollup.totalPendingCrm > 0;

  return (
    <div className={isCompactPhone ? 'space-y-3.5' : 'space-y-4'}>
      {/* ============================================================
          GONG-INSPIRED FROSTED SECONDARY SUB-HEADER BAR
          Row 1: Clean Underline Sub-Tabs | Row 2: Scope, Filter & Reminder Pill
      ============================================================ */}
      <section className="gong-subbar overflow-hidden rounded-2xl border border-[#C9A45C]/25">
        {/* Top Row: Underline Tabs + Mobile/Tablet Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6DEC9]/80 px-3 sm:px-5">
          <div
            role="tablist"
            aria-label="Account views"
            className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {pipelineTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`compact-pill relative inline-flex shrink-0 items-center gap-2 px-3 py-3 text-xs transition cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'font-semibold text-[#111114]'
                      : 'font-medium text-[#5C5750] hover:text-[#111114]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`inline-flex min-w-[20px] items-center justify-center rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                      isActive
                        ? 'bg-[#111114] text-[#E6CA8A]'
                        : 'bg-[#ECE6DA]/90 text-[#5C5750]'
                    }`}
                  >
                    {tab.count}
                  </span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-t-full bg-[#C9A45C]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 py-2 md:hidden w-full sm:w-auto">
            <div className="relative flex-1 sm:w-52">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#787168]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search accounts..."
                className="h-8 w-full rounded-lg border border-[#DFD8CC] bg-white/85 pl-8 pr-2.5 text-xs text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]"
              />
            </div>
          </div>
        </div>

        {/* Bottom Action Toolbar: Scope + Region Filter Pill + Actionable Reminder Pill + Research CTA */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="font-semibold text-[#111114]">
              {sellerProfile.companyName}
            </span>
            <span className="text-[#C5BBA9]" aria-hidden="true">/</span>
            <label className="inline-flex items-center gap-1.5 text-[#5C5750]">
              <span>Territory</span>
              <select
                aria-label="Filter accounts by region"
                value={selectedRegionFilter}
                onChange={(e) => setSelectedRegionFilter(e.target.value)}
                className="rounded-lg border border-[#D8CEBC] bg-[#FAF8F4]/90 px-2.5 py-1 text-xs font-semibold text-[#111114] outline-none transition hover:border-[#C9A45C] focus:border-[#C9A45C] cursor-pointer"
              >
                <option value="all">All Regions ({accounts.length})</option>
                {availableRegionFilters.map((reg) => (
                  <option key={reg} value={reg}>
                    {reg}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Gong-Style Actionable Reminder Pill (Live Debriefs & CRM Queue) */}
            <button
              type="button"
              onClick={() =>
                setActiveTab(
                  portfolioRollup.totalPendingCrm > 0
                    ? 'pending_crm'
                    : focusCounts.debriefs > 0
                      ? 'debriefs'
                      : 'approach_now'
                )
              }
              className={`compact-pill inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
                hasUrgentActions
                  ? 'border-[#C9A45C]/45 bg-[#FCF5E6]/90 text-[#6F521B] hover:border-[#C9A45C]'
                  : 'border-[#14533C]/25 bg-[#EAF4EF]/90 text-[#14533C] hover:border-[#14533C]/45'
              }`}
            >
              <Clock className={`h-3.5 w-3.5 shrink-0 ${hasUrgentActions ? 'text-[#9A742B]' : 'text-[#14533C]'}`} />
              <span>
                {hasUrgentActions ? (
                  <>
                    <strong className="font-semibold text-[#111114]">{focusCounts.debriefs}</strong>{' '}
                    {focusCounts.debriefs === 1 ? 'debrief' : 'debriefs'} &amp;{' '}
                    <strong className="font-semibold text-[#111114]">{portfolioRollup.totalPendingCrm}</strong>{' '}
                    CRM {portfolioRollup.totalPendingCrm === 1 ? 'approval' : 'approvals'} awaiting review
                  </>
                ) : (
                  <>
                    Pipeline up to date · <strong className="font-semibold">{focusCounts.approachNow}</strong> ready to act on
                  </>
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={openResearchModal}
              className="btn-claret inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 text-[#E6CA8A]" />
              Research Account
            </button>
          </div>
        </div>
      </section>

      {/* ============================================================
          GONG-STYLE TOP COMPARTMENTALIZED ROLLUP SUMMARY CARD
          6 Divided Live Pipeline & Qualification Compartments
      ============================================================ */}
      <section
        aria-label="Pipeline rollup summary"
        className="gong-glass-sheet overflow-hidden rounded-2xl"
      >
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 divide-x divide-[#E7DEC9]/80">
          {/* 1. Workspace / Active Pipeline Owner */}
          <div className="flex items-center gap-3 px-4 py-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#C9A45C]/45 bg-[#141317] text-xs font-bold tracking-wider text-[#E6CA8A] shadow-xs">
              {workspaceInitials}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#111114]">
                {sellerProfile.companyName}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-[#5C5750] tabular-nums">
                {accounts.length} deals · {formatCompactUsd(portfolioRollup.totalPipelineUsd)}
              </div>
            </div>
          </div>

          {/* 2. Qualification Attainment Progress Bar (Gong Target Attainment Style) */}
          <div className="flex flex-col justify-center px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#5C5750]">Qualification</span>
              <span className="text-[10.5px] font-medium text-[#787168] tabular-nums">
                {portfolioRollup.totalPossibleLetters} criteria
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E9E2D4]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#C9A45C] to-[#14533C] transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(4, portfolioRollup.qualificationPct))}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5 text-[11px] tabular-nums">
              <span className="font-semibold text-[#111114]">
                {portfolioRollup.totalConfirmedLetters} verified
              </span>
              <span className="font-semibold text-[#14533C]">
                ({portfolioRollup.qualificationPct}%)
              </span>
            </div>
          </div>

          {/* 3. Act Now Value & Count */}
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'approach_now' ? 'all' : 'approach_now')}
            className={`flex flex-col justify-center px-4 py-3.5 text-left transition cursor-pointer ${
              activeTab === 'approach_now' ? 'bg-[#FBF5E8]/80' : 'hover:bg-white/55'
            }`}
          >
            <span className="text-[11px] font-semibold text-[#5C5750]">Act Now</span>
            <span className="mt-1 text-lg font-semibold leading-none tracking-tight text-[#111114] tabular-nums">
              {formatCompactUsd(portfolioRollup.actNowValueUsd)}
            </span>
            <span className="mt-1 text-[11px] text-[#14533C] font-medium tabular-nums">
              {focusCounts.approachNow} of {accounts.length} ready
            </span>
          </button>

          {/* 4. Upcoming Meetings */}
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'meetings' ? 'all' : 'meetings')}
            className={`flex flex-col justify-center px-4 py-3.5 text-left transition cursor-pointer ${
              activeTab === 'meetings' ? 'bg-[#FBF5E8]/80' : 'hover:bg-white/55'
            }`}
          >
            <span className="text-[11px] font-semibold text-[#5C5750]">Meetings Booked</span>
            <span className="mt-1 text-lg font-semibold leading-none tracking-tight text-[#111114] tabular-nums">
              {formatCompactUsd(portfolioRollup.meetingsValueUsd)}
            </span>
            <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#5C5750] tabular-nums">
              <Calendar className="h-3 w-3 text-[#9A742B]" />
              {focusCounts.meetings} scheduled
            </span>
          </button>

          {/* 5. Debriefs Due */}
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'debriefs' ? 'all' : 'debriefs')}
            className={`flex flex-col justify-center px-4 py-3.5 text-left transition cursor-pointer ${
              activeTab === 'debriefs' ? 'bg-[#FBF5E8]/80' : 'hover:bg-white/55'
            } ${focusCounts.debriefs > 0 ? 'gong-cell-flag-gold' : ''}`}
          >
            <span className="text-[11px] font-semibold text-[#5C5750]">Debriefs Due</span>
            <span className="mt-1 text-lg font-semibold leading-none tracking-tight text-[#111114] tabular-nums">
              {focusCounts.debriefs}
            </span>
            <span className="mt-1 text-[11px] text-[#787168] tabular-nums">
              {focusCounts.debriefs > 0
                ? `${formatCompactUsd(portfolioRollup.debriefsValueUsd)} open`
                : 'All captured'}
            </span>
          </button>

          {/* 6. CRM Approvals Queue */}
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'pending_crm' ? 'all' : 'pending_crm')}
            className={`flex flex-col justify-center px-4 py-3.5 text-left transition cursor-pointer ${
              activeTab === 'pending_crm' ? 'bg-[#FBF5E8]/80' : 'hover:bg-white/55'
            } ${portfolioRollup.totalPendingCrm > 0 ? 'gong-cell-flag-gold' : 'gong-cell-flag-emerald'}`}
          >
            <span className="text-[11px] font-semibold text-[#5C5750]">CRM Queue</span>
            <span className="mt-1 text-lg font-semibold leading-none tracking-tight text-[#111114] tabular-nums">
              {portfolioRollup.totalPendingCrm}
            </span>
            <span className="mt-1 text-[11px] text-[#787168] tabular-nums">
              {focusCounts.pendingCrmAccounts} {focusCounts.pendingCrmAccounts === 1 ? 'account' : 'accounts'} pending
            </span>
          </button>
        </div>
      </section>

      {/* ============================================================
          GONG-STYLE STRUCTURED FROSTED GLASS ACCOUNTS GRID
          Tinted Rollup Header Strip + Column-Divided Rows
      ============================================================ */}
      <section className="gong-glass-sheet overflow-hidden rounded-2xl">
        {/* Desktop Tinted Rollup Column Header */}
        <div className="desktop-only-view hidden md:grid grid-cols-[minmax(0,1.25fr)_minmax(0,1.05fr)_168px_108px_280px] items-stretch border-b border-[#E5DCC9] divide-x divide-[#E8DFCE]/85">
          <div className="flex items-center justify-between bg-white/25 px-5 py-2.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#5C5750]">
              Account
            </span>
            <span className="text-[10.5px] font-medium text-[#787168] tabular-nums">
              {visibleAccounts.length} shown
            </span>
          </div>
          <div className="flex items-center justify-between bg-white/25 px-4 py-2.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#5C5750]">
              Timing &amp; Why Now
            </span>
            <span className="text-[10.5px] font-medium text-[#14533C] tabular-nums">
              {visibleRollup.actNowCount} act now
            </span>
          </div>
          <div className="gong-rollup-header flex flex-col items-center justify-center px-3 py-2 text-center">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7D5E22]">
              Qualification
            </span>
            <span className="text-[11px] font-semibold text-[#111114] tabular-nums">
              {visibleRollup.qualPct}% avg
            </span>
          </div>
          <div className="gong-rollup-header flex flex-col items-center justify-center px-2.5 py-2 text-center">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7D5E22]">
              Pipeline
            </span>
            <span className="text-[11px] font-semibold text-[#111114] tabular-nums">
              {formatCompactUsd(visibleRollup.pipelineUsd)}
            </span>
          </div>
          <div className="gong-rollup-header flex flex-col items-center justify-center px-3 py-2 text-center">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7D5E22]">
              Actions
            </span>
            <span className="text-[10.5px] font-medium text-[#5C5750]">
              Outreach · Deal View
            </span>
          </div>
        </div>

        {/* Account Rows */}
        {visibleAccounts.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-[#18171B]">
              No accounts match this view.
            </p>
            <p className="mt-1 text-xs text-[#736C63]">
              Try switching tabs, changing the territory filter, or clearing your search query.
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveTab('all');
                setSelectedRegionFilter('all');
                setSearchQuery('');
              }}
              className="btn-parchment mt-3.5 rounded-xl px-4 py-2 text-xs font-semibold text-[#111114] cursor-pointer"
            >
              Show All Accounts
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#EAE2D2]/90">
            {visibleAccounts.map(({ acc, progress, signalScore }) => {
              const isParked = acc.timingVerdict === 'Leave until';
              const isApproach = isApproachNowVerdict(acc.timingVerdict);
              const isExpanded = Boolean(expandedCardIds[acc.id]);
              const isSelected = selectedAccountId === acc.id;
              const parsedMeeting = parseMeetingDate(acc.meetingDate);
              const primarySignal = acc.signals.find((s) => !s.doNotMention) || null;
              const ctaClass = getCtaVariantClass(progress, isParked);
              const qualPct =
                progress.totalLettersCount > 0
                  ? Math.round((progress.confirmedLettersCount / progress.totalLettersCount) * 100)
                  : 0;
              const needsAttentionFlag =
                progress.crmPendingCount > 0 || (!progress.debriefDone && Boolean(acc.meetingDate));
              const dealValueUsd = acc.qualification?.dealValueUsd || 0;

              const stepperNodes: Array<{
                key: string;
                title: string;
                state: 'done' | 'attention' | 'active' | 'idle';
                onClick: () => void;
              }> = [
                {
                  key: 'brief',
                  title: progress.briefReady ? 'Brief · Ready' : 'Brief · Draft',
                  state: progress.briefReady ? 'done' : 'attention',
                  onClick: () => onOpenDeal(acc.id, 1),
                },
                {
                  key: 'debrief',
                  title: progress.debriefDone ? 'Debrief · Done' : 'Debrief · Pending',
                  state: progress.debriefDone ? 'done' : acc.meetingDate ? 'attention' : 'idle',
                  onClick: () => onOpenDeal(acc.id, 2, 'debrief'),
                },
                {
                  key: 'wheel',
                  title: `Qualification · ${progress.confirmedLettersCount}/${progress.totalLettersCount}`,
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
                    ? 'CRM · Synced'
                    : progress.crmPendingCount > 0
                      ? `CRM · ${progress.crmPendingCount} pending`
                      : 'CRM · Idle',
                  state: progress.crmSynced
                    ? 'done'
                    : progress.crmPendingCount > 0
                      ? 'attention'
                      : 'idle',
                  onClick: () => onOpenDeal(acc.id, 4),
                },
              ];

              return (
                <div
                  key={acc.id}
                  onMouseEnter={() => onSelectAccount?.(acc.id)}
                  onClick={() => {
                    onSelectAccount?.(acc.id);
                    onOpenDeal(acc.id, 1);
                  }}
                  className={`group cursor-pointer transition-colors ${
                    isSelected ? 'bg-[#FCF8EE]/60' : 'bg-white/20 hover:bg-white/50'
                  } ${isParked ? 'opacity-75 hover:opacity-100' : ''}`}
                >
                  {/* Desktop Column-Divided Frosted Row */}
                  <div className="desktop-only-view grid grid-cols-[minmax(0,1.25fr)_minmax(0,1.05fr)_168px_108px_280px] items-stretch divide-x divide-[#ECE4D4]/85">
                    {/* Col 1: Account Logo + Name + Region/Industry */}
                    <div className="flex min-w-0 items-center gap-3 px-5 py-3.5">
                      <AccountLogo
                        name={acc.name}
                        domain={acc.domain}
                        size="md"
                        muted={isParked}
                      />
                      <div className="min-w-0">
                        <h3 className="font-display truncate text-[15px] font-semibold leading-snug text-[#111114] group-hover:text-[#8F6B29] transition-colors">
                          {acc.name}
                        </h3>
                        <p className="mt-0.5 truncate text-[11.5px] text-[#5C5750]">
                          {acc.hqCity}, {acc.region} · {acc.industry}
                        </p>
                      </div>
                    </div>

                    {/* Col 2: Timing Posture + Multi-Signal Score Pill + Concise 1-Line Why Now */}
                    <div className="flex min-w-0 flex-col justify-center gap-1 px-4 py-3.5">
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
                        <SignalScoreBadge
                          signalScore={signalScore}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSignalModalAccountId(acc.id);
                          }}
                        />
                      </div>
                      <p className="truncate text-[11.5px] text-[#5C5750]">
                        {stripHighlightMarkup(primarySignal?.title || acc.brief.sixtySecondCard.whyNow)}
                      </p>
                    </div>

                    {/* Col 3: Gong-Style Progress Bar + Centered 4-Stage Markers + Corner Flag */}
                    <div
                      className={`flex flex-col items-center justify-center gap-1.5 px-3.5 py-3 text-center ${
                        needsAttentionFlag
                          ? 'gong-cell-flag-gold'
                          : progress.confirmedLettersCount >= 4
                            ? 'gong-cell-flag-emerald'
                            : ''
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {/* Slim Progress Bar */}
                      <div className="w-full max-w-[132px]">
                        <div className="mb-1 flex items-center justify-between text-[10px] font-semibold tabular-nums">
                          <span className="text-[#111114]">
                            {progress.confirmedLettersCount}/{progress.totalLettersCount}
                          </span>
                          <span className={qualPct >= 50 ? 'text-[#14533C]' : 'text-[#787168]'}>
                            {qualPct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E8E0D1]">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              qualPct >= 50
                                ? 'bg-[#14533C]'
                                : qualPct > 0
                                  ? 'bg-[#C9A45C]'
                                  : 'bg-[#D6CCB9]'
                            }`}
                            style={{ width: `${Math.max(qualPct > 0 ? 10 : 0, qualPct)}%` }}
                          />
                        </div>
                      </div>

                      {/* Centered 4-Stage Markers & Connecting Line */}
                      <div className="inline-flex items-center justify-center" aria-label="Deal stages progress">
                        {stepperNodes.map((node, nIdx) => (
                          <React.Fragment key={node.key}>
                            {nIdx > 0 && (
                              <span
                                aria-hidden="true"
                                className={`h-[1.5px] w-3.5 ${
                                  stepperNodes[nIdx - 1].state === 'done' && node.state === 'done'
                                    ? 'bg-[#14533C]'
                                    : 'bg-[#DDD5C7]'
                                }`}
                              />
                            )}
                            <button
                              type="button"
                              title={node.title}
                              onClick={node.onClick}
                              className={`compact-pill inline-flex h-3.5 w-3.5 items-center justify-center rounded-[4px] transition hover:scale-110 cursor-pointer ${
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
                    </div>

                    {/* Col 4: Deal Value + Target Quarter / Meeting Date */}
                    <div className="flex flex-col items-center justify-center px-2.5 py-3.5 text-center">
                      <span className="text-[14px] font-semibold text-[#111114] tabular-nums">
                        {formatCompactUsd(dealValueUsd)}
                      </span>
                      <span className="mt-0.5 max-w-full truncate text-[10.5px] text-[#787168]">
                        {parsedMeeting
                          ? parsedMeeting.dateTimeLine
                          : acc.qualification?.targetCloseQuarter || 'Open'}
                      </span>
                    </div>

                    {/* Col 5: Uniform Fixed-Width Centered Actions */}
                    <div className="flex items-center justify-center gap-1.5 px-3 py-3.5">
                      <button
                        type="button"
                        title="Generate a tailored outreach message for this account"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount?.(acc.id);
                          setOutreachAccountId(acc.id);
                        }}
                        className={`compact-pill inline-flex h-8 w-[90px] shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                          isApproach ? 'btn-champagne' : 'btn-parchment text-[#111114]'
                        }`}
                      >
                        <Send className="h-3 w-3 shrink-0" />
                        <span>Act Now</span>
                      </button>

                      <button
                        type="button"
                        title={progress.nextAction.subHint}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount?.(acc.id);
                          onOpenDeal(acc.id, progress.nextAction.stage, progress.nextAction.subTab);
                        }}
                        className={`${ctaClass} compact-pill inline-flex h-8 w-[138px] shrink-0 items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold cursor-pointer whitespace-nowrap`}
                      >
                        <span className="truncate">{progress.nextAction.label}</span>
                        <ArrowRight className="h-3 w-3 shrink-0" />
                      </button>

                      <button
                        type="button"
                        title={isExpanded ? 'Hide preview' : 'Show signal & notes preview'}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `Hide ${acc.name} details` : `Show ${acc.name} details`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCardExpanded(acc.id);
                        }}
                        className={`compact-pill inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition cursor-pointer ${
                          isExpanded
                            ? 'border-[#C9A45C]/50 bg-[#FBF5E8] text-[#7D5E22]'
                            : 'border-[#DFD8CC] bg-white/80 text-[#5C5750] hover:border-[#C9A45C]/45 hover:text-[#111114]'
                        }`}
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Mobile Compact Row */}
                  <div className="mobile-only-view space-y-2.5 px-3.5 py-3">
                    <div className="flex items-center gap-2.5">
                      <AccountLogo
                        name={acc.name}
                        domain={acc.domain}
                        size="sm"
                        muted={isParked}
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="font-display truncate text-[15px] font-semibold leading-tight text-[#111114]">
                          {acc.name}
                        </h3>
                        <p className="mt-0.5 truncate text-[11px] text-[#5C5750]">
                          {acc.hqCity}, {acc.region}
                          {parsedMeeting ? ` · ${parsedMeeting.dateTimeLine}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCardExpanded(acc.id);
                        }}
                        className="compact-pill inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#DFD8CC] bg-white text-[#5C5750] cursor-pointer"
                      >
                        {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    </div>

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
                      <SignalScoreBadge
                        signalScore={signalScore}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSignalModalAccountId(acc.id);
                        }}
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount?.(acc.id);
                          setOutreachAccountId(acc.id);
                        }}
                        className={`compact-pill inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
                          isApproach ? 'btn-champagne' : 'btn-parchment text-[#111114]'
                        }`}
                      >
                        <Send className="h-3 w-3" /> Act Now
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectAccount?.(acc.id);
                          onOpenDeal(acc.id, progress.nextAction.stage, progress.nextAction.subTab);
                        }}
                        className={`${ctaClass} compact-pill inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer`}
                      >
                        {progress.nextAction.label}
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* Optional Inline Expanded Signal & Notes Drawer */}
                  {isExpanded && (
                    <div className="px-4 pb-4 md:px-5">{renderExpandedDetails(acc)}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ============================================================
          MULTI-SIGNAL CONVERGENCE BREAKDOWN MODAL
      ============================================================ */}
      <SignalScoreModal
        open={Boolean(signalModalEntry)}
        onClose={() => setSignalModalAccountId(null)}
        account={signalModalEntry?.acc || null}
        signalScore={signalModalEntry?.signalScore || null}
        onOpenSignalsView={(accountId) => {
          onSelectAccount?.(accountId);
          onOpenDeal(accountId, 1, undefined, 'signals');
        }}
        onActNow={(accountId) => {
          onSelectAccount?.(accountId);
          setOutreachAccountId(accountId);
        }}
      />

      {/* ============================================================
          ACT NOW · OUTREACH MESSAGE GENERATOR MODAL
      ============================================================ */}
      <OutreachMessageModal
        open={Boolean(outreachAccount)}
        onClose={() => setOutreachAccountId(null)}
        account={outreachAccount}
        sellerProfile={sellerProfile}
      />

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
        onClose={() => {
          if (!loading) resetResearchModal();
        }}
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

          {loading && (
            <div className="rounded-xl border border-[#C9A45C]/40 bg-[#18171B] p-4 text-[#FAF8F4] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#E6CA8A]" />
                  <span>
                    {researchStage === 'synthesis'
                      ? 'Phase 2 of 2 · Deep Analysis & Full Brief Synthesis'
                      : 'Phase 1 of 2 · Deep Search Public Primary Sources'}
                  </span>
                </div>
                <span className="rounded-md border border-[#E6CA8A]/40 bg-[#C9A45C]/20 px-2 py-0.5 text-[10.5px] font-bold text-[#E6CA8A] tabular-nums">
                  {researchStage === 'synthesis' ? '70%' : '35%'}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full animate-pulse bg-gradient-to-r from-[#C9A45C] via-[#E6CA8A] to-[#278A64] transition-all duration-500"
                  style={{ width: researchStage === 'synthesis' ? '72%' : '36%' }}
                />
              </div>
              <p className="text-[11.5px] leading-relaxed text-[#C8C2B8]">
                {researchProgressText ||
                  `Running full Deep Search & Deep Analysis for ${companyName.trim()}...`}
              </p>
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
                    {regionOptions.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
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
                  {hasLiveExa(connections)
                    ? 'Live Deep Search + Full Brief synthesis enabled'
                    : llmLive
                      ? 'Live Deep Analysis Brief synthesis enabled'
                      : 'Deep Search + Full Brief synthesis ready'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading || !companyName.trim() || !domain.trim()}
                    onClick={() => runAccountResearch(true)}
                    className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#18171B] cursor-pointer disabled:opacity-45"
                  >
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#9A742B]" />}
                    {loading
                      ? researchStage === 'synthesis'
                        ? 'Analyzing Brief...'
                        : 'Deep Searching...'
                      : 'Skip & Generate Brief'}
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
                    className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {loading ? 'Running Deep Brief...' : 'Skip & Generate Brief'}
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-[#E6CA8A]" />}
                    {loading
                      ? researchStage === 'synthesis'
                        ? 'Analyzing Full Brief...'
                        : 'Running Deep Search...'
                      : 'Generate Full Brief'}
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
