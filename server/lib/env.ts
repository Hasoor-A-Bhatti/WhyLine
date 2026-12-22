/// <reference path="../routes/nodeBuiltins.d.ts" />
// ============================================================================
// WhyLine Shared Server Environment & Header Helpers
// Single source of truth used across all server routes (Vercel + Vite).
// ============================================================================

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let cachedLocalEnv: Record<string, string> | null = null;
let localEnvLoadedAt = 0;

export function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (Array.isArray(raw)) return (raw[0] || '').trim();
  return (raw || '').trim();
}

export function parseDotEnvText(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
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
    if (key) result[key] = val;
  }
  return result;
}

export function loadLocalEnvFallback(): Record<string, string> {
  const now = Date.now();
  if (cachedLocalEnv && now - localEnvLoadedAt < 15000) {
    return cachedLocalEnv;
  }
  const merged: Record<string, string> = {};
  try {
    const proc = (globalThis as { process?: { cwd?: () => string } }).process;
    const cwd = proc?.cwd?.() || '.';
    for (const filename of ['.env', '.env.local']) {
      const fullPath = resolve(cwd, filename);
      if (existsSync(fullPath)) {
        Object.assign(merged, parseDotEnvText(readFileSync(fullPath, 'utf8')));
      }
    }
  } catch {
    // Serverless runtimes inject env vars directly
  }
  cachedLocalEnv = merged;
  localEnvLoadedAt = now;
  return merged;
}

export function getEnv(key: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const fromProcess = (env?.[key] || '').trim();
  if (fromProcess) return fromProcess;
  return (loadLocalEnvFallback()[key] || '').trim();
}
