/// <reference path="./nodeBuiltins.d.ts" />
// ============================================================================
// WhyLine Server Route: Zero-Dependency Google Cloud Storage (GCS) Persistence
// Pure Node `node:crypto` + `fetch` (zero external npm packages).
//
// Strict Per-User Isolation & Behaviour 13 Path Layout:
//   - Core setup profile:    core/{userKey}/profile.json
//   - Core account records:  core/{userKey}/accounts/{safeAccountId}.json
//   - Isolated Outreach B13: outreach/{userKey}/state.json
//   - Binary Media Archive:  media/{userKey}/{safeAccountId}/{kind}-{ts}.{ext}
//
// Endpoints:
//   - POST /api/whyline/workspace/load  (or GET /api/whyline/workspace)
//   - POST /api/whyline/workspace/save  (or PUT /api/whyline/workspace)
//   - POST /api/whyline/media/upload
//   - POST /api/whyline/media/download
// ============================================================================

import { createHash, createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RouteContext, RouteResult } from './hubspot';

const GCS_SCOPE = 'https://www.googleapis.com/auth/devstorage.read_write';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const TOKEN_CACHE_TTL_MS = 50 * 60 * 1000; // 50 minutes (Google tokens last 60m)
const GCS_FETCH_TIMEOUT_MS = 20000;

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

interface GcsConfig {
  bucket: string;
  projectId?: string;
  credentials: ServiceAccountCredentials;
}

interface CachedAccessToken {
  accessToken: string;
  expiresAt: number;
  cacheKey: string;
}

interface NodeBufferLike {
  from(input: string, encoding?: string): Uint8Array & { toString(encoding?: string): string };
  from(input: Uint8Array): Uint8Array & { toString(encoding?: string): string };
}

interface NodeProcessLike {
  env?: Record<string, string | undefined>;
  cwd?: () => string;
}

let cachedToken: CachedAccessToken | null = null;
let cachedLocalEnv: Record<string, string> | null = null;
let localEnvLoadedAt = 0;
const LOCAL_ENV_CACHE_MS = 15000;

function getNodeProcess(): NodeProcessLike | undefined {
  return (globalThis as { process?: NodeProcessLike }).process;
}

function getNodeBuffer(): NodeBufferLike | undefined {
  return (globalThis as { Buffer?: NodeBufferLike }).Buffer;
}

function parseDotEnvText(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cleaned = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eqIdx = cleaned.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = cleaned.slice(0, eqIdx).trim();
    let val = cleaned.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    if (key) {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Lazily reads `.env.local` (and `.env` as secondary) for local Vite dev servers
 * when server-only env vars are not already injected into `process.env`.
 * Safely no-ops on Vercel/serverless environments where `.env.local` is absent.
 */
function loadLocalEnvFallback(): Record<string, string> {
  const now = Date.now();
  if (cachedLocalEnv && now - localEnvLoadedAt < LOCAL_ENV_CACHE_MS) {
    return cachedLocalEnv;
  }

  const merged: Record<string, string> = {};
  try {
    const cwd = getNodeProcess()?.cwd?.() || '.';
    for (const filename of ['.env', '.env.local']) {
      const fullPath = resolve(cwd, filename);
      if (existsSync(fullPath)) {
        const text = readFileSync(fullPath, 'utf8');
        Object.assign(merged, parseDotEnvText(text));
      }
    }
  } catch {
    // Ignore filesystem errors in restricted/serverless environments
  }

  cachedLocalEnv = merged;
  localEnvLoadedAt = now;
  return merged;
}

function getServerEnv(key: string): string {
  const fromProcess = (getNodeProcess()?.env?.[key] || '').trim();
  if (fromProcess) return fromProcess;

  // Only inspect local `.env.local` fallback when `GCS_BUCKET_NAME` or the target key is missing
  const localEnv = loadLocalEnvFallback();
  return (localEnv[key] || '').trim();
}

function bytesToBase64(bytes: Uint8Array): string {
  const Buf = getNodeBuffer();
  if (Buf) {
    return Buf.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  const Buf = getNodeBuffer();
  if (Buf) {
    const buf = Buf.from(cleaned, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBase64Url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return toBase64Url(bytesToBase64(bytes));
}

function base64ToUtf8(base64: string): string {
  return new TextDecoder('utf-8').decode(base64ToBytes(base64));
}

function resolveGcsConfig(): GcsConfig | null {
  const bucket = getServerEnv('GCS_BUCKET_NAME');
  if (!bucket) return null;

  const rawB64 = getServerEnv('GCP_SERVICE_ACCOUNT_B64');
  const rawJson = getServerEnv('GCP_SERVICE_ACCOUNT_JSON');

  let jsonText = '';
  if (rawB64) {
    try {
      jsonText = base64ToUtf8(rawB64).trim();
    } catch {
      return null;
    }
  } else if (rawJson) {
    jsonText = rawJson.trim();
  }

  if (!jsonText) return null;

  try {
    const parsed = JSON.parse(jsonText) as Partial<ServiceAccountCredentials>;
    const clientEmail = String(parsed.client_email || '').trim();
    const privateKey = String(parsed.private_key || '').replace(/\\n/g, '\n').trim();
    if (!clientEmail || !privateKey) return null;

    return {
      bucket,
      projectId: getServerEnv('GCP_PROJECT_ID') || parsed.project_id || undefined,
      credentials: {
        client_email: clientEmail,
        private_key: privateKey,
        project_id: parsed.project_id,
        token_uri: parsed.token_uri || DEFAULT_TOKEN_URI,
      },
    };
  } catch {
    return null;
  }
}

function signServiceAccountJwt(credentials: ServiceAccountCredentials): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const tokenUri = credentials.token_uri || DEFAULT_TOKEN_URI;

  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: credentials.client_email,
    scope: GCS_SCOPE,
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  };

  const signingInput = `${utf8ToBase64Url(JSON.stringify(header))}.${utf8ToBase64Url(
    JSON.stringify(payload)
  )}`;

  const signer = createSign('RSA-SHA256');
  signer.update(signingInput, 'utf8');
  signer.end();
  const signatureB64 = signer.sign(credentials.private_key, 'base64');

  return `${signingInput}.${toBase64Url(signatureB64)}`;
}

async function getAccessToken(config: GcsConfig, forceRefresh = false): Promise<string> {
  const cacheKey = `${config.credentials.client_email}::${config.bucket}`;
  if (
    !forceRefresh &&
    cachedToken &&
    cachedToken.cacheKey === cacheKey &&
    cachedToken.expiresAt > Date.now()
  ) {
    return cachedToken.accessToken;
  }

  const assertion = signServiceAccountJwt(config.credentials);
  const tokenUri = config.credentials.token_uri || DEFAULT_TOKEN_URI;
  const formBody = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
    signal: AbortSignal.timeout(GCS_FETCH_TIMEOUT_MS),
  });

  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(
      `GCS OAuth token exchange failed (${res.status}): ${
        data.error_description || data.error || 'unknown error'
      }`
    );
  }

  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
    cacheKey,
  };

  return data.access_token;
}

async function gcsFetchWithAuth(
  config: GcsConfig,
  url: string,
  init: RequestInit
): Promise<Response> {
  const token = await getAccessToken(config, false);
  const buildHeaders = (bearer: string): Record<string, string> => ({
    ...((init.headers as Record<string, string> | undefined) || {}),
    Authorization: `Bearer ${bearer}`,
  });

  let res = await fetch(url, {
    ...init,
    headers: buildHeaders(token),
    signal: AbortSignal.timeout(GCS_FETCH_TIMEOUT_MS),
  });

  // If token expired early or was revoked, refresh once and retry
  if (res.status === 401) {
    cachedToken = null;
    const freshToken = await getAccessToken(config, true);
    res = await fetch(url, {
      ...init,
      headers: buildHeaders(freshToken),
      signal: AbortSignal.timeout(GCS_FETCH_TIMEOUT_MS),
    });
  }

  return res;
}

// ============================================================================
// Pure-Fetch GCS REST Helpers
// ============================================================================

export async function gcsGetJson<T>(
  objectPath: string,
  configOverride?: GcsConfig
): Promise<T | null> {
  const config = configOverride ?? resolveGcsConfig();
  if (!config) return null;

  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
    config.bucket
  )}/o/${encodeURIComponent(objectPath)}?alt=media`;

  const res = await gcsFetchWithAuth(config, url, { method: 'GET' });
  if (res.status === 404) return null;

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GCS GET failed (${res.status}) for ${objectPath}: ${errText.slice(0, 200)}`);
  }

  const text = await res.text();
  if (!text.trim()) return null;
  return JSON.parse(text) as T;
}

async function gcsGetBytes(
  objectPath: string,
  config: GcsConfig
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
    config.bucket
  )}/o/${encodeURIComponent(objectPath)}?alt=media`;

  const res = await gcsFetchWithAuth(config, url, { method: 'GET' });
  if (res.status === 404) return null;

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GCS media GET failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const arrayBuf = await res.arrayBuffer();
  return {
    bytes: new Uint8Array(arrayBuf),
    contentType: res.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function gcsPutObject(
  objectPath: string,
  body: string | Uint8Array,
  contentType: string,
  configOverride?: GcsConfig
): Promise<void> {
  const config = configOverride ?? resolveGcsConfig();
  if (!config) {
    throw new Error('GCS is not configured.');
  }

  const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(
    config.bucket
  )}/o?uploadType=media&name=${encodeURIComponent(objectPath)}`;

  const res = await gcsFetchWithAuth(config, url, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: typeof body === 'string' ? body : (body as unknown as BodyInit),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GCS PUT failed (${res.status}) for ${objectPath}: ${errText.slice(0, 200)}`);
  }
}

export async function gcsDeleteObject(
  objectPath: string,
  configOverride?: GcsConfig
): Promise<void> {
  const config = configOverride ?? resolveGcsConfig();
  if (!config) return;

  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
    config.bucket
  )}/o/${encodeURIComponent(objectPath)}`;

  const res = await gcsFetchWithAuth(config, url, { method: 'DELETE' });
  if (res.status === 404) return;

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GCS DELETE failed (${res.status}) for ${objectPath}: ${errText.slice(0, 200)}`);
  }
}

export async function gcsListPrefix(
  prefix: string,
  configOverride?: GcsConfig
): Promise<string[]> {
  const config = configOverride ?? resolveGcsConfig();
  if (!config) return [];

  const names: string[] = [];
  let pageToken = '';

  do {
    const query = new URLSearchParams({ prefix });
    if (pageToken) query.set('pageToken', pageToken);

    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      config.bucket
    )}/o?${query.toString()}`;

    const res = await gcsFetchWithAuth(config, url, { method: 'GET' });
    if (res.status === 404) return names;

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`GCS LIST failed (${res.status}) for ${prefix}: ${errText.slice(0, 200)}`);
    }

    const data = (await res.json().catch(() => ({}))) as {
      items?: Array<{ name?: string }>;
      nextPageToken?: string;
    };

    if (Array.isArray(data.items)) {
      for (const item of data.items) {
        if (typeof item.name === 'string' && item.name) {
          names.push(item.name);
        }
      }
    }

    pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
  } while (pageToken);

  return names;
}

// ============================================================================
// Strict Per-User Isolation & Path Sanitization Helpers
// ============================================================================

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

/**
 * Derives a deterministic, path-traversal-proof `userKey` from verified user identity.
 * Accepts strict `[a-zA-Z0-9_-]{4,80}` identifiers directly (e.g. Google `sub`),
 * or hashes any other identifier (e.g. email) with SHA-256 so no path traversal is possible.
 */
function resolveSafeUserKey(ctx: RouteContext): string | null {
  const fromSubHeader = getHeader(ctx.headers, 'x-whyline-user-sub');
  const fromEmailHeader = getHeader(ctx.headers, 'x-whyline-user-email');
  const fromBodyUserId =
    typeof ctx.body.userId === 'string'
      ? ctx.body.userId.trim()
      : typeof ctx.body.userSub === 'string'
        ? ctx.body.userSub.trim()
        : typeof ctx.body.email === 'string'
          ? ctx.body.email.trim()
          : '';

  const raw = fromSubHeader || fromBodyUserId || fromEmailHeader;
  if (!raw) return null;

  if (/^[a-zA-Z0-9_-]{4,80}$/.test(raw)) {
    return raw;
  }

  const hash = createHash('sha256').update(raw.toLowerCase(), 'utf8').digest('hex').slice(0, 32);
  return `u_${hash}`;
}

function sanitizePathSegment(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);

  if (cleaned && /^[a-zA-Z0-9_-]{1,80}$/.test(cleaned)) {
    return cleaned;
  }

  const hash = createHash('sha256').update(raw || fallbackPrefix, 'utf8').digest('hex').slice(0, 16);
  return `${fallbackPrefix}_${hash}`;
}

const MIME_EXTENSION_MAP: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/aac': 'aac',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

function resolveSafeExtension(mimeType: string, fileName?: string): string {
  if (fileName) {
    const dotIdx = fileName.lastIndexOf('.');
    if (dotIdx > 0 && dotIdx < fileName.length - 1) {
      const candidate = fileName
        .slice(dotIdx + 1)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      if (candidate.length >= 2 && candidate.length <= 8) {
        return candidate;
      }
    }
  }

  const normalizedMime = mimeType.split(';')[0].trim().toLowerCase();
  if (MIME_EXTENSION_MAP[normalizedMime]) {
    return MIME_EXTENSION_MAP[normalizedMime];
  }

  const slashIdx = normalizedMime.indexOf('/');
  if (slashIdx > 0) {
    const subtype = normalizedMime
      .slice(slashIdx + 1)
      .replace(/^x-/, '')
      .replace(/[^a-z0-9]/g, '');
    if (subtype.length >= 2 && subtype.length <= 8) {
      return subtype;
    }
  }

  return 'bin';
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(batch.map((item) => worker(item)));
    results.push(...batchResults);
  }
  return results;
}

// ============================================================================
// Exported Route Handlers
// ============================================================================

interface OutreachCloudState {
  outreachProspects?: unknown[];
  creditLedger?: unknown[];
  updatedAt?: string;
}

/**
 * POST /api/whyline/workspace/load  (or GET /api/whyline/workspace)
 */
export async function handleWorkspaceLoad(ctx: RouteContext): Promise<RouteResult> {
  const config = resolveGcsConfig();
  if (!config) {
    return {
      status: 200,
      data: {
        enabled: false,
        hasCloudData: false,
      },
    };
  }

  const userKey = resolveSafeUserKey(ctx);
  if (!userKey) {
    return {
      status: 400,
      data: {
        enabled: true,
        hasCloudData: false,
        error: 'Missing user identifier header (x-whyline-user-sub).',
      },
    };
  }

  try {
    const profilePath = `core/${userKey}/profile.json`;
    const accountsPrefix = `core/${userKey}/accounts/`;
    const outreachPath = `outreach/${userKey}/state.json`;

    const [profile, accountObjectNames, outreachState] = await Promise.all([
      gcsGetJson<Record<string, unknown>>(profilePath, config),
      gcsListPrefix(accountsPrefix, config),
      gcsGetJson<OutreachCloudState>(outreachPath, config),
    ]);

    const jsonAccountPaths = accountObjectNames.filter((name) => name.endsWith('.json'));
    const fetchedAccounts = await runInBatches(jsonAccountPaths, 8, (objPath) =>
      gcsGetJson<Record<string, unknown>>(objPath, config)
    );
    const accounts = fetchedAccounts.filter(
      (acc): acc is Record<string, unknown> => Boolean(acc && typeof acc === 'object' && acc.id)
    );

    const hasCloudData = Boolean(profile || accounts.length > 0);

    return {
      status: 200,
      data: {
        enabled: true,
        hasCloudData,
        profile: profile ?? null,
        accounts,
        outreachProspects: Array.isArray(outreachState?.outreachProspects)
          ? outreachState.outreachProspects
          : null,
        creditLedger: Array.isArray(outreachState?.creditLedger)
          ? outreachState.creditLedger
          : null,
        updatedAt: outreachState?.updatedAt ?? null,
      },
    };
  } catch (err) {
    return {
      status: 502,
      data: {
        enabled: true,
        hasCloudData: false,
        error: `Cloud workspace load failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      },
    };
  }
}

/**
 * POST /api/whyline/workspace/save  (or PUT /api/whyline/workspace)
 * Body: { profile, accounts, outreachProspects, creditLedger, replaceAccounts?: boolean }
 */
export async function handleWorkspaceSave(ctx: RouteContext): Promise<RouteResult> {
  const config = resolveGcsConfig();
  if (!config) {
    return {
      status: 200,
      data: {
        enabled: false,
        saved: false,
      },
    };
  }

  const userKey = resolveSafeUserKey(ctx);
  if (!userKey) {
    return {
      status: 400,
      data: {
        enabled: true,
        saved: false,
        error: 'Missing user identifier header (x-whyline-user-sub).',
      },
    };
  }

  const profile =
    ctx.body.profile && typeof ctx.body.profile === 'object'
      ? (ctx.body.profile as Record<string, unknown>)
      : null;
  const accounts = Array.isArray(ctx.body.accounts)
    ? (ctx.body.accounts.filter(
        (a): a is Record<string, unknown> => Boolean(a && typeof a === 'object' && typeof (a as { id?: unknown }).id === 'string')
      ))
    : null;
  const outreachProspects = Array.isArray(ctx.body.outreachProspects)
    ? ctx.body.outreachProspects
    : undefined;
  const creditLedger = Array.isArray(ctx.body.creditLedger) ? ctx.body.creditLedger : undefined;
  const replaceAccounts = ctx.body.replaceAccounts !== false;

  const updatedAt = new Date().toISOString();

  try {
    const profilePath = `core/${userKey}/profile.json`;
    const accountsPrefix = `core/${userKey}/accounts/`;
    const outreachPath = `outreach/${userKey}/state.json`;

    // 1. Save core profile & isolated Behaviour 13 outreach state in parallel
    const topLevelWrites: Promise<void>[] = [];
    if (profile) {
      topLevelWrites.push(
        gcsPutObject(profilePath, JSON.stringify(profile), 'application/json; charset=utf-8', config)
      );
    }
    if (outreachProspects !== undefined || creditLedger !== undefined) {
      const outreachPayload: OutreachCloudState = {
        outreachProspects: outreachProspects ?? [],
        creditLedger: creditLedger ?? [],
        updatedAt,
      };
      topLevelWrites.push(
        gcsPutObject(
          outreachPath,
          JSON.stringify(outreachPayload),
          'application/json; charset=utf-8',
          config
        )
      );
    }

    await Promise.all(topLevelWrites);

    // 2. Save every core account JSON in parallel batches of 5 + prune stale accounts
    let savedAccountsCount = 0;
    if (accounts) {
      const activeAccountPaths = new Set<string>();
      const writeEntries = accounts.map((acc) => {
        const safeAccountId = sanitizePathSegment(String(acc.id), 'acc');
        const objectPath = `${accountsPrefix}${safeAccountId}.json`;
        activeAccountPaths.add(objectPath);
        return { objectPath, acc };
      });

      await runInBatches(writeEntries, 5, ({ objectPath, acc }) =>
        gcsPutObject(objectPath, JSON.stringify(acc), 'application/json; charset=utf-8', config)
      );
      savedAccountsCount = writeEntries.length;

      if (replaceAccounts) {
        const existingPaths = await gcsListPrefix(accountsPrefix, config);
        const stalePaths = existingPaths.filter(
          (path) => path.endsWith('.json') && !activeAccountPaths.has(path)
        );
        if (stalePaths.length > 0) {
          await runInBatches(stalePaths, 5, (stalePath) => gcsDeleteObject(stalePath, config));
        }
      }
    }

    return {
      status: 200,
      data: {
        enabled: true,
        saved: true,
        savedAccountsCount,
        updatedAt,
      },
    };
  } catch (err) {
    return {
      status: 502,
      data: {
        enabled: true,
        saved: false,
        error: `Cloud workspace save failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      },
    };
  }
}

/**
 * POST /api/whyline/media/upload
 * Body: { accountId, kind: 'audio' | 'photo' | 'document', base64Data, mimeType, fileName? }
 */
export async function handleMediaUpload(ctx: RouteContext): Promise<RouteResult> {
  const config = resolveGcsConfig();
  if (!config) {
    return {
      status: 200,
      data: {
        enabled: false,
        uploaded: false,
      },
    };
  }

  const userKey = resolveSafeUserKey(ctx);
  if (!userKey) {
    return {
      status: 400,
      data: {
        enabled: true,
        uploaded: false,
        error: 'Missing user identifier header (x-whyline-user-sub).',
      },
    };
  }

  const rawAccountId = typeof ctx.body.accountId === 'string' ? ctx.body.accountId.trim() : '';
  const rawKind = typeof ctx.body.kind === 'string' ? ctx.body.kind.trim().toLowerCase() : '';
  const rawBase64 = typeof ctx.body.base64Data === 'string' ? ctx.body.base64Data.trim() : '';
  let mimeType =
    typeof ctx.body.mimeType === 'string' && ctx.body.mimeType.trim()
      ? ctx.body.mimeType.trim()
      : 'application/octet-stream';
  const fileName = typeof ctx.body.fileName === 'string' ? ctx.body.fileName.trim() : undefined;

  if (!rawAccountId) {
    return {
      status: 400,
      data: { enabled: true, uploaded: false, error: 'Missing required field: accountId.' },
    };
  }

  const kind: 'audio' | 'photo' | 'document' =
    rawKind === 'audio' || rawKind === 'photo' || rawKind === 'document' ? rawKind : 'document';

  if (!rawBase64) {
    return {
      status: 400,
      data: { enabled: true, uploaded: false, error: 'Missing required field: base64Data.' },
    };
  }

  // Strip optional data URL prefix (`data:audio/webm;base64,...`)
  let pureBase64 = rawBase64;
  const dataUrlMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,(.*)$/is.exec(rawBase64);
  if (dataUrlMatch) {
    if (mimeType === 'application/octet-stream' && dataUrlMatch[1]) {
      mimeType = dataUrlMatch[1].trim();
    }
    pureBase64 = dataUrlMatch[2];
  }

  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(pureBase64);
  } catch {
    return {
      status: 400,
      data: { enabled: true, uploaded: false, error: 'Invalid base64Data payload.' },
    };
  }

  if (bytes.byteLength === 0) {
    return {
      status: 400,
      data: { enabled: true, uploaded: false, error: 'Empty media payload.' },
    };
  }

  const safeAccountId = sanitizePathSegment(rawAccountId, 'acc');
  const ext = resolveSafeExtension(mimeType, fileName);
  const timestamp = Date.now();
  const safeFileId = `${kind}-${timestamp}`;
  const objectPath = `media/${userKey}/${safeAccountId}/${safeFileId}.${ext}`;
  const uploadedAt = new Date().toISOString();

  try {
    await gcsPutObject(objectPath, bytes, mimeType, config);
    return {
      status: 200,
      data: {
        enabled: true,
        uploaded: true,
        objectPath,
        bucket: config.bucket,
        mimeType,
        sizeBytes: bytes.byteLength,
        uploadedAt,
      },
    };
  } catch (err) {
    return {
      status: 502,
      data: {
        enabled: true,
        uploaded: false,
        error: `Cloud media upload failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      },
    };
  }
}

/**
 * POST /api/whyline/media/download
 * Body: { objectPath: string }
 */
export async function handleMediaDownload(ctx: RouteContext): Promise<RouteResult> {
  const config = resolveGcsConfig();
  if (!config) {
    return {
      status: 200,
      data: {
        enabled: false,
        ok: false,
        error: 'Google Cloud Storage is not configured.',
      },
    };
  }

  const userKey = resolveSafeUserKey(ctx);
  if (!userKey) {
    return {
      status: 400,
      data: {
        ok: false,
        error: 'Missing user identifier header (x-whyline-user-sub).',
      },
    };
  }

  const objectPath = typeof ctx.body.objectPath === 'string' ? ctx.body.objectPath.trim() : '';
  const allowedPrefix = `media/${userKey}/`;

  // Strict cross-user isolation & path-traversal check
  if (
    !objectPath ||
    !objectPath.startsWith(allowedPrefix) ||
    objectPath.includes('..') ||
    objectPath.includes('\\')
  ) {
    return {
      status: 403,
      data: {
        ok: false,
        error: 'Access denied: requested media object is outside your isolated user namespace.',
      },
    };
  }

  try {
    const media = await gcsGetBytes(objectPath, config);
    if (!media) {
      return {
        status: 404,
        data: {
          ok: false,
          error: 'Requested media object was not found in cloud storage.',
        },
      };
    }

    return {
      status: 200,
      data: {
        ok: true,
        base64Data: bytesToBase64(media.bytes),
        mimeType: media.contentType,
      },
    };
  } catch (err) {
    return {
      status: 502,
      data: {
        ok: false,
        error: `Cloud media download failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      },
    };
  }
}
