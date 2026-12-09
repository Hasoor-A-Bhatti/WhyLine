import React, { useMemo } from 'react';
import {
  Activity,
  Building2,
  CalendarClock,
  ExternalLink,
  Globe,
  Landmark,
  MapPin,
  Newspaper,
  Users,
} from 'lucide-react';
import { AccountRecord } from '../../types/whyline';

interface AccountFastFactsStripProps {
  account: AccountRecord;
  onOpenSignals?: () => void;
}

function parseSignalTimestamp(rawDate?: string): number | null {
  if (!rawDate) return null;
  const s = rawDate.trim();
  const direct = Date.parse(s);
  if (!Number.isNaN(direct)) return direct;
  const ym = s.match(/^(\d{4})-(\d{2})$/);
  if (ym) {
    return Date.UTC(Number(ym[1]), Number(ym[2]) - 1, 15);
  }
  return null;
}

function extractTickerFromEntity(text?: string): string | null {
  if (!text) return null;
  const match = text.match(/\b((?:NYSE|NASDAQ|LSE|DFM|ADX|TADAWUL|TASI|QSE|EPA|FWB)\s*:\s*[A-Z0-9.-]{1,10})\b/i);
  return match ? match[1].replace(/\s+/g, '') : null;
}

export function AccountFastFactsStrip({
  account,
  onOpenSignals,
}: AccountFastFactsStripProps) {
  const fastFacts = account.brief.fastFacts;

  const headquarters =
    fastFacts?.headquarters ||
    [account.hqCity, account.region].filter(Boolean).join(', ') ||
    'Global';
  const industry = fastFacts?.industry || account.industry || 'Enterprise';
  const employeeCount = fastFacts?.employeeCount || account.employeeBand || 'Enterprise';
  const stockSymbol =
    fastFacts?.stockSymbol ||
    extractTickerFromEntity(account.brief.companyCheck?.matchedEntity) ||
    'Private / Unlisted';
  const fiscalOrTiming =
    fastFacts?.fiscalYearSummary ||
    account.brief.sixtySecondCard?.timingActBy ||
    account.actByLine ||
    'Active window';
  const summaryLine =
    fastFacts?.description ||
    account.brief.accountAtAGlance?.entitySummary ||
    '';

  const signalWindows = useMemo(() => {
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const safeSignals = account.signals.filter((s) => !s.doNotMention);
    let d30 = 0;
    let d90 = 0;
    let d180 = 0;

    for (const sig of safeSignals) {
      const ts = parseSignalTimestamp(sig.publishedDate);
      if (ts === null) continue;
      const ageDays = Math.max(0, (now - ts) / DAY_MS);
      if (ageDays <= 30) d30 += 1;
      if (ageDays <= 90) d90 += 1;
      if (ageDays <= 180) d180 += 1;
    }

    return {
      d30,
      d90,
      d180,
      total: safeSignals.length,
    };
  }, [account.signals]);

  const cleanDomain = (account.domain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  const websiteHref = cleanDomain ? `https://${cleanDomain}` : '';
  const newsSearchHref = `https://www.google.com/search?q=${encodeURIComponent(
    `"${account.name}" news OR earnings OR leadership`
  )}&tbm=nws`;
  const filingsSearchHref = `https://www.google.com/search?q=${encodeURIComponent(
    `"${account.name}" annual report OR investor relations OR financial results`
  )}`;

  return (
    <section
      aria-label="Account Fast Facts"
      className="gong-glass-sheet no-print overflow-hidden rounded-2xl border border-[#C9A45C]/30"
    >
      {/* Top Strip: Label + 30/90/180-Day Signal Velocity + Quick External Links */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E6DEC9]/90 bg-white/45 px-4 py-2.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#8A6520]">
            <Building2 className="h-3.5 w-3.5 text-[#9A742B]" />
            Fast Facts
          </span>
          <span className="hidden sm:inline text-[#D0C5B2]" aria-hidden="true">
            ·
          </span>
          {/* 30 / 90 / 180-Day Signal Velocity Pills */}
          <button
            type="button"
            onClick={onOpenSignals}
            title="Inspect all buying signals across 30, 90, and 180-day windows"
            className="compact-pill inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#14533C]/22 bg-[#EFF7F3]/90 px-2.5 py-1 text-[11px] font-semibold text-[#14533C] transition hover:border-[#14533C]/45 hover:bg-[#E4F2EB] cursor-pointer"
          >
            <Activity className="h-3 w-3 shrink-0 text-[#19674B]" />
            <span className="tabular-nums">30d: {signalWindows.d30}</span>
            <span className="text-[#14533C]/35">·</span>
            <span className="tabular-nums">90d: {signalWindows.d90}</span>
            <span className="text-[#14533C]/35">·</span>
            <span className="tabular-nums">180d: {signalWindows.d180}</span>
            <span className="hidden md:inline text-[10px] font-medium text-[#19674B]">
              ({signalWindows.total} total)
            </span>
          </button>
        </div>

        {/* Quick Links */}
        <div className="flex flex-wrap items-center gap-1.5">
          {websiteHref && (
            <a
              href={websiteHref}
              target="_blank"
              rel="noreferrer"
              className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#DFD8CC] bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#2E2A25] transition hover:border-[#C9A45C]/60 hover:text-[#111114]"
            >
              <Globe className="h-3 w-3 text-[#8A6520]" />
              <span>{cleanDomain}</span>
              <ExternalLink className="h-2.5 w-2.5 text-[#787168]" />
            </a>
          )}
          <a
            href={newsSearchHref}
            target="_blank"
            rel="noreferrer"
            className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#DFD8CC] bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#2E2A25] transition hover:border-[#C9A45C]/60 hover:text-[#111114]"
          >
            <Newspaper className="h-3 w-3 text-[#8A6520]" />
            <span>News</span>
            <ExternalLink className="h-2.5 w-2.5 text-[#787168]" />
          </a>
          <a
            href={filingsSearchHref}
            target="_blank"
            rel="noreferrer"
            className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#DFD8CC] bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#2E2A25] transition hover:border-[#C9A45C]/60 hover:text-[#111114]"
          >
            <Landmark className="h-3 w-3 text-[#8A6520]" />
            <span>Reports</span>
            <ExternalLink className="h-2.5 w-2.5 text-[#787168]" />
          </a>
        </div>
      </div>

      {/* 5-Cell Standardized Firmographic & Timing Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 divide-y md:divide-y-0 divide-x divide-[#E8DFCE]/85 bg-white/30">
        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
            <MapPin className="h-3 w-3 shrink-0 text-[#9A742B]" />
            <span>Headquarters</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111114]" title={headquarters}>
            {headquarters}
          </div>
        </div>

        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
            <Building2 className="h-3 w-3 shrink-0 text-[#9A742B]" />
            <span>Industry</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111114]" title={industry}>
            {industry}
          </div>
        </div>

        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
            <Users className="h-3 w-3 shrink-0 text-[#9A742B]" />
            <span>Company Size</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111114] tabular-nums" title={employeeCount}>
            {employeeCount}
          </div>
        </div>

        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
            <Landmark className="h-3 w-3 shrink-0 text-[#9A742B]" />
            <span>Ticker / Structure</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111114]" title={stockSymbol}>
            {stockSymbol}
          </div>
        </div>

        <div className="col-span-2 md:col-span-1 px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
            <CalendarClock className="h-3 w-3 shrink-0 text-[#9A742B]" />
            <span>Fiscal / Timing</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111114]" title={fiscalOrTiming}>
            {fiscalOrTiming}
          </div>
        </div>
      </div>

      {/* Optional Crisp 1-2 Line Company Snapshot */}
      {summaryLine && (
        <div className="border-t border-[#EAE2D2]/90 bg-[#FCFBF8]/75 px-4 py-2.5 sm:px-5">
          <p className="line-clamp-2 text-[12px] leading-relaxed text-[#4A4640]">
            {summaryLine.replace(/==([^=]+)==/g, '$1').replace(/\s*\[\d+\]/g, '')}
          </p>
        </div>
      )}
    </section>
  );
}
