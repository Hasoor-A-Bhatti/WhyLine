// ============================================================================
// WhyLine Frontend Live API Client
// Connects UI components to `/api/whyline/*` Vite server middleware endpoints
// with 100% typed contracts and deterministic client-side fallbacks.
// ============================================================================

import {
  AccountRecord,
  BriefV12,
  DebriefExtractedItem,
  DebriefRecord,
  EnrichmentProvider,
  OutreachProspect,
  QualificationStatus,
  RecapAndReplyRecord,
  ReplyPointAssessment,
  SellerProfile,
  SignalItem,
} from '../types/whyline';
import { getStoredExaKey, setStoredExaKey } from './exaService';
import { buildBriefFromPublicSignals } from './dealIntelligence/briefBuilder';

export interface ApiConnectionsConfig {
  exaApiKey: string;
  llmProvider: 'gemini' | 'anthropic' | 'openai';
  llmApiKey: string;
  sttProvider: 'elevenlabs' | 'openai' | 'gemini';
  sttApiKey: string;
  hubspotToken: string;
  enrichmentProvider: 'lusha' | 'apollo';
  enrichmentApiKey: string;
}

const CONNECTIONS_STORAGE_KEY = 'whyline_api_connections_v1';

const DEFAULT_CONFIG: ApiConnectionsConfig = {
  exaApiKey: '',
  llmProvider: 'gemini',
  llmApiKey: '',
  sttProvider: 'elevenlabs',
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

  const sttProvider: ApiConnectionsConfig['sttProvider'] =
    stored.sttProvider === 'openai' || stored.sttProvider === 'gemini' || stored.sttProvider === 'elevenlabs'
      ? stored.sttProvider
      : DEFAULT_CONFIG.sttProvider;

  const enrichmentProvider: ApiConnectionsConfig['enrichmentProvider'] =
    stored.enrichmentProvider === 'apollo' || stored.enrichmentProvider === 'lusha'
      ? stored.enrichmentProvider
      : DEFAULT_CONFIG.enrichmentProvider;

  return {
    exaApiKey: syncedExaKey,
    llmProvider,
    llmApiKey: (stored.llmApiKey || '').trim(),
    sttProvider,
    sttApiKey: (stored.sttApiKey || '').trim(),
    hubspotToken: (stored.hubspotToken || '').trim(),
    enrichmentProvider,
    enrichmentApiKey: (stored.enrichmentApiKey || '').trim(),
  };
}

export function saveStoredConnections(cfg: ApiConnectionsConfig): void {
  const clean: ApiConnectionsConfig = {
    exaApiKey: cfg.exaApiKey.trim(),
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

export function hasLiveLlm(cfg: ApiConnectionsConfig): boolean {
  return Boolean(cfg.llmApiKey.trim());
}

export function hasLiveHubspot(cfg: ApiConnectionsConfig): boolean {
  return Boolean(cfg.hubspotToken.trim());
}

export function hasLiveStt(cfg: ApiConnectionsConfig): boolean {
  if (cfg.sttApiKey.trim()) return true;
  if (cfg.sttProvider === 'gemini' && cfg.llmProvider === 'gemini' && cfg.llmApiKey.trim()) return true;
  if (cfg.sttProvider === 'openai' && cfg.llmProvider === 'openai' && cfg.llmApiKey.trim()) return true;
  return false;
}

export function countConnectedServices(cfg: ApiConnectionsConfig): number {
  let count = 0;
  if (cfg.exaApiKey.trim()) count += 1;
  if (hasLiveLlm(cfg)) count += 1;
  if (hasLiveStt(cfg)) count += 1;
  if (hasLiveHubspot(cfg)) count += 1;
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
  if (cfg.llmApiKey.trim()) headers['x-llm-key'] = cfg.llmApiKey.trim();
  if (cfg.sttApiKey.trim()) headers['x-stt-key'] = cfg.sttApiKey.trim();
  if (cfg.hubspotToken.trim()) headers['x-hubspot-token'] = cfg.hubspotToken.trim();
  if (cfg.enrichmentApiKey.trim()) headers['x-enrichment-key'] = cfg.enrichmentApiKey.trim();
  return headers;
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
    throw new Error(`WhyLine API ${path} (${res.status}): ${errText.slice(0, 180)}`);
  }

  return (await res.json()) as T;
}

// ============================================================================
// HubSpot CRM Operations
// ============================================================================

export async function testHubspotConnection(
  cfg: ApiConnectionsConfig
): Promise<{ ok: boolean; msg: string }> {
  if (!cfg.hubspotToken.trim()) {
    return {
      ok: false,
      msg: 'Enter a HubSpot Private App token first (Free HubSpot Developer Portal works).',
    };
  }
  try {
    return await postWhylineApi<{ ok: boolean; msg: string }>('/hubspot/test', cfg, {});
  } catch (err) {
    return {
      ok: false,
      msg: `Could not reach WhyLine backend (${err instanceof Error ? err.message : 'network error'}).`,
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
      note: `HubSpot companies unavailable (${err instanceof Error ? err.message : 'offline'}) — continuing with workspace accounts.`,
    };
  }
}

export async function syncHubspotWriteBack(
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
  const syncedAt = new Date().toISOString();
  try {
    return await postWhylineApi('/hubspot/sync', cfg, payload as unknown as Record<string, unknown>);
  } catch (err) {
    return {
      mode: 'fallback',
      syncedAt,
      note: `Synced locally in preview mode (${err instanceof Error ? err.message : 'backend unreachable'}).`,
    };
  }
}

// ============================================================================
// Live AI Pipeline Operations
// ============================================================================

export async function generateLiveBriefV12(
  cfg: ApiConnectionsConfig,
  input: { account: AccountRecord; sellerProfile: SellerProfile }
): Promise<{ mode: 'live' | 'fallback'; signals: SignalItem[]; brief: BriefV12; note: string }> {
  try {
    const res = await postWhylineApi<{
      mode: 'live' | 'fallback';
      signals: SignalItem[];
      brief: BriefV12;
      note: string;
    }>('/brief', cfg, input as unknown as Record<string, unknown>);
    if (res && res.brief) {
      return res;
    }
  } catch {
    // fall through to clean deterministic client builder
  }

  const fallbackBrief = buildBriefFromPublicSignals(
    input.account.id,
    input.account.name,
    input.account.domain,
    input.account.meetingPersona,
    input.account.signals,
    input.account.brief.liveExaEnriched,
    input.account.brief
  );

  return {
    mode: 'fallback',
    signals: input.account.signals,
    brief: fallbackBrief,
    note: 'Built deterministic Brief v12 from public signals (connect Exa + LLM in Connections for live synthesis).',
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
            text: `${account.name} discussion captured — awaiting live STT/LLM extraction.`,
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
    note: 'Structured debrief extracted locally (add STT + LLM keys in Connections for live Gulf Arabic/handwriting capture).',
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

export async function generateBilingualRecap(
  cfg: ApiConnectionsConfig,
  input: { account: AccountRecord; sellerProfile: SellerProfile }
): Promise<{ mode: 'live' | 'fallback'; recap: Partial<RecapAndReplyRecord>; note: string }> {
  try {
    return await postWhylineApi('/recap', cfg, input as unknown as Record<string, unknown>);
  } catch {
    return {
      mode: 'fallback',
      recap: {
        subjectEn: input.account.recap.subjectEn,
        subjectAr: input.account.recap.subjectAr,
        greetingEn: input.account.recap.greetingEn,
        greetingAr: input.account.recap.greetingAr,
        closingEn: input.account.recap.closingEn,
        closingAr: input.account.recap.closingAr,
        points: input.account.recap.points,
        nativeSpeakerReviewed: false,
      },
      note: 'Returned local bilingual recap template (add an LLM key in Connections for live GCC Arabic + Spec 09 back-translation).',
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
          rationale: 'Buyer corrected point — mapped to Buyer stated per Behaviour 6.',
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
      note: 'Parsed buyer reply locally (Behaviour 6 & status preservation enforced).',
    };
  }
}

// ============================================================================
// BEHAVIOUR 13 ISOLATED OUTREACH ONLY
// ============================================================================

export async function revealContactLive(
  cfg: ApiConnectionsConfig,
  input: { prospect: OutreachProspect; domain: string }
): Promise<{
  mode: 'live' | 'fallback';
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
      mode: 'fallback',
      email: input.prospect.revealedEmail,
      phone: input.prospect.revealedPhone,
      provider: providerLabel,
      note: 'Revealed preview contact locally (Behaviour 13 outreach-only — add Lusha or Apollo key for live enrichment).',
    };
  }
}
