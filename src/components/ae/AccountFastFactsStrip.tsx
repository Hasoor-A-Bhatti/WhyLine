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
import { stripHighlightMarkup } from './BriefHighlightText';

interface AccountFastFactsStripProps {
  account: AccountRecord;
  onOpenSignals?: () => void;
}

const US_CONFLICT_HQ_RE =
  /\b(united states|u\.s\.|new york|california|texas|chicago|boston|san francisco|seattle|atlanta|washington,?\s*dc|,\s*(?:ny|ca|tx|il|ma|wa|va|nj|ga|fl))\b/i;
const US_CONFLICT_DESC_RE =
  /\b(in the united states|throughout the u\.?s\.?|u\.?s\.?\s+firm|fastest growing big four accounting firm in the united states)\b/i;

function resolveRegionDefaultCity(region?: string): string {
  const r = String(region || '').toLowerCase();
  if (r.includes('ksa') || r.includes('saudi')) return 'Riyadh';
  if (r.includes('qatar')) return 'Doha';
  if (r.includes('bahrain')) return 'Manama';
  if (r.includes('kuwait')) return 'Kuwait City';
  if (r.includes('oman')) return 'Muscat';
  if (r.includes('uae') || r.includes('emirates')) return 'Dubai';
  return '';
}

export function resolveSafeHqCity(hqCity?: string, region?: string): string {
  const city = String(hqCity || '').trim();
  const isNonUsRegion = Boolean(region) && !/\b(united states|usa|us|north america|global)\b/i.test(String(region));
  if (isNonUsRegion && US_CONFLICT_HQ_RE.test(city)) {
    return resolveRegionDefaultCity(region) || city;
  }
  return city;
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
  const safeCity = resolveSafeHqCity(account.hqCity, account.region);
  const isNonUsAccount =
    Boolean(account.region) && !/\b(united states|usa|us|north america|global)\b/i.test(account.region);
  const hasRegionalSubpath = /\/[a-z]{2,4}(?:\/|$)/i.test(account.domain || '');
  const fastFactsIsUsConflict =
    (isNonUsAccount || hasRegionalSubpath) &&
    (US_CONFLICT_HQ_RE.test(fastFacts?.headquarters || '') ||
      US_CONFLICT_DESC_RE.test(fastFacts?.description || ''));

  const rawHqCandidate =
    (!fastFactsIsUsConflict && fastFacts?.headquarters) ||
    [safeCity, account.region].filter(Boolean).join(', ') ||
    'Global';
  const headquarters = (() => {
    const parts = rawHqCandidate.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2 && parts[0].toLowerCase() === parts[1].toLowerCase()) {
      return [parts[0], account.region].filter(Boolean).join(', ');
    }
    return rawHqCandidate;
  })();
  const industry = fastFacts?.industry || account.industry || 'Enterprise';
  const regionalEmployeeFromKpi = account.brief.accountAtAGlance?.kpiTiles?.find((t) =>
    /\b(employees|headcount|staff|people|professionals|partners)\b/i.test(`${t.label} ${t.value}`)
  );
  const employeeCount =
    (!fastFactsIsUsConflict && fastFacts?.employeeCount) ||
    (regionalEmployeeFromKpi ? `${regionalEmployeeFromKpi.value} (${regionalEmployeeFromKpi.label})` : '') ||
    (!fastFactsIsUsConflict ? account.employeeBand : '') ||
    'Regional Enterprise';
  const stockSymbol =
    (!fastFactsIsUsConflict && fastFacts?.stockSymbol) ||
    extractTickerFromEntity(account.brief.companyCheck?.matchedEntity) ||
    'Private / Unlisted';
  const fiscalOrTiming =
    fastFacts?.fiscalYearSummary ||
    account.brief.sixtySecondCard?.timingActBy ||
    account.actByLine ||
    'Active window';
  const summaryLine = stripHighlightMarkup(
    (!fastFactsIsUsConflict && fastFacts?.description) ||
      account.brief.accountAtAGlance?.entitySummary ||
      ''
  );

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
      className="gong-glass-sheet no-print overflow-hidden rounded-2xl border border-[#8B5CF6]/30"
    >
      {/* Top Strip: Label + 30/90/180-Day Signal Velocity + Quick External Links */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E9E3FC]/90 bg-white/45 px-4 py-2.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#6D28D9]">
            <Building2 className="h-3.5 w-3.5 text-[#7C3AED]" />
            Fast Facts
          </span>
          <span className="hidden sm:inline text-[#C4B5FD]" aria-hidden="true">
            ·
          </span>
          {/* 30 / 90 / 180-Day Signal Velocity Pills */}
          <button
            type="button"
            onClick={onOpenSignals}
            title="Inspect all buying signals across 30, 90, and 180-day windows"
            className="compact-pill inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[#12804A]/22 bg-[#EFF7F3]/90 px-2.5 py-1 text-[11px] font-semibold text-[#12804A] transition hover:border-[#12804A]/45 hover:bg-[#E4F2EB] cursor-pointer"
          >
            <Activity className="h-3 w-3 shrink-0 text-[#19674B]" />
            <span className="tabular-nums">30d: {signalWindows.d30}</span>
            <span className="text-[#12804A]/35">·</span>
            <span className="tabular-nums">90d: {signalWindows.d90}</span>
            <span className="text-[#12804A]/35">·</span>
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
              className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#272438] transition hover:border-[#8B5CF6]/60 hover:text-[#111827]"
            >
              <Globe className="h-3 w-3 text-[#6D28D9]" />
              <span>{cleanDomain}</span>
              <ExternalLink className="h-2.5 w-2.5 text-[#6B7280]" />
            </a>
          )}
          <a
            href={newsSearchHref}
            target="_blank"
            rel="noreferrer"
            className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#272438] transition hover:border-[#8B5CF6]/60 hover:text-[#111827]"
          >
            <Newspaper className="h-3 w-3 text-[#6D28D9]" />
            <span>News</span>
            <ExternalLink className="h-2.5 w-2.5 text-[#6B7280]" />
          </a>
          <a
            href={filingsSearchHref}
            target="_blank"
            rel="noreferrer"
            className="compact-pill inline-flex items-center gap-1 rounded-lg border border-[#ECEEF4] bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-[#272438] transition hover:border-[#8B5CF6]/60 hover:text-[#111827]"
          >
            <Landmark className="h-3 w-3 text-[#6D28D9]" />
            <span>Reports</span>
            <ExternalLink className="h-2.5 w-2.5 text-[#6B7280]" />
          </a>
        </div>
      </div>

      {/* 5-Cell Standardized Firmographic & Timing Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 divide-y md:divide-y-0 divide-x divide-[#E9E3FC]/85 bg-white/30">
        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
            <MapPin className="h-3 w-3 shrink-0 text-[#7C3AED]" />
            <span>Headquarters</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111827]" title={headquarters}>
            {headquarters}
          </div>
        </div>

        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
            <Building2 className="h-3 w-3 shrink-0 text-[#7C3AED]" />
            <span>Industry</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111827]" title={industry}>
            {industry}
          </div>
        </div>

        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
            <Users className="h-3 w-3 shrink-0 text-[#7C3AED]" />
            <span>Company Size</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111827] tabular-nums" title={employeeCount}>
            {employeeCount}
          </div>
        </div>

        <div className="px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
            <Landmark className="h-3 w-3 shrink-0 text-[#7C3AED]" />
            <span>Ticker / Structure</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111827]" title={stockSymbol}>
            {stockSymbol}
          </div>
        </div>

        <div className="col-span-2 md:col-span-1 px-4 py-3 min-w-0">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6B7280]">
            <CalendarClock className="h-3 w-3 shrink-0 text-[#7C3AED]" />
            <span>Fiscal / Timing</span>
          </div>
          <div className="mt-1 truncate text-xs font-semibold text-[#111827]" title={fiscalOrTiming}>
            {fiscalOrTiming}
          </div>
        </div>
      </div>

      {/* Optional Crisp 1-2 Line Company Snapshot */}
      {summaryLine && (
        <div className="border-t border-[#E9E3FC]/90 bg-[#F3EFFE]/75 px-4 py-2.5 sm:px-5">
          <p className="line-clamp-2 text-[12px] leading-relaxed text-[#4A4640]">
            {summaryLine.replace(/==([^=]+)==/g, '$1').replace(/\s*\[\d+\]/g, '')}
          </p>
        </div>
      )}
    </section>
  );
}
