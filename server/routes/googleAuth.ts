/// <reference path="./nodeBuiltins.d.ts" />
// ============================================================================
// WhyLine Server Route: Google SSO & Universal Work-Email Auth
// Endpoints:
//   - POST /api/whyline/auth/google
//   - POST /api/whyline/auth/email/request-code
//   - POST /api/whyline/auth/email/verify-code
// ============================================================================

import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RouteContext, RouteResult } from './hubspot';

declare module 'node:crypto' {
  export interface Hmac {
    update(data: string | Uint8Array, inputEncoding?: 'utf8' | 'ascii' | 'latin1'): Hmac;
    digest(encoding: 'hex' | 'base64' | 'base64url'): string;
  }

  export function createHmac(algorithm: string, key: string | Uint8Array): Hmac;
  export function randomBytes(
    size: number
  ): Uint8Array & { toString(encoding?: 'hex' | 'base64' | 'base64url'): string };
  export function randomInt(min: number, max: number): number;
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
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

interface EmailChallengePayload {
  email: string;
  name?: string;
  codeHash: string;
  salt: string;
  exp: number;
}

interface NodeBufferStatic {
  from(
    input: string,
    encoding?: string
  ): Uint8Array & { toString(encoding?: string): string };
}

interface NodeProcessLike {
  env?: Record<string, string | undefined>;
  cwd?: () => string;
}

const VALID_GOOGLE_ISSUERS = new Set([
  'https://accounts.google.com',
  'accounts.google.com',
]);

const EMAIL_CODE_TTL_SEC = 600; // 10 minutes
const EMAIL_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

let cachedLocalEnv: Record<string, string> | null = null;
let localEnvLoadedAt = 0;
const LOCAL_ENV_CACHE_MS = 15000;

function getNodeProcess(): NodeProcessLike | undefined {
  return (globalThis as { process?: NodeProcessLike }).process;
}

function getNodeBuffer(): NodeBufferStatic | undefined {
  return (globalThis as { Buffer?: NodeBufferStatic }).Buffer;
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
 * Lazily reads `.env` and `.env.local` for local Vite dev servers when
 * server-only env vars are not already injected into `process.env`.
 * Safely no-ops on Vercel/serverless environments where local env files are absent.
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

function getEnv(key: string): string {
  const processVal = (getNodeProcess()?.env?.[key] || '').trim();
  if (processVal) return processVal;
  const localEnv = loadLocalEnvFallback();
  return (localEnv[key] || '').trim();
}

function resolveExpectedClientId(bodyClientId: string): string {
  const serverClientId = getEnv('GOOGLE_CLIENT_ID') || getEnv('VITE_GOOGLE_CLIENT_ID');
  if (serverClientId) return serverClientId;
  return bodyClientId.trim();
}

function resolveEmailSigningSecret(): string {
  return (
    getEnv('AUTH_EMAIL_SECRET') ||
    getEnv('GOOGLE_CLIENT_ID') ||
    getEnv('VITE_GOOGLE_CLIENT_ID') ||
    getEnv('GEMINI_API_KEY') ||
    'whyline-stateless-email-auth-v1-secret'
  );
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function encodeUtf8Bytes(input: string): Uint8Array {
  const NodeBuf = getNodeBuffer();
  if (NodeBuf) {
    return NodeBuf.from(input, 'utf8');
  }
  return new TextEncoder().encode(input);
}

function encodeBase64UrlJson(value: unknown): string {
  const json = JSON.stringify(value);
  const NodeBuf = getNodeBuffer();
  if (NodeBuf) {
    return NodeBuf.from(json, 'utf8').toString('base64url');
  }
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) return null;
    const NodeBuf = getNodeBuffer();
    let jsonText: string;
    if (NodeBuf) {
      jsonText = NodeBuf.from(segment, 'base64url').toString('utf8');
    } else {
      let base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
      const pad = base64.length % 4;
      if (pad) {
        base64 += '='.repeat(4 - pad);
      }
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      jsonText = new TextDecoder('utf-8').decode(bytes);
    }
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = encodeUtf8Bytes(a);
  const bufB = encodeUtf8Bytes(b);
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

function signChallengeSegment(payloadB64: string): string {
  return createHmac('sha256', resolveEmailSigningSecret())
    .update(payloadB64, 'utf8')
    .digest('base64url');
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmail(email: string): boolean {
  return email.length > 0 && email.length <= 254 && EMAIL_REGEX.test(email);
}

function normalizeDisplayNameInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 120);
}

function capitalizeWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function deriveUserNameParts(
  email: string,
  providedName?: string
): { name: string; givenName?: string; familyName?: string } {
  const cleanProvided = normalizeDisplayNameInput(providedName);
  if (cleanProvided) {
    const tokens = cleanProvided.split(/\s+/).filter(Boolean);
    const givenName = tokens[0];
    const familyName = tokens.length > 1 ? tokens.slice(1).join(' ') : undefined;
    return {
      name: cleanProvided,
      givenName,
      familyName,
    };
  }

  const localPart = email.split('@')[0] || '';
  const rawTokens = localPart
    .split(/[._+-]+/)
    .map((t) => t.replace(/[^a-zA-Z0-9]/g, '').trim())
    .filter(Boolean);

  if (rawTokens.length === 0) {
    return { name: email };
  }

  const formatted = rawTokens.map(capitalizeWord);
  const givenName = formatted[0];
  const familyName = formatted.length > 1 ? formatted.slice(1).join(' ') : undefined;
  return {
    name: formatted.join(' '),
    givenName,
    familyName,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSignInEmailContent(params: {
  code: string;
  email: string;
  recipientName?: string;
}): { subject: string; html: string; text: string } {
  const greetingName = params.recipientName
    ? params.recipientName.split(/\s+/)[0]
    : '';
  const subject = `Your WhyLine sign-in code: ${params.code}`;
  const greetingLine = greetingName ? `Hi ${greetingName},` : 'Hello,';

  const text = [
    greetingLine,
    '',
    `Your WhyLine verification code is: ${params.code}`,
    '',
    'Enter this 6-digit code in WhyLine to finish signing in. The code expires in 10 minutes.',
    '',
    'If you did not request this sign-in code, you can safely ignore this email.',
    '',
    '— WhyLine Executive Deal Intelligence',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#F8F9FC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="background:#110F18;padding:24px 28px;border-bottom:2px solid #8B5CF6;">
          <div style="font-size:15px;font-weight:700;letter-spacing:0.18em;color:#F8F9FC;text-transform:uppercase;">WHYLINE</div>
          <div style="margin-top:4px;font-size:11px;letter-spacing:0.14em;color:#C4B5FD;text-transform:uppercase;">Executive Deal Intelligence</div>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#111827;">${escapeHtml(greetingLine)}</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#4B5563;">Use the 6-digit verification code below to sign in to WhyLine as <strong>${escapeHtml(params.email)}</strong>:</p>
          <div style="margin:0 0 20px;padding:18px 20px;background:#F3EFFE;border:1px solid #C4B5FD;border-radius:12px;text-align:center;">
            <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#110F18;">${escapeHtml(params.code)}</span>
          </div>
          <p style="margin:0 0 8px;font-size:12.5px;line-height:1.5;color:#6B7280;">This code expires in 10 minutes. If you did not request it, you can safely ignore this message.</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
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

/**
 * POST /api/whyline/auth/email/request-code
 * Body: { email: string, name?: string, fullName?: string }
 */
export async function handleEmailAuthRequestCode(ctx: RouteContext): Promise<RouteResult> {
  const email = normalizeEmail(ctx.body.email);
  if (!isValidEmail(email)) {
    return {
      status: 400,
      data: {
        sent: false,
        error: 'Please enter a valid work email address.',
      },
    };
  }

  const cleanName = normalizeDisplayNameInput(ctx.body.name ?? ctx.body.fullName);
  const code = String(randomInt(100000, 1000000));
  const salt = randomBytes(16).toString('hex');
  const codeHash = sha256Hex(code + salt);

  const payload: EmailChallengePayload = {
    email,
    name: cleanName || undefined,
    codeHash,
    salt,
    exp: Date.now() + EMAIL_CODE_TTL_SEC * 1000,
  };

  const payloadB64 = encodeBase64UrlJson(payload);
  const sigB64 = signChallengeSegment(payloadB64);
  const challengeToken = `${payloadB64}.${sigB64}`;

  const resendApiKey = getEnv('RESEND_API_KEY');
  const postmarkApiToken = getEnv('POSTMARK_API_TOKEN');
  const fromEmail = getEnv('AUTH_FROM_EMAIL') || 'WhyLine <onboarding@resend.dev>';

  if (resendApiKey) {
    const { subject, html, text } = buildSignInEmailContent({
      code,
      email,
      recipientName: cleanName || undefined,
    });

    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [email],
          subject,
          html,
          text,
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        return {
          status: 502,
          data: {
            sent: false,
            error:
              errBody.message ||
              errBody.error ||
              `Email provider returned HTTP ${response.status}.`,
          },
        };
      }

      return {
        status: 200,
        data: {
          sent: true,
          delivery: 'email',
          challengeToken,
          expiresInSec: EMAIL_CODE_TTL_SEC,
          email,
        },
      };
    } catch (err) {
      return {
        status: 502,
        data: {
          sent: false,
          error: `Unable to send sign-in email: ${
            err instanceof Error ? err.message : 'network error'
          }`,
        },
      };
    }
  }

  if (postmarkApiToken) {
    const { subject, html, text } = buildSignInEmailContent({
      code,
      email,
      recipientName: cleanName || undefined,
    });

    try {
      const response = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Postmark-Server-Token': postmarkApiToken,
        },
        body: JSON.stringify({
          From: fromEmail,
          To: email,
          Subject: subject,
          HtmlBody: html,
          TextBody: text,
          MessageStream: getEnv('POSTMARK_MESSAGE_STREAM') || 'outbound',
        }),
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          Message?: string;
        };
        return {
          status: 502,
          data: {
            sent: false,
            error:
              errBody.Message ||
              `Postmark email delivery failed with HTTP ${response.status}.`,
          },
        };
      }

      return {
        status: 200,
        data: {
          sent: true,
          delivery: 'email',
          challengeToken,
          expiresInSec: EMAIL_CODE_TTL_SEC,
          email,
        },
      };
    } catch (err) {
      return {
        status: 502,
        data: {
          sent: false,
          error: `Unable to send sign-in email: ${
            err instanceof Error ? err.message : 'network error'
          }`,
        },
      };
    }
  }

  // Pilot mode: no email provider API key configured yet — return preview code directly
  return {
    status: 200,
    data: {
      sent: true,
      delivery: 'pilot_preview',
      pilotCode: code,
      challengeToken,
      expiresInSec: EMAIL_CODE_TTL_SEC,
      email,
      notice:
        'Pilot mode: email delivery is not configured on this server yet. Enter the 6-digit verification code shown below to sign in.',
    },
  };
}

/**
 * POST /api/whyline/auth/email/verify-code
 * Body: { email: string, code: string, challengeToken: string, name?: string, fullName?: string }
 */
export async function handleEmailAuthVerifyCode(ctx: RouteContext): Promise<RouteResult> {
  const email = normalizeEmail(ctx.body.email);
  if (!isValidEmail(email)) {
    return {
      status: 400,
      data: {
        verified: false,
        error: 'Please enter a valid work email address.',
      },
    };
  }

  const rawCode = typeof ctx.body.code === 'string' ? ctx.body.code : '';
  const cleanCode = rawCode.replace(/[\s-]+/g, '').trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    return {
      status: 400,
      data: {
        verified: false,
        error: 'Please enter the 6-digit verification code.',
      },
    };
  }

  const challengeToken =
    typeof ctx.body.challengeToken === 'string' ? ctx.body.challengeToken.trim() : '';
  const tokenParts = challengeToken.split('.');
  if (tokenParts.length !== 2 || !tokenParts[0] || !tokenParts[1]) {
    return {
      status: 400,
      data: {
        verified: false,
        error: 'Missing or invalid verification session. Please request a new code.',
      },
    };
  }

  const [payloadB64, providedSig] = tokenParts;
  const expectedSig = signChallengeSegment(payloadB64);
  if (!timingSafeEqualStrings(providedSig, expectedSig)) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Verification challenge signature is invalid. Please request a new code.',
      },
    };
  }

  const parsed = decodeBase64UrlJson(payloadB64);
  if (
    !parsed ||
    typeof parsed.email !== 'string' ||
    typeof parsed.codeHash !== 'string' ||
    typeof parsed.salt !== 'string' ||
    typeof parsed.exp !== 'number'
  ) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Verification session is corrupted. Please request a new code.',
      },
    };
  }

  if (parsed.exp <= Date.now()) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'This verification code has expired. Please request a new code.',
      },
    };
  }

  if (parsed.email.toLowerCase() !== email) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Email address does not match the verification challenge.',
      },
    };
  }

  const actualHash = sha256Hex(cleanCode + parsed.salt);
  if (!timingSafeEqualStrings(actualHash, parsed.codeHash)) {
    return {
      status: 401,
      data: {
        verified: false,
        error: 'Incorrect verification code. Please double-check the 6 digits and try again.',
      },
    };
  }

  const providedName =
    normalizeDisplayNameInput(ctx.body.name ?? ctx.body.fullName) ||
    normalizeDisplayNameInput(parsed.name);

  const { name, givenName, familyName } = deriveUserNameParts(email, providedName || undefined);
  const domain = email.split('@')[1] || undefined;
  const sub = `email_${sha256Hex(email).slice(0, 24)}`;

  return {
    status: 200,
    data: {
      verified: true,
      user: {
        sub,
        email,
        name,
        givenName,
        familyName,
        emailVerified: true,
        hd: domain,
        provider: 'email',
      },
    },
  };
}
