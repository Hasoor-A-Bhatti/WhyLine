import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  MessageSquarePlus,
  Plus,
  Radio,
  Search,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  User,
} from 'lucide-react';
import { AccountRecord, RepContextIntake, SellerProfile, SignalItem } from '../../types/whyline';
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
import {
  applyLiveBriefToAccount,
  createNewAccountFromExa,
} from '../../services/dealIntelligence/briefBuilder';
import {
  ApiConnectionsConfig,
  generateLiveBriefV12,
  hasLiveExa,
  hasLiveLlm,
} from '../../services/liveApiClient';
import { computeDealProgress, DealProgress, DealStageNumber } from '../../utils/dealProgress';
import { getCatalogueItem, SignalGroupId } from '../../data/signalCatalogue';
import { stripHighlightMarkup } from './BriefHighlightText';
import { resolveSafeHqCity } from './AccountFastFactsStrip';
import { SignalDetailDrawer } from './SignalDetailDrawer';

export type AePortfolioTab = 'all' | 'approach_now' | 'meetings' | 'debriefs' | 'pending_crm';
type DashboardViewMode = 'accounts' | 'signals_feed';
type RecencyWindow = 'all' | '30d' | '90d' | '180d';
type AccountSortMode = 'signal_score' | 'recent' | 'alpha';
type SignalCategoryFilter = 'all' | SignalGroupId;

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

const RECENCY_OPTIONS: Array<{ value: RecencyWindow; label: string; maxDays: number | null }> = [
  { value: 'all', label: 'All', maxDays: null },
  { value: '30d', label: '30d', maxDays: 30 },
  { value: '90d', label: '90d', maxDays: 90 },
  { value: '180d', label: '180d', maxDays: 180 },
];

const SORT_OPTIONS: Array<{ value: AccountSortMode; label: string }> = [
  { value: 'signal_score', label: 'Signal Score ↓' },
  { value: 'recent', label: 'Recently Updated' },
  { value: 'alpha', label: 'A–Z' },
];

const SIGNAL_CATEGORY_LABELS: Record<SignalGroupId, string> = {
  people: 'Leadership',
  strategy: 'Strategy',
  money: 'Financial',
  tenders: 'Tenders',
  rules: 'Regulatory',
  tech: 'Tech & Hiring',
  seller: 'Field Note',
};

const SIGNAL_CATEGORY_ORDER: SignalGroupId[] = [
  'people',
  'strategy',
  'tenders',
  'rules',
  'tech',
  'money',
  'seller',
];

function parseSignalTimestamp(publishedDate?: string): number | null {
  const raw = String(publishedDate || '').trim();
  const match = raw.match(/\d{4}-\d{2}-\d{2}/);
  if (!match) return null;
  const ts = Date.parse(`${match[0]}T00:00:00Z`);
  return Number.isNaN(ts) ? null : ts;
}

function getSignalAgeDays(publishedDate: string | undefined, referenceNowMs: number): number | null {
  const ts = parseSignalTimestamp(publishedDate);
  if (ts === null) return null;
  return Math.max(0, Math.floor((referenceNowMs - ts) / (1000 * 60 * 60 * 24)));
}

function formatSignalDateBadge(publishedDate?: string): string {
  const raw = String(publishedDate || '').trim();
  if (!raw) return 'Recent';
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return raw;
  const dt = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatSignalDateCompact(publishedDate?: string): string {
  const raw = String(publishedDate || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return raw;
  const dt = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function formatRelativeAge(ageDays: number | null): string {
  if (ageDays === null) return 'Recent';
  if (ageDays === 0) return 'Today';
  if (ageDays === 1) return '1d ago';
  if (ageDays <= 45) return `${ageDays}d ago`;
  if (ageDays <= 330) return `${Math.round(ageDays / 30)}mo ago`;
  return '1y+ ago';
}

function resolveSignalGroup(signal: SignalItem): SignalGroupId {
  const raw = String(signal.group || '').toLowerCase().trim();
  if (raw && raw in SIGNAL_CATEGORY_LABELS) {
    return raw as SignalGroupId;
  }
  const cat = getCatalogueItem(signal.catalogueId);
  if (cat?.group && cat.group in SIGNAL_CATEGORY_LABELS) return cat.group;
  if (raw === 'person' || raw === 'leadership' || raw === 'exec') return 'people';
  if (raw === 'buying' || raw === 'tender' || raw === 'procurement') return 'tenders';
  if (raw === 'financial' || raw === 'earnings' || raw === 'revenue') return 'money';
  if (raw === 'regulatory' || raw === 'compliance' || raw === 'risk') return 'rules';
  if (raw === 'tech' || raw === 'hiring' || raw === 'partner') return 'tech';
  if (signal.origin === 'seller_note' || raw === 'seller') return 'seller';
  return 'strategy';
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
  const [viewMode, setViewMode] = useState<DashboardViewMode>('accounts');
  const [recencyWindow, setRecencyWindow] = useState<RecencyWindow>('all');
  const [sortMode, setSortMode] = useState<AccountSortMode>('signal_score');
  const [feedCategoryFilter, setFeedCategoryFilter] = useState<SignalCategoryFilter>('all');
  const [feedVisibleCount, setFeedVisibleCount] = useState<number>(25);
  const [drawerSignalRef, setDrawerSignalRef] = useState<{ accountId: string; signalId: string } | null>(null);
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
  const [loadingTrigger, setLoadingTrigger] = useState<'skip' | 'full' | null>(null);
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

  const referenceNowMs = useMemo(() => {
    let latestTs = Date.now();
    for (const acc of accounts) {
      for (const sig of acc.signals) {
        const ts = parseSignalTimestamp(sig.publishedDate);
        if (ts !== null && ts > latestTs) latestTs = ts;
      }
    }
    return latestTs;
  }, [accounts]);

  const enrichedAccounts = useMemo(() => {
    return accounts.map((acc) => {
      const safeSignals = acc.signals
        .filter((s) => !s.doNotMention)
        .slice()
        .sort((a, b) => (parseSignalTimestamp(b.publishedDate) ?? 0) - (parseSignalTimestamp(a.publishedDate) ?? 0));

      let signals30dCount = 0;
      let signals90dCount = 0;
      let signals180dCount = 0;
      let latestSignalTs = 0;

      const seenGroups = new Set<SignalGroupId>();
      const categorySignals: Array<{ group: SignalGroupId; signal: SignalItem }> = [];

      for (const sig of safeSignals) {
        const ts = parseSignalTimestamp(sig.publishedDate) ?? 0;
        if (ts > latestSignalTs) latestSignalTs = ts;
        const ageDays = getSignalAgeDays(sig.publishedDate, referenceNowMs);
        if (ageDays !== null) {
          if (ageDays <= 30) signals30dCount += 1;
          if (ageDays <= 90) signals90dCount += 1;
          if (ageDays <= 180) signals180dCount += 1;
        }
        const grp = resolveSignalGroup(sig);
        if (!seenGroups.has(grp) && categorySignals.length < 3) {
          seenGroups.add(grp);
          categorySignals.push({ group: grp, signal: sig });
        }
      }

      const isNoisyHeadline = (title?: string) => {
        const t = String(title || '').trim();
        if (!t || t.length < 10) return true;
        if (/^(?:home\s*page|about\s+us|contact\s+us|overview|index)$/i.test(t)) return true;
        return /^(?:the\s+(?:most\s+recently\s+available|supplied|provided|given)\s+(?:financial|content|text|document|source|sources)|based\s+on\s+the\s+(?:supplied|provided)|no\s+(?:explicit|public)\s+mention|not\s+(?:disclosed|mentioned)\s+in\s+the)/i.test(
          t
        );
      };
      const primarySignal = safeSignals.find((s) => !isNoisyHeadline(s.title)) || safeSignals[0] || null;

      return {
        acc,
        progress: computeDealProgress(acc),
        signalScore: computeAccountSignalScore(acc, sellerProfile),
        safeSignals,
        primarySignal,
        signals30dCount,
        signals90dCount,
        signals180dCount,
        latestSignalTs,
        categorySignals,
      };
    });
  }, [accounts, sellerProfile, referenceNowMs]);

  const signalModalEntry = useMemo(
    () => enrichedAccounts.find((e) => e.acc.id === signalModalAccountId) || null,
    [enrichedAccounts, signalModalAccountId]
  );

  const drawerEntry = useMemo(() => {
    if (!drawerSignalRef) return null;
    const found = enrichedAccounts.find((e) => e.acc.id === drawerSignalRef.accountId);
    if (!found) return null;
    const sig =
      found.acc.signals.find((s) => s.id === drawerSignalRef.signalId) ||
      found.primarySignal ||
      null;
    if (!sig) return null;
    return {
      account: found.acc,
      signal: sig,
      signalScore: found.signalScore,
    };
  }, [enrichedAccounts, drawerSignalRef]);

  const openSignalDrawer = (accountId: string, signalId: string) => {
    onSelectAccount?.(accountId);
    setDrawerSignalRef({ accountId, signalId });
  };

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

  const activeRecencyMaxDays =
    RECENCY_OPTIONS.find((opt) => opt.value === recencyWindow)?.maxDays ?? null;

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

    if (recencyWindow === '30d') {
      list = list.filter((entry) => entry.signals30dCount > 0);
    } else if (recencyWindow === '90d') {
      list = list.filter((entry) => entry.signals90dCount > 0);
    } else if (recencyWindow === '180d') {
      list = list.filter((entry) => entry.signals180dCount > 0);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        ({ acc, safeSignals }) =>
          acc.name.toLowerCase().includes(q) ||
          acc.domain.toLowerCase().includes(q) ||
          acc.industry.toLowerCase().includes(q) ||
          acc.region.toLowerCase().includes(q) ||
          acc.hqCity.toLowerCase().includes(q) ||
          safeSignals.some((s) => s.title.toLowerCase().includes(q))
      );
    }

    const sorted = list.slice();
    if (sortMode === 'alpha') {
      sorted.sort((a, b) => a.acc.name.localeCompare(b.acc.name));
    } else if (sortMode === 'recent') {
      sorted.sort((a, b) => {
        const tsDiff = b.latestSignalTs - a.latestSignalTs;
        if (tsDiff !== 0) return tsDiff;
        return b.signalScore.score - a.signalScore.score;
      });
    } else {
      // Signal Score ↓ leaderboard: highest momentum first, "Leave until" parked at bottom (Behaviour 11)
      sorted.sort((a, b) => {
        const aParked = a.acc.timingVerdict === 'Leave until' ? 1 : 0;
        const bParked = b.acc.timingVerdict === 'Leave until' ? 1 : 0;
        if (aParked !== bParked) return aParked - bParked;
        const scoreDiff = b.signalScore.score - a.signalScore.score;
        if (scoreDiff !== 0) return scoreDiff;
        return (
          (VERDICT_SORT_ORDER[a.acc.timingVerdict] ?? 3) -
          (VERDICT_SORT_ORDER[b.acc.timingVerdict] ?? 3)
        );
      });
    }

    return sorted;
  }, [enrichedAccounts, activeTab, selectedRegionFilter, recencyWindow, searchQuery, sortMode]);

  const allLiveSignals = useMemo(() => {
    const items: Array<{
      acc: AccountRecord;
      signal: SignalItem;
      signalScore: ReturnType<typeof computeAccountSignalScore>;
      group: SignalGroupId;
      ageDays: number | null;
      timestamp: number;
    }> = [];

    for (const entry of enrichedAccounts) {
      for (const sig of entry.safeSignals) {
        items.push({
          acc: entry.acc,
          signal: sig,
          signalScore: entry.signalScore,
          group: resolveSignalGroup(sig),
          ageDays: getSignalAgeDays(sig.publishedDate, referenceNowMs),
          timestamp: parseSignalTimestamp(sig.publishedDate) ?? 0,
        });
      }
    }

    return items.sort((a, b) => {
      const tsDiff = b.timestamp - a.timestamp;
      if (tsDiff !== 0) return tsDiff;
      return b.signalScore.score - a.signalScore.score;
    });
  }, [enrichedAccounts, referenceNowMs]);

  const feedSignalsBeforeCategory = useMemo(() => {
    let items = allLiveSignals;

    if (selectedRegionFilter !== 'all') {
      items = items.filter((item) => item.acc.region === selectedRegionFilter);
    }

    if (activeRecencyMaxDays !== null) {
      items = items.filter(
        (item) => item.ageDays !== null && item.ageDays <= activeRecencyMaxDays
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      items = items.filter(
        (item) =>
          item.acc.name.toLowerCase().includes(q) ||
          item.acc.industry.toLowerCase().includes(q) ||
          item.acc.region.toLowerCase().includes(q) ||
          item.signal.title.toLowerCase().includes(q) ||
          item.signal.summary.toLowerCase().includes(q) ||
          item.signal.sourceName.toLowerCase().includes(q)
      );
    }

    return items;
  }, [allLiveSignals, selectedRegionFilter, activeRecencyMaxDays, searchQuery]);

  const feedCategoryCounts = useMemo(() => {
    const counts: Record<SignalGroupId, number> = {
      people: 0,
      strategy: 0,
      money: 0,
      tenders: 0,
      rules: 0,
      tech: 0,
      seller: 0,
    };
    for (const item of feedSignalsBeforeCategory) {
      counts[item.group] = (counts[item.group] || 0) + 1;
    }
    return counts;
  }, [feedSignalsBeforeCategory]);

  const visibleFeedSignals = useMemo(() => {
    if (feedCategoryFilter === 'all') return feedSignalsBeforeCategory;
    return feedSignalsBeforeCategory.filter((item) => item.group === feedCategoryFilter);
  }, [feedSignalsBeforeCategory, feedCategoryFilter]);

  const visibleFeedAccountCount = useMemo(() => {
    return new Set(visibleFeedSignals.map((item) => item.acc.id)).size;
  }, [visibleFeedSignals]);

  useEffect(() => {
    setFeedVisibleCount(25);
  }, [viewMode, selectedRegionFilter, recencyWindow, feedCategoryFilter, searchQuery]);

  const renderedFeedSignals = useMemo(
    () => visibleFeedSignals.slice(0, feedVisibleCount),
    [visibleFeedSignals, feedVisibleCount]
  );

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
    setLoadingTrigger(skipIntake ? 'skip' : 'full');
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
        .replace(/[?#].*$/, '')
        .replace(/\/+$/, '');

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
      setLoadingTrigger(null);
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
            <button
              type="button"
              onClick={() => openSignalDrawer(acc.id, primarySignal.id)}
              className="mt-1.5 block text-left text-sm font-semibold text-[#111114] hover:text-[#8F6B29] transition-colors cursor-pointer"
            >
              {stripHighlightMarkup(primarySignal.title)}
            </button>
            <p className="mt-0.5 text-xs leading-relaxed text-[#5C5750]">
              {stripHighlightMarkup(primarySignal.summary)}
            </p>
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
    <div className={isCompactPhone ? 'space-y-4' : 'space-y-5'}>
      {/* ============================================================
          SALESMOTION-INSPIRED FROSTED GLASS COMMAND BAR
          Row 1: Accounts | Signals Feed Toggle · Portfolio Tabs · Research CTA
          Row 2: Territory · Recency Window (All/30d/90d/180d) · Sort / Live Status
      ============================================================ */}
      <section className="gong-subbar overflow-hidden rounded-2xl border border-[#C9A45C]/25">
        {/* Top Row: View Mode Switcher + Context Tabs + Primary Research CTA */}
        <div className="flex min-h-[58px] flex-wrap items-center justify-between gap-3 border-b border-[#DFD5C3]/85 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-3 sm:gap-5">
            {/* 2-Way Segmented View Toggle: Accounts | Signals Feed */}
            <div
              role="group"
              aria-label="Dashboard view mode"
              className="inline-flex shrink-0 items-center rounded-xl border border-[#DFD5C3] bg-[#F4EEE2]/95 p-1 shadow-[inset_0_1px_2px_rgba(17,17,20,0.04)]"
            >
              <button
                type="button"
                aria-pressed={viewMode === 'accounts'}
                onClick={() => setViewMode('accounts')}
                className={`compact-pill inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'accounts'
                    ? 'bg-[#111114] text-[#FAF8F4] shadow-[0_4px_12px_-4px_rgba(17,17,20,0.4)]'
                    : 'text-[#5C5750] hover:text-[#111114]'
                }`}
              >
                <Building2
                  className={`h-3.5 w-3.5 shrink-0 ${
                    viewMode === 'accounts' ? 'text-[#E6CA8A]' : 'text-[#787168]'
                  }`}
                />
                <span>Accounts</span>
                <span
                  className={`inline-flex min-w-[20px] items-center justify-center rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    viewMode === 'accounts'
                      ? 'bg-white/12 text-[#E6CA8A]'
                      : 'bg-[#E7E0D2] text-[#5C5750]'
                  }`}
                >
                  {accounts.length}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={viewMode === 'signals_feed'}
                onClick={() => setViewMode('signals_feed')}
                className={`compact-pill inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'signals_feed'
                    ? 'bg-[#111114] text-[#FAF8F4] shadow-[0_4px_12px_-4px_rgba(17,17,20,0.4)]'
                    : 'text-[#5C5750] hover:text-[#111114]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    viewMode === 'signals_feed' ? 'bg-[#3DD29D]' : 'bg-[#14533C]'
                  }`}
                />
                <span>Signals Feed</span>
                <span
                  className={`inline-flex min-w-[20px] items-center justify-center rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    viewMode === 'signals_feed'
                      ? 'bg-white/12 text-[#E6CA8A]'
                      : 'bg-[#E7E0D2] text-[#5C5750]'
                  }`}
                >
                  {allLiveSignals.length}
                </span>
              </button>
            </div>

            {/* Accounts Sub-Tabs (shown in Accounts view) */}
            {viewMode === 'accounts' ? (
              <div
                role="tablist"
                aria-label="Account views"
                className="flex items-center gap-1 overflow-x-auto no-scrollbar -mb-3"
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
                      className={`compact-pill relative inline-flex shrink-0 items-center gap-2 px-3 pb-3.5 pt-1.5 text-xs transition cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'font-semibold text-[#111114]'
                          : 'font-medium text-[#666057] hover:text-[#111114]'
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
            ) : (
              <div className="hidden sm:flex items-center gap-2 text-xs text-[#5C5750]">
                <Radio className="h-3.5 w-3.5 text-[#14533C]" />
                <span>
                  Live chronological buying signals across{' '}
                  <strong className="font-semibold text-[#111114]">{accounts.length}</strong>{' '}
                  tracked accounts
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end">
            {/* Mobile/Tablet Search */}
            <div className="relative flex-1 sm:w-52 md:hidden">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#787168]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={viewMode === 'signals_feed' ? 'Search signals...' : 'Search accounts...'}
                className="h-9 w-full rounded-xl border border-[#DFD8CC] bg-white/85 pl-8 pr-2.5 text-xs text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]"
              />
            </div>

            <button
              type="button"
              onClick={openResearchModal}
              className="btn-claret inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 text-[#E6CA8A]" />
              Research Account
            </button>
          </div>
        </div>

        {/* Bottom Filter & Leaderboard Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 bg-white/25">
          {/* Left: Territory + Recency Window Pills */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-2 text-[#5C5750]">
              <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#787168]">
                Territory
              </span>
              <select
                aria-label="Filter accounts by region"
                value={selectedRegionFilter}
                onChange={(e) => setSelectedRegionFilter(e.target.value)}
                className="rounded-xl border border-[#DDD4C4] bg-white/85 px-3 py-1.5 text-xs font-semibold text-[#111114] outline-none transition hover:border-[#C9A45C] focus:border-[#C9A45C] cursor-pointer"
              >
                <option value="all">All Regions ({accounts.length})</option>
                {availableRegionFilters.map((reg) => (
                  <option key={reg} value={reg}>
                    {reg}
                  </option>
                ))}
              </select>
            </label>

            <span className="hidden sm:inline-block h-4 w-px bg-[#DFD6C5]" aria-hidden="true" />

            {/* Recency Window Filter Pills (All / 30d / 90d / 180d) */}
            <div className="inline-flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#787168]">
                Window
              </span>
              <div
                role="group"
                aria-label="Signal recency window"
                className="inline-flex items-center rounded-xl border border-[#DFD5C3] bg-[#F5F0E6]/85 p-0.5"
              >
                {RECENCY_OPTIONS.map((opt) => {
                  const isActive = recencyWindow === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setRecencyWindow(opt.value)}
                      className={`compact-pill rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition cursor-pointer tabular-nums ${
                        isActive
                          ? 'bg-[#111114] text-[#E6CA8A] shadow-xs'
                          : 'text-[#5C5750] hover:text-[#111114]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Sort Toggle (Accounts view) OR Live Feed Counter + Reminder Pill */}
          <div className="flex flex-wrap items-center gap-2.5">
            {viewMode === 'accounts' ? (
              <>
                <div className="inline-flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#787168]">
                    <ArrowUpDown className="h-3 w-3 text-[#8F6B29]" />
                    Sort
                  </span>
                  <div
                    role="group"
                    aria-label="Sort accounts"
                    className="inline-flex items-center rounded-xl border border-[#DFD5C3] bg-[#F5F0E6]/85 p-0.5"
                  >
                    {SORT_OPTIONS.map((opt) => {
                      const isActive = sortMode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => setSortMode(opt.value)}
                          className={`compact-pill rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition cursor-pointer whitespace-nowrap ${
                            isActive
                              ? 'bg-white text-[#111114] shadow-[0_1px_4px_rgba(17,17,20,0.08)] ring-1 ring-[#C9A45C]/35'
                              : 'text-[#5C5750] hover:text-[#111114]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Compact Actionable Reminder Pill */}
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
                  className={`compact-pill hidden xl:inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                    hasUrgentActions
                      ? 'border-[#C9A45C]/45 bg-[#FCF5E6]/90 text-[#6F521B] hover:border-[#C9A45C]'
                      : 'border-[#14533C]/25 bg-[#EAF4EF]/90 text-[#14533C] hover:border-[#14533C]/45'
                  }`}
                >
                  <Clock
                    className={`h-3 w-3 shrink-0 ${
                      hasUrgentActions ? 'text-[#9A742B]' : 'text-[#14533C]'
                    }`}
                  />
                  <span>
                    {hasUrgentActions ? (
                      <>
                        <strong className="font-semibold text-[#111114]">{focusCounts.debriefs}</strong>{' '}
                        {focusCounts.debriefs === 1 ? 'debrief' : 'debriefs'} ·{' '}
                        <strong className="font-semibold text-[#111114]">
                          {portfolioRollup.totalPendingCrm}
                        </strong>{' '}
                        CRM
                      </>
                    ) : (
                      <>
                        <strong className="font-semibold">{focusCounts.approachNow}</strong> ready to act
                      </>
                    )}
                  </span>
                </button>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="rounded-full border border-[#DFD5C3] bg-white/80 px-3 py-1 text-[11.5px] font-medium text-[#5C5750] tabular-nums">
                  <strong className="font-semibold text-[#111114]">
                    {visibleFeedSignals.length}
                  </strong>{' '}
                  {visibleFeedSignals.length === 1 ? 'signal' : 'signals'} across{' '}
                  <strong className="font-semibold text-[#111114]">
                    {visibleFeedAccountCount}
                  </strong>{' '}
                  {visibleFeedAccountCount === 1 ? 'account' : 'accounts'}
                </span>
                {(selectedRegionFilter !== 'all' ||
                  recencyWindow !== 'all' ||
                  feedCategoryFilter !== 'all' ||
                  searchQuery.trim() !== '') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRegionFilter('all');
                      setRecencyWindow('all');
                      setFeedCategoryFilter('all');
                      setSearchQuery('');
                    }}
                    className="compact-pill rounded-lg border border-[#C9A45C]/40 bg-[#FBF4E4] px-2.5 py-1 text-[11px] font-semibold text-[#7D5E22] hover:bg-[#F5E9CE] cursor-pointer"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {viewMode === 'accounts' ? (
        /* ============================================================
            CLEAN, AIRY 3-COLUMN FROSTED GLASS ACCOUNTS GRID
            Account · Timing & Why Now (Signals) · Actions (Act Now & Open Brief)
        ============================================================ */
        <section className="gong-glass-sheet overflow-hidden rounded-2xl">
          {/* Desktop Airy 3-Column Header */}
          <div className="desktop-only-view hidden md:grid grid-cols-[minmax(0,1.15fr)_minmax(0,1.55fr)_296px] items-stretch border-b border-[#D5C9B4] divide-x divide-[#DFD5C2]">
            <div className="flex items-center justify-between bg-white/30 px-6 py-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#5C5750]">
                Account
              </span>
              <span className="text-[11px] font-medium text-[#787168] tabular-nums">
                {visibleAccounts.length} shown
              </span>
            </div>
            <div className="flex items-center justify-between bg-white/30 px-6 py-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#5C5750]">
                Timing &amp; Why Now (Signals)
              </span>
              <span className="text-[11px] font-semibold text-[#14533C] tabular-nums">
                {visibleRollup.actNowCount} act now
              </span>
            </div>
            <div className="gong-rollup-header flex items-center justify-center px-4 py-3 text-center">
              <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#7D5E22]">
                Actions
              </span>
            </div>
          </div>

          {/* Account Rows */}
          {visibleAccounts.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="font-display text-base font-semibold text-[#18171B]">
                No accounts match this view.
              </p>
              <p className="mt-1.5 text-xs text-[#736C63]">
                Try expanding the recency window, switching tabs, changing the territory filter, or clearing your search query.
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('all');
                  setSelectedRegionFilter('all');
                  setRecencyWindow('all');
                  setSearchQuery('');
                }}
                className="btn-parchment mt-4 rounded-xl px-4 py-2 text-xs font-semibold text-[#111114] cursor-pointer"
              >
                Show All Accounts
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#D5C9B4]">
              {visibleAccounts.map(
                ({
                  acc,
                  progress,
                  signalScore,
                  safeSignals,
                  primarySignal,
                  signals30dCount,
                  categorySignals,
                }) => {
                  const isParked = acc.timingVerdict === 'Leave until';
                  const isApproach = isApproachNowVerdict(acc.timingVerdict);
                  const isExpanded = Boolean(expandedCardIds[acc.id]);
                  const isSelected = selectedAccountId === acc.id;
                  const parsedMeeting = parseMeetingDate(acc.meetingDate);
                  const ctaClass = getCtaVariantClass(progress, isParked);
                  const headlineText = stripHighlightMarkup(
                    primarySignal?.title || acc.brief.sixtySecondCard.whyNow
                  );
                  const latestDateLabel = primarySignal
                    ? formatSignalDateCompact(primarySignal.publishedDate)
                    : '';

                  return (
                    <div
                      key={acc.id}
                      onMouseEnter={() => onSelectAccount?.(acc.id)}
                      onClick={() => {
                        onSelectAccount?.(acc.id);
                        onOpenDeal(acc.id, 1);
                      }}
                      className={`group cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#FCF8EE]/65' : 'bg-white/22 hover:bg-white/55'
                      } ${isParked ? 'opacity-75 hover:opacity-100' : ''}`}
                    >
                      {/* Desktop 3-Column Airy Frosted Row */}
                      <div className="desktop-only-view grid grid-cols-[minmax(0,1.15fr)_minmax(0,1.55fr)_296px] items-stretch divide-x divide-[#E2D8C6]">
                        {/* Col 1: Bold Account Identity */}
                        <div className="flex min-w-0 overflow-hidden items-center gap-3.5 px-6 py-5">
                          <AccountLogo
                            name={acc.name}
                            domain={acc.domain}
                            size="md"
                            muted={isParked}
                          />
                          <div className="min-w-0 flex-1 overflow-hidden">
                            <h3 className="font-display truncate text-[16.5px] font-semibold leading-snug tracking-[-0.015em] text-[#111114] group-hover:text-[#8F6B29] transition-colors">
                              {acc.name}
                            </h3>
                            <p className="mt-1 truncate text-xs text-[#5C5750]">
                              {resolveSafeHqCity(acc.hqCity, acc.region)}, {acc.region} · {acc.industry}
                            </p>
                            {parsedMeeting && (
                              <p
                                title={parsedMeeting.dateTimeLine}
                                className="mt-1.5 flex w-full min-w-0 max-w-full items-center gap-1.5 text-[11px] font-medium text-[#7D5E22]"
                              >
                                <Calendar className="h-3 w-3 shrink-0 text-[#9A742B]" />
                                <span className="min-w-0 flex-1 truncate">{parsedMeeting.dateTimeLine}</span>
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Col 2: Timing Posture + Signal Score + 30d Badge + Clickable Headline + Category Chips */}
                        <div className="flex min-w-0 overflow-hidden flex-col justify-center gap-2 px-6 py-4.5">
                          <div className="flex flex-wrap items-center gap-2">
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
                            {/* Per-row 30d signal count badge */}
                            {signals30dCount > 0 ? (
                              <span
                                title={`${signals30dCount} buying ${signals30dCount === 1 ? 'signal' : 'signals'} detected in the last 30 days`}
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#14533C]/25 bg-[#EAF4EF]/90 px-2.5 py-0.5 text-[11px] font-semibold text-[#14533C] tabular-nums"
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-[#14533C]" aria-hidden="true" />
                                {signals30dCount} {signals30dCount === 1 ? 'signal' : 'signals'} · 30d
                              </span>
                            ) : safeSignals.length > 0 ? (
                              <span
                                title={`${safeSignals.length} tracked public ${safeSignals.length === 1 ? 'signal' : 'signals'}`}
                                className="inline-flex shrink-0 items-center rounded-full border border-[#DFD8CC] bg-white/75 px-2.5 py-0.5 text-[11px] font-medium text-[#666057] tabular-nums"
                              >
                                {safeSignals.length} {safeSignals.length === 1 ? 'signal' : 'signals'}
                              </span>
                            ) : null}
                          </div>

                          {/* Clickable Signal Headline -> Opens Signal Detail Drawer */}
                          {primarySignal ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSignalDrawer(acc.id, primarySignal.id);
                              }}
                              title={headlineText}
                              className="group/sig flex w-full min-w-0 max-w-full items-center gap-1.5 overflow-hidden text-left cursor-pointer"
                            >
                              <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-snug text-[#18171B] transition-colors group-hover/sig:text-[#8F6B29] group-hover/sig:underline underline-offset-2">
                                {headlineText}
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#A89E90] opacity-70 transition group-hover/sig:translate-x-0.5 group-hover/sig:text-[#8F6B29] group-hover/sig:opacity-100" />
                            </button>
                          ) : (
                            <p className="min-w-0 truncate text-[13px] font-medium text-[#5C5750]">
                              {headlineText}
                            </p>
                          )}

                          {/* Clean Signal Category Chips + Latest Signal Date */}
                          {categorySignals.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {categorySignals.map(({ group, signal }) => (
                                <button
                                  key={`${acc.id}-${group}`}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openSignalDrawer(acc.id, signal.id);
                                  }}
                                  title={`Inspect ${SIGNAL_CATEGORY_LABELS[group]} signal: ${stripHighlightMarkup(signal.title)}`}
                                  className="compact-pill inline-flex items-center rounded-md border border-[#E2D9C8] bg-white/75 px-2 py-0.5 text-[10.5px] font-medium text-[#4A4640] transition hover:border-[#C9A45C]/65 hover:bg-[#FCF8EE] hover:text-[#111114] cursor-pointer"
                                >
                                  {SIGNAL_CATEGORY_LABELS[group]}
                                </button>
                              ))}
                              {latestDateLabel && (
                                <span className="ml-1 text-[11px] font-medium text-[#867E74]">
                                  · {latestDateLabel}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Col 3: Act Now + Open Brief */}
                        <div className="flex items-center justify-center gap-2 px-4 py-4.5">
                          <button
                            type="button"
                            title="Generate a tailored outreach message for this account"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectAccount?.(acc.id);
                              setOutreachAccountId(acc.id);
                            }}
                            className={`compact-pill inline-flex h-9 w-[98px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                              isApproach ? 'btn-champagne' : 'btn-parchment text-[#111114]'
                            }`}
                          >
                            <Send className="h-3 w-3 shrink-0" />
                            <span>Act Now</span>
                          </button>

                          <button
                            type="button"
                            title="Open 60-Sec Overview & Full Executive Brief"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectAccount?.(acc.id);
                              onOpenDeal(acc.id, 1);
                            }}
                            className={`${ctaClass} compact-pill inline-flex h-9 w-[124px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold cursor-pointer whitespace-nowrap`}
                          >
                            <span className="truncate">Open Brief</span>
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
                            className={`compact-pill inline-flex h-9 w-8 shrink-0 items-center justify-center rounded-xl border transition cursor-pointer ${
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
                      <div className="mobile-only-view space-y-3 px-4 py-4">
                        <div className="flex items-center gap-3">
                          <AccountLogo
                            name={acc.name}
                            domain={acc.domain}
                            size="sm"
                            muted={isParked}
                          />
                          <div className="min-w-0 flex-1">
                            <h3 className="font-display truncate text-[15.5px] font-semibold leading-tight text-[#111114]">
                              {acc.name}
                            </h3>
                            <p className="mt-0.5 truncate text-[11.5px] text-[#5C5750]">
                              {resolveSafeHqCity(acc.hqCity, acc.region)}, {acc.region}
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
                            className="compact-pill inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#DFD8CC] bg-white text-[#5C5750] cursor-pointer"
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
                          {signals30dCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10.5px] font-semibold text-[#14533C] tabular-nums">
                              {signals30dCount} · 30d
                            </span>
                          )}
                        </div>

                        {primarySignal && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openSignalDrawer(acc.id, primarySignal.id);
                            }}
                            className="block w-full text-left text-xs font-semibold text-[#18171B] line-clamp-2 hover:text-[#8F6B29] cursor-pointer"
                          >
                            {headlineText}
                          </button>
                        )}

                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectAccount?.(acc.id);
                              setOutreachAccountId(acc.id);
                            }}
                            className={`compact-pill inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer ${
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
                              onOpenDeal(acc.id, 1);
                            }}
                            className={`${ctaClass} compact-pill inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer`}
                          >
                            Open Brief
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {/* Optional Inline Expanded Signal & Notes Drawer */}
                      {isExpanded && (
                        <div className="px-4 pb-5 md:px-6">{renderExpandedDetails(acc)}</div>
                      )}
                    </div>
                  );
                }
              )}
            </div>
          )}
        </section>
      ) : (
        /* ============================================================
            GLOBAL LIVE SIGNALS FEED VIEW (SALESMOTION-STYLE CHRONOLOGICAL STREAM)
        ============================================================ */
        <section className="space-y-4">
          {/* Signal Category Filter Pills */}
          <div className="flex flex-wrap items-center gap-2 px-0.5">
            <button
              type="button"
              onClick={() => setFeedCategoryFilter('all')}
              className={`compact-pill inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                feedCategoryFilter === 'all'
                  ? 'border-[#111114] bg-[#111114] text-[#FAF8F4] shadow-xs'
                  : 'border-[#DFD5C3] bg-white/75 text-[#5C5750] hover:border-[#C9A45C]/60 hover:text-[#111114]'
              }`}
            >
              <span>All Categories</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-bold tabular-nums ${
                  feedCategoryFilter === 'all'
                    ? 'bg-white/15 text-[#E6CA8A]'
                    : 'bg-[#ECE6DA] text-[#5C5750]'
                }`}
              >
                {feedSignalsBeforeCategory.length}
              </span>
            </button>

            {SIGNAL_CATEGORY_ORDER.filter((grp) => feedCategoryCounts[grp] > 0 || feedCategoryFilter === grp).map(
              (grp) => {
                const isActive = feedCategoryFilter === grp;
                const count = feedCategoryCounts[grp] || 0;
                return (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setFeedCategoryFilter(grp)}
                    className={`compact-pill inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      isActive
                        ? 'border-[#C9A45C] bg-[#FBF4E4] text-[#111114] shadow-xs ring-1 ring-[#C9A45C]/30'
                        : 'border-[#DFD5C3] bg-white/75 text-[#5C5750] hover:border-[#C9A45C]/60 hover:text-[#111114]'
                    }`}
                  >
                    <span>{SIGNAL_CATEGORY_LABELS[grp]}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-bold tabular-nums ${
                        isActive ? 'bg-[#111114] text-[#E6CA8A]' : 'bg-[#ECE6DA] text-[#5C5750]'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              }
            )}
          </div>

          {/* Chronological Signals Stream */}
          {visibleFeedSignals.length === 0 ? (
            <div className="gong-glass-sheet rounded-2xl px-6 py-14 text-center">
              <p className="font-display text-base font-semibold text-[#18171B]">
                No buying signals match these filters.
              </p>
              <p className="mt-1.5 text-xs text-[#736C63]">
                Try expanding the time window to 90d or 180d, switching categories, or clearing your search.
              </p>
              <button
                type="button"
                onClick={() => {
                  setRecencyWindow('all');
                  setFeedCategoryFilter('all');
                  setSelectedRegionFilter('all');
                  setSearchQuery('');
                }}
                className="btn-parchment mt-4 rounded-xl px-4 py-2 text-xs font-semibold text-[#111114] cursor-pointer"
              >
                Show All Signals
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              {renderedFeedSignals.map(({ acc, signal, signalScore, ageDays }, idx) => {
                const isApproach = isApproachNowVerdict(acc.timingVerdict);
                const isRecent30 = ageDays !== null && ageDays <= 30;
                const cleanTitle = stripHighlightMarkup(signal.title);
                const cleanSummary = stripHighlightMarkup(signal.summary);

                return (
                  <article
                    key={`${acc.id}-${signal.id}-${idx}`}
                    onClick={() => openSignalDrawer(acc.id, signal.id)}
                    className="signal-feed-card group cursor-pointer rounded-2xl p-5 sm:p-6"
                  >
                    {/* Feed Card Header: Account Identity + Date Badge */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <AccountLogo
                          name={acc.name}
                          domain={acc.domain}
                          size="sm"
                          muted={acc.timingVerdict === 'Leave until'}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectAccount?.(acc.id);
                                onOpenDeal(acc.id, 1);
                              }}
                              className="font-display truncate text-[15.5px] font-semibold text-[#111114] hover:text-[#8F6B29] transition-colors cursor-pointer"
                            >
                              {acc.name}
                            </button>
                            <SignalScoreBadge
                              signalScore={signalScore}
                              compact
                              onClick={(e) => {
                                e.stopPropagation();
                                setSignalModalAccountId(acc.id);
                              }}
                            />
                          </div>
                          <p className="mt-0.5 truncate text-[11.5px] text-[#666057]">
                            {resolveSafeHqCity(acc.hqCity, acc.region)}, {acc.region} · {acc.industry}
                          </p>
                        </div>
                      </div>

                      {/* Date & Recency Badge */}
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2D9C8] bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#18171B] tabular-nums">
                          <Calendar className="h-3 w-3 text-[#8F6B29]" />
                          {formatSignalDateBadge(signal.publishedDate)}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-lg border px-2 py-1 text-[11px] font-semibold tabular-nums ${
                            isRecent30
                              ? 'border-[#14533C]/28 bg-[#EAF4EF] text-[#14533C]'
                              : 'border-[#E2D9C8] bg-[#F5F1E9] text-[#5C5750]'
                          }`}
                        >
                          {formatRelativeAge(ageDays)}
                        </span>
                      </div>
                    </div>

                    {/* Signal Badges + Headline + Summary Preview */}
                    <div className="mt-4 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CatalogueBadge catalogueId={signal.catalogueId} />
                        <ClaimBadge label={signal.label} />
                        {signal.sourceType && <SourceTypeBadge sourceType={signal.sourceType} />}
                        {signal.sourceName && (
                          <span className="text-[11.5px] font-medium text-[#787168]">
                            · {signal.sourceName}
                          </span>
                        )}
                      </div>

                      <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.015em] text-[#111114] group-hover:text-[#8F6B29] transition-colors">
                        {cleanTitle}
                      </h3>

                      <p className="line-clamp-2 text-[13.5px] leading-relaxed text-[#524D46]">
                        {cleanSummary}
                      </p>
                    </div>

                    {/* Footer Action Bar: 1-Click Inspect + Act Now + Open Brief */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#EAE2D2]/85 pt-3.5">
                      <div className="flex items-center gap-2 text-[11.5px] text-[#666057]">
                        <TimingBadge
                          verdict={acc.timingVerdict}
                          leaveLabel={acc.leaveUntilLabel}
                          hasSource={Boolean(acc.installedBaseTiming)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setTimingAccountId(acc.id);
                          }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openSignalDrawer(acc.id, signal.id);
                          }}
                          className="btn-parchment compact-pill inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#111114] cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5 text-[#8F6B29]" />
                          Inspect
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectAccount?.(acc.id);
                            setOutreachAccountId(acc.id);
                          }}
                          className={`compact-pill inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold cursor-pointer ${
                            isApproach ? 'btn-champagne' : 'btn-parchment text-[#111114]'
                          }`}
                        >
                          <Send className="h-3 w-3" />
                          Act Now
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectAccount?.(acc.id);
                            onOpenDeal(acc.id, 1);
                          }}
                          className="btn-claret compact-pill inline-flex h-8 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold cursor-pointer"
                        >
                          Open Brief
                          <ArrowRight className="h-3 w-3 text-[#E6CA8A]" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}

              {visibleFeedSignals.length > feedVisibleCount && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2 pb-4">
                  <button
                    type="button"
                    onClick={() => setFeedVisibleCount((c) => c + 25)}
                    className="btn-parchment compact-pill inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-[#111114] cursor-pointer"
                  >
                    <span>
                      Load 25 more signals (showing {renderedFeedSignals.length} of{' '}
                      {visibleFeedSignals.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedVisibleCount(visibleFeedSignals.length)}
                    className="compact-pill rounded-xl border border-[#DFD5C3] bg-white/80 px-3.5 py-2 text-xs font-medium text-[#5C5750] hover:border-[#C9A45C] hover:text-[#111114] cursor-pointer"
                  >
                    Show all {visibleFeedSignals.length}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ============================================================
          SIGNAL DETAIL SLIDE-OVER DRAWER
      ============================================================ */}
      <SignalDetailDrawer
        open={Boolean(drawerEntry)}
        account={drawerEntry?.account || null}
        signal={drawerEntry?.signal || null}
        signalScore={drawerEntry?.signalScore || null}
        referenceNowMs={referenceNowMs}
        onClose={() => setDrawerSignalRef(null)}
        onSelectSignal={(nextSig) => {
          if (drawerEntry) {
            setDrawerSignalRef({ accountId: drawerEntry.account.id, signalId: nextSig.id });
          }
        }}
        onActNow={(accountId) => {
          onSelectAccount?.(accountId);
          setOutreachAccountId(accountId);
        }}
        onOpenBrief={(accountId) => {
          onSelectAccount?.(accountId);
          onOpenDeal(accountId, 1);
        }}
        onInspectTiming={(accountId) => {
          setDrawerSignalRef(null);
          setTimingAccountId(accountId);
        }}
        onInspectScore={(accountId) => {
          setDrawerSignalRef(null);
          setSignalModalAccountId(accountId);
        }}
      />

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
            ? 'Step 1 of 2 · Account basics (public primary sources only).'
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
                      placeholder="e.g. Thu 14:00 · Confirm scope & technical next steps"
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
                    {loading && loadingTrigger === 'skip' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {loading && loadingTrigger === 'skip'
                      ? researchStage === 'synthesis'
                        ? 'Analyzing Brief...'
                        : 'Deep Searching...'
                      : 'Skip & Generate Brief'}
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {loading && loadingTrigger === 'full' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-[#E6CA8A]" />
                    )}
                    {loading && loadingTrigger === 'full'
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
