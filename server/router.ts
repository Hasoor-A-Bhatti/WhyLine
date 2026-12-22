// ============================================================================
// WhyLine Unified API Router
// Single source of truth shared by:
//   - Vercel serverless handler (api/whyline.ts)
//   - Vite dev & preview middleware (server/viteApiPlugin.ts)
// ============================================================================

import {
  handleHubspotCompanies,
  handleHubspotSync,
  handleHubspotTest,
  type RouteContext,
  type RouteResult,
} from './routes/hubspot.js';
import {
  getServerKeyAvailability,
  handleDiscoverAccounts,
  handleDraftOutreachMessage,
  handleEnrichSellerWebsite,
  handleGenerateBrief,
  handleGenerateRecap,
  handleParseReply,
  handleResearchAccount,
  handleTranscribeDebrief,
} from './routes/aiPipeline.js';
import {
  handleOutreachReveal,
  handleSearchOutreachPeople,
} from './routes/outreach.js';
import {
  handleEmailAuthRequestCode,
  handleEmailAuthVerifyCode,
  handleGoogleAuthVerify,
  handleMicrosoftAuthVerify,
} from './routes/googleAuth.js';
import { handleGenerateMeetingSlides } from './routes/meetingSlides.js';
import {
  handleMediaDownload,
  handleMediaUpload,
  handleWorkspaceLoad,
  handleWorkspaceSave,
} from './routes/gcsStorage.js';

export const MAX_BODY_BYTES = 15 * 1024 * 1024; // 15 MB for audio/photo base64

const ALLOWED_CORS_HEADERS =
  'Content-Type, x-exa-key, x-salesmotion-key, x-llm-provider, x-llm-key, x-stt-provider, x-stt-key, x-hubspot-token, x-enrichment-provider, x-enrichment-key, x-whyline-user-sub, x-whyline-user-email';

export interface WhylineHttpRequest {
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
  on?: (event: string, listener: (arg?: unknown) => void) => void;
}

export interface WhylineHttpResponse {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
}

export const WHYLINE_POST_ROUTES: Record<string, (ctx: RouteContext) => Promise<RouteResult>> = {
  '/hubspot/test': handleHubspotTest,
  '/hubspot/companies': handleHubspotCompanies,
  '/hubspot/sync': handleHubspotSync,
  '/discover-accounts': handleDiscoverAccounts,
  '/seller/enrich': handleEnrichSellerWebsite,
  '/research': handleResearchAccount,
  '/brief': handleGenerateBrief,
  '/transcribe-debrief': handleTranscribeDebrief,
  '/recap': handleGenerateRecap,
  '/parse-reply': handleParseReply,
  '/outreach/people': handleSearchOutreachPeople,
  '/outreach/draft': handleDraftOutreachMessage,
  '/outreach/reveal': handleOutreachReveal,
  '/auth/google': handleGoogleAuthVerify,
  '/auth/microsoft': handleMicrosoftAuthVerify,
  '/auth/email/request-code': handleEmailAuthRequestCode,
  '/auth/email/verify-code': handleEmailAuthVerifyCode,
  '/slides/generate': handleGenerateMeetingSlides,
  '/workspace/load': handleWorkspaceLoad,
  '/workspace/save': handleWorkspaceSave,
  '/media/upload': handleMediaUpload,
  '/media/download': handleMediaDownload,
};

export function sendJson(res: WhylineHttpResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export async function parseJsonBody(req: WhylineHttpRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    const parsed = JSON.parse(req.body);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  }
  if (!req.on) return {};

  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let aborted = false;

    req.on?.('data', (chunk: unknown) => {
      if (aborted) return;
      const buf =
        typeof chunk === 'string'
          ? new TextEncoder().encode(chunk)
          : chunk instanceof Uint8Array
            ? chunk
            : new Uint8Array();
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        reject(new Error('Payload exceeds 15MB limit.'));
        return;
      }
      chunks.push(buf);
    });

    req.on?.('end', () => {
      if (aborted) return;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const merged = new Uint8Array(totalBytes);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        const text = new TextDecoder('utf-8').decode(merged).trim();
        if (!text) {
          resolve({});
          return;
        }
        const parsed = JSON.parse(text);
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err instanceof Error ? err.message : 'parse error'}`));
      }
    });

    req.on?.('error', (err: unknown) => {
      if (!aborted) reject(err instanceof Error ? err : new Error('Request stream error'));
    });
  });
}

function resolveSubpath(req: WhylineHttpRequest): string {
  const qSub = req.query?.__subpath ?? req.query?.path;
  if (Array.isArray(qSub) && qSub.length > 0) {
    return `/${qSub.join('/')}`.replace(/\/+/g, '/').replace(/\/+$/, '') || '/';
  }
  if (typeof qSub === 'string' && qSub.trim()) {
    return `/${qSub.replace(/^\/+|\/+$/g, '')}`;
  }
  const rawUrl = (req.url || '').split('?')[0];
  const stripped = rawUrl.replace(/^\/api\/whyline/i, '').replace(/\/+$/, '');
  return stripped || '/';
}

function errorStatusForMessage(msg: string): number {
  if (msg.includes('15MB')) return 413;
  if (msg.includes('Invalid JSON')) return 400;
  return 500;
}

/**
 * Dispatches any `/api/whyline/*` HTTP request.
 * Returns `true` if handled, or `false` when `fallthroughOnUnsupportedMethod` is enabled
 * (used by Vite middleware so non-POST static requests fall through cleanly).
 */
export async function dispatchWhylineRequest(
  req: WhylineHttpRequest,
  res: WhylineHttpResponse,
  options: { serviceName: string; fallthroughOnUnsupportedMethod?: boolean }
): Promise<boolean> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = resolveSubpath(req);

  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_CORS_HEADERS);
    res.end();
    return true;
  }

  if (method === 'GET' && pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: options.serviceName,
      serverKeys: getServerKeyAvailability(),
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  if (method === 'GET' && (pathname === '/workspace' || pathname === '/workspace/load')) {
    try {
      const result = await handleWorkspaceLoad({ headers: req.headers, body: {} });
      sendJson(res, result.status, result.data);
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' });
    }
    return true;
  }

  if (method === 'PUT' && pathname === '/workspace') {
    try {
      const body = await parseJsonBody(req);
      const result = await handleWorkspaceSave({ headers: req.headers, body });
      sendJson(res, result.status, result.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, errorStatusForMessage(msg), { error: msg });
    }
    return true;
  }

  if (method !== 'POST') {
    if (options.fallthroughOnUnsupportedMethod) return false;
    sendJson(res, 405, { error: `Method ${method} not allowed.` });
    return true;
  }

  const routeHandler = WHYLINE_POST_ROUTES[pathname];
  if (!routeHandler) {
    sendJson(res, 404, { error: `Unknown WhyLine API endpoint: /api/whyline${pathname}` });
    return true;
  }

  try {
    const body = await parseJsonBody(req);
    const result = await routeHandler({ headers: req.headers, body });
    sendJson(res, result.status, result.data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    sendJson(res, errorStatusForMessage(msg), { error: msg });
  }
  return true;
}
