import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  ArrowUpRight,
  Filter,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  MessageSquarePlus,
  Minus,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { AccountRecord, RepContextIntake, SellerProfile, SignalItem } from '../../types/whyline';
import {
  AccountLogo,
  CatalogueBadge,
  ClaimBadge,
  GlassModal,
  LiquidGlassTrack,
  SourceTypeBadge,
  TimingBadge,
} from '../shared/UiPrimitives';
import { OutreachMessageModal } from '../shared/OutreachMessageModal';
import { SignalScoreBadge, SignalScoreModal } from '../shared/SignalScoreBadge';
import { isApproachNowVerdict } from '../../services/frameworkMapper';
import { computeAccountSignalScore } from '../../utils/signalScoring';
import { formatAccountPlace } from '../../utils/accountNormalization';
import { isUsableAccountSignal } from '../../utils/accountSignals';
import { buildAccountDoNotRaiseMatcher } from '../../utils/doNotRaise';
import { displaySignalSummary, displaySignalTitle, isGenericCompanyStatement, isPlaceholderSignalTitle } from '../../utils/signalHygiene';
import {
  applyLiveBriefToAccount,
  createNewAccountFromExa,
  extractScheduledMeetingDate,
} from '../../services/dealIntelligence/briefBuilder';
import {
  ApiConnectionsConfig,
  BriefPipelineStage,
  BriefProgressMeta,
  generateLiveBriefV12,
  hasLiveExa,
  hasLiveLlm,
  refreshAccountInsightsLive,
} from '../../services/liveApiClient';
import { computeDealProgress, DealProgress, DealStageNumber, getDebriefStatus } from '../../utils/dealProgress';
import { getCatalogueItem } from '../../data/signalCatalogue';
import { resolveSafeHqCity } from './AccountFastFactsStrip';
import {
  isBoilerplateSignal,
  isGeoMismatchSignal,
  ResolvedSignalDate,
  resolveSignalEventDate,
  sanitizeSignalText,
  SignalDetailDrawer,
} from './SignalDetailDrawer';

export type AePortfolioTab = 'all' | 'approach_now' | 'meetings' | 'debriefs' | 'pending_crm';
type DashboardViewMode = 'accounts' | 'signals_feed';
type RecencyWindow = 'all' | '30d' | '90d' | '180d';
type AccountSortMode = 'signal_score' | 'recent' | 'alpha';
type FeedSignalCategory =
  | 'leadership'
  | 'financial'
  | 'digital_ai'
  | 'partnerships_tenders'
  | 'regulatory'
  | 'hiring'
  | 'strategy'
  | 'seller';
type SignalCategoryFilter = 'all' | FeedSignalCategory;

interface AeAccountsStepProps {
  accounts: AccountRecord[];
  selectedAccountId?: string;
  onSelectAccount?: (accountId: string) => void;
  sellerProfile: SellerProfile;
  firstName?: string;
  researchButtonRef?: React.Ref<HTMLButtonElement>;
  openResearchTrigger?: number;
  viewMode?: DashboardViewMode;
  onChangeViewMode?: (mode: DashboardViewMode) => void;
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
  onDeleteAccounts?: (ids: string[]) => void;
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

function hasRealMeetingDate(meetingDate?: string): boolean {
  return Boolean(extractScheduledMeetingDate(meetingDate));
}

function parseMeetingDate(meetingDate?: string): ParsedMeeting | null {
  if (!hasRealMeetingDate(meetingDate) || !meetingDate) return null;
  const venueMatch = meetingDate.match(/\(([^)]+)\)/);
  const venueLine = venueMatch ? venueMatch[1].trim() : '';
  const dateTimeLine = meetingDate.replace(/\s*\([^)]*\)\s*/, '').trim();
  return {
    dateTimeLine,
    venueLine,
  };
}

function extractApproachStrategy(verdict: AccountRecord['timingVerdict']): string | null {
  if (verdict === 'Approach now: sit alongside') return 'sit alongside';
  if (verdict === 'Approach now: replace') return 'replace';
  if (verdict === 'Approach now: tender open') return 'tender open';
  return null;
}

const MEETING_GOAL_SUGGESTIONS = [
  'First discovery & pain validation',
  'Executive intro & POV alignment',
  'Technical / security deep-dive',
  'Pre-outreach account research',
] as const;

const COMMON_INDUSTRY_SUGGESTIONS = [
  'Banking & Financial Services',
  'Energy & Utilities',
  'Telecommunications',
  'Professional Services & Consulting',
  'Healthcare & Life Sciences',
  'Government & Public Sector',
  'Real Estate & Construction',
  'Retail & Consumer',
  'Aviation & Logistics',
  'Technology & Software',
  'Education & Higher Ed',
] as const;

function detectRegionFromDomain(rawDomain: string): string | null {
  const cleaned = rawDomain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[/?#].*$/, '');
  if (!cleaned || !cleaned.includes('.')) return null;
  if (/\.sa$/.test(cleaned)) return 'Saudi Arabia (KSA)';
  if (/\.ae$/.test(cleaned)) return 'UAE';
  if (/\.qa$/.test(cleaned)) return 'Qatar';
  if (/\.bh$/.test(cleaned)) return 'Bahrain';
  if (/\.kw$/.test(cleaned)) return 'Kuwait';
  if (/\.om$/.test(cleaned)) return 'Oman';
  if (/\.(?:co\.uk|org\.uk|gov\.uk|ac\.uk|uk)$/.test(cleaned)) return 'United Kingdom';
  if (/\.(?:de|fr|nl|es|it|se|ch|ie|be|at|pl|eu)$/.test(cleaned)) return 'Europe';
  if (/\.us$/.test(cleaned)) return 'United States';
  return null;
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

const FEED_CATEGORY_LABELS: Record<FeedSignalCategory, string> = {
  leadership: 'Leadership',
  financial: 'Financial / Earnings',
  digital_ai: 'Digital & AI',
  partnerships_tenders: 'Partnerships & Tenders',
  regulatory: 'Regulatory',
  hiring: 'Hiring',
  strategy: 'Strategy',
  seller: 'Field Note',
};

const FEED_CATEGORY_ORDER: FeedSignalCategory[] = [
  'leadership',
  'financial',
  'digital_ai',
  'partnerships_tenders',
  'regulatory',
  'hiring',
  'strategy',
  'seller',
];

const CATEGORY_CLASSIFIERS: Array<{
  id: Exclude<FeedSignalCategory, 'strategy' | 'seller'>;
  pattern: RegExp;
}> = [
  {
    id: 'hiring',
    pattern:
      /\b(?:hiring|job\s+opening|open\s+roles?|vacanc(?:y|ies)|recruit(?:ing|ment)|talent\s+acquisition|careers\s+at|seeking\s+a\b|headcount\s+(?:growth|expansion)|building\s+out\s+(?:a|its)\s+team|expanding\s+(?:its|the)\s+(?:engineering|security|cloud|ai|data)\s+team|join\s+our\s+team|now\s+hiring)\b/i,
  },
  {
    id: 'leadership',
    pattern:
      /\b(?:appoints?|appointed|welcomes?\s+[A-Z][\w'.-]+\s+[A-Z][\w'.-]+\s+as\b|welcomed\s+[A-Z][\w'.-]+\s+[A-Z][\w'.-]+\s+as\b|names?\s+(?:new\s+)?(?:ceo|cfo|cio|ciso|cto|cdo|coo|cro|chief|head|president|chairman|managing\s+partner|director)|named\s+(?:as\s+)?(?:ceo|cfo|cio|ciso|cto|cdo|coo|cro|chief|head|managing\s+partner)|joins?\s+as|steps?\s+down|succeeds?|new\s+(?:ceo|cfo|cio|ciso|cto|cdo|coo|cro|chief|head\s+of|vp\s+of|managing\s+partner|chairman)|executive\s+(?:committee|reshuffle|leadership|appointment)|board\s+(?:appointment|member|shakeup)|promoted\s+to\s+(?:chief|vp|head|partner))\b/i,
  },
  {
    id: 'regulatory',
    pattern:
      /\b(?:regulat(?:ory|or|ion|ions)|compliance|cbuae|sama\b|nca\b|pdpl|adgm|difc|qcb|cma\b|zatca|iso\s*27001|soc\s*2|gdpr|central\s+bank|mandate|circular|data\s+residency|sovereign\s+data|audit\s+requirement|licensing|licensed\s+by|supervisory|governance\s+framework|fine[sd]?|penalt(?:y|ies))\b/i,
  },
  {
    id: 'partnerships_tenders',
    pattern:
      /\b(?:rfp\b|rfi\b|tender|procurement|contract\s+award|awarded\s+(?:a\s+)?contract|selected\s+(?:to|as|by)|partners?\s+with|partnership|strategic\s+alliance|\bmou\b|memorandum\s+of\s+understanding|joint\s+venture|signs?\s+(?:agreement|deal|contract|pact)|vendor\s+selection|collaborat(?:es?|ion)\s+with|teaming\s+with|multi-year\s+(?:deal|agreement|contract)|replace(?:s|ment)?\s+legacy)\b/i,
  },
  {
    id: 'financial',
    pattern:
      /\b(?:revenue|net\s+profit|net\s+income|earnings|ebitda|profit\s+(?:rises?|jumps?|grows?|surges?|drops?|falls?)|fy\s*20\d{2}|q[1-4]\s*(?:20\d{2}|results|earnings)|h[12]\s*(?:20\d{2}|results)|annual\s+(?:results|report)|financial\s+(?:results|performance|statements)|quarterly\s+results|dividend|ipo\b|sukuk|bond\s+issu|capital\s+raise|funding\s+round|series\s+[a-d]\b|capex|m&a\b|acquir(?:es?|ed|ing)|acquisition|merger|stake\s+in|valuation|10-k|10-q|8-k|(?:\$|aed|sar|qar|usd|gbp|eur)\s*\d+(?:\.\d+)?\s*(?:m|b|mn|bn|million|billion))\b/i,
  },
  {
    id: 'digital_ai',
    pattern:
      /\b(?:ai\b|artificial\s+intelligence|genai|generative\s+ai|llm\b|agentic|machine\s+learning|cloud\s+(?:migration|transformation|platform|adoption|native)|sovereign\s+cloud|\baws\b|microsoft\s+azure|google\s+cloud|sap\s+s\/4hana|oracle\s+cloud|salesforce|servicenow|erp\b|crm\b|cybersecurity|zero[\s-]trust|data\s+platform|analytics\s+platform|automation|digital\s+transformation|core\s+banking|moderni[sz]ation|tech\s+stack|app\s+launch|platform\s+launch)\b/i,
  },
];

function classifySignalCategory(signal: SignalItem): FeedSignalCategory {
  if (signal.origin === 'seller_note' || String(signal.group || '').toLowerCase() === 'seller') {
    return 'seller';
  }
  if (
    signal.sourceType === 'Job advert' ||
    signal.catalogueId === 'P3' ||
    signal.catalogueId === 'X3' ||
    signal.catalogueId === 'X4'
  ) {
    return 'hiring';
  }

  const cleanTitle = displaySignalTitle(signal.title, signal.summary);
  const cleanSummary = displaySignalSummary(signal.summary, signal.title);

  let bestCat: FeedSignalCategory | null = null;
  let bestScore = 0;

  for (const { id, pattern } of CATEGORY_CLASSIFIERS) {
    const titleMatches = (cleanTitle.match(new RegExp(pattern.source, 'gi')) || []).length;
    const summaryMatches = (cleanSummary.match(new RegExp(pattern.source, 'gi')) || []).length;
    const score = titleMatches * 3 + summaryMatches;
    if (score > bestScore) {
      bestScore = score;
      bestCat = id;
    }
  }

  if (bestCat && bestScore > 0) return bestCat;

  // Fallback to explicit non-strategy signal metadata if content keywords didn't match
  const rawGroup = String(signal.group || '').toLowerCase().trim();
  const cat = getCatalogueItem(signal.catalogueId);
  const hint = rawGroup || cat?.group || '';
  if (hint === 'people' || hint === 'person' || hint === 'leadership' || hint === 'exec') {
    return 'leadership';
  }
  if (hint === 'money' || hint === 'financial' || hint === 'earnings' || hint === 'revenue') {
    return 'financial';
  }
  if (hint === 'tenders' || hint === 'buying' || hint === 'tender' || hint === 'procurement') {
    return 'partnerships_tenders';
  }
  if (hint === 'rules' || hint === 'regulatory' || hint === 'compliance' || hint === 'risk') {
    return 'regulatory';
  }
  if (hint === 'hiring') return 'hiring';
  if (hint === 'tech') return 'digital_ai';
  return 'strategy';
}

const CATEGORY_INTENT_WEIGHT: Record<FeedSignalCategory, number> = {
  partnerships_tenders: 28,
  leadership: 26,
  seller: 25,
  digital_ai: 24,
  regulatory: 22,
  financial: 20,
  hiring: 18,
  strategy: 12,
};

function computeSignalRelevanceScore(
  acc: AccountRecord,
  sig: SignalItem,
  category: FeedSignalCategory,
  eventDate: ResolvedSignalDate
): number {
  let score = CATEGORY_INTENT_WEIGHT[category] ?? 12;

  // Recency points (dated & fresh signals rise to the top; undated sink)
  if (eventDate.hasDate && eventDate.ageDays !== null) {
    if (eventDate.ageDays <= 14) score += 40;
    else if (eventDate.ageDays <= 30) score += 34;
    else if (eventDate.ageDays <= 90) score += 26;
    else if (eventDate.ageDays <= 180) score += 18;
    else if (eventDate.ageDays <= 365) score += 10;
    else score += 3;
  }

  // Source credibility & claim label
  switch (sig.sourceType) {
    case 'Official / Registry':
    case 'Company release':
      score += 14;
      break;
    case 'Rep context':
      score += 12;
      break;
    case 'Major news':
    case 'Job advert':
      score += 11;
      break;
    case 'Industry data':
      score += 8;
      break;
    case 'Blog / Opinion':
      score += 4;
      break;
    default:
      score += 6;
  }

  if (sig.label === 'Known') score += 6;
  else if (sig.label === 'Seller says') score += 5;
  else if (sig.label === 'Assumed') score += 3;
  else if (sig.label === 'Hypothesis') score += 1;

  // Entity & local specificity bonus
  const cleanTitle = sanitizeSignalText(sig.title).toLowerCase();
  const cleanSummary = sanitizeSignalText(sig.summary).toLowerCase();
  const coreName = acc.name
    .toLowerCase()
    .replace(/\b(?:group|bank|holding|holdings|company|corp|corporation|inc|ltd|llc|plc|sa|ksa|uae)\b/g, '')
    .trim();
  if (coreName.length >= 3 && cleanTitle.includes(coreName)) {
    score += 8;
  }
  const regionToken = (acc.region || '').toLowerCase().split(/[\s(]+/)[0];
  const cityToken = (acc.hqCity || '').toLowerCase().trim();
  if (
    (regionToken.length >= 3 && (cleanTitle.includes(regionToken) || cleanSummary.includes(regionToken))) ||
    (cityToken.length >= 3 && (cleanTitle.includes(cityToken) || cleanSummary.includes(cityToken)))
  ) {
    score += 10;
  }

  // Substance bonus when summary adds detail beyond title
  if (cleanSummary.length >= 40 && cleanSummary !== cleanTitle) {
    score += 4;
  }

  return score;
}

function parseIsoTimestampSafe(publishedDate?: string): number | null {
  const raw = String(publishedDate || '').trim();
  const match = raw.match(/\d{4}-\d{2}-\d{2}/);
  if (!match) return null;
  const ts = Date.parse(`${match[0]}T00:00:00Z`);
  if (Number.isNaN(ts)) return null;
  // Guard against future horizon dates inflating reference clock
  if (ts > Date.now() + 365 * 86_400_000) return null;
  return ts;
}

function getCtaVariantClass(progress: DealProgress): string {
  return progress.nextAction.label === 'View Deal' ? 'btn-champagne' : 'btn-claret';
}

export function AeAccountsStep({
  accounts,
  selectedAccountId,
  onSelectAccount,
  sellerProfile,
  firstName,
  researchButtonRef,
  openResearchTrigger = 0,
  viewMode: controlledViewMode,
  onChangeViewMode,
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
  onDeleteAccounts,
}: AeAccountsStepProps) {
  const [localTab, setLocalTab] = useState<AePortfolioTab>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedRegionFilter, setSelectedRegionFilter] = useState<string>('all');
  const [localViewMode, setLocalViewMode] = useState<DashboardViewMode>('accounts');
  const viewMode = controlledViewMode ?? localViewMode;
  const setViewMode = (mode: DashboardViewMode) => {
    setLocalViewMode(mode);
    onChangeViewMode?.(mode);
  };
  const [recencyWindow, setRecencyWindow] = useState<RecencyWindow>('all');
  const [sortMode, setSortMode] = useState<AccountSortMode>('signal_score');
  const [feedCategoryFilter, setFeedCategoryFilter] = useState<SignalCategoryFilter>('all');
  const [feedVisibleCount, setFeedVisibleCount] = useState<number>(25);
  const [showAllFeedSignals, setShowAllFeedSignals] = useState<boolean>(false);
  const [drawerSignalRef, setDrawerSignalRef] = useState<{ accountId: string; signalId: string } | null>(null);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const lastResearchTriggerRef = useRef<number>(openResearchTrigger);
  const [currentHour, setCurrentHour] = useState<number>(() => new Date().getHours());

  useEffect(() => {
    if (!filterMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(event.target as Node)) {
        setFilterMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFilterMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [filterMenuOpen]);

  useEffect(() => {
    const syncHour = () => setCurrentHour(new Date().getHours());
    const intervalId = window.setInterval(syncHour, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncHour();
    };
    window.addEventListener('focus', syncHour);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncHour);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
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
  const [industry, setIndustry] = useState('');
  const [region, setRegion] = useState('');
  const [regionAutoDetected, setRegionAutoDetected] = useState(false);
  const [regionManuallySet, setRegionManuallySet] = useState(false);
  const [persona, setPersona] = useState(defaultPersona);

  // E2 Pre-Research Rep Context Intake (Step 2 — meeting goal required, other fields optional)
  const [intakeAttendees, setIntakeAttendees] = useState('');
  const [intakeBuyerStage, setIntakeBuyerStage] = useState<RepContextIntake['buyerStage']>('new_entrant');
  const [intakeDealType, setIntakeDealType] = useState<RepContextIntake['dealType']>('new_business');
  const [intakeStageTouched, setIntakeStageTouched] = useState(false);
  const [intakeDealTypeTouched, setIntakeDealTypeTouched] = useState(false);
  const [intakeRepKnown, setIntakeRepKnown] = useState('');
  const [intakeMeetingGoal, setIntakeMeetingGoal] = useState('');
  const [intakeAvoidTopics, setIntakeAvoidTopics] = useState('');

  const [loading, setLoading] = useState(false);
  const [researchStage, setResearchStage] = useState<BriefPipelineStage | null>(null);
  const [researchProgressMeta, setResearchProgressMeta] = useState<BriefProgressMeta | null>(null);
  const [researchProgressText, setResearchProgressText] = useState<string>('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Multi-select checkboxes & dynamic bulk actions state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastClickedIndexRef = useRef<number | null>(null);
  const [bulkOp, setBulkOp] = useState<{
    type: 'regen' | 'refresh';
    current: number;
    total: number;
    accountName: string;
    stageLabel?: string;
  } | null>(null);
  const [bulkBanner, setBulkBanner] = useState<{
    tone: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  // Prune stale IDs whenever accounts list changes (e.g. after deletion or reset)
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(accounts.map((a) => a.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [accounts]);

  // Clear selection when leaving Accounts view (e.g. switching to Signal Feed)
  useEffect(() => {
    if (viewMode !== 'accounts') {
      setSelectedIds((prev) => (prev.size > 0 ? new Set() : prev));
      lastClickedIndexRef.current = null;
      setDeleteModalOpen(false);
    }
  }, [viewMode]);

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
        const ts = parseIsoTimestampSafe(sig.publishedDate);
        if (ts !== null && ts > latestTs) latestTs = ts;
      }
    }
    return latestTs;
  }, [accounts]);

  const enrichedAccounts = useMemo(() => {
    return accounts.map((acc) => {
      const doNotRaiseMatcher = buildAccountDoNotRaiseMatcher(acc, sellerProfile?.companyName);
      const rankedSignals = acc.signals
        .filter((s) => isUsableAccountSignal(acc, s, { matcher: doNotRaiseMatcher, referenceNowMs }))
        .map((sig) => {
          const eventDate = resolveSignalEventDate(
            sig.publishedDate,
            sig.title,
            sig.summary,
            referenceNowMs
          );
          const category = classifySignalCategory(sig);
          const relevanceScore = computeSignalRelevanceScore(acc, sig, category, eventDate);
          return { signal: sig, eventDate, category, relevanceScore };
        })
        .sort((a, b) => {
          if (a.eventDate.hasDate !== b.eventDate.hasDate) {
            return a.eventDate.hasDate ? -1 : 1;
          }
          const relDiff = b.relevanceScore - a.relevanceScore;
          if (relDiff !== 0) return relDiff;
          return (b.eventDate.timestamp ?? 0) - (a.eventDate.timestamp ?? 0);
        });

      const safeSignals = rankedSignals.map((r) => r.signal);

      let signals30dCount = 0;
      let signals90dCount = 0;
      let signals180dCount = 0;
      let latestSignalTs = 0;

      const seenCategories = new Set<FeedSignalCategory>();
      const categorySignals: Array<{ group: FeedSignalCategory; signal: SignalItem }> = [];

      for (const item of rankedSignals) {
        const ts = item.eventDate.timestamp ?? 0;
        if (ts > latestSignalTs) latestSignalTs = ts;
        if (item.eventDate.isRecent30d) signals30dCount += 1;
        if (item.eventDate.isRecent90d) signals90dCount += 1;
        if (item.eventDate.isRecent180d) signals180dCount += 1;
        if (!seenCategories.has(item.category) && categorySignals.length < 3) {
          seenCategories.add(item.category);
          categorySignals.push({ group: item.category, signal: item.signal });
        }
      }

      // Headline: the best-ranked source with a real headline (not a template placeholder)
      const isUsableHeadline = (s: SignalItem) =>
        !isPlaceholderSignalTitle(s.title) && !isGenericCompanyStatement(displaySignalTitle(s.title, s.summary));
      const primaryEntry =
        rankedSignals.find((r) => isUsableHeadline(r.signal)) ||
        rankedSignals.find((r) => !isGenericCompanyStatement(displaySignalTitle(r.signal.title, r.signal.summary))) ||
        rankedSignals[0] ||
        null;

      return {
        acc,
        progress: computeDealProgress(acc),
        signalScore: computeAccountSignalScore(acc, sellerProfile),
        rankedSignals,
        safeSignals,
        primarySignal: primaryEntry?.signal ?? null,
        primarySignalDate: primaryEntry?.eventDate ?? null,
        signals30dCount,
        signals90dCount,
        signals180dCount,
        latestSignalTs,
        categorySignals,
      };
    });
  }, [accounts, sellerProfile, referenceNowMs]);

  // Issue #9: Cap the primary "Act now" callout badge to the top 3 highest-scoring active accounts
  const topActNowIds = useMemo(() => {
    const rankedActive = enrichedAccounts
      .filter(({ acc }) => isApproachNowVerdict(acc.timingVerdict))
      .slice()
      .sort((a, b) => {
        const scoreDiff = b.signalScore.score - a.signalScore.score;
        if (scoreDiff !== 0) return scoreDiff;
        const tsDiff = b.latestSignalTs - a.latestSignalTs;
        if (tsDiff !== 0) return tsDiff;
        return (
          (VERDICT_SORT_ORDER[a.acc.timingVerdict] ?? 3) -
          (VERDICT_SORT_ORDER[b.acc.timingVerdict] ?? 3)
        );
      });
    return new Set(rankedActive.slice(0, 3).map((entry) => entry.acc.id));
  }, [enrichedAccounts]);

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
      ({ acc }) => hasRealMeetingDate(acc.meetingDate) && acc.timingVerdict !== 'Leave until'
    ).length;
    // Same rule as the Team view: a debrief is only due once a real meeting has happened
    const debriefs = enrichedAccounts.filter(
      ({ acc }) => getDebriefStatus(acc) === 'Overdue debrief'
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
      if (hasRealMeetingDate(acc.meetingDate) && acc.timingVerdict !== 'Leave until') {
        meetingsValueUsd += value;
      }
      if (getDebriefStatus(acc) === 'Overdue debrief') {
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
      list = list.filter(
        ({ acc }) => hasRealMeetingDate(acc.meetingDate) && acc.timingVerdict !== 'Leave until'
      );
    } else if (activeTab === 'debriefs') {
      list = list.filter(({ acc }) => getDebriefStatus(acc) === 'Overdue debrief');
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

  const visibleIds = useMemo(() => visibleAccounts.map((e) => e.acc.id), [visibleAccounts]);
  const selectedVisibleCount = useMemo(
    () => visibleIds.reduce((count, id) => count + (selectedIds.has(id) ? 1 : 0), 0),
    [visibleIds, selectedIds]
  );
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const someVisibleSelected = selectedVisibleCount > 0 && selectedVisibleCount < visibleIds.length;
  const selectedAccounts = useMemo(
    () => accounts.filter((a) => selectedIds.has(a.id)),
    [accounts, selectedIds]
  );
  const selectedCount = selectedAccounts.length;

  const getEffectiveConnections = (): ApiConnectionsConfig =>
    !connections.exaApiKey.trim() && exaApiKey.trim()
      ? { ...connections, exaApiKey: exaApiKey.trim() }
      : connections;

  const toggleSelectAccount = (id: string, rowIndex: number, shiftKey: boolean) => {
    if (bulkOp) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (
        shiftKey &&
        lastClickedIndexRef.current !== null &&
        lastClickedIndexRef.current < visibleAccounts.length
      ) {
        const shouldSelect = !prev.has(id);
        const start = Math.min(lastClickedIndexRef.current, rowIndex);
        const end = Math.max(lastClickedIndexRef.current, rowIndex);
        for (let i = start; i <= end; i += 1) {
          const targetId = visibleAccounts[i]?.acc.id;
          if (!targetId) continue;
          if (shouldSelect) next.add(targetId);
          else next.delete(targetId);
        }
      } else if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    lastClickedIndexRef.current = rowIndex;
  };

  const toggleSelectAllVisible = () => {
    if (bulkOp || visibleIds.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
    lastClickedIndexRef.current = null;
  };

  const clearSelection = () => {
    if (bulkOp) return;
    setSelectedIds(new Set());
    lastClickedIndexRef.current = null;
  };

  const normalizeSignalDedupKey = (sig: SignalItem): string => {
    const url = String(sig.sourceUrl || '').trim().toLowerCase().replace(/\/+$/, '');
    if (url) return `url::${url}`;
    const title = String(sig.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    return title ? `title::${title}` : '';
  };

  const handleBulkRegenBrief = async () => {
    if (bulkOp || selectedAccounts.length === 0) return;
    const targets = selectedAccounts.slice();
    const effectiveConnections = getEffectiveConnections();
    setBulkBanner(null);

    let succeeded = 0;
    const failedNames: string[] = [];

    for (let i = 0; i < targets.length; i += 1) {
      const acc = targets[i];
      setBulkOp({
        type: 'regen',
        current: i + 1,
        total: targets.length,
        accountName: acc.name,
        stageLabel: 'Stage 1/5',
      });
      try {
        const liveRes = await generateLiveBriefV12(effectiveConnections, {
          account: acc,
          sellerProfile,
          researchDepth: 'deep',
          requireFullDeep: false,
          onProgress: (_stage, _detail, meta) => {
            if (meta) {
              setBulkOp((prev) =>
                prev
                  ? {
                      ...prev,
                      stageLabel: `Stage ${meta.step}/${meta.totalSteps} (${meta.percent}%)`,
                    }
                  : prev
              );
            }
          },
        });
        const hasExistingRichBrief = Boolean(
          acc.brief.liveExaEnriched || (acc.brief.sourcesDirectory?.length || 0) >= 5
        );
        if (liveRes.mode !== 'live' && hasExistingRichBrief) {
          failedNames.push(acc.name);
        } else {
          onUpdateAccountById(acc.id, (latest) =>
            applyLiveBriefToAccount(
              latest,
              liveRes.brief,
              liveRes.signals,
              sellerProfile.companyName
            )
          );
          succeeded += 1;
        }
      } catch {
        failedNames.push(acc.name);
      }
    }

    setBulkOp(null);
    if (failedNames.length === 0) {
      setBulkBanner({
        tone: 'success',
        message: `Regenerated full brief for ${succeeded} ${succeeded === 1 ? 'account' : 'accounts'}.`,
      });
    } else if (succeeded > 0) {
      setBulkBanner({
        tone: 'warning',
        message: `Regenerated ${succeeded}/${targets.length} briefs. Could not complete: ${failedNames.join(', ')}.`,
      });
    } else {
      setBulkBanner({
        tone: 'error',
        message: `Unable to regenerate briefs for ${failedNames.join(', ')}. Please try again.`,
      });
    }
  };

  const handleBulkRefreshInsights = async () => {
    if (bulkOp || selectedAccounts.length === 0) return;
    const targets = selectedAccounts.slice();
    const effectiveConnections = getEffectiveConnections();
    setBulkBanner(null);

    let succeeded = 0;
    let totalFreshSignals = 0;
    const failedNames: string[] = [];

    for (let i = 0; i < targets.length; i += 1) {
      const acc = targets[i];
      setBulkOp({
        type: 'refresh',
        current: i + 1,
        total: targets.length,
        accountName: acc.name,
      });
      try {
        const res = await refreshAccountInsightsLive(effectiveConnections, {
          account: acc,
          sellerProfile,
          researchDepth: 'deep-lite',
        });

        const existingKeysSnapshot = new Set(
          acc.signals.map(normalizeSignalDedupKey).filter(Boolean)
        );
        const seenIncomingSnapshot = new Set<string>();
        let addedForAcc = 0;
        for (const sig of res.signals) {
          const key = normalizeSignalDedupKey(sig);
          if (!key || existingKeysSnapshot.has(key) || seenIncomingSnapshot.has(key)) continue;
          seenIncomingSnapshot.add(key);
          addedForAcc += 1;
        }
        totalFreshSignals += addedForAcc;

        onUpdateAccountById(acc.id, (latest) => {
          const existingKeys = new Set(
            latest.signals.map(normalizeSignalDedupKey).filter(Boolean)
          );
          const existingIds = new Set(latest.signals.map((s) => s.id));
          const freshSignals: SignalItem[] = [];
          const seenFresh = new Set<string>();

          for (let idx = 0; idx < res.signals.length; idx += 1) {
            const sig = res.signals[idx];
            const key = normalizeSignalDedupKey(sig);
            if (!key || existingKeys.has(key) || seenFresh.has(key)) continue;
            seenFresh.add(key);
            const uniqueId = existingIds.has(sig.id)
              ? `${sig.id}-rf-${Date.now()}-${idx}`
              : sig.id;
            existingIds.add(uniqueId);
            freshSignals.push({ ...sig, id: uniqueId });
          }

          const mergedSignals =
            freshSignals.length > 0 ? [...freshSignals, ...latest.signals] : latest.signals;

          const mergedFastFacts = res.fastFacts
            ? {
                ...(latest.brief.fastFacts || {}),
                ...res.fastFacts,
              }
            : latest.brief.fastFacts;

          return {
            ...latest,
            employeeBand: res.fastFacts?.employeeCount || latest.employeeBand,
            signals: mergedSignals,
            brief: {
              ...latest.brief,
              fastFacts: mergedFastFacts,
              sourceCount: mergedSignals.length,
              liveExaEnriched: latest.brief.liveExaEnriched || res.mode === 'live',
              rechecked24h: true,
            },
          };
        });
        succeeded += 1;
      } catch {
        failedNames.push(acc.name);
      }
    }

    setBulkOp(null);
    const signalSummary =
      totalFreshSignals > 0
        ? `+${totalFreshSignals} fresh ${totalFreshSignals === 1 ? 'signal' : 'signals'}`
        : 'signals up to date';
    if (failedNames.length === 0) {
      setBulkBanner({
        tone: 'success',
        message: `Refreshed insights for ${succeeded} ${succeeded === 1 ? 'account' : 'accounts'} (${signalSummary}).`,
      });
    } else if (succeeded > 0) {
      setBulkBanner({
        tone: 'warning',
        message: `Refreshed insights for ${succeeded}/${targets.length} accounts (${signalSummary}). Failed: ${failedNames.join(', ')}.`,
      });
    } else {
      setBulkBanner({
        tone: 'error',
        message: `Unable to refresh insights for ${failedNames.join(', ')}. Please try again.`,
      });
    }
  };

  const handleConfirmDeleteAccounts = () => {
    if (bulkOp || selectedAccounts.length === 0) {
      setDeleteModalOpen(false);
      return;
    }
    const targets = selectedAccounts.slice();
    const ids = targets.map((a) => a.id);
    onDeleteAccounts?.(ids);
    setSelectedIds(new Set());
    lastClickedIndexRef.current = null;
    setDeleteModalOpen(false);
    setBulkBanner({
      tone: 'success',
      message:
        targets.length === 1
          ? `Deleted ${targets[0].name} from workspace.`
          : `Deleted ${targets.length} accounts from workspace.`,
    });
  };

  const renderSelectionCheckbox = ({
    checked,
    indeterminate = false,
    label,
    onToggle,
  }: {
    checked: boolean;
    indeterminate?: boolean;
    label: string;
    onToggle: (shiftKey: boolean) => void;
  }) => {
    const isActive = checked || indeterminate;
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex shrink-0 items-center justify-center"
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={indeterminate ? 'mixed' : checked}
          aria-label={label}
          disabled={Boolean(bulkOp)}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggle(e.shiftKey);
          }}
          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6]/45 focus-visible:ring-offset-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
            isActive
              ? 'border-[#7C3AED] bg-[#7C3AED] text-white shadow-[0_1px_2px_rgba(124,58,237,0.3)] hover:border-[#6D28D9] hover:bg-[#6D28D9]'
              : 'border-[#D1D5DB] bg-white text-transparent hover:border-[#8B5CF6] hover:bg-[#F3EFFE]/60'
          }`}
        >
          {indeterminate ? (
            <Minus className="h-3 w-3 stroke-[3]" />
          ) : checked ? (
            <Check className="h-3 w-3 stroke-[3]" />
          ) : null}
        </button>
      </div>
    );
  };

  const allLiveSignals = useMemo(() => {
    const items: Array<{
      acc: AccountRecord;
      signal: SignalItem;
      signalScore: ReturnType<typeof computeAccountSignalScore>;
      category: FeedSignalCategory;
      eventDate: ResolvedSignalDate;
      relevanceScore: number;
      rankInAccount: number;
    }> = [];

    for (const entry of enrichedAccounts) {
      entry.rankedSignals.forEach((ranked, idx) => {
        items.push({
          acc: entry.acc,
          signal: ranked.signal,
          signalScore: entry.signalScore,
          category: ranked.category,
          eventDate: ranked.eventDate,
          relevanceScore: ranked.relevanceScore,
          rankInAccount: idx + 1,
        });
      });
    }

    return items.sort((a, b) => {
      if (a.eventDate.hasDate !== b.eventDate.hasDate) {
        return a.eventDate.hasDate ? -1 : 1;
      }
      const relDiff = b.relevanceScore - a.relevanceScore;
      if (relDiff !== 0) return relDiff;
      const tsDiff = (b.eventDate.timestamp ?? 0) - (a.eventDate.timestamp ?? 0);
      if (tsDiff !== 0) return tsDiff;
      return b.signalScore.score - a.signalScore.score;
    });
  }, [enrichedAccounts]);

  const feedSignalsFilteredAll = useMemo(() => {
    let items = allLiveSignals;

    if (selectedRegionFilter !== 'all') {
      items = items.filter((item) => item.acc.region === selectedRegionFilter);
    }

    if (activeRecencyMaxDays !== null) {
      items = items.filter(
        (item) =>
          item.eventDate.hasDate &&
          item.eventDate.ageDays !== null &&
          item.eventDate.ageDays <= activeRecencyMaxDays
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      items = items.filter(
        (item) =>
          item.acc.name.toLowerCase().includes(q) ||
          item.acc.industry.toLowerCase().includes(q) ||
          item.acc.region.toLowerCase().includes(q) ||
          sanitizeSignalText(item.signal.title).toLowerCase().includes(q) ||
          sanitizeSignalText(item.signal.summary).toLowerCase().includes(q) ||
          item.signal.sourceName.toLowerCase().includes(q)
      );
    }

    return items;
  }, [allLiveSignals, selectedRegionFilter, activeRecencyMaxDays, searchQuery]);

  // Issue #20: Rank signals per account and show top 5 signals that matter per account by default
  const feedSignalsTopPerAccount = useMemo(() => {
    const perAccountCounts = new Map<string, number>();
    return feedSignalsFilteredAll.filter((item) => {
      const count = perAccountCounts.get(item.acc.id) ?? 0;
      if (count >= 5) return false;
      perAccountCounts.set(item.acc.id, count + 1);
      return true;
    });
  }, [feedSignalsFilteredAll]);

  const feedSignalsBeforeCategory = showAllFeedSignals
    ? feedSignalsFilteredAll
    : feedSignalsTopPerAccount;

  const feedCategoryCounts = useMemo(() => {
    const counts: Record<FeedSignalCategory, number> = {
      leadership: 0,
      financial: 0,
      digital_ai: 0,
      partnerships_tenders: 0,
      regulatory: 0,
      hiring: 0,
      strategy: 0,
      seller: 0,
    };
    for (const item of feedSignalsBeforeCategory) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [feedSignalsBeforeCategory]);

  const visibleFeedSignals = useMemo(() => {
    if (feedCategoryFilter === 'all') return feedSignalsBeforeCategory;
    return feedSignalsBeforeCategory.filter((item) => item.category === feedCategoryFilter);
  }, [feedSignalsBeforeCategory, feedCategoryFilter]);

  const totalFeedSignalsMatchingCategory = useMemo(() => {
    if (feedCategoryFilter === 'all') return feedSignalsFilteredAll.length;
    return feedSignalsFilteredAll.filter((item) => item.category === feedCategoryFilter).length;
  }, [feedSignalsFilteredAll, feedCategoryFilter]);

  const topPerAccountMatchingCategory = useMemo(() => {
    if (feedCategoryFilter === 'all') return feedSignalsTopPerAccount.length;
    return feedSignalsTopPerAccount.filter((item) => item.category === feedCategoryFilter).length;
  }, [feedSignalsTopPerAccount, feedCategoryFilter]);

  const visibleFeedAccountCount = useMemo(() => {
    return new Set(visibleFeedSignals.map((item) => item.acc.id)).size;
  }, [visibleFeedSignals]);

  useEffect(() => {
    setFeedVisibleCount(25);
  }, [viewMode, selectedRegionFilter, recencyWindow, feedCategoryFilter, searchQuery, showAllFeedSignals]);

  const renderedFeedSignals = useMemo(
    () => visibleFeedSignals.slice(0, feedVisibleCount),
    [visibleFeedSignals, feedVisibleCount]
  );

  const visibleRollup = useMemo(() => {
    let pipelineUsd = 0;
    let actNowCount = 0;
    let topActNowCount = 0;
    let confirmed = 0;
    let possible = 0;
    for (const { acc, progress } of visibleAccounts) {
      pipelineUsd += acc.qualification?.dealValueUsd || 0;
      if (isApproachNowVerdict(acc.timingVerdict)) actNowCount += 1;
      if (topActNowIds.has(acc.id)) topActNowCount += 1;
      confirmed += progress.confirmedLettersCount;
      possible += progress.totalLettersCount;
    }
    return {
      pipelineUsd,
      actNowCount,
      topActNowCount,
      qualPct: possible > 0 ? Math.round((confirmed / possible) * 100) : 0,
    };
  }, [visibleAccounts, topActNowIds]);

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

  const handleDomainChange = (nextDomain: string) => {
    setDomain(nextDomain);
    if (!regionManuallySet) {
      const detected = detectRegionFromDomain(nextDomain);
      if (detected) {
        setRegion(detected);
        setRegionAutoDetected(true);
      } else if (regionAutoDetected) {
        setRegion('');
        setRegionAutoDetected(false);
      }
    }
  };

  const isStep1Valid = Boolean(
    companyName.trim() && domain.trim() && industry.trim() && region.trim()
  );
  const missingStep1Fields = [
    !companyName.trim() ? 'company name' : null,
    !domain.trim() ? 'domain' : null,
    !industry.trim() ? 'industry' : null,
    !region.trim() ? 'region' : null,
  ].filter(Boolean) as string[];

  const openResearchModal = () => {
    setIntakeStep(1);
    setCompanyName('');
    setDomain('');
    setIndustry('');
    setRegion('');
    setRegionAutoDetected(false);
    setRegionManuallySet(false);
    setPersona(defaultPersona);
    setIntakeAttendees('');
    setIntakeBuyerStage('new_entrant');
    setIntakeDealType('new_business');
    setIntakeStageTouched(false);
    setIntakeDealTypeTouched(false);
    setIntakeRepKnown('');
    setIntakeMeetingGoal('');
    setIntakeAvoidTopics('');
    setStatusMsg(null);
    setResearchStage(null);
    setResearchProgressText('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (openResearchTrigger > 0 && openResearchTrigger !== lastResearchTriggerRef.current) {
      lastResearchTriggerRef.current = openResearchTrigger;
      openResearchModal();
    }
  }, [openResearchTrigger]);

  const resetResearchModal = () => {
    setModalOpen(false);
    setIntakeStep(1);
    setCompanyName('');
    setDomain('');
    setIndustry('');
    setRegion('');
    setRegionAutoDetected(false);
    setRegionManuallySet(false);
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

  const runAccountResearch = async () => {
    if (!isStep1Valid || !intakeMeetingGoal.trim()) return;
    setLoading(true);
    setStatusMsg(null);
    setResearchStage('research');
    setResearchProgressText(
      `Phase 1 of 2 · Running Deep Search on ${companyName.trim()} (filings, news, leadership & tech estate)...`
    );

    const skippedFields: string[] = [];
    if (!intakeAttendees.trim()) skippedFields.push('Who is in the room');
    if (!intakeStageTouched) skippedFields.push('Buyer stage');
    if (!intakeDealTypeTouched) skippedFields.push('Deal type');
    if (!intakeRepKnown.trim()) skippedFields.push('What you already know');
    if (!intakeAvoidTopics.trim()) skippedFields.push('Anything to avoid');

    const repIntake: RepContextIntake = {
      attendees: intakeAttendees.trim(),
      buyerStage: intakeBuyerStage,
      dealType: intakeDealType,
      repKnownContext: intakeRepKnown.trim(),
      meetingDateGoal: intakeMeetingGoal.trim(),
      avoidTopics: intakeAvoidTopics.trim(),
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
        industry.trim(),
        region.trim(),
        persona.trim() || defaultPersona,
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
        onProgress: (stage, detail, meta) => {
          setResearchStage(stage);
          setResearchProgressText(detail);
          if (meta) setResearchProgressMeta(meta);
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
      setResearchProgressMeta(null);
      setResearchProgressText('');
    }
  };

  const handleResearchStepSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStep1Valid) return;
    if (intakeStep === 1) {
      setIntakeStep(2);
      return;
    }
    if (!intakeMeetingGoal.trim()) return;
    await runAccountResearch();
  };

  const toggleCardExpanded = (id: string) => {
    setExpandedCardIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderExpandedDetails = (
    acc: AccountRecord,
    primarySignal: SignalItem | null,
    primarySignalDate: ResolvedSignalDate | null
  ) => {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-accordion mt-3.5 space-y-3 border-t border-[#8B5CF6]/25 pt-3.5 cursor-default"
      >
        {/* Full WhyNow Signal Card */}
        {primarySignal && (
          <div className="glass-inset rounded-xl p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7C3AED]">
                  Why Now
                </span>
                <CatalogueBadge catalogueId={primarySignal.catalogueId} />
                <ClaimBadge label={primarySignal.label} />
                <SourceTypeBadge sourceType={primarySignal.sourceType} />
                <span className="inline-flex items-center gap-1 rounded-md border border-[#ECEEF4] bg-white px-2 py-0.5 text-[10.5px] font-semibold text-[#191626] tabular-nums">
                  <Calendar className="h-2.5 w-2.5 text-[#6D28D9]" />
                  {primarySignalDate?.eventDateLabel || 'Undated'}
                </span>
                {primarySignal.sourceUrl ? (
                  <a
                    href={primarySignal.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7C3AED] hover:text-[#111827] hover:underline"
                  >
                    {primarySignal.sourceName}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="text-[11px] font-medium text-[#4B5563]">
                    {primarySignal.sourceName}
                  </span>
                )}
              </div>
              <span className="rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#5B21B6]">
                {acc.actByLine}
              </span>
            </div>
            <button
              type="button"
              onClick={() => openSignalDrawer(acc.id, primarySignal.id)}
              className="mt-1.5 block text-left text-sm font-semibold text-[#111827] hover:text-[#6D28D9] transition-colors cursor-pointer"
            >
              {displaySignalTitle(primarySignal.title, primarySignal.summary)}
            </button>
            <p className="mt-0.5 text-xs leading-relaxed text-[#4B5563]">
              {displaySignalSummary(primarySignal.summary, primarySignal.title)}
            </p>
          </div>
        )}

        {/* Persona, Installed Base Stack Chips, Account Record & Seller Actions */}
        <div className="glass-inset flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[#4B5563]">
            <span className="inline-flex items-center gap-1">
              <User className="h-3.5 w-3.5 text-[#7C3AED]" />
              <strong className="text-[#111827]">{acc.meetingPersona}</strong>
            </span>

            {acc.installedBase.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <Layers className="h-3 w-3 text-[#6B7280]" />
                {acc.installedBase.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-md border border-[#ECEEF4] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#191626]"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            )}

            <span className="font-mono text-[10px] text-[#6B7280]">
              {acc.domain} · {acc.hubspotDealId ? 'Deal linked' : 'Account-first'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setNoteAccountId(acc.id)}
              className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2.5 py-1 text-[11px] font-semibold text-[#5B21B6] hover:bg-[#E9E3FC] cursor-pointer"
              title="Add what you already know — saved as Seller says (never elevated to Known)"
            >
              <MessageSquarePlus className="h-3 w-3" /> Add Field Note
            </button>

            {isApproachNowVerdict(acc.timingVerdict) && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/30 bg-white p-0.5">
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
                      ? 'bg-[#12804A] text-white'
                      : 'text-[#4B5563] hover:bg-[#F3EFFE]'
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
                      ? 'bg-[#111827] text-[#C4B5FD]'
                      : 'text-[#4B5563] hover:bg-[#F3EFFE]'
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
    { id: 'all', label: 'All', count: accounts.length },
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

  const freshSignalCount = enrichedAccounts.reduce((sum, entry) => sum + entry.signals30dCount, 0);
  const chartWindow = recencyWindow === 'all' ? '30d' : recencyWindow;
  const chartEntries = useMemo(() => enrichedAccounts
    .map(({ acc, safeSignals, signals30dCount, signals90dCount, signals180dCount }) => ({
      account: acc,
      total: safeSignals.length,
      recent: { '30d': signals30dCount, '90d': signals90dCount, '180d': signals180dCount }[chartWindow],
    }))
    .sort((a, b) => b.recent - a.recent || b.total - a.total || a.account.name.localeCompare(b.account.name))
    .slice(0, 7), [enrichedAccounts, chartWindow]);
  const chartStep = Math.max(1, Math.ceil(Math.max(0, ...chartEntries.map(({ total }) => total)) / 4));
  const chartMax = chartStep * 4;
  const chartAverage = chartEntries.length
    ? chartEntries.reduce((sum, { recent }) => sum + recent, 0) / chartEntries.length
    : 0;
  const greeting =
    currentHour >= 5 && currentHour < 12
      ? 'Good morning'
      : currentHour >= 12 && currentHour < 17
        ? 'Good afternoon'
        : 'Good evening';
  const metrics = [
    {
      label: 'Tracked Accounts',
      value: accounts.length,
      detail:
        focusCounts.approachNow > topActNowIds.size
          ? `Top ${topActNowIds.size} act now · ${focusCounts.approachNow} active`
          : `${topActNowIds.size} act now`,
      icon: Building2,
      badge: 'bg-[#EDE9FE] text-[#7C3AED]',
      tone: 'status-positive',
      onClick: () => { setViewMode('accounts'); setActiveTab('approach_now'); },
    },
    {
      label: 'Fresh Signals (30d)',
      value: freshSignalCount,
      detail: `${allLiveSignals.length} total tracked`,
      icon: Radio,
      badge: 'bg-[#E0F2FE] text-[#0284C7]',
      tone: 'status-positive',
      onClick: () => { setViewMode('signals_feed'); setRecencyWindow('30d'); },
    },
    {
      label: 'Meetings & Debriefs',
      value: focusCounts.meetings || focusCounts.debriefs,
      detail: `${focusCounts.debriefs} debriefs due`,
      icon: Calendar,
      badge: 'bg-[#FFE4E6] text-[#E11D48]',
      tone: focusCounts.debriefs ? 'status-caution' : 'status-positive',
      onClick: () => { setViewMode('accounts'); setActiveTab(focusCounts.debriefs ? 'debriefs' : 'meetings'); },
    },
  ];

  return (
    <div className={isCompactPhone ? 'space-y-4' : 'space-y-5'}>
      {viewMode === 'accounts' && (
        <section aria-label="Accounts overview" className={`accounts-overview grid gap-5 rounded-[20px] p-4 sm:p-5 ${isCompactPhone ? '' : 'xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]'}`}>
          <div className="flex min-w-0 flex-col justify-between">
            <div>
              <h2 className="font-display text-[26px] font-bold leading-tight sm:text-[28px]">
                {greeting}{firstName ? `, ${firstName}` : ''}!
              </h2>
              <p className="mt-2 text-sm text-[#4B5563]">Track your priority accounts and act on fresh buying signals</p>
            </div>
            <div className={`mt-5 grid gap-3 ${isCompactPhone ? '' : 'sm:grid-cols-3'}`}>
              {metrics.map(({ label, value, detail, icon: Icon, badge, tone, onClick }) => (
                <button
                  key={label}
                  type="button"
                  onClick={onClick}
                  className="accounts-metric group flex min-w-0 cursor-pointer flex-col items-start rounded-2xl p-3.5 text-left transition hover:border-[#C4B5FD] 2xl:p-4"
                >
                  <span className="flex w-full items-start justify-between gap-1">
                    <span className={`grid size-9 place-items-center rounded-xl ${badge}`}>
                      <Icon className="size-[18px]" />
                    </span>
                    <ArrowUpRight className="size-4 text-[#6B7280] group-hover:text-[#7C3AED]" aria-hidden="true" />
                  </span>
                  <span className="kpi-numeral mt-3 text-[30px] font-bold leading-none">{value.toLocaleString()}</span>
                  <span className="mt-1.5 text-xs font-medium text-[#4B5563]">{label}</span>
                  <span className={`status-pill ${tone} mt-3 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold`}>
                    <span className="status-dot size-1.5 shrink-0 rounded-full" aria-hidden="true" />
                    {detail}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="min-w-0 rounded-2xl border border-[#ECEEF4] bg-white p-4 shadow-[0_8px_24px_-18px_rgba(17,24,39,0.18)]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold">Signal Insight</h3>
              <select
                aria-label="Signal Insight time window"
                value={recencyWindow}
                onChange={(event) => setRecencyWindow(event.target.value as RecencyWindow)}
                className="cursor-pointer rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-1.5 text-xs font-medium"
              >
                {RECENCY_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#4B5563]">
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[3px] bg-[#8B5CF6]" />{chartWindow} Signals</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-[3px] bg-[#E8E7F3]" />Total Signals</span>
            </div>
            {chartEntries.length ? (
              <div className="relative mt-4 pb-5 pl-7 pr-7">
                <div className="pointer-events-none absolute bottom-5 left-0 top-0 flex flex-col justify-between text-[10px] leading-none text-[#6B7280]" aria-hidden="true">
                  {[4, 3, 2, 1, 0].map((step) => <span key={step} className="tabular-nums">{chartStep * step}</span>)}
                </div>
                <div className="relative grid h-[118px] gap-1.5 border-b border-[#ECEEF4]" style={{ gridTemplateColumns: `repeat(${chartEntries.length}, minmax(0, 1fr))` }}>
                  {chartEntries.map(({ account, total, recent }) => {
                    const description = `${account.name}: ${recent} signals in ${chartWindow}, ${total} total`;
                    return (
                      <button
                        key={account.id}
                        type="button"
                        aria-label={`Open ${description}`}
                        title={description}
                        onClick={() => onOpenDeal(account.id, 1)}
                        className="group relative flex min-w-0 cursor-pointer justify-center rounded-md hover:bg-[#F8F6FF]"
                      >
                        <span className="absolute inset-x-[15%] bottom-0 max-w-10 mx-auto rounded-t-md bg-[#EFEDF7]" style={{ height: `${total / chartMax * 100}%` }} />
                        <span className="absolute inset-x-[15%] bottom-0 max-w-10 mx-auto rounded-t-md bg-[#7C3AED]" style={{ height: `${recent / chartMax * 100}%` }} />
                        <span className="absolute inset-x-0 top-full mt-1.5 truncate text-[10px] text-[#4B5563] group-hover:text-[#6D28D9]">{account.name}</span>
                      </button>
                    );
                  })}
                  <div className="pointer-events-none absolute inset-x-0 border-t border-dotted border-[#4B5563]" style={{ bottom: `${chartAverage / chartMax * 100}%` }} aria-hidden="true">
                    <span className="absolute left-full top-0 -translate-y-1/2 rounded-md bg-[#111827] px-1.5 py-0.5 text-[9px] font-semibold text-white">Avg</span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="flex min-h-32 items-center justify-center text-xs text-[#6B7280]">Research an account to see its signals here.</p>
            )}
          </div>
        </section>
      )}
      {/* Clean Single-Row Section Header + Funnel Filter Popover (Salebyte style) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="font-display text-xl font-bold text-[#111827]">
            {viewMode === 'accounts' ? 'Priority Accounts' : 'Signal Feed'}
          </h2>
          <span className="rounded-full border border-[#ECEEF4] bg-[#F6F7FB] px-2.5 py-0.5 text-xs font-medium text-[#4B5563] tabular-nums">
            {viewMode === 'accounts'
              ? `${visibleAccounts.length} shown`
              : `${visibleFeedSignals.length} signals · ${visibleFeedAccountCount} accounts`}
          </span>

          {/* Active non-default filter chips (removable with 1 click) */}
          {viewMode === 'accounts' && activeTab !== 'all' && (
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className="compact-pill inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#6D28D9] hover:bg-[#EDE9FE] cursor-pointer"
            >
              {pipelineTabs.find((t) => t.id === activeTab)?.label}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedRegionFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedRegionFilter('all')}
              className="compact-pill inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#6D28D9] hover:bg-[#EDE9FE] cursor-pointer"
            >
              {selectedRegionFilter}
              <X className="h-3 w-3" />
            </button>
          )}
          {recencyWindow !== 'all' && (
            <button
              type="button"
              onClick={() => setRecencyWindow('all')}
              className="compact-pill inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#6D28D9] hover:bg-[#EDE9FE] cursor-pointer"
            >
              Last {recencyWindow}
              <X className="h-3 w-3" />
            </button>
          )}
          {viewMode === 'accounts' && sortMode !== 'signal_score' && (
            <button
              type="button"
              onClick={() => setSortMode('signal_score')}
              className="compact-pill inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#6D28D9] hover:bg-[#EDE9FE] cursor-pointer"
            >
              {SORT_OPTIONS.find((s) => s.value === sortMode)?.label}
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dynamic Bulk Actions Bar (hidden completely when 0 accounts selected) */}
          {viewMode === 'accounts' && (selectedCount > 0 || bulkOp) && (
            <div
              role="toolbar"
              aria-label="Selected account actions"
              className="animate-glass-in flex flex-wrap items-center gap-1.5 rounded-2xl border border-[#DDD6FE] bg-[#FAF8FF] px-2 py-1 shadow-[0_8px_24px_-14px_rgba(124,58,237,0.35)]"
            >
              {bulkOp ? (
                <div className="inline-flex items-center gap-2 px-2 py-1 text-xs font-semibold text-[#5B21B6]">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#7C3AED]" />
                  <span className="max-w-[300px] truncate tabular-nums">
                    {bulkOp.type === 'regen' ? 'Regenerating' : 'Refreshing'} {bulkOp.current}/
                    {bulkOp.total}: {bulkOp.accountName}
                    {bulkOp.stageLabel ? ` · ${bulkOp.stageLabel}` : '…'}
                  </span>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-xl bg-[#7C3AED] py-1 pl-2.5 pr-1 text-[11.5px] font-semibold text-white tabular-nums">
                  <span>{selectedCount} selected</span>
                  <button
                    type="button"
                    onClick={clearSelection}
                    aria-label="Clear selected accounts"
                    title="Clear selection"
                    className="inline-flex h-4 w-4 items-center justify-center rounded-md text-white/80 transition hover:bg-white/20 hover:text-white cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}

              <button
                type="button"
                disabled={Boolean(bulkOp)}
                onClick={handleBulkRegenBrief}
                title="Regenerate full 60-Sec & Executive Brief for selected accounts"
                className="compact-pill inline-flex h-7 items-center gap-1.5 rounded-xl border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 text-[11.5px] font-semibold text-[#6D28D9] transition hover:border-[#8B5CF6] hover:bg-[#EDE9FE] hover:text-[#5B21B6] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
              >
                {bulkOp?.type === 'regen' ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#7C3AED]" />
                ) : (
                  <Sparkles className="h-3 w-3 shrink-0 text-[#7C3AED]" />
                )}
                <span className="whitespace-nowrap">Regen Full Brief</span>
              </button>

              <button
                type="button"
                disabled={Boolean(bulkOp)}
                onClick={handleBulkRefreshInsights}
                title="Fetch latest public signals & fast facts without overwriting existing brief"
                className="compact-pill inline-flex h-7 items-center gap-1.5 rounded-xl border border-[#C7D2FE] bg-white px-2.5 text-[11.5px] font-semibold text-[#4338CA] transition hover:border-[#818CF8] hover:bg-[#EEF2FF] hover:text-[#312E81] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
              >
                {bulkOp?.type === 'refresh' ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#4F46E5]" />
                ) : (
                  <RefreshCw className="h-3 w-3 shrink-0 text-[#4F46E5]" />
                )}
                <span className="whitespace-nowrap">Refresh Insights</span>
              </button>

              <button
                type="button"
                disabled={Boolean(bulkOp) || !onDeleteAccounts}
                onClick={() => setDeleteModalOpen(true)}
                title="Delete selected account(s) from workspace"
                className="compact-pill inline-flex h-7 items-center gap-1.5 rounded-xl border border-[#FECDD3] bg-[#FEECEF] px-2.5 text-[11.5px] font-semibold text-[#D93848] transition hover:border-[#DC2626] hover:bg-[#DC2626] hover:text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Trash2 className="h-3 w-3 shrink-0" />
                <span className="whitespace-nowrap">
                  {selectedCount > 1 ? `Delete (${selectedCount})` : 'Delete Account'}
                </span>
              </button>
            </div>
          )}

          {/* Hidden ref anchor so external callers using researchButtonRef continue to work */}
          <button
            type="button"
            ref={researchButtonRef}
            onClick={openResearchModal}
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
          />

          {/* Mobile/Tablet Search */}
          <div className="relative w-44 sm:w-56 md:hidden">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={viewMode === 'signals_feed' ? 'Search signals...' : 'Search accounts...'}
              className="h-9 w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] pl-8 pr-2.5 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]"
            />
          </div>

          {/* Single Clean Funnel Filter Menu */}
          {(() => {
            const activeFilterCount =
              (viewMode === 'accounts' && activeTab !== 'all' ? 1 : 0) +
              (selectedRegionFilter !== 'all' ? 1 : 0) +
              (recencyWindow !== 'all' ? 1 : 0) +
              (viewMode === 'accounts' && sortMode !== 'signal_score' ? 1 : 0);

            return (
              <div ref={filterMenuRef} className="relative">
                <button
                  type="button"
                  aria-expanded={filterMenuOpen}
                  aria-haspopup="dialog"
                  onClick={() => setFilterMenuOpen((open) => !open)}
                  className={`compact-pill inline-flex h-9 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition cursor-pointer ${
                    filterMenuOpen || activeFilterCount > 0
                      ? 'border-[#8B5CF6] bg-[#F3EFFE] text-[#6D28D9]'
                      : 'border-[#E5E7F0] bg-white text-[#374151] hover:border-[#C4B5FD] hover:text-[#111827]'
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" />
                  <span>Filter</span>
                  {activeFilterCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#7C3AED] px-1 text-[10px] font-bold text-white tabular-nums">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                {filterMenuOpen && (
                  <div
                    role="dialog"
                    aria-label="Filter options"
                    className="animate-glass-in absolute right-0 top-full z-30 mt-2 w-[310px] sm:w-[340px] rounded-2xl border border-[#E5E7F0] bg-white p-4 text-xs shadow-[0_22px_50px_-16px_rgba(17,24,39,0.22),0_4px_12px_-4px_rgba(124,58,237,0.1)]"
                  >
                    <div className="mb-3 flex items-center justify-between border-b border-[#ECEEF4] pb-2.5">
                      <span className="font-display text-sm font-bold text-[#111827]">Filters</span>
                      <button
                        type="button"
                        onClick={() => setFilterMenuOpen(false)}
                        aria-label="Close filters"
                        className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="space-y-4">
                      {/* Account Focus View (Accounts mode only) */}
                      {viewMode === 'accounts' && (
                        <div>
                          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B7280]">
                            Account Focus
                          </div>
                          <LiquidGlassTrack
                            activeKey={activeTab}
                            variant="violet"
                            pillClassName="rounded-lg"
                            className="flex flex-wrap gap-1.5"
                          >
                            {pipelineTabs.map((tab) => {
                              const isActive = activeTab === tab.id;
                              return (
                                <button
                                  key={tab.id}
                                  type="button"
                                  data-liquid-key={tab.id}
                                  aria-pressed={isActive}
                                  onClick={() => setActiveTab(tab.id)}
                                  className={`compact-pill inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition cursor-pointer ${
                                    isActive
                                      ? 'border-transparent bg-transparent text-white'
                                      : 'border-[#E5E7F0] bg-[#F8F9FC]/85 text-[#374151] hover:border-[#C4B5FD] hover:bg-[#F3EFFE]'
                                  }`}
                                >
                                  <span>{tab.label}</span>
                                  <span
                                    className={`rounded px-1 text-[10px] tabular-nums transition-colors ${
                                      isActive ? 'bg-white/20 text-white' : 'bg-white text-[#6B7280]'
                                    }`}
                                  >
                                    {tab.count}
                                  </span>
                                </button>
                              );
                            })}
                          </LiquidGlassTrack>
                        </div>
                      )}

                      {/* Territory */}
                      <div>
                        <label
                          htmlFor="whyline-territory-filter"
                          className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B7280]"
                        >
                          Territory
                        </label>
                        <select
                          id="whyline-territory-filter"
                          aria-label="Filter accounts by region"
                          value={selectedRegionFilter}
                          onChange={(e) => setSelectedRegionFilter(e.target.value)}
                          className="w-full rounded-xl border border-[#E5E7F0] bg-[#F8F9FC] px-3 py-2 text-xs font-semibold text-[#111827] outline-none transition hover:border-[#8B5CF6] focus:border-[#8B5CF6] cursor-pointer"
                        >
                          <option value="all">All Regions ({accounts.length})</option>
                          {availableRegionFilters.map((reg) => (
                            <option key={reg} value={reg}>
                              {reg}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Signal Recency Window */}
                      <div>
                        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B7280]">
                          Signal Window
                        </div>
                        <LiquidGlassTrack
                          activeKey={recencyWindow}
                          variant="obsidian"
                          pillClassName="rounded-lg"
                          role="group"
                          aria-label="Signal recency window"
                          className="grid grid-cols-4 gap-1 rounded-xl border border-[#ECEEF4] bg-[#F6F7FB] p-1"
                        >
                          {RECENCY_OPTIONS.map((opt) => {
                            const isActive = recencyWindow === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                data-liquid-key={opt.value}
                                aria-pressed={isActive}
                                onClick={() => setRecencyWindow(opt.value)}
                                className={`compact-pill rounded-lg py-1.5 text-[11.5px] font-semibold transition cursor-pointer tabular-nums ${
                                  isActive
                                    ? 'text-white'
                                    : 'text-[#4B5563] hover:text-[#111827]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </LiquidGlassTrack>
                      </div>

                      {/* Sort (Accounts view only) */}
                      {viewMode === 'accounts' && (
                        <div>
                          <div className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6B7280]">
                            <ArrowUpDown className="h-3 w-3 text-[#7C3AED]" />
                            Sort By
                          </div>
                          <LiquidGlassTrack
                            activeKey={sortMode}
                            variant="light"
                            pillClassName="rounded-lg"
                            role="group"
                            aria-label="Sort accounts"
                            className="grid grid-cols-3 gap-1 rounded-xl border border-[#ECEEF4] bg-[#F6F7FB] p-1"
                          >
                            {SORT_OPTIONS.map((opt) => {
                              const isActive = sortMode === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  data-liquid-key={opt.value}
                                  aria-pressed={isActive}
                                  onClick={() => setSortMode(opt.value)}
                                  className={`compact-pill rounded-lg px-1.5 py-1.5 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                                    isActive
                                      ? 'text-[#111827]'
                                      : 'text-[#4B5563] hover:text-[#111827]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </LiquidGlassTrack>
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-[#ECEEF4] pt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('all');
                          setSelectedRegionFilter('all');
                          setRecencyWindow('all');
                          setSortMode('signal_score');
                          setFeedCategoryFilter('all');
                          setSearchQuery('');
                        }}
                        className="text-xs font-semibold text-[#6B7280] hover:text-[#111827] cursor-pointer"
                      >
                        Reset all
                      </button>
                      <button
                        type="button"
                        onClick={() => setFilterMenuOpen(false)}
                        className="rounded-lg bg-[#111827] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#7C3AED] cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      {/* Dismissible Bulk Action Completion Banner */}
      {viewMode === 'accounts' && bulkBanner && (
        <div
          role="status"
          className={`animate-glass-in flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            bulkBanner.tone === 'success'
              ? 'border-[#12804A]/25 bg-[#E7F8EE]/85 text-[#12804A]'
              : bulkBanner.tone === 'warning'
                ? 'border-[#DDD6FE] bg-[#F3EFFE] text-[#5B21B6]'
                : 'border-[#FECDD3] bg-[#FEECEF] text-[#B91C1C]'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            {bulkBanner.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span className="truncate sm:whitespace-normal">{bulkBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setBulkBanner(null)}
            aria-label="Dismiss notification"
            className="shrink-0 rounded-lg p-1 opacity-75 transition hover:bg-black/5 hover:opacity-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {viewMode === 'accounts' ? (
        /* ============================================================
            CLEAN, AIRY 3-COLUMN FROSTED GLASS ACCOUNTS GRID
            Account · Timing & Why Now (Signals) · Actions (Act Now & Open Brief)
        ============================================================ */
        <section className="gong-glass-sheet overflow-hidden rounded-2xl">
          {/* Desktop Airy 3-Column Header */}
          <div className="desktop-only-view hidden md:grid grid-cols-[minmax(0,1.15fr)_minmax(0,1.55fr)_296px] items-stretch border-b border-[#ECEEF4] bg-[#F6F7FB]">
            <div className="flex min-w-0 items-center justify-between gap-2 px-4 py-3 xl:px-6">
              <div className="flex min-w-0 items-center gap-3.5">
                {renderSelectionCheckbox({
                  checked: allVisibleSelected,
                  indeterminate: someVisibleSelected,
                  label: allVisibleSelected
                    ? 'Deselect all visible accounts'
                    : 'Select all visible accounts',
                  onToggle: () => toggleSelectAllVisible(),
                })}
                <span className="truncate text-xs font-medium text-[#4B5563]">
                  Account
                </span>
              </div>
              <span className="hidden shrink-0 text-[11px] font-medium text-[#6B7280] tabular-nums xl:inline">
                {visibleAccounts.length} shown
              </span>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2 px-4 py-3 xl:px-6">
              <span className="truncate text-xs font-medium text-[#4B5563]">
                Timing &amp; Why Now (Signals)
              </span>
              <span className="hidden shrink-0 text-[11px] font-semibold text-[#12804A] tabular-nums xl:inline">
                {visibleRollup.actNowCount > visibleRollup.topActNowCount
                  ? `Top ${visibleRollup.topActNowCount} act now · ${visibleRollup.actNowCount} active`
                  : `${visibleRollup.topActNowCount} act now`}
              </span>
            </div>
            <div className="flex min-w-0 items-center justify-center px-4 py-3 text-center">
              <span className="truncate text-xs font-medium text-[#4B5563]">
                Actions
              </span>
            </div>
          </div>

          {/* Account Rows */}
          {visibleAccounts.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="font-display text-base font-semibold text-[#191626]">
                No accounts match this view.
              </p>
              <p className="mt-1.5 text-xs text-[#6B7280]">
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
                className="btn-parchment mt-4 rounded-xl px-4 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
              >
                Show All Accounts
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#ECEEF4]">
              {/* Mobile Select-All Strip (visible on mobile when any account is selected) */}
              {selectedCount > 0 && (
                <div className="mobile-only-view flex items-center justify-between gap-2 bg-[#FAF8FF] px-4 py-2.5 text-xs md:hidden">
                  <div className="flex items-center gap-2.5">
                    {renderSelectionCheckbox({
                      checked: allVisibleSelected,
                      indeterminate: someVisibleSelected,
                      label: allVisibleSelected
                        ? 'Deselect all visible accounts'
                        : 'Select all visible accounts',
                      onToggle: () => toggleSelectAllVisible(),
                    })}
                    <span className="font-semibold text-[#5B21B6]">
                      {allVisibleSelected ? 'Deselect all' : `Select all (${visibleAccounts.length})`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={clearSelection}
                    disabled={Boolean(bulkOp)}
                    className="text-[11px] font-semibold text-[#6B7280] hover:text-[#111827] cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              )}

              {visibleAccounts.map(
                (
                  {
                    acc,
                    progress,
                    signalScore,
                    safeSignals,
                    primarySignal,
                    primarySignalDate,
                    signals30dCount,
                    categorySignals,
                  },
                  rowIndex
                ) => {
                  const isParked = acc.timingVerdict === 'Leave until';
                  const isApproach = isApproachNowVerdict(acc.timingVerdict);
                  const isTopActNow = isApproach && topActNowIds.has(acc.id);
                  const approachStrategy = extractApproachStrategy(acc.timingVerdict);
                  const timingDisplayVerdict = isTopActNow
                    ? 'Act now'
                    : isApproach
                      ? 'Active · Queue'
                      : acc.timingVerdict;
                  const isExpanded = Boolean(expandedCardIds[acc.id]);
                  const isSelected = selectedAccountId === acc.id;
                  const isRowChecked = selectedIds.has(acc.id);
                  const parsedMeeting = parseMeetingDate(acc.meetingDate);
                  const ctaClass = getCtaVariantClass(progress);
                  const headlineText = primarySignal
                    ? displaySignalTitle(primarySignal.title, primarySignal.summary)
                    : sanitizeSignalText(acc.brief.sixtySecondCard.whyNow);
                  const eventDateLabel = primarySignal
                    ? primarySignalDate?.eventDateLabel || 'Undated'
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
                        isRowChecked
                          ? 'bg-[#F3EFFE]/60 shadow-[inset_3px_0_0_#7C3AED] hover:bg-[#F3EFFE]/80'
                          : isSelected
                            ? 'bg-[#F3EFFE]/35 hover:bg-[#F8F9FC]'
                            : 'bg-white hover:bg-[#F8F9FC]'
                      } ${isParked ? 'opacity-75 hover:opacity-100' : ''}`}
                    >
                      {/* Desktop 3-Column Airy Frosted Row */}
                      <div className="desktop-only-view grid grid-cols-[minmax(0,1.15fr)_minmax(0,1.55fr)_296px] items-stretch">
                        {/* Col 1: Bold Account Identity */}
                        <div className="flex min-w-0 overflow-hidden items-center gap-3.5 px-4 py-5 xl:px-6">
                          {renderSelectionCheckbox({
                            checked: isRowChecked,
                            label: `${isRowChecked ? 'Deselect' : 'Select'} ${acc.name}`,
                            onToggle: (shiftKey) => toggleSelectAccount(acc.id, rowIndex, shiftKey),
                          })}
                          <AccountLogo
                            name={acc.name}
                            domain={acc.domain}
                            size="md"
                            muted={isParked}
                          />
                          <div className="min-w-0 flex-1 overflow-hidden">
                            <h3 className="font-display truncate text-[16.5px] font-semibold leading-snug tracking-[-0.015em] text-[#111827] group-hover:text-[#6D28D9] transition-colors">
                              {acc.name}
                            </h3>
                            <p className="mt-1 truncate text-xs text-[#4B5563]">
                              {formatAccountPlace(acc)}
                            </p>
                            {parsedMeeting && (
                              <p
                                title={parsedMeeting.dateTimeLine}
                                className="mt-1.5 flex w-full min-w-0 max-w-full items-center gap-1.5 text-[11px] font-medium text-[#5B21B6]"
                              >
                                <Calendar className="h-3 w-3 shrink-0 text-[#7C3AED]" />
                                <span className="min-w-0 flex-1 truncate">{parsedMeeting.dateTimeLine}</span>
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Col 2: Timing Posture + Strategy + Signal Score + 30d Badge + Clickable Headline + Event Date + Category Chips */}
                        <div className="flex min-w-0 overflow-hidden flex-col justify-center gap-2 px-6 py-4.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <TimingBadge
                              verdict={timingDisplayVerdict}
                              leaveLabel={acc.leaveUntilLabel}
                              hasSource={Boolean(acc.installedBaseTiming)}
                              title={
                                isTopActNow
                                  ? `Top-3 priority account (${acc.timingVerdict}) — click to inspect timing basis`
                                  : isApproach
                                    ? `Active queue (${acc.timingVerdict}) — ranked outside top 3 by signal score`
                                    : undefined
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                setTimingAccountId(acc.id);
                              }}
                            />
                            {approachStrategy && (
                              <span
                                title={`Approach strategy: ${approachStrategy}`}
                                className="inline-flex shrink-0 items-center rounded-full border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-0.5 text-[10.5px] font-medium text-[#4B5563]"
                              >
                                {approachStrategy}
                              </span>
                            )}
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
                                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#12804A]/25 bg-[#E7F8EE]/90 px-2.5 py-0.5 text-[11px] font-semibold text-[#12804A] tabular-nums"
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-[#12804A]" aria-hidden="true" />
                                {signals30dCount} {signals30dCount === 1 ? 'signal' : 'signals'} · 30d
                              </span>
                            ) : safeSignals.length > 0 ? (
                              <span
                                title={`${safeSignals.length} tracked public ${safeSignals.length === 1 ? 'signal' : 'signals'}`}
                                className="inline-flex shrink-0 items-center rounded-full border border-[#ECEEF4] bg-white/75 px-2.5 py-0.5 text-[11px] font-medium text-[#4B5563] tabular-nums"
                              >
                                {safeSignals.length} {safeSignals.length === 1 ? 'signal' : 'signals'}
                              </span>
                            ) : null}
                          </div>

                          {/* Clickable Signal Headline + Actual Event Date -> Opens Signal Detail Drawer */}
                          {primarySignal ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSignalDrawer(acc.id, primarySignal.id);
                              }}
                              title={`${headlineText} (${eventDateLabel})`}
                              className="group/sig flex w-full min-w-0 max-w-full items-center gap-2 overflow-hidden text-left cursor-pointer"
                            >
                              <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold leading-snug text-[#191626] transition-colors group-hover/sig:text-[#6D28D9] group-hover/sig:underline underline-offset-2">
                                {headlineText}
                              </span>
                              <span
                                className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                                  primarySignalDate?.hasDate
                                    ? 'border-[#ECEEF4] bg-[#F8F9FC] text-[#4B5563]'
                                    : 'border-[#ECEEF4] bg-white text-[#9CA3AF]'
                                }`}
                              >
                                {eventDateLabel}
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA] opacity-70 transition group-hover/sig:translate-x-0.5 group-hover/sig:text-[#6D28D9] group-hover/sig:opacity-100" />
                            </button>
                          ) : (
                            <p className="min-w-0 truncate text-[13px] font-medium text-[#4B5563]">
                              {headlineText}
                            </p>
                          )}

                          {/* Clean Signal Category Chips */}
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
                                  title={`Inspect ${FEED_CATEGORY_LABELS[group]} signal: ${displaySignalTitle(signal.title, signal.summary)}`}
                                  className="compact-pill inline-flex items-center rounded-md border border-[#ECEEF4] bg-white/75 px-2 py-0.5 text-[10.5px] font-medium text-[#4B5563] transition hover:border-[#8B5CF6]/65 hover:bg-[#F3EFFE] hover:text-[#111827] cursor-pointer"
                                >
                                  {FEED_CATEGORY_LABELS[group]}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Col 3: Act Now + Open Brief */}
                        <div className="flex min-w-0 items-center justify-center gap-2 px-3 py-4">
                          <button
                            type="button"
                            title="Generate a tailored outreach message for this account"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectAccount?.(acc.id);
                              setOutreachAccountId(acc.id);
                            }}
                            className={`compact-pill inline-flex h-9 w-[98px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                              isTopActNow
                                ? 'border border-[#DDD6FE] bg-[#F3EFFE] text-[#6D28D9] hover:bg-[#EDE9FE]'
                                : 'btn-parchment text-[#111827]'
                            }`}
                          >
                            <Send className="h-3 w-3 shrink-0" />
                            <span>{isTopActNow ? 'Act Now' : 'Reach out'}</span>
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
                                ? 'border-[#8B5CF6]/50 bg-[#F3EFFE] text-[#5B21B6]'
                                : 'border-[#ECEEF4] bg-white/80 text-[#4B5563] hover:border-[#8B5CF6]/45 hover:text-[#111827]'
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
                          {renderSelectionCheckbox({
                            checked: isRowChecked,
                            label: `${isRowChecked ? 'Deselect' : 'Select'} ${acc.name}`,
                            onToggle: (shiftKey) => toggleSelectAccount(acc.id, rowIndex, shiftKey),
                          })}
                          <AccountLogo
                            name={acc.name}
                            domain={acc.domain}
                            size="sm"
                            muted={isParked}
                          />
                          <div className="min-w-0 flex-1">
                            <h3 className="font-display truncate text-[15.5px] font-semibold leading-tight text-[#111827]">
                              {acc.name}
                            </h3>
                            <p className="mt-0.5 truncate text-[11.5px] text-[#4B5563]">
                              {formatAccountPlace(acc, { withIndustry: false })}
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
                            className="compact-pill inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#ECEEF4] bg-white text-[#4B5563] cursor-pointer"
                          >
                            {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <TimingBadge
                            verdict={timingDisplayVerdict}
                            leaveLabel={acc.leaveUntilLabel}
                            hasSource={Boolean(acc.installedBaseTiming)}
                            onClick={(e) => {
                              e.stopPropagation();
                              setTimingAccountId(acc.id);
                            }}
                          />
                          {approachStrategy && (
                            <span className="inline-flex items-center rounded-full border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-0.5 text-[10px] font-medium text-[#4B5563]">
                              {approachStrategy}
                            </span>
                          )}
                          <SignalScoreBadge
                            signalScore={signalScore}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSignalModalAccountId(acc.id);
                            }}
                          />
                          {signals30dCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#12804A]/25 bg-[#E7F8EE] px-2 py-0.5 text-[10.5px] font-semibold text-[#12804A] tabular-nums">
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
                            className="flex w-full items-start justify-between gap-2 text-left text-xs font-semibold text-[#191626] hover:text-[#6D28D9] cursor-pointer"
                          >
                            <span className="line-clamp-2 flex-1">{headlineText}</span>
                            <span className="shrink-0 rounded border border-[#ECEEF4] bg-[#F8F9FC] px-1.5 py-0.5 text-[10px] font-semibold text-[#4B5563] tabular-nums">
                              {eventDateLabel}
                            </span>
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
                              isTopActNow
                                ? 'border border-[#DDD6FE] bg-[#F3EFFE] text-[#6D28D9] hover:bg-[#EDE9FE]'
                                : 'btn-parchment text-[#111827]'
                            }`}
                          >
                            <Send className="h-3 w-3" /> {isTopActNow ? 'Act Now' : 'Reach out'}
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
                        <div className="px-4 pb-5 md:px-6">
                          {renderExpandedDetails(acc, primarySignal, primarySignalDate)}
                        </div>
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
          {/* Signal Category Filter Pills + Top-5-Per-Account Ranking Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <LiquidGlassTrack
              activeKey={feedCategoryFilter}
              variant="obsidian"
              pillClassName="rounded-full"
              className="flex flex-wrap items-center gap-2 px-0.5"
            >
              <button
                type="button"
                data-liquid-key="all"
                aria-pressed={feedCategoryFilter === 'all'}
                onClick={() => setFeedCategoryFilter('all')}
                className={`compact-pill inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  feedCategoryFilter === 'all'
                    ? 'border-transparent bg-transparent text-[#F8F9FC]'
                    : 'border-[#ECEEF4] bg-white/75 text-[#4B5563] hover:border-[#8B5CF6]/60 hover:text-[#111827]'
                }`}
              >
                <span>All Categories</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-bold tabular-nums transition-colors ${
                    feedCategoryFilter === 'all'
                      ? 'bg-white/15 text-[#C4B5FD]'
                      : 'bg-[#ECEEF4] text-[#4B5563]'
                  }`}
                >
                  {feedSignalsBeforeCategory.length}
                </span>
              </button>

              {FEED_CATEGORY_ORDER.filter(
                (grp) => feedCategoryCounts[grp] > 0 || feedCategoryFilter === grp
              ).map((grp) => {
                const isActive = feedCategoryFilter === grp;
                const count = feedCategoryCounts[grp] || 0;
                return (
                  <button
                    key={grp}
                    type="button"
                    data-liquid-key={grp}
                    aria-pressed={isActive}
                    onClick={() => setFeedCategoryFilter(grp)}
                    className={`compact-pill inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      isActive
                        ? 'border-transparent bg-transparent text-[#F8F9FC]'
                        : 'border-[#ECEEF4] bg-white/75 text-[#4B5563] hover:border-[#8B5CF6]/60 hover:text-[#111827]'
                    }`}
                  >
                    <span>{FEED_CATEGORY_LABELS[grp]}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10.5px] font-bold tabular-nums transition-colors ${
                        isActive ? 'bg-white/15 text-[#C4B5FD]' : 'bg-[#ECEEF4] text-[#4B5563]'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </LiquidGlassTrack>

            {totalFeedSignalsMatchingCategory > topPerAccountMatchingCategory && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[11px] font-medium text-[#6B7280] tabular-nums">
                  {showAllFeedSignals
                    ? `Showing all ${totalFeedSignalsMatchingCategory}`
                    : `Top 5 per account (${visibleFeedSignals.length} of ${totalFeedSignalsMatchingCategory})`}
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllFeedSignals((prev) => !prev)}
                  className="compact-pill rounded-full border border-[#DDD6FE] bg-[#F3EFFE] px-3 py-1 text-[11px] font-semibold text-[#6D28D9] transition hover:bg-[#EDE9FE] cursor-pointer"
                >
                  {showAllFeedSignals
                    ? 'Show top 5 per account'
                    : `Show all (${totalFeedSignalsMatchingCategory})`}
                </button>
              </div>
            )}
          </div>

          {/* Ranked Signals Stream */}
          {visibleFeedSignals.length === 0 ? (
            <div className="gong-glass-sheet rounded-2xl px-6 py-14 text-center">
              <p className="font-display text-base font-semibold text-[#191626]">
                No buying signals match these filters.
              </p>
              <p className="mt-1.5 text-xs text-[#6B7280]">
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
                className="btn-parchment mt-4 rounded-xl px-4 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
              >
                Show All Signals
              </button>
            </div>
          ) : (
            <div className="space-y-3.5">
              {renderedFeedSignals.map(({ acc, signal, signalScore, category, eventDate }, idx) => {
                const isApproach = isApproachNowVerdict(acc.timingVerdict);
                const isTopActNow = isApproach && topActNowIds.has(acc.id);
                const approachStrategy = extractApproachStrategy(acc.timingVerdict);
                const timingDisplayVerdict = isTopActNow
                  ? 'Act now'
                  : isApproach
                    ? 'Active · Queue'
                    : acc.timingVerdict;
                const cleanTitle = displaySignalTitle(signal.title, signal.summary);
                const cleanSummary = displaySignalSummary(signal.summary, signal.title);

                return (
                  <article
                    key={`${acc.id}-${signal.id}-${idx}`}
                    onClick={() => openSignalDrawer(acc.id, signal.id)}
                    className="signal-feed-card group cursor-pointer rounded-2xl p-5 sm:p-6"
                  >
                    {/* Feed Card Header: Account Identity + Actual Event Date Badge */}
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
                              className="font-display truncate text-[15.5px] font-semibold text-[#111827] hover:text-[#6D28D9] transition-colors cursor-pointer"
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
                          <p className="mt-0.5 truncate text-[11.5px] text-[#6B7280]">
                            {formatAccountPlace(acc)}
                          </p>
                        </div>
                      </div>

                      {/* Actual Event Date + Verified Recency Badge (kept separate; never "Recent" when Undated) */}
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          title={
                            eventDate.hasDate
                              ? `Event date: ${eventDate.eventDateLabel}`
                              : 'No publication date reported on source'
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold tabular-nums ${
                            eventDate.hasDate
                              ? 'border-[#ECEEF4] bg-white/85 text-[#191626]'
                              : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#6B7280]'
                          }`}
                        >
                          <Calendar
                            className={`h-3 w-3 ${
                              eventDate.hasDate ? 'text-[#6D28D9]' : 'text-[#9CA3AF]'
                            }`}
                          />
                          {eventDate.eventDateLabel}
                        </span>
                        {eventDate.hasDate && eventDate.recencyLabel && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold tabular-nums ${
                              eventDate.isRecent30d
                                ? 'border-[#12804A]/28 bg-[#E7F8EE] text-[#12804A]'
                                : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#4B5563]'
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            {eventDate.recencyLabel}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Signal Badges + Headline + Summary Preview */}
                    <div className="mt-4 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DDD6FE] bg-[#F3EFFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#5B21B6]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#7C3AED]" aria-hidden="true" />
                          {FEED_CATEGORY_LABELS[category]}
                        </span>
                        <ClaimBadge label={signal.label} />
                        {signal.sourceType && <SourceTypeBadge sourceType={signal.sourceType} />}
                        {signal.sourceName && (
                          <span className="text-[11.5px] font-medium text-[#6B7280]">
                            · {signal.sourceName}
                          </span>
                        )}
                      </div>

                      <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.015em] text-[#111827] group-hover:text-[#6D28D9] transition-colors">
                        {cleanTitle}
                      </h3>

                      {cleanSummary && cleanSummary !== cleanTitle && (
                        <p className="line-clamp-2 text-[13.5px] leading-relaxed text-[#374151]">
                          {cleanSummary}
                        </p>
                      )}
                    </div>

                    {/* Footer Action Bar: 1-Click Inspect + Act Now + Open Brief */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E9E3FC]/85 pt-3.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#6B7280]">
                        <TimingBadge
                          verdict={timingDisplayVerdict}
                          leaveLabel={acc.leaveUntilLabel}
                          hasSource={Boolean(acc.installedBaseTiming)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setTimingAccountId(acc.id);
                          }}
                        />
                        {approachStrategy && (
                          <span className="inline-flex items-center rounded-full border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-0.5 text-[10.5px] font-medium text-[#4B5563]">
                            {approachStrategy}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openSignalDrawer(acc.id, signal.id);
                          }}
                          className="btn-parchment compact-pill inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#111827] cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5 text-[#6D28D9]" />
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
                            isTopActNow
                              ? 'border border-[#DDD6FE] bg-[#F3EFFE] text-[#6D28D9] hover:bg-[#EDE9FE]'
                              : 'btn-parchment text-[#111827]'
                          }`}
                        >
                          <Send className="h-3 w-3" />
                          {isTopActNow ? 'Act Now' : 'Reach out'}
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
                          <ArrowRight className="h-3 w-3 text-[#C4B5FD]" />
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
                    className="btn-parchment compact-pill inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
                  >
                    <span>
                      Load 25 more signals (showing {renderedFeedSignals.length} of{' '}
                      {visibleFeedSignals.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedVisibleCount(visibleFeedSignals.length)}
                    className="compact-pill rounded-xl border border-[#ECEEF4] bg-white/80 px-3.5 py-2 text-xs font-medium text-[#4B5563] hover:border-[#8B5CF6] hover:text-[#111827] cursor-pointer"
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
            className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-3.5 text-sm text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70 focus:ring-4 focus:ring-[#8B5CF6]/15"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeFieldNoteModal}
              className="btn-parchment rounded-[10px] px-4 py-2 text-xs font-semibold text-[#4B5563] cursor-pointer"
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
              <span className="text-xs font-semibold text-[#7C3AED]">
                {timingAccount.actByLine}
              </span>
            </div>

            {timingAccount.installedBaseTiming ? (
              <>
                <div className="glass-inset rounded-xl p-3.5 space-y-2.5 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#4B5563]">
                      <Layers className="h-3 w-3 text-[#7C3AED]" /> What They Run
                    </div>
                    <p className="mt-1 font-semibold text-[#111827]">
                      {timingAccount.installedBaseTiming.currentTools}
                    </p>
                  </div>
                  <div className="border-t border-[#8B5CF6]/25 pt-2">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#4B5563]">
                      Rollout Status
                    </div>
                    <p className="mt-0.5 text-[#191626]">
                      {timingAccount.installedBaseTiming.rolloutStatus}
                    </p>
                  </div>
                </div>

                <div className="glass-tint-indigo rounded-xl p-4 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#7C3AED]">
                      Verdict Basis
                    </span>
                    <ClaimBadge label={timingAccount.installedBaseTiming.basisLabel} />
                    <SourceTypeBadge sourceType={timingAccount.installedBaseTiming.basisSourceType} />
                  </div>
                  <p className="text-xs leading-relaxed text-[#191626]">
                    {timingAccount.installedBaseTiming.basisLine}
                  </p>
                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {timingAccount.installedBaseTiming.basisSourceUrl ? (
                      <a
                        href={timingAccount.installedBaseTiming.basisSourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#7C3AED] hover:text-[#111827] hover:underline"
                      >
                        {timingAccount.installedBaseTiming.basisSourceName}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="font-medium text-[#4B5563]">
                        {timingAccount.installedBaseTiming.basisSourceName}
                      </span>
                    )}
                    <span className="text-[#6B7280]">
                      Dated {timingAccount.installedBaseTiming.basisDate}
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <div className="glass-inset rounded-xl p-4 text-xs text-[#4B5563] space-y-1.5">
                <div className="font-semibold text-[#111827]">
                  Observed stack: {timingAccount.installedBase.join(', ') || 'Not yet disclosed'}
                </div>
                <p>No separate rollout timing note recorded yet — inspect the Brief for full public triggers.</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTimingAccountId(null)}
                className="btn-parchment rounded-[10px] px-4 py-1.5 text-xs font-semibold text-[#4B5563] cursor-pointer"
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
            ? 'Step 1 of 2 · Account basics — company, domain, industry & region required.'
            : 'Step 2 of 2 · Set your meeting goal (1 click) to anchor the Brief POV — other fields are optional.'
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
                  ? 'border-[#8B5CF6]/45 bg-[#F3EFFE] text-[#111827]'
                  : 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
              }`}
            >
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-[5px] text-[10px] font-bold ${
                  intakeStep === 2 ? 'bg-[#12804A] text-white' : 'bg-[#111827] text-[#C4B5FD]'
                }`}
              >
                {intakeStep === 2 ? <Check className="h-2.5 w-2.5" /> : '1'}
              </span>
              Account Basics
            </button>
            <span className="h-px flex-1 bg-[#8B5CF6]/30" />
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-[11px] font-semibold ${
                intakeStep === 2
                  ? 'border-[#8B5CF6]/45 bg-[#F3EFFE] text-[#111827]'
                  : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#4B5563]'
              }`}
            >
              <span
                className={`inline-flex h-4 w-4 items-center justify-center rounded-[5px] text-[10px] font-bold ${
                  intakeStep === 2 ? 'bg-[#111827] text-[#C4B5FD]' : 'bg-[#ECEEF4] text-[#4B5563]'
                }`}
              >
                2
              </span>
              Meeting Goal &amp; Context
            </span>
          </div>

          {statusMsg && (
            <div className="rounded-xl border border-[#6D28D9]/30 bg-[#F3EFFE] p-3 text-xs text-[#6D28D9]">
              {statusMsg}
            </div>
          )}

          {loading && (() => {
            const currentStep = researchProgressMeta?.step ?? (researchStage === 'research' ? 1 : 2);
            const pct = researchProgressMeta?.percent ?? 14;
            const title =
              researchProgressMeta?.title || 'Stage 1 of 5 · Deep Primary-Source Research';
            const stages = [
              { num: 1, label: 'Research' },
              { num: 2, label: 'Fact Spine' },
              { num: 3, label: 'Dossier' },
              { num: 4, label: 'Committee' },
              { num: 5, label: 'Audit' },
            ];
            return (
              <div className="rounded-xl border border-[#8B5CF6]/40 bg-[#191626] p-4 text-[#F8F9FC] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold min-w-0">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#C4B5FD]" />
                    <span className="truncate">{title}</span>
                  </div>
                  <span className="shrink-0 rounded-md border border-[#C4B5FD]/40 bg-[#8B5CF6]/20 px-2 py-0.5 text-[10.5px] font-bold text-[#C4B5FD] tabular-nums">
                    {pct}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[#7C3AED] transition-all duration-500"
                    style={{ width: `${Math.max(8, Math.min(100, pct))}%` }}
                  />
                </div>
                <div className="grid grid-cols-5 gap-1 pt-0.5">
                  {stages.map((st) => {
                    const done = currentStep > st.num || pct === 100;
                    const active = currentStep === st.num && pct < 100;
                    return (
                      <div
                        key={st.num}
                        className={`flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-semibold transition-colors ${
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
                  {researchProgressText ||
                    `Running 5-stage verified Deep Research & Brief Analysis for ${companyName.trim()}...`}
                </p>
              </div>
            );
          })()}

          {intakeStep === 1 ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#191626]">
                    Company name <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Aramco, Emirates NBD, KPMG KSA"
                    className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#191626]">
                    Company domain <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    required
                    value={domain}
                    onChange={(e) => handleDomainChange(e.target.value)}
                    placeholder="e.g. aramco.sa or emiratesnbd.ae"
                    className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3.5 py-2 text-sm text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#191626]">
                    Industry <span className="text-[#DC2626]">*</span>
                  </label>
                  <input
                    required
                    list="whyline-industry-suggestions"
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    placeholder="Select or type industry..."
                    className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70"
                  />
                  <datalist id="whyline-industry-suggestions">
                    {COMMON_INDUSTRY_SUGGESTIONS.map((opt) => (
                      <option key={opt} value={opt} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#191626]">
                    Region <span className="text-[#DC2626]">*</span>
                  </label>
                  <select
                    required
                    value={region}
                    onChange={(e) => {
                      setRegion(e.target.value);
                      setRegionAutoDetected(false);
                      setRegionManuallySet(true);
                    }}
                    className={`w-full rounded-xl border px-3 py-2 text-xs outline-none focus:border-[#8B5CF6]/70 ${
                      regionAutoDetected
                        ? 'border-[#8B5CF6]/65 bg-[#FAF8FF] text-[#111827] ring-1 ring-[#8B5CF6]/20'
                        : region
                          ? 'border-[#ECEEF4] bg-[#F8F9FC] text-[#111827]'
                          : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#6B7280]'
                    }`}
                  >
                    <option value="" disabled>
                      Select region...
                    </option>
                    {regionOptions.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#191626]">
                    Target Persona <span className="font-normal text-[#6B7280]">(optional)</span>
                  </label>
                  <input
                    value={persona}
                    onChange={(e) => setPersona(e.target.value)}
                    placeholder="e.g. Group CISO, CIO"
                    className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70"
                  />
                </div>
              </div>

              {regionAutoDetected && region && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DDD6FE] bg-[#F3EFFE]/85 px-3 py-2 text-[11px] text-[#5B21B6]">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                    Detected from domain ({region}) — confirm or change
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setRegionAutoDetected(false);
                      setRegionManuallySet(true);
                    }}
                    className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#8B5CF6]/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#5B21B6] transition hover:bg-[#7C3AED] hover:text-white cursor-pointer"
                  >
                    <Check className="h-3 w-3" /> Confirm
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#8B5CF6]/25 pt-3">
                <span className="text-[11px] text-[#4B5563]">
                  {!isStep1Valid
                    ? `Required to continue: ${missingStep1Fields.join(', ')}.`
                    : hasLiveExa(connections)
                      ? 'Live Deep Search + Full Brief synthesis enabled'
                      : llmLive
                        ? 'Live Deep Analysis Brief synthesis enabled'
                        : 'Deep Search + Full Brief synthesis ready'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={loading || !isStep1Valid}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Next: Meeting Goal <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="max-h-[54vh] space-y-3.5 overflow-y-auto pr-1">
                {/* Q1 (Required): What do you want from this meeting? */}
                <div className="rounded-xl border border-[#DDD6FE] bg-[#FAF8FF] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[#111827]">
                      1. What do you want from this meeting? <span className="text-[#DC2626]">*</span>
                    </label>
                    <span className="rounded-full border border-[#DDD6FE] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9]">
                      Required · 1 click
                    </span>
                  </div>
                  <input
                    required
                    value={intakeMeetingGoal}
                    onChange={(e) => setIntakeMeetingGoal(e.target.value)}
                    placeholder="Pick a quick goal below or type your own (e.g. Thu 14:00 · Confirm scope & next steps)"
                    className="w-full rounded-xl border border-[#DDD6FE] bg-white px-3.5 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#7C3AED] focus:ring-2 focus:ring-[#8B5CF6]/20"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {MEETING_GOAL_SUGGESTIONS.map((chip) => {
                      const selected = intakeMeetingGoal.trim() === chip;
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setIntakeMeetingGoal(chip)}
                          className={`compact-pill inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                            selected
                              ? 'border-[#7C3AED] bg-[#7C3AED] text-white'
                              : 'border-[#DDD6FE] bg-white text-[#4B5563] hover:border-[#8B5CF6] hover:bg-[#F3EFFE] hover:text-[#5B21B6]'
                          }`}
                        >
                          {selected && <Check className="h-3 w-3 shrink-0" />}
                          <span>{chip}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Q2: Who is in the room (optional) */}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#191626]">
                    2. Who is in the room{' '}
                    <span className="font-normal text-[#6B7280]">(optional · names &amp; roles)</span>
                  </label>
                  <input
                    value={intakeAttendees}
                    onChange={(e) => setIntakeAttendees(e.target.value)}
                    placeholder="e.g. Tariq Al-Mansoori (Group CISO), Reem Haddad (Head of Cloud Risk)"
                    className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3.5 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70"
                  />
                </div>

                {/* Q3: Buyer stage (optional) */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#191626]">
                    3. Buyer stage <span className="font-normal text-[#6B7280]">(optional)</span>
                  </label>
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
                            ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/30'
                            : 'border-[#ECEEF4] bg-white/80 text-[#4B5563] hover:bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Q4: Deal type (optional) */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#191626]">
                    4. Deal type <span className="font-normal text-[#6B7280]">(optional)</span>
                  </label>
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
                            ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/30'
                            : 'border-[#ECEEF4] bg-white/80 text-[#4B5563] hover:bg-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Q5: What you already know (optional) */}
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[#191626]">
                      5. What you already know{' '}
                      <span className="font-normal text-[#6B7280]">(optional)</span>
                    </label>
                    <SourceTypeBadge sourceType="Rep context" />
                  </div>
                  <textarea
                    rows={2}
                    value={intakeRepKnown}
                    onChange={(e) => setIntakeRepKnown(e.target.value)}
                    placeholder="Saved as Known (Rep context) — overrides conflicting web results."
                    className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3.5 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70"
                  />
                </div>

                {/* Q6: Anything to avoid (optional) */}
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#191626]">
                    6. Anything to avoid{' '}
                    <span className="font-normal text-[#6B7280]">(optional)</span>
                  </label>
                  <input
                    value={intakeAvoidTopics}
                    onChange={(e) => setIntakeAvoidTopics(e.target.value)}
                    placeholder="e.g. Legacy ERP migration delay"
                    className="w-full rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] outline-none focus:border-[#8B5CF6]/70"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#8B5CF6]/25 pt-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setIntakeStep(1)}
                  className="btn-parchment inline-flex items-center gap-1 rounded-[10px] px-3.5 py-2 text-xs font-semibold text-[#191626] cursor-pointer disabled:opacity-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Back
                </button>
                <div className="flex flex-wrap items-center gap-2.5">
                  {!intakeMeetingGoal.trim() && !loading && (
                    <span className="text-[11px] font-medium text-[#6B7280]">
                      Pick or enter a meeting goal above
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={loading || !intakeMeetingGoal.trim()}
                    className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {loading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5 text-[#C4B5FD]" />
                    )}
                    {loading
                      ? researchProgressMeta
                        ? `Stage ${researchProgressMeta.step}/5 (${researchProgressMeta.percent}%)...`
                        : 'Stage 1/5...'
                      : 'Generate Brief'}
                  </button>
                </div>
              </div>
            </>
          )}
        </form>
      </GlassModal>

      {/* ============================================================
          DELETE ACCOUNT(S) CONFIRMATION MODAL
      ============================================================ */}
      <GlassModal
        open={deleteModalOpen && selectedCount > 0}
        onClose={() => setDeleteModalOpen(false)}
        title={selectedCount === 1 ? 'Delete Account' : `Delete ${selectedCount} Accounts`}
        subtitle="This permanently removes the selected account record, executive brief, signals, and meeting notes from your workspace."
      >
        <div className="space-y-4">
          <div className="max-h-56 divide-y divide-[#ECEEF4] overflow-y-auto rounded-xl border border-[#ECEEF4] bg-[#F8F9FC]">
            {selectedAccounts.map((acc) => (
              <div key={acc.id} className="flex items-center gap-3 px-3.5 py-2.5">
                <AccountLogo name={acc.name} domain={acc.domain} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[#111827]">{acc.name}</div>
                  <div className="truncate text-[11px] text-[#6B7280]">
                    {formatAccountPlace(acc)}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setDeleteModalOpen(false)}
              className="btn-parchment rounded-xl px-4 py-2 text-xs font-semibold text-[#4B5563] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDeleteAccounts}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#B91C1C] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete {selectedCount} {selectedCount === 1 ? 'Account' : 'Accounts'}
            </button>
          </div>
        </div>
      </GlassModal>
    </div>
  );
}
