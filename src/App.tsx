import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Asterisk,
  Bell,
  Menu,
  Plug,
  Plus,
  Radio,
  X,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  LayoutGrid,
  LineChart,
  LogOut,
  Mail,
  MessageSquare,
  Mic,
  PhoneCall,
  Presentation,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Users,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  AccountRecord,
  CreditLedgerEntry,
  EnrichmentProvider,
  MeetingSlidesDeck,
  OutreachProspect,
  SellerProfile,
  UserRole,
} from './types/whyline';
import {
  initialAccounts,
  initialCreditLedger,
  initialOutreachProspects,
  initialSellerProfile,
} from './data/seedData';
import { searchPublicSignals } from './services/exaService';
import {
  applyLiveBriefToAccount,
  createNewAccountFromExa,
} from './services/dealIntelligence/briefBuilder';
import {
  ApiConnectionsConfig,
  fetchServerKeyStatus,
  generateLiveBriefV12,
  generateMeetingSlidesLive,
  getStoredConnections,
  hasLiveExa,
  hasLiveLlm,
  saveStoredConnections,
} from './services/liveApiClient';
import {
  AccountLogo,
  GlassModal,
  LiquidGlassTrack,
} from './components/shared/UiPrimitives';
import { isApproachNowVerdict } from './services/frameworkMapper';
import { ConnectionsModal } from './components/shared/ConnectionsModal';
import { SetupWizard } from './components/setup/SetupWizard';
import { AeAccountsStep, type AePortfolioTab } from './components/ae/AeAccountsStep';
import { AeBriefStep } from './components/ae/AeBriefStep';
import { AeMeetingSlidesStep } from './components/ae/AeMeetingSlidesStep';
import { validateAndAuditDeck } from './services/meetingSlidesEngine';
import { downloadMeetingSlidesPptx } from './services/meetingSlidesPptx';
import { resolveSafeHqCity } from './components/ae/AccountFastFactsStrip';
import { AeAfterMeetingStep } from './components/ae/AeAfterMeetingStep';
import { AeQualificationStep } from './components/ae/AeQualificationStep';
import { AeUpdateCrmStep } from './components/ae/AeUpdateCrmStep';
import { SdrWorkspace, type SdrProspectTab } from './components/sdr/SdrWorkspace';
import { LeaderWorkspace } from './components/leader/LeaderWorkspace';
import { GoogleSignInPage } from './components/auth/GoogleSignInPage';
import {
  getStoredAuthUser,
  getUserDisplayFirstName,
  getUserInitials,
  GoogleAuthUser,
  signOutGoogleUser,
} from './services/googleAuth';
import {
  CloudSyncState,
  loadWorkspaceFromCloud,
  saveWorkspaceToCloud,
} from './services/cloudStorageClient';
import { computeDealProgress, DealStageNumber } from './utils/dealProgress';
import { computeAccountSignalScore } from './utils/signalScoring';
import { formatAccountPlace, normalizeAccountsOnLoad, resolveMergedAccountId } from './utils/accountNormalization';
import { filterUsableAccountSignals } from './utils/accountSignals';
import { setSellerNameForSignalHygiene } from './utils/signalHygiene';
import { cleanContactIdentity } from './utils/contactHygiene';

const STORAGE_VERSION = 'v3';
const LS_KEYS = {
  accounts: `whyline_${STORAGE_VERSION}_accounts`,
  profile: `whyline_${STORAGE_VERSION}_profile`,
  outreach: `whyline_${STORAGE_VERSION}_outreach`,
  ledger: `whyline_${STORAGE_VERSION}_ledger`,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isAdminOverrideEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('admin') === '1') return true;
    return localStorage.getItem('whyline_admin_mode') === '1';
  } catch {
    return false;
  }
}

const LEGACY_DEMO_CONTACT_NAMES = new Set([
  'tariq al-mansoori',
  'nadia al-harbi',
]);

const SEEDED_DEMO_PROSPECT_IDS = new Set(initialOutreachProspects.map((p) => p.id));

function sanitizeOutreachProspects(
  prospects: OutreachProspect[],
  currentAccounts: AccountRecord[],
  isLiveWorkspace: boolean
): OutreachProspect[] {
  const validAccountIds = new Set(currentAccounts.map((a) => a.id));
  const cleaned: OutreachProspect[] = [];
  const seenPeople = new Set<string>();
  for (const p of prospects) {
    // Real named people only; generic "Senior Leader" titles become the stated role or "Title not public"
    const identity = cleanContactIdentity(p.fullName, p.title, p.publicSnippet);
    if (!identity) continue;
    const accountId = resolveMergedAccountId(p.accountId);
    const personKey = `${accountId}::${identity.fullName.toLowerCase()}`;
    if (seenPeople.has(personKey)) continue;
    seenPeople.add(personKey);
    cleaned.push(
      identity.fullName === p.fullName && identity.title === p.title && accountId === p.accountId
        ? p
        : { ...p, ...identity, accountId }
    );
  }
  return cleaned.filter((p) => {
    const normalizedName = (p.fullName || '').trim().toLowerCase();
    if (LEGACY_DEMO_CONTACT_NAMES.has(normalizedName)) {
      return false;
    }
    if (isLiveWorkspace && !validAccountIds.has(p.accountId)) {
      return false;
    }
    if (SEEDED_DEMO_PROSPECT_IDS.has(p.id) && !validAccountIds.has(p.accountId)) {
      return false;
    }
    return true;
  });
}

const ROLE_STEPS: Record<Exclude<UserRole, 'ae'> | 'setup', Array<{ num: number; label: string; short: string }>> = {
  setup: [
    { num: 1, label: '1. Company', short: 'Company' },
    { num: 2, label: '2. Target ICP', short: 'Target ICP' },
    { num: 3, label: '3. Discovery', short: 'Discovery' },
    { num: 4, label: '4. Ready', short: 'Ready' },
  ],
  sdr: [
    { num: 1, label: 'Call list', short: 'Call list' },
    { num: 2, label: 'Call card', short: 'Call card' },
    { num: 3, label: 'Log the call', short: 'Log call' },
  ],
  leader: [
    { num: 1, label: 'Team performance', short: 'Team' },
    { num: 2, label: 'Deal evidence', short: 'Evidence' },
  ],
  partner: [{ num: 1, label: 'Vendor match', short: 'Vendors' }],
};

const ROLE_TABS: Array<{
  id: UserRole;
  label: string;
  navLabel: string;
  short: string;
  icon: typeof LayoutGrid;
  managerOnly?: boolean;
}> = [
  { id: 'ae', label: 'Accounts · AE / BD', navLabel: 'Accounts', short: 'Accounts', icon: LayoutGrid },
  { id: 'sdr', label: 'Contacts · SDR', navLabel: 'Contacts', short: 'Contacts', icon: Users },
  {
    id: 'leader',
    label: 'Team & Pipeline · Sales Manager',
    navLabel: 'Team',
    short: 'Team',
    icon: LineChart,
    managerOnly: true,
  },
];

const DEAL_WORKFLOW_STAGES: Array<{
  stage: DealStageNumber;
  title: string;
  mobileTitle: string;
  purpose: string;
}> = [
  {
    stage: 1,
    title: 'Prepare Brief',
    mobileTitle: 'Brief',
    purpose: '60-sec pre-call research',
  },
  {
    stage: 2,
    title: 'Meeting Slides',
    mobileTitle: 'Slides',
    purpose: 'Optional 9-slide buyer deck',
  },
  {
    stage: 3,
    title: 'After Meeting',
    mobileTitle: 'After',
    purpose: 'Debrief, recap & reply',
  },
  {
    stage: 4,
    title: 'Qualify Deal',
    mobileTitle: 'Qualify',
    purpose: 'Visual evidence wheel',
  },
  {
    stage: 5,
    title: 'Sync CRM',
    mobileTitle: 'CRM',
    purpose: 'Review & approve CRM record updates',
  },
];

export function App() {
  // Google SSO Authentication Session (gates workspace behind GoogleSignInPage when null)
  const [authUser, setAuthUser] = useState<GoogleAuthUser | null>(() => getStoredAuthUser());
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Core Deal Intelligence State (Account-first, persisted locally)
  const [accounts, setAccounts] = useState<AccountRecord[]>(() =>
    normalizeAccountsOnLoad(
      loadJson(LS_KEYS.accounts, initialAccounts),
      loadJson<Partial<SellerProfile>>(LS_KEYS.profile, {}).icpIndustries || []
    )
  );
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => {
    const loaded = loadJson<AccountRecord[]>(LS_KEYS.accounts, initialAccounts);
    return loaded[0]?.id || initialAccounts[0]?.id || '';
  });
  const [profile, setProfile] = useState<SellerProfile>(() => ({
    ...initialSellerProfile,
    ...loadJson<Partial<SellerProfile>>(LS_KEYS.profile, {}),
  }));

  // Isolated Outreach State (separate from briefs and deal evidence)
  const [outreachProspects, setOutreachProspects] = useState<OutreachProspect[]>(() => {
    const loadedAccounts = loadJson<AccountRecord[]>(LS_KEYS.accounts, initialAccounts);
    const loadedProfile: SellerProfile = {
      ...initialSellerProfile,
      ...loadJson<Partial<SellerProfile>>(LS_KEYS.profile, {}),
    };
    const isLiveWorkspace = Boolean(loadedProfile.setupCompleted);
    const rawProspects = loadJson<OutreachProspect[]>(
      LS_KEYS.outreach,
      isLiveWorkspace ? [] : initialOutreachProspects
    );
    return sanitizeOutreachProspects(rawProspects, loadedAccounts, isLiveWorkspace);
  });
  const [creditLedger, setCreditLedger] = useState<CreditLedgerEntry[]>(() =>
    loadJson(LS_KEYS.ledger, initialCreditLedger)
  );

  // Navigation & Contextual Deal Stage Panel State
  // First-time users without a completed profile are routed directly to Company Setup Step 1.
  const [role, setRole] = useState<UserRole>('ae');
  const [inSetup, setInSetup] = useState<boolean>(() => {
    try {
      const savedRaw = localStorage.getItem(LS_KEYS.profile);
      if (!savedRaw) return true;
      const saved = JSON.parse(savedRaw) as Partial<SellerProfile>;
      return !saved.setupCompleted;
    } catch {
      return true;
    }
  });
  const [openedDealId, setOpenedDealId] = useState<string | null>(null);
  const [aeStage, setAeStage] = useState<DealStageNumber>(1);
  const [aeBriefViewMode, setAeBriefViewMode] = useState<'light' | 'full' | 'signals'>('light');
  const [aeAfterMeetingTab, setAeAfterMeetingTab] = useState<'debrief' | 'recap' | 'reply'>('debrief');
  const [slidesGeneratingAccountId, setSlidesGeneratingAccountId] = useState<string | null>(null);
  const [slidesErrorByAccount, setSlidesErrorByAccount] = useState<Record<string, string | null>>({});
  const [aePortfolioTab, setAePortfolioTab] = useState<AePortfolioTab>('all');
  const [sdrTab, setSdrTab] = useState<SdrProspectTab>('ready');
  const [globalSearch, setGlobalSearch] = useState('');
  const [stepByMode, setStepByMode] = useState<Record<Exclude<UserRole, 'ae'> | 'setup', number>>({
    setup: 1,
    sdr: 1,
    leader: 1,
    partner: 1,
  });

  // Live API Connections (server-managed env vars; admin override only), Profile Menu & Reset Confirmation
  const isAdminMode = useMemo(() => isAdminOverrideEnabled(), []);
  const [connections, setConnections] = useState<ApiConnectionsConfig>(() => getStoredConnections());
  const [, setServerKeysReady] = useState(true);

  useEffect(() => {
    void fetchServerKeyStatus().then((status) => {
      setServerKeysReady(status.exa || status.llm);
    });
  }, []);
  const [phonePreview] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountView, setAccountView] = useState<'accounts' | 'signals_feed'>('accounts');
  const [researchModalTrigger, setResearchModalTrigger] = useState(0);
  const researchButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('idle');
  const [cloudStorageEnabled, setCloudStorageEnabled] = useState(false);

  const cloudHydratedRef = useRef(false);
  const cloudEnabledRef = useRef(false);
  const skipNextCloudSaveRef = useRef(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);

  const visibleRoleTabs = useMemo(
    () => ROLE_TABS.filter((t) => !t.managerOnly || Boolean(profile.isSalesManager)),
    [profile.isSalesManager]
  );

  // Guard: if a non-manager or deprecated partner role is active, return cleanly to Accounts
  useEffect(() => {
    if (role === 'partner' || (role === 'leader' && !profile.isSalesManager)) {
      setRole('ae');
    }
  }, [role, profile.isSalesManager]);

  const activeMode: UserRole | 'setup' = inSetup ? 'setup' : role;

  const exaApiKey = connections.exaApiKey;

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) || accounts[0];
  const openedAccount = openedDealId
    ? accounts.find((a) => a.id === openedDealId) || null
    : null;
  const openedDealProgress = useMemo(
    () => (openedAccount ? computeDealProgress(openedAccount) : null),
    [openedAccount]
  );

  const isAeDealView = !inSetup && role === 'ae' && Boolean(openedAccount);

  const nonAeMode: Exclude<UserRole, 'ae'> | 'setup' = inSetup
    ? 'setup'
    : role === 'ae'
      ? 'sdr'
      : role;
  const currentNonAeStep = stepByMode[nonAeMode];
  const nonAeStepsList = ROLE_STEPS[nonAeMode];

  // Persist live workspace state to instant localStorage cache
  useEffect(() => {
    try {
      localStorage.setItem(LS_KEYS.accounts, JSON.stringify(accounts));
      localStorage.setItem(LS_KEYS.profile, JSON.stringify(profile));
      localStorage.setItem(LS_KEYS.outreach, JSON.stringify(outreachProspects));
      localStorage.setItem(LS_KEYS.ledger, JSON.stringify(creditLedger));
    } catch {
      // ignore storage quota errors
    }
  }, [accounts, profile, outreachProspects, creditLedger]);

  // Hydrate workspace from Google Cloud Storage when signed in
  useEffect(() => {
    if (!authUser) {
      cloudHydratedRef.current = false;
      cloudEnabledRef.current = false;
      skipNextCloudSaveRef.current = false;
      setCloudStorageEnabled(false);
      setCloudSyncState('idle');
      return;
    }

    let cancelled = false;
    cloudHydratedRef.current = false;
    cloudEnabledRef.current = false;
    skipNextCloudSaveRef.current = false;
    setCloudSyncState('loading');

    void (async () => {
      const res = await loadWorkspaceFromCloud(authUser);
      if (cancelled) return;

      if (res.offline) {
        cloudEnabledRef.current = false;
        cloudHydratedRef.current = false;
        setCloudStorageEnabled(false);
        setCloudSyncState('offline');
        return;
      }

      if (!res.enabled) {
        cloudEnabledRef.current = false;
        cloudHydratedRef.current = true;
        setCloudStorageEnabled(false);
        setCloudSyncState('idle');
        return;
      }

      cloudEnabledRef.current = true;
      setCloudStorageEnabled(true);

      if (res.hasCloudData) {
        let hydratedAny = false;
        let effectiveProfile: SellerProfile = profile;
        let effectiveAccounts: AccountRecord[] = accounts;

        if (res.profile && typeof res.profile === 'object') {
          hydratedAny = true;
          const hydratedProfile: SellerProfile = {
            ...initialSellerProfile,
            ...res.profile,
          };
          effectiveProfile = hydratedProfile;
          setProfile(hydratedProfile);
          if (hydratedProfile.setupCompleted || hydratedProfile.website?.trim()) {
            setInSetup(false);
          }
        }
        if (Array.isArray(res.accounts) && res.accounts.length > 0) {
          hydratedAny = true;
          const cloudAccounts = normalizeAccountsOnLoad(
            res.accounts,
            (res.profile as Partial<SellerProfile> | undefined)?.icpIndustries || effectiveProfile.icpIndustries || []
          );
          effectiveAccounts = cloudAccounts;
          setAccounts(cloudAccounts);
          setSelectedAccountId((prev) =>
            cloudAccounts.some((a) => a.id === prev) ? prev : cloudAccounts[0].id
          );
        }

        const isLiveWorkspace = Boolean(
          effectiveProfile.setupCompleted || effectiveProfile.website?.trim()
        );

        if (Array.isArray(res.outreachProspects)) {
          hydratedAny = true;
          setOutreachProspects(
            sanitizeOutreachProspects(res.outreachProspects, effectiveAccounts, isLiveWorkspace)
          );
        } else if (Array.isArray(res.accounts) && res.accounts.length > 0) {
          setOutreachProspects((prev) =>
            sanitizeOutreachProspects(prev, effectiveAccounts, isLiveWorkspace)
          );
        }
        if (Array.isArray(res.creditLedger)) {
          hydratedAny = true;
          setCreditLedger(res.creditLedger);
        }
        if (hydratedAny) {
          skipNextCloudSaveRef.current = true;
        }
      } else {
        // Brand-new signed-in user with no cloud profile -> start in Setup Step 1
        setStepByMode((prev) => ({ ...prev, setup: 1 }));
        setInSetup(true);
      }

      cloudHydratedRef.current = true;
      setCloudSyncState('synced');
    })();

    return () => {
      cancelled = true;
    };
  }, [authUser?.sub, authUser?.email]);

  // Debounced (~1200ms) automatic cloud persistence to GCS after initial hydration
  useEffect(() => {
    if (!authUser || !cloudHydratedRef.current || !cloudEnabledRef.current) {
      return;
    }
    if (skipNextCloudSaveRef.current) {
      skipNextCloudSaveRef.current = false;
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setCloudSyncState('saving');
      void saveWorkspaceToCloud(authUser, {
        profile,
        accounts,
        outreachProspects,
        creditLedger,
      }).then((res) => {
        if (cancelled) return;
        if (res.enabled && res.saved) {
          setCloudSyncState('synced');
        } else if (!res.enabled && !res.offline) {
          cloudEnabledRef.current = false;
          setCloudStorageEnabled(false);
          setCloudSyncState('idle');
        } else {
          setCloudSyncState('offline');
        }
      });
    }, 1200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authUser, accounts, profile, outreachProspects, creditLedger]);

  // Smooth scroll to top on view/stage changes (not on mere portfolio row preview selection)
  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeMode, currentNonAeStep, openedDealId, aeStage, aeAfterMeetingTab]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        const searchInput = searchInputRef.current?.getClientRects().length
          ? searchInputRef.current
          : mainScrollRef.current?.querySelector<HTMLInputElement>('input[type="search"]');
        if (searchInput) {
          event.preventDefault();
          searchInput.focus();
        }
      }
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, []);

  // Close profile settings dropdown on outside click or Escape key
  useEffect(() => {
    if (!profileMenuOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileMenuOpen]);

  const setNonAeStep = (n: number) => {
    setStepByMode((prev) => ({ ...prev, [nonAeMode]: n }));
  };

  const handleOpenDeal = (
    accountId: string,
    stage: DealStageNumber = 1,
    subTab?: 'debrief' | 'recap' | 'reply',
    briefTab?: 'light' | 'full' | 'signals'
  ) => {
    setInSetup(false);
    setRole('ae');
    setSelectedAccountId(accountId);
    setOpenedDealId(accountId);
    setAeStage(stage);
    if (stage === 1) {
      setAeBriefViewMode(briefTab || 'light');
    }
    setAeAfterMeetingTab(subTab || 'debrief');
  };

  const handleCloseDeal = () => {
    setOpenedDealId(null);
  };

  const handleUpdateOpenedAccount = (updater: (acc: AccountRecord) => AccountRecord) => {
    const targetId = openedAccount?.id || selectedAccount?.id;
    if (!targetId) return;
    setAccounts((prev) => prev.map((a) => (a.id === targetId ? updater(a) : a)));
  };

  const handleUpdateAccountById = (id: string, updater: (acc: AccountRecord) => AccountRecord) => {
    setAccounts((prev) => prev.map((a) => (a.id === id ? updater(a) : a)));
  };

  const handleGenerateMeetingSlides = async (
    targetAccount: AccountRecord,
    options?: { preserveEdits?: boolean; startAgain?: boolean }
  ) => {
    const accId = targetAccount.id;
    setSlidesGeneratingAccountId(accId);
    setSlidesErrorByAccount((prev) => ({ ...prev, [accId]: null }));
    try {
      const preserveEdits = options?.startAgain
        ? false
        : options?.preserveEdits ?? Boolean(targetAccount.meetingSlides);
      const deck = await generateMeetingSlidesLive(connections, {
        account: targetAccount,
        sellerProfile: profile,
        presenterName: profile.presenterName || authUser?.name || undefined,
        presenterTitle: profile.presenterTitle || undefined,
        previousDeck: options?.startAgain ? null : targetAccount.meetingSlides || null,
        preserveEdits,
        includeInfographics: targetAccount.meetingSlides?.includeInfographics ?? false,
      });
      handleUpdateAccountById(accId, (acc) => ({
        ...acc,
        meetingSlides: deck,
      }));
    } catch (err) {
      setSlidesErrorByAccount((prev) => ({
        ...prev,
        [accId]: err instanceof Error ? err.message : 'Unable to generate meeting slides.',
      }));
    } finally {
      setSlidesGeneratingAccountId((prev) => (prev === accId ? null : prev));
    }
  };

  const handleDownloadMeetingSlidesPptx = async (targetAccountId: string, deck: MeetingSlidesDeck) => {
    const targetAcc = accounts.find((a) => a.id === targetAccountId);
    // Always re-run Buyer-Safe Privacy Firewall audit on seller-edited decks right before export
    const auditedDeck = targetAcc ? validateAndAuditDeck(deck, targetAcc, profile) : deck;
    await downloadMeetingSlidesPptx(auditedDeck, profile);
    handleUpdateAccountById(targetAccountId, (acc) => {
      if (!acc.meetingSlides) return acc;
      return {
        ...acc,
        meetingSlides: {
          ...auditedDeck,
          analytics: {
            ...auditedDeck.analytics,
            downloadCount: (auditedDeck.analytics.downloadCount || 0) + 1,
            lastDownloadedAt: new Date().toISOString(),
          },
        },
      };
    });
  };

  const handleAddAccount = (newAcc: AccountRecord) => {
    setAccounts((prev) => [newAcc, ...prev]);
  };

  const handleDeleteAccounts = (ids: string[]) => {
    if (!ids.length) return;
    const removeSet = new Set(ids);
    const remaining = accounts.filter((a) => !removeSet.has(a.id));
    setAccounts(remaining);
    setOutreachProspects((prev) => prev.filter((p) => !removeSet.has(p.accountId)));
    if (openedDealId && removeSet.has(openedDealId)) {
      setOpenedDealId(null);
    }
    if (!remaining.some((a) => a.id === selectedAccountId)) {
      setSelectedAccountId(remaining[0]?.id || '');
    }
  };

  const handleReplaceAccounts = (nextAccounts: AccountRecord[]) => {
    if (!nextAccounts.length) return;
    setAccounts(nextAccounts);
    setOutreachProspects((prev) => sanitizeOutreachProspects(prev, nextAccounts, true));
    setSelectedAccountId(nextAccounts[0].id);
    setOpenedDealId(null);
    setAeStage(1);
    setAeAfterMeetingTab('debrief');
  };

  const handleAddSuggestedAccount = async (name: string, domain: string) => {
    const cleanDomain = domain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/.*$/, '');

    // Always run the full 2-stage Deep Pipeline (Exa + SalesMotion + Gemini) so no short baseline briefs are created
    const seedBase = createNewAccountFromExa(
      name.trim(),
      cleanDomain,
      profile.icpIndustries[0] || 'Enterprise',
      profile.icpRegions[0] || 'UAE',
      profile.icpRoles[0] || 'CISO',
      [],
      true
    );
    let created: AccountRecord = { ...seedBase, installedBase: [] };
    const liveRes = await generateLiveBriefV12(connections, {
      account: created,
      sellerProfile: profile,
      researchDepth: 'deep',
      requireFullDeep: true,
    });
    created = applyLiveBriefToAccount(
      created,
      liveRes.brief,
      liveRes.signals,
      profile.companyName
    );

    handleAddAccount(created);
    setSelectedAccountId(created.id);
  };

  const handleRevealContact = (
    prospect: OutreachProspect,
    accountName: string,
    enriched?: { email?: string; phone?: string; provider?: EnrichmentProvider }
  ) => {
    setOutreachProspects((prev) =>
      prev.map((p) =>
        p.id === prospect.id
          ? {
              ...p,
              isRevealed: true,
              revealedEmail: enriched?.email || p.revealedEmail,
              revealedPhone: enriched?.phone || p.revealedPhone,
              provider: enriched?.provider || p.provider,
            }
          : p
      )
    );
    setCreditLedger((prev) => [
      {
        id: `led-${Date.now()}`,
        prospectId: prospect.id,
        prospectName: prospect.fullName,
        accountName,
        provider: enriched?.provider || prospect.provider,
        costUsd: prospect.revealCostUsd,
        revealedAt: new Date().toLocaleString(),
      },
      ...prev,
    ]);
  };

  const handleAddOutreachProspects = (newProspects: OutreachProspect[]) => {
    setOutreachProspects((prev) => {
      const seen = new Set(
        prev.map((p) => `${p.accountId}::${p.fullName.trim().toLowerCase()}`)
      );
      const fresh = newProspects.filter((p) => {
        const normalizedName = p.fullName.trim().toLowerCase();
        if (LEGACY_DEMO_CONTACT_NAMES.has(normalizedName)) return false;
        const key = `${p.accountId}::${normalizedName}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return fresh.length > 0 ? [...fresh, ...prev] : prev;
    });
  };

  const handleResetDemo = () => {
    setConfirmReset(false);
    setAccounts(initialAccounts);
    setSelectedAccountId(initialAccounts[0].id);
    setOpenedDealId(null);
    setAeStage(1);
    setAeAfterMeetingTab('debrief');
    setProfile(initialSellerProfile);
    setOutreachProspects(initialOutreachProspects);
    setCreditLedger(initialCreditLedger);
    Object.values(LS_KEYS).forEach((k) => localStorage.removeItem(k));
  };

  const handleSignOut = () => {
    signOutGoogleUser();
    cloudHydratedRef.current = false;
    cloudEnabledRef.current = false;
    skipNextCloudSaveRef.current = false;
    setCloudStorageEnabled(false);
    setCloudSyncState('idle');
    setAuthUser(null);
    setAvatarFailed(false);
    setProfileMenuOpen(false);
    setMobileMenuOpen(false);
    setConnectionsOpen(false);
    setOpenedDealId(null);
    setInSetup(false);
    setConfirmReset(false);
  };

  const handleNextNonAe = () => {
    const maxStep = nonAeStepsList[nonAeStepsList.length - 1].num;
    if (currentNonAeStep < maxStep) {
      setNonAeStep(currentNonAeStep + 1);
    }
  };

  const activeWorkflowStage =
    DEAL_WORKFLOW_STAGES.find((s) => s.stage === aeStage) || DEAL_WORKFLOW_STAGES[0];
  const completedStagesCount = openedDealProgress
    ? openedDealProgress.stages.filter((s) => s.status === 'done').length
    : 0;

  /* ============================================================================
     FLOATING BOTTOM DOCK (Real Mobile < lg & iPhone 16 Pro Max Preview Frame)
  ============================================================================ */
  const renderBottomDock = (insidePhoneFrame: boolean) => (
    <nav
      aria-label="Mobile role navigation"
      className={
        insidePhoneFrame
          ? 'no-print absolute bottom-4 left-1/2 z-40 w-[calc(100%-24px)] -translate-x-1/2'
          : 'no-print fixed bottom-3 left-1/2 z-40 w-[min(calc(100%-24px),400px)] -translate-x-1/2 pb-safe lg:hidden'
      }
    >
      <LiquidGlassTrack
        activeKey={inSetup ? 'setup' : role}
        variant="violet"
        pillClassName="rounded-full"
        className="glass-dock flex w-full items-center justify-between gap-1 rounded-full p-1.5"
      >
        {visibleRoleTabs.map(({ id, label, short, icon: Icon }) => {
          const active = !inSetup && role === id;
          return (
            <button
              key={id}
              type="button"
              data-liquid-key={id}
              title={label}
              onClick={() => {
                setInSetup(false);
                setRole(id);
              }}
              className={`compact-pill flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-2.5 text-[11.5px] font-semibold transition cursor-pointer ${
                active
                  ? 'text-white'
                  : 'text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{short}</span>
            </button>
          );
        })}
        <button
          type="button"
          data-liquid-key="setup"
          title="Workspace Set up"
          aria-label="Workspace Set up"
          onClick={() => setInSetup((s) => !s)}
          className={`compact-pill flex min-h-[44px] shrink-0 items-center justify-center rounded-full px-3 py-2.5 text-[11.5px] font-semibold transition cursor-pointer ${
            inSetup
              ? 'text-white'
              : 'text-[#4B5563] hover:text-[#111827]'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </LiquidGlassTrack>
    </nav>
  );

  const renderProfileMenu = () => (
    authUser && (
      <div ref={profileMenuRef} className="relative">
        <button
          type="button"
          onClick={() => setProfileMenuOpen((v) => !v)}
          aria-expanded={profileMenuOpen}
          aria-haspopup="menu"
          aria-label="Account and workspace settings"
          title={`${authUser.name} · ${authUser.email}`}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-left text-white hover:bg-white/10"
        >
          {authUser.picture && !avatarFailed ? (
            <img
              src={authUser.picture}
              alt={authUser.name}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-[#C4B5FD]/55"
            />
          ) : (
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#C4B5FD]/50 bg-[#242327] text-[9.5px] font-bold tracking-tight text-[#C4B5FD]">
              {getUserInitials(authUser)}
            </span>
          )}

          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold">{authUser.name}</span>
            <span className="mt-0.5 block truncate text-[11px] text-[#B3B0BF]">{authUser.email}</span>
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
              profileMenuOpen ? 'rotate-180 text-[#C4B5FD]' : 'text-[#A1A1AA]'
            }`}
          />
        </button>

        {profileMenuOpen && (
          <div
            role="menu"
            aria-label="Workspace settings menu"
            className="glass-surface animate-glass-in absolute bottom-full left-0 z-50 mb-2 w-full rounded-xl p-1.5 text-[#111827]"
          >
            {/* Signed-in user header */}
            <div className="flex items-center gap-2.5 border-b border-[#8B5CF6]/20 px-2.5 pb-2.5 pt-2">
              {authUser.picture && !avatarFailed ? (
                <img
                  src={authUser.picture}
                  alt={authUser.name}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-[#8B5CF6]/50"
                />
              ) : (
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#8B5CF6]/50 bg-[#111827] text-xs font-bold tracking-tight text-[#C4B5FD]">
                  {getUserInitials(authUser)}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold leading-tight text-[#111827]">
                  {authUser.name}
                </div>
                <div className="mt-0.5 truncate text-[11px] leading-tight text-[#6B7280]">
                  {authUser.email}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[10.5px] font-medium leading-tight">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      cloudSyncState === 'loading' || cloudSyncState === 'saving'
                        ? 'animate-pulse bg-[#8B5CF6]'
                        : cloudSyncState === 'synced' && cloudStorageEnabled
                          ? 'bg-[#12804A]'
                          : cloudSyncState === 'offline'
                            ? 'bg-[#6D28D9]'
                            : 'bg-[#A1A1AA]'
                    }`}
                  />
                  <span
                    className={`truncate ${
                      cloudSyncState === 'synced' && cloudStorageEnabled
                        ? 'text-[#12804A]'
                        : cloudSyncState === 'loading' || cloudSyncState === 'saving'
                          ? 'text-[#6D28D9]'
                          : 'text-[#6B7280]'
                    }`}
                  >
                    {cloudSyncState === 'loading' || cloudSyncState === 'saving'
                      ? 'Syncing to Google Cloud…'
                      : cloudSyncState === 'synced' && cloudStorageEnabled
                        ? 'Cloud Storage synced'
                        : cloudSyncState === 'offline'
                          ? 'Local cache (cloud offline)'
                          : 'Local cache'}
                  </span>
                </div>
              </div>
            </div>

            {/* Settings actions */}
            <div className="space-y-0.5 py-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setInSetup(true);
                  setProfileMenuOpen(false);
                  setMobileMenuOpen(false);
                }}
                className={`group flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition cursor-pointer ${
                  inSetup
                    ? 'bg-[#F3EFFE]/90 text-[#111827] ring-1 ring-[#8B5CF6]/35'
                    : 'text-[#111827] hover:bg-white/80'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                  <span className="truncate">Company &amp; ICP Setup</span>
                </span>
                {inSetup && (
                  <span className="shrink-0 rounded-md border border-[#8B5CF6]/45 bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#5B21B6]">
                    Active
                  </span>
                )}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfile((prev) => ({ ...prev, isSalesManager: !prev.isSalesManager }));
                }}
                className="group flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#111827] transition hover:bg-white/80 cursor-pointer"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <LineChart className="h-3.5 w-3.5 shrink-0 text-[#7C3AED]" />
                  <span className="truncate">Sales Manager Mode (Team)</span>
                </span>
                <span
                  className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                    profile.isSalesManager
                      ? 'border border-[#12804A]/30 bg-[#E7F8EE] text-[#12804A]'
                      : 'border border-[#ECEEF4] bg-[#F3EFFE] text-[#6B7280]'
                  }`}
                >
                  {profile.isSalesManager ? 'On' : 'Off'}
                </span>
              </button>

              {isAdminMode && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    setConnectionsOpen(true);
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold hover:bg-[#F3EFFE]"
                >
                  <Plug className="h-3.5 w-3.5 text-[#7C3AED]" /> Admin API Overrides
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setConfirmReset(true);
                  setProfileMenuOpen(false);
                }}
                className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#111827] transition hover:bg-white/80 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0 text-[#6B7280] transition group-hover:text-[#111827]" />
                <span className="truncate">Reset Workspace</span>
              </button>
            </div>

            {/* Divider */}
            <div className="my-1 border-t border-[#8B5CF6]/20" />

            {/* Sign out */}
            <button
              type="button"
              role="menuitem"
              onClick={handleSignOut}
              className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#6D28D9] transition hover:bg-[#F3EFFE]/80 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0 text-[#6D28D9]" />
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>
    )
  );

  const onAccountsPage = !inSetup && role === 'ae' && !isAeDealView;
  const onSignalsFeedPage = onAccountsPage && accountView === 'signals_feed';
  const workspaceTitle = inSetup
    ? 'Workspace Setup'
    : isAeDealView
      ? openedAccount?.name
      : onSignalsFeedPage
        ? 'Signal Feed'
        : visibleRoleTabs.find((tab) => tab.id === role)?.navLabel || 'Accounts';
  const activeApproachAccounts = accounts.filter((account) => isApproachNowVerdict(account.timingVerdict)).length;
  // Matches the Accounts view: only the top 3 active accounts carry the "Act now" call
  const readyAccounts = Math.min(3, activeApproachAccounts);
  setSellerNameForSignalHygiene(profile.companyName);
  // Same rule as the Accounts page: the top 3 active accounts by signal score are "Act now"
  const topActNowIds = useMemo(() => {
    return new Set(
      accounts
        .filter((account) => isApproachNowVerdict(account.timingVerdict))
        .map((account) => ({ id: account.id, score: computeAccountSignalScore(account, profile).score }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map((x) => x.id)
    );
  }, [accounts, profile]);
  const totalLiveSignalsCount = useMemo(
    () =>
      accounts.reduce(
        (sum, account) => sum + filterUsableAccountSignals(account, account.signals).length,
        0
      ),
    [accounts]
  );
  const readinessSegments = accounts.length ? Math.round((readyAccounts / accounts.length) * 16) : 0;
  const launchResearch = () => {
    setInSetup(false);
    setRole('ae');
    setOpenedDealId(null);
    setAccountView('accounts');
    setResearchModalTrigger((n) => n + 1);
  };

  const renderSidebar = (compactPhone = false) => (
    <>
      {mobileMenuOpen && (
        <button
          type="button"
          aria-label="Close workspace navigation"
          onClick={() => setMobileMenuOpen(false)}
          className={`fixed inset-0 z-50 bg-[#110F18]/45 ${compactPhone ? '' : 'lg:hidden'}`}
        />
      )}
      <aside
        aria-label="Workspace navigation"
        className={`workspace-sidebar no-print w-[244px] shrink-0 flex-col text-white
          ${mobileMenuOpen ? 'fixed inset-y-0 left-0 z-[60] flex' : 'hidden'}
          ${compactPhone ? '' : 'lg:sticky lg:top-0 lg:z-auto lg:flex lg:h-screen'}`}
      >
        <div className="flex h-20 shrink-0 items-center justify-between px-5">
          <button
            type="button"
            onClick={() => {
              setRole('ae');
              setInSetup(false);
              setOpenedDealId(null);
              setMobileMenuOpen(false);
            }}
            className="flex cursor-pointer items-center gap-2.5 font-display text-[22px] font-bold"
          >
            <span className="grid size-8 place-items-center rounded-[10px] bg-[#A78BFA]/20 text-[#DDD6FE]">
              <Asterisk className="size-5" strokeWidth={2.75} />
            </span>
            WhyLine
          </button>
          <button type="button" aria-label="Close menu" onClick={() => setMobileMenuOpen(false)} className={compactPhone ? '' : 'lg:hidden'}>
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3">
          <LiquidGlassTrack
            as="nav"
            aria-label="Primary navigation"
            activeKey={inSetup ? 'setup' : onSignalsFeedPage ? 'signals_feed' : role}
            variant="sidebar"
            pillClassName="rounded-xl"
            className="space-y-1"
          >
            {visibleRoleTabs.map(({ id, navLabel, icon: Icon }) => {
              const isNavCurrent =
                !inSetup &&
                role === id &&
                (id !== 'ae' || Boolean(openedAccount) || accountView === 'accounts');
              return (
                <div key={id} className="space-y-1">
                  <button
                    type="button"
                    data-liquid-key={id}
                    aria-current={isNavCurrent ? 'page' : undefined}
                    onClick={() => {
                      setInSetup(false);
                      setRole(id);
                      setOpenedDealId(null);
                      if (id === 'ae') setAccountView('accounts');
                      setMobileMenuOpen(false);
                    }}
                    className="workspace-nav-item"
                  >
                    <Icon className="size-[18px]" /> {navLabel}
                  </button>
                  {id === 'ae' && (
                    <div className="ml-4 space-y-0.5 border-l border-white/10 pl-3 pt-0.5 pb-1">
                      <button
                        type="button"
                        data-liquid-key="signals_feed"
                        aria-current={onSignalsFeedPage ? 'page' : undefined}
                        onClick={() => {
                          setInSetup(false);
                          setRole('ae');
                          setOpenedDealId(null);
                          setAccountView('signals_feed');
                          setMobileMenuOpen(false);
                        }}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-[13px] font-medium transition ${
                          onSignalsFeedPage
                            ? 'text-white'
                            : 'text-[#A1A1AA] hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <Radio className={`size-3.5 shrink-0 ${onSignalsFeedPage ? 'text-[#3DD29D]' : 'text-[#8B5CF6]'}`} />
                          <span className="truncate">Signal Feed</span>
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                            onSignalsFeedPage ? 'bg-[#A78BFA]/25 text-[#E9D5FF]' : 'bg-white/10 text-[#C4B5FD]'
                          }`}
                        >
                          {totalLiveSignalsCount}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          launchResearch();
                          setMobileMenuOpen(false);
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] font-medium text-[#A1A1AA] transition hover:bg-white/[0.06] hover:text-white"
                      >
                        <Plus className="size-3.5 shrink-0 text-[#C4B5FD]" />
                        <span className="truncate">Research Account</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              data-liquid-key="setup"
              aria-current={inSetup ? 'page' : undefined}
              onClick={() => { setInSetup(true); setMobileMenuOpen(false); }}
              className="workspace-nav-item"
            >
              <SlidersHorizontal className="size-[18px]" /> Setup
            </button>
          </LiquidGlassTrack>
          {renderDealNavigation()}
        </div>
        <div className="shrink-0 space-y-2 px-3 pb-3 pt-3">
          <section className="rounded-2xl border border-white/15 bg-[#A78BFA]/10 p-3.5">
            <h2 className="font-display text-sm font-bold">Account Readiness</h2>
            <p className="mt-1 text-[11px] text-[#D1CBDF]">{readyAccounts > 0
                ? `Top ${readyAccounts} act now · ${activeApproachAccounts} of ${accounts.length} active`
                : `0 of ${accounts.length} accounts active`}</p>
            <div className="my-3 grid h-4 grid-cols-[repeat(16,minmax(0,1fr))] gap-[3px]" aria-hidden="true">
              {Array.from({ length: 16 }, (_, index) => (
                <span key={index} className={`rounded-full ${index < readinessSegments ? 'bg-[#A78BFA]' : 'bg-white/15'}`} />
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                if (onAccountsPage) launchResearch();
                else setInSetup(true);
                setMobileMenuOpen(false);
              }}
              className="cursor-pointer rounded-lg border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-semibold transition hover:bg-white/15"
            >
              {onAccountsPage ? '+ Research Account' : 'Manage Setup'}
            </button>
          </section>
          {renderProfileMenu()}
        </div>
      </aside>
    </>
  );

  const renderTopNavBar = (compactPhone: boolean) => (
    <header className="no-print sticky top-0 z-30 border-b border-[#ECEEF4] bg-white/95 backdrop-blur-md">
      <div className={`flex items-center justify-between gap-2 sm:gap-4 ${compactPhone ? 'min-h-12 px-3' : 'h-16 px-4 sm:px-6'}`}>
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            aria-label="Open workspace navigation"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen(true)}
            className={`grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-[#F3EFFE] ${compactPhone ? '' : 'lg:hidden'}`}
          >
            <Menu className="size-5" />
          </button>
          {isAeDealView && (
            <button type="button" aria-label="Back to Accounts" onClick={handleCloseDeal} className="hidden size-8 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-[#F3EFFE] lg:grid">
              <ArrowLeft className="size-4" />
            </button>
          )}
          <h1 className="truncate font-display text-xl font-bold sm:text-2xl">{workspaceTitle}</h1>
        </div>
        <div className={`relative w-full max-w-[350px] ${compactPhone ? 'hidden' : 'hidden md:block'}`}>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#6B7280]" />
          <input
            ref={searchInputRef}
            type="search"
            aria-label="Search workspace"
            value={globalSearch}
            onChange={(event) => setGlobalSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (inSetup || isAeDealView || role === 'leader')) {
                setInSetup(false);
                setRole('ae');
                setOpenedDealId(null);
              }
            }}
            placeholder={!inSetup && role === 'sdr' ? 'Search contacts' : 'Search accounts and signals'}
            className="h-10 w-full rounded-xl border border-[#E8EAF0] bg-[#F5F6FA] pl-9 pr-14 text-sm text-[#111827] placeholder:text-[#6B7280]"
          />
          <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md border border-[#ECEEF4] bg-white px-1.5 py-0.5 text-[11px] text-[#6B7280]">⌘ K</kbd>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label={
              totalLiveSignalsCount > 0
                ? `Live Signals Feed (${totalLiveSignalsCount} tracked signals)`
                : 'Live Signals Feed'
            }
            title={
              totalLiveSignalsCount > 0
                ? `Live Signals Feed · ${totalLiveSignalsCount} active signals`
                : 'Live Signals Feed'
            }
            onClick={() => {
              setInSetup(false);
              setRole('ae');
              setOpenedDealId(null);
              setAccountView('signals_feed');
            }}
            className={`relative grid size-9 cursor-pointer place-items-center rounded-xl transition ${
              onSignalsFeedPage
                ? 'bg-[#F3EFFE] text-[#6D28D9]'
                : 'text-[#4B5563] hover:bg-[#F3EFFE] hover:text-[#6D28D9]'
            }`}
          >
            <Bell className="size-[18px]" />
            {totalLiveSignalsCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute right-2 top-2 size-2 rounded-full bg-[#7C3AED] ring-2 ring-white"
              />
            )}
          </button>
          {profile.isSalesManager && (
            <button
              type="button"
              aria-pressed={!inSetup && role === 'leader'}
              onClick={() => {
                const nextRole = !inSetup && role === 'leader' ? 'ae' : 'leader';
                setRole(nextRole);
                setOpenedDealId(null);
                setInSetup(false);
                if (nextRole === 'leader') {
                  setStepByMode((prev) => ({ ...prev, leader: 1 }));
                }
              }}
              className={`hidden cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition sm:inline-flex ${
                !inSetup && role === 'leader'
                  ? 'bg-[#6D28D9] text-white shadow-xs'
                  : 'bg-[#F3EFFE] text-[#6D28D9] hover:bg-[#EDE9FE]'
              }`}
            >
              <LineChart className="size-3.5" />
              Team
            </button>
          )}
          {onAccountsPage && (
            <button type="button" onClick={launchResearch} className={`btn-champagne cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold ${compactPhone ? 'hidden' : 'hidden lg:inline-flex'}`}>
              <Plus className="size-4" /> Research Account
            </button>
          )}
        </div>
      </div>

      {/* Mobile / iPhone 16 Pro Max Trackable 4-Stage Workflow Bar Inside Opened Deal */}
      {isAeDealView && openedAccount && openedDealProgress && (
        <div className={`mt-2 space-y-1.5 ${compactPhone ? 'block' : 'lg:hidden'}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseDeal}
              className="compact-pill btn-parchment inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-[#111827] cursor-pointer active:scale-95"
            >
              <ArrowLeft className="h-3 w-3 text-[#7C3AED]" /> Portfolio
            </button>
            <span className="min-w-0 flex-1 truncate text-right font-display text-[13px] font-semibold leading-tight text-[#111827]">
              {openedAccount.name}
            </span>
          </div>
          <div className="glass-pill grid grid-cols-5 gap-1 rounded-xl p-1">
            {DEAL_WORKFLOW_STAGES.map((wf) => {
              const stageInfo = openedDealProgress.stages.find((s) => s.stage === wf.stage);
              const active = aeStage === wf.stage;
              const isDone = stageInfo?.status === 'done';
              const isAttention = stageInfo?.status === 'attention';
              return (
                <button
                  key={wf.stage}
                  type="button"
                  onClick={() => {
                    if (wf.stage === 3 && aeStage !== 3) {
                      setAeAfterMeetingTab('debrief');
                    }
                    setAeStage(wf.stage);
                  }}
                  className={`compact-pill inline-flex items-center justify-center gap-1 rounded-lg px-1 py-1 text-[10.5px] font-semibold transition cursor-pointer active:scale-95 ${
                    active
                      ? 'btn-claret'
                      : isDone
                        ? 'bg-[#E7F8EE]/90 text-[#12804A]'
                        : isAttention
                          ? 'bg-[#F3EFFE]/90 text-[#5B21B6]'
                          : 'text-[#4B5563] hover:bg-white/75'
                  }`}
                >
                  <span
                    className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] text-[9px] font-bold ${
                      active
                        ? 'bg-[#8B5CF6]/25 text-[#C4B5FD]'
                        : isDone
                          ? 'bg-gradient-to-b from-[#19674B] to-[#12804A] text-white shadow-2xs'
                          : isAttention
                            ? 'border border-[#8B5CF6] bg-[#F3EFFE] text-[#7C3AED]'
                            : 'bg-[#ECEEF4] text-[#4B5563]'
                    }`}
                  >
                    {isDone ? <Check className="h-2 w-2 stroke-[3]" /> : wf.stage}
                  </span>
                  <span className="truncate">{wf.mobileTitle}</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 px-0.5 text-[10.5px] leading-tight text-[#4B5563]">
            <span className="truncate font-semibold text-[#111827]">
              {activeWorkflowStage.stage}. {activeWorkflowStage.title}
              <span className="font-normal text-[#6B7280]"> · {activeWorkflowStage.purpose}</span>
            </span>
            <span className="shrink-0 font-semibold text-[#12804A] tabular-nums">
              {completedStagesCount}/4 done
            </span>
          </div>
        </div>
      )}

      {/* Mobile / iPhone Non-AE Step Strip (suppressed in Setup & simplified SDR Prospecting view) */}
      {!inSetup && role !== 'ae' && role !== 'sdr' && (
        <div className={`mt-2 ${compactPhone ? 'block' : 'lg:hidden'}`}>
          <div className="glass-pill flex items-center gap-1 overflow-x-auto rounded-xl p-1 no-scrollbar">
            {nonAeStepsList.map((st) => {
              const active = currentNonAeStep === st.num;
              const done = currentNonAeStep > st.num;
              return (
                <button
                  key={st.num}
                  type="button"
                  onClick={() => setNonAeStep(st.num)}
                  className={`compact-pill inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? 'btn-claret'
                      : done
                        ? 'bg-[#E7F8EE] text-[#12804A]'
                        : 'text-[#4B5563]'
                  }`}
                >
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] text-[10px] font-bold ${
                      active
                        ? 'bg-[#8B5CF6]/25 text-[#C4B5FD]'
                        : done
                          ? 'bg-[#12804A] text-white'
                          : 'bg-[#ECEEF4] text-[#4B5563]'
                    }`}
                  >
                    {done ? <Check className="h-2.5 w-2.5" /> : st.num}
                  </span>
                  {st.short}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );

  /* ============================================================================
     DESKTOP NON-AE STEP BAR (Leader / Partners — SDR uses a single clean prospect view)
  ============================================================================ */
  const renderDesktopNonAeStepBar = () => {
    if (phonePreview || inSetup || role === 'ae' || role === 'sdr') return null;
    const nextStepObj = nonAeStepsList.find((s) => s.num === currentNonAeStep + 1);
    return (
      <div className="no-print mb-5 hidden lg:flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#8B5CF6]/30 bg-[#F8F9FC]/85 px-4 py-2.5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-2">
          <span className="eyebrow-rule mr-1">
            {role === 'leader' ? 'SALES LEADER' : 'PARTNER ECOSYSTEM'}
          </span>
          <div className="glass-pill inline-flex items-center gap-1 rounded-xl p-1">
            {nonAeStepsList.map((st) => {
              const active = currentNonAeStep === st.num;
              const done = currentNonAeStep > st.num;
              return (
                <button
                  key={st.num}
                  type="button"
                  onClick={() => setNonAeStep(st.num)}
                  className={`compact-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'btn-claret'
                      : done
                        ? 'bg-[#E7F8EE] text-[#12804A]'
                        : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] text-[10px] font-bold ${
                      active
                        ? 'bg-[#8B5CF6]/25 text-[#C4B5FD]'
                        : done
                          ? 'bg-[#12804A] text-white'
                          : 'bg-[#ECEEF4] text-[#4B5563]'
                    }`}
                  >
                    {done ? <Check className="h-2.5 w-2.5" /> : st.num}
                  </span>
                  {st.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {nextStepObj && (
            <button
              type="button"
              onClick={handleNextNonAe}
              className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
            >
              Next: {nextStepObj.short}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  /* ============================================================================
     WORKSPACE CONTENT BODY (Shared between Desktop & iPhone 16 Pro Max)
  ============================================================================ */
  const renderWorkspaceContent = () => (
    <div
      key={activeMode}
      className="animate-glass-in min-w-0 flex-1"
    >
      {/* Mobile/Tablet compact deal back breadcrumb (on Desktop lg+, the Left Deal Navbar owns full deal navigation & progress) */}
      {!phonePreview && isAeDealView && openedAccount && openedDealProgress && (
        <div className="glass-card no-print mb-4 flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 lg:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={handleCloseDeal}
              className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111827] cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3 text-[#7C3AED]" /> Accounts
            </button>
            <AccountLogo name={openedAccount.name} domain={openedAccount.domain} size="sm" />
            <span className="truncate font-display text-sm font-semibold text-[#111827]">
              {openedAccount.name}
            </span>
          </div>
          <span className="shrink-0 rounded-md border border-[#12804A]/25 bg-[#E7F8EE]/90 px-2 py-0.5 text-[11px] font-semibold text-[#12804A] tabular-nums">
            {completedStagesCount}/5 done
          </span>
        </div>
      )}

      {renderDesktopNonAeStepBar()}

      {inSetup ? (
        <SetupWizard
          step={currentNonAeStep}
          setStep={setNonAeStep}
          profile={profile}
          setProfile={setProfile}
          exaApiKey={exaApiKey}
          connections={connections}
          accountCount={accounts.length}
          onAddSuggestedAccount={handleAddSuggestedAccount}
          onReplaceWorkspaceAccounts={handleReplaceAccounts}
          onStartRole={(r) => {
            const targetRole: UserRole = r === 'partner' ? 'ae' : r;
            setProfile((prev) => ({
              ...prev,
              setupCompleted: true,
              ...(targetRole === 'leader' ? { isSalesManager: true } : {}),
            }));
            setInSetup(false);
            setRole(targetRole);
            setOpenedDealId(null);
            if (targetRole === 'leader') {
              setStepByMode((prev) => ({ ...prev, leader: 1 }));
            }
          }}
        />
      ) : role === 'ae' ? (
        !openedAccount ? (
          <AeAccountsStep
            accounts={accounts}
            selectedAccountId={selectedAccount?.id}
            onSelectAccount={setSelectedAccountId}
            sellerProfile={profile}
            firstName={authUser ? getUserDisplayFirstName(authUser) : undefined}
            researchButtonRef={researchButtonRef}
            openResearchTrigger={researchModalTrigger}
            viewMode={accountView}
            onChangeViewMode={setAccountView}
            connections={connections}
            exaApiKey={exaApiKey}
            isCompactPhone={phonePreview}
            calmMode={true}
            activeTab={aePortfolioTab}
            onChangeTab={setAePortfolioTab}
            externalSearchQuery={globalSearch}
            onChangeSearchQuery={setGlobalSearch}
            onOpenDeal={handleOpenDeal}
            onAddAccount={handleAddAccount}
            onUpdateAccountById={handleUpdateAccountById}
            onDeleteAccounts={handleDeleteAccounts}
          />
        ) : (
          <>
            {aeStage === 1 && (
              <AeBriefStep
                key={openedAccount.id}
                account={openedAccount}
                sellerProfile={profile}
                isTopActNow={topActNowIds.has(openedAccount.id)}
                framework={profile.framework}
                customFrameworkName={profile.customFrameworkName}
                exaApiKey={exaApiKey}
                connections={connections}
                viewMode={aeBriefViewMode}
                onChangeViewMode={setAeBriefViewMode}
                onUpdateAccount={handleUpdateOpenedAccount}
                isGeneratingSlides={slidesGeneratingAccountId === openedAccount.id}
                onOpenMeetingSlides={(opts) => {
                  setAeStage(2);
                  if (opts?.autoGenerate) {
                    void handleGenerateMeetingSlides(openedAccount, {
                      preserveEdits: opts.preserveEdits,
                    });
                  }
                }}
                onNextStep={() => {
                  setAeAfterMeetingTab('debrief');
                  setAeStage(3);
                }}
              />
            )}
            {aeStage === 2 && (
              <div className="rr-band-white mt-5 pt-7 pb-10">
                <AeMeetingSlidesStep
                  key={openedAccount.id}
                  account={openedAccount}
                  sellerProfile={profile}
                  authUser={authUser}
                  isGenerating={slidesGeneratingAccountId === openedAccount.id}
                  generationError={slidesErrorByAccount[openedAccount.id] || null}
                  onGenerateDeck={(opts) => {
                    void handleGenerateMeetingSlides(openedAccount, opts);
                  }}
                  onUpdateDeck={(updater) =>
                    handleUpdateOpenedAccount((acc) =>
                      acc.meetingSlides ? { ...acc, meetingSlides: updater(acc.meetingSlides) } : acc
                    )
                  }
                  onDownloadPptx={(deck) => handleDownloadMeetingSlidesPptx(openedAccount.id, deck)}
                  onBackToBrief={() => setAeStage(1)}
                  onOpenSetupBranding={() => {
                    setInSetup(true);
                    setStepByMode((prev) => ({ ...prev, setup: 1 }));
                  }}
                  onNextStep={() => {
                    setAeAfterMeetingTab('debrief');
                    setAeStage(3);
                  }}
                />
              </div>
            )}
            {aeStage === 3 && (
              <div className="rr-band-white mt-5 pt-7 pb-10">
                <AeAfterMeetingStep
                  key={openedAccount.id}
                  account={openedAccount}
                  sellerProfile={profile}
                  connections={connections}
                  authUser={authUser}
                  initialSubTab={aeAfterMeetingTab}
                  onSubTabChange={setAeAfterMeetingTab}
                  onUpdateAccount={handleUpdateOpenedAccount}
                  onNextStep={() => setAeStage(4)}
                />
              </div>
            )}
            {aeStage === 4 && (
              <div className="rr-band-white mt-5 pt-7 pb-10">
                <AeQualificationStep
                  key={openedAccount.id}
                  account={openedAccount}
                  framework={profile.framework}
                  customCriteria={profile.customFrameworkCriteria}
                  customFrameworkName={profile.customFrameworkName}
                  onChangeFramework={(fw) => setProfile((p) => ({ ...p, framework: fw }))}
                  onSaveCustomCriteria={(criteria, name) =>
                    setProfile((p) => ({
                      ...p,
                      framework: 'CUSTOM',
                      customFrameworkCriteria: criteria,
                      ...(name ? { customFrameworkName: name } : {}),
                    }))
                  }
                  onUpdateAccount={handleUpdateOpenedAccount}
                  onNextStep={() => setAeStage(5)}
                />
              </div>
            )}
            {aeStage === 5 && (
              <div className="rr-band-white mt-5 pt-7 pb-10">
                <AeUpdateCrmStep
                  key={openedAccount.id}
                  account={openedAccount}
                  profile={profile}
                  connections={connections}
                  onBackToAccounts={handleCloseDeal}
                  onPrevStage={() => setAeStage(4)}
                  onUpdateAccount={handleUpdateOpenedAccount}
                />
              </div>
            )}
          </>
        )
      ) : role === 'sdr' ? (
        <SdrWorkspace
          step={currentNonAeStep}
          setStep={setNonAeStep}
          accounts={accounts}
          selectedAccount={selectedAccount}
          onSelectAccount={setSelectedAccountId}
          profile={profile}
          exaApiKey={exaApiKey}
          connections={connections}
          outreachProspects={outreachProspects}
          creditLedger={creditLedger}
          activeTab={sdrTab}
          onChangeTab={setSdrTab}
          externalSearchQuery={globalSearch}
          onChangeSearchQuery={setGlobalSearch}
          onRevealContact={handleRevealContact}
          onAddOutreachProspects={handleAddOutreachProspects}
        />
      ) : role === 'leader' && profile.isSalesManager ? (
        <LeaderWorkspace
          step={currentNonAeStep}
          setStep={setNonAeStep}
          accounts={accounts}
          framework={profile.framework}
          customCriteria={profile.customFrameworkCriteria}
          customFrameworkName={profile.customFrameworkName}
          onJumpToAccountBrief={(id) => handleOpenDeal(id, 1)}
        />
      ) : (
        <AeAccountsStep
          accounts={accounts}
          selectedAccountId={selectedAccount?.id}
          onSelectAccount={setSelectedAccountId}
          sellerProfile={profile}
          firstName={authUser ? getUserDisplayFirstName(authUser) : undefined}
          researchButtonRef={researchButtonRef}
          openResearchTrigger={researchModalTrigger}
          viewMode={accountView}
          onChangeViewMode={setAccountView}
          connections={connections}
          exaApiKey={exaApiKey}
          isCompactPhone={phonePreview}
          calmMode={true}
          activeTab={aePortfolioTab}
          onChangeTab={setAePortfolioTab}
          externalSearchQuery={globalSearch}
          onChangeSearchQuery={setGlobalSearch}
          onOpenDeal={handleOpenDeal}
          onAddAccount={handleAddAccount}
          onUpdateAccountById={handleUpdateAccountById}
          onDeleteAccounts={handleDeleteAccounts}
        />
      )}
    </div>
  );

  function renderDealNavigation() {
    if (!isAeDealView || !openedAccount || !openedDealProgress) return null;

    const dealValueUsd = openedAccount.qualification?.dealValueUsd || 0;
    const formattedValue =
      dealValueUsd <= 0
        ? 'Value not set'
        : dealValueUsd >= 1_000_000
        ? `$${(dealValueUsd / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
        : dealValueUsd >= 1_000
          ? `$${Math.round(dealValueUsd / 1_000)}k`
          : `$${Math.round(dealValueUsd)}`;

    const qualPct =
      openedDealProgress.totalLettersCount > 0
        ? Math.round(
            (openedDealProgress.confirmedLettersCount / openedDealProgress.totalLettersCount) * 100
          )
        : 0;

    const openedSignalScore = computeAccountSignalScore(openedAccount, profile);

    type DealMenuItem = {
      id: string;
      label: string;
      icon: typeof FileText;
      active: boolean;
      statusLabel?: string;
      statusTone?: 'done' | 'attention' | 'neutral';
      onClick: () => void;
    };

    const menuSections: Array<{ title: string; stageNum: DealStageNumber; items: DealMenuItem[] }> = [
      {
        title: 'Brief',
        stageNum: 1,
        items: [
          {
            id: 'brief-overview',
            label: '60-Sec Overview',
            icon: Zap,
            active: aeStage === 1 && aeBriefViewMode === 'light',
            statusLabel: openedDealProgress.briefReady ? 'Ready' : 'Draft',
            statusTone: openedDealProgress.briefReady ? 'done' : 'attention',
            onClick: () => {
              setAeStage(1);
              setAeBriefViewMode('light');
            },
          },
          {
            id: 'brief-full',
            label: 'Full Brief',
            icon: FileText,
            active: aeStage === 1 && aeBriefViewMode === 'full',
            statusLabel: `${openedAccount.brief.sections.length} sections`,
            statusTone: 'neutral',
            onClick: () => {
              setAeStage(1);
              setAeBriefViewMode('full');
            },
          },
          {
            id: 'brief-signals',
            label: 'Buying Signals',
            icon: Activity,
            active: aeStage === 1 && aeBriefViewMode === 'signals',
            statusLabel: `${openedSignalScore.score}/100`,
            statusTone:
              openedSignalScore.tier === 'high_convergence'
                ? 'done'
                : openedSignalScore.tier === 'emerging'
                  ? 'attention'
                  : 'neutral',
            onClick: () => {
              setAeStage(1);
              setAeBriefViewMode('signals');
            },
          },
        ],
      },
      {
        title: 'Meeting Slides',
        stageNum: 2,
        items: [
          {
            id: 'stage-slides',
            label: 'Meeting Slides',
            icon: Presentation,
            active: aeStage === 2,
            statusLabel: openedDealProgress.slidesReady
              ? `${
                  openedAccount.meetingSlides?.includeSlide7 &&
                  openedAccount.meetingSlides?.slides?.slide7
                    ? 9
                    : 8
                } slides`
              : 'Optional',
            statusTone: openedDealProgress.slidesReady ? 'done' : 'neutral',
            onClick: () => setAeStage(2),
          },
        ],
      },
      {
        title: 'After Meeting',
        stageNum: 3,
        items: [
          {
            id: 'after-debrief',
            label: 'Meeting Debrief',
            icon: Mic,
            active: aeStage === 3 && aeAfterMeetingTab === 'debrief',
            statusLabel: openedDealProgress.debriefDone ? 'Done' : 'Due',
            statusTone: openedDealProgress.debriefDone ? 'done' : 'attention',
            onClick: () => {
              setAeStage(3);
              setAeAfterMeetingTab('debrief');
            },
          },
          {
            id: 'after-recap',
            label: 'Follow-Up Recap',
            icon: Mail,
            active: aeStage === 3 && aeAfterMeetingTab === 'recap',
            statusLabel: openedDealProgress.recapReady ? 'Ready' : 'Draft',
            statusTone: openedDealProgress.recapReady ? 'done' : 'neutral',
            onClick: () => {
              setAeStage(3);
              setAeAfterMeetingTab('recap');
            },
          },
          {
            id: 'after-reply',
            label: 'Buyer Reply',
            icon: MessageSquare,
            active: aeStage === 3 && aeAfterMeetingTab === 'reply',
            statusLabel: openedDealProgress.replyVerified ? 'Verified' : 'Awaiting',
            statusTone: openedDealProgress.replyVerified ? 'done' : 'neutral',
            onClick: () => {
              setAeStage(3);
              setAeAfterMeetingTab('reply');
            },
          },
        ],
      },
      {
        title: 'Qualification',
        stageNum: 4,
        items: [
          {
            id: 'stage-qualify',
            label: 'Qualification Wheel',
            icon: ShieldCheck,
            active: aeStage === 4,
            statusLabel: `${openedDealProgress.confirmedLettersCount}/${openedDealProgress.totalLettersCount}`,
            statusTone:
              openedDealProgress.confirmedLettersCount >= 4
                ? 'done'
                : openedDealProgress.confirmedLettersCount > 0
                  ? 'attention'
                  : 'neutral',
            onClick: () => setAeStage(4),
          },
        ],
      },
      {
        title: 'Update CRM',
        stageNum: 5,
        items: [
          {
            id: 'stage-crm',
            label: 'Update CRM',
            icon: Database,
            active: aeStage === 5,
            statusLabel: openedDealProgress.crmSynced
              ? 'Synced'
              : openedDealProgress.crmPendingCount > 0
                ? `${openedDealProgress.crmPendingCount} pending`
                : 'Idle',
            statusTone: openedDealProgress.crmSynced
              ? 'done'
              : openedDealProgress.crmPendingCount > 0
                ? 'attention'
                : 'neutral',
            onClick: () => setAeStage(5),
          },
        ],
      },
    ];

    return (
      <aside
        aria-label="Deal navigation and progress"
        className="no-print mt-4 flex flex-col gap-4 border-t border-white/10 py-4 text-[#F8F9FC]"
      >
        <div className="space-y-4">
          {/* Top Bar: Back to Accounts + Quick Account Switcher */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseDeal}
              className="compact-pill inline-flex items-center gap-1.5 rounded-lg border border-white/14 bg-white/[0.07] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#ECEEF4] transition hover:border-[#C4B5FD]/45 hover:bg-white/[0.12] hover:text-white cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#C4B5FD]" />
              <span>Back to Accounts</span>
            </button>

            <select
              title="Switch opened account"
              aria-label="Switch opened account"
              value={openedAccount.id}
              onChange={(e) => handleOpenDeal(e.target.value, aeStage)}
              className="min-w-0 max-w-[87px] truncate rounded-lg border border-white/12 bg-white/[0.06] px-2 py-1.5 text-[11px] font-medium text-[#ECEEF4] outline-none transition hover:border-[#C4B5FD]/40 focus:border-[#C4B5FD]/65 cursor-pointer"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id} className="bg-[#191626] text-[#F8F9FC]">
                  {acc.name}
                </option>
              ))}
            </select>
          </div>

          {/* Frosted Account Identity & Deal Progress Card */}
          <div className="gong-deal-glass-card rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center gap-2.5">
              <AccountLogo
                name={openedAccount.name}
                domain={openedAccount.domain}
                size="md"
                dark
              />
              <div className="min-w-0 flex-1">
                <div className="font-display truncate text-[15px] font-semibold leading-tight text-[#F8F9FC]">
                  {openedAccount.name}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[#A1A1AA]">
                  {formatAccountPlace(openedAccount, { withIndustry: false })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px]">
              <span className="font-semibold text-[#C4B5FD] tabular-nums">
                {formattedValue}
                <span className="ml-1 font-normal text-[#A1A1AA]">
                  · {openedAccount.qualification?.targetCloseQuarter || 'Open'}
                </span>
              </span>
              <span className="rounded-md border border-[#19674B]/50 bg-[#12804A]/45 px-2 py-0.5 text-[10px] font-semibold text-[#B9E8D3] tabular-nums">
                {completedStagesCount}/5 stages
              </span>
            </div>

            {/* 5-Stage Visual Progress Track */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-5 gap-1.5" aria-label="Deal stages progress">
                {openedDealProgress.stages.map((st) => {
                  const isCurrent = aeStage === st.stage;
                  return (
                    <button
                      key={st.stage}
                      type="button"
                      title={`${st.stage}. ${st.label} (${st.status})`}
                      onClick={() => setAeStage(st.stage)}
                      className={`h-1.5 rounded-full transition cursor-pointer ${
                        st.status === 'done'
                          ? 'bg-[#29A377]'
                          : isCurrent
                            ? 'bg-[#C4B5FD]'
                            : st.status === 'attention'
                              ? 'bg-[#8B5CF6]/75'
                              : 'bg-white/18 hover:bg-white/30'
                      }`}
                    />
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[10.5px] text-[#A1A1AA] tabular-nums">
                <span>Qualification</span>
                <span className="font-semibold text-[#F8F9FC]">
                  {openedDealProgress.confirmedLettersCount}/{openedDealProgress.totalLettersCount} ({qualPct}%)
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/12">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#8B5CF6] via-[#C4B5FD] to-[#29A377] transition-all duration-300"
                  style={{ width: `${Math.max(qualPct > 0 ? 8 : 0, qualPct)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Clickable Deal Navigation Menus */}
          <nav aria-label="Deal workspace sections" className="space-y-3.5">
            {menuSections.map((section) => (
              <div key={section.title} className="space-y-1">
                <button
                  type="button"
                  aria-current={aeStage === section.stageNum ? 'page' : undefined}
                  onClick={() => {
                    section.items[0].onClick();
                    setMobileMenuOpen(false);
                  }}
                  className="workspace-nav-item"
                >
                  <span className="text-xs tabular-nums text-[#C4B5FD]">{section.stageNum}.</span>
                  <span className="truncate">{section.title}</span>
                </button>
                <div className={`space-y-1 ${aeStage === section.stageNum ? "" : "hidden"}`}>
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => { item.onClick(); setMobileMenuOpen(false); }}
                        className={`compact-pill flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition cursor-pointer ${
                          item.active
                            ? 'border border-[#C4B5FD]/50 bg-gradient-to-r from-[#8B5CF6]/26 to-[#8B5CF6]/12 font-semibold text-[#F8F9FC] shadow-[inset_0_1px_0_rgba(233,227,252,0.22)]'
                            : 'border border-transparent font-medium text-[#A1A1AA] hover:bg-white/[0.07] hover:text-[#F8F9FC]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Icon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              item.active ? 'text-[#C4B5FD]' : 'text-[#6B7280]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>

                        {item.statusLabel && (
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                              item.statusTone === 'done'
                                ? 'bg-[#12804A]/55 text-[#AEE6CD] border border-[#29A377]/30'
                                : item.statusTone === 'attention'
                                  ? 'bg-[#8B5CF6]/24 text-[#C4B5FD] border border-[#C4B5FD]/35'
                                  : 'bg-white/[0.07] text-[#A1A1AA]'
                            }`}
                          >
                            {item.statusTone === 'done' && <Check className="h-2.5 w-2.5 stroke-[2.8]" />}
                            {item.statusLabel}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Footer: Next Recommended Action CTA */}
        <div className="mt-4 border-t border-white/10 pt-3.5">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280]">
            Next Recommended Step
          </div>
          <button
            type="button"
            onClick={() =>
              handleOpenDeal(
                openedAccount.id,
                openedDealProgress.nextAction.stage,
                openedDealProgress.nextAction.subTab
              )
            }
            className="btn-champagne compact-pill flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer"
          >
            <span className="truncate">{openedDealProgress.nextAction.label}</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0" />
          </button>
          <p className="mt-1.5 text-[10.5px] leading-snug text-[#6B7280]">
            {openedDealProgress.nextAction.subHint}
          </p>
        </div>
      </aside>
    );
  };

  if (!authUser) {
    return (
      <GoogleSignInPage
        onAuthenticated={(user) => {
          setAvatarFailed(false);
          setAuthUser(user);
        }}
      />
    );
  }

  return (
    <div
      ref={shellRef}
      className="parchment-canvas relative flex h-[100dvh] flex-col overflow-hidden text-[#111827]"
    >
      {phonePreview ? (
        /* ============================================================
           AUTHENTIC iPHONE 16 PRO MAX (430×932) PREVIEW BEZEL
        ============================================================ */
        <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center p-4">
          <div
            aria-label="iPhone 16 Pro Max preview"
            className="iphone-preview-shell phone-preview-shell parchment-canvas animate-glass-in relative flex h-[min(92dvh,880px)] w-[430px] max-w-full flex-col overflow-hidden rounded-[52px] border-[8px] border-[#1A191D] shadow-[0_28px_72px_-16px_rgba(17,24,39,0.38)] ring-1 ring-[#8B5CF6]/30 [transform:translateZ(0)]"
          >

            {/* Compact iOS Dynamic Island Status Strip */}
            <div className="no-print relative z-40 flex h-11 shrink-0 items-center justify-between bg-[#F8F9FC]/75 px-7 backdrop-blur-2xl select-none">
              <span className="text-[12px] font-bold tracking-tight text-[#111827] tabular-nums">
                9:41
              </span>
              <div
                aria-hidden="true"
                className="flex h-[24px] w-[108px] items-center justify-end rounded-full bg-[#111827] pr-2.5 shadow-inner ring-1 ring-[#8B5CF6]/25"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-[#1C1B20] ring-1 ring-[#8B5CF6]/45" />
              </div>
              <div className="flex items-center gap-1.5 text-[#111827]" aria-hidden="true">
                <span className="flex items-end gap-[1.5px] h-2.5">
                  <span className="w-[2px] h-1 rounded-full bg-[#111827]" />
                  <span className="w-[2px] h-1.5 rounded-full bg-[#111827]" />
                  <span className="w-[2px] h-2 rounded-full bg-[#111827]" />
                  <span className="w-[2px] h-2.5 rounded-full bg-[#111827]" />
                </span>
                <Wifi className="h-3.5 w-3.5 stroke-[2.2]" />
                <span className="relative inline-flex h-[11px] w-[20px] items-center rounded-[3px] border border-[#111827]/80 p-[1.5px]">
                  <span className="h-full w-full rounded-[1.5px] bg-[#111827]" />
                  <span className="absolute -right-[2.5px] top-1/2 h-1.5 w-[1.5px] -translate-y-1/2 rounded-r bg-[#111827]/75" />
                </span>
              </div>
            </div>

            {renderTopNavBar(true)}
            {renderSidebar(true)}

            <div
              ref={mainScrollRef}
              className="relative min-h-0 flex-1 overflow-y-auto overflow-x-clip overscroll-contain px-3 py-3 pb-28"
            >
              {renderWorkspaceContent()}
            </div>

            {/* Floating Frosted Parchment Bottom Dock INSIDE iPhone Bezel */}
            {renderBottomDock(true)}

            {/* Subtle iOS Home Indicator */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-1 left-1/2 z-40 h-1 w-28 -translate-x-1/2 rounded-full bg-[#111827]/20"
            />
          </div>
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1">
          {renderSidebar()}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-white">
            {renderTopNavBar(false)}

            <div
              ref={mainScrollRef}
              className="relative min-h-0 flex-1 overflow-y-auto overflow-x-clip overscroll-contain pb-[calc(6rem+env(safe-area-inset-bottom,0px))] lg:pb-14"
            >
              <div
                className={`mx-auto flex w-full items-start ${
                  !inSetup && role === 'ae'
                    ? isAeDealView
                      ? 'max-w-[1160px] gap-6 px-4 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-6'
                      : 'max-w-[1360px] gap-6 px-4 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-6'
                    : 'max-w-[1280px] gap-6 px-4 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-6'
                }`}
              >
                {renderWorkspaceContent()}
              </div>
            </div>
          </div>

          {/* Floating Mobile Frosted Parchment Bottom Dock (< lg) */}
          {renderBottomDock(false)}
        </div>
      )}

      {isAdminMode && (
        <ConnectionsModal
          open={connectionsOpen}
          config={connections}
          onClose={() => setConnectionsOpen(false)}
          onSaveConfig={(next) => {
            saveStoredConnections(next);
            setConnections(next);
          }}
        />
      )}

      {/* Reset Workspace Confirmation Modal */}
      <GlassModal
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset Workspace"
        subtitle="Restore default workspace accounts, seller ICP profile, and outreach ledger."
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-[#4B5563]">
            This clears local edits, custom accounts, qualification updates, and meeting notes in
            this browser and reloads the default workspace data.
          </p>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="btn-parchment rounded-xl px-4 py-2 text-xs font-semibold text-[#111827] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleResetDemo}
              className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Workspace
            </button>
          </div>
        </div>
      </GlassModal>
    </div>
  );
}

export default App;
