// ============================================================================
// Vercel Serverless Proxy: /api/exa/* -> https://api.exa.ai/*
// Mirrors vite.config.ts proxy so client-side Exa public signal search,
// seller-domain suggestions, and Behaviour-13 People Finder work on Vercel.
// ============================================================================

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

function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

function resolveSubpath(req: VercelLikeRequest): string {
  const qPath = req.query?.path;
  if (Array.isArray(qPath) && qPath.length > 0) {
    return `/${qPath.join('/')}`;
  }
  if (typeof qPath === 'string' && qPath.trim()) {
    return `/${qPath.replace(/^\/+/, '')}`;
  }
  const rawUrl = (req.url || '').split('?')[0];
  return rawUrl.replace(/^\/api\/exa/i, '') || '/search';
}

async function readRawBody(req: VercelLikeRequest): Promise<string> {
  if (typeof req.body === 'string') return req.body;
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);
  if (!req.on) return '';

  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    req.on?.('data', (chunk: unknown) => {
      const buf =
        typeof chunk === 'string'
          ? new TextEncoder().encode(chunk)
          : chunk instanceof Uint8Array
            ? chunk
            : new Uint8Array();
      total += buf.byteLength;
      chunks.push(buf);
    });
    req.on?.('end', () => {
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      resolve(new TextDecoder('utf-8').decode(merged));
    });
    req.on?.('error', (err: unknown) => {
      reject(err instanceof Error ? err : new Error('Request read error'));
    });
  });
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  const method = (req.method || 'POST').toUpperCase();

  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
    res.end();
    return;
  }

  const envKey =
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
      ?.EXA_API_KEY || '';
  const apiKey = getHeader(req.headers, 'x-api-key') || envKey.trim();

  if (!apiKey) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Missing Exa API key (x-api-key).' }));
    return;
  }

  const subpath = resolveSubpath(req);
  const targetUrl = `https://api.exa.ai${subpath}`;

  try {
    const bodyText = method === 'GET' ? undefined : await readRawBody(req);
    const upstream = await fetch(targetUrl, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: bodyText || undefined,
    });
    const text = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(text);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Unable to reach Exa API.',
      })
    );
  }
}
