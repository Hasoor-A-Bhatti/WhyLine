// ============================================================================
// WhyLine Frontend Live API Client
// Connects UI components to `/api/whyline/*` Vite server middleware endpoints
// with 100% typed contracts and deterministic client-side fallbacks.
// ============================================================================

import {
  AccountFastFacts,
  AccountRecord,
  BriefV12,
  DebriefExtractedItem,
  DebriefRecord,
  EnrichmentProvider,
  MeddpiccLetter,
  MeetingSlidesDeck,
  OutreachProspect,
  QualificationStatus,
  RecapAndReplyRecord,
  RecapPoint,
  ReplyPointAssessment,
  SellerProfile,
  SignalItem,
} from '../types/whyline';
import { getStoredExaKey, searchPublicSignals, setStoredExaKey } from './exaService';
import { buildBriefFromPublicSignals } from './dealIntelligence/briefBuilder';
import {
  applyShortenedFieldsToDeck,
  buildMeetingSlidesDraft,
  buildSellerBlockedTerms,
  extractShortenableDraftFields,
} from './meetingSlidesEngine';
import { getAccountDoNotRaiseItems } from '../utils/doNotRaise';

export interface ApiConnectionsConfig {
  exaApiKey: string;
  salesmotionApiKey?: string;
  llmProvider: 'gemini' | 'anthropic' | 'openai';
  llmApiKey: string;
  sttProvider: 'elevenlabs' | 'openai' | 'gemini';
  sttApiKey: string;
  hubspotToken: string;
  enrichmentProvider: 'lusha' | 'apollo';
  enrichmentApiKey: string;
}

const CONNECTIONS_STORAGE_KEY = 'whyline_api_connections_v1';

export interface ServerKeyStatus {
  exa: boolean;
  salesmotion: boolean;
  llm: boolean;
  stt: boolean;
  enrichment: boolean;
  loaded: boolean;
}

let cachedServerKeys: ServerKeyStatus = {
  exa: true,
  salesmotion: true,
  llm: true,
  stt: true,
  enrichment: false,
  loaded: false,
};

export function getServerKeyStatus(): ServerKeyStatus {
  return cachedServerKeys;
}

export function hasLiveEnrichment(cfg: ApiConnectionsConfig): boolean {
  return Boolean(cfg.enrichmentApiKey?.trim() || cachedServerKeys.enrichment);
}

export async function fetchServerKeyStatus(): Promise<ServerKeyStatus> {
  try {
    const res = await fetch('/api/whyline/health', {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.ok) {
      const json = (await res.json()) as {
        serverKeys?: { exa?: boolean; salesmotion?: boolean; llm?: boolean; stt?: boolean; enrichment?: boolean };
      };
      if (json?.serverKeys) {
        cachedServerKeys = {
          exa: Boolean(json.serverKeys.exa),
          salesmotion: Boolean(json.serverKeys.salesmotion),
          llm: Boolean(json.serverKeys.llm),
          stt: Boolean(json.serverKeys.stt),
          enrichment: Boolean(json.serverKeys.enrichment),
          loaded: true,
        };
        return cachedServerKeys;
      }
    }
  } catch {
    // Keep optimistic server-managed defaults if health check is temporarily unreachable
  }
  return cachedServerKeys;
}

const DEFAULT_CONFIG: ApiConnectionsConfig = {
  exaApiKey: '',
  salesmotionApiKey: '',
  llmProvider: 'gemini',
  llmApiKey: '',
  sttProvider: 'gemini',
  sttApiKey: '',
  hubspotToken: '',
  enrichmentProvider: 'lusha',
  enrichmentApiKey: '',
};

export function getStoredConnections(): ApiConnectionsConfig {
  let stored: Partial<ApiConnectionsConfig> = {};
  try {
    const raw = localStorage.getItem(CONNECTIONS_STORAGE_KEY);
    if (raw) {
      stored = JSON.parse(raw) as Partial<ApiConnectionsConfig>;
    }
  } catch {
    // ignore storage errors
  }

  const syncedExaKey = getStoredExaKey() || (stored.exaApiKey || '').trim();

  const llmProvider: ApiConnectionsConfig['llmProvider'] =
    stored.llmProvider === 'anthropic' || stored.llmProvider === 'openai' || stored.llmProvider === 'gemini'
      ? stored.llmProvider
      : DEFAULT_CONFIG.llmProvider;

  const storedSttKey = (stored.sttApiKey || '').trim();
  const sttProvider: ApiConnectionsConfig['sttProvider'] =
    !storedSttKey && llmProvider === 'gemini'
      ? 'gemini'
      : stored.sttProvider === 'openai' || stored.sttProvider === 'gemini' || stored.sttProvider === 'elevenlabs'
        ? stored.sttProvider
        : DEFAULT_CONFIG.sttProvider;

  const enrichmentProvider: ApiConnectionsConfig['enrichmentProvider'] =
    stored.enrichmentProvider === 'apollo' || stored.enrichmentProvider === 'lusha'
      ? stored.enrichmentProvider
      : DEFAULT_CONFIG.enrichmentProvider;

  return {
    exaApiKey: syncedExaKey,
    salesmotionApiKey: (stored.salesmotionApiKey || '').trim(),
    llmProvider,
    llmApiKey: (stored.llmApiKey || '').trim(),
    sttProvider,
    sttApiKey: storedSttKey,
    hubspotToken: (stored.hubspotToken || '').trim(),
    enrichmentProvider,
    enrichmentApiKey: (stored.enrichmentApiKey || '').trim(),
  };
}

export function saveStoredConnections(cfg: ApiConnectionsConfig): void {
  const clean: ApiConnectionsConfig = {
    exaApiKey: cfg.exaApiKey.trim(),
    salesmotionApiKey: (cfg.salesmotionApiKey || '').trim(),
    llmProvider: cfg.llmProvider,
    llmApiKey: cfg.llmApiKey.trim(),
    sttProvider: cfg.sttProvider,
    sttApiKey: cfg.sttApiKey.trim(),
    hubspotToken: cfg.hubspotToken.trim(),
    enrichmentProvider: cfg.enrichmentProvider,
    enrichmentApiKey: cfg.enrichmentApiKey.trim(),
  };

  setStoredExaKey(clean.exaApiKey);

  try {
    localStorage.setItem(CONNECTIONS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
}

export function hasLiveExa(cfg: ApiConnectionsConfig): boolean {
  return Boolean(cfg.exaApiKey.trim()) || cachedServerKeys.exa;
}

export function hasLiveSalesmotion(cfg: ApiConnectionsConfig): boolean {
  return Boolean((cfg.salesmotionApiKey || '').trim()) || cachedServerKeys.salesmotion;
}

export function hasLiveLlm(cfg: ApiConnectionsConfig): boolean {
  return Boolean(cfg.llmApiKey.trim()) || cachedServerKeys.llm;
}

export function hasLiveHubspot(_cfg: ApiConnectionsConfig): boolean {
  return false;
}

export function hasLiveStt(cfg: ApiConnectionsConfig): boolean {
  if (cfg.sttApiKey.trim()) return true;
  if (cfg.sttProvider === 'gemini' && cfg.llmProvider === 'gemini' && cfg.llmApiKey.trim()) return true;
  if (cfg.sttProvider === 'openai' && cfg.llmProvider === 'openai' && cfg.llmApiKey.trim()) return true;
  return cachedServerKeys.stt;
}

export function countConnectedServices(cfg: ApiConnectionsConfig): number {
  let count = 0;
  if (cfg.exaApiKey.trim()) count += 1;
  if (hasLiveLlm(cfg)) count += 1;
  if (hasLiveStt(cfg)) count += 1;
  if (cfg.enrichmentApiKey.trim()) count += 1;
  return count;
}

function buildApiHeaders(cfg: ApiConnectionsConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-llm-provider': cfg.llmProvider,
    'x-stt-provider': cfg.sttProvider,
    'x-enrichment-provider': cfg.enrichmentProvider,
  };
  if (cfg.exaApiKey.trim()) headers['x-exa-key'] = cfg.exaApiKey.trim();
  if ((cfg.salesmotionApiKey || '').trim()) {
    headers['x-salesmotion-key'] = (cfg.salesmotionApiKey || '').trim();
  }
  if (cfg.llmApiKey.trim()) headers['x-llm-key'] = cfg.llmApiKey.trim();
  if (cfg.sttApiKey.trim()) headers['x-stt-key'] = cfg.sttApiKey.trim();
  if (cfg.hubspotToken.trim()) headers['x-hubspot-token'] = cfg.hubspotToken.trim();
  if (cfg.enrichmentApiKey.trim()) headers['x-enrichment-key'] = cfg.enrichmentApiKey.trim();
  return headers;
}

const API_DIAGNOSTICS_STORAGE_KEY = 'whyline_api_diagnostics_v1';

export interface ApiDiagnosticEntry {
  id: string;
  endpoint: string;
  message: string;
  timestamp: string;
}

export function loadApiDiagnostics(): ApiDiagnosticEntry[] {
  try {
    const raw = localStorage.getItem(API_DIAGNOSTICS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ApiDiagnosticEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function recordApiDiagnostic(endpoint: string, message: string): void {
  const clean = message.trim();
  if (!clean) return;
  try {
    const existing = loadApiDiagnostics();
    const next: ApiDiagnosticEntry[] = [
      {
        id: `diag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        endpoint,
        message: clean.slice(0, 260),
        timestamp: new Date().toISOString(),
      },
      ...existing.filter((e) => e.message !== clean.slice(0, 260)),
    ].slice(0, 6);
    localStorage.setItem(API_DIAGNOSTICS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function clearApiDiagnostics(): void {
  try {
    localStorage.removeItem(API_DIAGNOSTICS_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function postWhylineApi<T>(
  path: string,
  cfg: ApiConnectionsConfig,
  body: Record<string, unknown>
): Promise<T> {
  const res = await fetch(`/api/whyline${path}`, {
    method: 'POST',
    headers: buildApiHeaders(cfg),
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    const diagMsg = `API ${path} (${res.status}): ${errText.slice(0, 180)}`;
    recordApiDiagnostic(path, diagMsg);
    throw new Error('Unable to complete request right now. Please try again.');
  }

  const data = (await res.json()) as T & { apiDiagnostic?: string };
  if (data && typeof data.apiDiagnostic === 'string' && data.apiDiagnostic.trim()) {
    recordApiDiagnostic(path, data.apiDiagnostic);
  }
  return data;
}

// ============================================================================
// Workspace CRM Sync Operations
// ============================================================================

export async function testHubspotConnection(
  cfg: ApiConnectionsConfig
): Promise<{ ok: boolean; msg: string }> {
  try {
    return await postWhylineApi<{ ok: boolean; msg: string }>('/hubspot/test', cfg, {});
  } catch (err) {
    return {
      ok: false,
      msg: `Could not reach HubSpot check: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

export async function fetchHubspotCompanies(
  cfg: ApiConnectionsConfig
): Promise<{
  mode: 'live' | 'fallback';
  companies: Array<{
    hubspotCompanyId: string;
    name: string;
    domain: string;
    industry: string;
    city: string;
    region: string;
  }>;
  note: string;
}> {
  try {
    return await postWhylineApi('/hubspot/companies', cfg, {});
  } catch (err) {
    return {
      mode: 'fallback',
      companies: [],
      note: `Could not fetch HubSpot companies: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

export async function syncCrmWriteBack(
  cfg: ApiConnectionsConfig,
  payload: {
    hubspotCompanyId: string;
    hubspotDealId: string | null;
    fields: Array<{
      hubspotProperty: string;
      value: string;
      ownerType: 'WhyLine-owned' | 'Activity Note';
    }>;
  }
): Promise<{ mode: 'live' | 'fallback'; syncedAt: string; note: string }> {
  try {
    return await postWhylineApi('/hubspot/sync', cfg, payload);
  } catch (err) {
    return {
      mode: 'fallback',
      syncedAt: new Date().toISOString(),
      note: `HubSpot sync failed: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

export const syncHubspotWriteBack = syncCrmWriteBack;

// ============================================================================
// Live AI Pipeline Operations (Zero-Grounding Gemini + Exa.ai)
// ============================================================================

export interface DiscoveredAccountCandidate {
  name: string;
  domain: string;
  industry: string;
  region: string;
  hqCity: string;
  meetingPersona: string;
  timingVerdict:
    | 'Approach now: sit alongside'
    | 'Approach now: replace'
    | 'Approach now: tender open'
    | 'Watch';
  actByLine: string;
  whyTheyFit: string;
  installedBase: string[];
  sourceUrls: string[];
  signals: SignalItem[];
}

export interface DiscoverAccountsSellerInput {
  companyName: string;
  website?: string;
  servicesProvided?: string;
  additionalServices?: string;
  productSpec?: string;
  competitors?: string[];
  icpIndustries?: string[];
  icpRegions?: string[];
  icpRoles?: string[];
  icpSizes?: string[];
}

export interface DiscoverAccountsResponse {
  mode: 'live' | 'exa_only' | 'fallback';
  groundingDisabled: boolean;
  exaResultsAnalyzed: number;
  queriesUsed: string[];
  accounts: DiscoveredAccountCandidate[];
  note: string;
}

function buildClientFallbackDiscoveredAccounts(
  sellerProfile: DiscoverAccountsSellerInput,
  count = 10
): DiscoveredAccountCandidate[] {
  const sellerName = (sellerProfile.companyName || 'Your Company').trim() || 'Your Company';
  const services = (
    sellerProfile.servicesProvided ||
    sellerProfile.productSpec ||
    'enterprise solutions'
  ).trim();
  const regions =
    sellerProfile.icpRegions && sellerProfile.icpRegions.length > 0
      ? sellerProfile.icpRegions
      : ['UAE', 'Saudi Arabia (KSA)', 'Qatar'];
  const industries =
    sellerProfile.icpIndustries && sellerProfile.icpIndustries.length > 0
      ? sellerProfile.icpIndustries
      : ['Financial Services', 'Energy & Utilities', 'Logistics & Ports', 'Healthcare', 'Telecoms'];
  const roles =
    sellerProfile.icpRoles && sellerProfile.icpRoles.length > 0
      ? sellerProfile.icpRoles
      : ['Chief Information Officer', 'VP Operations', 'Chief Digital Officer'];

  const sampleNames = [
    'Al Noor Holdings',
    'Gulf Horizon Group',
    'Crescent Peak Industries',
    'Meridian Capital Partners',
    'Atlas Bay Logistics',
    'Sovereign Grid Energy',
    'Falcon Crest Telecom',
    'Oasis Care Health Systems',
    'Dune Line Infrastructure',
    'Red Sea Commercial Bank',
  ];

  const verdicts: DiscoveredAccountCandidate['timingVerdict'][] = [
    'Approach now: sit alongside',
    'Approach now: tender open',
    'Approach now: sit alongside',
    'Approach now: replace',
    'Approach now: sit alongside',
    'Approach now: tender open',
    'Approach now: sit alongside',
    'Watch',
    'Approach now: replace',
    'Approach now: sit alongside',
  ];

  const today = new Date().toISOString().slice(0, 10);
  const targetCount = Math.max(1, Math.min(20, count));

  return Array.from({ length: targetCount }, (_, idx) => {
    const name = sampleNames[idx % sampleNames.length] + (idx >= sampleNames.length ? ` ${idx + 1}` : '');
    const domain = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.com`;
    const region = regions[idx % regions.length];
    const industry = industries[idx % industries.length];
    const meetingPersona = roles[idx % roles.length];
    const hqCity = /saudi|ksa|riyadh/i.test(region)
      ? 'Riyadh'
      : /qatar|doha/i.test(region)
        ? 'Doha'
        : 'Dubai';

    return {
      name,
      domain,
      industry,
      region,
      hqCity,
      meetingPersona,
      timingVerdict: verdicts[idx % verdicts.length],
      actByLine: 'Baseline ICP match — refresh for live public triggers',
      whyTheyFit: `Sample ${industry} target in ${region} tailored to ${sellerName}'s offering (${services.slice(0, 100)}).`,
      installedBase: [],
      sourceUrls: [],
      signals: [
        {
          id: `fb-client-disc-${Date.now()}-${idx}`,
          title: `Preview ICP fit hypothesis for ${name}`,
          summary: 'Using cached/baseline account profile while live discovery reconnects.',
          label: 'Hypothesis',
          sourceName: 'WhyLine ICP Preview',
          sourceType: 'Industry data',
          sourceUrl: '',
          publishedDate: today,
          doNotMention: false,
          origin: 'seller_note',
        },
      ],
    };
  });
}

export async function discoverTargetAccountsLive(
  connections: ApiConnectionsConfig,
  payload: { sellerProfile: DiscoverAccountsSellerInput; count?: number }
): Promise<DiscoverAccountsResponse> {
  const count = payload.count ?? 10;
  try {
    const res = await postWhylineApi<DiscoverAccountsResponse>(
      '/discover-accounts',
      connections,
      { sellerProfile: payload.sellerProfile, count } as unknown as Record<string, unknown>
    );
    if (res && Array.isArray(res.accounts)) {
      return {
        ...res,
        groundingDisabled: res.groundingDisabled ?? true,
        exaResultsAnalyzed: res.exaResultsAnalyzed ?? 0,
        queriesUsed: Array.isArray(res.queriesUsed) ? res.queriesUsed : [],
      };
    }
  } catch (err) {
    return {
      mode: 'fallback',
      groundingDisabled: true,
      exaResultsAnalyzed: 0,
      queriesUsed: [],
      accounts: buildClientFallbackDiscoveredAccounts(payload.sellerProfile, count),
      note: `Could not reach discovery API (${err instanceof Error ? err.message : 'network error'}) — showing tailored preview accounts.`,
    };
  }

  return {
    mode: 'fallback',
    groundingDisabled: true,
    exaResultsAnalyzed: 0,
    queriesUsed: [],
    accounts: buildClientFallbackDiscoveredAccounts(payload.sellerProfile, count),
    note: 'Discovery API returned an unexpected payload — showing tailored preview accounts.',
  };
}

export type BriefPipelineStage =
  | 'research'
  | 'spine'
  | 'dossier'
  | 'strategy'
  | 'audit'
  | 'synthesis';

export interface BriefProgressMeta {
  step: number;
  totalSteps: number;
  percent: number;
  title: string;
  detail: string;
}

type ResearchApiResponse = {
  mode: 'live' | 'fallback';
  researchMode?: 'deep' | 'deep-lite' | 'auto' | 'fallback';
  signals?: SignalItem[];
  synthesizedOverview?: string;
  accountIntelligenceDossier?: string;
  adjacentRolesFromHiring?: string[];
  accountProfileEnrichment?: Record<string, unknown>;
  structuredBriefOutput?: Record<string, string>;
  outputGrounding?: unknown;
};

type BriefStagePartialResponse = {
  mode: 'live' | 'fallback';
  briefStage?: string;
  partialDraft?: Record<string, unknown>;
  verifiedFactSpine?: Record<string, unknown>;
  exaSourceCount?: number;
  exaResearchMode?: 'deep' | 'deep-lite' | 'auto' | 'fallback';
  sourceCount?: number;
  apiDiagnostic?: string;
};

type BriefFinalResponse = {
  mode: 'live' | 'fallback';
  groundingDisabled?: boolean;
  exaSourceCount?: number;
  exaResearchMode?: 'deep' | 'deep-lite' | 'auto' | 'fallback';
  signals: SignalItem[];
  brief: BriefV12;
  auditFixesApplied?: string[];
  note: string;
  apiDiagnostic?: string;
};

function mergeDeduplicatedSignals(primary: SignalItem[], secondary: SignalItem[]): SignalItem[] {
  const seen = new Set<string>();
  const out: SignalItem[] = [];
  const normalizeKey = (s: SignalItem): string =>
    (s.sourceUrl || s.title || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, '')
      .replace(/\/+$/, '');

  // Interleave people/relationship & company/financial tracks so neither crowds the other out
  const maxLen = Math.max(primary.length, secondary.length);
  for (let i = 0; i < maxLen; i += 1) {
    for (const candidate of [secondary[i], primary[i]]) {
      if (!candidate || !candidate.title) continue;
      const key = normalizeKey(candidate);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(candidate);
    }
  }
  return out;
}

export async function generateLiveBriefV12(
  cfg: ApiConnectionsConfig,
  input: {
    account: AccountRecord;
    sellerProfile: SellerProfile;
    researchDepth?: 'deep' | 'deep-lite';
    requireFullDeep?: boolean;
    onProgress?: (
      stage: BriefPipelineStage,
      detail: string,
      meta?: BriefProgressMeta
    ) => void;
  }
): Promise<{
  mode: 'live' | 'fallback';
  groundingDisabled: boolean;
  exaSourceCount: number;
  exaResearchMode?: 'deep' | 'deep-lite' | 'auto' | 'fallback';
  signals: SignalItem[];
  brief: BriefV12;
  auditFixesApplied?: string[];
  note: string;
}> {
  const { onProgress, requireFullDeep = false, ...rawPayload } = input;
  const requestPayload = {
    ...rawPayload,
    researchDepth: rawPayload.researchDepth || 'deep',
  };
  let preFetchedSignals: SignalItem[] | undefined;

  const emitProgress = (
    stage: BriefPipelineStage,
    step: number,
    percent: number,
    title: string,
    detail: string
  ) => {
    onProgress?.(stage, detail, {
      step,
      totalSteps: 5,
      percent,
      title,
      detail,
    });
  };

  try {
    // =========================================================================
    // 5-STAGE PIPELINE (each HTTP call gets its own fresh 60s Vercel budget!):
    //   Stage 1 (1A + 1B parallel): Company/Financials/Tech + People/Quotes/Relationship
    //   Stage 2: Verified Fact Spine + 60-Sec Overview + Sections 01–02
    //   Stages 3 & 4 (parallel, anchored to Fact Spine):
    //     Stage 3: Person Dossier, 12-Month Timeline, Five Answers & Tech Estate (03–05)
    //     Stage 4: POV, Goal-to-Pitch Map, Buying Committee & ALL 8 MEDDPICC (06–08)
    //   Stage 5: Dedicated Source Accuracy Audit, Cross-Check & Finalize
    // =========================================================================
    let preFetchedOverview: string | undefined;
    let preFetchedAccountDossier: string | undefined;
    let preFetchedAdjacentRoles: string[] | undefined;
    let preFetchedAccountProfile: Record<string, unknown> | undefined;
    let preFetchedResearchMode: 'deep' | 'deep-lite' | 'auto' | 'fallback' | undefined;
    let preFetchedStructuredBrief: Record<string, string> | undefined;
    let preFetchedGrounding: unknown;

    emitProgress(
      'research',
      1,
      12,
      'Stage 1 of 5 · Deep Primary-Source Research',
      `Scanning primary filings, financials, tech estate, executive bios, verbatim quotes & partner signals for ${input.account.name}...`
    );

    const runResearchTrack = async (
      track: 'company' | 'people'
    ): Promise<ResearchApiResponse | null> => {
      const body = {
        ...requestPayload,
        researchTrack: track,
      } as unknown as Record<string, unknown>;
      try {
        return await postWhylineApi<ResearchApiResponse>('/research', cfg, body);
      } catch {
        try {
          return await postWhylineApi<ResearchApiResponse>('/research', cfg, body);
        } catch {
          return null;
        }
      }
    };

    let completedTracks = 0;
    const [companyRes, peopleRes] = await Promise.all([
      runResearchTrack('company').then((res) => {
        completedTracks += 1;
        if (completedTracks === 1) {
          emitProgress(
            'research',
            1,
            24,
            'Stage 1 of 5 · Deep Primary-Source Research',
            `Financials, filings & tech sources retrieved (${res?.signals?.length || 0} sources) — finishing executive bios, quotes & partner checks...`
          );
        }
        return res;
      }),
      runResearchTrack('people').then((res) => {
        completedTracks += 1;
        if (completedTracks === 1) {
          emitProgress(
            'research',
            1,
            24,
            'Stage 1 of 5 · Deep Primary-Source Research',
            `Executive leadership, quotes & relationship sources retrieved (${res?.signals?.length || 0} sources) — finishing financials & tech filings...`
          );
        }
        return res;
      }),
    ]);

    const companySignals = Array.isArray(companyRes?.signals) ? companyRes!.signals! : [];
    const peopleSignals = Array.isArray(peopleRes?.signals) ? peopleRes!.signals! : [];
    const mergedStage1Signals = mergeDeduplicatedSignals(companySignals, peopleSignals);
    if (mergedStage1Signals.length > 0) {
      preFetchedSignals = mergedStage1Signals;
    }

    const overviewParts: string[] = [];
    if (companyRes?.synthesizedOverview?.trim()) {
      overviewParts.push(`[COMPANY, FINANCIALS & TECH RESEARCH]\n${companyRes.synthesizedOverview.trim()}`);
    }
    if (peopleRes?.synthesizedOverview?.trim()) {
      overviewParts.push(`[LEADERSHIP, QUOTES & RELATIONSHIP RESEARCH]\n${peopleRes.synthesizedOverview.trim()}`);
    }
    if (overviewParts.length > 0) {
      preFetchedOverview = overviewParts.join('\n\n').slice(0, 4800);
    }
    if (companyRes?.accountIntelligenceDossier) {
      preFetchedAccountDossier = companyRes.accountIntelligenceDossier;
    }
    if (Array.isArray(companyRes?.adjacentRolesFromHiring) && companyRes!.adjacentRolesFromHiring!.length > 0) {
      preFetchedAdjacentRoles = companyRes!.adjacentRolesFromHiring;
    }
    if (companyRes?.accountProfileEnrichment && typeof companyRes.accountProfileEnrichment === 'object') {
      preFetchedAccountProfile = companyRes.accountProfileEnrichment;
    }
    preFetchedResearchMode =
      companyRes?.researchMode && companyRes.researchMode !== 'fallback'
        ? companyRes.researchMode
        : peopleRes?.researchMode || companyRes?.researchMode;
    if (companyRes?.structuredBriefOutput) {
      preFetchedStructuredBrief = companyRes.structuredBriefOutput;
    }
    if (companyRes?.outputGrounding !== undefined) {
      preFetchedGrounding = companyRes.outputGrounding;
    }

    const sourceCountLabel = preFetchedSignals?.length
      ? `${preFetchedSignals.length} verified primary sources`
      : 'verified public sources';

    const baseStageBody = {
      ...requestPayload,
      ...(preFetchedSignals ? { preFetchedSignals } : {}),
      ...(preFetchedOverview ? { preFetchedOverview } : {}),
      ...(preFetchedAccountDossier ? { preFetchedAccountDossier } : {}),
      ...(preFetchedAdjacentRoles ? { preFetchedAdjacentRoles } : {}),
      ...(preFetchedAccountProfile ? { preFetchedAccountProfile } : {}),
      ...(preFetchedResearchMode ? { preFetchedResearchMode } : {}),
      ...(preFetchedStructuredBrief ? { preFetchedStructuredBrief } : {}),
      ...(preFetchedGrounding !== undefined ? { preFetchedGrounding } : {}),
    } as unknown as Record<string, unknown>;

    const runPartialStage = async (
      stageName: 'spine_and_opening' | 'person_and_account' | 'strategy_and_committee',
      extraBody: Record<string, unknown> = {}
    ): Promise<BriefStagePartialResponse> => {
      const attempt = async (compactContext: boolean) =>
        postWhylineApi<BriefStagePartialResponse>('/brief', cfg, {
          ...baseStageBody,
          ...extraBody,
          briefStage: stageName,
          ...(compactContext ? { compactContext: true } : {}),
        });

      const isValidStagePayload = (res?: BriefStagePartialResponse | null): boolean => {
        if (!res || res.mode !== 'live' || !res.partialDraft) return false;
        const d = res.partialDraft;
        if (stageName === 'spine_and_opening') {
          return Boolean(d.sixtySecondCard && Array.isArray(d.meetingObjectives));
        }
        if (stageName === 'person_and_account') {
          const pp = d.personProfile as Record<string, unknown> | undefined;
          return Boolean(pp && typeof pp.summary === 'string' && pp.summary.trim().length >= 20 && Array.isArray(d.fiveAnswers) && d.fiveAnswers.length >= 3);
        }
        if (stageName === 'strategy_and_committee') {
          return Boolean(d.pointOfView && Array.isArray(d.decisionMakers) && d.decisionMakers.length >= 2);
        }
        return true;
      };

      try {
        const first = await attempt(false);
        if (isValidStagePayload(first)) {
          return first;
        }
        // If server explicitly has no LLM key configured, don't retry needlessly
        if (first?.apiDiagnostic?.includes('No LLM API key')) {
          return first;
        }
        return await attempt(true);
      } catch {
        return await attempt(true);
      }
    };

    // =========================================================================
    // STAGE 2: Verified Fact Spine + 60-Sec Overview + Sections 01–02
    // =========================================================================
    emitProgress(
      'spine',
      2,
      36,
      'Stage 2 of 5 · Verified Fact Spine & 60-Sec Brief',
      `Locking verified financials, executive names, quotes & partner status across ${sourceCountLabel} and drafting 60-Sec Overview + Sections 01–02...`
    );

    const stage2Res = await runPartialStage('spine_and_opening');

    // If multi-stage LLM synthesis succeeded on Stage 2, continue through Stages 3, 4 & 5!
    if (stage2Res && stage2Res.mode === 'live' && stage2Res.partialDraft) {
      const verifiedFactSpine = stage2Res.verifiedFactSpine || {};

      // =======================================================================
      // STAGES 3 & 4 (PARALLEL): Person & Account (03–05) + Strategy & Committee (06–08)
      // =======================================================================
      emitProgress(
        'dossier',
        3,
        54,
        'Stages 3–4 of 5 · Full Executive Dossier & Buying Committee',
        `Building Sections 03–05 (Person Dossier, Timeline, Five Answers & Tech Estate) and Sections 06–08 (POV, Buying Committee & all 8 MEDDPICC rows) in parallel...`
      );

      let completedMiddle = 0;
      const [stage3Res, stage4Res] = await Promise.all([
        runPartialStage('person_and_account', { verifiedFactSpine }).then((r) => {
          completedMiddle += 1;
          if (completedMiddle === 1) {
            emitProgress(
              'strategy',
              4,
              72,
              'Stage 4 of 5 · Completing Strategy, Committee & MEDDPICC',
              `Executive profile, 12-month timeline & tech estate complete — finishing POV, buying committee & 8 MEDDPICC rows...`
            );
          }
          return r;
        }),
        runPartialStage('strategy_and_committee', { verifiedFactSpine }).then((r) => {
          completedMiddle += 1;
          if (completedMiddle === 1) {
            emitProgress(
              'dossier',
              4,
              72,
              'Stage 4 of 5 · Completing Person Dossier & Tech Estate',
              `POV, buying committee & MEDDPICC complete — finishing executive dossier, 12-month timeline & tech estate...`
            );
          }
          return r;
        }),
      ]);

      const stage3Ok = Boolean(stage3Res && stage3Res.mode === 'live' && stage3Res.partialDraft);
      const stage4Ok = Boolean(stage4Res && stage4Res.mode === 'live' && stage4Res.partialDraft);

      if (stage3Ok || stage4Ok) {
        const accumulatedDraft: Record<string, unknown> = {
          ...(stage2Res.partialDraft || {}),
          ...(stage3Ok ? stage3Res.partialDraft : {}),
          ...(stage4Ok ? stage4Res.partialDraft : {}),
        };

        // =====================================================================
        // STAGE 5: Dedicated Source Accuracy Audit, Cross-Check & Finalize
        // =====================================================================
        emitProgress(
          'audit',
          5,
          88,
          'Stage 5 of 5 · Source Accuracy Audit & Finalize',
          `Cross-checking every executive name, quote, currency, regulator & citation across ${sourceCountLabel} before finalizing your brief...`
        );

        const runStage5 = async () =>
          postWhylineApi<BriefFinalResponse>('/brief', cfg, {
            ...baseStageBody,
            briefStage: 'audit_and_finalize',
            verifiedFactSpine,
            accumulatedDraft,
          });

        let finalRes: BriefFinalResponse | null = null;
        try {
          finalRes = await runStage5();
        } catch {
          finalRes = await runStage5();
        }

        if (finalRes && finalRes.brief) {
          emitProgress(
            'audit',
            5,
            100,
            'Stage 5 of 5 · Brief Verified & Ready',
            `Completed 5-stage verified brief for ${input.account.name}.`
          );
          if (requireFullDeep && finalRes.mode !== 'live') {
            if (finalRes.apiDiagnostic) {
              recordApiDiagnostic('/brief', finalRes.apiDiagnostic);
            }
            throw new Error(
              'Full Deep Brief synthesis could not complete right now. Please retry in a moment.'
            );
          }
          return {
            mode: finalRes.mode,
            groundingDisabled: finalRes.groundingDisabled ?? true,
            exaSourceCount:
              typeof finalRes.exaSourceCount === 'number'
                ? finalRes.exaSourceCount
                : (finalRes.signals || []).filter((s) => s.origin === 'public_exa').length,
            exaResearchMode: finalRes.exaResearchMode || finalRes.brief.exaResearchMode || preFetchedResearchMode,
            signals: finalRes.signals,
            brief: finalRes.brief,
            auditFixesApplied: finalRes.auditFixesApplied,
            note: finalRes.note,
          };
        }
      }
    }

    // Legacy fallback path (e.g. Exa-only mode with no LLM key configured, or unexpected stage error)
    emitProgress(
      'synthesis',
      4,
      78,
      'Finalizing Executive Brief',
      `Assembling complete 60-Sec Overview & Full Executive Brief for ${input.account.name}...`
    );

    const runLegacyStage2 = async (compactContext = false) =>
      postWhylineApi<BriefFinalResponse>(
        '/brief',
        cfg,
        compactContext ? { ...baseStageBody, compactContext: true } : baseStageBody
      );

    let res: BriefFinalResponse | null = null;
    try {
      res = await runLegacyStage2(false);
      if (res && res.mode !== 'live' && (hasLiveLlm(cfg) || hasLiveExa(cfg) || hasLiveSalesmotion(cfg))) {
        const retryRes = await runLegacyStage2(true);
        if (retryRes && retryRes.brief && retryRes.mode === 'live') {
          res = retryRes;
        }
      }
    } catch {
      res = await runLegacyStage2(true);
    }

    if (res && res.brief) {
      if (requireFullDeep && res.mode !== 'live') {
        if (res.apiDiagnostic) {
          recordApiDiagnostic('/brief', res.apiDiagnostic);
        }
        throw new Error(
          'Full Deep Brief synthesis could not complete right now. Please retry in a moment.'
        );
      }
      return {
        mode: res.mode,
        groundingDisabled: res.groundingDisabled ?? true,
        exaSourceCount:
          typeof res.exaSourceCount === 'number'
            ? res.exaSourceCount
            : (res.signals || []).filter((s) => s.origin === 'public_exa').length,
        exaResearchMode: res.exaResearchMode || res.brief.exaResearchMode || preFetchedResearchMode,
        signals: res.signals,
        brief: res.brief,
        note: res.note,
      };
    }
  } catch (err) {
    if (requireFullDeep) {
      throw err instanceof Error
        ? err
        : new Error('Full Deep Brief synthesis failed. Please try again.');
    }
    // fall through to clean deterministic client builder when requireFullDeep is false
  }

  const resolvedSignals =
    preFetchedSignals && preFetchedSignals.length > 0 ? preFetchedSignals : input.account.signals;
  const fallbackBrief = buildBriefFromPublicSignals(
    input.account.id,
    input.account.name,
    input.account.domain,
    input.account.meetingPersona,
    resolvedSignals,
    Boolean(preFetchedSignals && preFetchedSignals.length > 0) || input.account.brief.liveExaEnriched,
    input.account.brief,
    input.account.repIntake
  );

  return {
    mode: 'fallback',
    groundingDisabled: true,
    exaSourceCount: resolvedSignals.filter((s) => s.origin === 'public_exa').length,
    signals: resolvedSignals,
    brief: fallbackBrief,
    note: 'Using cached/baseline synthesis while live intelligence reconnects.',
  };
}

export interface RefreshAccountInsightsResult {
  mode: 'live' | 'fallback';
  researchMode?: 'deep' | 'deep-lite' | 'auto' | 'fallback';
  signals: SignalItem[];
  fastFacts?: Partial<AccountFastFacts>;
  note: string;
}

function extractFastFactsFromEnrichment(
  account: AccountRecord,
  enrichment?: Record<string, unknown>
): Partial<AccountFastFacts> | undefined {
  if (!enrichment || typeof enrichment !== 'object') return undefined;

  const rawHq = String(enrichment.headquartersLocation || '').trim();
  const rawDesc = String(enrichment.description || '').trim();
  const isNonUsAccount =
    Boolean(account.region) &&
    !/\b(united states|usa|us|north america|global)\b/i.test(String(account.region));
  const enrichedIsForeignUs =
    isNonUsAccount &&
    (/\b(united states|u\.s\.|new york|california|texas|chicago|boston|san francisco|seattle|atlanta|washington,?\s*dc|,\s*(?:ny|ca|tx|il|ma|wa|va|nj|ga|fl))\b/i.test(
      rawHq
    ) ||
      /\b(in the united states|throughout the u\.?s\.?|u\.?s\.?\s+firm)\b/i.test(rawDesc));

  const next: Partial<AccountFastFacts> = {};
  if (!enrichedIsForeignUs && rawHq) next.headquarters = rawHq;
  const industry = String(enrichment.industry || '').trim();
  if (industry) next.industry = industry;
  const rawEmp = enrichedIsForeignUs ? undefined : enrichment.numberOfEmployees;
  if (typeof rawEmp === 'number' && Number.isFinite(rawEmp) && rawEmp > 0) {
    next.employeeCount = `${rawEmp.toLocaleString('en-US')} employees`;
  }
  const stockSymbol = enrichedIsForeignUs ? '' : String(enrichment.mainStockSymbol || '').trim();
  if (stockSymbol) next.stockSymbol = stockSymbol;
  const fiscalYearSummary = String(enrichment.fiscalYearSummary || '').trim();
  if (fiscalYearSummary) next.fiscalYearSummary = fiscalYearSummary;
  if (!enrichedIsForeignUs && rawDesc) next.description = rawDesc;

  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Lightweight Stage-1 insights & signals refresh (POST /api/whyline/research).
 * Fetches fresh public signals & account profile enrichment WITHOUT regenerating the full brief.
 * Falls back cleanly to `searchPublicSignals` if the Stage-1 route is unavailable or returns empty.
 */
export async function refreshAccountInsightsLive(
  cfg: ApiConnectionsConfig,
  input: {
    account: AccountRecord;
    sellerProfile: SellerProfile;
    researchDepth?: 'deep' | 'deep-lite';
  }
): Promise<RefreshAccountInsightsResult> {
  const payload = {
    account: input.account,
    sellerProfile: input.sellerProfile,
    researchDepth: input.researchDepth || 'deep-lite',
  };

  try {
    const res = await postWhylineApi<{
      mode: 'live' | 'fallback';
      researchMode?: 'deep' | 'deep-lite' | 'auto' | 'fallback';
      signals?: SignalItem[];
      accountProfileEnrichment?: Record<string, unknown>;
      note?: string;
    }>('/research', cfg, payload as unknown as Record<string, unknown>);

    const signals = Array.isArray(res?.signals) ? res.signals : [];
    const fastFacts = extractFastFactsFromEnrichment(
      input.account,
      res?.accountProfileEnrichment
    );

    if (signals.length > 0 || fastFacts) {
      return {
        mode: res.mode === 'live' ? 'live' : 'fallback',
        researchMode: res.researchMode,
        signals,
        fastFacts,
        note:
          res.note ||
          `Refreshed ${signals.length} public ${signals.length === 1 ? 'signal' : 'signals'} for ${input.account.name}.`,
      };
    }
  } catch {
    // Fall through cleanly to direct public signals fallback
  }

  const exaKey = cfg.exaApiKey.trim() || getStoredExaKey();
  const fallbackRes = await searchPublicSignals(
    input.account.name,
    input.account.domain,
    exaKey
  );
  return {
    mode: fallbackRes.mode === 'live_exa' ? 'live' : 'fallback',
    researchMode: fallbackRes.mode === 'live_exa' ? 'auto' : 'fallback',
    signals: fallbackRes.signals,
    note: fallbackRes.note,
  };
}

function buildClientFallbackDebrief(
  account: AccountRecord,
  rawText?: string
): {
  mode: 'fallback';
  transcript: string;
  languageDetected: string;
  tookItems: DebriefExtractedItem[];
  structuredSummary: DebriefRecord['structuredSummary'];
  note: string;
} {
  const clean = (rawText || account.debrief.transcript || '').trim();
  const sentences = clean
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 5);

  const hasArabic = /[\u0600-\u06FF]/.test(clean);
  const tookItems: DebriefExtractedItem[] =
    sentences.length > 0
      ? sentences.slice(0, 4).map((s, idx) => ({
          id: `tk-fb-${Date.now()}-${idx}`,
          field: idx === 0 ? 'Identify Pain' : idx === 1 ? 'Decision Criteria' : 'Next Steps',
          text: s,
          tag: /\b(think|maybe|guess|assume|might|أعتقد|ممكن)\b/i.test(s) ? 'Still a guess' : 'Buyer said',
        }))
      : [
          {
            id: `tk-fb-${Date.now()}-0`,
            field: 'Identify Pain',
            text: `${account.name} discussion captured — using baseline extraction while live transcription reconnects.`,
            tag: 'Still a guess',
          },
        ];

  return {
    mode: 'fallback',
    transcript: clean || `Voice/note debrief captured for ${account.name}.`,
    languageDetected: hasArabic ? 'Gulf Arabic + English (Mixed)' : 'English',
    tookItems,
    structuredSummary: {
      buyerPriorities: sentences.slice(0, 2).length > 0 ? sentences.slice(0, 2) : account.debrief.structuredSummary.buyerPriorities,
      confirmedPains: sentences.filter((s) => /pain|slow|manual|audit|risk|delay/i.test(s)).slice(0, 2),
      objectionsRaised: sentences.filter((s) => /budget|price|residency|security|concern/i.test(s)).slice(0, 2),
      commitments: sentences.filter((s) => /send|share|next|recap|week|pilot/i.test(s)).slice(0, 2),
      openRisks: ['Stage 2 buyer written confirmation still pending.'],
    },
    note: 'Using cached/baseline debrief extraction while live intelligence reconnects.',
  };
}

export async function transcribeAndExtractDebrief(
  cfg: ApiConnectionsConfig,
  input: {
    account: AccountRecord;
    mode: DebriefRecord['mode'];
    audioBase64?: string;
    audioMimeType?: string;
    photoBase64?: string;
    photoMimeType?: string;
    rawText?: string;
  }
): Promise<{
  mode: 'live' | 'fallback';
  transcript: string;
  languageDetected: string;
  tookItems: DebriefExtractedItem[];
  structuredSummary: DebriefRecord['structuredSummary'];
  note: string;
}> {
  try {
    return await postWhylineApi('/transcribe-debrief', cfg, input as unknown as Record<string, unknown>);
  } catch {
    return buildClientFallbackDebrief(input.account, input.rawText);
  }
}

function inferClientRecapLetter(field: string, fallback: MeddpiccLetter = 'I'): MeddpiccLetter {
  const lower = field.toLowerCase();
  if (/metric|roi|budget|value|cost|pilot|saving|kpi/i.test(lower)) return 'M';
  if (/economic|cfo|sponsor|approv|sign|board/i.test(lower)) return 'E';
  if (/criteria|criterion|residency|security|infosec|requirement|compliance/i.test(lower)) return 'D1';
  if (/decision process|next step|timeline|schedule|meeting|commit|follow/i.test(lower)) return 'D2';
  if (/paper|procurement|legal|contract|po\b|vendor/i.test(lower)) return 'P';
  if (/pain|problem|bottleneck|risk|challenge|headache|issue/i.test(lower)) return 'I';
  if (/champion|advocate|internal/i.test(lower)) return 'C1';
  if (/compet|incumbent|alternative|replace|alongside/i.test(lower)) return 'C2';
  return fallback;
}

function buildClientFallbackRecap(
  account: AccountRecord,
  sellerProfile: SellerProfile
): Partial<RecapAndReplyRecord> {
  const debrief = account.debrief;
  const summary = debrief.structuredSummary;
  const transcript = (debrief.transcript || '').trim();
  const candidates: Array<{ letter: MeddpiccLetter; text: string }> = [];
  const seen = new Set<string>();

  const pushUnique = (text: string | undefined, letter: MeddpiccLetter) => {
    const clean = (text || '').trim();
    if (!clean || clean.length < 4) return;
    const key = clean.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    candidates.push({ letter, text: clean });
  };

  for (const item of debrief.tookItems || []) {
    if (item.tag === 'Buyer said') {
      pushUnique(item.text, inferClientRecapLetter(item.field, 'I'));
    }
  }
  for (const pain of summary.confirmedPains || []) pushUnique(pain, 'I');
  for (const prio of summary.buyerPriorities || []) pushUnique(prio, 'D1');
  for (const obj of summary.objectionsRaised || []) pushUnique(obj, 'D1');
  for (const commit of summary.commitments || []) pushUnique(commit, 'D2');

  if (candidates.length < 2 && transcript) {
    const sentences = transcript
      .split(/(?<=[.!?\n])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 8);
    if (sentences.length > 0) {
      for (let i = 0; i < Math.min(sentences.length, 4); i++) {
        pushUnique(sentences[i], i === 0 ? 'I' : i === 1 ? 'D1' : 'D2');
      }
    } else {
      pushUnique(transcript, 'I');
    }
  }

  const points: RecapPoint[] =
    candidates.length > 0
      ? candidates.slice(0, 4).map((pt, idx) => {
          const hasArabic = /[\u0600-\u06FF]/.test(pt.text);
          return {
            id: `rp-local-${Date.now()}-${idx + 1}`,
            letter: pt.letter,
            english: pt.text,
            arabic: hasArabic ? pt.text : `ملخص النقطة (${idx + 1}): ${pt.text}`,
            backTranslation: pt.text,
            glossaryTerms: [],
          };
        })
      : account.recap.points;

  const sellerName = sellerProfile.companyName || 'WhyLine';
  const personaClean = (account.meetingPersona || '').trim();
  const greetingAddressee =
    !personaClean || /^(chief|vp|svp|evp|head|director|group|senior|managing|executive|ciso|cio|cfo|cto|ceo)\b/i.test(personaClean)
      ? `${account.name} team`
      : `${personaClean.split(' ')[0]} team`;

  return {
    subjectEn: `${account.name} × ${sellerName} — Meeting Follow-Up & Next Steps`,
    subjectAr: `${account.name} × ${sellerName} — ملخص الاجتماع والخطوات القادمة`,
    greetingEn: `Dear ${greetingAddressee}, thank you for the conversation today. To make sure we captured everything accurately, here is a concise recap of what we discussed and agreed:`,
    greetingAr: `تحية طيبة، نشكركم على اللقاء المثمر اليوم. لضمان دقة توثيق ما تم نقاشه والاتفاق عليه، نضع بين أيديكم ملخصاً واضحاً للنقاط الرئيسية:`,
    closingEn:
      account.recap.closingEn ||
      'Please reply directly to confirm if these points reflect your view, or flag anything we should adjust.',
    closingAr:
      account.recap.closingAr ||
      'نرجو الرد مباشرة لتأكيد دقة هذه النقاط أو الإشارة إلى أي تعديل ترغبون بإضافته.',
    points,
    nativeSpeakerReviewed: false,
  };
}

export async function generateBilingualRecap(
  cfg: ApiConnectionsConfig,
  input: { account: AccountRecord; sellerProfile: SellerProfile }
): Promise<{ mode: 'live' | 'fallback'; recap: Partial<RecapAndReplyRecord>; note: string }> {
  try {
    return await postWhylineApi('/recap', cfg, input as unknown as Record<string, unknown>);
  } catch {
    return {
      mode: 'fallback',
      recap: buildClientFallbackRecap(input.account, input.sellerProfile),
      note: 'Using cached/baseline follow-up recap while live intelligence reconnects.',
    };
  }
}

export async function parseBuyerReplyLive(
  cfg: ApiConnectionsConfig,
  input: {
    account: AccountRecord;
    replyText: string;
    screenshotBase64?: string;
    screenshotMimeType?: string;
  }
): Promise<{ mode: 'live' | 'fallback'; parsedPoints: ReplyPointAssessment[]; note: string }> {
  try {
    return await postWhylineApi('/parse-reply', cfg, input as unknown as Record<string, unknown>);
  } catch {
    const lower = input.replyText.toLowerCase();
    const hasConfirm = /confirm|agree|accurate|yes|looks good|نعم|أؤكد|صحيح/i.test(lower);
    const hasCorrection = /actually|instead|clarify|change|but|however|ولكن|تعديل/i.test(lower);

    const parsedPoints: ReplyPointAssessment[] = input.account.recap.points.map((pt, idx) => {
      const existingStatus: QualificationStatus = input.account.qualification.letters[pt.letter]?.status || 'Unknown';
      if (idx === 0 && hasConfirm) {
        return {
          recapPointId: pt.id,
          letter: pt.letter,
          recapSummary: pt.english,
          buyerQuote: input.replyText.trim().slice(0, 140),
          verdict: 'Confirmed',
          recommendedStatus: 'Confirmed',
          rationale: 'Buyer confirmed this point directly.',
        };
      }
      if (idx === 1 && hasCorrection) {
        return {
          recapPointId: pt.id,
          letter: pt.letter,
          recapSummary: pt.english,
          buyerQuote: input.replyText.trim().slice(0, 140),
          verdict: 'Correction',
          recommendedStatus: 'Buyer stated',
          rationale: 'Buyer corrected point — mapped to Buyer stated.',
        };
      }
      return {
        recapPointId: pt.id,
        letter: pt.letter,
        recapSummary: pt.english,
        buyerQuote: 'Not addressed in reply.',
        verdict: 'Not mentioned',
        recommendedStatus: existingStatus,
        rationale: 'Point not mentioned — preserved existing qualification status.',
      };
    });

    return {
      mode: 'fallback',
      parsedPoints,
      note: 'Using cached/baseline reply analysis while live intelligence reconnects.',
    };
  }
}

// ============================================================================
// SELLER WEBSITE AUTO-ENRICHMENT & AI OUTREACH DRAFTING
// ============================================================================

export async function enrichSellerWebsiteLive(
  cfg: ApiConnectionsConfig,
  input: { website: string; companyName?: string }
): Promise<{
  mode: 'live' | 'live_web_only' | 'fallback';
  companyName?: string;
  servicesProvided?: string;
  additionalServices?: string;
  productSpec?: string;
  websiteSummary?: string;
  competitors?: string[];
  whyCustomersPickUs?: string[];
  whyUsProofPoints?: Array<{ number: string; label: string }>;
  icpRoles?: string[];
  note: string;
}> {
  try {
    return await postWhylineApi('/seller/enrich', cfg, input as unknown as Record<string, unknown>);
  } catch (err) {
    return {
      mode: 'fallback',
      note: err instanceof Error ? err.message : 'Unable to fetch website details right now.',
    };
  }
}

export async function draftOutreachMessageLive(
  cfg: ApiConnectionsConfig,
  input: {
    account: AccountRecord;
    sellerProfile: SellerProfile;
    prospect?: OutreachProspect | null;
    channel: 'email' | 'linkedin' | 'whatsapp' | 'call';
    angle: 'signal' | 'proof' | 'direct';
    lang: 'en' | 'ar';
  }
): Promise<{
  mode: 'live' | 'unavailable';
  subject?: string;
  body?: string;
  note?: string;
}> {
  try {
    return await postWhylineApi('/outreach/draft', cfg, input as unknown as Record<string, unknown>);
  } catch {
    return {
      mode: 'unavailable',
      note: 'AI outreach drafting unavailable — using local draft.',
    };
  }
}

// ============================================================================
// BEHAVIOUR 13 ISOLATED OUTREACH ONLY
// ============================================================================

export async function searchOutreachPeopleLive(
  cfg: ApiConnectionsConfig,
  input: {
    accountId: string;
    companyName: string;
    domain: string;
    provider: EnrichmentProvider;
    unitCostUsd: number;
    targetRoles?: string[];
    briefExecutives?: Array<{ fullName?: string; title?: string; sourceUrl?: string; snippet?: string }>;
  }
): Promise<{
  mode: 'live' | 'empty';
  prospects: OutreachProspect[];
  note: string;
}> {
  try {
    return await postWhylineApi('/outreach/people', cfg, input as unknown as Record<string, unknown>);
  } catch (err) {
    return {
      mode: 'empty',
      prospects: [],
      note: err instanceof Error ? err.message : 'Unable to search verified contacts right now.',
    };
  }
}

export async function revealContactLive(
  cfg: ApiConnectionsConfig,
  input: { prospect: OutreachProspect; domain: string }
): Promise<{
  mode: 'live' | 'unavailable';
  email: string;
  phone: string;
  provider: EnrichmentProvider;
  note: string;
}> {
  const providerLabel: EnrichmentProvider = cfg.enrichmentProvider === 'apollo' ? 'Apollo' : 'Lusha';
  try {
    return await postWhylineApi('/outreach/reveal', cfg, input as unknown as Record<string, unknown>);
  } catch {
    return {
      mode: 'unavailable',
      email: '',
      phone: '',
      provider: providerLabel,
      note: `${providerLabel} enrichment is unavailable — direct email and phone are not fabricated.`,
    };
  }
}

// ============================================================================
// EPIC E28: ONE-CLICK MEETING SLIDES GENERATION (STEP A + STEP B + STEP C)
// ============================================================================

export async function generateMeetingSlidesLive(
  cfg: ApiConnectionsConfig,
  input: {
    account: AccountRecord;
    sellerProfile: SellerProfile;
    presenterName?: string;
    presenterTitle?: string;
    presenterEmail?: string;
    previousDeck?: MeetingSlidesDeck | null;
    preserveEdits?: boolean;
    includeInfographics?: boolean;
  }
): Promise<MeetingSlidesDeck> {
  // Step A: Deterministic selection + Section 5 Hard Privacy Firewall
  const draft = buildMeetingSlidesDraft({
    account: input.account,
    sellerProfile: input.sellerProfile,
    presenterName: input.presenterName,
    presenterTitle: input.presenterTitle,
    presenterEmail: input.presenterEmail,
    previousDeck: input.previousDeck,
    preserveEdits: input.preserveEdits,
    includeInfographics: input.includeInfographics,
  });

  // Step B: Single fast LLM call to shorten buyer-safe fields to strict limits (quotes excluded!)
  try {
    const draftFields = extractShortenableDraftFields(draft);
    const doNotRaiseTerms = getAccountDoNotRaiseItems(input.account);
    const sellerProductTerms = buildSellerBlockedTerms(input.sellerProfile);
    const payload = {
      draftFields,
      accountName: input.account.name,
      sellerCompanyName: input.sellerProfile.companyName || 'Your Company',
      doNotRaiseTerms,
      sellerProductTerms,
    };
    const startMs = Date.now();
    let res = await postWhylineApi<{
      mode?: 'llm_shortened' | 'deterministic';
      shortened?: Record<string, unknown>;
    }>('/slides/generate', cfg, payload);

    // Retry once ONLY if the first call failed fast (<8s) so worst-case stays comfortably under 30s
    if (res?.mode !== 'llm_shortened' && Date.now() - startMs < 8000) {
      try {
        const retryRes = await postWhylineApi<{
          mode?: 'llm_shortened' | 'deterministic';
          shortened?: Record<string, unknown>;
        }>('/slides/generate', cfg, payload);
        if (retryRes?.mode === 'llm_shortened' && retryRes.shortened) {
          res = retryRes;
        }
      } catch {
        // proceed with deterministic fallback
      }
    }

    if (res?.shortened && typeof res.shortened === 'object') {
      // Step C: Merge shortened fields (preserving any seller-edited fields) and re-run hard audit
      return applyShortenedFieldsToDeck(
        draft,
        res.shortened,
        input.account,
        input.sellerProfile,
        res.mode === 'llm_shortened' ? 'llm_shortened' : 'deterministic'
      );
    }
  } catch {
    // Graceful deterministic fallback — never blocks slide generation
  }

  return draft;
}
