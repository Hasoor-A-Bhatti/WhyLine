// ============================================================================
// Vercel Serverless Router Function: /api/whyline/*
// Routed via vercel.json rewrite: /api/whyline/:path* -> /api/whyline?__subpath=:path*
// Delegates to the unified router shared with server/viteApiPlugin.ts.
// ============================================================================

import {
  dispatchWhylineRequest,
  type WhylineHttpRequest,
  type WhylineHttpResponse,
} from '../server/router.js';

export default async function handler(
  req: WhylineHttpRequest,
  res: WhylineHttpResponse
): Promise<void> {
  await dispatchWhylineRequest(req, res, {
    serviceName: 'whyline-api-vercel',
  });
}
