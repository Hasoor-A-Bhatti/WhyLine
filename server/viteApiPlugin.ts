// ============================================================================
// WhyLine Vite Server Middleware Plugin
// Mounts all `/api/whyline/*` backend endpoints inside Vite's dev & preview
// servers so `npm run dev` runs both frontend + live APIs on port 5173.
// Delegates to the unified router shared with api/whyline.ts.
// ============================================================================

import type { Plugin, Connect } from 'vite';
import {
  dispatchWhylineRequest,
  type WhylineHttpRequest,
  type WhylineHttpResponse,
} from './router.js';

function createWhylineMiddleware(): Connect.NextHandleFunction {
  return async (rawReq, rawRes, next) => {
    const handled = await dispatchWhylineRequest(
      rawReq as unknown as WhylineHttpRequest,
      rawRes as unknown as WhylineHttpResponse,
      {
        serviceName: 'whyline-api',
        fallthroughOnUnsupportedMethod: true,
      }
    );
    if (!handled) {
      next();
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
