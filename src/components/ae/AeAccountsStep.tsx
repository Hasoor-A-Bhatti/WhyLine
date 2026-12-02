import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Layers,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  User,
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
  fetchHubspotCompanies,
  generateLiveBriefV12,
  hasLiveHubspot,
  hasLiveLlm,
} from '../../services/liveApiClient';
import { computeDealProgress, DealProgress, DealStageNumber } from '../../utils/dealProgress';
import { HubspotCompanyImportItem } from '../setup/SetupWizard';

interface AeAccountsStepProps {
  accounts: AccountRecord[];
  selectedAccountId?: string;
  onSelectAccount?: (accountId: string) => void;
  sellerProfile: SellerProfile;
  connections: ApiConnectionsConfig;
  exaApiKey: string;
  hubspotPortalName: string;
  isCompactPhone?: boolean;
  calmMode?: boolean;
  onOpenDeal: (
    accountId: string,
    stage?: DealStageNumber,
    subTab?: 'debrief' | 'recap' | 'reply'
  ) => void;
  onAddAccount: (acc: AccountRecord) => void;
  onImportHubspotCompanies: (companies: HubspotCompanyImportItem[]) => number;
  onUpdateAccountById: (id: string, updater: (acc: AccountRecord) => AccountRecord) => void;
  onOpenConnections: () => void;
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
  hubspotPortalName,
  isCompactPhone = false,
  calmMode = true,
  onOpenDeal,
  onAddAccount,
  onImportHubspotCompanies,
  onUpdateAccountById,
  onOpenConnections,
}: AeAccountsStepProps) {
  const [activeTab, setActiveTab] = useState<PortfolioTab>('all');
  const [kpiFilter, setKpiFilter] = useState<KpiFocusFilter>('none');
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
  const [syncingHubspot, setSyncingHubspot] = useState(false);
  const [hubspotBanner, setHubspotBanner] = useState<{
    mode: 'live' | 'fallback';
    text: string;
  } | null>(null);

  const hubspotLive = hasLiveHubspot(connections);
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

    return list;
  }, [enrichedAccounts, activeTab, kpiFilter]);

  const handleSyncHubspot = async () => {
    setSyncingHubspot(true);
    setHubspotBanner(null);
    try {
      const res = await fetchHubspotCompanies(connections);
      if (res.companies && res.companies.length > 0) {
        const added = onImportHubspotCompanies(res.companies);
        setHubspotBanner({
          mode: res.mode === 'live' ? 'live' : 'fallback',
          text:
            added > 0
              ? `Imported ${added} new HubSpot compan${added === 1 ? 'y' : 'ies'} into your portfolio.`
              : `${res.note || `Checked ${res.companies.length} HubSpot companies`} (portfolio up to date).`,
        });
      } else {
        setHubspotBanner({
          mode: 'fallback',
          text:
            res.note ||
            'No HubSpot Private App token configured — connect your token in Live APIs to import live companies.',
        });
      }
    } catch (err) {
      setHubspotBanner({
        mode: 'fallback',
        text: err instanceof Error ? err.message : 'Unable to reach HubSpot Companies API.',
      });
    } finally {
      setSyncingHubspot(false);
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
        className="animate-accordion mt-3.5 space-y-3 border-t border-[#e6ddd0] pt-3.5 cursor-default"
      >
        {/* Full WhyNow Signal Card */}
        {primarySignal && (
          <div className="glass-inset rounded-xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#541625]">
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
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#541625] hover:underline"
                  >
                    {primarySignal.sourceName} ({primarySignal.publishedDate})
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-[11px] font-medium text-[#6c5b55]">
                    {primarySignal.sourceName} ({primarySignal.publishedDate})
                  </span>
                )}
              </div>
              <span className="rounded-md border border-[#e6d19a] bg-[#faf2de] px-2.5 py-0.5 text-[11px] font-semibold text-[#835e18]">
                {acc.actByLine}
              </span>
            </div>
            <p className="mt-1.5 text-sm font-semibold text-[#1c1013]">{primarySignal.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#5c4c47]">{primarySignal.summary}</p>
          </div>
        )}

        {/* Persona, Installed Base Stack Chips, HubSpot IDs & Seller Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e3dace] bg-[#fbf8f2] px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[#5c4c47]">
            <span className="inline-flex items-center gap-1">
              <User className="h-3.5 w-3.5 text-[#541625]" />
              <strong className="text-[#1c1013]">{acc.meetingPersona}</strong>
            </span>

            {acc.installedBase.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <Layers className="h-3 w-3 text-[#8a7972]" />
                {acc.installedBase.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-md border border-[#dfd5c6] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#4a3b36]"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            )}

            <span className="font-mono text-[10px] text-[#8a7972]">
              Co: {acc.hubspotCompanyId}{' '}
              {acc.hubspotDealId ? `· Deal: ${acc.hubspotDealId}` : '· Deal unlinked'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNoteAccountId(acc.id)}
              className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#e4cfd4] bg-[#f8ecef] px-2.5 py-1 text-[11px] font-semibold text-[#541625] hover:bg-[#f3e1e6] cursor-pointer"
              title="Add what you already know — saved as Seller says (never elevated to Known)"
            >
              <MessageSquarePlus className="h-3 w-3" /> Add Field Note
            </button>

            {isApproachNowVerdict(acc.timingVerdict) && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-[#e3dace] bg-white p-0.5">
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
                      ? 'bg-[#2f7b55] text-white'
                      : 'text-[#5c4c47] hover:bg-[#f4efe6]'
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
                      ? 'bg-[#7d1f35] text-white'
                      : 'text-[#5c4c47] hover:bg-[#f4efe6]'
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
      <section className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between md:gap-6">
        <div className="min-w-0">
          <div
            className={`flex flex-wrap items-center ${
              isCompactPhone ? 'gap-1.5' : 'gap-1.5 md:gap-2.5'
            }`}
          >
            <span className="desktop-only-view eyebrow-rule">
              AE / BD · DEAL PORTFOLIO
            </span>
            <span className="mobile-only-flex eyebrow-rule !text-[9.5px] !tracking-[0.12em]">
              AE / BD · PORTFOLIO
            </span>
            <div className="mobile-only-flex items-center">
              {hubspotLive ? (
                <span className="inline-flex max-w-[180px] items-center gap-1.5 rounded-lg border border-[#c3decb] bg-[#e7f2ec] px-2 py-0.5 text-[10.5px] font-medium text-[#1f593c]">
                  <Database className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="truncate">HubSpot Live</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onOpenConnections}
                  title={`Preview sample data (${hubspotPortalName}) — click to connect live HubSpot`}
                  className="compact-pill inline-flex max-w-[185px] items-center gap-1.5 rounded-lg border border-[#e8d39f] bg-[#faf2de] px-2 py-0.5 text-[10.5px] font-semibold text-[#7c5612] transition hover:bg-[#f5e7c4] cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#c3912e]" />
                  <Database className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="truncate">HubSpot: Sample</span>
                </button>
              )}
            </div>
          </div>

          <h1 className="font-display mt-2 text-[28px] md:text-[40px] font-bold tracking-tight text-[#1c1013] leading-[1.08]">
            Your Deal Portfolio
          </h1>

          <p
            className={
              isCompactPhone
                ? 'mt-1 text-[12px] leading-snug text-[#5c4c47]'
                : 'mt-1.5 max-w-md text-[12px] leading-snug text-[#5c4c47] md:text-[13.5px] md:leading-relaxed'
            }
          >
            Click any account to open its 4-stage Deal Flow.
          </p>
        </div>

        {/* Desktop Right Controls (Compact HubSpot Status + Import + Research New Account) */}
        <div className="desktop-only-view flex shrink-0 flex-wrap items-center gap-2">
          {hubspotLive ? (
            <span
              title={`Connected to ${hubspotPortalName}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#c3decb] bg-[#e7f2ec] px-3 text-[11px] font-semibold text-[#1f593c]"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2f7b55]" />
              <Database className="h-3 w-3 shrink-0 opacity-80" />
              <span>HubSpot Live</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={onOpenConnections}
              title={`Preview sample data (${hubspotPortalName}) — click to connect live HubSpot`}
              className="compact-pill inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#e8d39f] bg-[#faf2de] px-3 text-[11px] font-semibold text-[#7c5612] transition hover:bg-[#f5e7c4] cursor-pointer"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#c3912e]" />
              <Database className="h-3 w-3 shrink-0 opacity-80" />
              <span>HubSpot · Sample</span>
            </button>
          )}

          <button
            type="button"
            disabled={syncingHubspot}
            onClick={handleSyncHubspot}
            className="btn-parchment inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {syncingHubspot ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#541625]" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-[#5c4c47]" />
            )}
            {syncingHubspot ? 'Importing...' : 'Import HubSpot'}
          </button>

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="btn-claret inline-flex h-9 items-center gap-1.5 rounded-[10px] px-4 text-xs font-semibold cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Research New Account
          </button>
        </div>

        {/* Phone Compact 2-Col Action Row */}
        <div className="mobile-only-view">
          <div className="grid grid-cols-2 keep-2-col gap-2">
            <button
              type="button"
              disabled={syncingHubspot}
              onClick={handleSyncHubspot}
              className="btn-parchment inline-flex items-center justify-center gap-1.5 rounded-[10px] px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              {syncingHubspot ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#541625]" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 shrink-0 text-[#5c4c47]" />
              )}
              <span className="truncate">{syncingHubspot ? 'Importing...' : 'Import HubSpot'}</span>
            </button>

            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="btn-claret inline-flex items-center justify-center gap-1 rounded-[10px] px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Research Account</span>
            </button>
          </div>
        </div>
      </section>

      {/* HubSpot Sync Feedback Banner */}
      {hubspotBanner && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            hubspotBanner.mode === 'live'
              ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1f593c]'
              : 'border-[#e3dace] bg-[#fbf8f2] text-[#4a3b36]'
          }`}
        >
          <div className="flex items-center gap-2">
            <Database
              className={`h-4 w-4 shrink-0 ${
                hubspotBanner.mode === 'live' ? 'text-[#2f7b55]' : 'text-[#541625]'
              }`}
            />
            <span>{hubspotBanner.text}</span>
          </div>
          {!hubspotLive && (
            <button
              type="button"
              onClick={onOpenConnections}
              className="btn-parchment compact-pill rounded-lg px-3 py-1 text-[11px] font-bold text-[#541625] cursor-pointer"
            >
              Connect HubSpot
            </button>
          )}
        </div>
      )}

      {/* ============================================================
          SIGNATURE FLAGSHIP DARK CLARET VELVET "UP NEXT · TODAY" CARD
      ============================================================ */}
      {heroEntry && (
        <section>
          <div
            onClick={() => {
              onSelectAccount?.(heroEntry.acc.id);
              onOpenDeal(
                heroEntry.acc.id,
                heroEntry.progress.nextAction.stage,
                heroEntry.progress.nextAction.subTab
              );
            }}
            className="claret-velvet-hero relative overflow-hidden rounded-[22px] p-5 sm:p-6 text-[#fdfaf5] cursor-pointer transition-transform duration-200 hover:-translate-y-[1px]"
          >
            {/* Architectural Color-Block Glass Refraction Layer behind the bottom frosted bar */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 left-[28%] sm:left-[30%] h-[50%] w-[16%] bg-[#9b7626]/75"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 right-0 h-[62%] w-[26%] bg-[#2c7a52]/80"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -left-24 h-64 w-64 rounded-full bg-[#7d233a]/25 blur-3xl"
            />

            {/* Desktop Top 2-Column Content Row */}
            <div className="desktop-only-view relative z-10 flex flex-row items-start justify-between gap-6 lg:gap-8">
              {/* Left: Eyebrow + Giant Playfair Time + Venue */}
              <div className="shrink-0 w-[31%]">
                <span className="eyebrow-rule !text-[#dfc4cb]">
                  UP NEXT · {heroParsedMeeting?.eyebrowDay || 'PRIORITY'}
                </span>
                <div className="hero-clock-time font-display mt-2.5 text-[54px] lg:text-[58px] font-bold tracking-tight text-[#fdfaf5] leading-none tabular-nums">
                  {heroParsedMeeting?.heroTime || '14:30'}
                </div>
                <div className="mt-2.5 text-xs font-medium text-[#e5cdd3] leading-snug">
                  {heroParsedMeeting?.heroMeta || `${heroEntry.acc.hqCity}, ${heroEntry.acc.region}`}
                </div>
              </div>

              {/* Right: Account Name + Badges + Champagne CTA + Details Toggle */}
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-[25px] lg:text-[27px] font-bold leading-tight text-[#fdfaf5]">
                  {heroEntry.acc.name}
                </h2>
                <p className="mt-1 text-xs text-[#d8bec5]">
                  {heroEntry.acc.hqCity}, {heroEntry.acc.region} · {heroEntry.acc.industry}
                </p>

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
                    className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/20 bg-white/12 px-3.5 py-2 text-xs font-semibold text-[#fdfaf5] backdrop-blur-md transition hover:bg-white/20 cursor-pointer"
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

            {/* Phone Compact Hero Top Band (Zero Overlap, Compact Height) */}
            <div className="mobile-only-view relative z-10">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <span className="eyebrow-rule !text-[9.5px] !text-[#dfc4cb]">
                    UP NEXT · {heroParsedMeeting?.eyebrowDay || 'PRIORITY'}
                  </span>
                  <h2 className="font-display mt-1 text-[19px] font-bold leading-tight text-[#fdfaf5]">
                    {heroEntry.acc.name}
                  </h2>
                  <p className="mt-0.5 truncate text-[11px] text-[#d8bec5]">
                    {heroEntry.acc.hqCity}, {heroEntry.acc.region} · {heroEntry.acc.industry}
                  </p>
                </div>

                <div className="flex shrink-0 flex-col items-end text-right">
                  <div className="hero-clock-time font-display font-bold tracking-tight text-[#fdfaf5] leading-none tabular-nums">
                    {heroParsedMeeting?.heroTime || '14:30'}
                  </div>
                  <span className="mt-1 inline-flex max-w-[116px] truncate rounded-md border border-white/15 bg-white/10 px-1.5 py-0.5 text-[9.5px] font-medium text-[#eed7dd]">
                    {heroParsedMeeting?.venueLine ||
                      heroParsedMeeting?.heroMeta ||
                      heroEntry.acc.hqCity}
                  </span>
                </div>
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
                  className="inline-flex items-center justify-center gap-1 rounded-[10px] border border-white/20 bg-white/12 px-2.5 py-2 text-[11px] font-semibold text-[#fdfaf5] backdrop-blur-md transition hover:bg-white/20 cursor-pointer"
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

            {/* Bottom Refracted Liquid Glass 5-Step Progress Bar */}
            <div
              onClick={(e) => e.stopPropagation()}
              className={
                isCompactPhone
                  ? 'claret-refracted-bar relative z-10 mt-3 rounded-2xl px-2 py-2.5'
                  : 'claret-refracted-bar relative z-10 mt-4 md:mt-5 rounded-2xl px-2 py-2.5 sm:px-5 sm:py-3.5'
              }
            >
              <div className="relative grid grid-cols-5 keep-5-col items-start gap-0.5">
                {/* Connecting dashed horizontal rail */}
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute left-[10%] right-[10%] z-0 border-t border-dashed border-white/35 ${
                    isCompactPhone ? 'top-[9px]' : 'top-[9px] sm:top-[10px]'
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
                          ? 'bg-[#2f9460] text-white shadow-xs ring-1 ring-white/25'
                          : step.state === 'attention'
                            ? 'border-[1.5px] border-[#f2d68d] bg-[#4a1e1c] text-[#f2d68d]'
                            : step.state === 'active'
                              ? 'border-[1.5px] border-white/85 bg-[#4c1727] text-white'
                              : 'border border-white/45 bg-[#461625] text-white/60'
                      }`}
                    >
                      {step.state === 'done' ? (
                        <Check className="h-2.5 w-2.5 sm:h-3 sm:w-3 stroke-[2.8]" />
                      ) : step.state === 'attention' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-[#f2d68d]" />
                      ) : step.state === 'active' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-white" />
                      ) : (
                        <span className="h-1 w-1 rounded-[1px] bg-white/45" />
                      )}
                    </span>
                    <span
                      className={`mt-1.5 font-semibold leading-tight tracking-tight text-[#fdfaf5] whitespace-nowrap ${
                        isCompactPhone ? 'text-[10px]' : 'text-[10px] sm:text-[11px]'
                      }`}
                    >
                      {step.label}
                    </span>
                    {step.sub && (
                      <span
                        className={`max-w-full truncate font-medium leading-tight text-[#f0dde2]/90 ${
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
          NEAT ARCHITECTURAL 3-COLUMN KPI BAND
      ============================================================ */}
      <section aria-label="Today's portfolio focus">
        <div className="rounded-2xl border border-[#e5ddd0] bg-[#fffdf9]/75 px-4 py-3 md:px-6 md:py-4 backdrop-blur-md">
          <div className="grid grid-cols-3 keep-3-col divide-x divide-[#e5ddd0]">
            {[
              {
                id: 'meetings' as const,
                eyebrow: 'MEETINGS UPCOMING',
                shortEyebrow: 'MEETINGS',
                count: focusCounts.meetings,
                sub: 'Review 60-sec Brief',
                numColor: 'text-[#491220]',
              },
              {
                id: 'debriefs' as const,
                eyebrow: 'DEBRIEFS NEEDED',
                shortEyebrow: 'DEBRIEFS',
                count: focusCounts.debriefs,
                sub: 'Voice note or photo',
                numColor: 'text-[#1c1013]',
              },
              {
                id: 'waiting' as const,
                eyebrow: 'REPLIES / CRM WAITING',
                shortEyebrow: 'WAITING',
                count: focusCounts.waiting,
                sub: 'Verify or approve sync',
                numColor: 'text-[#8a651d]',
              },
            ].map((kpi) => {
              const active = kpiFilter === kpi.id;
              return (
                <button
                  key={kpi.id}
                  type="button"
                  onClick={() => setKpiFilter((f) => (f === kpi.id ? 'none' : kpi.id))}
                  className={`group flex min-w-0 flex-col items-start text-left transition first:pl-0 last:pr-0 cursor-pointer ${
                    isCompactPhone ? 'px-2.5 py-0.5' : 'px-3 py-0.5 md:px-6 md:py-0.5'
                  } ${active ? 'opacity-100' : 'hover:opacity-85'}`}
                >
                  <div className="flex items-center gap-1.5 md:gap-2">
                    <span className="desktop-only-view text-[10px] font-bold uppercase tracking-[0.13em] text-[#6c5b55]">
                      {kpi.eyebrow}
                    </span>
                    <span className="mobile-only-view text-[9.5px] font-bold uppercase tracking-[0.1em] text-[#6c5b55]">
                      {kpi.shortEyebrow}
                    </span>
                    {active && (
                      <>
                        <span className="desktop-only-view rounded bg-[#541625] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#fdfaf5]">
                          Filtered
                        </span>
                        <span
                          aria-label="Filtered"
                          className="mobile-only-view h-1.5 w-1.5 rounded-full bg-[#541625]"
                        />
                      </>
                    )}
                  </div>
                  <div className="mt-1 md:mt-1.5 flex items-baseline gap-2.5">
                    <span
                      className={`kpi-numeral font-display text-2xl sm:text-[34px] font-bold leading-none tabular-nums ${kpi.numColor}`}
                    >
                      {kpi.count}
                    </span>
                    <span className="desktop-only-view text-xs font-medium text-[#5c4c47] group-hover:text-[#1c1013]">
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
          FILTER TABS + UNIFORM ARCHITECTURAL ACCOUNT LIST
      ============================================================ */}
      <section className="space-y-3">
        <div className="flex min-h-[40px] flex-wrap items-center justify-between gap-2">
          {/* Segmented Cream/White Filter Tabs — Single-Row Scrollable on Phone */}
          <div className="flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap rounded-xl border border-[#e3dace] bg-[#f7f3eb] p-1">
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
                label: 'Pending syncs',
                shortLabel: 'Pending syncs',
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
                      ? 'bg-white font-semibold text-[#1c1013] shadow-xs'
                      : 'font-medium text-[#5c4c47] hover:text-[#1c1013]'
                  }`}
                >
                  <span className="desktop-only-view">{tab.label}</span>
                  <span className="mobile-only-view">{tab.shortLabel}</span>
                  <span
                    className={`inline-flex min-w-[18px] items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                      isActive
                        ? 'bg-[#541625] text-[#fdfaf5]'
                        : 'bg-[#e8e0d3] text-[#5c4c47]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5">
            {kpiFilter !== 'none' && (
              <button
                type="button"
                onClick={() => setKpiFilter('none')}
                className="compact-pill rounded-lg border border-[#e3dace] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#541625] hover:bg-[#f8ecef] cursor-pointer"
              >
                Clear KPI filter
              </button>
            )}
            <span className="desktop-only-view text-xs font-medium text-[#6c5b55] tabular-nums">
              Total accounts · {accounts.length}
            </span>
          </div>
        </div>

        {/* Desktop Column Headers */}
        <div
          className={`desktop-only-view hidden md:grid items-center px-5 pt-1.5 pb-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#8a7871] ${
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
              <p className="text-sm font-semibold text-[#2d1b20]">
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
            visibleAccounts.map(({ acc, progress }) => {
              const isParked = acc.timingVerdict === 'Leave until';
              const hasDoNotMention = acc.signals.some((s) => s.doNotMention);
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
                    ? 'HubSpot CRM · Synced'
                    : progress.crmPendingCount > 0
                      ? `HubSpot CRM · ${progress.crmPendingCount} pending`
                      : 'HubSpot CRM · No fields',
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
                  onClick={() => {
                    onSelectAccount?.(acc.id);
                    onOpenDeal(acc.id, progress.nextAction.stage, progress.nextAction.subTab);
                  }}
                  className={`glass-card group cursor-pointer rounded-2xl hover:border-[#541625]/35 hover:-translate-y-[1px] transition-all ${
                    isCompactPhone ? 'p-3.5' : 'px-4 py-3.5 md:px-5 md:py-4'
                  } ${
                    isParked
                      ? 'bg-[#f8f4ec]/85 border-[#e2d9cb] opacity-85 hover:opacity-100'
                      : ''
                  } ${
                    !calmMode && isSelected
                      ? 'border-[#541625]/35 ring-1 ring-[#541625]/15'
                      : ''
                  }`}
                >
                  {/* Desktop Row — Calm Glanceable 3-Column OR Full 4-Column Inspector */}
                  {calmMode ? (
                    <div className="desktop-only-view grid grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_auto] items-center gap-5">
                      {/* Column 1: ACCOUNT + Next Meeting on one calm sub-line */}
                      <div className="flex min-w-0 items-center gap-3.5">
                        <div
                          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold tracking-tight ${
                            isParked
                              ? 'border border-[#ddd3c4] bg-[#ece6dc] text-[#6d605a]'
                              : 'bg-[#541625] text-[#fdfaf5] shadow-xs'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display truncate text-[17px] font-bold leading-snug text-[#1c1013] transition-colors group-hover:text-[#541625]">
                            {acc.name}
                          </h3>
                          <p className="mt-0.5 truncate text-xs text-[#6c5b55]">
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

                      {/* Column 3: Concise Progress + Primary Next Step CTA + Preview Chevron */}
                      <div className="flex items-center justify-end gap-2.5">
                        <span className="hidden xl:inline-block text-[11px] font-medium text-[#7c6b65] tabular-nums whitespace-nowrap">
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
                          className={`${ctaClass} inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap`}
                        >
                          {progress.nextAction.label}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={isExpanded ? 'Hide preview' : 'Preview account details'}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? 'Hide account details' : 'Preview account details'}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCardExpanded(acc.id);
                          }}
                          className={`compact-pill inline-flex h-8 w-8 items-center justify-center rounded-lg border transition cursor-pointer ${
                            isExpanded
                              ? 'border-[#541625]/30 bg-[#f8ecef] text-[#541625]'
                              : 'border-[#e3dace] bg-white/80 text-[#6c5b55] hover:border-[#c9bba8] hover:text-[#1c1013]'
                          }`}
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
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
                          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold tracking-tight ${
                            isParked
                              ? 'border border-[#ddd3c4] bg-[#ece6dc] text-[#6d605a]'
                              : 'bg-[#541625] text-[#fdfaf5] shadow-xs'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display truncate text-[16.5px] font-bold leading-snug text-[#1c1013] transition-colors group-hover:text-[#541625]">
                            {acc.name}
                          </h3>
                          <p className="mt-0.5 truncate text-[11px] leading-snug text-[#6c5b55]">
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
                          className={`${ctaClass} inline-flex h-8 items-center gap-1.5 rounded-[10px] px-3.5 text-xs font-semibold cursor-pointer`}
                        >
                          {progress.nextAction.label}
                          <ArrowRight className="h-3.5 w-3.5" />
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
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#bedbc9] bg-[#e7f2ec] px-2 py-0.5 text-[10px] font-bold text-[#1f593c]">
                          <Sparkles className="h-2.5 w-2.5" /> Live Exa
                        </span>
                      )}
                    </div>

                    {/* Column 3: NEXT MEETING */}
                    <div className="min-w-0">
                      {parsedMeeting ? (
                        <>
                          <div className="text-xs font-bold leading-snug text-[#1c1013]">
                            {parsedMeeting.dateTimeLine}
                          </div>
                          {parsedMeeting.venueLine && (
                            <div className="mt-0.5 truncate text-[11px] text-[#6c5b55]">
                              {parsedMeeting.venueLine}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-xs font-medium text-[#998b83]">No meeting</span>
                      )}
                    </div>

                    {/* Column 4: BRIEF -> CRM 5-Node Inline Rounded-Square Stepper + Preview Chevron */}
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
                                    ? 'bg-[#2f7b55]'
                                    : 'bg-[#d9cfc1]'
                                }`}
                              />
                            )}
                            <button
                              type="button"
                              title={node.title}
                              onClick={node.onClick}
                              className={`compact-pill inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3.5px] transition hover:scale-125 cursor-pointer ${
                                node.state === 'done'
                                  ? 'border border-[#236142] bg-[#2f7b55]'
                                  : node.state === 'attention'
                                    ? 'border-[1.5px] border-[#b38225] bg-[#fdf7e7]'
                                    : node.state === 'active'
                                      ? 'border-[1.5px] border-[#541625] bg-[#f8ecef]'
                                      : 'border border-[#ccc3b6] bg-white'
                              }`}
                            >
                              {node.state === 'attention' && (
                                <span className="h-1 w-1 rounded-[1px] bg-[#b38225]" />
                              )}
                              {node.state === 'active' && (
                                <span className="h-1 w-1 rounded-[1px] bg-[#541625]" />
                              )}
                            </button>
                          </React.Fragment>
                        ))}
                      </div>

                      <button
                        type="button"
                        title={isExpanded ? 'Hide preview' : 'Preview account details'}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? 'Hide account details' : 'Preview account details'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCardExpanded(acc.id);
                        }}
                        className={`compact-pill inline-flex h-7 w-7 items-center justify-center rounded-lg border transition cursor-pointer ${
                          isExpanded
                            ? 'border-[#541625]/30 bg-[#f8ecef] text-[#541625]'
                            : 'border-[#e3dace] bg-white text-[#6c5b55] hover:border-[#541625]/30 hover:text-[#1c1013]'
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
                  )}

                  {/* Phone Compact Account Card (Single-Click Opens Deal Flow; Chevron Toggles Preview) */}
                  <div className="mobile-only-view space-y-2">
                    {/* Row 1: Monogram + Company Name + Location/Meeting + Preview Chevron */}
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] font-display text-xs font-bold tracking-tight ${
                          isParked
                            ? 'border border-[#ddd3c4] bg-[#ece6dc] text-[#6d605a]'
                            : 'bg-[#541625] text-[#fdfaf5] shadow-xs'
                        }`}
                      >
                        {initials}
                      </div>

                      <div className="min-w-0 flex-1">
                        <h3 className="font-display truncate text-[15px] font-bold leading-tight text-[#1c1013]">
                          {acc.name}
                        </h3>
                        <p className="mt-0.5 truncate text-[11px] leading-tight text-[#6c5b55]">
                          {compactMeetingSummary}
                        </p>
                      </div>

                      <button
                        type="button"
                        title={isExpanded ? 'Hide preview' : 'Preview account details'}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? 'Hide account details' : 'Preview account details'}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCardExpanded(acc.id);
                        }}
                        className={`compact-pill inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition cursor-pointer ${
                          isExpanded
                            ? 'border-[#541625]/30 bg-[#f8ecef] text-[#541625]'
                            : 'border-[#e3dace] bg-white text-[#6c5b55]'
                        }`}
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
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
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#bedbc9] bg-[#e7f2ec] px-2 py-0.5 text-[10px] font-bold text-[#1f593c]">
                          <Sparkles className="h-2.5 w-2.5" /> Live Exa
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
                                    ? 'bg-[#2f7b55]'
                                    : 'bg-[#d9cfc1]'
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
                                    ? 'border border-[#236142] bg-[#2f7b55]'
                                    : node.state === 'attention'
                                      ? 'border-[1.5px] border-[#b38225] bg-[#fdf7e7]'
                                      : node.state === 'active'
                                        ? 'border-[1.5px] border-[#541625] bg-[#f8ecef]'
                                        : 'border border-[#ccc3b6] bg-white'
                                }`}
                              >
                                {node.state === 'attention' && (
                                  <span className="h-1 w-1 rounded-[1px] bg-[#b38225]" />
                                )}
                                {node.state === 'active' && (
                                  <span className="h-1 w-1 rounded-[1px] bg-[#541625]" />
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
        subtitle="Saved strictly as Seller says — never promoted to Known, and kept across Exa refreshes."
      >
        <form onSubmit={handleSaveSellerNote} className="space-y-4">
          <textarea
            required
            rows={4}
            value={sellerNoteText}
            onChange={(e) => setSellerNoteText(e.target.value)}
            placeholder="e.g. Met their CIO at GITEX — they plan to review cloud compliance vendors before Q1 steering committee."
            className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] p-3.5 text-sm text-[#1c1013] placeholder:text-[#a69890] outline-none focus:border-[#541625]/50 focus:ring-4 focus:ring-[#541625]/10"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeFieldNoteModal}
              className="btn-parchment rounded-[10px] px-4 py-2 text-xs font-semibold text-[#4a3b36] cursor-pointer"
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
              <span className="text-xs font-semibold text-[#835e18]">
                {timingAccount.actByLine}
              </span>
            </div>

            {timingAccount.installedBaseTiming ? (
              <>
                <div className="glass-inset rounded-xl p-3.5 space-y-2.5 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#6c5b55]">
                      <Layers className="h-3 w-3 text-[#541625]" /> What They Run
                    </div>
                    <p className="mt-1 font-semibold text-[#1c1013]">
                      {timingAccount.installedBaseTiming.currentTools}
                    </p>
                  </div>
                  <div className="border-t border-[#e3dace] pt-2">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6c5b55]">
                      Rollout Status
                    </div>
                    <p className="mt-0.5 text-[#4a3b36]">
                      {timingAccount.installedBaseTiming.rolloutStatus}
                    </p>
                  </div>
                </div>

                <div className="glass-tint-indigo rounded-xl p-4 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#541625]">
                      Verdict Basis
                    </span>
                    <ClaimBadge label={timingAccount.installedBaseTiming.basisLabel} />
                    <SourceTypeBadge sourceType={timingAccount.installedBaseTiming.basisSourceType} />
                  </div>
                  <p className="text-xs leading-relaxed text-[#2d1b20]">
                    {timingAccount.installedBaseTiming.basisLine}
                  </p>
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {timingAccount.installedBaseTiming.basisSourceUrl ? (
                      <a
                        href={timingAccount.installedBaseTiming.basisSourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#541625] hover:underline"
                      >
                        {timingAccount.installedBaseTiming.basisSourceName}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="font-medium text-[#5c4c47]">
                        {timingAccount.installedBaseTiming.basisSourceName}
                      </span>
                    )}
                    <span className="text-[#6c5b55]">
                      Dated {timingAccount.installedBaseTiming.basisDate}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <div className="glass-inset rounded-xl p-4 text-xs text-[#5c4c47] space-y-1.5">
                <div className="font-semibold text-[#1c1013]">
                  Observed stack: {timingAccount.installedBase.join(', ') || 'Not yet disclosed'}
                </div>
                <p>No separate rollout timing note recorded yet — inspect the Brief for full public triggers.</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTimingAccountId(null)}
                className="btn-parchment rounded-[10px] px-4 py-1.5 text-xs font-semibold text-[#4a3b36] cursor-pointer"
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
        title="Research Account via Exa.ai"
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
                  ? 'border-[#541625]/30 bg-[#f8ecef] text-[#491120]'
                  : 'border-[#bedbc9] bg-[#e7f2ec] text-[#1f593c]'
              }`}
            >
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-[5px] text-[10px] font-bold text-white ${
                  intakeStep === 2 ? 'bg-[#2f7b55]' : 'bg-[#541625]'
                }`}
              >
                {intakeStep === 2 ? <Check className="h-2.5 w-2.5" /> : '1'}
              </span>
              Account Basics
            </button>
            <span className="h-px flex-1 bg-[#e3dace]" />
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-semibold ${
                intakeStep === 2
                  ? 'border-[#541625]/30 bg-[#f8ecef] text-[#491120]'
                  : 'border-[#e3dace] bg-[#faf7f1] text-[#6c5b55]'
              }`}
            >
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-[5px] text-[10px] font-bold ${
                  intakeStep === 2 ? 'bg-[#541625] text-white' : 'bg-[#e8e0d3] text-[#5c4c47]'
                }`}
              >
                2
              </span>
              Your Meeting Context (Optional)
            </span>
          </div>

          {statusMsg && (
            <div className="rounded-xl border border-[#e8c3cc] bg-[#faecef] p-3 text-xs text-[#8a223a]">
              {statusMsg}
            </div>
          )}

          {intakeStep === 1 ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">Company name</label>
                  <input
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Emirates NBD"
                    className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3.5 py-2 text-sm text-[#1c1013] placeholder:text-[#a69890] outline-none focus:border-[#541625]/50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">Company domain</label>
                  <input
                    required
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder="e.g. emiratesnbd.com"
                    className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3.5 py-2 text-sm text-[#1c1013] placeholder:text-[#a69890] outline-none focus:border-[#541625]/50"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">Industry</label>
                  <input
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3 py-2 text-xs text-[#1c1013] outline-none focus:border-[#541625]/50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">Region</label>
                  <select
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3 py-2 text-xs text-[#1c1013] outline-none focus:border-[#541625]/50"
                  >
                    <option value="UAE">UAE</option>
                    <option value="Saudi Arabia (KSA)">Saudi Arabia (KSA)</option>
                    <option value="Qatar">Qatar</option>
                    <option value="Bahrain">Bahrain</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">Target Persona</label>
                  <input
                    value={persona}
                    onChange={(e) => setPersona(e.target.value)}
                    className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3 py-2 text-xs text-[#1c1013] outline-none focus:border-[#541625]/50"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e3dace] pt-3">
                <span className="text-[11px] text-[#6c5b55]">
                  {llmLive && exaApiKey
                    ? 'Live Exa.ai + AI Brief synthesis enabled'
                    : llmLive
                      ? 'Live AI Brief synthesis enabled'
                      : exaApiKey
                        ? 'Live Exa.ai search enabled'
                        : 'Smart local mode (connect Live APIs in top bar for live web + AI)'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading || !companyName.trim() || !domain.trim()}
                    onClick={() => runAccountResearch(true)}
                    className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#2d1b20] cursor-pointer disabled:opacity-45"
                  >
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#541625]" />}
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
                  <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">
                    1. Who is in the room <span className="font-normal text-[#8a7972]">(names &amp; roles)</span>
                  </label>
                  <input
                    value={intakeAttendees}
                    onChange={(e) => setIntakeAttendees(e.target.value)}
                    placeholder="e.g. Tariq Al-Mansoori (Group CISO), Reem Haddad (Head of Cloud Risk)"
                    className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3.5 py-2 text-xs text-[#1c1013] placeholder:text-[#a69890] outline-none focus:border-[#541625]/50"
                  />
                </div>

                {/* Q2: Buyer stage */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2d1b20]">2. Buyer stage</label>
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
                            ? 'border-[#541625]/35 bg-[#f8ecef] text-[#491120] ring-1 ring-[#541625]/15'
                            : 'border-[#e3dace] bg-white/80 text-[#5c4c47] hover:bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Q3: Deal type */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2d1b20]">3. Deal type</label>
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
                            ? 'border-[#541625]/35 bg-[#f8ecef] text-[#491120] ring-1 ring-[#541625]/15'
                            : 'border-[#e3dace] bg-white/80 text-[#5c4c47] hover:bg-white'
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
                    <label className="text-xs font-semibold text-[#2d1b20]">
                      4. What you already know
                    </label>
                    <SourceTypeBadge sourceType="Rep context" />
                  </div>
                  <textarea
                    rows={2}
                    value={intakeRepKnown}
                    onChange={(e) => setIntakeRepKnown(e.target.value)}
                    placeholder="Saved as Known (Rep context) — overrides conflicting web results."
                    className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3.5 py-2 text-xs text-[#1c1013] placeholder:text-[#a69890] outline-none focus:border-[#541625]/50"
                  />
                </div>

                {/* Q5 & Q6 */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">
                      5. Meeting date &amp; goal
                    </label>
                    <input
                      value={intakeMeetingGoal}
                      onChange={(e) => setIntakeMeetingGoal(e.target.value)}
                      placeholder="e.g. Thu 14:00 · Agree 90-day pilot scope"
                      className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3 py-2 text-xs text-[#1c1013] placeholder:text-[#a69890] outline-none focus:border-[#541625]/50"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#2d1b20]">
                      6. Anything to avoid
                    </label>
                    <input
                      value={intakeAvoidTopics}
                      onChange={(e) => setIntakeAvoidTopics(e.target.value)}
                      placeholder="e.g. Legacy ERP migration delay"
                      className="w-full rounded-xl border border-[#ded5c7] bg-[#fffdf9] px-3 py-2 text-xs text-[#1c1013] placeholder:text-[#a69890] outline-none focus:border-[#541625]/50"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e3dace] pt-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setIntakeStep(1)}
                  className="btn-parchment inline-flex items-center gap-1 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#2d1b20] cursor-pointer disabled:opacity-50"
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
                    {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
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
