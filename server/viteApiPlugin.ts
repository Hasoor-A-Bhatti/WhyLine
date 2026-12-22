// ============================================================================
// WhyLine Vite Server Middleware Plugin
// Mounts all `/api/whyline/*` backend endpoints inside Vite's dev & preview
// servers so `npm run dev` runs both frontend + live APIs on port 5173.
// ============================================================================

import type { Plugin, Connect } from 'vite';
import {
  handleHubspotCompanies,
  handleHubspotSync,
  handleHubspotTest,
  type RouteContext,
  type RouteResult,
} from './routes/hubspot';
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
} from './routes/aiPipeline';
import {
  handleOutreachReveal,
  handleSearchOutreachPeople,
} from './routes/outreach';
import {
  handleEmailAuthRequestCode,
  handleEmailAuthVerifyCode,
  handleGoogleAuthVerify,
} from './routes/googleAuth';
import { handleGenerateMeetingSlides } from './routes/meetingSlides';
import {
  handleMediaDownload,
  handleMediaUpload,
  handleWorkspaceLoad,
  handleWorkspaceSave,
} from './routes/gcsStorage';

const MAX_BODY_BYTES = 15 * 1024 * 1024; // 15 MB for audio/photo base64

interface MinimalReq {
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: 'data', listener: (chunk: Uint8Array | string) => void): void;
  on(event: 'end', listener: () => void): void;
  on(event: 'error', listener: (err: Error) => void): void;
}

interface MinimalRes {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(chunk?: string): void;
}

function sendJson(res: MinimalRes, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: MinimalReq): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk: Uint8Array | string) => {
      if (aborted) return;
      const buf = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        reject(new Error('Payload exceeds 15MB limit.'));
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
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

    req.on('error', (err: Error) => {
      if (!aborted) reject(err);
    });
  });
}

function createWhylineMiddleware(): Connect.NextHandleFunction {
  return async (rawReq, rawRes, next) => {
    const req = rawReq as unknown as MinimalReq;
    const res = rawRes as unknown as MinimalRes;
    const rawUrl = req.url || '';
    const pathname = rawUrl.split('?')[0].replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();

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
        service: 'whyline-api',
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
        const body = await readJsonBody(req);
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
      next();
      return;
    }

    const routes: Record<string, (ctx: RouteContext) => Promise<RouteResult>> = {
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

    const handler = routes[pathname];
    if (!handler) {
      sendJson(res, 404, { error: `Unknown WhyLine API endpoint: /api/whyline${pathname}` });
      return;
    }

    try {
      const body = await readJsonBody(req);
      const result = await handler({
        headers: req.headers,
        body,
      });
      sendJson(res, result.status, result.data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      const status = msg.includes('15MB') ? 413 : msg.includes('Invalid JSON') ? 400 : 500;
      sendJson(res, status, { error: msg });
    }
  };
}

export function whylineApiPlugin(): Plugin {
  return {
    name: 'whyline-live-api-plugin',
    configureServer(server) {
      server.middlewares.use('/api/whyline', createWhylineMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/whyline', createWhylineMiddleware());
    },
  };
}
