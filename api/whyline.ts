// ============================================================================
// Vercel Serverless Router Function: /api/whyline/*
// Routed via vercel.json rewrite: /api/whyline/:path* -> /api/whyline?__subpath=:path*
// Mirrors server/viteApiPlugin.ts so ALL 1-segment & multi-segment routes
// (Exa+LLM, Brief, Research, Google SSO, GCS Workspace & Media, Outreach, etc.)
// work identically in Vercel's ESM Node serverless runtime.
// ============================================================================

import {
  handleHubspotCompanies,
  handleHubspotSync,
  handleHubspotTest,
  type RouteContext,
  type RouteResult,
} from '../server/routes/hubspot.js';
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
} from '../server/routes/aiPipeline.js';
import {
  handleOutreachReveal,
  handleSearchOutreachPeople,
} from '../server/routes/outreach.js';
import {
  handleEmailAuthRequestCode,
  handleEmailAuthVerifyCode,
  handleGoogleAuthVerify,
} from '../server/routes/googleAuth.js';
import { handleGenerateMeetingSlides } from '../server/routes/meetingSlides.js';
import {
  handleMediaDownload,
  handleMediaUpload,
  handleWorkspaceLoad,
  handleWorkspaceSave,
} from '../server/routes/gcsStorage.js';

interface VercelLikeRequest {
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
  on?: (event: string, listener: (arg?: unknown) => void) => void;
}

interface VercelLikeResponse {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
}

function sendJson(res: VercelLikeResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function parseBody(req: VercelLikeRequest): Promise<Record<string, unknown>> {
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
    const maxBytes = 15 * 1024 * 1024;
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
      if (totalBytes > maxBytes) {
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

function resolveSubpath(req: VercelLikeRequest): string {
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

const ROUTES: Record<string, (ctx: RouteContext) => Promise<RouteResult>> = {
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
  '/auth/email/request-code': handleEmailAuthRequestCode,
  '/auth/email/verify-code': handleEmailAuthVerifyCode,
  '/slides/generate': handleGenerateMeetingSlides,
  '/workspace/load': handleWorkspaceLoad,
  '/workspace/save': handleWorkspaceSave,
  '/media/upload': handleMediaUpload,
  '/media/download': handleMediaDownload,
};

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = resolveSubpath(req);

  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, x-exa-key, x-salesmotion-key, x-llm-provider, x-llm-key, x-stt-provider, x-stt-key, x-hubspot-token, x-enrichment-provider, x-enrichment-key, x-whyline-user-sub, x-whyline-user-email'
    );
    res.end();
    return;
  }

  if (method === 'GET' && pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'whyline-api-vercel',
      serverKeys: getServerKeyAvailability(),
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === 'GET' && (pathname === '/workspace' || pathname === '/workspace/load')) {
    try {
      const result = await handleWorkspaceLoad({
        headers: req.headers,
        body: {},
      });
      sendJson(res, result.status, result.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { error: msg });
    }
    return;
  }

  if (method === 'PUT' && pathname === '/workspace') {
    try {
      const body = await parseBody(req);
      const result = await handleWorkspaceSave({
        headers: req.headers,
        body,
      });
      sendJson(res, result.status, result.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      const status = msg.includes('15MB') ? 413 : msg.includes('Invalid JSON') ? 400 : 500;
      sendJson(res, status, { error: msg });
    }
    return;
  }

  if (method !== 'POST') {
    sendJson(res, 405, { error: `Method ${method} not allowed.` });
    return;
  }

  const routeHandler = ROUTES[pathname];
  if (!routeHandler) {
    sendJson(res, 404, { error: `Unknown WhyLine API endpoint: /api/whyline${pathname}` });
    return;
  }

  try {
    const body = await parseBody(req);
    const result = await routeHandler({
      headers: req.headers,
      body,
    });
    sendJson(res, result.status, result.data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    const status = msg.includes('15MB') ? 413 : msg.includes('Invalid JSON') ? 400 : 500;
    sendJson(res, status, { error: msg });
  }
}
