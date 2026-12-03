// ============================================================================
// WhyLine Server Route: Google Identity Services ID Token Verification
// Endpoint: POST /api/whyline/auth/google
// Verifies Google ID tokens via https://oauth2.googleapis.com/tokeninfo
// and optionally enforces GOOGLE_CLIENT_ID / VITE_GOOGLE_CLIENT_ID audience.
// ============================================================================

import type { RouteContext, RouteResult } from './hubspot';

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
      },
    },
  };
}
