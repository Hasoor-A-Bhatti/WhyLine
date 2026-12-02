import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Database,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Users,
} from 'lucide-react';
import {
  EnrichmentProvider,
  FrameworkKey,
  SellerProfile,
  UserRole,
  WriteBackRuleKey,
} from '../../types/whyline';
import { FRAMEWORK_LABELS } from '../../services/frameworkMapper';
import { Behaviour13Badge } from '../shared/UiPrimitives';
import { suggestAccountsFromSellerDomain } from '../../services/exaService';
import {
  ApiConnectionsConfig,
  countConnectedServices,
  fetchHubspotCompanies,
  hasLiveHubspot,
} from '../../services/liveApiClient';

export interface HubspotCompanyImportItem {
  hubspotCompanyId: string;
  name: string;
  domain: string;
  industry: string;
  city: string;
  region: string;
}

interface SetupWizardProps {
  step: number;
  setStep: (s: number) => void;
  profile: SellerProfile;
  setProfile: React.Dispatch<React.SetStateAction<SellerProfile>>;
  exaApiKey: string;
  connections: ApiConnectionsConfig;
  onOpenConnections: () => void;
  onImportHubspotCompanies: (companies: HubspotCompanyImportItem[]) => number;
  accountCount: number;
  onAddSuggestedAccount: (name: string, domain: string) => void;
  onStartRole: (role: UserRole) => void;
}

const WIZARD_STEPS = [
  { num: 1, label: 'Your company', short: 'Company' },
  { num: 2, label: 'ICP & framework', short: 'ICP' },
  { num: 3, label: 'Your accounts', short: 'Accounts' },
  { num: 4, label: 'CRM write-back', short: 'CRM Rules' },
  { num: 5, label: 'Ready', short: 'Ready' },
] as const;

const ALL_INDUSTRIES = [
  'Banking & Financial Services',
  'Energy & Utilities',
  'Sovereign Cloud & Telecom',
  'Aviation & Logistics',
  'Government & Public Sector',
  'Healthcare & Life Sciences',
];

const ALL_REGIONS = ['UAE', 'Saudi Arabia (KSA)', 'Qatar', 'Bahrain', 'Kuwait', 'Oman'];
const ALL_SIZES = ['200–1,000 employees', '1,000–5,000 employees', '5,000+ Enterprise'];
const ALL_CYCLES = ['1–3 months', '3–6 months (90-day Founding Pilot)', '6–12 months'];
const ALL_ROLES = ['CISO', 'CIO', 'VP Cloud Infrastructure', 'Chief AI Officer', 'CFO', 'Head of GRC'];

type DealProcessType = 'new_business' | 'add_on' | 'renewal';

const DEFAULT_SALES_PROCESSES: Record<
  DealProcessType,
  { stages: string; exitCriteria: string; approver: string }
> = {
  new_business: {
    stages: '1. C-Level Discovery → 2. Written Priority Recap → 3. InfoSec Check → 4. Pilot PO',
    exitCriteria: 'Buyer confirms priorities in writing + InfoSec validates in-country residency',
    approver: 'Group CISO + Group CFO',
  },
  add_on: {
    stages: '1. Expansion Check → 2. Workload Scope Recap → 3. Order Form',
    exitCriteria: 'Existing sponsor confirms workload count and compliance scope',
    approver: 'VP Cloud / Existing Sponsor',
  },
  renewal: {
    stages: '1. 120-Day Value Audit → 2. Executive ROI Summary → 3. Multi-Year Renewal',
    exitCriteria: 'Quantified ROI signed off by Risk Committee',
    approver: 'Procurement + CISO',
  },
};

const DEAL_PROCESS_META: Array<{ key: DealProcessType; label: string; badge: string }> = [
  { key: 'new_business', label: 'New business', badge: 'Net-new logo' },
  { key: 'add_on', label: 'Add-on / layered app', badge: 'Expansion' },
  { key: 'renewal', label: 'Renewal', badge: 'Retention' },
];

const PARCHMENT_INPUT_CLASS =
  'w-full rounded-xl border border-[#ded5c7] bg-white px-4 py-2.5 text-sm text-[#1c1013] placeholder:text-[#9c8c84] outline-none transition focus:border-[#541625] focus:ring-4 focus:ring-[#541625]/15';

export function SetupWizard({
  step,
  setStep,
  profile,
  setProfile,
  exaApiKey,
  connections,
  onOpenConnections,
  onImportHubspotCompanies,
  accountCount,
  onAddSuggestedAccount,
  onStartRole,
}: SetupWizardProps) {
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [addingDomain, setAddingDomain] = useState<string | null>(null);
  const [addedDomains, setAddedDomains] = useState<Record<string, boolean>>({});
  const [syncingHubspot, setSyncingHubspot] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncNoticeType, setSyncNoticeType] = useState<'live' | 'fallback' | 'error' | null>(null);
  const [suggestions, setSuggestions] = useState<Array<{ name: string; domain: string; reason: string; url: string }>>([]);
  const [suggestionMode, setSuggestionMode] = useState<'live_exa' | 'fallback' | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [salesProcessOpen, setSalesProcessOpen] = useState(false);

  const salesProcesses = profile.salesProcesses || DEFAULT_SALES_PROCESSES;

  const updateSalesProcess = (
    dealType: DealProcessType,
    field: 'stages' | 'exitCriteria' | 'approver',
    value: string
  ) => {
    setProfile((prev) => {
      const current = prev.salesProcesses || DEFAULT_SALES_PROCESSES;
      return {
        ...prev,
        salesProcesses: {
          ...current,
          [dealType]: {
            ...current[dealType],
            [field]: value,
          },
        },
      };
    });
  };

  const liveServicesCount = countConnectedServices(connections);
  const hubspotLive = hasLiveHubspot(connections);

  const handleSyncHubspotCompanies = async () => {
    setSyncingHubspot(true);
    setSyncNotice(null);
    setSyncNoticeType(null);
    try {
      const res = await fetchHubspotCompanies(connections);
      const isLive = res.mode === 'live';
      setSyncNoticeType(isLive ? 'live' : 'fallback');
      if (isLive) {
        setProfile((p) => ({ ...p, hubspotConnected: true }));
      }
      if (res.companies && res.companies.length > 0) {
        const added = onImportHubspotCompanies(res.companies);
        setSyncNotice(
          added > 0
            ? `Imported ${added} live HubSpot compan${added === 1 ? 'y' : 'ies'} into your Account-first workspace.`
            : `${res.note || `Checked ${res.companies.length} HubSpot companies`} (all already synced).`
        );
      } else {
        setSyncNotice(
          res.note ||
            (isLive
              ? `Synced ${accountCount} workspace accounts (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).`
              : 'Preview mode — connect your HubSpot token in APIs to import live companies.')
        );
      }
    } catch (err) {
      setSyncNoticeType('error');
      setSyncNotice(err instanceof Error ? err.message : 'Unable to reach HubSpot sync endpoint.');
    } finally {
      setSyncingHubspot(false);
    }
  };

  const toggleChip = (field: 'icpIndustries' | 'icpRegions' | 'icpRoles' | 'icpSizes', value: string) => {
    setProfile((prev) => {
      const list = prev[field];
      const next = list.includes(value) ? list.filter((i) => i !== value) : [...list, value];
      return { ...prev, [field]: next };
    });
  };

  const handleFetchSuggestions = async () => {
    setLoadingSuggestions(true);
    setSuggestionError(null);
    try {
      const res = await suggestAccountsFromSellerDomain(
        profile.website || 'aegiscloud.ae',
        profile.icpRegions.join(', ') || 'UAE, Saudi Arabia',
        exaApiKey
      );
      setSuggestions(res.suggestions);
      setSuggestionMode(res.mode);
    } catch (err) {
      setSuggestions([]);
      setSuggestionError(
        err instanceof Error
          ? err.message
          : 'Unable to fetch Exa target account suggestions right now. Check your connection and try again.'
      );
    } finally {
      setLoadingSuggestions(false);
    }
  };

  const writeBackMeta: Array<{ key: WriteBackRuleKey; title: string; prop: string; desc: string }> = [
    {
      key: 'brief_summary',
      title: 'Pre-Call Brief (v12) Summary',
      prop: 'whyline_brief_summary',
      desc: 'Populates WhyLine custom field on the HubSpot Company record.',
    },
    {
      key: 'stage1_rep_says',
      title: 'Stage 1: Rep Says (Voice Debrief)',
      prop: 'whyline_last_debrief',
      desc: 'Appends a dated activity note without overwriting rep-owned notes.',
    },
    {
      key: 'stage2_buyer_confirmed',
      title: 'Stage 2: Buyer Confirmed Priorities',
      prop: 'whyline_buyer_confirmed_recap',
      desc: 'Written only after point-by-point buyer reply verification.',
    },
    {
      key: 'qualification_letters',
      title: 'Qualification Letters Strip',
      prop: 'whyline_qualification_letters',
      desc: 'Writes explicit per-letter evidence statuses (never a single percentage score).',
    },
    {
      key: 'next_steps_activity',
      title: 'Confirmed Next Steps Activity',
      prop: 'whyline_confirmed_next_steps',
      desc: 'Logs agreed next steps as a timeline activity on Company / Deal.',
    },
  ];

  const activeStepObj = WIZARD_STEPS.find((s) => s.num === step) || WIZARD_STEPS[0];

  return (
    <div className="space-y-5">
      {/* ====================================================================
          CLARET VELVET 5-STEP PROGRESS HEADER (Rounded-Square Stepper)
         ==================================================================== */}
      <div className="claret-velvet-hero relative overflow-hidden rounded-2xl p-5 sm:p-6 text-[#fdfaf5]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-6 bottom-0 h-36 w-48 rounded-full bg-[#2f7b55]/30 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/3 bottom-0 h-28 w-44 rounded-full bg-[#dcc07e]/20 blur-3xl"
        />

        <div className="relative space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <span className="eyebrow-rule text-[#ead49e]">
                Workspace Setup · Step {step} of 5
              </span>
              <h1 className="font-display mt-1.5 text-2xl sm:text-3xl font-bold leading-tight text-[#fdfaf5]">
                {profile.companyName || 'WhyLine Workspace'}
              </h1>
              <p className="mt-1 text-xs text-[#e3d2c9]">
                Configure your seller identity, ICP, accounts, and safe CRM rules once for the whole team.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-[#fdfaf5] backdrop-blur-md">
                {FRAMEWORK_LABELS[profile.framework]}
              </span>
              <span className="rounded-md border border-[#ead49e]/40 bg-[#ead49e]/15 px-2.5 py-1 text-[11px] font-semibold text-[#ead49e]">
                {activeStepObj.label}
              </span>
            </div>
          </div>

          {/* Refracted Multi-Tone Rounded-Square Stepper Bar — 5 crisp non-overlapping columns at 430px */}
          <div className="claret-refracted-bar rounded-xl px-2 py-2.5 sm:px-4">
            <div className="grid grid-cols-5 keep-5-col gap-1">
              {WIZARD_STEPS.map((st) => {
                const isDone = st.num < step;
                const isActive = st.num === step;
                return (
                  <button
                    key={st.num}
                    type="button"
                    onClick={() => setStep(st.num)}
                    className={`compact-pill group flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 transition cursor-pointer ${
                      isActive ? 'bg-white/10' : 'hover:bg-white/[0.06]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-[6px] text-[11px] sm:text-xs font-bold transition tabular-nums ${
                        isDone
                          ? 'bg-[#2f7b55] text-white shadow-xs'
                          : isActive
                            ? 'bg-[#ead49e] text-[#2b0a13] shadow-sm ring-2 ring-[#ead49e]/35'
                            : 'border border-white/30 bg-white/10 text-[#f2e2e6] group-hover:bg-white/20'
                      }`}
                    >
                      {isDone ? <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> : st.num}
                    </span>
                    <span
                      className={`max-w-full truncate whitespace-nowrap text-[10px] sm:text-[11px] font-semibold leading-tight ${
                        isActive
                          ? 'text-[#ead49e]'
                          : isDone
                            ? 'text-[#fdfaf5]'
                            : 'text-[#e5d2d7]/75'
                      }`}
                    >
                      <span className="desktop-only-view">{st.label}</span>
                      <span className="mobile-only-view">{st.short}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ====================================================================
          STEP 1: YOUR COMPANY
         ==================================================================== */}
      {step === 1 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="eyebrow-rule">Step 1 of 5 · Seller Identity</span>
              <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#1c1013]">
                Your Company
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
                Paste your website or edit manually so WhyLine tailors Pre-Call Briefs and proof points to your exact offering.
              </p>
            </div>
            <span className="rounded-md border border-[#e8d39f] bg-[#faf2de] px-3 py-1 text-xs font-semibold text-[#835e18]">
              Manual or Exa-assisted
            </span>
          </div>

          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#3f2f2c]">Company name</label>
              <input
                value={profile.companyName}
                onChange={(e) => setProfile((p) => ({ ...p, companyName: e.target.value }))}
                className={PARCHMENT_INPUT_CLASS}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#3f2f2c]">Company website</label>
              <div className="relative">
                <Globe className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7972]" />
                <input
                  value={profile.website}
                  onChange={(e) => setProfile((p) => ({ ...p, website: e.target.value }))}
                  className={`${PARCHMENT_INPUT_CLASS} pl-10`}
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-[#3f2f2c]">
                Product spec &amp; value proposition
              </label>
              <textarea
                rows={3}
                value={profile.productSpec}
                onChange={(e) => setProfile((p) => ({ ...p, productSpec: e.target.value }))}
                className={PARCHMENT_INPUT_CLASS}
              />
            </div>

            <div>
              <label className="mb-2 block text-xs font-semibold text-[#3f2f2c]">Primary competitors</label>
              <div className="flex flex-wrap gap-2">
                {profile.competitors.map((comp) => (
                  <span
                    key={comp}
                    className="rounded-md border border-[#dfd5c6] bg-[#f7f2e9] px-3 py-1 text-xs font-medium text-[#3f2f2c]"
                  >
                    {comp}
                  </span>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-semibold text-[#3f2f2c]">
                Sales collateral drop (optional)
              </label>
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#c7b3b8] bg-[#faf4f5] px-4 py-3 text-xs font-semibold text-[#541625] transition hover:bg-[#f5e7eb]">
                <UploadCloud className="h-4 w-4 text-[#541625]" />
                {uploadedFileName ? `Attached: ${uploadedFileName}` : 'Drop pitch deck or case study PDF'}
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => setUploadedFileName(e.target.files?.[0]?.name || null)}
                />
              </label>
            </div>
          </div>

          <div className="mt-6">
            <h3 className="eyebrow-rule">Customer Wins &amp; Permission Chips</h3>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {profile.wins.map((win) => (
                <div key={win.id} className="glass-inset rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold text-[#1c1013]">{win.customer}</span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                        win.permission === 'Public'
                          ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]'
                          : win.permission === 'Named in meeting'
                            ? 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]'
                            : 'border-[#ddd3c4] bg-[#f2ede4] text-[#6c5e58]'
                      }`}
                    >
                      {win.permission}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#5c4c47]">{win.outcome}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Collapsible Sales Process by Deal Type (E1) */}
          <div className="glass-inset mt-6 rounded-xl p-4">
            <button
              type="button"
              onClick={() => setSalesProcessOpen((v) => !v)}
              aria-expanded={salesProcessOpen}
              className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#541625]">
                    Sales Process by Deal Type
                  </span>
                  <span className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-2.5 py-0.5 text-[10px] font-semibold text-[#5d1a2b]">
                    New business · Add-on · Renewal
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-[#6c5b55]">
                  Define stages, exit criteria, and approvers per deal type so WhyLine tailors Pre-Call Briefs and commit checks.
                </p>
              </div>
              <span className="btn-parchment compact-pill inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#5c4c47]">
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-200 ${salesProcessOpen ? 'rotate-180' : ''}`}
                />
              </span>
            </button>

            {salesProcessOpen && (
              <div className="animate-accordion mt-4 grid gap-3 border-t border-[#e3dace] pt-4 lg:grid-cols-3">
                {DEAL_PROCESS_META.map(({ key, label, badge }) => {
                  const proc = salesProcesses[key] || DEFAULT_SALES_PROCESSES[key];
                  return (
                    <div
                      key={key}
                      className="rounded-xl border border-[#e3dace] bg-white p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#1c1013]">{label}</span>
                        <span className="rounded-md bg-[#f7eef0] border border-[#e4cfd4] px-2 py-0.5 text-[10px] font-semibold text-[#5d1a2b]">
                          {badge}
                        </span>
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                          Stages
                        </label>
                        <textarea
                          rows={2}
                          value={proc.stages}
                          onChange={(e) => updateSalesProcess(key, 'stages', e.target.value)}
                          className="w-full rounded-lg border border-[#ded5c7] bg-white px-2.5 py-1.5 text-xs leading-snug text-[#1c1013] outline-none focus:border-[#541625] focus:ring-2 focus:ring-[#541625]/15"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                          Exit Criteria
                        </label>
                        <textarea
                          rows={2}
                          value={proc.exitCriteria}
                          onChange={(e) => updateSalesProcess(key, 'exitCriteria', e.target.value)}
                          className="w-full rounded-lg border border-[#ded5c7] bg-white px-2.5 py-1.5 text-xs leading-snug text-[#1c1013] outline-none focus:border-[#541625] focus:ring-2 focus:ring-[#541625]/15"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                          Approver
                        </label>
                        <input
                          value={proc.approver}
                          onChange={(e) => updateSalesProcess(key, 'approver', e.target.value)}
                          className="w-full rounded-lg border border-[#ded5c7] bg-white px-2.5 py-1.5 text-xs text-[#1c1013] outline-none focus:border-[#541625] focus:ring-2 focus:ring-[#541625]/15"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#e3dace] pt-5">
            <span className="text-xs font-medium text-[#7c6b65]">Step 1 of 5</span>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Continue: ICP &amp; Framework <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 2: YOUR ICP & QUALIFICATION FRAMEWORK
         ==================================================================== */}
      {step === 2 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <span className="eyebrow-rule">Step 2 of 5 · Target Market &amp; Methodology</span>
          <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#1c1013]">
            Your ICP &amp; Qualification Framework
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
            How frameworks work: WhyLine always stores MEDDPICC evidence underneath and renders your chosen framework as a live view across AE and Sales Leader screens.
          </p>

          <div className="mt-5 space-y-5">
            <div>
              <h3 className="eyebrow-rule mb-2.5">Qualification Framework (Live Setting)</h3>
              <div className="grid grid-cols-2 keep-2-col gap-2 lg:grid-cols-5">
                {(['MEDDPICC', 'BANT', 'SPICED', 'NONE', 'CUSTOM'] as FrameworkKey[]).map((fw, idx) => {
                  const active = profile.framework === fw;
                  return (
                    <button
                      key={fw}
                      type="button"
                      onClick={() => setProfile((p) => ({ ...p, framework: fw }))}
                      className={`min-w-0 rounded-xl border p-3 sm:p-4 text-left transition cursor-pointer ${
                        idx === 4 ? 'col-span-2 lg:col-span-1 iphone-span-2' : ''
                      } ${
                        active
                          ? 'btn-claret border-[#541625]'
                          : 'border-[#dfd5c6] bg-white text-[#1c1013] hover:border-[#541625]/40'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-display text-xs sm:text-sm font-bold">{FRAMEWORK_LABELS[fw]}</span>
                        {active && <CheckCircle2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-[#ead49e]" />}
                      </div>
                      <p className={`mt-1 text-[11px] sm:text-xs leading-snug ${active ? 'text-[#f0dde2]' : 'text-[#6c5b55]'}`}>
                        {fw === 'MEDDPICC'
                          ? 'Full 8-letter enterprise rigor'
                          : fw === 'BANT'
                            ? '4-letter executive view over MEDDPICC'
                            : fw === 'SPICED'
                              ? '5-letter impact & critical-event view'
                              : fw === 'NONE'
                                ? '3-pillar WhyNow / Who / How view'
                                : 'Upload your own criteria over MEDDPICC'}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <h3 className="eyebrow-rule mb-2">Target Industries</h3>
              <div className="grid grid-cols-2 keep-2-col gap-1.5 sm:flex sm:flex-wrap sm:gap-2">
                {ALL_INDUSTRIES.map((ind) => {
                  const on = profile.icpIndustries.includes(ind);
                  return (
                    <button
                      key={ind}
                      type="button"
                      onClick={() => toggleChip('icpIndustries', ind)}
                      className={`compact-pill truncate rounded-lg border px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold text-left sm:text-center transition cursor-pointer ${
                        on
                          ? 'border-[#541625]/45 bg-[#f7eef0] text-[#541625] shadow-xs'
                          : 'border-[#ded5c7] bg-white text-[#5c4c47] hover:border-[#b8a996]'
                      }`}
                    >
                      {ind}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <h3 className="eyebrow-rule mb-2">Priority Regions (GCC / MEIA)</h3>
              <div className="grid grid-cols-3 keep-3-col gap-1.5 sm:flex sm:flex-wrap sm:gap-2">
                {ALL_REGIONS.map((reg) => {
                  const on = profile.icpRegions.includes(reg);
                  return (
                    <button
                      key={reg}
                      type="button"
                      onClick={() => toggleChip('icpRegions', reg)}
                      className={`compact-pill truncate rounded-lg border px-2 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold text-center transition cursor-pointer ${
                        on
                          ? 'border-[#541625]/45 bg-[#f7eef0] text-[#541625] shadow-xs'
                          : 'border-[#ded5c7] bg-white text-[#5c4c47] hover:border-[#b8a996]'
                      }`}
                    >
                      {reg}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <h3 className="eyebrow-rule mb-2">Executive Personas Met</h3>
              <div className="grid grid-cols-2 keep-2-col gap-1.5 sm:flex sm:flex-wrap sm:gap-2">
                {ALL_ROLES.map((role) => {
                  const on = profile.icpRoles.includes(role);
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => toggleChip('icpRoles', role)}
                      className={`compact-pill truncate rounded-lg border px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold text-left sm:text-center transition cursor-pointer ${
                        on
                          ? 'border-[#541625]/45 bg-[#f7eef0] text-[#541625] shadow-xs'
                          : 'border-[#ded5c7] bg-white text-[#5c4c47] hover:border-[#b8a996]'
                      }`}
                    >
                      {role}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-5 md:grid-cols-3 border-t border-[#e3dace] pt-5">
              <div>
                <h3 className="eyebrow-rule mb-2.5">Company Size</h3>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_SIZES.map((sz) => {
                    const on = profile.icpSizes.includes(sz);
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => toggleChip('icpSizes', sz)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                          on
                            ? 'border-[#541625]/45 bg-[#f7eef0] text-[#541625]'
                            : 'border-[#ded5c7] bg-white text-[#5c4c47] hover:border-[#b8a996]'
                        }`}
                      >
                        {sz}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <h3 className="eyebrow-rule mb-2.5">Sales Cycle</h3>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_CYCLES.map((cy) => (
                    <button
                      key={cy}
                      type="button"
                      onClick={() => setProfile((p) => ({ ...p, salesCycle: cy }))}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                        profile.salesCycle === cy
                          ? 'border-[#541625]/45 bg-[#f7eef0] text-[#541625]'
                          : 'border-[#ded5c7] bg-white text-[#5c4c47] hover:border-[#b8a996]'
                      }`}
                    >
                      {cy}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="eyebrow-rule mb-2.5">Go-to-Market</h3>
                <div className="flex flex-wrap gap-1.5">
                  {(['Direct', 'Partners', 'Direct + Partners'] as const).map((gtm) => (
                    <button
                      key={gtm}
                      type="button"
                      onClick={() => setProfile((p) => ({ ...p, goToMarket: gtm }))}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                        profile.goToMarket === gtm
                          ? 'border-[#541625]/45 bg-[#f7eef0] text-[#541625]'
                          : 'border-[#ded5c7] bg-white text-[#5c4c47] hover:border-[#b8a996]'
                      }`}
                    >
                      {gtm}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#e3dace] pt-5">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => setStep(3)}
              className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Continue: Your Accounts <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 3: YOUR ACCOUNTS + PEOPLE FINDER & ENRICHMENT (E27)
         ==================================================================== */}
      {step === 3 && (
        <div className="space-y-5">
          <div className="glass-card rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="eyebrow-rule">Step 3 of 5 · Accounts &amp; Enrichment</span>
                <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#1c1013]">
                  Your Accounts &amp; CRM Import
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
                  Account-first architecture: Briefs, Debriefs, Recaps, and Qualification attach to one HubSpot Company record; Deal/Opportunity links later.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-semibold ${
                    hubspotLive
                      ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]'
                      : 'border-[#e4cfd4] bg-[#f7eef0] text-[#541625]'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {hubspotLive ? 'HubSpot Live Token Active' : 'HubSpot Dev Portal (Preview)'}
                </span>
                <button
                  type="button"
                  onClick={onOpenConnections}
                  className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#541625]" />
                  Configure API Keys &amp; HubSpot{liveServicesCount > 0 ? ` (${liveServicesCount} Live)` : ''}
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 keep-2-col gap-2.5 md:grid-cols-3">
              <div className="glass-inset min-w-0 rounded-xl p-3 sm:p-4">
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                  <Database className="h-3.5 w-3.5 shrink-0 text-[#541625]" />
                  <span className="truncate">Connected CRM</span>
                </div>
                <p className="font-display mt-1.5 text-sm sm:text-base font-bold text-[#1c1013] break-words">
                  {profile.hubspotPortalName}
                </p>
                <p className="mt-1 text-[11px] text-[#6c5b55]">
                  Company ID → Account ID
                </p>
              </div>

              <div className="glass-inset min-w-0 rounded-xl p-3 sm:p-4">
                <div className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                  Imported Accounts
                </div>
                <p className="font-display kpi-numeral mt-1.5 text-3xl font-bold leading-none text-[#1c1013] tabular-nums">
                  {accountCount}
                </p>
                <p className="mt-1.5 text-[11px] font-semibold text-[#1e5a3d]">
                  Active in AE &amp; SDR
                </p>
              </div>

              <div className="glass-inset col-span-2 md:col-span-1 iphone-span-2 min-w-0 rounded-xl p-3 sm:p-4">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                  CRM &amp; Discovery
                </div>
                <p className="mt-1.5 text-xs text-[#5c4c47]">
                  Salesforce &amp; Dynamics planned for V1.5. HubSpot import &amp; Exa account discovery available anytime.
                </p>
                <button
                  type="button"
                  disabled={syncingHubspot}
                  onClick={handleSyncHubspotCompanies}
                  className="btn-parchment compact-pill mt-2 inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#541625] cursor-pointer disabled:opacity-50"
                >
                  {syncingHubspot ? (
                    <Loader2 className="h-3 w-3 animate-spin text-[#541625]" />
                  ) : (
                    <RefreshCw className="h-3 w-3 text-[#541625]" />
                  )}
                  {syncingHubspot ? 'Importing from HubSpot...' : 'Import Companies from HubSpot'}
                </button>
                {syncNotice && (
                  <p
                    className={`mt-1.5 text-[11px] font-semibold ${
                      syncNoticeType === 'live'
                        ? 'text-[#1e5a3d]'
                        : syncNoticeType === 'error'
                          ? 'text-[#8a223a]'
                          : 'text-[#835e18]'
                    }`}
                  >
                    {syncNotice}
                  </p>
                )}
              </div>
            </div>

            {/* Seller-Domain Suggested Accounts via Exa */}
            <div className="glass-tint-indigo mt-5 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-1.5 font-display text-base font-bold text-[#1c1013]">
                    <Sparkles className="h-4 w-4 text-[#541625]" />
                    Suggest Target Accounts from Seller Domain (Exa.ai)
                  </h3>
                  <p className="mt-0.5 text-xs text-[#5c4c47]">
                    Uses <span className="font-semibold text-[#1c1013]">{profile.website}</span> + GCC ICP regions to discover high-fit enterprise accounts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleFetchSuggestions}
                  disabled={loadingSuggestions}
                  className="btn-sage inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {loadingSuggestions ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {exaApiKey ? 'Discover Target Accounts (Exa.ai)' : 'Suggest Target Accounts (Exa.ai)'}
                </button>
              </div>

              {suggestionError && (
                <div className="mt-3 rounded-xl border border-[#e8d39f] bg-[#faf2de] px-3.5 py-2.5 text-xs font-medium text-[#835e18]">
                  {suggestionError}
                </div>
              )}

              {suggestions.length > 0 && (
                <div className="mt-4 space-y-2.5">
                  <div className="text-[11px] font-semibold text-[#541625]">
                    {suggestionMode === 'live_exa'
                      ? 'Live Exa.ai domain discovery results:'
                      : 'Curated GCC suggestions (add Exa key in header for live web results):'}
                  </div>
                  <div className="grid gap-2.5 md:grid-cols-3">
                    {suggestions.map((s) => (
                      <div key={s.domain} className="rounded-xl border border-[#e3dace] bg-white p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-display text-sm font-bold text-[#1c1013]">{s.name}</div>
                            <div className="text-[11px] text-[#6c5b55]">{s.domain}</div>
                          </div>
                          <button
                            type="button"
                            disabled={addingDomain === s.domain || !!addedDomains[s.domain]}
                            onClick={async () => {
                              setAddingDomain(s.domain);
                              setSuggestionError(null);
                              try {
                                await onAddSuggestedAccount(s.name, s.domain);
                                setAddedDomains((prev) => ({ ...prev, [s.domain]: true }));
                              } catch (err) {
                                setSuggestionError(
                                  err instanceof Error
                                    ? err.message
                                    : `Unable to add ${s.name} right now. Please try again.`
                                );
                              } finally {
                                setAddingDomain(null);
                              }
                            }}
                            className={`compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                              addedDomains[s.domain]
                                ? 'border border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]'
                                : 'btn-claret'
                            }`}
                          >
                            {addingDomain === s.domain ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : addedDomains[s.domain] ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <Plus className="h-3 w-3" />
                            )}
                            {addedDomains[s.domain] ? 'Added' : 'Add'}
                          </button>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#5c4c47]">{s.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* People Finder & Contact Enrichment (Epic E27 — Behaviour 13 Isolated) */}
          <div className="glass-card rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 font-display text-xl font-bold text-[#1c1013]">
                  <Users className="h-5 w-5 text-[#541625]" />
                  People at Each Account · Live Deal Flow
                </h3>
                <p className="mt-1 text-xs text-[#6c5b55]">
                  People Finder (Exa) is included. Direct email/mobile Contact Enrichment is strictly opt-in and passed through at cost.
                </p>
              </div>
              <Behaviour13Badge context="outreach" />
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="glass-inset rounded-xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#1c1013]">Exa People Finder</div>
                    <div className="text-xs text-[#6c5b55]">
                      Included · Finds likely decision makers via public profiles
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setProfile((p) => ({ ...p, peopleFinderEnabled: !p.peopleFinderEnabled }))}
                    className={`compact-pill rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      profile.peopleFinderEnabled
                        ? 'btn-sage'
                        : 'border border-[#dfd5c6] bg-[#ebe4d9] text-[#6c5b55]'
                    }`}
                  >
                    {profile.peopleFinderEnabled ? 'Enabled' : 'Off'}
                  </button>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#5c4c47]">
                  Ranks CISO/CIO/CFO candidates per account using persona title + company domain queries. Stored strictly in the isolated Outreach store.
                </p>
              </div>

              <div className="glass-inset rounded-xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#1c1013]">Contact Enrichment Add-on</div>
                    <div className="text-xs text-[#6c5b55]">
                      Opt-in · Masked until reveal · Billed at cost
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setProfile((p) => ({ ...p, contactEnrichmentEnabled: !p.contactEnrichmentEnabled }))
                    }
                    className={`compact-pill rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      profile.contactEnrichmentEnabled
                        ? 'btn-sage'
                        : 'border border-[#dfd5c6] bg-[#ebe4d9] text-[#6c5b55]'
                    }`}
                  >
                    {profile.contactEnrichmentEnabled ? 'Opt-in ON' : 'Opt-in OFF'}
                  </button>
                </div>

                {profile.contactEnrichmentEnabled && (
                  <div className="mt-3 space-y-3 border-t border-[#e3dace] pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {(['Lusha', 'Apollo', 'Other'] as EnrichmentProvider[]).map((prov) => (
                        <button
                          key={prov}
                          type="button"
                          onClick={() =>
                            setProfile((p) => ({
                              ...p,
                              enrichmentProvider: prov,
                              enrichmentUnitCostUsd:
                                prov === 'Lusha' ? 0.95 : prov === 'Apollo' ? 0.65 : 0.8,
                            }))
                          }
                          className={`rounded-lg border px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                            profile.enrichmentProvider === prov
                              ? 'border-[#541625]/45 bg-[#f7eef0] text-[#541625]'
                              : 'border-[#ded5c7] bg-white text-[#5c4c47]'
                          }`}
                        >
                          {prov}{' '}
                          {prov === 'Lusha'
                            ? '(GCC mobile strongest · $0.95)'
                            : prov === 'Apollo'
                              ? '($0.65)'
                              : ''}
                        </button>
                      ))}
                    </div>
                    <div className="rounded-xl border border-[#e8d39f] bg-[#faf2de] px-3 py-2 text-[11px] text-[#6d4d12]">
                      <strong>Cost transparency:</strong> Estimated reveal rate is{' '}
                      <strong>${profile.enrichmentUnitCostUsd.toFixed(2)}/contact</strong> via{' '}
                      {profile.enrichmentProvider}. Contacts stay masked (
                      <code className="font-mono">t***@domain</code>) until a rep clicks{' '}
                      <strong>Reveal</strong>.
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-[#e3dace] pt-5">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
              >
                Continue: CRM Write-Back <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 4: BACK TO YOUR CRM (HUBSPOT WRITE-BACK RULES)
         ==================================================================== */}
      {step === 4 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="eyebrow-rule">Step 4 of 5 · Governance &amp; CRM Safety</span>
              <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#1c1013]">
                Back to Your CRM (HubSpot Rules)
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
                Safe CRM Rules: WhyLine NEVER overwrites fields your sales team owns. It only writes activities/notes and dedicated{' '}
                <code className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-1.5 py-0.5 text-xs font-semibold text-[#541625]">
                  whyline_*
                </code>{' '}
                custom properties.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#bedbc9] bg-[#e7f2ec] px-3 py-1 text-xs font-semibold text-[#1e5a3d]">
              <Lock className="h-3.5 w-3.5 text-[#2f7b55]" />
              Team-owned fields locked
            </span>
          </div>

          <div className="mt-4 space-y-2.5">
            {writeBackMeta.map((rule) => {
              const mode = profile.writeBackRules[rule.key];
              return (
                <div
                  key={rule.key}
                  className="glass-inset flex flex-wrap items-center justify-between gap-3 rounded-xl p-3 sm:p-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs sm:text-sm font-bold text-[#1c1013]">{rule.title}</span>
                      <code className="max-w-full break-all rounded-md bg-[#f7eef0] border border-[#e4cfd4] px-2 py-0.5 text-[10.5px] font-semibold text-[#541625]">
                        {rule.prop}
                      </code>
                    </div>
                    <p className="mt-1 text-xs text-[#6c5b55]">{rule.desc}</p>
                  </div>
                  <div className="glass-pill inline-flex shrink-0 rounded-xl p-1">
                    {(['Auto', 'Approve'] as const).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() =>
                          setProfile((p) => ({
                            ...p,
                            writeBackRules: { ...p.writeBackRules, [rule.key]: opt },
                          }))
                        }
                        className={`compact-pill rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                          mode === opt
                            ? 'btn-claret'
                            : 'text-[#5c4c47] hover:text-[#1c1013]'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#e3dace] pt-5">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => setStep(5)}
              className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Continue: Ready <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 5: READY
         ==================================================================== */}
      {step === 5 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <span className="eyebrow-rule text-[#1e5a3d]">Step 5 of 5 · Workspace Ready</span>
          <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#1c1013]">
            What WhyLine Understood
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
            Your workspace is configured for the 4-stage live deal flow. Pick a role below to launch immediately.
          </p>

          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div className="glass-inset rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                <Building2 className="h-4 w-4 text-[#541625]" /> Seller Profile
              </div>
              <p className="font-display text-base font-bold text-[#1c1013]">{profile.companyName}</p>
              <p className="text-xs leading-relaxed text-[#5c4c47]">{profile.productSpec}</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {profile.icpRegions.map((r) => (
                  <span
                    key={r}
                    className="rounded-md bg-[#f7eef0] border border-[#e4cfd4] px-2.5 py-0.5 text-[11px] font-semibold text-[#541625]"
                  >
                    {r}
                  </span>
                ))}
              </div>
            </div>

            <div className="glass-tint-sky rounded-xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#1e5a3d]">
                <Layers className="h-4 w-4 text-[#2f7b55]" /> Active Rules &amp; Guardrails
              </div>
              <ul className="space-y-1.5 text-xs text-[#2d1d20]">
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#2f7b55]" />
                  <span>
                    Framework view: <strong>{FRAMEWORK_LABELS[profile.framework]}</strong> (MEDDPICC stored underneath)
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#2f7b55]" />
                  <span>Outreach Privacy Firewall active: Outreach contacts isolated from Brief v12</span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#2f7b55]" />
                  <span>
                    HubSpot write-back:{' '}
                    {Object.values(profile.writeBackRules).filter((v) => v === 'Approve').length} rules require explicit approval
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#2f7b55]" />
                  <span>
                    Enrichment:{' '}
                    {profile.contactEnrichmentEnabled
                      ? `${profile.enrichmentProvider} ($${profile.enrichmentUnitCostUsd}/reveal)`
                      : 'Off'}
                  </span>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 keep-2-col gap-2.5 lg:grid-cols-4">
            {(
              [
                { role: 'ae', title: 'Start as AE / BD', desc: 'Run the 4-stage live deal flow', primary: true },
                { role: 'sdr', title: 'Start as SDR', desc: 'Ranked call queue & live call console', primary: false },
                { role: 'leader', title: 'Sales leader', desc: 'Clickable KPIs & deal evidence', primary: false },
                { role: 'partner', title: 'Partner manager', desc: 'Vendor co-sell account matrix', primary: false },
              ] as const
            ).map((btn) => (
              <button
                key={btn.role}
                type="button"
                onClick={() => onStartRole(btn.role)}
                className={`min-w-0 rounded-xl p-3 sm:p-4 text-left transition cursor-pointer ${
                  btn.primary
                    ? 'btn-claret'
                    : 'btn-parchment hover:border-[#541625]/35'
                }`}
              >
                <div className="flex items-center justify-between gap-1 font-display text-sm sm:text-base font-bold">
                  <span className="truncate">{btn.title}</span>
                  <ArrowRight className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 ${btn.primary ? 'text-[#ead49e]' : 'text-[#541625]'}`} />
                </div>
                <p className={`mt-1 text-[11px] sm:text-xs leading-snug ${btn.primary ? 'text-[#f0dde2]' : 'text-[#6c5b55]'}`}>
                  {btn.desc}
                </p>
              </button>
            ))}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#e3dace] pt-5">
            <button
              type="button"
              onClick={() => setStep(4)}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to CRM Rules
            </button>
            <button
              type="button"
              onClick={() => onStartRole('ae')}
              className="btn-sage inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Launch AE Workspace <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
