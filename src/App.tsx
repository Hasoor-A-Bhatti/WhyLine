import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Handshake,
  LineChart,
  LogOut,
  Monitor,
  PanelRight,
  PhoneCall,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Wifi,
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
import { createNewAccountFromExa } from './services/dealIntelligence/briefBuilder';
import {
  ApiConnectionsConfig,
  countConnectedServices,
  getStoredConnections,
  saveStoredConnections,
} from './services/liveApiClient';
import { ConnectionsModal } from './components/shared/ConnectionsModal';
import {
  CatalogueBadge,
  ClaimBadge,
  DoNotMentionBadge,
  TimingBadge,
} from './components/shared/UiPrimitives';
import { SetupWizard } from './components/setup/SetupWizard';
import { AeAccountsStep } from './components/ae/AeAccountsStep';
import { AeBriefStep } from './components/ae/AeBriefStep';
import { AeAfterMeetingStep } from './components/ae/AeAfterMeetingStep';
import { AeQualificationStep } from './components/ae/AeQualificationStep';
import { AeUpdateCrmStep } from './components/ae/AeUpdateCrmStep';
import { SdrWorkspace } from './components/sdr/SdrWorkspace';
import { LeaderWorkspace } from './components/leader/LeaderWorkspace';
import { PartnerWorkspace } from './components/partner/PartnerWorkspace';
import { GoogleSignInPage } from './components/auth/GoogleSignInPage';
import {
  getStoredAuthUser,
  getUserDisplayFirstName,
  getUserInitials,
  GoogleAuthUser,
  signOutGoogleUser,
} from './services/googleAuth';
import { computeDealProgress, DealStageNumber } from './utils/dealProgress';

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
}> = [
  { id: 'ae', label: 'AE / BD', navLabel: 'AE / BD', short: 'AE', icon: Briefcase },
  { id: 'sdr', label: 'SDR', navLabel: 'SDR', short: 'SDR', icon: PhoneCall },
  { id: 'leader', label: 'Sales leader', navLabel: 'Leader', short: 'Leader', icon: LineChart },
  { id: 'partner', label: 'Partner manager', navLabel: 'Partners', short: 'Partner', icon: Handshake },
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
  const [role, setRole] = useState<UserRole>('ae');
  const [inSetup, setInSetup] = useState(false);
  const [openedDealId, setOpenedDealId] = useState<string | null>(null);
  const [aeStage, setAeStage] = useState<DealStageNumber>(1);
  const [aeAfterMeetingTab, setAeAfterMeetingTab] = useState<'debrief' | 'recap' | 'reply'>('debrief');
  const [stepByMode, setStepByMode] = useState<Record<Exclude<UserRole, 'ae'> | 'setup', number>>({
    setup: 1,
    sdr: 1,
    leader: 1,
    partner: 1,
  });

  // Live API Connections, Optional Portfolio Deal Panel, Reset Confirmation & iPhone 16 Pro Max (430x932) Preview Mode
  const [connections, setConnections] = useState<ApiConnectionsConfig>(() => getStoredConnections());
  const [connectionsModalOpen, setConnectionsModalOpen] = useState(false);
  const [phonePreview, setPhonePreview] = useState(false);
  const [showPortfolioPanel, setShowPortfolioPanel] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('whyline_deal_panel_v1');
      return saved === 'true';
    } catch {
      return false;
    }
  });
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const skylineStageRef = useRef<HTMLDivElement | null>(null);
  const skylineBlurRef = useRef<HTMLDivElement | null>(null);
  const mobileSkylineStageRef = useRef<HTMLDivElement | null>(null);
  const mobileSkylineBlurRef = useRef<HTMLDivElement | null>(null);
  const cursorAuraRef = useRef<HTMLDivElement | null>(null);

  // Silky-smooth 60-120fps 3D cursor-parallax & 18K gold specular spotlight (leaf-only DOM writes:
  // NEVER mutates inherited CSS variables on shellRef, so 0 Brief/Portfolio nodes ever recalc styles)
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let targetPx = 0;
    let targetPy = 0;
    let curPx = 0;
    let curPy = 0;
    let targetGx = 50;
    let targetGy = 28;
    let curGx = 50;
    let curGy = 28;
    let rafId = 0;

    const tick = () => {
      curPx += (targetPx - curPx) * 0.08;
      curPy += (targetPy - curPy) * 0.08;
      curGx += (targetGx - curGx) * 0.14;
      curGy += (targetGy - curGy) * 0.14;

      const stageTransform = `translate3d(${curPx.toFixed(2)}px, ${curPy.toFixed(2)}px, 0)`;
      if (skylineStageRef.current) {
        skylineStageRef.current.style.transform = stageTransform;
      }
      if (mobileSkylineStageRef.current) {
        mobileSkylineStageRef.current.style.transform = stageTransform;
      }
      if (cursorAuraRef.current) {
        cursorAuraRef.current.style.setProperty('--gx', `${curGx.toFixed(2)}%`);
        cursorAuraRef.current.style.setProperty('--gy', `${curGy.toFixed(2)}%`);
      }

      if (
        Math.abs(targetPx - curPx) > 0.04 ||
        Math.abs(targetPy - curPy) > 0.04 ||
        Math.abs(targetGx - curGx) > 0.04 ||
        Math.abs(targetGy - curGy) > 0.04
      ) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const scheduleTick = () => {
      if (!rafId) rafId = window.requestAnimationFrame(tick);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      const nx = e.clientX / vw - 0.5;
      const ny = e.clientY / vh - 0.5;
      // Subtle inverted parallax gives authentic 3D architectural window depth
      targetPx = -nx * 24;
      targetPy = -ny * 16;
      targetGx = (e.clientX / vw) * 100;
      targetGy = (e.clientY / vh) * 100;
      scheduleTick();
    };

    const handlePointerLeave = () => {
      targetPx = 0;
      targetPy = 0;
      scheduleTick();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('mouseleave', handlePointerLeave);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('mouseleave', handlePointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const activeMode: UserRole | 'setup' = inSetup ? 'setup' : role;

  // Rolls-Royce Dubai scroll-curtain blur/unblur engine (120fps, zero style recalc, zero flicker):
  // Cross-fades ONLY `opacity` (0 -> 1) on the pre-blurred GPU-cached backdrop layer when inside
  // an opened Deal View. Portfolio dashboard stays crisp & unblurred (opacity 0).
  useEffect(() => {
    const scroller = mainScrollRef.current;
    const setBlurOpacity = (val: string) => {
      if (skylineBlurRef.current) skylineBlurRef.current.style.opacity = val;
      if (mobileSkylineBlurRef.current) mobileSkylineBlurRef.current.style.opacity = val;
    };

    const dealViewActive = !inSetup && role === 'ae' && Boolean(openedDealId);
    if (!scroller || !dealViewActive) {
      setBlurOpacity('0');
      return;
    }

    let rafId = 0;
    let lastApplied = -1;
    const updateScrollOpacity = () => {
      rafId = 0;
      const top = scroller.scrollTop || 0;
      const progress = Math.min(1, Math.max(0, top / 220));
      // Skip redundant DOM writes once clamped at 0 or 1 during deep brief scrolling
      const quantized = Math.round(progress * 100) / 100;
      if (quantized === lastApplied) return;
      lastApplied = quantized;
      setBlurOpacity(quantized.toFixed(2));
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateScrollOpacity);
    };

    updateScrollOpacity();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [authUser, phonePreview, activeMode, inSetup, role, openedDealId, aeStage]);

  const exaApiKey = connections.exaApiKey;
  const liveServicesCount = countConnectedServices(connections);
  const liveServicesLabel =
    liveServicesCount === 1 ? '1 API Live' : `${liveServicesCount} APIs Live`;

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) || accounts[0];
  const openedAccount = openedDealId
    ? accounts.find((a) => a.id === openedDealId) || null
    : null;
  const openedDealProgress = useMemo(
    () => (openedAccount ? computeDealProgress(openedAccount) : null),
    [openedAccount]
  );

  // Floating Right Rail always reflects openedAccount (in deal view) or selectedAccount (in portfolio)
  const railAccount = openedAccount || selectedAccount;
  const railProgress = useMemo(
    () => (railAccount ? computeDealProgress(railAccount) : null),
    [railAccount]
  );

  const isAePortfolioView = !inSetup && role === 'ae' && !openedAccount;
  const isAeDealView = !inSetup && role === 'ae' && Boolean(openedAccount);

  const nonAeMode: Exclude<UserRole, 'ae'> | 'setup' = inSetup
    ? 'setup'
    : role === 'ae'
      ? 'sdr'
      : role;
  const currentNonAeStep = stepByMode[nonAeMode];
  const nonAeStepsList = ROLE_STEPS[nonAeMode];

  // Persist live workspace state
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

  useEffect(() => {
    try {
      localStorage.setItem('whyline_deal_panel_v1', String(showPortfolioPanel));
    } catch {
      // ignore storage errors
    }
  }, [showPortfolioPanel]);

  // Smooth scroll to top on view/stage changes (not on mere portfolio row preview selection)
  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeMode, currentNonAeStep, openedDealId, aeStage, aeAfterMeetingTab]);

  // Auto-clear 2-tap Reset Demo confirmation after 3.5s
  useEffect(() => {
    if (!confirmReset) return;
    const t = window.setTimeout(() => setConfirmReset(false), 3500);
    return () => window.clearTimeout(t);
  }, [confirmReset]);

  const setNonAeStep = (n: number) => {
    setStepByMode((prev) => ({ ...prev, [nonAeMode]: n }));
  };

  const handleOpenDeal = (
    accountId: string,
    stage: DealStageNumber = 1,
    subTab?: 'debrief' | 'recap' | 'reply'
  ) => {
    setInSetup(false);
    setRole('ae');
    setSelectedAccountId(accountId);
    setOpenedDealId(accountId);
    setAeStage(stage);
    setAeAfterMeetingTab(subTab || 'debrief');
  };

  const handleCloseDeal = () => {
    setOpenedDealId(null);
  };

  const handleSaveConnections = (next: ApiConnectionsConfig) => {
    setConnections(next);
    saveStoredConnections(next);
    const syncedProvider: EnrichmentProvider =
      next.enrichmentProvider === 'apollo' ? 'Apollo' : 'Lusha';
    setProfile((prev) =>
      prev.enrichmentProvider === syncedProvider
        ? prev
        : { ...prev, enrichmentProvider: syncedProvider }
    );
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
    const res = await searchPublicSignals(name, domain, exaApiKey);
    const created = createNewAccountFromExa(
      name,
      domain,
      profile.icpIndustries[0] || 'Enterprise',
      profile.icpRegions[0] || 'UAE',
      profile.icpRoles[0] || 'CISO',
      res.signals,
      res.mode === 'live_exa'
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
    setAuthUser(null);
    setAvatarFailed(false);
    setOpenedDealId(null);
    setInSetup(false);
    setConnectionsModalOpen(false);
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
        {ROLE_TABS.map(({ id, label, short, icon: Icon }) => {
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
     SINGLE-ROW FROSTED GLOSSY GLASS TOP NAVIGATION BAR
  ============================================================================ */
  const renderTopNavBar = (compactPhone: boolean) => (
    <header
      className={`no-print sticky top-0 z-30 border-b border-[#C9A45C]/25 bg-[#FAF8F4]/78 backdrop-blur-2xl shadow-[0_1px_16px_-6px_rgba(17,17,20,0.09)] ${
        compactPhone ? 'px-3 py-2' : 'px-3 py-2 sm:px-6 sm:py-2.5'
      }`}
    >
      <div
        className={`mx-auto flex items-center justify-between ${
          compactPhone ? 'w-full gap-1.5' : 'max-w-[1380px] gap-2 sm:gap-2.5'
        }`}
      >
        {/* Left: Bespoke Obsidian & 18K Gold WL Monogram + WHYLINE */}
        <button
          type="button"
          onClick={() => {
            setInSetup(false);
            setRole('ae');
            setOpenedDealId(null);
          }}
          className={`compact-pill flex shrink-0 items-center text-left group cursor-pointer ${
            compactPhone ? 'gap-2' : 'gap-2 sm:gap-2.5'
          }`}
        >
          <div
            className={`wl-monogram-plaque flex items-center justify-center border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm transition group-hover:border-[#E6CA8A]/85 group-hover:brightness-110 ${
              compactPhone
                ? 'h-7 w-7 rounded-[8px]'
                : 'h-7 w-7 rounded-[8px] sm:h-9 sm:w-9 sm:rounded-[10px]'
            }`}
          >
            <span
              className={`font-display font-semibold leading-none tracking-tight ${
                compactPhone ? 'text-[11px]' : 'text-[11px] sm:text-[13px]'
              }`}
            >
              WL
            </span>
          </div>
          <span
            className={`font-display font-semibold uppercase tracking-[0.14em] text-[#111114] leading-none ${
              compactPhone ? 'text-[14px]' : 'text-[15px] sm:text-[17px]'
            }`}
          >
            WHYLINE
          </span>
        </button>

        {/* Center: 4-Role Segmented Frosted Glass Pill Tray (Desktop) */}
        {!compactPhone && (
          <nav
            aria-label="Role navigation"
            className="glass-pill hidden lg:inline-flex items-center gap-1.5 rounded-2xl p-1.5"
          >
            {ROLE_TABS.map(({ id, label, navLabel }) => {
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
                  className={`compact-pill min-w-[92px] rounded-xl px-5 xl:px-6 py-2 text-center text-xs transition cursor-pointer ${
                    active
                      ? 'border border-[#C9A45C]/50 bg-gradient-to-b from-[#242327] via-[#121215] to-[#09090B] font-semibold text-[#FAF8F4] shadow-[inset_0_1px_0_rgba(246,234,202,0.28),0_8px_18px_-6px_rgba(7,7,9,0.5)]'
                      : 'border border-transparent font-medium text-[#5C5750] hover:bg-white/60 hover:text-[#111114]'
                  }`}
                >
                  {navLabel}
                </button>
              );
            })}
          </nav>
        )}

        {/* Right: APIs Status + Deal Panel (AE Portfolio only) + Phone Preview + Set up + Reset */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setConnectionsModalOpen(true)}
            className={`compact-pill inline-flex items-center gap-1.5 rounded-lg border font-semibold backdrop-blur-md transition cursor-pointer active:scale-95 ${
              compactPhone
                ? 'h-7 px-2 text-[11px]'
                : 'h-7 px-2 text-[11px] sm:h-8 sm:px-2.5 sm:text-xs'
            } ${
              liveServicesCount > 0
                ? 'border-[#14533C]/25 bg-[#EAF4EF]/85 text-[#14533C] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] hover:bg-[#DCEEE5]/90'
                : 'border-[#C9A45C]/40 bg-[#FBF5E8]/85 text-[#7D5E22] shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] hover:bg-[#F5E9CE]/90'
            }`}
            title="Configure Live APIs (Deep Search, Deep Analysis, Voice & Enrichment)"
          >
            {liveServicesCount > 0 ? (
              <span className="luxury-pulse h-2 w-2 shrink-0 rounded-full bg-[#14533C]" />
            ) : (
              <span className="luxury-pulse h-2 w-2 shrink-0 rounded-full bg-[#C9A45C]" />
            )}
            <span className="tabular-nums whitespace-nowrap">
              {liveServicesCount > 0 ? (
                compactPhone ? (
                  `${liveServicesCount} Live`
                ) : (
                  <>
                    <span className="sm:hidden">{liveServicesCount} Live</span>
                    <span className="hidden sm:inline">{liveServicesLabel}</span>
                  </>
                )
              ) : (
                'Preview · APIs'
              )}
            </span>
          </button>

          {!compactPhone && isAePortfolioView && (
            <button
              type="button"
              onClick={() => setShowPortfolioPanel((v) => !v)}
              className={`compact-pill hidden lg:inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold backdrop-blur-md transition cursor-pointer active:scale-95 whitespace-nowrap ${
                showPortfolioPanel
                  ? 'border-[#C9A45C]/45 bg-[#FBF5E8]/90 text-[#111114] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] hover:bg-[#F5E9CE]/90'
                  : 'btn-parchment text-[#5C5750] hover:text-[#111114]'
              }`}
              title={
                showPortfolioPanel
                  ? 'Hide the right-hand Deal Panel on Portfolio'
                  : 'Show the right-hand Deal Panel alongside your Portfolio'
              }
            >
              <PanelRight className="h-3.5 w-3.5 shrink-0 text-[#9A742B]" />
              <span>{showPortfolioPanel ? 'Hide Panel' : 'Deal Panel'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setPhonePreview((v) => !v)}
            className={`compact-pill items-center rounded-lg font-semibold transition cursor-pointer active:scale-95 whitespace-nowrap ${
              phonePreview
                ? 'inline-flex h-7 gap-1 px-2 text-[11px] btn-claret'
                : 'hidden lg:inline-flex h-8 gap-1.5 px-2.5 text-xs btn-parchment text-[#111114]'
            }`}
            title={
              phonePreview
                ? 'Return to full Desktop workspace'
                : 'iPhone 16 Pro Max (430 × 932) preview'
            }
          >
            {phonePreview ? (
              <Monitor className="h-3 w-3 shrink-0" />
            ) : (
              <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#5C5750]" />
            )}
            <span>{phonePreview ? 'Desktop' : 'Phone'}</span>
          </button>

          {!compactPhone && (
            <button
              type="button"
              onClick={() => setInSetup((s) => !s)}
              className={`compact-pill hidden lg:inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition cursor-pointer active:scale-95 whitespace-nowrap ${
                inSetup
                  ? 'btn-claret'
                  : 'btn-parchment text-[#5C5750] hover:text-[#111114]'
              }`}
              title="Workspace Set up"
              aria-label="Workspace Set up"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span>Set up</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (confirmReset) {
                handleResetDemo();
              } else {
                setConfirmReset(true);
              }
            }}
            className={`compact-pill inline-flex items-center justify-center gap-1 rounded-lg font-semibold transition cursor-pointer active:scale-95 whitespace-nowrap ${
              confirmReset
                ? 'border border-[#C9A45C]/65 bg-[#111114] px-2.5 text-[11px] text-[#E6CA8A] shadow-xs hover:bg-[#1E1D22]'
                : 'btn-parchment text-[#5C5750] hover:text-[#111114]'
            } ${
              confirmReset
                ? compactPhone
                  ? 'h-7'
                  : 'h-7 sm:h-8'
                : compactPhone
                  ? 'h-7 w-7'
                  : 'h-7 w-7 sm:h-8 sm:w-8'
            }`}
            title={confirmReset ? 'Click again to reset demo data' : 'Reset Demo Data'}
            aria-label={confirmReset ? 'Confirm Reset Demo Data' : 'Reset Demo Data'}
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            {confirmReset && <span>Reset?</span>}
          </button>

          {authUser && (
            <div
              className={`compact-pill inline-flex items-center rounded-lg border border-[#C9A45C]/35 bg-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-md ${
                compactPhone
                  ? 'h-7 gap-1 pl-1 pr-1'
                  : 'h-7 gap-1.5 pl-1 pr-1.5 sm:h-8 sm:pl-1.5 sm:pr-2'
              }`}
              title={`${authUser.name} · ${authUser.email}${
                authUser.authMode === 'demo' ? ' (Local Demo)' : ''
              }`}
            >
              {authUser.picture && !avatarFailed ? (
                <img
                  src={authUser.picture}
                  alt={authUser.name}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-[#C9A45C]/45"
                />
              ) : (
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#C9A45C]/45 bg-[#111114] text-[9.5px] font-bold tracking-tight text-[#E6CA8A]">
                  {getUserInitials(authUser)}
                </span>
              )}

              {!compactPhone && (
                <span className="hidden max-w-[92px] truncate text-[11.5px] font-semibold text-[#111114] xl:inline">
                  {getUserDisplayFirstName(authUser)}
                </span>
              )}

              <span
                aria-hidden="true"
                className={`h-3.5 w-px bg-[#C9A45C]/30 ${compactPhone ? 'hidden' : 'hidden sm:inline-block'}`}
              />

              <button
                type="button"
                onClick={handleSignOut}
                className={`compact-pill inline-flex items-center justify-center gap-1 rounded-md text-[#5C5750] transition hover:bg-[#FAF3E1] hover:text-[#111114] cursor-pointer active:scale-95 ${
                  compactPhone ? 'h-5 w-5' : 'h-5 px-1 sm:h-6 sm:px-1.5'
                }`}
                title={`Sign out (${authUser.email})`}
                aria-label="Sign out"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                {!compactPhone && (
                  <span className="hidden text-[11px] font-semibold 2xl:inline">Sign out</span>
                )}
              </button>
            </div>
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

      {/* Mobile / iPhone Non-AE Step Strip (suppressed in Setup since SetupWizard renders its own 4-step header) */}
      {!inSetup && role !== 'ae' && (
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
     FLOATING RIGHT-HAND FROSTED GLASS "DEAL FLOW" RAIL (Desktop AE / BD)
  ============================================================================ */
  const renderDealFlowRail = () => {
    if (!railAccount || !railProgress) return null;

    const isParked = railAccount.timingVerdict === 'Leave until';
    const initials = getCompanyInitials(railAccount.name);
    const hasDoNotMention = railAccount.signals.some((s) => s.doNotMention);
    const primarySignal = railAccount.signals.find((s) => !s.doNotMention) || railAccount.signals[0];

    const timelineStages: Array<{
      key: string;
      title: string;
      statusText: string;
      statusTone: 'done' | 'attention' | 'active' | 'idle';
      isCurrent: boolean;
      onClick: () => void;
    }> = [
      {
        key: 'brief',
        title: 'Brief',
        statusText: railProgress.briefReady ? 'Complete' : 'Draft',
        statusTone: railProgress.briefReady ? 'done' : 'attention',
        isCurrent: isAeDealView && aeStage === 1,
        onClick: () => handleOpenDeal(railAccount.id, 1),
      },
      {
        key: 'debrief',
        title: 'Debrief',
        statusText: railProgress.debriefDone ? 'Complete' : 'Pending',
        statusTone: railProgress.debriefDone ? 'done' : railAccount.meetingDate ? 'attention' : 'idle',
        isCurrent: isAeDealView && aeStage === 2 && aeAfterMeetingTab === 'debrief',
        onClick: () => handleOpenDeal(railAccount.id, 2, 'debrief'),
      },
      {
        key: 'recap',
        title: 'Recap',
        statusText: railProgress.recapReady ? 'Draft ready' : 'Not drafted',
        statusTone: railProgress.recapReady
          ? 'done'
          : railProgress.debriefDone
            ? 'attention'
            : 'idle',
        isCurrent: isAeDealView && aeStage === 2 && aeAfterMeetingTab === 'recap',
        onClick: () => handleOpenDeal(railAccount.id, 2, 'recap'),
      },
      {
        key: 'reply',
        title: 'Buyer Reply',
        statusText: railProgress.replyVerified
          ? 'Verified'
          : railProgress.debriefDone
            ? 'Reply due'
            : 'Waiting',
        statusTone: railProgress.replyVerified
          ? 'done'
          : railProgress.debriefDone
            ? 'attention'
            : 'idle',
        isCurrent: isAeDealView && aeStage === 2 && aeAfterMeetingTab === 'reply',
        onClick: () => handleOpenDeal(railAccount.id, 2, 'reply'),
      },
      {
        key: 'wheel',
        title: 'Qualification Wheel',
        statusText: `${railProgress.confirmedLettersCount} of ${railProgress.totalLettersCount}`,
        statusTone:
          railProgress.confirmedLettersCount >= 4
            ? 'done'
            : railProgress.confirmedLettersCount > 0
              ? 'active'
              : 'idle',
        isCurrent: isAeDealView && aeStage === 3,
        onClick: () => handleOpenDeal(railAccount.id, 3),
      },
      {
        key: 'crm',
        title: 'CRM Sync',
        statusText: railProgress.crmSynced
          ? 'Synced'
          : railProgress.crmPendingCount > 0
            ? `${railProgress.crmPendingCount} pending`
            : 'No fields',
        statusTone: railProgress.crmSynced
          ? 'done'
          : railProgress.crmPendingCount > 0
            ? 'attention'
            : 'idle',
        isCurrent: isAeDealView && aeStage === 4,
        onClick: () => handleOpenDeal(railAccount.id, 4),
      },
    ];

    const nextStageInDeal =
      isAeDealView && aeStage < 4
        ? openedDealProgress?.stages.find((s) => s.stage === aeStage + 1)
        : null;

    return (
      <aside
        aria-label="Deal Flow rail"
        className="no-print relative z-30 hidden lg:block w-[296px] xl:w-[316px] shrink-0 sticky top-[78px] select-none"
      >
        <div className="glass-dock relative overflow-hidden rounded-[24px] p-5">
          {/* Soft Ambient Champagne-Gold, Warm Ivory & Sovereign Emerald Refraction Glows */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 -right-16 h-44 w-44 rounded-full bg-[#DFC07C]/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-28 -left-16 h-44 w-44 rounded-full bg-[#F5E6C4]/24 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-32 -left-12 h-48 w-48 rounded-full bg-[#14533C]/10 blur-3xl"
          />

          <div className="relative z-10">
            {/* Quick Return to Portfolio + Deal Switcher when inside a Deal Stage */}
            {isAeDealView && openedAccount && (
              <div className="mb-3.5 flex items-center justify-between gap-2 border-b border-[#C9A45C]/25 pb-3">
                <button
                  type="button"
                  onClick={handleCloseDeal}
                  className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111114] cursor-pointer"
                >
                  <ArrowLeft className="h-3 w-3 text-[#9A742B]" /> Portfolio
                </button>
                <div className="relative min-w-0 flex-1">
                  <select
                    aria-label="Switch opened deal"
                    value={openedAccount.id}
                    onChange={(e) => handleOpenDeal(e.target.value, aeStage)}
                    className="w-full appearance-none rounded-lg border border-[#C9A45C]/30 bg-white/85 py-1 pl-2 pr-6 text-[11px] font-semibold text-[#111114] outline-none focus:border-[#C9A45C]/65 cursor-pointer truncate"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[#5C5750]" />
                </div>
              </div>
            )}

            {/* Eyebrow */}
            <span className="eyebrow-rule">DEAL FLOW</span>

            {/* Company Identity */}
            <div className="mt-3 flex items-start gap-3">
              <div
                className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-sm font-semibold tracking-tight ${
                  isParked
                    ? 'border border-[#D8D0C4] bg-[#ECE8E0] text-[#787168]'
                    : 'border border-[#C9A45C]/45 bg-[#111114] text-[#E6CA8A] shadow-sm'
                }`}
              >
                {initials}
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold leading-snug text-[#111114]">
                  {railAccount.name}
                </h2>
                <p className="mt-0.5 text-[11px] leading-snug text-[#5C5750]">
                  {railAccount.hqCity}, {railAccount.region} · {railAccount.industry}
                </p>
              </div>
            </div>

            {/* Posture Badges */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <TimingBadge
                verdict={railAccount.timingVerdict}
                leaveLabel={railAccount.leaveUntilLabel}
              />
              {hasDoNotMention && <DoNotMentionBadge />}
            </div>

            {/* Frosted Inner Vertical 5-Stage Timeline Card */}
            <div className="glass-inset relative mt-4 rounded-2xl p-3">
              {/* Thin vertical connecting line */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-[29px] top-6 bottom-6 w-px border-l border-dashed border-[#D8D0C4]"
              />

              <div className="relative z-10 space-y-1">
                {timelineStages.map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={st.onClick}
                    className={`flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition cursor-pointer ${
                      st.isCurrent
                        ? 'bg-white/95 shadow-xs ring-1 ring-[#C9A45C]/45'
                        : 'hover:bg-white/70'
                    }`}
                  >
                    <span
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] ${
                        st.statusTone === 'done'
                          ? 'bg-[#14533C] text-white'
                          : st.statusTone === 'attention'
                            ? 'border-[1.5px] border-[#C9A45C] bg-[#FBF5E8]'
                            : st.statusTone === 'active'
                              ? 'border-[1.5px] border-[#111114] bg-[#FBF5E8]'
                              : 'border border-[#D8D0C4] bg-white'
                      }`}
                    >
                      {st.statusTone === 'done' ? (
                        <Check className="h-3 w-3 stroke-[2.8]" />
                      ) : st.statusTone === 'attention' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-[#C9A45C]" />
                      ) : st.statusTone === 'active' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-[#111114]" />
                      ) : (
                        <span className="h-1 w-1 rounded-[1px] bg-[#C9C0B3]" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold leading-tight text-[#111114]">
                        {st.title}
                      </div>
                      <div
                        className={`text-[11px] font-medium leading-tight mt-0.5 ${
                          st.statusTone === 'done'
                            ? 'text-[#14533C]'
                            : st.statusTone === 'attention'
                              ? 'text-[#9A742B]'
                              : st.statusTone === 'active'
                                ? 'text-[#18171B]'
                                : 'text-[#787168]'
                        }`}
                      >
                        {st.statusText}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* LATEST SIGNAL Sovereign Emerald Frosted Band */}
            {primarySignal && (
              <div className="glass-tint-sky mt-4 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#14533C]">
                  LATEST SIGNAL
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <CatalogueBadge catalogueId={primarySignal.catalogueId} />
                  <ClaimBadge label={primarySignal.label} />
                </div>
                <p className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug text-[#111114]">
                  {primarySignal.title}
                </p>
              </div>
            )}

            {/* Full-Width Piano Obsidian Primary CTA */}
            {isAeDealView ? (
              nextStageInDeal ? (
                <button
                  type="button"
                  onClick={() => {
                    if (nextStageInDeal.stage === 2) {
                      setAeAfterMeetingTab('debrief');
                    }
                    setAeStage(nextStageInDeal.stage);
                  }}
                  className="btn-claret mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold cursor-pointer"
                >
                  Next Stage: {nextStageInDeal.short}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCloseDeal}
                  className="btn-sage mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Done · Portfolio
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() =>
                  handleOpenDeal(
                    railAccount.id,
                    railProgress.nextAction.stage,
                    railProgress.nextAction.subTab
                  )
                }
                className="btn-claret mt-4 flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold cursor-pointer"
              >
                {railProgress.nextAction.label}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Collapsible HOW WHYLINE WORKS Trust Footer (keeps Deal Flow rail airy) */}
            <div className="mt-4 border-t border-[#C9A45C]/25 pt-3">
              <button
                type="button"
                aria-expanded={howItWorksOpen}
                onClick={() => setHowItWorksOpen((v) => !v)}
                className="compact-pill flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[#5C5750] transition hover:text-[#111114] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#9A742B]" />
                  <span>Agents draft. You decide.</span>
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    howItWorksOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {howItWorksOpen && (
                <div className="animate-accordion mt-2.5 space-y-1.5">
                  <p className="font-display text-[13px] font-semibold leading-snug text-[#111114]">
                    Agents draft. You decide. The buyer confirms.
                  </p>
                  <ul className="space-y-1 text-[11px] leading-relaxed text-[#5C5750]">
                    <li>Every brief cites dated public sources.</li>
                    <li>Nothing sends or syncs without your click.</li>
                    <li>Silence never counts as confirmation.</li>
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      </aside>
    );
  };

  /* ============================================================================
     DESKTOP NON-AE STEP BAR (Setup / SDR / Leader / Partners)
  ============================================================================ */
  const renderDesktopNonAeStepBar = () => {
    if (phonePreview || inSetup || role === 'ae') return null;
    const nextStepObj = nonAeStepsList.find((s) => s.num === currentNonAeStep + 1);
    return (
      <div className="no-print mb-5 hidden lg:flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#C9A45C]/30 bg-[#FAF8F4]/85 px-4 py-2.5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-2">
          <span className="eyebrow-rule mr-1">
            {inSetup
              ? 'WORKSPACE SET UP'
              : role === 'sdr'
                ? 'SDR OUTBOUND'
                : role === 'leader'
                  ? 'SALES LEADER'
                  : 'PARTNER ECOSYSTEM'}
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
          {!inSetup && role === 'sdr' && (
            <div className="relative">
              <select
                aria-label="Switch active account"
                value={selectedAccount.id}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="appearance-none rounded-lg border border-[#C9A45C]/30 bg-white py-1.5 pl-3 pr-8 text-xs font-semibold text-[#111114] outline-none focus:border-[#C9A45C]/65 cursor-pointer"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.timingVerdict})
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C5750]" />
            </div>
          )}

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
      {/* Desktop Trackable 4-Stage Horizontal Workflow Bar Inside Every Opened Deal */}
      {!phonePreview && isAeDealView && openedAccount && openedDealProgress && (
        <div className="glass-card no-print mb-5 hidden lg:block rounded-2xl p-3.5">
          {/* Top Context Row: ← Portfolio | Company Name | Active Stage & Completion */}
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={handleCloseDeal}
                className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111114] cursor-pointer"
              >
                <ArrowLeft className="h-3 w-3 text-[#9A742B]" /> Portfolio
              </button>
              <span className="text-[#C9C0B3]">/</span>
              <span className="truncate font-display text-sm font-semibold text-[#111114]">
                {openedAccount.name}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2.5 text-[11px]">
              <span className="font-medium text-[#5C5750]">
                {activeWorkflowStage.purpose}
              </span>
              <span aria-hidden="true" className="h-3 w-px bg-[#D8D0C4]" />
              <span className="rounded-md border border-[#14533C]/25 bg-[#EAF4EF]/90 px-2 py-0.5 font-semibold text-[#14533C] tabular-nums">
                {completedStagesCount} of 4 done
              </span>
            </div>
          </div>

          {/* 4-Stage Horizontal Stepper Bar */}
          <div className="flex items-stretch gap-1.5">
            {DEAL_WORKFLOW_STAGES.map((wf, idx) => {
              const stageInfo = openedDealProgress.stages.find((s) => s.stage === wf.stage);
              const active = aeStage === wf.stage;
              const isDone = stageInfo?.status === 'done';
              const isAttention = stageInfo?.status === 'attention';
              return (
                <React.Fragment key={wf.stage}>
                  {idx > 0 && (
                    <div className="flex shrink-0 items-center text-[#C9C0B3]" aria-hidden="true">
                      <ChevronRight className="h-3.5 w-3.5" />
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (wf.stage === 2 && aeStage !== 2) {
                        setAeAfterMeetingTab('debrief');
                      }
                      setAeStage(wf.stage);
                    }}
                    className={`group flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition cursor-pointer active:scale-[0.99] ${
                      active
                        ? 'btn-claret'
                        : isDone
                          ? 'border-[#14533C]/25 bg-[#EAF4EF]/80 text-[#111114] hover:bg-[#DCEEE5]/90'
                          : isAttention
                            ? 'border-[#C9A45C]/40 bg-[#FBF5E8]/85 text-[#111114] hover:bg-[#F5E9CE]/90'
                            : 'border-[#C9A45C]/20 bg-white/60 text-[#111114] hover:bg-white/90'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold transition ${
                        active
                          ? 'bg-[#C9A45C]/20 text-[#E6CA8A] ring-1 ring-[#C9A45C]/40'
                          : isDone
                            ? 'bg-gradient-to-b from-[#19674B] to-[#14533C] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_2px_6px_-2px_rgba(20,83,60,0.45)]'
                            : isAttention
                              ? 'border border-[#C9A45C] bg-[#FBF5E8] text-[#9A742B]'
                              : 'border border-[#D8D0C4] bg-white/90 text-[#5C5750]'
                      }`}
                    >
                      {isDone && !active ? (
                        <Check className="h-3.5 w-3.5 stroke-[2.8]" />
                      ) : (
                        wf.stage
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate text-xs font-bold leading-tight ${
                          active
                            ? 'text-[#FAF8F4]'
                            : isDone
                              ? 'text-[#14533C]'
                              : 'text-[#111114]'
                        }`}
                      >
                        {wf.stage}. {wf.title}
                      </div>
                      <div
                        className={`mt-0.5 truncate text-[10.5px] leading-tight ${
                          active
                            ? 'text-[#E6CA8A]/85'
                            : isDone
                              ? 'text-[#19674B]'
                              : 'text-[#5C5750]'
                        }`}
                      >
                        {wf.purpose}
                      </div>
                    </div>
                  </button>
                </React.Fragment>
              );
            })}
          </div>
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
          onOpenConnections={() => setConnectionsModalOpen(true)}
          accountCount={accounts.length}
          onAddSuggestedAccount={handleAddSuggestedAccount}
          onReplaceWorkspaceAccounts={handleReplaceAccounts}
          onStartRole={(r) => {
            setInSetup(false);
            setRole(r);
            if (r === 'ae') setOpenedDealId(null);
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
            calmMode={!showPortfolioPanel}
            onOpenDeal={handleOpenDeal}
            onAddAccount={handleAddAccount}
            onUpdateAccountById={handleUpdateAccountById}
            onOpenConnections={() => setConnectionsModalOpen(true)}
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
                  onOpenConnections={() => setConnectionsModalOpen(true)}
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
          onRevealContact={handleRevealContact}
          onAddOutreachProspects={handleAddOutreachProspects}
        />
      ) : role === 'leader' ? (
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
        <PartnerWorkspace
          accounts={accounts}
          onOpenAccount={(id) => handleOpenDeal(id, 1)}
        />
      )}
    </div>
  );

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
      {/* Living Golden-Hour Dubai Skyline Backdrop (GPU-Isolated 2-Layer Opacity Cross-Fade) */}
      <div
        className="pointer-events-none fixed inset-0 z-0 overflow-hidden no-print [contain:strict]"
        aria-hidden="true"
      >
        <div ref={skylineStageRef} className="dubai-skyline-stage">
          <div className="dubai-skyline-backdrop absolute inset-0" />
          <div ref={skylineBlurRef} className="dubai-skyline-backdrop-blurred absolute inset-0" />
        </div>
        <div className="dubai-sunbeam-sweep" />
        <div className="dubai-skyline-veil absolute inset-0" />
      </div>

      {/* Interactive 18K Champagne-Gold Specular Cursor Spotlight (Leaf-Only Ref) */}
      <div
        ref={cursorAuraRef}
        className="cursor-gold-aura pointer-events-none fixed inset-0 z-[1] no-print [contain:strict]"
        aria-hidden="true"
      />

      {/* Subtle Travertine Micro-Grain */}
      <div className="pearl-grain pointer-events-none fixed inset-0 z-0 no-print [contain:strict]" aria-hidden="true" />

      {phonePreview ? (
        /* ============================================================
           AUTHENTIC iPHONE 16 PRO MAX (430×932) PREVIEW BEZEL
        ============================================================ */
        <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center p-4">
          <div
            aria-label="iPhone 16 Pro Max preview"
            className="iphone-preview-shell phone-preview-shell parchment-canvas animate-glass-in relative flex h-[min(92dvh,880px)] w-[430px] max-w-full flex-col overflow-hidden rounded-[52px] border-[8px] border-[#1A191D] shadow-[0_36px_92px_-16px_rgba(17,17,20,0.48),0_0_48px_-14px_rgba(201,164,92,0.34)] ring-1 ring-[#E6CA8A]/45 [transform:translateZ(0)]"
          >
            {/* Dedicated 9:16 Portrait Golden-Hour Dubai Skyline inside iPhone Preview */}
            <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden [contain:strict]" aria-hidden="true">
              <div ref={mobileSkylineStageRef} className="dubai-skyline-stage">
                <div className="dubai-skyline-mobile-frame absolute inset-0" />
                <div ref={mobileSkylineBlurRef} className="dubai-skyline-mobile-frame-blurred absolute inset-0" />
              </div>
              <div className="dubai-sunbeam-sweep" />
              <div className="dubai-skyline-veil absolute inset-0" />
            </div>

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
           DESKTOP & RESPONSIVE FULL-WIDTH PARCHMENT WORKSPACE
        ============================================================ */
        <>
          {renderTopNavBar(false)}

          <div
            ref={mainScrollRef}
            className="relative z-10 min-h-0 flex-1 overflow-y-auto overflow-x-clip overscroll-contain [will-change:scroll-position] pb-[calc(6rem+env(safe-area-inset-bottom,0px))] lg:pb-16"
          >
            <div
              className={`mx-auto flex w-full items-start transition-all duration-200 ${
                !showPortfolioPanel ? 'calm-space' : ''
              } ${
                !inSetup && role === 'ae'
                  ? isAePortfolioView && !showPortfolioPanel
                    ? 'max-w-[1140px] gap-8 px-4 py-4 sm:px-8 sm:py-7 lg:py-9'
                    : 'max-w-[1460px] gap-7 xl:gap-9 px-4 py-4 sm:px-7 sm:py-6 lg:py-7'
                  : 'max-w-[1200px] gap-8 px-4 py-4 sm:px-8 sm:py-7 lg:py-9'
              }`}
            >
              {renderWorkspaceContent()}

              {/* Floating Right-Hand Frosted Glass DEAL FLOW Rail (Always visible inside an opened deal; optional on Portfolio via Deal Panel toggle) */}
              {!inSetup && role === 'ae' && (isAeDealView || showPortfolioPanel) && renderDealFlowRail()}
            </div>
          </div>

          {/* Floating Mobile Frosted Parchment Bottom Dock (< lg) */}
          {renderBottomDock(false)}
        </>
      )}

      {/* Live API Connections Modal (Exa, LLM, STT, Enrichment) */}
      <ConnectionsModal
        open={connectionsModalOpen}
        onClose={() => setConnectionsModalOpen(false)}
        config={connections}
        onSaveConfig={handleSaveConnections}
      />
    </div>
  );
}

export default App;
