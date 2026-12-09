import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Briefcase,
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
  getStoredConnections,
  hasLiveExa,
  hasLiveLlm,
} from './services/liveApiClient';
import {
  AccountLogo,
  GlassModal,
} from './components/shared/UiPrimitives';
import { SetupWizard } from './components/setup/SetupWizard';
import { AeAccountsStep, type AePortfolioTab } from './components/ae/AeAccountsStep';
import { AeBriefStep } from './components/ae/AeBriefStep';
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
  icon: typeof Briefcase;
  managerOnly?: boolean;
}> = [
  { id: 'ae', label: 'Accounts · AE / BD', navLabel: 'Accounts', short: 'Accounts', icon: Briefcase },
  { id: 'sdr', label: 'Contacts · SDR', navLabel: 'Contacts', short: 'Contacts', icon: PhoneCall },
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
    title: 'After Meeting',
    mobileTitle: 'After',
    purpose: 'Debrief, recap & reply',
  },
  {
    stage: 3,
    title: 'Qualify Deal',
    mobileTitle: 'Qualify',
    purpose: 'Visual evidence wheel',
  },
  {
    stage: 4,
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
    loadJson(LS_KEYS.accounts, initialAccounts)
  );
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => {
    const loaded = loadJson<AccountRecord[]>(LS_KEYS.accounts, initialAccounts);
    return loaded[0]?.id || initialAccounts[0].id;
  });
  const [profile, setProfile] = useState<SellerProfile>(() => ({
    ...initialSellerProfile,
    ...loadJson<Partial<SellerProfile>>(LS_KEYS.profile, {}),
  }));

  // Isolated Outreach State (Behaviour 13 hard separation)
  const [outreachProspects, setOutreachProspects] = useState<OutreachProspect[]>(() =>
    loadJson(LS_KEYS.outreach, initialOutreachProspects)
  );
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
  const [aePortfolioTab, setAePortfolioTab] = useState<AePortfolioTab>('all');
  const [sdrTab, setSdrTab] = useState<SdrProspectTab>('ready');
  const [globalSearch, setGlobalSearch] = useState('');
  const [stepByMode, setStepByMode] = useState<Record<Exclude<UserRole, 'ae'> | 'setup', number>>({
    setup: 1,
    sdr: 1,
    leader: 1,
    partner: 1,
  });

  // Live API Connections (server-managed env vars), Profile Menu & Reset Confirmation
  const [connections] = useState<ApiConnectionsConfig>(() => getStoredConnections());
  const [, setServerKeysReady] = useState(true);

  useEffect(() => {
    void fetchServerKeyStatus().then((status) => {
      setServerKeysReady(status.exa || status.llm);
    });
  }, []);
  const [phonePreview] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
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
        if (res.profile && typeof res.profile === 'object') {
          hydratedAny = true;
          const hydratedProfile: SellerProfile = {
            ...initialSellerProfile,
            ...res.profile,
          };
          setProfile(hydratedProfile);
          if (hydratedProfile.setupCompleted || hydratedProfile.website?.trim()) {
            setInSetup(false);
          }
        }
        if (Array.isArray(res.accounts) && res.accounts.length > 0) {
          hydratedAny = true;
          const cloudAccounts = res.accounts;
          setAccounts(cloudAccounts);
          setSelectedAccountId((prev) =>
            cloudAccounts.some((a) => a.id === prev) ? prev : cloudAccounts[0].id
          );
        }
        if (Array.isArray(res.outreachProspects)) {
          hydratedAny = true;
          setOutreachProspects(res.outreachProspects);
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
    const targetId = openedAccount?.id || selectedAccount.id;
    setAccounts((prev) => prev.map((a) => (a.id === targetId ? updater(a) : a)));
  };

  const handleUpdateAccountById = (id: string, updater: (acc: AccountRecord) => AccountRecord) => {
    setAccounts((prev) => prev.map((a) => (a.id === id ? updater(a) : a)));
  };

  const handleAddAccount = (newAcc: AccountRecord) => {
    setAccounts((prev) => [newAcc, ...prev]);
  };

  const handleReplaceAccounts = (nextAccounts: AccountRecord[]) => {
    if (!nextAccounts.length) return;
    setAccounts(nextAccounts);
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
        const key = `${p.accountId}::${p.fullName.trim().toLowerCase()}`;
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
      <div className="glass-dock flex w-full items-center justify-between gap-1 rounded-full p-1.5">
        {visibleRoleTabs.map(({ id, label, short, icon: Icon }) => {
          const active = !inSetup && role === id;
          return (
            <button
              key={id}
              type="button"
              title={label}
              onClick={() => {
                setInSetup(false);
                setRole(id);
              }}
              className={`compact-pill flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-2.5 text-[11.5px] font-semibold transition active:scale-95 cursor-pointer ${
                active
                  ? 'btn-claret'
                  : 'text-[#5C5750] hover:text-[#111114]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{short}</span>
            </button>
          );
        })}
        <button
          type="button"
          title="Workspace Set up"
          aria-label="Workspace Set up"
          onClick={() => setInSetup((s) => !s)}
          className={`compact-pill flex min-h-[44px] shrink-0 items-center justify-center rounded-full px-3 py-2.5 text-[11.5px] font-semibold transition active:scale-95 cursor-pointer ${
            inSetup
              ? 'btn-claret'
              : 'text-[#5C5750] hover:text-[#111114]'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );

  /* ============================================================================
     GONG-INSPIRED DARK FROSTED OBSIDIAN TOP NAVIGATION BAR
  ============================================================================ */
  const renderTopNavBar = (compactPhone: boolean) => (
    <header
      className={`no-print gong-topbar sticky top-0 z-40 text-[#FAF8F4] ${
        compactPhone ? 'px-3 py-2' : 'px-4 sm:px-5'
      }`}
    >
      <div
        className={`flex items-center justify-between ${
          compactPhone ? 'w-full gap-2' : 'h-14 w-full gap-4'
        }`}
      >
        {/* Left: Brand Mark + Gong-Style Uppercase Nav Links with Champagne Gold Underline */}
        <div className="flex min-w-0 items-center gap-6">
          <button
            type="button"
            onClick={() => {
              setInSetup(false);
              setRole('ae');
              setOpenedDealId(null);
            }}
            className="compact-pill flex shrink-0 items-center gap-2.5 text-left cursor-pointer"
          >
            <div
              className={`wl-monogram-plaque flex items-center justify-center border border-[#E6CA8A]/55 bg-[#1B1A1F] text-[#E6CA8A] ${
                compactPhone ? 'h-7 w-7 rounded-[8px]' : 'h-8 w-8 rounded-[9px]'
              }`}
            >
              <span
                className={`font-display font-semibold leading-none tracking-tight ${
                  compactPhone ? 'text-[11px]' : 'text-[12px]'
                }`}
              >
                WL
              </span>
            </div>
            <span
              className={`font-display font-semibold uppercase tracking-[0.16em] text-[#FAF8F4] leading-none ${
                compactPhone ? 'text-[14px]' : 'text-[15px]'
              }`}
            >
              WHYLINE
            </span>
          </button>

          {!compactPhone && (
            <nav
              aria-label="Primary navigation"
              className="hidden lg:flex h-14 items-stretch gap-1"
            >
              {visibleRoleTabs.map(({ id, label, navLabel }) => {
                const active = !inSetup && role === id;
                return (
                  <button
                    key={id}
                    type="button"
                    title={label}
                    onClick={() => {
                      setInSetup(false);
                      setRole(id);
                      if (id !== 'ae') setOpenedDealId(null);
                    }}
                    className={`compact-pill relative inline-flex items-center px-3.5 text-[11.5px] uppercase tracking-[0.12em] transition cursor-pointer ${
                      active
                        ? 'font-semibold text-[#FAF8F4]'
                        : 'font-medium text-[#B8B0A4] hover:text-[#FAF8F4]'
                    }`}
                  >
                    <span>{navLabel}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-2 bottom-0 h-[3px] rounded-t-full bg-[#E6CA8A]"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          )}
        </div>

        {/* Right: Gong-Style Dark Frosted Global Search + User Dropdown + Setup */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          {!compactPhone && (
            <div className="relative hidden md:block w-52 xl:w-68">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A8A095]" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search Accounts"
                className="h-8 w-full rounded-full border border-white/14 bg-white/[0.08] pl-8.5 pr-3 text-xs text-[#FAF8F4] placeholder:text-[#9E968B] backdrop-blur-md outline-none transition focus:border-[#E6CA8A]/65 focus:bg-white/[0.12]"
              />
            </div>
          )}

          {authUser && (
            <div ref={profileMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                aria-label="Account and workspace settings"
                title={`${authUser.name} · ${authUser.email}`}
                className={`compact-pill inline-flex items-center rounded-full border bg-white/[0.07] text-[#FAF8F4] backdrop-blur-md transition hover:border-[#E6CA8A]/50 hover:bg-white/[0.12] cursor-pointer ${
                  profileMenuOpen ? 'border-[#E6CA8A]/65 bg-white/[0.14]' : 'border-white/14'
                } ${
                  compactPhone
                    ? 'h-7 gap-1 pl-1 pr-1.5'
                    : 'h-8 gap-1.5 pl-1.5 pr-2.5'
                }`}
              >
                {authUser.picture && !avatarFailed ? (
                  <img
                    src={authUser.picture}
                    alt={authUser.name}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-[#E6CA8A]/55"
                  />
                ) : (
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#E6CA8A]/50 bg-[#242327] text-[9.5px] font-bold tracking-tight text-[#E6CA8A]">
                    {getUserInitials(authUser)}
                  </span>
                )}

                {!compactPhone && (
                  <span className="hidden max-w-[104px] truncate text-xs font-medium text-[#FAF8F4] sm:inline">
                    {getUserDisplayFirstName(authUser)}
                  </span>
                )}

                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                    profileMenuOpen ? 'rotate-180 text-[#E6CA8A]' : 'text-[#B8B0A4]'
                  }`}
                />
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  aria-label="Workspace settings menu"
                  className={`glass-surface animate-glass-in absolute right-0 top-full z-50 mt-2 origin-top-right rounded-2xl p-1.5 text-[#111114] ${
                    compactPhone ? 'w-60' : 'w-64 sm:w-72'
                  }`}
                >
                  {/* Signed-in user header */}
                  <div className="flex items-center gap-2.5 border-b border-[#C9A45C]/20 px-2.5 pb-2.5 pt-2">
                    {authUser.picture && !avatarFailed ? (
                      <img
                        src={authUser.picture}
                        alt={authUser.name}
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarFailed(true)}
                        className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-[#C9A45C]/50"
                      />
                    ) : (
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#C9A45C]/50 bg-[#111114] text-xs font-bold tracking-tight text-[#E6CA8A]">
                        {getUserInitials(authUser)}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold leading-tight text-[#111114]">
                        {authUser.name}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] leading-tight text-[#736C63]">
                        {authUser.email}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[10.5px] font-medium leading-tight">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            cloudSyncState === 'loading' || cloudSyncState === 'saving'
                              ? 'animate-pulse bg-[#C9A45C]'
                              : cloudSyncState === 'synced' && cloudStorageEnabled
                                ? 'bg-[#14533C]'
                                : cloudSyncState === 'offline'
                                  ? 'bg-[#A16207]'
                                  : 'bg-[#A8A095]'
                          }`}
                        />
                        <span
                          className={`truncate ${
                            cloudSyncState === 'synced' && cloudStorageEnabled
                              ? 'text-[#14533C]'
                              : cloudSyncState === 'loading' || cloudSyncState === 'saving'
                                ? 'text-[#8A6520]'
                                : 'text-[#787168]'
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
                      }}
                      className={`group flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition cursor-pointer ${
                        inSetup
                          ? 'bg-[#FBF5E8]/90 text-[#111114] ring-1 ring-[#C9A45C]/35'
                          : 'text-[#111114] hover:bg-white/80'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#9A742B]" />
                        <span className="truncate">Company &amp; ICP Setup</span>
                      </span>
                      {inSetup && (
                        <span className="shrink-0 rounded-md border border-[#C9A45C]/45 bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#7D5E22]">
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
                      className="group flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#111114] transition hover:bg-white/80 cursor-pointer"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <LineChart className="h-3.5 w-3.5 shrink-0 text-[#9A742B]" />
                        <span className="truncate">Sales Manager Mode (Team)</span>
                      </span>
                      <span
                        className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          profile.isSalesManager
                            ? 'border border-[#14533C]/30 bg-[#EAF4EF] text-[#14533C]'
                            : 'border border-[#DFD8CC] bg-[#F5F1EA] text-[#787168]'
                        }`}
                      >
                        {profile.isSalesManager ? 'On' : 'Off'}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setConfirmReset(true);
                        setProfileMenuOpen(false);
                      }}
                      className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#111114] transition hover:bg-white/80 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0 text-[#787168] transition group-hover:text-[#111114]" />
                      <span className="truncate">Reset Workspace</span>
                    </button>
                  </div>

                  {/* Divider */}
                  <div className="my-1 border-t border-[#C9A45C]/20" />

                  {/* Sign out */}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleSignOut}
                    className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-[#7A4420] transition hover:bg-[#F5ECE4]/80 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5 shrink-0 text-[#7A4420]" />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Far-Right Setup Pill (Gong "? Help" slot) */}
          {!compactPhone && (
            <button
              type="button"
              onClick={() => setInSetup((v) => !v)}
              className={`compact-pill hidden sm:inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-semibold transition cursor-pointer ${
                inSetup
                  ? 'border-[#E6CA8A]/70 bg-[#E6CA8A] text-[#111114]'
                  : 'border-white/18 bg-white/[0.08] text-[#FAF8F4] hover:border-[#E6CA8A]/45 hover:bg-white/[0.14]'
              }`}
            >
              <SlidersHorizontal className="h-3 w-3 shrink-0" />
              <span>Setup</span>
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
              className="compact-pill btn-parchment inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-[#111114] cursor-pointer active:scale-95"
            >
              <ArrowLeft className="h-3 w-3 text-[#9A742B]" /> Portfolio
            </button>
            <span className="min-w-0 flex-1 truncate text-right font-display text-[13px] font-semibold leading-tight text-[#111114]">
              {openedAccount.name}
            </span>
          </div>
          <div className="glass-pill grid grid-cols-4 keep-4-col gap-1 rounded-xl p-1">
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
                    if (wf.stage === 2 && aeStage !== 2) {
                      setAeAfterMeetingTab('debrief');
                    }
                    setAeStage(wf.stage);
                  }}
                  className={`compact-pill inline-flex items-center justify-center gap-1 rounded-lg px-1 py-1 text-[10.5px] font-semibold transition cursor-pointer active:scale-95 ${
                    active
                      ? 'btn-claret'
                      : isDone
                        ? 'bg-[#EAF4EF]/90 text-[#14533C]'
                        : isAttention
                          ? 'bg-[#FBF5E8]/90 text-[#7D5E22]'
                          : 'text-[#5C5750] hover:bg-white/75'
                  }`}
                >
                  <span
                    className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] text-[9px] font-bold ${
                      active
                        ? 'bg-[#C9A45C]/25 text-[#E6CA8A]'
                        : isDone
                          ? 'bg-gradient-to-b from-[#19674B] to-[#14533C] text-white shadow-2xs'
                          : isAttention
                            ? 'border border-[#C9A45C] bg-[#FBF5E8] text-[#9A742B]'
                            : 'bg-[#ECE8E0] text-[#5C5750]'
                    }`}
                  >
                    {isDone ? <Check className="h-2 w-2 stroke-[3]" /> : wf.stage}
                  </span>
                  <span className="truncate">{wf.mobileTitle}</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 px-0.5 text-[10.5px] leading-tight text-[#5C5750]">
            <span className="truncate font-semibold text-[#111114]">
              {activeWorkflowStage.stage}. {activeWorkflowStage.title}
              <span className="font-normal text-[#787168]"> · {activeWorkflowStage.purpose}</span>
            </span>
            <span className="shrink-0 font-semibold text-[#14533C] tabular-nums">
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
                        ? 'bg-[#EAF4EF] text-[#14533C]'
                        : 'text-[#5C5750]'
                  }`}
                >
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] text-[10px] font-bold ${
                      active
                        ? 'bg-[#C9A45C]/25 text-[#E6CA8A]'
                        : done
                          ? 'bg-[#14533C] text-white'
                          : 'bg-[#ECE8E0] text-[#5C5750]'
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
      <div className="no-print mb-5 hidden lg:flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#C9A45C]/30 bg-[#FAF8F4]/85 px-4 py-2.5 backdrop-blur-xl">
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
                        ? 'bg-[#EAF4EF] text-[#14533C]'
                        : 'text-[#5C5750] hover:text-[#111114]'
                  }`}
                >
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] text-[10px] font-bold ${
                      active
                        ? 'bg-[#C9A45C]/25 text-[#E6CA8A]'
                        : done
                          ? 'bg-[#14533C] text-white'
                          : 'bg-[#ECE8E0] text-[#5C5750]'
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
              className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111114] cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3 text-[#9A742B]" /> Accounts
            </button>
            <AccountLogo name={openedAccount.name} domain={openedAccount.domain} size="sm" />
            <span className="truncate font-display text-sm font-semibold text-[#111114]">
              {openedAccount.name}
            </span>
          </div>
          <span className="shrink-0 rounded-md border border-[#14533C]/25 bg-[#EAF4EF]/90 px-2 py-0.5 text-[11px] font-semibold text-[#14533C] tabular-nums">
            {completedStagesCount}/4 done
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
            setProfile((prev) => ({
              ...prev,
              setupCompleted: true,
              ...(r === 'leader' ? { isSalesManager: true } : {}),
            }));
            setInSetup(false);
            setRole(r === 'partner' ? 'ae' : r);
            if (r === 'ae' || r === 'partner') setOpenedDealId(null);
          }}
        />
      ) : role === 'ae' ? (
        !openedAccount ? (
          <AeAccountsStep
            accounts={accounts}
            selectedAccountId={selectedAccount.id}
            onSelectAccount={setSelectedAccountId}
            sellerProfile={profile}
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
          />
        ) : (
          <>
            {aeStage === 1 && (
              <AeBriefStep
                key={openedAccount.id}
                account={openedAccount}
                sellerProfile={profile}
                framework={profile.framework}
                customFrameworkName={profile.customFrameworkName}
                exaApiKey={exaApiKey}
                connections={connections}
                viewMode={aeBriefViewMode}
                onChangeViewMode={setAeBriefViewMode}
                onUpdateAccount={handleUpdateOpenedAccount}
                onNextStep={() => {
                  setAeAfterMeetingTab('debrief');
                  setAeStage(2);
                }}
              />
            )}
            {aeStage === 2 && (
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
                  onNextStep={() => setAeStage(3)}
                />
              </div>
            )}
            {aeStage === 3 && (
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
                  onNextStep={() => setAeStage(4)}
                />
              </div>
            )}
            {aeStage === 4 && (
              <div className="rr-band-white mt-5 pt-7 pb-10">
                <AeUpdateCrmStep
                  key={openedAccount.id}
                  account={openedAccount}
                  profile={profile}
                  connections={connections}
                  onBackToAccounts={handleCloseDeal}
                  onPrevStage={() => setAeStage(3)}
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
          onJumpToAccountBrief={(id) => handleOpenDeal(id, 3)}
        />
      ) : (
        <AeAccountsStep
          accounts={accounts}
          selectedAccountId={selectedAccount.id}
          onSelectAccount={setSelectedAccountId}
          sellerProfile={profile}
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
        />
      )}
    </div>
  );

  /* ============================================================================
     CONTEXT-OPENED LEFT DEAL NAVBAR (Opens ONLY when an Account is clicked)
     Shows Account Identity, Deal Progress, and 1-Click Menus for:
     60-Sec Overview · Full Brief · Debrief · Recap · Buyer Reply · Qualify · CRM
  ============================================================================ */
  const renderDealLeftDrawer = () => {
    if (!isAeDealView || !openedAccount || !openedDealProgress) return null;

    const dealValueUsd = openedAccount.qualification?.dealValueUsd || 0;
    const formattedValue =
      dealValueUsd >= 1_000_000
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

    const menuSections: Array<{ title: string; stageNum: number; items: DealMenuItem[] }> = [
      {
        title: 'Before Meeting',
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
        title: 'After Meeting',
        stageNum: 2,
        items: [
          {
            id: 'after-debrief',
            label: 'Meeting Debrief',
            icon: Mic,
            active: aeStage === 2 && aeAfterMeetingTab === 'debrief',
            statusLabel: openedDealProgress.debriefDone ? 'Done' : 'Due',
            statusTone: openedDealProgress.debriefDone ? 'done' : 'attention',
            onClick: () => {
              setAeStage(2);
              setAeAfterMeetingTab('debrief');
            },
          },
          {
            id: 'after-recap',
            label: 'Follow-Up Recap',
            icon: Mail,
            active: aeStage === 2 && aeAfterMeetingTab === 'recap',
            statusLabel: openedDealProgress.recapReady ? 'Ready' : 'Draft',
            statusTone: openedDealProgress.recapReady ? 'done' : 'neutral',
            onClick: () => {
              setAeStage(2);
              setAeAfterMeetingTab('recap');
            },
          },
          {
            id: 'after-reply',
            label: 'Buyer Reply',
            icon: MessageSquare,
            active: aeStage === 2 && aeAfterMeetingTab === 'reply',
            statusLabel: openedDealProgress.replyVerified ? 'Verified' : 'Awaiting',
            statusTone: openedDealProgress.replyVerified ? 'done' : 'neutral',
            onClick: () => {
              setAeStage(2);
              setAeAfterMeetingTab('reply');
            },
          },
        ],
      },
      {
        title: 'Qualify & Sync',
        stageNum: 3,
        items: [
          {
            id: 'stage-qualify',
            label: 'Qualification Wheel',
            icon: ShieldCheck,
            active: aeStage === 3,
            statusLabel: `${openedDealProgress.confirmedLettersCount}/${openedDealProgress.totalLettersCount}`,
            statusTone:
              openedDealProgress.confirmedLettersCount >= 4
                ? 'done'
                : openedDealProgress.confirmedLettersCount > 0
                  ? 'attention'
                  : 'neutral',
            onClick: () => setAeStage(3),
          },
          {
            id: 'stage-crm',
            label: 'Update CRM',
            icon: Database,
            active: aeStage === 4,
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
            onClick: () => setAeStage(4),
          },
        ],
      },
    ];

    return (
      <aside
        aria-label="Deal navigation and progress"
        className="no-print gong-deal-drawer hidden lg:flex w-[278px] shrink-0 flex-col justify-between overflow-y-auto px-3.5 py-4 text-[#FAF8F4] select-none"
      >
        <div className="space-y-4">
          {/* Top Bar: Back to Accounts + Quick Account Switcher */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseDeal}
              className="compact-pill inline-flex items-center gap-1.5 rounded-lg border border-white/14 bg-white/[0.07] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#EFEAE0] transition hover:border-[#E6CA8A]/45 hover:bg-white/[0.12] hover:text-white cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#E6CA8A]" />
              <span>All Accounts</span>
            </button>

            <select
              aria-label="Switch opened account"
              value={openedAccount.id}
              onChange={(e) => handleOpenDeal(e.target.value, aeStage)}
              className="max-w-[140px] truncate rounded-lg border border-white/12 bg-white/[0.06] px-2 py-1.5 text-[11px] font-medium text-[#D6CFC2] outline-none transition hover:border-[#E6CA8A]/40 focus:border-[#E6CA8A]/65 cursor-pointer"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id} className="bg-[#18171B] text-[#FAF8F4]">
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
                <div className="font-display truncate text-[15px] font-semibold leading-tight text-[#FAF8F4]">
                  {openedAccount.name}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[#B8B0A4]">
                  {resolveSafeHqCity(openedAccount.hqCity, openedAccount.region)}, {openedAccount.region}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px]">
              <span className="font-semibold text-[#E6CA8A] tabular-nums">
                {formattedValue}
                <span className="ml-1 font-normal text-[#A8A095]">
                  · {openedAccount.qualification?.targetCloseQuarter || 'Open'}
                </span>
              </span>
              <span className="rounded-md border border-[#19674B]/50 bg-[#14533C]/45 px-2 py-0.5 text-[10px] font-semibold text-[#B9E8D3] tabular-nums">
                {completedStagesCount}/4 stages
              </span>
            </div>

            {/* 4-Stage Visual Progress Track */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-4 gap-1.5" aria-label="Deal stages progress">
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
                            ? 'bg-[#E6CA8A]'
                            : st.status === 'attention'
                              ? 'bg-[#C9A45C]/75'
                              : 'bg-white/18 hover:bg-white/30'
                      }`}
                    />
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[10.5px] text-[#B8B0A4] tabular-nums">
                <span>Qualification</span>
                <span className="font-semibold text-[#FAF8F4]">
                  {openedDealProgress.confirmedLettersCount}/{openedDealProgress.totalLettersCount} ({qualPct}%)
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/12">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#C9A45C] via-[#E6CA8A] to-[#29A377] transition-all duration-300"
                  style={{ width: `${Math.max(qualPct > 0 ? 8 : 0, qualPct)}%` }}
                />
              </div>
            </div>
          </div>

          {/* Clickable Deal Navigation Menus */}
          <nav aria-label="Deal workspace sections" className="space-y-3.5">
            {menuSections.map((section) => (
              <div key={section.title} className="space-y-1">
                <div className="px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9E9589]">
                  {section.title}
                </div>
                <div className="space-y-1">
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={item.onClick}
                        className={`compact-pill flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition cursor-pointer ${
                          item.active
                            ? 'border border-[#E6CA8A]/50 bg-gradient-to-r from-[#C9A45C]/26 to-[#C9A45C]/12 font-semibold text-[#FAF8F4] shadow-[inset_0_1px_0_rgba(246,234,202,0.22)]'
                            : 'border border-transparent font-medium text-[#C8C1B6] hover:bg-white/[0.07] hover:text-[#FAF8F4]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Icon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              item.active ? 'text-[#E6CA8A]' : 'text-[#9E9589]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>

                        {item.statusLabel && (
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                              item.statusTone === 'done'
                                ? 'bg-[#14533C]/55 text-[#AEE6CD] border border-[#29A377]/30'
                                : item.statusTone === 'attention'
                                  ? 'bg-[#C9A45C]/24 text-[#E6CA8A] border border-[#E6CA8A]/35'
                                  : 'bg-white/[0.07] text-[#A8A095]'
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
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9E9589]">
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
          <p className="mt-1.5 text-[10.5px] leading-snug text-[#9E9589]">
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
      className="parchment-canvas relative flex h-[100dvh] flex-col overflow-hidden text-[#111114]"
    >
      {/* Geography-Neutral Subtle Editorial Grain */}
      <div className="pearl-grain pointer-events-none fixed inset-0 z-0 no-print [contain:strict]" aria-hidden="true" />

      {phonePreview ? (
        /* ============================================================
           AUTHENTIC iPHONE 16 PRO MAX (430×932) PREVIEW BEZEL
        ============================================================ */
        <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center p-4">
          <div
            aria-label="iPhone 16 Pro Max preview"
            className="iphone-preview-shell phone-preview-shell parchment-canvas animate-glass-in relative flex h-[min(92dvh,880px)] w-[430px] max-w-full flex-col overflow-hidden rounded-[52px] border-[8px] border-[#1A191D] shadow-[0_28px_72px_-16px_rgba(17,17,20,0.38)] ring-1 ring-[#C9A45C]/30 [transform:translateZ(0)]"
          >

            {/* Compact iOS Dynamic Island Status Strip */}
            <div className="no-print relative z-40 flex h-11 shrink-0 items-center justify-between bg-[#FAF8F4]/75 px-7 backdrop-blur-2xl select-none">
              <span className="text-[12px] font-bold tracking-tight text-[#111114] tabular-nums">
                9:41
              </span>
              <div
                aria-hidden="true"
                className="flex h-[24px] w-[108px] items-center justify-end rounded-full bg-[#111114] pr-2.5 shadow-inner ring-1 ring-[#C9A45C]/25"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-[#1C1B20] ring-1 ring-[#C9A45C]/45" />
              </div>
              <div className="flex items-center gap-1.5 text-[#111114]" aria-hidden="true">
                <span className="flex items-end gap-[1.5px] h-2.5">
                  <span className="w-[2px] h-1 rounded-full bg-[#111114]" />
                  <span className="w-[2px] h-1.5 rounded-full bg-[#111114]" />
                  <span className="w-[2px] h-2 rounded-full bg-[#111114]" />
                  <span className="w-[2px] h-2.5 rounded-full bg-[#111114]" />
                </span>
                <Wifi className="h-3.5 w-3.5 stroke-[2.2]" />
                <span className="relative inline-flex h-[11px] w-[20px] items-center rounded-[3px] border border-[#111114]/80 p-[1.5px]">
                  <span className="h-full w-full rounded-[1.5px] bg-[#111114]" />
                  <span className="absolute -right-[2.5px] top-1/2 h-1.5 w-[1.5px] -translate-y-1/2 rounded-r bg-[#111114]/75" />
                </span>
              </div>
            </div>

            {renderTopNavBar(true)}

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
              className="pointer-events-none absolute bottom-1 left-1/2 z-40 h-1 w-28 -translate-x-1/2 rounded-full bg-[#111114]/20"
            />
          </div>
        </div>
      ) : (
        /* ============================================================
           GONG-INSPIRED DESKTOP & RESPONSIVE GLASSED WORKSPACE SHELL
        ============================================================ */
        <>
          {renderTopNavBar(false)}

          <div className="relative z-10 flex min-h-0 flex-1 overflow-hidden">
            {/* Context-Opened Left Deal Navigation & Progress Drawer (opens when an account is clicked) */}
            {renderDealLeftDrawer()}

            <div
              ref={mainScrollRef}
              className="relative min-h-0 flex-1 overflow-y-auto overflow-x-clip overscroll-contain [will-change:scroll-position] pb-[calc(6rem+env(safe-area-inset-bottom,0px))] lg:pb-14"
            >
              <div
                className={`mx-auto flex w-full items-start transition-all duration-200 calm-space ${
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
        </>
      )}

      {/* Reset Workspace Confirmation Modal */}
      <GlassModal
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset Workspace"
        subtitle="Restore seeded demo accounts, seller ICP profile, and outreach ledger."
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-[#4A4640]">
            This clears local edits, custom accounts, qualification updates, and meeting notes in
            this browser and reloads the default workspace data. Your saved API connections remain
            intact.
          </p>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="btn-parchment rounded-xl px-4 py-2 text-xs font-semibold text-[#111114] cursor-pointer"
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
