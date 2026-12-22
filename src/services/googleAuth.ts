// ============================================================================
// WhyLine Authentication Client Service (Google SSO & Universal Work Email)
// Handles:
//   - Google ID token verification via POST /api/whyline/auth/google
//     (with graceful client-side JWT payload decode fallback if offline)
//   - Universal corporate work-email 6-digit code sign-in via:
//       POST /api/whyline/auth/email/request-code
//       POST /api/whyline/auth/email/verify-code
//   - Session persistence in localStorage (`whyline_auth_user`)
//   - Client ID resolution: `import.meta.env.VITE_GOOGLE_CLIENT_ID` first,
//     with runtime `localStorage` (`whyline_google_client_id`) override fallback
//   - Clean sign-out for both Google and Work Email sessions
// ============================================================================

export const AUTH_USER_STORAGE_KEY = 'whyline_auth_user';
export const GOOGLE_CLIENT_ID_STORAGE_KEY = 'whyline_google_client_id';

export interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
  clientId?: string;
}

export interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
  context?: 'signin' | 'signup' | 'use';
  ux_mode?: 'popup' | 'redirect';
  itp_support?: boolean;
}

export interface GoogleRenderButtonOptions {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  logo_alignment?: 'left' | 'center';
  width?: number | string;
  locale?: string;
}

export interface GoogleAccountsIdApi {
  initialize: (config: GoogleIdConfiguration) => void;
  renderButton: (parent: HTMLElement, options: GoogleRenderButtonOptions) => void;
  prompt: (momentListener?: (notification: unknown) => void) => void;
  disableAutoSelect: () => void;
  cancel: () => void;
  revoke: (hint: string, callback?: (done: { successful: boolean; error?: string }) => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsIdApi;
      };
    };
  }
}

export interface GoogleAuthUser {
  sub: string;
  email: string;
  name: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
  emailVerified: boolean;
  hd?: string;
  provider?: 'google' | 'email';
  authMode: 'google_verified' | 'google_local_jwt' | 'email_verified' | 'demo';
  signedInAt: string;
}

export interface WorkEmailCodeResponse {
  sent: boolean;
  delivery: 'email' | 'pilot_preview';
  challengeToken: string;
  expiresInSec: number;
  email: string;
  pilotCode?: string;
  notice?: string;
}

interface BackendVerifyResponse {
  verified?: boolean;
  offline?: boolean;
  error?: string;
  user?: {
    sub: string;
    email: string;
    name: string;
    givenName?: string;
    familyName?: string;
    picture?: string;
    emailVerified?: boolean;
    hd?: string;
    provider?: 'google' | 'email';
  };
}

interface BackendEmailRequestResponse {
  sent?: boolean;
  delivery?: 'email' | 'pilot_preview';
  challengeToken?: string;
  expiresInSec?: number;
  email?: string;
  pilotCode?: string;
  notice?: string;
  error?: string;
}

export function getEnvGoogleClientId(): string {
  const val = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';
  return val.trim();
}

export function getStoredGoogleClientId(): string {
  try {
    return (localStorage.getItem(GOOGLE_CLIENT_ID_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function getEffectiveGoogleClientId(): string {
  return getEnvGoogleClientId() || getStoredGoogleClientId();
}

export function saveRuntimeGoogleClientId(clientId: string): string {
  const cleaned = clientId.trim();
  try {
    if (cleaned) {
      localStorage.setItem(GOOGLE_CLIENT_ID_STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(GOOGLE_CLIENT_ID_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return cleaned;
}

export function clearRuntimeGoogleClientId(): void {
  try {
    localStorage.removeItem(GOOGLE_CLIENT_ID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isStrictGoogleSsoRequired(): boolean {
  const raw = String(import.meta.env.VITE_REQUIRE_GOOGLE_SSO ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export function isLikelyGoogleClientId(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length >= 20 && trimmed.endsWith('.apps.googleusercontent.com');
}

export function getStoredAuthUser(): GoogleAuthUser | null {
  try {
    const raw = localStorage.getItem(AUTH_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleAuthUser> & {
      provider?: string;
      authMode?: string;
    };
    if (!parsed || typeof parsed !== 'object' || !parsed.email || !parsed.sub) {
      return null;
    }
    if (isStrictGoogleSsoRequired() && parsed.authMode === 'demo') {
      return null;
    }

    const isKnownAuthMode =
      parsed.authMode === 'google_verified' ||
      parsed.authMode === 'google_local_jwt' ||
      parsed.authMode === 'email_verified' ||
      parsed.authMode === 'demo';
    if (parsed.authMode && !isKnownAuthMode) {
      return null;
    }

    const authMode: GoogleAuthUser['authMode'] = isKnownAuthMode
      ? (parsed.authMode as GoogleAuthUser['authMode'])
      : 'google_local_jwt';

    const provider: GoogleAuthUser['provider'] =
      parsed.provider === 'google' || parsed.provider === 'email'
        ? parsed.provider
        : authMode === 'email_verified'
          ? 'email'
          : authMode === 'google_verified' || authMode === 'google_local_jwt'
            ? 'google'
            : undefined;

    return {
      sub: String(parsed.sub),
      email: String(parsed.email),
      name: String(parsed.name || parsed.email),
      givenName: parsed.givenName ? String(parsed.givenName) : undefined,
      familyName: parsed.familyName ? String(parsed.familyName) : undefined,
      picture: parsed.picture ? String(parsed.picture) : undefined,
      emailVerified: Boolean(parsed.emailVerified),
      hd: parsed.hd ? String(parsed.hd) : undefined,
      provider,
      authMode,
      signedInAt: String(parsed.signedInAt || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function saveStoredAuthUser(user: GoogleAuthUser): void {
  try {
    localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user));
  } catch {
    // ignore storage quota errors
  }
}

export function clearStoredAuthUser(): void {
  try {
    localStorage.removeItem(AUTH_USER_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function createDemoAuthUser(): GoogleAuthUser {
  const demoUser: GoogleAuthUser = {
    sub: 'whyline-local-demo',
    email: 'demo@whyline.ai',
    name: 'Executive Demo',
    givenName: 'Demo',
    emailVerified: true,
    authMode: 'demo',
    signedInAt: new Date().toISOString(),
  };
  saveStoredAuthUser(demoUser);
  return demoUser;
}

export function getUserInitials(user: GoogleAuthUser): string {
  const source = (user.name || user.email || 'WL').trim();
  const words = source
    .replace(/@.*$/, '')
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function getUserDisplayFirstName(user: GoogleAuthUser): string {
  if (user.givenName && user.givenName.trim()) {
    return user.givenName.trim();
  }
  const trimmedName = (user.name || '').trim();
  if (trimmedName) {
    return trimmedName.split(/\s+/)[0];
  }
  return user.email.split('@')[0] || 'Account';
}

/**
 * Safely decodes the middle JWT payload segment (UTF-8 aware base64url).
 */
export function decodeGoogleJwtPayload(credential: string): Record<string, unknown> | null {
  try {
    const parts = credential.split('.');
    if (parts.length !== 3) return null;
    let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    if (pad) {
      base64 += '='.repeat(4 - pad);
    }
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const jsonText = new TextDecoder('utf-8').decode(bytes);
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function buildLocalJwtUser(credential: string): GoogleAuthUser {
  const payload = decodeGoogleJwtPayload(credential);
  if (!payload) {
    throw new Error('Unable to decode Google sign-in credential.');
  }

  const exp = typeof payload.exp === 'number' ? payload.exp : Number(payload.exp);
  if (!Number.isNaN(exp) && exp > 0 && exp * 1000 <= Date.now()) {
    throw new Error('Google sign-in credential has expired. Please try again.');
  }

  const sub = String(payload.sub || '').trim();
  const email = String(payload.email || '').trim();
  if (!sub || !email) {
    throw new Error('Google sign-in credential is missing email or account identifier.');
  }

  return {
    sub,
    email,
    name: String(payload.name || payload.given_name || email).trim(),
    givenName: payload.given_name ? String(payload.given_name).trim() : undefined,
    familyName: payload.family_name ? String(payload.family_name).trim() : undefined,
    picture: payload.picture ? String(payload.picture).trim() : undefined,
    emailVerified:
      payload.email_verified === true ||
      String(payload.email_verified || '').toLowerCase() === 'true',
    hd: payload.hd ? String(payload.hd).trim() : undefined,
    provider: 'google',
    authMode: 'google_local_jwt',
    signedInAt: new Date().toISOString(),
  };
}

/**
 * Verifies a Google GIS ID token against `/api/whyline/auth/google`.
 * Gracefully falls back to client-side JWT payload decode when offline or
 * running without a live backend connection to oauth2.googleapis.com.
 */
export async function verifyGoogleCredential(
  credential: string,
  clientId?: string
): Promise<GoogleAuthUser> {
  const token = credential.trim();
  if (!token) {
    throw new Error('Google did not return a sign-in credential.');
  }

  let shouldFallbackToLocalJwt = false;

  try {
    const res = await fetch('/api/whyline/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        credential: token,
        clientId: clientId || getEffectiveGoogleClientId() || undefined,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as BackendVerifyResponse;

    if (res.ok && data.verified && data.user) {
      const verifiedUser: GoogleAuthUser = {
        sub: data.user.sub,
        email: data.user.email,
        name: data.user.name || data.user.email,
        givenName: data.user.givenName,
        familyName: data.user.familyName,
        picture: data.user.picture,
        emailVerified: Boolean(data.user.emailVerified),
        hd: data.user.hd,
        provider: 'google',
        authMode: 'google_verified',
        signedInAt: new Date().toISOString(),
      };
      saveStoredAuthUser(verifiedUser);
      return verifiedUser;
    }

    // Explicit invalid/expired/audience-mismatch rejection from backend must NOT be bypassed
    if (res.status === 400 || res.status === 401) {
      throw new Error(data.error || 'Google sign-in token verification failed.');
    }

    // 503 (offline/unreachable oauth2.googleapis.com), 404 (static host), or 5xx -> graceful fallback
    shouldFallbackToLocalJwt = true;
  } catch (err) {
    // Re-throw explicit validation errors from above
    if (
      err instanceof Error &&
      !err.message.toLowerCase().includes('fetch') &&
      !err.message.toLowerCase().includes('network') &&
      !shouldFallbackToLocalJwt
    ) {
      throw err;
    }
    shouldFallbackToLocalJwt = true;
  }

  if (shouldFallbackToLocalJwt) {
    const fallbackUser = buildLocalJwtUser(token);
    saveStoredAuthUser(fallbackUser);
    return fallbackUser;
  }

  throw new Error('Unable to complete Google sign-in.');
}

/**
 * Requests a 6-digit corporate work-email verification code via
 * `POST /api/whyline/auth/email/request-code`.
 */
export async function requestWorkEmailCode(
  email: string,
  fullName?: string
): Promise<WorkEmailCodeResponse> {
  const cleanedEmail = email.trim().toLowerCase();
  const cleanedName = fullName ? fullName.trim() : '';
  if (!cleanedEmail) {
    throw new Error('Please enter your work email address.');
  }

  const res = await fetch('/api/whyline/auth/email/request-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: cleanedEmail,
      name: cleanedName || undefined,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as BackendEmailRequestResponse;

  if (!res.ok || !data.sent || !data.challengeToken) {
    throw new Error(data.error || 'Unable to send verification code. Please try again.');
  }

  return {
    sent: true,
    delivery: data.delivery === 'email' ? 'email' : 'pilot_preview',
    challengeToken: data.challengeToken,
    expiresInSec: typeof data.expiresInSec === 'number' ? data.expiresInSec : 600,
    email: data.email || cleanedEmail,
    pilotCode: data.pilotCode,
    notice: data.notice,
  };
}

/**
 * Verifies a 6-digit work-email sign-in code via
 * `POST /api/whyline/auth/email/verify-code`, persists the authenticated user,
 * and returns the `GoogleAuthUser` session object.
 */
export async function verifyWorkEmailCode(params: {
  email: string;
  code: string;
  challengeToken: string;
  fullName?: string;
}): Promise<GoogleAuthUser> {
  const cleanedEmail = params.email.trim().toLowerCase();
  const cleanedCode = params.code.replace(/[\s-]+/g, '').trim();
  const challengeToken = params.challengeToken.trim();
  const cleanedName = params.fullName ? params.fullName.trim() : '';

  if (!cleanedEmail) {
    throw new Error('Please enter your work email address.');
  }
  if (!/^\d{6}$/.test(cleanedCode)) {
    throw new Error('Please enter the 6-digit verification code.');
  }
  if (!challengeToken) {
    throw new Error('Verification session expired. Please request a new code.');
  }

  const res = await fetch('/api/whyline/auth/email/verify-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: cleanedEmail,
      code: cleanedCode,
      challengeToken,
      name: cleanedName || undefined,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as BackendVerifyResponse;

  if (!res.ok || !data.verified || !data.user) {
    throw new Error(data.error || 'Invalid or expired verification code. Please try again.');
  }

  const verifiedUser: GoogleAuthUser = {
    sub: data.user.sub,
    email: data.user.email,
    name: data.user.name || data.user.email,
    givenName: data.user.givenName,
    familyName: data.user.familyName,
    picture: data.user.picture,
    emailVerified: data.user.emailVerified !== false,
    hd: data.user.hd,
    provider: 'email',
    authMode: 'email_verified',
    signedInAt: new Date().toISOString(),
  };

  saveStoredAuthUser(verifiedUser);
  return verifiedUser;
}

/**
 * Waits for Google Identity Services (`window.google.accounts.id`) to finish loading.
 */
export function waitForGoogleIdentityScript(timeoutMs = 8000): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.google?.accounts?.id) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="accounts.google.com/gsi/client"]'
    );

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    const started = Date.now();
    const interval = window.setInterval(() => {
      if (window.google?.accounts?.id) {
        window.clearInterval(interval);
        resolve(true);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        window.clearInterval(interval);
        resolve(false);
      }
    }, 100);
  });
}

const OAUTH_STATE_KEY = 'whyline_oauth_state';
const OAUTH_NONCE_KEY = 'whyline_oauth_nonce';

function generateRandomToken(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Initiates standard Google OAuth 2.0 / OpenID Connect full-page redirect
 * (`response_type=id_token`). Works reliably across iOS Safari, Safari Private Mode,
 * in-app browsers, Chrome, and desktop without cross-origin iframes or popups.
 */
export function startGoogleOAuthRedirect(clientId: string): void {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Google OAuth Client ID is not configured.');
  }

  const state = `google:${generateRandomToken(16)}`;
  const nonce = generateRandomToken(16);
  try {
    sessionStorage.setItem(OAUTH_STATE_KEY, state);
    sessionStorage.setItem(OAUTH_NONCE_KEY, nonce);
  } catch {
    // sessionStorage may be unavailable in restricted contexts
  }

  const redirectUri = window.location.origin;
  const params = new URLSearchParams({
    client_id: cleanClientId,
    redirect_uri: redirectUri,
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce,
    state,
    prompt: 'select_account',
  });

  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

export interface GoogleOAuthHashResult {
  idToken?: string;
  error?: string;
}

/**
 * Extracts and clears `#id_token=...` or `#error=...` returned by Google's OAuth 2.0 redirect.
 */
export function consumeGoogleOAuthRedirectHash(): GoogleOAuthHashResult | null {
  if (typeof window === 'undefined') return null;
  const rawHash = window.location.hash || '';
  if (!rawHash || rawHash.length <= 1) return null;

  const params = new URLSearchParams(rawHash.slice(1));
  const idToken = params.get('id_token')?.trim() || '';
  const error = params.get('error')?.trim() || '';
  const errorDesc = params.get('error_description')?.trim() || '';
  const returnedState = params.get('state')?.trim() || '';

  if (!idToken && !error) return null;

  // Clean token/error out of URL immediately
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    // ignore history errors
  }

  let expectedState = '';
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_KEY) || '';
    sessionStorage.removeItem(OAUTH_STATE_KEY);
    sessionStorage.removeItem(OAUTH_NONCE_KEY);
  } catch {
    // ignore storage errors
  }

  if (error) {
    if (error === 'access_denied') {
      return { error: 'Google sign-in was cancelled. Please try again.' };
    }
    return { error: errorDesc || `Google sign-in failed (${error}).` };
  }

  if (expectedState && returnedState && expectedState !== returnedState) {
    return { error: 'Sign-in session mismatch. Please tap Continue with Google again.' };
  }

  return { idToken };
}

/**
 * Signs out the active user (Google or Work Email), disables GIS auto-select,
 * and clears local session storage.
 */
export function signOutGoogleUser(): void {
  try {
    window.google?.accounts?.id?.disableAutoSelect();
    window.google?.accounts?.id?.cancel();
  } catch {
    // GIS script might not be loaded (e.g., work-email, offline, or demo session)
  }
  clearStoredAuthUser();
}
