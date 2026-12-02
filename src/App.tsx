import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Check,
  ChevronDown,
  Handshake,
  LineChart,
  Monitor,
  PhoneCall,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Wifi,
  PanelRight,
  Feather,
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
import { HubspotCompanyImportItem, SetupWizard } from './components/setup/SetupWizard';
import { AeAccountsStep } from './components/ae/AeAccountsStep';
import { AeBriefStep } from './components/ae/AeBriefStep';
import { AeAfterMeetingStep } from './components/ae/AeAfterMeetingStep';
import { AeQualificationStep } from './components/ae/AeQualificationStep';
import { AeUpdateCrmStep } from './components/ae/AeUpdateCrmStep';
import { SdrWorkspace } from './components/sdr/SdrWorkspace';
import { LeaderWorkspace } from './components/leader/LeaderWorkspace';
import { PartnerWorkspace } from './components/partner/PartnerWorkspace';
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
    { num: 1, label: 'Your company', short: 'Company' },
    { num: 2, label: 'Your ICP', short: 'ICP' },
    { num: 3, label: 'Your accounts', short: 'Accounts' },
    { num: 4, label: 'Back to your CRM', short: 'CRM Rules' },
    { num: 5, label: 'Ready', short: 'Ready' },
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

export function App() {
  // Core Deal Intelligence State (Account-first, persisted locally)
  const [accounts, setAccounts] = useState<AccountRecord[]>(() =>
    loadJson(LS_KEYS.accounts, initialAccounts)
  );
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => {
    const loaded = loadJson<AccountRecord[]>(LS_KEYS.accounts, initialAccounts);
    return loaded[0]?.id || initialAccounts[0].id;
  });
  const [profile, setProfile] = useState<SellerProfile>(() =>
    loadJson(LS_KEYS.profile, initialSellerProfile)
  );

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

  // Live API Connections, Calm White-Space Mode, Reset Confirmation & iPhone 16 Pro Max (430x932) Preview Mode
  const [connections, setConnections] = useState<ApiConnectionsConfig>(() => getStoredConnections());
  const [connectionsModalOpen, setConnectionsModalOpen] = useState(false);
  const [phonePreview, setPhonePreview] = useState(false);
  const [calmMode, setCalmMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('whyline_calm_space_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const mainScrollRef = useRef<HTMLDivElement | null>(null);

  const activeMode: UserRole | 'setup' = inSetup ? 'setup' : role;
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
      localStorage.setItem('whyline_calm_space_v1', String(calmMode));
    } catch {
      // ignore storage errors
    }
  }, [calmMode]);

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

  const handleImportHubspotCompanies = (companies: HubspotCompanyImportItem[]): number => {
    const existingIds = new Set(accounts.map((a) => a.hubspotCompanyId));
    const existingDomains = new Set(
      accounts.map((a) => a.domain.toLowerCase().trim()).filter(Boolean)
    );
    const existingNames = new Set(accounts.map((a) => a.name.toLowerCase().trim()));

    const fresh = companies.filter((c) => {
      if (existingIds.has(c.hubspotCompanyId)) return false;
      const dom = c.domain.toLowerCase().trim();
      if (dom && existingDomains.has(dom)) return false;
      if (existingNames.has(c.name.toLowerCase().trim())) return false;
      return true;
    });

    if (fresh.length === 0) return 0;

    const today = new Date().toISOString().slice(0, 10);
    const importedRecords: AccountRecord[] = fresh.map((c, idx) => {
      const cleanDomain =
        c.domain.trim() || `${c.name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'company'}.com`;
      const baseSignal = [
        {
          id: `hs-sig-${c.hubspotCompanyId}-${idx}`,
          title: `${c.name} imported from HubSpot CRM (${c.industry})`,
          summary: `Account-first record anchored to HubSpot Company #${c.hubspotCompanyId}. Refresh Brief v12 to enrich with Exa + AI public signals.`,
          label: 'Known' as const,
          sourceName: 'HubSpot CRM',
          sourceUrl: cleanDomain ? `https://${cleanDomain}` : '',
          publishedDate: today,
          doNotMention: false,
          origin: 'public_news' as const,
        },
      ];
      const created = createNewAccountFromExa(
        c.name,
        cleanDomain,
        c.industry || profile.icpIndustries[0] || 'Enterprise',
        c.region || profile.icpRegions[0] || 'UAE',
        profile.icpRoles[0] || 'CISO',
        baseSignal,
        false
      );
      return {
        ...created,
        id: `acc-hs-${c.hubspotCompanyId}`,
        hqCity: c.city || created.hqCity,
        hubspotCompanyId: c.hubspotCompanyId,
        meetingDate: undefined,
      };
    });

    setAccounts((prev) => [...importedRecords, ...prev]);
    return importedRecords.length;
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

  const handleNextNonAe = () => {
    const maxStep = nonAeStepsList[nonAeStepsList.length - 1].num;
    if (currentNonAeStep < maxStep) {
      setNonAeStep(currentNonAeStep + 1);
    }
  };

  const activeDealStageInfo = openedDealProgress?.stages.find((s) => s.stage === aeStage) || null;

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
      <div className="glass-dock flex w-full items-center justify-between gap-0.5 rounded-full p-1">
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
              className={`compact-pill flex min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-2 py-1.5 text-[11px] font-semibold transition active:scale-95 cursor-pointer ${
                active
                  ? 'btn-claret'
                  : 'text-[#6c5b55] hover:text-[#1c1013]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{short}</span>
            </button>
          );
        })}
        <button
          type="button"
          title="Workspace Set up"
          aria-label="Workspace Set up"
          onClick={() => setInSetup((s) => !s)}
          className={`compact-pill flex shrink-0 items-center justify-center rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition active:scale-95 cursor-pointer ${
            inSetup
              ? 'btn-claret'
              : 'text-[#6c5b55] hover:text-[#1c1013]'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
        </button>
      </div>
    </nav>
  );

  /* ============================================================================
     SINGLE-ROW FROSTED PARCHMENT TOP NAVIGATION BAR
  ============================================================================ */
  const renderTopNavBar = (compactPhone: boolean) => (
    <header
      className={`no-print sticky top-0 z-30 border-b border-[#e3dace] bg-[#fcf9f3]/88 backdrop-blur-2xl ${
        compactPhone ? 'px-3 py-2' : 'px-3 py-2 sm:px-6 sm:py-2.5'
      }`}
    >
      <div
        className={`mx-auto flex items-center justify-between ${
          compactPhone ? 'w-full gap-1.5' : 'max-w-[1380px] gap-2 sm:gap-2.5'
        }`}
      >
        {/* Left: WL Deep Claret Monogram + WhyLine Serif + GCC Parchment Badge */}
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
            className={`flex items-center justify-center bg-[#541625] text-[#fdfaf5] shadow-xs transition group-hover:brightness-110 ${
              compactPhone
                ? 'h-7 w-7 rounded-[8px]'
                : 'h-7 w-7 rounded-[8px] sm:h-9 sm:w-9 sm:rounded-[10px]'
            }`}
          >
            <span
              className={`font-display font-bold leading-none tracking-tight ${
                compactPhone ? 'text-xs' : 'text-xs sm:text-sm'
              }`}
            >
              WL
            </span>
          </div>
          <span
            className={`font-display font-bold tracking-tight text-[#1c1013] leading-none ${
              compactPhone ? 'text-base' : 'text-base sm:text-xl'
            }`}
          >
            WhyLine
          </span>
          {!compactPhone && (
            <span className="hidden sm:inline-flex rounded-md border border-[#ddd3c4] bg-[#f4efe6] px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#6d5c55]">
              GCC
            </span>
          )}
        </button>

        {/* Center: 4-Role Segmented Frosted Cream Pill Tray (Desktop) */}
        {!compactPhone && (
          <nav
            aria-label="Role navigation"
            className="glass-pill hidden lg:inline-flex items-center gap-0.5 rounded-xl p-1"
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
                  className={`compact-pill rounded-lg px-4 py-1.5 text-xs transition cursor-pointer ${
                    active
                      ? 'bg-white font-semibold text-[#1c1013] shadow-sm'
                      : 'font-medium text-[#6c5b55] hover:text-[#1c1013]'
                  }`}
                >
                  {navLabel}
                </button>
              );
            })}
          </nav>
        )}

        {/* Right: Botanical Sage APIs Button + iPhone 16 Pro Max + Setup + Reset */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setConnectionsModalOpen(true)}
            className={`compact-pill inline-flex items-center gap-1.5 rounded-lg border font-semibold transition cursor-pointer active:scale-95 ${
              compactPhone
                ? 'px-2 py-1 text-[11px]'
                : 'px-2 py-1 text-[11px] sm:px-3 sm:py-1.5 sm:text-xs'
            } ${
              liveServicesCount > 0
                ? 'border-[#c3decb] bg-[#e7f2ec] text-[#1f593c] hover:bg-[#dcece3]'
                : 'border-[#e8d39f] bg-[#faf2de] text-[#7c5612] hover:bg-[#f4e6c2]'
            }`}
            title="Configure Live APIs (Exa, Gemini/Claude/OpenAI, STT, HubSpot, Enrichment)"
          >
            {liveServicesCount > 0 ? (
              <Sparkles
                className={`shrink-0 text-[#2f7b55] ${
                  compactPhone ? 'h-3 w-3' : 'h-3 w-3 sm:h-3.5 sm:w-3.5'
                }`}
              />
            ) : (
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#c3912e]" />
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
              ) : compactPhone ? (
                'Preview Mode'
              ) : (
                <>
                  <span className="sm:hidden">Preview Mode</span>
                  <span className="hidden sm:inline">Preview Mode · Connect APIs</span>
                </>
              )}
            </span>
          </button>

          {!compactPhone && (
            <button
              type="button"
              onClick={() => setCalmMode((v) => !v)}
              className={`compact-pill hidden lg:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer active:scale-95 whitespace-nowrap ${
                calmMode
                  ? 'border-[#d6cab9] bg-[#f7f2e8] text-[#4a3731] hover:bg-[#efe7d8]'
                  : 'btn-parchment text-[#5c4c47] hover:text-[#1c1013]'
              }`}
              title={
                calmMode
                  ? 'Calm Space is ON (generous white space; Deal Flow rail opens inside deals). Click to show full side-by-side Inspector.'
                  : 'Inspector View is ON. Click to switch to Calm Space white-space layout.'
              }
            >
              {calmMode ? (
                <Feather className="h-3.5 w-3.5 shrink-0 text-[#541625]" />
              ) : (
                <PanelRight className="h-3.5 w-3.5 shrink-0 text-[#541625]" />
              )}
              <span>{calmMode ? 'Calm Space' : 'Inspector'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setPhonePreview((v) => !v)}
            className={`compact-pill items-center rounded-lg font-semibold transition cursor-pointer active:scale-95 whitespace-nowrap ${
              phonePreview
                ? 'inline-flex gap-1 px-2 py-1 text-[11px] btn-claret'
                : 'hidden lg:inline-flex gap-1.5 px-3 py-1.5 text-xs btn-parchment text-[#1c1013]'
            }`}
            title={
              phonePreview
                ? 'Return to full Desktop workspace'
                : 'Preview iPhone 16 Pro Max (430 × 932) layout'
            }
          >
            {phonePreview ? (
              <Monitor className="h-3 w-3 shrink-0" />
            ) : (
              <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#5c4c47]" />
            )}
            <span>{phonePreview ? 'Desktop' : 'iPhone 16 Pro Max'}</span>
          </button>

          {!compactPhone && (
            <button
              type="button"
              onClick={() => setInSetup((s) => !s)}
              className={`compact-pill hidden lg:inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer active:scale-95 whitespace-nowrap ${
                inSetup
                  ? 'btn-claret'
                  : 'btn-parchment text-[#5c4c47] hover:text-[#1c1013]'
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
                ? 'border border-[#c97c8f] bg-[#7a1e34] px-2.5 text-[11px] text-[#fdfaf5] shadow-xs hover:bg-[#5e182a]'
                : 'btn-parchment text-[#5c4c47] hover:text-[#1c1013]'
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
        </div>
      </div>

      {/* Mobile / iPhone 16 Pro Max Contextual Opened-Deal Stage Bar */}
      {isAeDealView && openedAccount && openedDealProgress && (
        <div className={`mt-1.5 space-y-1 ${compactPhone ? 'block' : 'lg:hidden'}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseDeal}
              className="compact-pill btn-parchment inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-[#541625] cursor-pointer active:scale-95"
            >
              <ArrowLeft className="h-3 w-3" /> Accounts
            </button>
            <span className="min-w-0 flex-1 truncate text-right font-display text-[13px] font-bold leading-tight text-[#1c1013]">
              {openedAccount.name}
            </span>
          </div>
          <div className="glass-pill grid grid-cols-4 keep-4-col gap-0.5 rounded-lg p-0.5">
            {openedDealProgress.stages.map((st) => {
              const active = aeStage === st.stage;
              const isDone = st.status === 'done';
              const isAttention = st.status === 'attention';
              const compactStageLabel =
                st.stage === 1
                  ? 'Brief'
                  : st.stage === 2
                    ? 'Debrief'
                    : st.stage === 3
                      ? 'Wheel'
                      : 'CRM';
              return (
                <button
                  key={st.stage}
                  type="button"
                  onClick={() => {
                    if (st.stage === 2) {
                      setAeAfterMeetingTab('debrief');
                    }
                    setAeStage(st.stage);
                  }}
                  className={`compact-pill inline-flex items-center justify-center gap-1 rounded-md px-1 py-1 text-[10.5px] font-semibold transition cursor-pointer active:scale-95 ${
                    active
                      ? 'btn-claret'
                      : isDone
                        ? 'bg-[#e7f2ec] text-[#1f593c]'
                        : isAttention
                          ? 'bg-[#faf2de] text-[#835e18]'
                          : 'text-[#5c4c47] hover:bg-white/75'
                  }`}
                >
                  <span
                    className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3.5px] text-[9px] font-bold ${
                      active
                        ? 'bg-white/20 text-white'
                        : isDone
                          ? 'bg-[#2f7b55] text-white'
                          : isAttention
                            ? 'border border-[#b38225] bg-[#fdf7e7] text-[#835e18]'
                            : 'bg-[#e5ddd0] text-[#5c4c47]'
                    }`}
                  >
                    {isDone ? <Check className="h-2 w-2 stroke-[3]" /> : st.stage}
                  </span>
                  <span className="truncate">{compactStageLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Mobile / iPhone Non-AE Step Strip (suppressed in Setup since SetupWizard renders its own 5-step header) */}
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
                        ? 'bg-[#e7f2ec] text-[#1f593c]'
                        : 'text-[#5c4c47]'
                  }`}
                >
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] text-[10px] font-bold ${
                      active
                        ? 'bg-white/20 text-white'
                        : done
                          ? 'bg-[#2f7b55] text-white'
                          : 'bg-[#e5ddd0] text-[#5c4c47]'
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
        statusText: railProgress.replyVerified
          ? 'Verified'
          : railProgress.debriefDone
            ? 'Reply due'
            : 'Not sent',
        statusTone: railProgress.replyVerified
          ? 'done'
          : railProgress.debriefDone
            ? 'attention'
            : 'idle',
        isCurrent: isAeDealView && aeStage === 2 && aeAfterMeetingTab !== 'debrief',
        onClick: () => handleOpenDeal(railAccount.id, 2, 'recap'),
      },
      {
        key: 'wheel',
        title: 'Wheel',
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
        title: 'HubSpot CRM',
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
        className="no-print hidden lg:block w-[300px] xl:w-[320px] shrink-0 sticky top-[76px] select-none"
      >
        <div className="glass-dock relative overflow-hidden rounded-[24px] p-5">
          {/* Soft Ambient Sage & Blush Refraction Glows behind lower signal card */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 -right-16 h-44 w-44 rounded-full bg-[#c47e90]/14 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-32 -left-12 h-48 w-48 rounded-full bg-[#2f7b55]/14 blur-3xl"
          />

          <div className="relative z-10">
            {/* Quick Return to Portfolio + Deal Switcher when inside a Deal Stage */}
            {isAeDealView && openedAccount && (
              <div className="mb-3.5 flex items-center justify-between gap-2 border-b border-[#e3dace] pb-3">
                <button
                  type="button"
                  onClick={handleCloseDeal}
                  className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#541625] cursor-pointer"
                >
                  <ArrowLeft className="h-3 w-3" /> All Accounts
                </button>
                <div className="relative min-w-0 flex-1">
                  <select
                    aria-label="Switch opened deal"
                    value={openedAccount.id}
                    onChange={(e) => handleOpenDeal(e.target.value, aeStage)}
                    className="w-full appearance-none rounded-lg border border-[#dfd5c6] bg-white/85 py-1 pl-2 pr-6 text-[11px] font-semibold text-[#1c1013] outline-none focus:border-[#541625]/40 cursor-pointer truncate"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[#6c5b55]" />
                </div>
              </div>
            )}

            {/* Eyebrow */}
            <span className="eyebrow-rule">DEAL FLOW</span>

            {/* Company Identity */}
            <div className="mt-3 flex items-start gap-3">
              <div
                className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl font-display text-sm font-bold tracking-tight ${
                  isParked
                    ? 'border border-[#ddd3c4] bg-[#ece6dc] text-[#6d605a]'
                    : 'bg-[#541625] text-[#fdfaf5] shadow-xs'
                }`}
              >
                {initials}
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold leading-snug text-[#1c1013]">
                  {railAccount.name}
                </h2>
                <p className="mt-0.5 text-[11px] leading-snug text-[#6c5b55]">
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
                className="pointer-events-none absolute left-[29px] top-6 bottom-6 w-px border-l border-dashed border-[#d4c8b8]"
              />

              <div className="relative z-10 space-y-1">
                {timelineStages.map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={st.onClick}
                    className={`flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition cursor-pointer ${
                      st.isCurrent
                        ? 'bg-white/95 shadow-xs ring-1 ring-[#541625]/20'
                        : 'hover:bg-white/70'
                    }`}
                  >
                    <span
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] ${
                        st.statusTone === 'done'
                          ? 'bg-[#2f7b55] text-white'
                          : st.statusTone === 'attention'
                            ? 'border-[1.5px] border-[#b38225] bg-[#fdf7e7]'
                            : st.statusTone === 'active'
                              ? 'border-[1.5px] border-[#541625] bg-[#f8ecef]'
                              : 'border border-[#ccc3b6] bg-white'
                      }`}
                    >
                      {st.statusTone === 'done' ? (
                        <Check className="h-3 w-3 stroke-[2.8]" />
                      ) : st.statusTone === 'attention' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-[#b38225]" />
                      ) : st.statusTone === 'active' ? (
                        <span className="h-1.5 w-1.5 rounded-[1.5px] bg-[#541625]" />
                      ) : (
                        <span className="h-1 w-1 rounded-[1px] bg-[#c5b9aa]" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold leading-tight text-[#1c1013]">
                        {st.title}
                      </div>
                      <div
                        className={`text-[11px] font-medium leading-tight mt-0.5 ${
                          st.statusTone === 'done'
                            ? 'text-[#2f7b55]'
                            : st.statusTone === 'attention'
                              ? 'text-[#8a651d]'
                              : st.statusTone === 'active'
                                ? 'text-[#541625]'
                                : 'text-[#7c6b65]'
                        }`}
                      >
                        {st.statusText}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* LATEST SIGNAL Botanical Sage Frosted Band */}
            {primarySignal && (
              <div className="glass-tint-sky mt-4 rounded-xl p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#456353]">
                  LATEST SIGNAL
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <CatalogueBadge catalogueId={primarySignal.catalogueId} />
                  <ClaimBadge label={primarySignal.label} />
                </div>
                <p className="mt-1.5 line-clamp-2 text-xs font-medium leading-snug text-[#1c1013]">
                  {primarySignal.title}
                </p>
              </div>
            )}

            {/* Full-Width Deep Claret Velvet Primary CTA */}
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
                  Done · All Accounts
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
            <div className="mt-4 border-t border-[#e3dace] pt-3">
              <button
                type="button"
                aria-expanded={howItWorksOpen}
                onClick={() => setHowItWorksOpen((v) => !v)}
                className="compact-pill flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[#6c5b55] transition hover:text-[#1c1013] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#541625]" />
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
                  <p className="font-display text-[13px] font-bold leading-snug text-[#1c1013]">
                    Agents draft. You decide. The buyer confirms.
                  </p>
                  <ul className="space-y-1 text-[11px] leading-relaxed text-[#5c4c47]">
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
      <div className="no-print mb-5 hidden lg:flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e3dace] bg-[#fffdf9]/85 px-4 py-2.5 backdrop-blur-xl">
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
                        ? 'bg-[#e7f2ec] text-[#1f593c]'
                        : 'text-[#5c4c47] hover:text-[#1c1013]'
                  }`}
                >
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] text-[10px] font-bold ${
                      active
                        ? 'bg-white/20 text-white'
                        : done
                          ? 'bg-[#2f7b55] text-white'
                          : 'bg-[#e5ddd0] text-[#5c4c47]'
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
                className="appearance-none rounded-lg border border-[#dfd5c6] bg-white py-1.5 pl-3 pr-8 text-xs font-semibold text-[#1c1013] outline-none focus:border-[#541625]/40 cursor-pointer"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.timingVerdict})
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6c5b55]" />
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
      {/* Desktop Deal Breadcrumb + 1-Line Stage Orientation Cue when inside an opened AE deal */}
      {!phonePreview && isAeDealView && openedAccount && (
        <div className="no-print mb-6 hidden lg:flex items-center justify-between gap-4 rounded-xl border border-[#e3dace]/80 bg-[#fffdf9]/80 px-4 py-2.5 text-xs backdrop-blur-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={handleCloseDeal}
              className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#541625] cursor-pointer"
            >
              <ArrowLeft className="h-3 w-3" /> All Accounts
            </button>
            <span className="text-[#c9beb0]">/</span>
            <span className="truncate font-display text-sm font-bold text-[#1c1013]">
              {openedAccount.name}
            </span>
            {activeDealStageInfo && (
              <>
                <span className="text-[#c9beb0]">·</span>
                <span className="rounded-md border border-[#e4cfd4] bg-[#f8ecef] px-2 py-0.5 text-[11px] font-semibold text-[#541625]">
                  {activeDealStageInfo.stage}. {activeDealStageInfo.label}
                </span>
              </>
            )}
          </div>
          <span className="shrink-0 text-[11px] font-medium text-[#6c5b55]">
            {aeStage === 1
              ? 'Read 60-sec brief before your call'
              : aeStage === 2
                ? 'Capture debrief, send recap & verify buyer reply'
                : aeStage === 3
                  ? 'Confirm qualification letter by letter'
                  : 'Review & approve safe HubSpot write-back'}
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
          onOpenConnections={() => setConnectionsModalOpen(true)}
          onImportHubspotCompanies={handleImportHubspotCompanies}
          accountCount={accounts.length}
          onAddSuggestedAccount={handleAddSuggestedAccount}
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
            hubspotPortalName={profile.hubspotPortalName}
            isCompactPhone={phonePreview}
            calmMode={calmMode}
            onOpenDeal={handleOpenDeal}
            onAddAccount={handleAddAccount}
            onImportHubspotCompanies={handleImportHubspotCompanies}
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
            )}
            {aeStage === 3 && (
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
            )}
            {aeStage === 4 && (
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

  return (
    <div className="parchment-canvas relative flex h-[100dvh] flex-col overflow-hidden text-[#1c1013]">
      {/* Subtle Parchment Micro-Grain */}
      <div className="pearl-grain pointer-events-none fixed inset-0 z-0 no-print" aria-hidden="true" />

      {/* Warm Architectural Blush, Antique Champagne & Forest Sage Ambient Glows */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden no-print" aria-hidden="true">
        <div
          className="absolute -bottom-36 -left-24 h-[520px] w-[520px] rounded-full blur-[140px] opacity-[0.18]"
          style={{ backgroundColor: '#c47e90' }}
        />
        <div
          className="absolute top-1/4 -right-24 h-[480px] w-[480px] rounded-full blur-[140px] opacity-[0.12]"
          style={{ backgroundColor: '#2f7b55' }}
        />
        <div
          className="absolute -top-32 left-1/3 h-[420px] w-[420px] rounded-full blur-[130px] opacity-[0.16]"
          style={{ backgroundColor: '#dec280' }}
        />
      </div>

      {phonePreview ? (
        /* ============================================================
           AUTHENTIC iPHONE 16 PRO MAX (430×932) PREVIEW BEZEL
        ============================================================ */
        <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center p-4">
          <div
            aria-label="iPhone 16 Pro Max preview"
            className="iphone-preview-shell phone-preview-shell parchment-canvas relative flex h-[min(92dvh,880px)] w-[430px] max-w-full flex-col overflow-hidden rounded-[52px] border-[8px] border-[#261117] shadow-[0_32px_84px_-16px_rgba(43,9,18,0.40)] ring-1 ring-white/50 [transform:translateZ(0)]"
          >
            {/* Compact iOS Dynamic Island Status Strip */}
            <div className="no-print relative z-40 flex h-11 shrink-0 items-center justify-between bg-[#fcf9f3]/90 px-7 backdrop-blur-2xl select-none">
              <span className="text-[12px] font-bold tracking-tight text-[#1c1013] tabular-nums">
                9:41
              </span>
              <div
                aria-hidden="true"
                className="flex h-[24px] w-[108px] items-center justify-end rounded-full bg-[#1c0a0f] pr-2.5 shadow-inner"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-[#2e141c] ring-1 ring-[#dec280]/25" />
              </div>
              <div className="flex items-center gap-1.5 text-[#1c1013]" aria-hidden="true">
                <span className="flex items-end gap-[1.5px] h-2.5">
                  <span className="w-[2px] h-1 rounded-full bg-[#1c1013]" />
                  <span className="w-[2px] h-1.5 rounded-full bg-[#1c1013]" />
                  <span className="w-[2px] h-2 rounded-full bg-[#1c1013]" />
                  <span className="w-[2px] h-2.5 rounded-full bg-[#1c1013]" />
                </span>
                <Wifi className="h-3.5 w-3.5 stroke-[2.2]" />
                <span className="relative inline-flex h-[11px] w-[20px] items-center rounded-[3px] border border-[#1c1013]/80 p-[1.5px]">
                  <span className="h-full w-full rounded-[1.5px] bg-[#1c1013]" />
                  <span className="absolute -right-[2.5px] top-1/2 h-1.5 w-[1.5px] -translate-y-1/2 rounded-r bg-[#1c1013]/75" />
                </span>
              </div>
            </div>

            {renderTopNavBar(true)}

            <div
              ref={mainScrollRef}
              className="relative min-h-0 flex-1 overflow-y-auto overflow-x-clip overscroll-contain px-3 py-3 pb-24"
            >
              {renderWorkspaceContent()}
            </div>

            {/* Floating Frosted Parchment Bottom Dock INSIDE iPhone Bezel */}
            {renderBottomDock(true)}

            {/* Subtle iOS Home Indicator */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-1 left-1/2 z-40 h-1 w-28 -translate-x-1/2 rounded-full bg-[#1c1013]/20"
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
            className="relative z-10 min-h-0 flex-1 overflow-y-auto overflow-x-clip overscroll-contain pb-[calc(6rem+env(safe-area-inset-bottom,0px))] lg:pb-16"
          >
            <div
              className={`mx-auto flex w-full items-start transition-all duration-200 ${
                calmMode ? 'calm-space' : ''
              } ${
                !inSetup && role === 'ae'
                  ? isAePortfolioView && calmMode
                    ? 'max-w-[960px] gap-10 px-4 py-4 sm:px-8 sm:py-8 lg:py-11'
                    : 'max-w-[1340px] gap-8 xl:gap-10 px-4 py-4 sm:px-6 sm:py-6 lg:py-8'
                  : calmMode
                    ? 'max-w-[1040px] gap-8 px-4 py-4 sm:px-8 sm:py-8 lg:py-11'
                    : 'max-w-[1220px] gap-6 px-3 py-3 sm:px-6 sm:py-5 lg:py-6'
              }`}
            >
              {renderWorkspaceContent()}

              {/* Floating Right-Hand Frosted Glass DEAL FLOW Rail (Hidden on Portfolio in Calm Space to eliminate triple duplication; always visible inside an opened deal or Inspector mode) */}
              {!inSetup && role === 'ae' && (!calmMode || isAeDealView) && renderDealFlowRail()}
            </div>
          </div>

          {/* Floating Mobile Frosted Parchment Bottom Dock (< lg) */}
          {renderBottomDock(false)}
        </>
      )}

      {/* Live API Connections Modal (Exa, LLM, STT, HubSpot, Enrichment) */}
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
