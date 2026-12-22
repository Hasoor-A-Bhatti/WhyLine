import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  Palette,
  Plus,
  Presentation,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  User,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  AccountRecord,
  EnrichmentProvider,
  FrameworkKey,
  SellerProfile,
  SellerProofPoint,
  SellerWayToStart,
  TimingVerdict,
  UploadedAccountItem,
  UserRole,
} from '../../types/whyline';
import { FRAMEWORK_LABELS } from '../../services/frameworkMapper';
import { Behaviour13Badge } from '../shared/UiPrimitives';
import { suggestAccountsFromSellerDomain } from '../../services/exaService';
import {
  applyLiveBriefToAccount,
  createNewAccountFromExa,
} from '../../services/dealIntelligence/briefBuilder';
import {
  ApiConnectionsConfig,
  DiscoveredAccountCandidate,
  discoverTargetAccountsLive,
  enrichSellerWebsiteLive,
  fetchHubspotCompanies,
  generateLiveBriefV12,
  hasLiveExa,
  hasLiveLlm,
} from '../../services/liveApiClient';

interface SetupWizardProps {
  step: number;
  setStep: (s: number) => void;
  profile: SellerProfile;
  setProfile: React.Dispatch<React.SetStateAction<SellerProfile>>;
  exaApiKey: string;
  connections: ApiConnectionsConfig;
  accountCount: number;
  onAddSuggestedAccount: (name: string, domain: string) => void;
  onReplaceWorkspaceAccounts: (newAccounts: AccountRecord[]) => void;
  onStartRole: (role: UserRole) => void;
}

interface GenerationState {
  status: 'idle' | 'discovering' | 'briefing' | 'done' | 'error';
  phaseLabel: string;
  currentStepDetail: string;
  completedCount: number;
  totalCount: number;
  completedAccounts: Array<{
    id: string;
    name: string;
    domain: string;
    mode: 'live' | 'fallback';
  }>;
  discoveryNote?: string;
  errorMessage?: string;
  missingKeysNotice?: boolean;
}

const INITIAL_GENERATION_STATE: GenerationState = {
  status: 'idle',
  phaseLabel: '',
  currentStepDetail: '',
  completedCount: 0,
  totalCount: 0,
  completedAccounts: [],
};

const SOLO_WIZARD_STEPS = [
  { num: 1, label: '1. Company & Offer', short: 'Company', hint: 'Website & what you sell' },
  { num: 2, label: '2. Proof & Launch', short: 'Launch', hint: '1 customer win & first brief' },
] as const;

const WIZARD_STEPS = [
  { num: 1, label: '1. Company', short: 'Company', hint: 'Your company & services' },
  { num: 2, label: '2. Target ICP', short: 'Target ICP', hint: 'ICP, framework & account list' },
  { num: 3, label: '3. Discovery', short: 'Discovery', hint: 'AI discovery & outreach' },
  { num: 4, label: '4. Ready', short: 'Ready', hint: 'Customer win & team launch' },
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
const ALL_CYCLES = ['1–3 months', '3–6 months (Enterprise Evaluation)', '6–12 months'];
const ALL_ROLES = ['CIO', 'CTO', 'CISO', 'Chief AI Officer', 'COO', 'VP Cloud Infrastructure', 'CFO', 'Head of GRC'];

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
  'w-full rounded-xl border border-[#C4B5FD] bg-white/92 px-4 py-2.5 text-sm text-[#111827] placeholder:text-[#948C82] shadow-xs outline-none transition focus:border-[#8B5CF6] focus:bg-white focus:ring-4 focus:ring-[#8B5CF6]/18';

const DEFAULT_DECK_PRIMARY_COLOR = '#14254F';
const DEFAULT_DECK_ACCENT_COLOR = '#2F5BEA';
const MAX_LOGO_BYTES = 1024 * 1024; // 1MB

type WaysToStartPresetKey = 'banking' | 'energy' | 'government' | 'enterprise';

const WAYS_TO_START_PRESET_LABELS: Record<WaysToStartPresetKey, string> = {
  banking: 'Banking',
  energy: 'Energy',
  government: 'Government',
  enterprise: 'Enterprise',
};

const WAYS_TO_START_PRESETS: Record<WaysToStartPresetKey, SellerWayToStart[]> = {
  banking: [
    {
      title: 'Technical Deep Dive',
      line1: '90-minute architecture session with your IT & security leads',
      line2: 'Validate integration patterns against your core banking stack',
    },
    {
      title: 'Peer Bank Case Study',
      line1: 'Walkthrough of a Tier-1 regional bank deployment',
      line2: 'Real timelines, governance lessons & measurable outcomes',
    },
    {
      title: 'Security and Compliance Review',
      line1: 'In-country data residency & regulatory control pack',
      line2: 'Pre-answered InfoSec questionnaire for rapid sign-off',
    },
    {
      title: 'Proof of Value',
      line1: 'Scoped 30-day pilot on one high-priority workflow',
      line2: 'Clear success criteria agreed upfront with zero disruption',
    },
  ],
  energy: [
    {
      title: 'OT & Cloud Architecture Review',
      line1: 'Joint technical session with engineering & reliability leads',
      line2: 'Map deployment boundaries across field and corporate assets',
    },
    {
      title: 'Regional Energy Peer Brief',
      line1: 'Lessons from a national energy operator rollout',
      line2: 'Quantified uptime, safety & compliance gains',
    },
    {
      title: 'Security & Sovereignty Audit',
      line1: 'Full compliance review for critical infrastructure standards',
      line2: 'Local hosting, encryption & audit-trail verification',
    },
    {
      title: 'Scoped Site Pilot',
      line1: 'Focused 4-week proof of value on one operating unit',
      line2: 'Measurable KPIs defined before any production commitment',
    },
  ],
  government: [
    {
      title: 'Sovereign Architecture Briefing',
      line1: 'Dedicated review of in-country hosting & data controls',
      line2: 'Aligned to national cloud and cybersecurity frameworks',
    },
    {
      title: 'Public Sector Reference Session',
      line1: 'Case study from a ministry or sovereign entity rollout',
      line2: 'Practical insights on procurement and change management',
    },
    {
      title: 'Compliance & Assurance Pack',
      line1: 'Pre-built accreditation documentation for security teams',
      line2: 'Accelerates technical and legal review cycles',
    },
    {
      title: 'Controlled Pilot Programme',
      line1: 'Low-risk 30-day evaluation within one directorate',
      line2: 'Clear governance gates and citizen-service metrics',
    },
  ],
  enterprise: [
    {
      title: 'Executive Architecture Review',
      line1: 'Focused 60-minute deep dive with your technical leaders',
      line2: 'Validate fit alongside your existing platform investments',
    },
    {
      title: 'Peer Customer Walkthrough',
      line1: 'Real-world deployment story from a comparable enterprise',
      line2: 'Concrete timeline, adoption plan & verified ROI',
    },
    {
      title: 'Security & Risk Assessment',
      line1: 'Complete InfoSec, privacy & residency review package',
      line2: 'Designed for fast procurement and legal clearance',
    },
    {
      title: '30-Day Proof of Value',
      line1: 'Time-boxed pilot on one priority team or business line',
      line2: 'Mutually agreed exit criteria with minimal lift',
    },
  ],
};

function detectIndustryPresetKey(industry?: string): WaysToStartPresetKey {
  const lower = (industry || '').toLowerCase();
  if (lower.includes('bank') || lower.includes('financ') || lower.includes('insur')) return 'banking';
  if (lower.includes('energy') || lower.includes('utilit') || lower.includes('oil') || lower.includes('gas')) {
    return 'energy';
  }
  if (lower.includes('gov') || lower.includes('public') || lower.includes('sovereign') || lower.includes('ministry')) {
    return 'government';
  }
  return 'enterprise';
}

const VALID_TIMING_VERDICTS: TimingVerdict[] = [
  'Approach now: sit alongside',
  'Approach now: replace',
  'Approach now: tender open',
  'Watch',
  'Leave until',
];

function normalizeTimingVerdict(raw?: string): TimingVerdict {
  if (raw && VALID_TIMING_VERDICTS.includes(raw as TimingVerdict)) {
    return raw as TimingVerdict;
  }
  return 'Approach now: sit alongside';
}

function cleanDomainString(raw?: string, fallbackName?: string): string {
  const cleaned = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .replace(/[^a-z0-9.-]/g, '');
  if (cleaned && cleaned.includes('.')) {
    return cleaned;
  }
  if (fallbackName) {
    const slug = fallbackName
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 22);
    return `${slug || 'company'}.com`;
  }
  return '';
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === ',' || ch === '\t' || ch === ';') && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseUploadedAccountsText(content: string): UploadedAccountItem[] {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const parsed: UploadedAccountItem[] = [];
  const seen = new Set<string>();

  lines.forEach((line, idx) => {
    const cols = splitCsvLine(line).map((c) => c.replace(/^["']|["']$/g, '').trim());
    const first = cols[0] || '';
    if (!first) return;

    // Skip typical CSV header row
    if (
      idx === 0 &&
      /^(company|company\s*name|account|account\s*name|organization|name)$/i.test(first)
    ) {
      return;
    }

    const key = first.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const rawDomain = cols[1] || '';
    const domain = cleanDomainString(rawDomain);
    const industry = cols[2] || undefined;
    const region = cols[3] || undefined;

    parsed.push({
      name: first,
      domain,
      ...(industry ? { industry } : {}),
      ...(region ? { region } : {}),
    });
  });

  return parsed;
}

function buildAccountRecordFromCandidate(
  candidate: DiscoveredAccountCandidate,
  idx: number,
  batchTs: number,
  profile: SellerProfile,
  liveExaEnriched: boolean
): AccountRecord {
  const uniqueId = `acc-ai-${batchTs}-${idx + 1}`;
  const cleanDomain = cleanDomainString(candidate.domain, candidate.name);
  // Never fill a company's industry or country from the seller's own ICP defaults:
  // an unknown value stays empty and shows as "not confirmed" rather than a wrong fact.
  const industry = (candidate.industry || '').trim();
  const region = (candidate.region || '').trim();
  const persona = candidate.meetingPersona || profile.icpRoles[0] || 'CIO';
  const initialSignals = Array.isArray(candidate.signals) ? candidate.signals : [];

  const base = createNewAccountFromExa(
    candidate.name,
    cleanDomain,
    industry,
    region,
    persona,
    initialSignals,
    liveExaEnriched
  );

  const sellerName = profile.companyName.trim() || 'WhyLine';
  const timingVerdict = normalizeTimingVerdict(candidate.timingVerdict);
  const installedBase =
    Array.isArray(candidate.installedBase) && candidate.installedBase.length > 0
      ? candidate.installedBase
      : base.installedBase;

  return {
    ...base,
    id: uniqueId,
    hqCity: candidate.hqCity || base.hqCity,
    region,
    industry,
    meetingPersona: persona,
    timingVerdict,
    actByLine: candidate.actByLine || base.actByLine,
    installedBase,
    installedBaseTiming: base.installedBaseTiming
      ? {
          ...base.installedBaseTiming,
          currentTools:
            installedBase.length > 0
              ? installedBase.join(' + ')
              : base.installedBaseTiming.currentTools,
        }
      : undefined,
    brief: {
      ...base.brief,
      accountId: uniqueId,
      sixtySecondCard: {
        ...base.brief.sixtySecondCard,
        ...(candidate.whyTheyFit ? { commercialAngle: candidate.whyTheyFit } : {}),
        ...(candidate.actByLine ? { timingActBy: candidate.actByLine } : {}),
      },
    },
    debrief: {
      ...base.debrief,
      accountId: uniqueId,
    },
    recap: {
      ...base.recap,
      accountId: uniqueId,
      subjectEn: `${candidate.name} × ${sellerName} — Priorities & Next Steps Recap`,
    },
    qualification: {
      ...base.qualification,
      accountId: uniqueId,
      dealName: `${candidate.name} — ${sellerName} Pilot`,
    },
    crmFields: base.crmFields.map((f, fIdx) => ({
      ...f,
      id: `${uniqueId}-crm-${fIdx + 1}`,
    })),
  };
}

export function SetupWizard({
  step,
  setStep,
  profile,
  setProfile,
  exaApiKey,
  connections,
  accountCount,
  onAddSuggestedAccount,
  onReplaceWorkspaceAccounts,
  onStartRole,
}: SetupWizardProps) {
  const [setupPath, setSetupPath] = useState<'solo' | 'team'>(() =>
    profile.isSalesManager ? 'team' : 'solo'
  );
  const prevIsSalesManagerRef = useRef<boolean>(Boolean(profile.isSalesManager));

  useEffect(() => {
    const isManager = Boolean(profile.isSalesManager);
    if (prevIsSalesManagerRef.current === isManager) return;
    prevIsSalesManagerRef.current = isManager;

    const nextPath: 'solo' | 'team' = isManager ? 'team' : 'solo';
    setSetupPath(nextPath);
    if (step > 2) {
      setStep(2);
    }
  }, [profile.isSalesManager, step, setStep]);
  const [quickWinCustomer, setQuickWinCustomer] = useState('');
  const [quickWinOutcome, setQuickWinOutcome] = useState('');
  const [quickWinPermission, setQuickWinPermission] = useState<
    'Public' | 'Named in meeting' | 'Anonymised'
  >('Named in meeting');
  const [winSkippedForNow, setWinSkippedForNow] = useState(false);
  const [soloExtrasOpen, setSoloExtrasOpen] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [addingDomain, setAddingDomain] = useState<string | null>(null);
  const [addedDomains, setAddedDomains] = useState<Record<string, boolean>>({});
  const [suggestions, setSuggestions] = useState<
    Array<{ name: string; domain: string; reason: string; url: string }>
  >([]);
  const [suggestionMode, setSuggestionMode] = useState<'live_exa' | 'fallback' | null>(null);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [accountListFileName, setAccountListFileName] = useState<string | null>(null);
  const [accountListError, setAccountListError] = useState<string | null>(null);
  const [salesProcessOpen, setSalesProcessOpen] = useState(false);
  const [newCompetitor, setNewCompetitor] = useState('');
  const [genState, setGenState] = useState<GenerationState>(INITIAL_GENERATION_STATE);
  const [enrichingWebsite, setEnrichingWebsite] = useState(false);
  const [websiteEnrichNote, setWebsiteEnrichNote] = useState<string | null>(null);
  const [manualDetailsOpen, setManualDetailsOpen] = useState<boolean>(() => !profile.websiteSummary);
  const [deckBrandingOpen, setDeckBrandingOpen] = useState<boolean>(false);
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const [importingHubspot, setImportingHubspot] = useState<boolean>(false);
  const [hubspotImportNote, setHubspotImportNote] = useState<string | null>(null);
  const lastEnrichedUrlRef = useRef<string>(profile.websiteSummary ? profile.website.trim().toLowerCase() : '');
  const accountFileInputRef = useRef<HTMLInputElement | null>(null);
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);

  const deckPrimaryColor = profile.brandPrimaryColor || DEFAULT_DECK_PRIMARY_COLOR;
  const deckAccentColor = profile.brandAccentColor || DEFAULT_DECK_ACCENT_COLOR;
  const detectedPresetKey = detectIndustryPresetKey(profile.icpIndustries[0]);
  const proofPointRows: SellerProofPoint[] = [0, 1, 2, 3].map(
    (idx) => profile.whyUsProofPoints?.[idx] || { number: '', label: '' }
  );
  const wayToStartRows: SellerWayToStart[] = [0, 1, 2, 3].map(
    (idx) => profile.waysToStartOptions?.[idx] || { title: '', line1: '', line2: '' }
  );
  const filledProofCount = proofPointRows.filter((p) => p.number.trim() || p.label.trim()).length;
  const filledWaysCount = wayToStartRows.filter(
    (o) => o.title.trim() || o.line1.trim() || o.line2.trim()
  ).length;

  const handleLogoUpload = (file: File | undefined) => {
    if (!file) return;
    setLogoUploadError(null);
    const lowerName = file.name.toLowerCase();
    const validType =
      file.type === 'image/png' ||
      file.type === 'image/svg+xml' ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.svg');
    if (!validType) {
      setLogoUploadError('Please upload a PNG or SVG logo file.');
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoUploadError('Logo file must be 1 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        setLogoUploadError('Unable to read logo image. Please try another file.');
        return;
      }
      setProfile((prev) => ({
        ...prev,
        companyLogoDataUrl: result,
        companyLogoFileName: file.name,
      }));
    };
    reader.onerror = () => {
      setLogoUploadError('Unable to read logo image. Please try another file.');
    };
    reader.readAsDataURL(file);
  };

  const handleClearLogo = () => {
    setLogoUploadError(null);
    if (logoFileInputRef.current) {
      logoFileInputRef.current.value = '';
    }
    setProfile((prev) => ({
      ...prev,
      companyLogoDataUrl: undefined,
      companyLogoFileName: undefined,
    }));
  };

  const handleResetDeckColors = () => {
    setProfile((prev) => ({
      ...prev,
      brandPrimaryColor: undefined,
      brandAccentColor: undefined,
    }));
  };

  const handleUpdateProofPoint = (idx: number, field: 'number' | 'label', value: string) => {
    const capped = field === 'number' ? value.slice(0, 10) : value.slice(0, 50);
    setProfile((prev) => {
      const next: SellerProofPoint[] = [0, 1, 2, 3].map(
        (i) => prev.whyUsProofPoints?.[i] || { number: '', label: '' }
      );
      next[idx] = { ...next[idx], [field]: capped };
      const hasAny = next.some((item) => item.number.trim() || item.label.trim());
      return {
        ...prev,
        whyUsProofPoints: hasAny ? next : [],
      };
    });
  };

  const handleClearProofPoints = () => {
    setProfile((prev) => ({
      ...prev,
      whyUsProofPoints: [],
    }));
  };

  const handleUpdateWayToStart = (
    idx: number,
    field: 'title' | 'line1' | 'line2',
    value: string
  ) => {
    setProfile((prev) => {
      const next: SellerWayToStart[] = [0, 1, 2, 3].map(
        (i) => prev.waysToStartOptions?.[i] || { title: '', line1: '', line2: '' }
      );
      next[idx] = { ...next[idx], [field]: value };
      const hasAny = next.some(
        (item) => item.title.trim() || item.line1.trim() || item.line2.trim()
      );
      return {
        ...prev,
        waysToStartOptions: hasAny ? next : [],
      };
    });
  };

  const handleLoadIndustryWaysToStart = (presetOverride?: WaysToStartPresetKey) => {
    const key = presetOverride || detectedPresetKey;
    const preset = WAYS_TO_START_PRESETS[key].map((item) => ({ ...item }));
    setProfile((prev) => ({
      ...prev,
      waysToStartOptions: preset,
    }));
  };

  const handleClearWaysToStart = () => {
    setProfile((prev) => ({
      ...prev,
      waysToStartOptions: [],
    }));
  };

  const handleEnrichFromWebsite = async (urlOverride?: string) => {
    const rawUrl = (urlOverride ?? profile.website).trim();
    if (!rawUrl || !rawUrl.includes('.')) {
      if (!urlOverride) {
        setWebsiteEnrichNote('Enter your company website URL first (e.g. https://www.servicenow.com).');
      }
      return;
    }
    if (enrichingWebsite) return;
    setEnrichingWebsite(true);
    setWebsiteEnrichNote(null);
    try {
      const res = await enrichSellerWebsiteLive(connections, {
        website: rawUrl,
        companyName: profile.companyName.trim() || undefined,
      });
      if (res.mode === 'live' || res.mode === 'live_web_only') {
        lastEnrichedUrlRef.current = rawUrl.toLowerCase();
        setProfile((prev) => ({
          ...prev,
          companyName: res.companyName || prev.companyName,
          servicesProvided: res.servicesProvided || prev.servicesProvided,
          additionalServices: res.additionalServices || prev.additionalServices,
          productSpec: res.productSpec || prev.productSpec,
          websiteSummary: res.websiteSummary || prev.websiteSummary,
          websiteEnrichedAt: new Date().toISOString(),
          competitors:
            res.competitors && res.competitors.length > 0 ? res.competitors : prev.competitors,
          whyCustomersPickUs:
            res.whyCustomersPickUs && res.whyCustomersPickUs.length > 0
              ? res.whyCustomersPickUs
              : prev.whyCustomersPickUs,
          whyUsProofPoints:
            (!prev.whyUsProofPoints || prev.whyUsProofPoints.length === 0) &&
            res.whyUsProofPoints &&
            res.whyUsProofPoints.length > 0
              ? res.whyUsProofPoints
              : prev.whyUsProofPoints,
          waysToStartOptions:
            !prev.waysToStartOptions || prev.waysToStartOptions.length === 0
              ? WAYS_TO_START_PRESETS[detectIndustryPresetKey(prev.icpIndustries[0])].map((item) => ({ ...item }))
              : prev.waysToStartOptions,
          icpRoles:
            res.icpRoles && res.icpRoles.length > 0 ? res.icpRoles : prev.icpRoles,
        }));
        setManualDetailsOpen(false);
      } else {
        setManualDetailsOpen(true);
      }
      setWebsiteEnrichNote(res.note);
    } catch (err) {
      setManualDetailsOpen(true);
      setWebsiteEnrichNote(
        err instanceof Error ? err.message : 'Unable to extract details from your website right now.'
      );
    } finally {
      setEnrichingWebsite(false);
    }
  };

  const handleAddCompetitor = () => {
    const cleaned = newCompetitor.trim();
    if (!cleaned) return;
    setProfile((prev) => ({
      ...prev,
      competitors: prev.competitors.includes(cleaned)
        ? prev.competitors
        : [...prev.competitors, cleaned],
    }));
    setNewCompetitor('');
  };

  const handleRemoveCompetitor = (comp: string) => {
    setProfile((prev) => ({
      ...prev,
      competitors: prev.competitors.filter((c) => c !== comp),
    }));
  };

  const handleUpdatePickReason = (idx: number, val: string) => {
    setProfile((prev) => ({
      ...prev,
      whyCustomersPickUs: prev.whyCustomersPickUs.map((r, i) => (i === idx ? val : r)),
    }));
  };

  const handleAddPickReason = () => {
    setProfile((prev) => ({
      ...prev,
      whyCustomersPickUs: [...prev.whyCustomersPickUs, ''],
    }));
  };

  const handleRemovePickReason = (idx: number) => {
    setProfile((prev) => ({
      ...prev,
      whyCustomersPickUs: prev.whyCustomersPickUs.filter((_, i) => i !== idx),
    }));
  };

  const handleUpdateWin = (
    winId: string,
    patch: Partial<{ customer: string; outcome: string; permission: 'Public' | 'Named in meeting' | 'Anonymised' }>
  ) => {
    setProfile((prev) => ({
      ...prev,
      wins: prev.wins.map((w) => (w.id === winId ? { ...w, ...patch } : w)),
    }));
  };

  const handleCycleWinPermission = (winId: string, current: 'Public' | 'Named in meeting' | 'Anonymised') => {
    const order: Array<'Public' | 'Named in meeting' | 'Anonymised'> = [
      'Public',
      'Named in meeting',
      'Anonymised',
    ];
    const next = order[(order.indexOf(current) + 1) % order.length];
    handleUpdateWin(winId, { permission: next });
  };

  const handleAddWin = () => {
    setProfile((prev) => ({
      ...prev,
      wins: [
        ...prev.wins,
        {
          id: `win-${Date.now()}`,
          customer: '',
          outcome: '',
          permission: 'Named in meeting',
        },
      ],
    }));
  };

  const handleRemoveWin = (winId: string) => {
    setProfile((prev) => ({
      ...prev,
      wins: prev.wins.filter((w) => w.id !== winId),
    }));
  };

  const validWins = profile.wins.filter(
    (w) => w.customer.trim().length > 0 || w.outcome.trim().length > 0
  );

  const handleSelectSetupPath = (nextPath: 'solo' | 'team') => {
    const switchingFromSoloToTeam = setupPath === 'solo' && nextPath === 'team';
    prevIsSalesManagerRef.current = nextPath === 'team';
    setSetupPath(nextPath);
    setProfile((prev) => ({
      ...prev,
      isSalesManager: nextPath === 'team',
    }));
    if ((nextPath === 'solo' || switchingFromSoloToTeam) && step > 2) {
      setStep(2);
    }
  };

  const handleQuickAddWin = () => {
    const customer = quickWinCustomer.trim();
    const outcome = quickWinOutcome.trim();
    if (!customer && !outcome) return;
    setProfile((prev) => ({
      ...prev,
      wins: [
        ...prev.wins,
        {
          id: `win-${Date.now()}`,
          customer: customer || 'Enterprise peer',
          outcome: outcome || 'Verified measurable outcome',
          permission: quickWinPermission,
        },
      ],
    }));
    setQuickWinCustomer('');
    setQuickWinOutcome('');
    setWinSkippedForNow(false);
  };

  const handleCycleQuickWinPermission = () => {
    const order: Array<'Public' | 'Named in meeting' | 'Anonymised'> = [
      'Public',
      'Named in meeting',
      'Anonymised',
    ];
    setQuickWinPermission((prev) => order[(order.indexOf(prev) + 1) % order.length]);
  };

  const handleLaunchWorkspace = (targetRole: UserRole) => {
    const pendingCustomer = quickWinCustomer.trim();
    const pendingOutcome = quickWinOutcome.trim();
    const shouldEnableManager = setupPath === 'team' || targetRole === 'leader';

    setProfile((prev) => ({
      ...prev,
      isSalesManager: shouldEnableManager,
      ...(pendingCustomer || pendingOutcome
        ? {
            wins: [
              ...prev.wins,
              {
                id: `win-${Date.now()}`,
                customer: pendingCustomer || 'Enterprise peer',
                outcome: pendingOutcome || 'Verified measurable outcome',
                permission: quickWinPermission,
              },
            ],
          }
        : {}),
    }));
    if (pendingCustomer || pendingOutcome) {
      setQuickWinCustomer('');
      setQuickWinOutcome('');
    }
    onStartRole(targetRole);
  };

  const handleStartBlankCompany = () => {
    setProfile((prev) => ({
      ...prev,
      companyName: '',
      website: '',
      servicesProvided: '',
      additionalServices: '',
      productSpec: '',
      competitors: [],
      whyCustomersPickUs: [],
      wins: [],
    }));
    setNewCompetitor('');
    setUploadedFileName(null);
  };

  const salesProcesses = profile.salesProcesses || DEFAULT_SALES_PROCESSES;
  const uploadedAccounts = profile.uploadedAccountList || [];
  const aiDiscoverySelected = Boolean(profile.skipAccountListForAiDiscovery);
  const hasUploadedList = !aiDiscoverySelected && uploadedAccounts.length > 0;

  const hasExaKey = hasLiveExa(connections);
  const hasLlmKey = hasLiveLlm(connections);
  const llmProviderName = 'Deep Analysis';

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

  const handleAccountListUpload = async (file: File | undefined) => {
    if (!file) return;
    setAccountListError(null);
    try {
      const text = await file.text();
      const parsed = parseUploadedAccountsText(text);
      if (parsed.length === 0) {
        setAccountListError(
          'No companies found in this file. Add one company per line or CSV columns: Company Name, domain.com, Industry, Region.'
        );
        return;
      }
      setAccountListFileName(file.name);
      setProfile((p) => ({
        ...p,
        uploadedAccountList: parsed,
        skipAccountListForAiDiscovery: false,
      }));
    } catch {
      setAccountListError('Unable to read the uploaded file. Please try a .csv or .txt file.');
    }
  };

  const handleClearUploadedAccounts = () => {
    setAccountListFileName(null);
    setAccountListError(null);
    if (accountFileInputRef.current) {
      accountFileInputRef.current.value = '';
    }
    setProfile((p) => ({
      ...p,
      uploadedAccountList: [],
    }));
  };

  const toggleChip = (
    field: 'icpIndustries' | 'icpRegions' | 'icpRoles' | 'icpSizes',
    value: string
  ) => {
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
      if (!exaApiKey.trim() && hasExaKey) {
        const liveRes = await discoverTargetAccountsLive(connections, {
          sellerProfile: profile,
          count: 6,
        });
        if (liveRes.accounts.length > 0) {
          setSuggestions(
            liveRes.accounts.map((acc) => ({
              name: acc.name,
              domain: acc.domain,
              reason: acc.actByLine || `${acc.industry} · ${acc.region}`,
              url: `https://${acc.domain}`,
            }))
          );
          setSuggestionMode(liveRes.mode === 'live' ? 'live_exa' : 'fallback');
          return;
        }
      }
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
          : 'Unable to fetch Deep Search target account suggestions right now. Check your connection and try again.'
      );
    } finally {
      setLoadingSuggestions(false);
    }
  };

  const handleRunLiveAccountGeneration = async (allowPreviewFallback = false) => {
    const useUploaded = !aiDiscoverySelected && uploadedAccounts.length > 0;

    if (!hasExaKey && !allowPreviewFallback) {
      setGenState({
        ...INITIAL_GENERATION_STATE,
        missingKeysNotice: true,
      });
      return;
    }

    const batchTs = Date.now();
    try {
      let candidates: DiscoveredAccountCandidate[] = [];
      let discoveryNote = '';
      let discoveryLiveExa = hasExaKey;

      if (useUploaded) {
        const capped = uploadedAccounts.slice(0, 10);
        setGenState({
          status: 'discovering',
          phaseLabel: `Phase 1 of 2 · Preparing ${capped.length} Uploaded Target Account${capped.length === 1 ? '' : 's'}`,
          currentStepDetail: 'Normalizing uploaded company domains & ICP context for Deep Search research...',
          completedCount: 0,
          totalCount: capped.length,
          completedAccounts: [],
        });

        candidates = capped.map((item) => {
          const fallbackRegion = item.region || profile.icpRegions[0] || 'UAE';
          return {
            name: item.name,
            domain: cleanDomainString(item.domain, item.name),
            industry: item.industry || profile.icpIndustries[0] || 'Enterprise',
            region: fallbackRegion,
            hqCity: fallbackRegion.includes('KSA')
              ? 'Riyadh'
              : fallbackRegion.includes('Qatar')
                ? 'Doha'
                : 'Dubai',
            meetingPersona: profile.icpRoles[0] || 'CIO',
            timingVerdict: 'Approach now: sit alongside',
            actByLine: `Engage ${item.name} with tailored brief for ${profile.companyName || 'your services'}`,
            whyTheyFit: `Selected from your uploaded target account list for ${profile.servicesProvided || profile.productSpec}.`,
            installedBase: [],
            sourceUrls: [],
            signals: [],
          };
        });
        discoveryNote = `Prepared ${candidates.length} uploaded account${candidates.length === 1 ? '' : 's'} for Deep Search Brief v12 research.`;
      } else {
        setGenState({
          status: 'discovering',
          phaseLabel: 'Phase 1 of 2 · Discovering 10 Target Accounts',
          currentStepDetail: `Phase 1: Discovering 10 companies for "${profile.companyName || 'your company'}" via Deep Search...`,
          completedCount: 0,
          totalCount: 10,
          completedAccounts: [],
        });

        const discoveryRes = await discoverTargetAccountsLive(connections, {
          sellerProfile: profile,
          count: 10,
        });

        candidates = Array.isArray(discoveryRes.accounts) ? discoveryRes.accounts.slice(0, 10) : [];
        discoveryLiveExa = discoveryRes.mode === 'live' || discoveryRes.mode === 'exa_only';
        discoveryNote =
          discoveryRes.note ||
          (discoveryRes.exaResultsAnalyzed
            ? `Analyzed ${discoveryRes.exaResultsAnalyzed} Deep Search public sources and selected ${candidates.length} target companies.`
            : `Discovered ${candidates.length} target accounts from verified public sources.`);

        if (candidates.length === 0) {
          throw new Error(
            'No target accounts were returned from discovery. Verify your API keys or refine your services and regions.'
          );
        }
      }

      // Convert discovered/uploaded candidates into unique AccountRecords
      const seedAccounts: AccountRecord[] = candidates.map((cand, idx) =>
        buildAccountRecordFromCandidate(cand, idx, batchTs, profile, discoveryLiveExa)
      );

      const totalCount = seedAccounts.length;
      const finalAccounts: AccountRecord[] = [...seedAccounts];
      let completedSoFar = 0;

      setGenState({
        status: 'briefing',
        phaseLabel: `Phase 2 of 2 · Running Deep Search & Full Briefs (0 of ${totalCount})`,
        currentStepDetail: 'Starting comprehensive Deep Search 60-Sec & Extended Full Brief synthesis in batches of 2...',
        completedCount: 0,
        totalCount,
        completedAccounts: [],
        discoveryNote,
      });

      // Phase 2: Run full Deep Pipeline (Exa + SalesMotion + Gemini) in batches of 2
      const BATCH_SIZE = 2;
      const fallbackIndices: number[] = [];
      for (let start = 0; start < seedAccounts.length; start += BATCH_SIZE) {
        const batch = seedAccounts.slice(start, start + BATCH_SIZE);
        const batchNames = batch.map((a) => a.name).join(' · ');

        setGenState((prev) => ({
          ...prev,
          status: 'briefing',
          phaseLabel: `Phase 2 of 2 · Running Deep Search & Full Briefs (${completedSoFar} of ${totalCount})`,
          currentStepDetail: `Phase 2: Deep-searching & generating 60-Sec + Full Brief ${Math.min(completedSoFar + 1, totalCount)}–${Math.min(start + batch.length, totalCount)} of ${totalCount}: ${batchNames}`,
        }));

        await Promise.all(
          batch.map(async (acc, offset) => {
            const globalIdx = start + offset;
            let briefMode: 'live' | 'fallback' = 'fallback';
            try {
              const res = await generateLiveBriefV12(connections, {
                account: acc,
                sellerProfile: profile,
                researchDepth: 'deep',
                onProgress: (_stage, _detail, meta) => {
                  if (meta) {
                    setGenState((prev) => ({
                      ...prev,
                      currentStepDetail: `${acc.name}: ${meta.title} (${meta.percent}%)`,
                    }));
                  }
                },
              });
              briefMode = res.mode;
              finalAccounts[globalIdx] = applyLiveBriefToAccount(
                acc,
                res.brief,
                res.signals,
                profile.companyName
              );
            } catch {
              briefMode = 'fallback';
            }

            if (briefMode !== 'live') {
              fallbackIndices.push(globalIdx);
            }

            completedSoFar += 1;
            const snapCount = completedSoFar;
            setGenState((prev) => ({
              ...prev,
              status: 'briefing',
              phaseLabel: `Phase 2 of 2 · Running Deep Search & Full Briefs (${snapCount} of ${totalCount})`,
              currentStepDetail: `Completed Deep 60-Sec & Full Brief ${snapCount} of ${totalCount}: ${acc.name}`,
              completedCount: snapCount,
              completedAccounts: [
                ...prev.completedAccounts,
                {
                  id: acc.id,
                  name: acc.name,
                  domain: acc.domain,
                  mode: briefMode,
                },
              ],
            }));
          })
        );
      }

      // Sequential recovery pass: if any account hit a transient rate-limit/timeout during batching,
      // re-run its full Exa + SalesMotion + Gemini deep pipeline sequentially so zero short briefs slip through.
      for (const retryIdx of fallbackIndices) {
        const acc = seedAccounts[retryIdx];
        setGenState((prev) => ({
          ...prev,
          status: 'briefing',
          currentStepDetail: `Completing full Deep Analysis brief for ${acc.name}...`,
        }));
        try {
          const retryRes = await generateLiveBriefV12(connections, {
            account: acc,
            sellerProfile: profile,
            researchDepth: 'deep',
          });
          if (retryRes?.brief && retryRes.mode === 'live') {
            finalAccounts[retryIdx] = applyLiveBriefToAccount(
              acc,
              retryRes.brief,
              retryRes.signals,
              profile.companyName
            );
            setGenState((prev) => ({
              ...prev,
              completedAccounts: prev.completedAccounts.map((ca) =>
                ca.id === acc.id ? { ...ca, mode: 'live' } : ca
              ),
            }));
          }
        } catch {
          // Keep best available brief if provider remains unreachable after retry
        }
      }

      onReplaceWorkspaceAccounts(finalAccounts);

      setGenState((prev) => ({
        ...prev,
        status: 'done',
        phaseLabel: `All ${finalAccounts.length} Accounts & Briefs Ready`,
        currentStepDetail: `Replaced workspace accounts with ${finalAccounts.length} tailored accounts for ${profile.companyName || 'your company'}. Opening AE Deal Portfolio...`,
        completedCount: finalAccounts.length,
        totalCount: finalAccounts.length,
      }));

      window.setTimeout(() => {
        handleLaunchWorkspace('ae');
      }, 650);
    } catch (err) {
      setGenState((prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Unable to complete live account discovery right now. Check your API keys and try again.',
      }));
    }
  };

  const renderApiReadinessPills = (dark = false) => (
    <div className="flex flex-wrap items-center gap-2">
      <div
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
          hasExaKey
            ? dark
              ? 'border-[#52B788]/35 bg-[#19674B]/30 text-[#A7E8C9]'
              : 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
            : dark
              ? 'border-[#C4B5FD]/35 bg-[#8B5CF6]/15 text-[#C4B5FD]'
              : 'border-[#8B5CF6]/40 bg-[#F3EFFE] text-[#6D28D9]'
        }`}
      >
        {hasExaKey ? (
          <CheckCircle2 className={`h-3.5 w-3.5 ${dark ? 'text-[#6ED4A6]' : 'text-[#19674B]'}`} />
        ) : (
          <AlertTriangle className={`h-3.5 w-3.5 ${dark ? 'text-[#C4B5FD]' : 'text-[#7C3AED]'}`} />
        )}
        <span>{hasExaKey ? 'Deep Search · Ready' : 'Deep Search · Connecting'}</span>
      </div>

      <div
        title="Enables post-meeting voice debriefs, EN/AR recaps & reply verification"
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
          hasLlmKey
            ? dark
              ? 'border-[#52B788]/35 bg-[#19674B]/30 text-[#A7E8C9]'
              : 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
            : dark
              ? 'border-white/18 bg-white/[0.06] text-[#A1A1AA]'
              : 'border-[#ECEEF4] bg-[#F8F9FC] text-[#4B5563]'
        }`}
      >
        {hasLlmKey ? (
          <CheckCircle2 className={`h-3.5 w-3.5 ${dark ? 'text-[#6ED4A6]' : 'text-[#19674B]'}`} />
        ) : (
          <Sparkles className={`h-3.5 w-3.5 ${dark ? 'text-[#A1A1AA]' : 'text-[#6D28D9]'}`} />
        )}
        <span>{hasLlmKey ? `${llmProviderName} · Ready` : `${llmProviderName} · Active`}</span>
      </div>
    </div>
  );

  const activeSteps = setupPath === 'solo' ? SOLO_WIZARD_STEPS : WIZARD_STEPS;
  const maxStep = activeSteps.length;
  const currentStep = Math.min(Math.max(step, 1), maxStep);
  const activeStepObj = activeSteps.find((s) => s.num === currentStep) || activeSteps[0];
  const isGenerating = genState.status === 'discovering' || genState.status === 'briefing';
  const progressPct =
    genState.status === 'done'
      ? 100
      : genState.status === 'discovering'
        ? 14
        : genState.totalCount > 0
          ? Math.min(98, Math.round(16 + (genState.completedCount / genState.totalCount) * 82))
          : 0;

  const renderQuickCustomerWinCard = () => {
    if (validWins.length > 0) {
      return (
        <div className="mt-5 rounded-2xl border border-[#12804A]/25 bg-[#E7F8EE]/60 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#12804A]" />
                <h3 className="font-display text-base font-bold text-[#111827]">
                  Customer Proof Ready ({validWins.length} win{validWins.length === 1 ? '' : 's'})
                </h3>
              </div>
              <p className="mt-0.5 text-xs text-[#4B5563]">
                Powers real proof points in every brief — skip if you prefer proof points hidden for now.
              </p>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {validWins.map((win) => (
              <div
                key={win.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-[#12804A]/20 bg-white/90 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[#111827]">{win.customer || 'Enterprise peer'}</span>
                    <button
                      type="button"
                      onClick={() => handleCycleWinPermission(win.id, win.permission)}
                      title="Click to cycle permission"
                      className="rounded border border-[#8B5CF6]/35 bg-[#F3EFFE] px-1.5 py-0.5 text-[10px] font-semibold text-[#6D28D9] cursor-pointer"
                    >
                      {win.permission}
                    </button>
                  </div>
                  {win.outcome && (
                    <p className="mt-0.5 text-[11.5px] text-[#4B5563]">{win.outcome}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveWin(win.id)}
                  aria-label="Remove customer win"
                  className="rounded p-0.5 text-[#6B7280] hover:text-[#8C2434] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center pt-1">
            <input
              value={quickWinCustomer}
              onChange={(e) => setQuickWinCustomer(e.target.value)}
              placeholder="Add another customer / peer..."
              className="flex-1 rounded-xl border border-[#C4B5FD] bg-white px-3 py-2 text-xs text-[#111827] placeholder:text-[#8F877D] outline-none focus:border-[#8B5CF6]"
            />
            <input
              value={quickWinOutcome}
              onChange={(e) => setQuickWinOutcome(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickAddWin();
                }
              }}
              placeholder="Outcome metric (e.g. cut audit prep 5 wks/qtr)..."
              className="flex-[1.3] rounded-xl border border-[#C4B5FD] bg-white px-3 py-2 text-xs text-[#111827] placeholder:text-[#8F877D] outline-none focus:border-[#8B5CF6]"
            />
            <button
              type="button"
              onClick={handleQuickAddWin}
              disabled={!quickWinCustomer.trim() && !quickWinOutcome.trim()}
              className="btn-parchment compact-pill inline-flex shrink-0 items-center justify-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold text-[#111827] cursor-pointer disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5 text-[#6D28D9]" /> Add Win
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        className={`mt-5 rounded-2xl border p-4 sm:p-5 transition ${
          winSkippedForNow
            ? 'border-[#ECEEF4] bg-[#F8F9FC]/90'
            : 'border-[#F59E0B]/45 bg-[#FFFBEB]/90 shadow-xs'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  winSkippedForNow
                    ? 'bg-[#ECEEF4] text-[#4B5563]'
                    : 'bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]/35'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                {winSkippedForNow ? 'Proof points hidden for now' : '1-Line Proof Point · Recommended'}
              </span>
              <h3 className="font-display text-base font-bold text-[#111827]">
                Add 1 customer win before launching
              </h3>
            </div>
            <p className="mt-1 text-xs text-[#4B5563]">
              Powers real proof points in every brief — skip if you prefer proof points hidden for now.
            </p>
          </div>
          {!winSkippedForNow ? (
            <button
              type="button"
              onClick={() => setWinSkippedForNow(true)}
              className="text-[11px] font-semibold text-[#6B7280] hover:text-[#111827] underline cursor-pointer"
            >
              Skip for now
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setWinSkippedForNow(false)}
              className="text-[11px] font-semibold text-[#6D28D9] hover:underline cursor-pointer"
            >
              Add 1 win instead
            </button>
          )}
        </div>

        {!winSkippedForNow && (
          <div className="mt-3.5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              value={quickWinCustomer}
              onChange={(e) => setQuickWinCustomer(e.target.value)}
              placeholder="Customer / peer (e.g. Tier-1 UAE Bank)"
              className="flex-1 rounded-xl border border-[#F59E0B]/40 bg-white px-3.5 py-2.5 text-xs text-[#111827] placeholder:text-[#8F877D] outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20"
            />
            <input
              value={quickWinOutcome}
              onChange={(e) => setQuickWinOutcome(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleQuickAddWin();
                }
              }}
              placeholder="Outcome metric (e.g. Cut audit prep from 5 wks to 3 days)"
              className="flex-[1.35] rounded-xl border border-[#F59E0B]/40 bg-white px-3.5 py-2.5 text-xs text-[#111827] placeholder:text-[#8F877D] outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20"
            />
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleCycleQuickWinPermission}
                title="Click to cycle permission: Public → Named in meeting → Anonymised"
                className="compact-pill rounded-xl border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2.5 py-2.5 text-[11px] font-semibold text-[#6D28D9] cursor-pointer whitespace-nowrap"
              >
                {quickWinPermission}
              </button>
              <button
                type="button"
                onClick={handleQuickAddWin}
                disabled={!quickWinCustomer.trim() && !quickWinOutcome.trim()}
                className="btn-claret compact-pill inline-flex items-center gap-1 rounded-xl px-3.5 py-2.5 text-xs font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" /> Save Win
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* ====================================================================
          OBSIDIAN LACQUER PROGRESS HEADER (2-Step Solo or 4-Step Team)
         ==================================================================== */}
      <div className="claret-velvet-hero relative overflow-hidden rounded-2xl p-5 sm:p-6 text-[#F8F9FC]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-6 bottom-0 h-36 w-48 rounded-full bg-[#19674B]/24 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/3 bottom-0 h-28 w-44 rounded-full bg-[#8B5CF6]/18 blur-3xl"
        />

        <div className="relative space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="eyebrow-rule text-[#C4B5FD]">Workspace Setup</span>
                <span className="rounded-md border border-[#8B5CF6]/30 bg-white/[0.07] px-2 py-0.5 text-[10.5px] font-semibold text-[#E9D5FF]">
                  {setupPath === 'team'
                    ? 'VP Sales / Sales Manager · 4-Step Team Setup'
                    : 'Individual Seller · 2-Step Fast Setup'}
                </span>
              </div>
              <h1 className="font-display mt-1.5 text-2xl sm:text-3xl font-bold leading-tight text-[#F8F9FC]">
                {profile.companyName || 'WhyLine Workspace'}
              </h1>
              <p className="mt-1 text-xs text-[#A1A1AA]">
                {setupPath === 'team'
                  ? 'Full team setup: company pitch, ICP, qualification framework, discovery rules, and the VP Sales Team view.'
                  : 'Fast solo setup: enter your website, confirm what you sell, optionally add 1 customer win, and launch straight into your first brief.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {setupPath === 'team' && (
                <span className="rounded-md border border-white/18 bg-white/[0.07] px-2.5 py-1 text-[11px] font-semibold text-[#F8F9FC] backdrop-blur-md">
                  {FRAMEWORK_LABELS[profile.framework]}
                </span>
              )}
              <span className="rounded-md border border-[#C4B5FD]/45 bg-[#8B5CF6]/15 px-2.5 py-1 text-[11px] font-semibold text-[#C4B5FD]">
                {activeStepObj.label}
              </span>
            </div>
          </div>

          {/* Connected Onboarding Stepper Bar */}
          <div className="claret-refracted-bar rounded-xl px-2 py-2.5 sm:px-3">
            <div
              className={`grid gap-1 sm:gap-1.5 ${
                setupPath === 'solo' ? 'grid-cols-2 keep-2-col' : 'grid-cols-4 keep-4-col'
              }`}
            >
              {activeSteps.map((st) => {
                const isDone = st.num < currentStep;
                const isActive = st.num === currentStep;
                return (
                  <button
                    key={st.num}
                    type="button"
                    disabled={isGenerating}
                    onClick={() => setStep(st.num)}
                    className={`compact-pill group flex min-w-0 flex-col items-center justify-start gap-1 rounded-lg px-1 py-1.5 sm:px-2 text-center transition cursor-pointer disabled:opacity-60 ${
                      isActive ? 'bg-white/[0.11] ring-1 ring-[#C4B5FD]/40' : 'hover:bg-white/[0.06]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-[6px] text-[11px] sm:text-xs font-bold transition tabular-nums ${
                        isDone
                          ? 'bg-[#19674B] text-white shadow-xs'
                          : isActive
                            ? 'bg-[#C4B5FD] text-[#111827] shadow-sm ring-2 ring-[#C4B5FD]/35'
                            : 'border border-white/25 bg-white/[0.08] text-[#A1A1AA] group-hover:bg-white/15'
                      }`}
                    >
                      {isDone ? <Check className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> : st.num}
                    </span>
                    <span
                      className={`max-w-full truncate whitespace-nowrap text-[10px] sm:text-[11px] font-bold leading-tight ${
                        isActive
                          ? 'text-[#C4B5FD]'
                          : isDone
                            ? 'text-[#F8F9FC]'
                            : 'text-[#A1A1AA]/85'
                      }`}
                    >
                      <span className="desktop-only-view">{st.label}</span>
                      <span className="mobile-only-view">{st.short}</span>
                    </span>
                    <span className="desktop-only-view max-w-full truncate text-[10px] leading-tight text-[#A1A1AA]/70">
                      {st.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ====================================================================
          STEP 1: ROLE PATH SELECTOR + YOUR COMPANY
         ==================================================================== */}
      {currentStep === 1 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          {/* Explicit 2-Path Role Selector */}
          <div className="mb-6 rounded-2xl border border-[#E9E3FC] bg-[#F8F9FC]/85 p-3.5 sm:p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="eyebrow-rule text-[#6D28D9]">Choose Your Setup Path</span>
              <span className="text-[11px] text-[#6B7280]">Switch anytime — all settings stay saved</span>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <button
                type="button"
                onClick={() => handleSelectSetupPath('solo')}
                className={`group rounded-xl border p-4 text-left transition cursor-pointer ${
                  setupPath === 'solo'
                    ? 'border-[#8B5CF6] bg-white shadow-sm ring-2 ring-[#8B5CF6]/20'
                    : 'border-[#ECEEF4] bg-white/75 hover:border-[#C4B5FD]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        setupPath === 'solo'
                          ? 'bg-[#111827] text-[#C4B5FD]'
                          : 'bg-[#F3EFFE] text-[#6D28D9]'
                      }`}
                    >
                      <User className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="font-display text-sm sm:text-base font-bold text-[#111827]">
                        Individual Seller
                      </div>
                      <span className="text-[10.5px] font-semibold text-[#6D28D9]">
                        Fast Solo Setup · 2 steps
                      </span>
                    </div>
                  </div>
                  {setupPath === 'solo' && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#12804A]" />
                  )}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#4B5563]">
                  Enter your company website, confirm what you sell (+ optional 1-line customer win), and launch straight into your first brief.
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleSelectSetupPath('team')}
                className={`group rounded-xl border p-4 text-left transition cursor-pointer ${
                  setupPath === 'team'
                    ? 'border-[#8B5CF6] bg-white shadow-sm ring-2 ring-[#8B5CF6]/20'
                    : 'border-[#ECEEF4] bg-white/75 hover:border-[#C4B5FD]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        setupPath === 'team'
                          ? 'bg-[#111827] text-[#C4B5FD]'
                          : 'bg-[#F3EFFE] text-[#6D28D9]'
                      }`}
                    >
                      <Users className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="font-display text-sm sm:text-base font-bold text-[#111827]">
                        VP Sales / Sales Manager
                      </div>
                      <span className="text-[10.5px] font-semibold text-[#12804A]">
                        Full Team Setup · 4 steps · Enables Team View
                      </span>
                    </div>
                  </div>
                  {setupPath === 'team' && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#12804A]" />
                  )}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#4B5563]">
                  Configure ICP, team qualification framework (MEDDPICC / BANT / SPICED), account discovery, and unlock the Team leader view immediately.
                </p>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="eyebrow-rule">
                {setupPath === 'solo'
                  ? '1. Company & Offer · Enter website & confirm what you sell'
                  : '1. Company · Your company, services & pitch'}
              </span>
              <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#111827]">
                Your Company
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
                Enter your company website — WhyLine extracts what you sell so every brief and outreach draft matches your exact offering.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleStartBlankCompany}
                title="Clear the pre-filled sample company details so you can enter your own from scratch"
                className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 text-[#6D28D9]" />
                Start Blank
              </button>
              <span className="rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-3 py-1 text-xs font-semibold text-[#6D28D9]">
                Manual or Deep Search-assisted
              </span>
            </div>
          </div>

          <div className="mt-6 grid gap-5 md:grid-cols-2">
            {/* 1. Company Website FIRST — Primary Source Auto-Extract */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="block text-xs font-bold text-[#111827]">
                  Company Website <span className="font-normal text-[#6D28D9]">(Primary Source)</span>
                </label>
                <button
                  type="button"
                  disabled={enrichingWebsite || !profile.website.trim()}
                  onClick={() => void handleEnrichFromWebsite()}
                  className="btn-champagne compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  {enrichingWebsite ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" /> Reading website…
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-3 w-3" /> Auto-Fill from Website
                    </>
                  )}
                </button>
              </div>
              <div className="relative">
                <Globe className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                <input
                  value={profile.website}
                  onChange={(e) => setProfile((p) => ({ ...p, website: e.target.value }))}
                  onBlur={(e) => {
                    const nextUrl = e.target.value.trim();
                    if (
                      nextUrl &&
                      nextUrl.includes('.') &&
                      nextUrl.toLowerCase() !== lastEnrichedUrlRef.current
                    ) {
                      void handleEnrichFromWebsite(nextUrl);
                    }
                  }}
                  placeholder="https://www.servicenow.com"
                  className={`${PARCHMENT_INPUT_CLASS} pl-10`}
                />
              </div>
              {(websiteEnrichNote || profile.websiteSummary) && (
                <p className="mt-1.5 text-[11px] font-medium text-[#12804A]">
                  {websiteEnrichNote ||
                    'Website intelligence loaded — briefs and outreach will pull primarily from your company website.'}
                </p>
              )}
            </div>

            {/* 2. Prominent Company Name */}
            <div>
              <label className="mb-1.5 block text-xs font-bold text-[#111827]">
                Company Name
              </label>
              <input
                value={profile.companyName}
                onChange={(e) => setProfile((p) => ({ ...p, companyName: e.target.value }))}
                placeholder="e.g. ServiceNow"
                className={PARCHMENT_INPUT_CLASS}
              />
            </div>

            {/* Collapsible Optional Manual Overrides (auto-filled from Company Website) */}
            <div className="md:col-span-2 rounded-xl border border-[#E9E3FC] bg-[#F8F9FC]/80 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#111827]">
                    {profile.websiteSummary
                      ? 'Website-extracted services & value proposition'
                      : 'Services & value proposition (auto-filled from website or edit manually)'}
                  </div>
                  {!manualDetailsOpen && profile.servicesProvided && (
                    <p className="mt-1 line-clamp-2 text-xs text-[#4B5563]">
                      {profile.servicesProvided}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setManualDetailsOpen((v) => !v)}
                  className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
                >
                  <span>{manualDetailsOpen ? 'Hide details' : 'Edit extracted details'}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${manualDetailsOpen ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>

              {manualDetailsOpen && (
                <div className="mt-4 space-y-4 border-t border-[#E9E3FC] pt-4">
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
                      <label className="block text-xs font-bold text-[#111827]">
                        Services Provided
                      </label>
                      <span className="text-[11px] text-[#4B5563]">
                        Auto-extracted from your website (edit to refine)
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={profile.servicesProvided}
                      onChange={(e) => setProfile((p) => ({ ...p, servicesProvided: e.target.value }))}
                      placeholder="Core services or solutions your company sells (auto-filled from your website)"
                      className={PARCHMENT_INPUT_CLASS}
                    />
                  </div>

                  <div>
                    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
                      <label className="block text-xs font-bold text-[#111827]">
                        Additional Services You May Provide
                      </label>
                      <span className="text-[11px] text-[#4B5563]">
                        Optional secondary or cross-sell offerings
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={profile.additionalServices}
                      onChange={(e) => setProfile((p) => ({ ...p, additionalServices: e.target.value }))}
                      placeholder="Optional secondary or cross-sell services your team can also offer"
                      className={PARCHMENT_INPUT_CLASS}
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#191626]">
                      Product spec &amp; value proposition
                    </label>
                    <textarea
                      rows={3}
                      value={profile.productSpec}
                      onChange={(e) => setProfile((p) => ({ ...p, productSpec: e.target.value }))}
                      className={PARCHMENT_INPUT_CLASS}
                    />
                  </div>
                </div>
              )}
            </div>

            {setupPath === 'team' && (
              <>
                <div>
                  <label className="mb-2 block text-xs font-semibold text-[#191626]">
                    Primary competitors
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {profile.competitors.map((comp) => (
                      <span
                        key={comp}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#ECEEF4] bg-[#F3EFFE] px-2.5 py-1 text-xs font-medium text-[#2A2724]"
                      >
                        <span>{comp}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveCompetitor(comp)}
                          aria-label={`Remove ${comp}`}
                          className="compact-pill rounded p-0.5 text-[#6B7280] transition hover:bg-white/80 hover:text-[#8C2434] cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      value={newCompetitor}
                      onChange={(e) => setNewCompetitor(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCompetitor();
                        }
                      }}
                      placeholder="Add competitor (press Enter)..."
                      className="flex-1 rounded-xl border border-[#C4B5FD] bg-white/92 px-3 py-1.5 text-xs text-[#111827] placeholder:text-[#8F877D] outline-none transition focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20"
                    />
                    <button
                      type="button"
                      onClick={handleAddCompetitor}
                      disabled={!newCompetitor.trim()}
                      className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-semibold text-[#191626]">
                    Sales collateral drop (optional)
                  </label>
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#8B5CF6]/50 bg-[#F3EFFE]/75 px-4 py-3 text-xs font-semibold text-[#6D28D9] transition hover:border-[#8B5CF6] hover:bg-[#F3EFFE]">
                    <UploadCloud className="h-4 w-4 text-[#7C3AED]" />
                    {uploadedFileName ? `Attached: ${uploadedFileName}` : 'Drop pitch deck or case study PDF'}
                    <input
                      type="file"
                      className="hidden"
                      onChange={(e) => setUploadedFileName(e.target.files?.[0]?.name || null)}
                    />
                  </label>
                </div>
              </>
            )}
          </div>

          {setupPath === 'solo' && (
            <div className="mt-5 rounded-xl border border-[#ECEEF4] bg-[#F8F9FC]/70 p-3.5">
              <button
                type="button"
                onClick={() => setSoloExtrasOpen((v) => !v)}
                aria-expanded={soloExtrasOpen}
                className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
              >
                <span>
                  Optional: competitors, differentiators &amp; collateral (
                  {profile.competitors.length} competitors · {profile.whyCustomersPickUs.length}{' '}
                  differentiators)
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 transition-transform ${soloExtrasOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {soloExtrasOpen && (
                <div className="mt-4 grid gap-4 border-t border-[#ECEEF4] pt-4 md:grid-cols-2">
                  <div>
                    <label className="mb-2 block text-xs font-semibold text-[#191626]">
                      Primary competitors
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {profile.competitors.map((comp) => (
                        <span
                          key={comp}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#ECEEF4] bg-[#F3EFFE] px-2.5 py-1 text-xs font-medium text-[#2A2724]"
                        >
                          <span>{comp}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveCompetitor(comp)}
                            aria-label={`Remove ${comp}`}
                            className="compact-pill rounded p-0.5 text-[#6B7280] transition hover:bg-white/80 hover:text-[#8C2434] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        value={newCompetitor}
                        onChange={(e) => setNewCompetitor(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCompetitor();
                          }
                        }}
                        placeholder="Add competitor (press Enter)..."
                        className="flex-1 rounded-xl border border-[#C4B5FD] bg-white/92 px-3 py-1.5 text-xs text-[#111827] placeholder:text-[#8F877D] outline-none focus:border-[#8B5CF6]"
                      />
                      <button
                        type="button"
                        onClick={handleAddCompetitor}
                        disabled={!newCompetitor.trim()}
                        className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-45"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-2 block text-xs font-semibold text-[#191626]">
                      Sales collateral drop (optional)
                    </label>
                    <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#8B5CF6]/50 bg-[#F3EFFE]/75 px-4 py-3 text-xs font-semibold text-[#6D28D9] transition hover:border-[#8B5CF6] hover:bg-[#F3EFFE]">
                      <UploadCloud className="h-4 w-4 text-[#7C3AED]" />
                      {uploadedFileName
                        ? `Attached: ${uploadedFileName}`
                        : 'Drop pitch deck or case study PDF'}
                      <input
                        type="file"
                        className="hidden"
                        onChange={(e) => setUploadedFileName(e.target.files?.[0]?.name || null)}
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {setupPath === 'team' && (
            <>
              {/* Why Customers Pick Us (Editable) */}
              <div className="mt-6">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="eyebrow-rule">Why Customers Pick Us</h3>
                  <button
                    type="button"
                    onClick={handleAddPickReason}
                    className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="h-3 w-3 text-[#6D28D9]" />
                    Add reason
                  </button>
                </div>
                {profile.whyCustomersPickUs.length === 0 ? (
                  <p className="mt-2 text-xs text-[#6B7280]">
                    No differentiators added yet — click <strong className="text-[#111827]">Add reason</strong> to include why buyers choose your company.
                  </p>
                ) : (
                  <div className="mt-2.5 grid gap-2.5 md:grid-cols-3">
                    {profile.whyCustomersPickUs.map((reason, idx) => (
                      <div
                        key={idx}
                        className="glass-inset group relative flex items-start gap-2 rounded-xl p-3 text-xs text-[#2A2724]"
                      >
                        <CheckCircle2 className="mt-1 h-3.5 w-3.5 shrink-0 text-[#19674B]" />
                        <textarea
                          rows={2}
                          value={reason}
                          onChange={(e) => handleUpdatePickReason(idx, e.target.value)}
                          placeholder="e.g. Fast deployment with full GCC data residency..."
                          className="min-w-0 flex-1 resize-none bg-transparent text-xs leading-relaxed text-[#111827] placeholder:text-[#8F877D] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemovePickReason(idx)}
                          aria-label="Remove reason"
                          className="compact-pill shrink-0 rounded p-0.5 text-[#8F877D] opacity-70 transition hover:bg-white hover:text-[#8C2434] hover:opacity-100 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Customer Wins & Permission Chips (Editable) */}
              <div className="mt-6">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="eyebrow-rule">Customer Wins &amp; Permission Chips</h3>
                    <p className="mt-0.5 text-[11.5px] text-[#4B5563]">
                      Powers real proof points in every brief — skip if you prefer proof points hidden for now.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddWin}
                    className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                  >
                    <Plus className="h-3 w-3 text-[#6D28D9]" />
                    Add customer win
                  </button>
                </div>
                {profile.wins.length === 0 ? (
                  <p className="mt-2 text-xs text-[#6B7280]">
                    No customer wins added yet — add 1 win now or right before launching in Step 4.
                  </p>
                ) : (
                  <div className="mt-3 grid gap-3 md:grid-cols-3">
                    {profile.wins.map((win) => (
                      <div key={win.id} className="glass-inset rounded-xl p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <input
                            value={win.customer}
                            onChange={(e) => handleUpdateWin(win.id, { customer: e.target.value })}
                            placeholder="Customer name..."
                            className="font-display min-w-0 flex-1 bg-transparent text-sm font-semibold text-[#111827] placeholder:text-[#8F877D] outline-none"
                          />
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleCycleWinPermission(win.id, win.permission)}
                              title="Click to cycle permission: Public → Named in meeting → Anonymised"
                              className={`compact-pill rounded-md border px-2 py-0.5 text-[10px] font-semibold transition hover:brightness-95 cursor-pointer ${
                                win.permission === 'Public'
                                  ? 'border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
                                  : win.permission === 'Named in meeting'
                                    ? 'border-[#8B5CF6]/40 bg-[#F3EFFE] text-[#6D28D9]'
                                    : 'border-[#ECEEF4] bg-[#F3EFFE] text-[#4B5563]'
                              }`}
                            >
                              {win.permission}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveWin(win.id)}
                              aria-label="Remove customer win"
                              className="compact-pill rounded p-0.5 text-[#8F877D] transition hover:bg-white hover:text-[#8C2434] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={2}
                          value={win.outcome}
                          onChange={(e) => handleUpdateWin(win.id, { outcome: e.target.value })}
                          placeholder="Measurable outcome achieved for this customer..."
                          className="w-full resize-none bg-transparent text-xs leading-relaxed text-[#4B5563] placeholder:text-[#8F877D] outline-none"
                        />
                      </div>
                    ))}
                  </div>
                )}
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
                      <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
                        Sales Process by Deal Type
                      </span>
                      <span className="rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2.5 py-0.5 text-[10px] font-semibold text-[#6D28D9]">
                        New business · Add-on · Renewal
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#4B5563]">
                      Define stages, exit criteria, and approvers per deal type so WhyLine tailors Pre-Call Briefs and commit checks.
                    </p>
                  </div>
                  <span className="btn-parchment compact-pill inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4B5563]">
                    <ChevronDown
                      className={`h-4 w-4 transition-transform duration-200 ${salesProcessOpen ? 'rotate-180' : ''}`}
                    />
                  </span>
                </button>

                {salesProcessOpen && (
                  <div className="animate-accordion mt-4 grid gap-3 border-t border-[#ECEEF4] pt-4 lg:grid-cols-3">
                    {DEAL_PROCESS_META.map(({ key, label, badge }) => {
                      const proc = salesProcesses[key] || DEFAULT_SALES_PROCESSES[key];
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-[#ECEEF4] bg-white p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#111827]">{label}</span>
                            <span className="rounded-md bg-[#F3EFFE] border border-[#8B5CF6]/40 px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9]">
                              {badge}
                            </span>
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                              Stages
                            </label>
                            <textarea
                              rows={2}
                              value={proc.stages}
                              onChange={(e) => updateSalesProcess(key, 'stages', e.target.value)}
                              className="w-full rounded-lg border border-[#C4B5FD] bg-white/92 px-2.5 py-1.5 text-xs leading-snug text-[#111827] outline-none focus:border-[#8B5CF6] focus:ring-4 focus:ring-[#8B5CF6]/18"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                              Exit Criteria
                            </label>
                            <textarea
                              rows={2}
                              value={proc.exitCriteria}
                              onChange={(e) => updateSalesProcess(key, 'exitCriteria', e.target.value)}
                              className="w-full rounded-lg border border-[#C4B5FD] bg-white/92 px-2.5 py-1.5 text-xs leading-snug text-[#111827] outline-none focus:border-[#8B5CF6] focus:ring-4 focus:ring-[#8B5CF6]/18"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                              Approver
                            </label>
                            <input
                              value={proc.approver}
                              onChange={(e) => updateSalesProcess(key, 'approver', e.target.value)}
                              className="w-full rounded-lg border border-[#C4B5FD] bg-white/92 px-2.5 py-1.5 text-xs text-[#111827] outline-none focus:border-[#8B5CF6] focus:ring-4 focus:ring-[#8B5CF6]/18"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ================================================================
              EPIC E28: MEETING SLIDES BRANDING & REUSABLE SLIDES (STEP 1)
              Visible in both Solo Setup Step 1 and Full Team Setup Step 1
             ================================================================ */}
          <div className="glass-inset mt-6 rounded-2xl border border-[#E9E3FC] p-4 sm:p-5">
            <button
              type="button"
              onClick={() => setDeckBrandingOpen((v) => !v)}
              aria-expanded={deckBrandingOpen}
              className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#14254F] text-white">
                    <Presentation className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#6D28D9]">
                    Meeting Slides Branding &amp; Reusable Slides (Optional)
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/35 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9]">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: deckPrimaryColor }}
                    />
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: deckAccentColor }}
                    />
                    <span>
                      {profile.companyLogoDataUrl ? 'Logo set' : 'Default cover'}
                      {filledProofCount > 0 ? ` · ${filledProofCount}/4 Slide 3` : ''}
                      {filledWaysCount > 0 ? ` · ${filledWaysCount}/4 Slide 9` : ''}
                    </span>
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#4B5563]">
                  Configure once for every one-click PowerPoint deck: cover logo, brand colours, presenter details, &ldquo;Why Us&rdquo; proof points (Slide 3), and &ldquo;Ways to Start&rdquo; options (Slide 9).
                </p>
              </div>
              <span className="btn-parchment compact-pill inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#4B5563]">
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-200 ${deckBrandingOpen ? 'rotate-180' : ''}`}
                />
              </span>
            </button>

            {deckBrandingOpen && (
              <div className="animate-accordion mt-4 space-y-5 border-t border-[#E9E3FC] pt-4">
                {/* Row 1: Company Logo + Brand Colours */}
                <div className="grid gap-4 md:grid-cols-2">
                  {/* 1. Company Logo (PNG or SVG) */}
                  <div className="rounded-xl border border-[#ECEEF4] bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <ImageIcon className="h-4 w-4 text-[#6D28D9]" />
                        <span className="text-xs font-bold text-[#111827]">
                          Company Logo (PNG or SVG)
                        </span>
                      </div>
                      {profile.companyLogoDataUrl && (
                        <button
                          type="button"
                          onClick={handleClearLogo}
                          className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-0.5 text-[11px] font-semibold text-[#4B5563] hover:border-[#8C2434]/40 hover:text-[#8C2434] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" /> Clear
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B7280]">
                      Appears on the Slide 1 cover. PNG or SVG up to 1 MB.
                    </p>

                    {profile.companyLogoDataUrl ? (
                      <div className="flex items-center gap-3 rounded-xl border border-[#ECEEF4] p-2.5 bg-[#F8F9FC]">
                        <div
                          className="flex h-12 w-28 shrink-0 items-center justify-center rounded-lg p-2"
                          style={{ backgroundColor: deckPrimaryColor }}
                        >
                          <img
                            src={profile.companyLogoDataUrl}
                            alt="Uploaded company logo"
                            className="max-h-8 max-w-full object-contain rounded bg-white/95 px-1.5 py-0.5"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-[#111827]">
                            {profile.companyLogoFileName || 'Company logo'}
                          </div>
                          <label className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-[#6D28D9] hover:underline">
                            Replace file
                            <input
                              ref={logoFileInputRef}
                              type="file"
                              accept=".png,.svg,image/png,image/svg+xml"
                              className="hidden"
                              onChange={(e) => handleLogoUpload(e.target.files?.[0])}
                            />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#8B5CF6]/50 bg-[#F3EFFE]/60 px-4 py-3 text-xs font-semibold text-[#6D28D9] transition hover:border-[#8B5CF6] hover:bg-[#F3EFFE]">
                        <UploadCloud className="h-4 w-4 text-[#7C3AED]" />
                        <span>Upload PNG or SVG logo (max 1 MB)</span>
                        <input
                          ref={logoFileInputRef}
                          type="file"
                          accept=".png,.svg,image/png,image/svg+xml"
                          className="hidden"
                          onChange={(e) => handleLogoUpload(e.target.files?.[0])}
                        />
                      </label>
                    )}

                    {logoUploadError && (
                      <p className="text-[11px] font-semibold text-[#991B1B]">{logoUploadError}</p>
                    )}
                  </div>

                  {/* 2. Brand Colours (Optional) */}
                  <div className="rounded-xl border border-[#ECEEF4] bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Palette className="h-4 w-4 text-[#6D28D9]" />
                        <span className="text-xs font-bold text-[#111827]">
                          Brand Colours (Optional)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetDeckColors}
                        className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-0.5 text-[11px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> Use WhyLine defaults
                      </button>
                    </div>
                    <p className="text-[11px] text-[#6B7280]">
                      Replaces template navy (<code className="text-[10.5px]">#14254F</code>) and accent blue (<code className="text-[10.5px]">#2F5BEA</code>).
                    </p>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                          Primary (Navy)
                        </label>
                        <div className="flex items-center gap-2 rounded-xl border border-[#C4B5FD] bg-white px-2 py-1.5">
                          <input
                            type="color"
                            aria-label="Brand primary colour"
                            value={/^#[0-9a-fA-F]{6}$/.test(deckPrimaryColor) ? deckPrimaryColor : DEFAULT_DECK_PRIMARY_COLOR}
                            onChange={(e) =>
                              setProfile((prev) => ({ ...prev, brandPrimaryColor: e.target.value }))
                            }
                            className="h-6 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                          />
                          <input
                            value={deckPrimaryColor}
                            onChange={(e) =>
                              setProfile((prev) => ({ ...prev, brandPrimaryColor: e.target.value }))
                            }
                            placeholder={DEFAULT_DECK_PRIMARY_COLOR}
                            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[#111827] outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wider text-[#6B7280]">
                          Accent (Blue)
                        </label>
                        <div className="flex items-center gap-2 rounded-xl border border-[#C4B5FD] bg-white px-2 py-1.5">
                          <input
                            type="color"
                            aria-label="Brand accent colour"
                            value={/^#[0-9a-fA-F]{6}$/.test(deckAccentColor) ? deckAccentColor : DEFAULT_DECK_ACCENT_COLOR}
                            onChange={(e) =>
                              setProfile((prev) => ({ ...prev, brandAccentColor: e.target.value }))
                            }
                            className="h-6 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                          />
                          <input
                            value={deckAccentColor}
                            onChange={(e) =>
                              setProfile((prev) => ({ ...prev, brandAccentColor: e.target.value }))
                            }
                            placeholder={DEFAULT_DECK_ACCENT_COLOR}
                            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[#111827] outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Row 2: Presenter Name & Title (Optional) */}
                <div className="rounded-xl border border-[#ECEEF4] bg-white p-4">
                  <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-xs font-bold text-[#111827]">
                      Presenter Name &amp; Title (Optional · Slide 1 Cover)
                    </span>
                    <span className="text-[11px] text-[#6B7280]">
                      Pre-fills &ldquo;Presented by&rdquo; on every generated cover slide
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input
                      value={profile.presenterName || ''}
                      onChange={(e) =>
                        setProfile((prev) => ({ ...prev, presenterName: e.target.value }))
                      }
                      placeholder="Presenter name (e.g. Sarah Al-Mansoori)"
                      className={PARCHMENT_INPUT_CLASS}
                    />
                    <input
                      value={profile.presenterTitle || ''}
                      onChange={(e) =>
                        setProfile((prev) => ({ ...prev, presenterTitle: e.target.value }))
                      }
                      placeholder="Presenter title (e.g. Enterprise Account Executive)"
                      className={PARCHMENT_INPUT_CLASS}
                    />
                  </div>
                </div>

                {/* Row 3: "Why Us" Proof Points (Slide 3) */}
                <div className="rounded-xl border border-[#ECEEF4] bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-[#111827]">
                        &ldquo;Why Us&rdquo; Proof Points (Slide 3)
                      </span>
                      <p className="mt-0.5 text-[11px] text-[#6B7280]">
                        Four numbers with a concise label each. Leave blank to keep the dashed INSERT placeholder on Slide 3.
                      </p>
                    </div>
                    {filledProofCount > 0 && (
                      <button
                        type="button"
                        onClick={handleClearProofPoints}
                        className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] px-2.5 py-1 text-[11px] font-semibold text-[#4B5563] hover:text-[#8C2434] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" /> Clear all
                      </button>
                    )}
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {proofPointRows.map((pt, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-2 rounded-xl border border-[#ECEEF4] bg-[#F8F9FC]/70 p-2"
                      >
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#F3EFFE] text-[10.5px] font-bold text-[#6D28D9]">
                          {idx + 1}
                        </span>
                        <div className="w-24 shrink-0">
                          <input
                            value={pt.number}
                            maxLength={10}
                            onChange={(e) => handleUpdateProofPoint(idx, 'number', e.target.value)}
                            placeholder={idx === 0 ? '40+' : idx === 1 ? '99.99%' : idx === 2 ? '14 days' : 'ISO'}
                            className="w-full rounded-lg border border-[#C4B5FD] bg-white px-2.5 py-1.5 text-xs font-bold text-[#111827] placeholder:font-normal placeholder:text-[#9CA3AF] outline-none focus:border-[#8B5CF6]"
                          />
                          <div className="mt-0.5 text-right text-[9.5px] text-[#6B7280] tabular-nums">
                            {pt.number.length}/10
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <input
                            value={pt.label}
                            maxLength={50}
                            onChange={(e) => handleUpdateProofPoint(idx, 'label', e.target.value)}
                            placeholder={
                              idx === 0
                                ? 'Enterprise banks across EMEA'
                                : idx === 1
                                  ? 'Verified production uptime SLA'
                                  : idx === 2
                                    ? 'Average time to first pilot value'
                                    : 'In-country residency & compliance'
                            }
                            className="w-full rounded-lg border border-[#C4B5FD] bg-white px-2.5 py-1.5 text-xs text-[#111827] placeholder:text-[#9CA3AF] outline-none focus:border-[#8B5CF6]"
                          />
                          <div className="mt-0.5 text-right text-[9.5px] text-[#6B7280] tabular-nums">
                            {pt.label.length}/50
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Row 4: "Ways to Start" Options (Slide 9) */}
                <div className="rounded-xl border border-[#ECEEF4] bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-[#111827]">
                        &ldquo;Ways to Start&rdquo; Options (Slide 9)
                      </span>
                      <p className="mt-0.5 text-[11px] text-[#6B7280]">
                        Four low-friction next steps with two lines each. Leave blank to keep the dashed INSERT placeholder on Slide 9.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleLoadIndustryWaysToStart()}
                        className="btn-champagne compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                      >
                        <Wand2 className="h-3 w-3" /> Load industry defaults ({WAYS_TO_START_PRESET_LABELS[detectedPresetKey]})
                      </button>
                      {(['banking', 'energy', 'government', 'enterprise'] as WaysToStartPresetKey[])
                        .filter((k) => k !== detectedPresetKey)
                        .map((presetKey) => (
                          <button
                            key={presetKey}
                            type="button"
                            onClick={() => handleLoadIndustryWaysToStart(presetKey)}
                            className="compact-pill rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] hover:border-[#C4B5FD] px-2 py-1 text-[10.5px] font-semibold text-[#4B5563] hover:text-[#111827] cursor-pointer"
                          >
                            {WAYS_TO_START_PRESET_LABELS[presetKey]}
                          </button>
                        ))}
                      {filledWaysCount > 0 && (
                        <button
                          type="button"
                          onClick={handleClearWaysToStart}
                          className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] px-2 py-1 text-[10.5px] font-semibold text-[#4B5563] hover:text-[#8C2434] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" /> Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    {wayToStartRows.map((opt, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-[#ECEEF4] bg-[#F8F9FC]/70 p-3 space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#14254F] text-[10px] font-bold text-white">
                            {idx + 1}
                          </span>
                          <input
                            value={opt.title}
                            maxLength={40}
                            onChange={(e) => handleUpdateWayToStart(idx, 'title', e.target.value)}
                            placeholder={`Option ${idx + 1} title (e.g. Technical Deep Dive)`}
                            className="min-w-0 flex-1 rounded-lg border border-[#C4B5FD] bg-white px-2.5 py-1.5 text-xs font-bold text-[#111827] placeholder:font-normal placeholder:text-[#9CA3AF] outline-none focus:border-[#8B5CF6]"
                          />
                        </div>
                        <input
                          value={opt.line1}
                          maxLength={65}
                          onChange={(e) => handleUpdateWayToStart(idx, 'line1', e.target.value)}
                          placeholder="Line 1 (what happens in this option)"
                          className="w-full rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#111827] placeholder:text-[#9CA3AF] outline-none focus:border-[#8B5CF6]"
                        />
                        <input
                          value={opt.line2}
                          maxLength={65}
                          onChange={(e) => handleUpdateWayToStart(idx, 'line2', e.target.value)}
                          placeholder="Line 2 (concrete buyer outcome or deliverable)"
                          className="w-full rounded-lg border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-xs text-[#111827] placeholder:text-[#9CA3AF] outline-none focus:border-[#8B5CF6]"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#ECEEF4] pt-5">
            <span className="text-xs font-medium text-[#6B7280]">
              Step 1 of {setupPath === 'solo' ? 2 : 4}
            </span>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="btn-claret inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
            >
              {setupPath === 'solo' ? 'Confirm Offer & Finish' : 'Continue'}{' '}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          SOLO STEP 2: CONFIRM WHAT YOU SELL + 1-LINE CUSTOMER WIN + LAUNCH
         ==================================================================== */}
      {setupPath === 'solo' && currentStep === 2 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <span className="eyebrow-rule text-[#12804A]">
            2. Proof &amp; Launch · Fast Solo Setup
          </span>
          <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#111827]">
            Confirm What You Sell &amp; Launch
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
            Your company context is ready. Optionally add 1 customer win to power real proof points, then jump straight into your first brief.
          </p>

          {/* Compact What-You-Sell Confirmation Card */}
          <div className="glass-inset mt-5 rounded-xl p-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Building2 className="h-4 w-4 text-[#7C3AED]" />
                <span className="font-display text-base font-bold text-[#111827]">
                  {profile.companyName || 'Your Company'}
                </span>
                {profile.website && (
                  <span className="rounded-md border border-[#ECEEF4] bg-white px-2 py-0.5 text-[11px] text-[#4B5563]">
                    {profile.website}
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-[#4B5563]">
                {profile.servicesProvided ||
                  profile.productSpec ||
                  'Add a short description of what you sell in Step 1 so briefs tailor your value proposition.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="btn-parchment compact-pill shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#111827] cursor-pointer"
            >
              Edit Offer
            </button>
          </div>

          {/* Issue #22: Prominent 1-Line Customer Win Quick-Add right before Launch */}
          {renderQuickCustomerWinCard()}

          {/* Launch Buttons */}
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => handleLaunchWorkspace('ae')}
              className="btn-claret min-w-0 rounded-xl p-4 text-left transition cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2 font-display text-base font-bold">
                <span>Launch Straight Into Your First Brief</span>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#C4B5FD]" />
              </div>
              <p className="mt-1 text-xs text-[#D1D5DB]">
                Open your Accounts portfolio &amp; build executive pre-call briefs right away.
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleLaunchWorkspace('sdr')}
              className="btn-parchment hover:border-[#8B5CF6]/50 min-w-0 rounded-xl p-4 text-left transition cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2 font-display text-base font-bold text-[#111827]">
                <span>Open Contacts &amp; Outreach (SDR)</span>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#7C3AED]" />
              </div>
              <p className="mt-1 text-xs text-[#4B5563]">
                Find named executives and draft personalized Act Now outreach.
              </p>
            </button>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#ECEEF4] pt-5">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
            <button
              type="button"
              onClick={() => handleSelectSetupPath('team')}
              className="text-xs font-semibold text-[#6D28D9] hover:underline cursor-pointer"
            >
              Need ICP, Framework &amp; VP Sales Team View? Switch to Full Team Setup →
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 2 (TEAM): TARGET ICP & ACCOUNTS
         ==================================================================== */}
      {setupPath === 'team' && currentStep === 2 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="eyebrow-rule">
                2. Target ICP &amp; Accounts · Regions, sectors, methodology &amp; account source
              </span>
              <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#111827]">
                Target ICP &amp; Accounts
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
                Choose your ideal regions, sectors, and methodology — then upload a target list or let Deep Search discover 10 live accounts.
              </p>
            </div>
            {aiDiscoverySelected ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#12804A]/25 bg-[#E7F8EE] px-3 py-1 text-xs font-semibold text-[#12804A]">
                <Sparkles className="h-3.5 w-3.5 text-[#19674B]" />
                AI 10-Account Discovery ON
              </span>
            ) : hasUploadedList ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-3 py-1 text-xs font-semibold text-[#6D28D9]">
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#7C3AED]" />
                {uploadedAccounts.length} Uploaded Accounts
              </span>
            ) : null}
          </div>

          <div className="mt-5 space-y-5">
            <div>
              <h3 className="eyebrow-rule mb-2.5">Qualification Framework (Live Setting)</h3>
              <div className="grid grid-cols-2 keep-2-col gap-2 lg:grid-cols-5">
                {(['MEDDPICC', 'BANT', 'SPICED', 'NONE', 'CUSTOM'] as FrameworkKey[]).map(
                  (fw, idx) => {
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
                            ? 'btn-claret border-[#8B5CF6]/60'
                            : 'border-[#ECEEF4] bg-white text-[#111827] hover:border-[#8B5CF6]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate font-display text-xs sm:text-sm font-bold">
                            {FRAMEWORK_LABELS[fw]}
                          </span>
                          {active && (
                            <CheckCircle2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-[#C4B5FD]" />
                          )}
                        </div>
                        <p
                          className={`mt-1 text-[11px] sm:text-xs leading-snug ${active ? 'text-[#A1A1AA]' : 'text-[#4B5563]'}`}
                        >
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
                  }
                )}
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
                          ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/20 shadow-xs'
                          : 'border-[#ECEEF4] bg-white text-[#4B5563] hover:border-[#8B5CF6]/45'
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
                          ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/20 shadow-xs'
                          : 'border-[#ECEEF4] bg-white text-[#4B5563] hover:border-[#8B5CF6]/45'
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
                          ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/20 shadow-xs'
                          : 'border-[#ECEEF4] bg-white text-[#4B5563] hover:border-[#8B5CF6]/45'
                      }`}
                    >
                      {role}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-5 md:grid-cols-3 border-t border-[#ECEEF4] pt-5">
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
                            ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/20'
                            : 'border-[#ECEEF4] bg-white text-[#4B5563] hover:border-[#8B5CF6]/45'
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
                          ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/20'
                          : 'border-[#ECEEF4] bg-white text-[#4B5563] hover:border-[#8B5CF6]/45'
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
                          ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/20'
                          : 'border-[#ECEEF4] bg-white text-[#4B5563] hover:border-[#8B5CF6]/45'
                      }`}
                    >
                      {gtm}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* ================================================================
                PROMINENT TARGET ACCOUNT LIST (CHOOSE ONE) CARD
               ================================================================ */}
            <div className="rounded-2xl border border-[#E5E7EB] bg-white/90 backdrop-blur-xl p-4 sm:p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="eyebrow-rule text-[#6D28D9]">Target Account List (Choose One)</span>
                  <h3 className="font-display mt-1 text-xl font-bold text-[#111827]">
                    How should WhyLine populate your Dashboard accounts?
                  </h3>
                </div>
                <span className="rounded-md border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2.5 py-1 text-[11px] font-semibold text-[#6D28D9]">
                  Replaces sample accounts on launch
                </span>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2">
                {/* Choice 1: Upload Account List */}
                <div
                  className={`rounded-xl border p-4 transition ${
                    hasUploadedList
                      ? 'border-[#8B5CF6] bg-white shadow-sm ring-2 ring-[#8B5CF6]/20'
                      : 'border-[#ECEEF4] bg-white/85'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                        Option 1 · Bring Your List
                      </span>
                      <div className="mt-0.5 flex items-center gap-1.5 font-display text-base font-bold text-[#111827]">
                        <FileSpreadsheet className="h-4 w-4 text-[#7C3AED]" />
                        Upload Account List (.csv or .txt)
                      </div>
                    </div>
                    {uploadedAccounts.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearUploadedAccounts}
                        className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-[#F8F9FC] px-2.5 py-1 text-[11px] font-semibold text-[#4B5563] hover:border-[#8C2434]/40 hover:text-[#8C2434] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" /> Clear
                      </button>
                    )}
                  </div>

                  <p className="mt-1.5 text-xs text-[#4B5563]">
                    Supports{' '}
                    <code className="rounded bg-[#F3EFFE] px-1 py-0.5 text-[11px] text-[#2A2724]">
                      Company Name, domain.com, Industry, Region
                    </code>{' '}
                    or one company name per line.
                  </p>

                  <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[#8B5CF6]/50 bg-[#F3EFFE]/75 px-4 py-3 text-xs font-semibold text-[#6D28D9] transition hover:border-[#8B5CF6] hover:bg-[#F3EFFE]">
                    <UploadCloud className="h-4 w-4 shrink-0 text-[#7C3AED]" />
                    <span className="truncate">
                      {accountListFileName
                        ? `Uploaded: ${accountListFileName} (${uploadedAccounts.length})`
                        : uploadedAccounts.length > 0
                          ? `Replace list (${uploadedAccounts.length} companies loaded)`
                          : 'Choose .csv or .txt account list'}
                    </span>
                    <input
                      ref={accountFileInputRef}
                      type="file"
                      accept=".csv,.txt,text/csv,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        void handleAccountListUpload(e.target.files?.[0]);
                      }}
                    />
                  </label>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={importingHubspot}
                      onClick={async () => {
                        setImportingHubspot(true);
                        setHubspotImportNote(null);
                        setAccountListError(null);
                        try {
                          const res = await fetchHubspotCompanies(connections);
                          if (res.mode !== 'live' || res.companies.length === 0) {
                            setHubspotImportNote(
                              res.note || 'Connect your HubSpot Private App token in Connections to import live companies.'
                            );
                            return;
                          }
                          const imported: UploadedAccountItem[] = res.companies.map((c) => ({
                            name: c.name,
                            domain: c.domain,
                            industry: c.industry || undefined,
                            region: c.region || undefined,
                          }));
                          setProfile((prev) => ({
                            ...prev,
                            uploadedAccounts: imported,
                            accountListFileName: `HubSpot CRM (${imported.length} companies)`,
                          }));
                          setHubspotImportNote(res.note);
                        } finally {
                          setImportingHubspot(false);
                        }
                      }}
                      className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-[#111827] hover:border-[#8B5CF6]/50 cursor-pointer disabled:opacity-60"
                    >
                      {importingHubspot ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6D28D9]" />
                      ) : (
                        <Globe className="h-3.5 w-3.5 text-[#6D28D9]" />
                      )}
                      <span>{importingHubspot ? 'Importing from HubSpot…' : 'Import from HubSpot CRM'}</span>
                    </button>
                  </div>

                  {hubspotImportNote && (
                    <p className="mt-2 text-[11px] font-medium text-[#4B5563]">
                      {hubspotImportNote}
                    </p>
                  )}

                  {accountListError && (
                    <p className="mt-2 text-[11px] font-semibold text-[#8C2434]">
                      {accountListError}
                    </p>
                  )}

                  {uploadedAccounts.length > 0 && (
                    <div className="mt-3 rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] p-2.5">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#6D28D9]">
                        <span>
                          Parsed {uploadedAccounts.length} target compan
                          {uploadedAccounts.length === 1 ? 'y' : 'ies'}
                          {uploadedAccounts.length > 10 ? ' (first 10 briefed on launch)' : ''}
                        </span>
                        {aiDiscoverySelected && (
                          <span className="text-[10px] text-[#6B7280]">Paused (AI Discovery ticked)</span>
                        )}
                      </div>
                      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                        {uploadedAccounts.map((acc) => (
                          <span
                            key={`${acc.name}-${acc.domain}`}
                            className="inline-flex items-center gap-1 rounded-md border border-[#ECEEF4] bg-white px-2 py-0.5 text-[11px] text-[#111827]"
                          >
                            <span className="font-semibold">{acc.name}</span>
                            {acc.domain && (
                              <span className="text-[10px] text-[#6B7280]">· {acc.domain}</span>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Choice 2: AI Discovery Checkbox */}
                <div
                  className={`rounded-xl border p-4 transition ${
                    aiDiscoverySelected
                      ? 'border-[#12804A]/50 bg-white shadow-sm ring-2 ring-[#12804A]/15'
                      : 'border-[#ECEEF4] bg-white/85'
                  }`}
                >
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#12804A]">
                    Option 2 · Deep Search Live Discovery
                  </span>

                  <label className="mt-2 flex cursor-pointer items-start gap-3 select-none">
                    <input
                      type="checkbox"
                      checked={aiDiscoverySelected}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setProfile((p) => ({
                          ...p,
                          skipAccountListForAiDiscovery: checked,
                        }));
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#C4B5FD] accent-[#111827] cursor-pointer"
                    />
                    <span className="text-sm font-bold leading-snug text-[#111827]">
                      We are not providing an account list (Demo / AI Discovery)
                    </span>
                  </label>

                  {aiDiscoverySelected ? (
                    <div className="glass-tint-sky mt-3 space-y-3 rounded-xl border border-[#12804A]/25 p-3.5">
                      <p className="text-xs leading-relaxed text-[#12804A]">
                        At the end of setup, WhyLine will use{' '}
                        <strong>Deep Search</strong> (verified public primary sources
                        only) to identify <strong>10 real target companies</strong> that fit your
                        services and build 10 tailored 60-Sec &amp; Extended sales briefs — only your Deep Search key is required.{' '}
                        Deep Analysis is optional (for post-meeting voice debriefs, EN/AR recaps &amp; reply verification).
                      </p>
                      <div className="border-t border-[#12804A]/20 pt-2.5">
                        <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#12804A]">
                          Live API Readiness
                        </div>
                        {renderApiReadinessPills()}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2.5 text-xs leading-relaxed text-[#4B5563]">
                      Tick this box if you don&apos;t have a CSV handy — WhyLine will automatically
                      discover <strong>10 real target companies</strong> matched to{' '}
                      <strong className="text-[#111827]">
                        {profile.companyName || 'your company'}
                      </strong>{' '}
                      and build full briefs using Deep Search.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#ECEEF4] pt-5">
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
              Continue <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 3 (TEAM): DISCOVERY (STEP 2 CHOICE REFLECTION + EXA DISCOVERY + OUTREACH)
         ==================================================================== */}
      {setupPath === 'team' && currentStep === 3 && (
        <div className="space-y-5">
          {/* Reflect Step 2 Account Source Choice */}
          {aiDiscoverySelected && (
            <div className="glass-tint-sky rounded-2xl border border-[#12804A]/25 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-[#12804A] px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-white">
                      <Sparkles className="h-3 w-3" /> Active Selection
                    </span>
                    <span className="text-xs font-bold text-[#12804A]">
                      AI 10-Company Discovery Selected (Deep Search · Primary Sources Only)
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#12804A]">
                    In Step 4, WhyLine will discover <strong>10 real target companies</strong> for{' '}
                    <strong>{profile.companyName || 'your company'}</strong> strictly from verified
                    Deep Search public sources, build 10 tailored 60-Sec &amp; Extended Brief v12 records, and load them onto
                    your Dashboard. Deep Analysis is optional for post-meeting voice debriefs, EN/AR recaps &amp; reply verification.
                  </p>
                  <div className="mt-2.5">{renderApiReadinessPills()}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="btn-parchment compact-pill shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#111827] cursor-pointer"
                >
                  Change in Step 2
                </button>
              </div>
            </div>
          )}

          {hasUploadedList && (
            <div className="rounded-2xl border border-[#8B5CF6]/40 bg-[#F3EFFE]/80 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-[#8B5CF6]/45 bg-[#111827] px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-[#C4B5FD]">
                      <FileSpreadsheet className="h-3 w-3" /> Uploaded List Ready
                    </span>
                    <span className="text-xs font-bold text-[#111827]">
                      {uploadedAccounts.length} Uploaded Target Account
                      {uploadedAccounts.length === 1 ? '' : 's'} Queued for Deep Search Briefs
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {uploadedAccounts.slice(0, 12).map((acc) => (
                      <span
                        key={`${acc.name}-${acc.domain}`}
                        className="inline-flex items-center gap-1 rounded-md border border-[#ECEEF4] bg-white px-2.5 py-0.5 text-[11px] text-[#111827]"
                      >
                        <span className="font-semibold">{acc.name}</span>
                        {acc.domain && (
                          <span className="text-[10px] text-[#6B7280]">· {acc.domain}</span>
                        )}
                      </span>
                    ))}
                    {uploadedAccounts.length > 12 && (
                      <span className="rounded-md border border-[#8B5CF6]/35 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#6D28D9]">
                        +{uploadedAccounts.length - 12} more
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="btn-parchment compact-pill rounded-lg px-3 py-1.5 text-xs font-semibold text-[#111827] cursor-pointer"
                  >
                    Edit in Step 2
                  </button>
                  <button
                    type="button"
                    onClick={handleClearUploadedAccounts}
                    className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#4B5563] hover:text-[#8C2434] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Clear
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="glass-card rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="eyebrow-rule">
                  3. Discovery · AI discovery &amp; outreach
                </span>
                <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#111827]">
                  Account Discovery
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
                  Find target companies via Deep Search — every brief, debrief, and recap stays tied to one company record.
                </p>
              </div>
            </div>

            {/* Seller-Domain Suggested Accounts via Exa */}
            <div className="glass-tint-indigo mt-5 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-1.5 font-display text-base font-bold text-[#111827]">
                    <Sparkles className="h-4 w-4 text-[#7C3AED]" />
                    Find target companies via Deep Search
                  </h3>
                  <p className="mt-0.5 text-xs text-[#4B5563]">
                    Uses <span className="font-semibold text-[#111827]">{profile.website}</span> + GCC ICP regions to discover high-fit enterprise accounts.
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
                  {hasExaKey
                    ? 'Discover Target Accounts (Deep Search)'
                    : 'Suggest Target Accounts (Deep Search)'}
                </button>
              </div>

              {suggestionError && (
                <div className="mt-3 rounded-xl border border-[#8B5CF6]/40 bg-[#F3EFFE] px-3.5 py-2.5 text-xs font-medium text-[#6D28D9]">
                  {suggestionError}
                </div>
              )}

              {suggestions.length > 0 && (
                <div className="mt-4 space-y-2.5">
                  <div className="text-[11px] font-semibold text-[#6D28D9]">
                    {suggestionMode === 'live_exa'
                      ? 'Live Deep Search domain discovery results:'
                      : 'Curated GCC suggestions (add Deep Search API key in header for live web results):'}
                  </div>
                  <div className="grid gap-2.5 md:grid-cols-3">
                    {suggestions.map((s) => (
                      <div
                        key={s.domain}
                        className="rounded-xl border border-[#ECEEF4] bg-white p-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-display text-sm font-bold text-[#111827]">
                              {s.name}
                            </div>
                            <div className="text-[11px] text-[#4B5563]">{s.domain}</div>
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
                                ? 'border border-[#12804A]/25 bg-[#E7F8EE] text-[#12804A]'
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
                        <p className="mt-2 text-xs leading-relaxed text-[#4B5563]">{s.reason}</p>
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
                <h3 className="flex items-center gap-2 font-display text-xl font-bold text-[#111827]">
                  <Users className="h-5 w-5 text-[#7C3AED]" />
                  SDR People Finder &amp; Contact Reveal
                </h3>
                <p className="mt-1 text-xs text-[#4B5563]">
                  Outreach contacts only — never added to Account Briefs. Direct email/phone reveal is opt-in and billed at cost.
                </p>
              </div>
              <Behaviour13Badge context="outreach" />
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="glass-inset rounded-xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#111827]">People Discovery</div>
                    <div className="text-xs text-[#4B5563]">
                      Included · Finds likely decision makers via public profiles
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setProfile((p) => ({ ...p, peopleFinderEnabled: !p.peopleFinderEnabled }))
                    }
                    className={`compact-pill rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      profile.peopleFinderEnabled
                        ? 'btn-sage'
                        : 'border border-[#ECEEF4] bg-[#ECEEF4] text-[#4B5563]'
                    }`}
                  >
                    {profile.peopleFinderEnabled ? 'Enabled' : 'Off'}
                  </button>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#4B5563]">
                  Ranks CISO/CIO/CFO candidates per account using persona title + company domain queries. Stored strictly in the isolated Outreach store.
                </p>
              </div>

              <div className="glass-inset rounded-xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#111827]">
                      Contact Enrichment Add-on
                    </div>
                    <div className="text-xs text-[#4B5563]">
                      Opt-in · Masked until reveal · Billed at cost
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setProfile((p) => ({
                        ...p,
                        contactEnrichmentEnabled: !p.contactEnrichmentEnabled,
                      }))
                    }
                    className={`compact-pill rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      profile.contactEnrichmentEnabled
                        ? 'btn-sage'
                        : 'border border-[#ECEEF4] bg-[#ECEEF4] text-[#4B5563]'
                    }`}
                  >
                    {profile.contactEnrichmentEnabled ? 'Opt-in ON' : 'Opt-in OFF'}
                  </button>
                </div>

                {profile.contactEnrichmentEnabled && (
                  <div className="mt-3 space-y-3 border-t border-[#ECEEF4] pt-3">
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
                              ? 'border-[#8B5CF6]/55 bg-[#F3EFFE] text-[#111827] ring-1 ring-[#8B5CF6]/20'
                              : 'border-[#ECEEF4] bg-white text-[#4B5563]'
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
                    <div className="rounded-xl border border-[#8B5CF6]/40 bg-[#F3EFFE] px-3 py-2 text-[11px] text-[#51228C]">
                      <strong className="text-[#111827]">Cost transparency:</strong> Estimated reveal rate is{' '}
                      <strong className="text-[#111827]">${profile.enrichmentUnitCostUsd.toFixed(2)}/contact</strong> via{' '}
                      {profile.enrichmentProvider}. Contacts stay masked (
                      <code className="font-mono">t***@domain</code>) until a rep clicks{' '}
                      <strong className="text-[#111827]">Reveal</strong>.
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-[#ECEEF4] pt-5">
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
                Continue <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          STEP 4 (TEAM): READY — LIVE 10-ACCOUNT DISCOVERY & WORKSPACE LAUNCH
         ==================================================================== */}
      {setupPath === 'team' && currentStep === 4 && (
        <div className="glass-card rounded-2xl p-5 sm:p-6">
          <span className="eyebrow-rule text-[#12804A]">
            4. Ready · Live account discovery &amp; workspace launch
          </span>
          <h2 className="font-display mt-1.5 text-3xl font-bold leading-tight text-[#111827]">
            Your Workspace is Ready
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[#4B5563]">
            {aiDiscoverySelected
              ? 'Generate 10 real target accounts & Deep Search Brief v12 packs for your company, or jump straight into any workspace below.'
              : hasUploadedList
                ? `Generate tailored Deep Search Brief v12 packs for your ${Math.min(uploadedAccounts.length, 10)} uploaded target accounts, or launch any role workspace below.`
                : 'Setup is complete. Launch any role workspace below or run AI 10-account discovery anytime.'}
          </p>

          {/* ================================================================
              FLAGSHIP DARK PIANO-LACQUER OBSIDIAN LIVE DISCOVERY STUDIO
             ================================================================ */}
          {aiDiscoverySelected || hasUploadedList ? (
            <div className="claret-velvet-hero relative mt-5 overflow-hidden rounded-2xl p-5 sm:p-6 text-[#F8F9FC]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-[#8B5CF6]/18 blur-3xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-8 bottom-0 h-36 w-48 rounded-full bg-[#19674B]/24 blur-3xl"
              />

              <div className="relative">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#C4B5FD]/45 bg-[#8B5CF6]/20 px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-[#C4B5FD]">
                        <Wand2 className="h-3 w-3" />
                        {aiDiscoverySelected
                          ? 'AI 10-Account Discovery Studio'
                          : 'Uploaded Account Brief Studio'}
                      </span>
                      <span className="rounded-md border border-[#52B788]/35 bg-[#19674B]/30 px-2 py-0.5 text-[10.5px] font-semibold text-[#A7E8C9]">
                        Verified Public Primary Sources Only
                      </span>
                    </div>
                    <h3 className="font-display mt-2.5 text-xl sm:text-2xl font-bold text-[#F8F9FC]">
                      {aiDiscoverySelected
                        ? `Discover 10 Target Accounts for ${profile.companyName || 'Your Company'}`
                        : `Generate Briefs for ${Math.min(uploadedAccounts.length, 10)} Uploaded Accounts`}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                      {aiDiscoverySelected
                        ? 'Runs Deep Search to find 10 real companies matching your services, builds 10 tailored 60-Sec & Extended Brief v12 packs in parallel batches of 2, and replaces the sample accounts on your Dashboard. Deep Analysis is optional (for post-meeting voice debriefs, EN/AR recaps & reply verification).'
                        : 'Researches each uploaded company via Deep Search in parallel batches of 2 to build 60-Sec & Extended Brief v12 packs, then replaces the sample accounts on your Dashboard. Deep Analysis is optional (for post-meeting voice debriefs, EN/AR recaps & reply verification).'}
                    </p>
                  </div>
                  <div className="shrink-0">{renderApiReadinessPills(true)}</div>
                </div>

                {/* Flagship 18K Gold Primary Action Button (Idle / Error) */}
                {!isGenerating && genState.status !== 'done' && (
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        void handleRunLiveAccountGeneration(false);
                      }}
                      className="btn-champagne inline-flex items-center gap-2 rounded-xl px-5 py-3 text-xs sm:text-sm font-bold shadow-sm cursor-pointer"
                    >
                      <Sparkles className="h-4 w-4" />
                      {aiDiscoverySelected
                        ? 'Generate 10 Target Accounts & Briefs (Deep Search)'
                        : `Generate Briefs for ${Math.min(uploadedAccounts.length, 10)} Uploaded Accounts`}
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                )}

                {/* Live Progress & Streaming Chips (Animated Gold-to-Emerald Bar) */}
                {(isGenerating || genState.status === 'done') && (
                  <div className="mt-4 rounded-xl border border-[#8B5CF6]/30 bg-[#191626]/85 p-4 space-y-3 backdrop-blur-md">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {genState.status === 'done' ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#6ED4A6]" />
                        ) : (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#C4B5FD]" />
                        )}
                        <span className="text-xs sm:text-sm font-bold text-[#F8F9FC]">
                          {genState.phaseLabel}
                        </span>
                      </div>
                      <span className="rounded-md border border-[#C4B5FD]/40 bg-[#8B5CF6]/20 px-2 py-0.5 text-[11px] font-bold text-[#C4B5FD] tabular-nums">
                        {progressPct}%
                      </span>
                    </div>

                    {/* Animated Gold / Emerald Progress Track */}
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          genState.status === 'done'
                            ? 'bg-[#12804A]'
                            : 'animate-pulse bg-[#7C3AED]'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    <p className="text-xs text-[#A1A1AA]">{genState.currentStepDetail}</p>

                    {genState.discoveryNote && (
                      <div className="rounded-lg border border-[#52B788]/30 bg-[#19674B]/25 px-3 py-1.5 text-[11px] font-medium text-[#A7E8C9]">
                        {genState.discoveryNote}
                      </div>
                    )}

                    {genState.completedAccounts.length > 0 && (
                      <div className="pt-1">
                        <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#C4B5FD]">
                          Completed Accounts ({genState.completedAccounts.length} /{' '}
                          {genState.totalCount})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {genState.completedAccounts.map((acc) => (
                            <span
                              key={acc.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#52B788]/35 bg-[#19674B]/30 px-2.5 py-1 text-[11px] font-semibold text-[#F8F9FC]"
                            >
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-[#6ED4A6]" />
                              <span>{acc.name}</span>
                              <span className="text-[10px] font-normal text-[#A7E8C9]">
                                ({acc.mode === 'live' ? 'Deep Search' : 'Brief Ready'})
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Error State (Dark Muted Venetian Crimson) */}
                {genState.status === 'error' && genState.errorMessage && (
                  <div className="mt-4 rounded-xl border border-[#E08A98]/35 bg-[#8C2434]/35 p-4 backdrop-blur-md">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F2A7B3]" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[#F8F9FC]">
                          Live Account Discovery Error
                        </p>
                        <p className="mt-1 text-xs text-[#FCECEE]">{genState.errorMessage}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void handleRunLiveAccountGeneration(false);
                            }}
                            className="btn-champagne inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                          >
                            <RefreshCw className="h-3.5 w-3.5" /> Retry
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-4 py-3">
              <div className="text-xs text-[#4B5563]">
                <strong className="text-[#111827]">Want 10 fresh target accounts?</strong> Enable
                Deep Search 10-company discovery or upload a CSV in Step 2.
              </div>
              <button
                type="button"
                onClick={() => {
                  setProfile((p) => ({ ...p, skipAccountListForAiDiscovery: true }));
                }}
                className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#111827] hover:text-[#6D28D9] cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#7C3AED]" />
                Enable 10-Account AI Discovery
              </button>
            </div>
          )}

          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div className="glass-inset rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#6B7280]">
                <Building2 className="h-4 w-4 text-[#7C3AED]" /> Seller Profile
              </div>
              <p className="font-display text-base font-bold text-[#111827]">
                {profile.companyName}
              </p>
              {profile.servicesProvided && (
                <p className="text-xs leading-relaxed text-[#2A2724]">
                  <span className="font-semibold text-[#6D28D9]">Core services:</span>{' '}
                  {profile.servicesProvided}
                </p>
              )}
              {profile.additionalServices && (
                <p className="text-xs leading-relaxed text-[#4B5563]">
                  <span className="font-semibold text-[#2A2724]">Additional:</span>{' '}
                  {profile.additionalServices}
                </p>
              )}
              {!profile.servicesProvided && (
                <p className="text-xs leading-relaxed text-[#4B5563]">{profile.productSpec}</p>
              )}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {profile.icpRegions.map((r) => (
                  <span
                    key={r}
                    className="rounded-md bg-[#F3EFFE] border border-[#8B5CF6]/40 px-2.5 py-0.5 text-[11px] font-semibold text-[#6D28D9]"
                  >
                    {r}
                  </span>
                ))}
              </div>
            </div>

            <div className="glass-tint-sky rounded-xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#12804A]">
                <Layers className="h-4 w-4 text-[#19674B]" /> Active Rules &amp; Guardrails
              </div>
              <ul className="space-y-1.5 text-xs text-[#191626]">
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#19674B]" />
                  <span>
                    Framework view: <strong>{FRAMEWORK_LABELS[profile.framework]}</strong>{' '}
                    (MEDDPICC stored underneath)
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#19674B]" />
                  <span>
                    Account source:{' '}
                    <strong>
                      {aiDiscoverySelected
                        ? 'AI 10-Company Discovery (Deep Search · Primary Sources Only)'
                        : hasUploadedList
                          ? `${uploadedAccounts.length} Uploaded Target Accounts`
                          : `${accountCount} Workspace Accounts`}
                    </strong>
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#19674B]" />
                  <span>
                    Outreach privacy active: SDR contacts stay strictly separate from Account Briefs
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#19674B]" />
                  <span>
                    Evidence policy: Verified public primary sources only
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#19674B]" />
                  <span>
                    Team Leader view:{' '}
                    <strong>Enabled</strong> (VP Sales / Manager pipeline &amp; deal evidence visible)
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#19674B]" />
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

          {/* Issue #22: Prominent 1-Line Customer Win Quick-Add right before Launch */}
          {renderQuickCustomerWinCard()}

          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {(
              [
                {
                  role: 'leader',
                  title: 'Sales Manager (Team)',
                  desc: 'Team pipeline, verified evidence & overdue debriefs',
                  primary: !aiDiscoverySelected && !hasUploadedList,
                },
                {
                  role: 'ae',
                  title: 'Accounts (AE / BD)',
                  desc: 'Target accounts, deep briefs & Act Now outreach',
                  primary: false,
                },
                {
                  role: 'sdr',
                  title: 'Contacts (SDR)',
                  desc: 'Verified decision makers & outreach triggers',
                  primary: false,
                },
              ] as const
            ).map((btn) => (
              <button
                key={btn.role}
                type="button"
                disabled={isGenerating}
                onClick={() => handleLaunchWorkspace(btn.role)}
                className={`min-w-0 rounded-xl p-3 sm:p-4 text-left transition cursor-pointer disabled:opacity-50 ${
                  btn.primary ? 'btn-claret' : 'btn-parchment hover:border-[#8B5CF6]/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1 font-display text-sm sm:text-base font-bold">
                  <span className="truncate">{btn.title}</span>
                  <ArrowRight
                    className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 ${btn.primary ? 'text-[#C4B5FD]' : 'text-[#7C3AED]'}`}
                  />
                </div>
                <p
                  className={`mt-1 text-[11px] sm:text-xs leading-snug ${btn.primary ? 'text-[#A1A1AA]' : 'text-[#4B5563]'}`}
                >
                  {btn.desc}
                </p>
              </button>
            ))}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[#ECEEF4] pt-5">
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => setStep(3)}
              className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => handleLaunchWorkspace('leader')}
              className="btn-sage inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              Launch Team View <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
