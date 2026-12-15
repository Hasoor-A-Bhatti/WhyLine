/// <reference path="./nodeBuiltins.d.ts" />
// ============================================================================
// WhyLine Server Route: Google & Microsoft Entra ID Token Verification
// Endpoints:
//   - POST /api/whyline/auth/google
//   - POST /api/whyline/auth/microsoft
// ============================================================================

import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { RouteContext, RouteResult } from './hubspot';

declare module 'node:crypto' {
  export function createPublicKey(key: {
    key: JsonWebKey;
    format: 'jwk';
  }): unknown;
  export function verify(
    algorithm: string | null | undefined,
    data: Uint8Array,
    key: unknown,
    signature: Uint8Array
  ): boolean;
}

interface GoogleTokenInfoResponse {
  iss?: string;
  azp?: string;
  aud?: string;
  sub?: string;
  hd?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
  given_name?: string;
  family_name?: string;
  exp?: string | number;
  iat?: string | number;
  error?: string;
  error_description?: string;
}

const VALID_GOOGLE_ISSUERS = new Set([
  'https://accounts.google.com',
  'accounts.google.com',
]);

function getEnv(key: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return (env?.[key] || '').trim();
}

function resolveExpectedClientId(bodyClientId: string): string {
  const serverClientId = getEnv('GOOGLE_CLIENT_ID') || getEnv('VITE_GOOGLE_CLIENT_ID');
  if (serverClientId) return serverClientId;
  return bodyClientId.trim();
}

/**
 * POST /api/whyline/auth/google
 * Body: { credential?: string, idToken?: string, id_token?: string, clientId?: string }
 */
export async function handleGoogleAuthVerify(ctx: RouteContext): Promise<RouteResult> {
  const rawToken =
    typeof ctx.body.credential === 'string'
      ? ctx.body.credential
      : typeof ctx.body.idToken === 'string'
        ? ctx.body.idToken
        : typeof ctx.body.id_token === 'string'
          ? ctx.body.id_token
          : '';

  const idToken = rawToken.trim();
  if (!idToken || idToken.split('.').length !== 3) {
    return {
      status: 400,
      data: {
        verified: false,
        error: 'Missing or malformed Google ID token.',
      },
    };
  }

  const bodyClientId = typeof ctx.body.clientId === 'string' ? ctx.body.clientId.trim() : '';
  const expectedClientId = resolveExpectedClientId(bodyClientId);

  let tokenInfo: GoogleTokenInfoResponse;
  try {
    const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    const response = await fetch(verifyUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });

    const parsed = (await response.json().catch(() => ({}))) as GoogleTokenInfoResponse;

    if (!response.ok) {
      return {
        status: 401,
        data: {
          verified: false,
          error: parsed.error_description || parsed.error || 'Google rejected the ID token.',
        },
      };
    }

    tokenInfo = parsed;
  } catch (err) {
    return {
      status: 503,
      data: {
        verified: false,
        offline: true,
        error: `Unable to reach Google token verification service: ${
          err instanceof Error ? err.message : 'network error'
        }`,
      },
    };
  }

  // Validate issuer
  if (tokenInfo.iss && !VALID_GOOGLE_ISSUERS.has(tokenInfo.iss)) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Token issuer is not Google.',
      },
    };
  }

  // Validate expiration
  if (tokenInfo.exp !== undefined) {
    const expSec = Number(tokenInfo.exp);
    if (!Number.isNaN(expSec) && expSec * 1000 <= Date.now()) {
      return {
        status: 401,
        data: {
          verified: false,
          error: 'Google ID token has expired. Please sign in again.',
        },
      };
    }
  }

  // Validate audience when configured (GOOGLE_CLIENT_ID / VITE_GOOGLE_CLIENT_ID / clientId)
  if (expectedClientId && tokenInfo.aud && tokenInfo.aud !== expectedClientId) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Google ID token audience does not match the configured Google Client ID.',
      },
    };
  }

  const sub = String(tokenInfo.sub || '').trim();
  const email = String(tokenInfo.email || '').trim();
  if (!sub || !email) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Google ID token is missing required user identity claims.',
      },
    };
  }

  const emailVerified =
    tokenInfo.email_verified === true ||
    String(tokenInfo.email_verified || '').toLowerCase() === 'true';

  return {
    status: 200,
    data: {
      verified: true,
      user: {
        sub,
        email,
        name: String(tokenInfo.name || tokenInfo.given_name || email).trim(),
        givenName: tokenInfo.given_name ? String(tokenInfo.given_name).trim() : undefined,
        familyName: tokenInfo.family_name ? String(tokenInfo.family_name).trim() : undefined,
        picture: tokenInfo.picture ? String(tokenInfo.picture).trim() : undefined,
        emailVerified,
        hd: tokenInfo.hd ? String(tokenInfo.hd).trim() : undefined,
        provider: 'google',
      },
    },
  };
}

interface MicrosoftJwtPayload {
  iss?: string;
  sub?: string;
  oid?: string;
  aud?: string | string[];
  tid?: string;
  email?: string;
  preferred_username?: string;
  upn?: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
  email_verified?: boolean | string;
  exp?: number | string;
  nbf?: number | string;
  iat?: number | string;
}

interface NodeBufferStatic {
  from(
    input: string,
    encoding?: string
  ): Uint8Array & { toString(encoding?: string): string };
}

interface MicrosoftJwk extends JsonWebKey {
  kid?: string;
  kty?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
}

interface MicrosoftJwksResponse {
  keys?: MicrosoftJwk[];
}

const MICROSOFT_JWKS_URL = 'https://login.microsoftonline.com/common/discovery/v2.0/keys';
const MICROSOFT_JWKS_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

let cachedMicrosoftJwks: { keys: MicrosoftJwk[]; fetchedAt: number } | null = null;

function decodeBase64UrlBytes(segment: string): Uint8Array | null {
  try {
    if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) return null;
    let base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    if (pad) {
      base64 += '='.repeat(4 - pad);
    }
    const NodeBuf = (globalThis as { Buffer?: NodeBufferStatic }).Buffer;
    if (NodeBuf) {
      return NodeBuf.from(base64, 'base64');
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function encodeUtf8Bytes(input: string): Uint8Array {
  const NodeBuf = (globalThis as { Buffer?: NodeBufferStatic }).Buffer;
  if (NodeBuf) {
    return NodeBuf.from(input, 'utf8');
  }
  return new TextEncoder().encode(input);
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const bytes = decodeBase64UrlBytes(segment);
    if (!bytes) return null;
    const jsonText = new TextDecoder('utf-8').decode(bytes);
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function fetchMicrosoftJwks(forceRefresh = false): Promise<MicrosoftJwk[]> {
  if (
    !forceRefresh &&
    cachedMicrosoftJwks &&
    Date.now() - cachedMicrosoftJwks.fetchedAt < MICROSOFT_JWKS_TTL_MS
  ) {
    return cachedMicrosoftJwks.keys;
  }

  const response = await fetch(MICROSOFT_JWKS_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(`Microsoft JWKS endpoint returned HTTP ${response.status}`);
  }

  const parsed = (await response.json().catch(() => ({}))) as MicrosoftJwksResponse;
  if (!Array.isArray(parsed.keys) || parsed.keys.length === 0) {
    throw new Error('Microsoft JWKS response did not contain signing keys.');
  }

  cachedMicrosoftJwks = {
    keys: parsed.keys,
    fetchedAt: Date.now(),
  };
  return parsed.keys;
}

async function findMicrosoftSigningJwk(kid: string): Promise<MicrosoftJwk | null> {
  const keys = await fetchMicrosoftJwks(false);
  const matched = keys.find(
    (k) => k.kid === kid && k.kty === 'RSA' && Boolean(k.n) && Boolean(k.e)
  );
  if (matched) return matched;

  // Unknown kid may indicate Microsoft key rotation; force a fresh JWKS fetch once.
  const refreshedKeys = await fetchMicrosoftJwks(true);
  return (
    refreshedKeys.find(
      (k) => k.kid === kid && k.kty === 'RSA' && Boolean(k.n) && Boolean(k.e)
    ) || null
  );
}

function isValidMicrosoftIssuer(iss: string): boolean {
  const clean = iss.trim();
  return (
    /^https:\/\/login\.microsoftonline\.com\/[^/]+\/v2\.0\/?$/i.test(clean) ||
    /^https:\/\/sts\.windows\.net\/[^/]+\/?$/i.test(clean)
  );
}

function resolveExpectedMicrosoftClientId(bodyClientId: string): string {
  const serverClientId =
    getEnv('MICROSOFT_CLIENT_ID') || getEnv('VITE_MICROSOFT_CLIENT_ID');
  if (serverClientId) return serverClientId;
  return bodyClientId.trim();
}

/**
 * POST /api/whyline/auth/microsoft
 * Body: { credential?: string, idToken?: string, id_token?: string, clientId?: string }
 */
export async function handleMicrosoftAuthVerify(ctx: RouteContext): Promise<RouteResult> {
  const rawToken =
    typeof ctx.body.credential === 'string'
      ? ctx.body.credential
      : typeof ctx.body.idToken === 'string'
        ? ctx.body.idToken
        : typeof ctx.body.id_token === 'string'
          ? ctx.body.id_token
          : '';

  const idToken = rawToken.trim();
  const parts = idToken.split('.');
  if (!idToken || parts.length !== 3) {
    return {
      status: 400,
      data: {
        verified: false,
        error: 'Missing or malformed Microsoft ID token.',
      },
    };
  }

  const header = decodeBase64UrlJson(parts[0]);
  const payload = decodeBase64UrlJson(parts[1]) as MicrosoftJwtPayload | null;
  if (!header || !payload) {
    return {
      status: 400,
      data: {
        verified: false,
        error: 'Unable to decode Microsoft ID token.',
      },
    };
  }

  const alg = typeof header.alg === 'string' ? header.alg.trim() : '';
  if (alg !== 'RS256') {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Microsoft ID token uses an unsupported signature algorithm.',
      },
    };
  }

  const kid = typeof header.kid === 'string' ? header.kid.trim() : '';
  const signatureBuf = decodeBase64UrlBytes(parts[2]);
  if (!kid || !signatureBuf || signatureBuf.byteLength === 0) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Invalid Microsoft ID token signature.',
      },
    };
  }

  let signingJwk: MicrosoftJwk | null;
  try {
    signingJwk = await findMicrosoftSigningJwk(kid);
  } catch (err) {
    return {
      status: 503,
      data: {
        verified: false,
        offline: true,
        error: `Unable to reach Microsoft JWKS verification service: ${
          err instanceof Error ? err.message : 'network error'
        }`,
      },
    };
  }

  if (!signingJwk) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Invalid Microsoft ID token signature.',
      },
    };
  }

  const signingInput = `${parts[0]}.${parts[1]}`;
  let signatureValid = false;
  try {
    const publicKey = createPublicKey({
      key: signingJwk as JsonWebKey,
      format: 'jwk',
    });
    signatureValid = cryptoVerify(
      'RSA-SHA256',
      encodeUtf8Bytes(signingInput),
      publicKey,
      signatureBuf
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Invalid Microsoft ID token signature.',
      },
    };
  }

  const iss = typeof payload.iss === 'string' ? payload.iss.trim() : '';
  if (!iss || !isValidMicrosoftIssuer(iss)) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Token issuer is not Microsoft Entra ID.',
      },
    };
  }

  const nowMs = Date.now();
  const expSec = Number(payload.exp);
  if (payload.exp === undefined || Number.isNaN(expSec) || expSec * 1000 <= nowMs) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Microsoft ID token has expired. Please sign in again.',
      },
    };
  }

  if (payload.nbf !== undefined) {
    const nbfSec = Number(payload.nbf);
    if (!Number.isNaN(nbfSec) && (nbfSec - 60) * 1000 > nowMs) {
      return {
        status: 401,
        data: {
          verified: false,
          error: 'Microsoft ID token is not yet valid.',
        },
      };
    }
  }

  const bodyClientId = typeof ctx.body.clientId === 'string' ? ctx.body.clientId.trim() : '';
  const expectedClientId = resolveExpectedMicrosoftClientId(bodyClientId);
  if (expectedClientId && payload.aud !== undefined) {
    const audiences = Array.isArray(payload.aud)
      ? payload.aud.map((a) => String(a).trim())
      : [String(payload.aud).trim()];
    if (!audiences.includes(expectedClientId)) {
      return {
        status: 401,
        data: {
          verified: false,
          error: 'Microsoft ID token audience does not match the configured Application (client) ID.',
        },
      };
    }
  }

  const sub = String(payload.sub || payload.oid || '').trim();
  const email = String(
    payload.email || payload.preferred_username || payload.upn || ''
  ).trim();
  if (!sub || !email) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Microsoft ID token is missing required user identity claims.',
      },
    };
  }

  const rawName = String(payload.name || '').trim();
  const givenName = payload.given_name
    ? String(payload.given_name).trim()
    : rawName
      ? rawName.split(/\s+/)[0]
      : undefined;
  const familyName = payload.family_name
    ? String(payload.family_name).trim()
    : rawName && rawName.includes(' ')
      ? rawName.split(/\s+/).slice(1).join(' ')
      : undefined;
  const displayName =
    rawName || [givenName, familyName].filter(Boolean).join(' ') || email;
  const emailVerified =
    payload.email_verified === false ||
    String(payload.email_verified || '').toLowerCase() === 'false'
      ? false
      : true;

  return {
    status: 200,
    data: {
      verified: true,
      user: {
        sub,
        email,
        name: displayName,
        givenName,
        familyName,
        picture: typeof payload.picture === 'string' && payload.picture.trim()
          ? payload.picture.trim()
          : undefined,
        emailVerified,
        hd: typeof payload.tid === 'string' && payload.tid.trim() ? payload.tid.trim() : undefined,
        provider: 'microsoft',
      },
    },
  };
}
