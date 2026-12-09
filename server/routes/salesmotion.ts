/// <reference path="./nodeBuiltins.d.ts" />
// ============================================================================
// WhyLine Server Service: SalesMotion Account Intelligence Client
// Fetches real-time enterprise account intelligence, buying signals, SWOT,
// earnings analysis, dated news articles, job openings, and regulatory filings
// via https://api.salesmotion.io/v1 to enrich WhyLine's 60-Sec & Full Briefs.
//
// Enforces:
//   - Behaviour 12: Sensitive signals flagged (never placed in openers)
//   - Behaviour 13: LinkedIn / personal contact directory URLs stripped
//   - White-label hygiene: Never surfaces "SalesMotion" in client-facing text
// ============================================================================

const SALESMOTION_BASE_URL = 'https://api.salesmotion.io/v1';

const EXCLUDED_DOMAINS = [
  'linkedin.com',
  'lusha.com',
  'apollo.io',
  'zoominfo.com',
  'rocketreach.co',
];

const DO_NOT_MENTION_KEYWORDS = [
  'breach',
  'ransomware',
  'fine',
  'penalty',
  'layoff',
  'job cut',
  'workforce reduction',
  'data leak',
  'cyberattack',
  'sanction',
  'lawsuit',
];

export type SalesmotionSourceType =
  | 'Official / Registry'
  | 'Company release'
  | 'Major news'
  | 'Job advert'
  | 'Industry data'
  | 'Blog / Opinion'
  | 'Rep context';

export interface SalesmotionSignalItem {
  id: string;
  catalogueId?: string;
  group?: 'company' | 'person' | 'buying' | 'seller' | 'timing';
  title: string;
  summary: string;
  label: 'Known' | 'Assumed' | 'Hypothesis';
  sourceName: string;
  sourceType: SalesmotionSourceType;
  sourceUrl: string;
  publishedDate: string;
  doNotMention: boolean;
  doNotMentionReason?: string;
  origin: 'public_exa' | 'public_filing';
}

export interface SalesmotionAccountDossier {
  matched: boolean;
  sourceKind: 'workspace_account_insights' | 'public_company_graph' | 'combined' | 'none';
  companyProfile: {
    name?: string;
    domain?: string;
    industry?: string;
    headquartersLocation?: string;
    numberOfEmployees?: number;
    mainStockSymbol?: string;
    description?: string;
    fiscalYearSummary?: string;
  };
  signals: SalesmotionSignalItem[];
  adjacentRolesFromHiring: string[];
  structuredDossierText: string;
  counts: {
    workspaceSignals: number;
    insightItems: number;
    newsArticles: number;
    jobOpenings: number;
    filings: number;
    hasEarningsAnalysis: boolean;
  };
  diagnostic?: string;
}

function cleanDomainInput(domain?: string): string {
  return String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .split('?')[0]
    .trim();
}

function isExcludedUrl(url?: string | null): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return EXCLUDED_DOMAINS.some((d) => lower.includes(d));
}

function sanitizePublicUrl(url?: string | null): string {
  const s = String(url || '').trim();
  if (!s || !/^https?:\/\//i.test(s) || isExcludedUrl(s)) return '';
  return s;
}

function hostnameLabel(url: string, fallback = 'Public primary source'): string {
  if (!url) return fallback;
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return fallback;
  }
}

function normalizeDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return new Date().toISOString().slice(0, 10);
  const iso = s.match(/\d{4}-\d{2}-\d{2}/);
  return iso ? iso[0] : new Date().toISOString().slice(0, 10);
}

function checkDoNotMention(text: string): { flagged: boolean; reason?: string } {
  const hit = DO_NOT_MENTION_KEYWORDS.find((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}(?:s|ed|ing)?\\b`, 'i').test(text);
  });
  if (!hit) return { flagged: false };
  return {
    flagged: true,
    reason: `Sensitive topic ("${hit}") — internal awareness only, excluded from openers (Behaviour 12).`,
  };
}

function mapSignalTypeToCatalogue(
  type?: string,
  subtype?: string,
  text?: string
): { catalogueId: string; group: SalesmotionSignalItem['group'] } {
  const hay = `${type || ''} ${subtype || ''} ${text || ''}`.toLowerCase();
  if (/(exec|leader|cio|ciso|cfo|ceo|cto|appoint|hire|people|job|talent|role)/.test(hay)) {
    return { catalogueId: 'P1', group: 'person' };
  }
  if (/(rfp|tender|procure|contract|vendor|partner|deal|ai|digital|cloud|transform|launch)/.test(hay)) {
    return { catalogueId: 'B1', group: 'buying' };
  }
  if (/(earning|revenue|quarter|fiscal|filing|10-k|10-q|8-k|funding|m&a|acqui)/.test(hay)) {
    return { catalogueId: 'C1', group: 'company' };
  }
  return { catalogueId: 'C2', group: 'company' };
}

function inferSourceTypeFromUrl(url: string, publisher?: string): SalesmotionSourceType {
  const hay = `${url} ${publisher || ''}`.toLowerCase();
  if (/(sec\.gov|investor\.|annualreport|10-k|10-q|8-k|filing|regulator|centralbank|tadawul|adgm|difc)/.test(hay)) {
    return 'Official / Registry';
  }
  if (/(press|newsroom|prnewswire|businesswire|globenewswire|blog\.)/.test(hay)) {
    return 'Company release';
  }
  if (/(reuters|bloomberg|ft\.com|wsj\.com|cnbc|forbes|techcrunch|zawya|arabnews|gulfnews|nature\.com|cio\.com)/.test(hay)) {
    return 'Major news';
  }
  return url ? 'Major news' : 'Industry data';
}

function toStringList(value: unknown, maxItems = 12): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const text =
        (typeof obj.content === 'string' && obj.content.trim()) ||
        (typeof obj.text === 'string' && obj.text.trim()) ||
        (typeof obj.summary === 'string' && obj.summary.trim()) ||
        (typeof obj.headline === 'string' && obj.headline.trim()) ||
        (typeof obj.title === 'string' && obj.title.trim()) ||
        '';
      if (text) out.push(text);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

async function fetchSmJson<T = Record<string, unknown>>(
  pathWithQuery: string,
  apiKey: string,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const res = await fetch(`${SALESMOTION_BASE_URL}${pathWithQuery}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(Math.max(2500, timeoutMs)),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return { ok: false, status: res.status, data: null, error: `${res.status}: ${errText.slice(0, 140)}` };
    }
    const json = (await res.json()) as T;
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'Request failed',
    };
  }
}

export async function fetchSalesmotionAccountDossier(opts: {
  companyName: string;
  domain?: string;
  apiKey: string;
  totalBudgetMs?: number;
}): Promise<SalesmotionAccountDossier> {
  const startedAt = Date.now();
  const budgetMs = opts.totalBudgetMs ?? 16000;
  const remainingMs = () => Math.max(2500, budgetMs - (Date.now() - startedAt));

  const emptyResult = (diagnostic?: string): SalesmotionAccountDossier => ({
    matched: false,
    sourceKind: 'none',
    companyProfile: {},
    signals: [],
    adjacentRolesFromHiring: [],
    structuredDossierText: '',
    counts: {
      workspaceSignals: 0,
      insightItems: 0,
      newsArticles: 0,
      jobOpenings: 0,
      filings: 0,
      hasEarningsAnalysis: false,
    },
    diagnostic,
  });

  const apiKey = opts.apiKey.trim();
  if (!apiKey) return emptyResult();

  const cleanDomain = cleanDomainInput(opts.domain);
  const companyName = opts.companyName.trim();
  const resolveInput = cleanDomain || companyName;
  if (!resolveInput) return emptyResult();

  const diagnostics: string[] = [];

  // --------------------------------------------------------------------------
  // Phase 1 (Parallel): Workspace Account Insights + Public Company Resolution
  // --------------------------------------------------------------------------
  const insightsQuery = cleanDomain
    ? `/account-insights?domain=${encodeURIComponent(cleanDomain)}&include=signals&signalsLimit=25`
    : `/account-insights?query=${encodeURIComponent(companyName)}&include=signals&signalsLimit=25`;

  const [insightsInitialRes, resolveInitialRes] = await Promise.all([
    fetchSmJson<Record<string, unknown>>(insightsQuery, apiKey, Math.min(8000, remainingMs())),
    fetchSmJson<Record<string, unknown>>(
      `/companies/resolve?input=${encodeURIComponent(resolveInput)}`,
      apiKey,
      Math.min(7000, remainingMs())
    ),
  ]);

  let insightsPayload = insightsInitialRes.data;

  // If domain lookup returned not_found in workspace, retry once by company name
  if (
    cleanDomain &&
    companyName &&
    insightsPayload &&
    insightsPayload.status === 'not_found' &&
    remainingMs() > 4500
  ) {
    const byName = await fetchSmJson<Record<string, unknown>>(
      `/account-insights?query=${encodeURIComponent(companyName)}&include=signals&signalsLimit=25`,
      apiKey,
      Math.min(5000, remainingMs())
    );
    if (byName.ok && byName.data) insightsPayload = byName.data;
  }

  // If multiple_matches returned a bestMatch.accountId, fetch that exact account
  if (
    insightsPayload &&
    insightsPayload.status === 'multiple_matches' &&
    insightsPayload.bestMatch &&
    typeof (insightsPayload.bestMatch as Record<string, unknown>).accountId === 'number' &&
    remainingMs() > 4500
  ) {
    const bestId = (insightsPayload.bestMatch as Record<string, unknown>).accountId as number;
    const byId = await fetchSmJson<Record<string, unknown>>(
      `/account-insights?accountId=${bestId}&include=signals&signalsLimit=25`,
      apiKey,
      Math.min(5000, remainingMs())
    );
    if (byId.ok && byId.data) insightsPayload = byId.data;
  }

  const hasWorkspaceInsights = Boolean(
    insightsPayload && insightsPayload.status === 'found' && insightsPayload.data
  );
  const wsData = hasWorkspaceInsights
    ? (insightsPayload!.data as Record<string, unknown>)
    : null;
  const wsIncluded = hasWorkspaceInsights
    ? ((insightsPayload!.included || {}) as Record<string, unknown>)
    : {};
  const wsProfile = (wsData?.profile || {}) as Record<string, unknown>;

  // Determine canonical public companyId from either workspace insights or /companies/resolve
  let resolvedCompanyObj =
    ((resolveInitialRes.data?.data as Record<string, unknown> | undefined)?.company as
      | Record<string, unknown>
      | undefined) || null;
  let companyId =
    (typeof wsProfile.companyId === 'string' && wsProfile.companyId.trim()) ||
    (typeof resolvedCompanyObj?.id === 'string' && resolvedCompanyObj.id.trim()) ||
    '';

  // If domain didn't resolve in public company graph, try resolving by company name
  if (!companyId && cleanDomain && companyName && remainingMs() > 4500) {
    const byNameResolve = await fetchSmJson<Record<string, unknown>>(
      `/companies/resolve?input=${encodeURIComponent(companyName)}`,
      apiKey,
      Math.min(5000, remainingMs())
    );
    const comp = (byNameResolve.data?.data as Record<string, unknown> | undefined)?.company as
      | Record<string, unknown>
      | undefined;
    if (comp && typeof comp.id === 'string') {
      resolvedCompanyObj = comp;
      companyId = comp.id.trim();
    }
  }

  // Fallback to /companies/by-input/{domain} if /companies/resolve didn't return an id
  if (!companyId && cleanDomain && remainingMs() > 4500) {
    const byInputRes = await fetchSmJson<Record<string, unknown>>(
      `/companies/by-input/${encodeURIComponent(cleanDomain)}`,
      apiKey,
      Math.min(5000, remainingMs())
    );
    const comp = (byInputRes.data?.data as Record<string, unknown> | undefined) || null;
    if (comp && typeof comp.id === 'string') {
      resolvedCompanyObj = comp;
      companyId = comp.id.trim();
    }
  }

  // --------------------------------------------------------------------------
  // Phase 2 (Parallel): Deep Public Company Graph (Insights + Earnings + News + Jobs + Filings)
  // --------------------------------------------------------------------------
  let companyDetailData: Record<string, unknown> | null = null;
  let companyDetailIncluded: Record<string, unknown> = {};
  let newsArticles: Array<Record<string, unknown>> = [];
  let jobOpenings: Array<Record<string, unknown>> = [];
  let filings: Array<Record<string, unknown>> = [];

  if (companyId && remainingMs() > 3000) {
    const step2Budget = Math.min(9500, remainingMs());
    const [detailRes, newsRes, jobsRes, filingsRes] = await Promise.all([
      fetchSmJson<Record<string, unknown>>(
        `/companies/${encodeURIComponent(companyId)}?include=latestEarningsCall,latestEarningsCallAnalysis&onlyWithFields=id,name,domain,description,industry,headquartersLocation,numberOfEmployees,mainStockSymbol,fiscalYearInfo,insights`,
        apiKey,
        step2Budget
      ),
      fetchSmJson<Record<string, unknown>>(
        `/companies/${encodeURIComponent(companyId)}/news-articles?perPage=12`,
        apiKey,
        step2Budget
      ),
      fetchSmJson<Record<string, unknown>>(
        `/companies/${encodeURIComponent(companyId)}/job-openings?perPage=15`,
        apiKey,
        step2Budget
      ),
      fetchSmJson<Record<string, unknown>>(
        `/companies/${encodeURIComponent(companyId)}/filings?perPage=5`,
        apiKey,
        step2Budget
      ),
    ]);

    if (detailRes.ok && detailRes.data?.data) {
      companyDetailData = detailRes.data.data as Record<string, unknown>;
      companyDetailIncluded = (detailRes.data.included || {}) as Record<string, unknown>;
    } else if (detailRes.error) {
      diagnostics.push(`company detail: ${detailRes.error}`);
    }

    if (newsRes.ok && Array.isArray(newsRes.data?.data)) {
      newsArticles = newsRes.data.data as Array<Record<string, unknown>>;
    }
    if (jobsRes.ok && Array.isArray(jobsRes.data?.data)) {
      jobOpenings = jobsRes.data.data as Array<Record<string, unknown>>;
    }
    if (filingsRes.ok && Array.isArray(filingsRes.data?.data)) {
      filings = filingsRes.data.data as Array<Record<string, unknown>>;
    }
  }

  const baseCompany = companyDetailData || resolvedCompanyObj || wsProfile || {};
  const hasPublicGraph = Boolean(
    companyDetailData || newsArticles.length > 0 || jobOpenings.length > 0 || filings.length > 0
  );

  if (!hasWorkspaceInsights && !hasPublicGraph) {
    return emptyResult(diagnostics.join('; ') || 'No matching account intelligence found.');
  }

  // --------------------------------------------------------------------------
  // Assemble Normalized Signals (White-Labeled, Behaviour 12 & 13 Enforced)
  // --------------------------------------------------------------------------
  const signals: SalesmotionSignalItem[] = [];
  const seenKeys = new Set<string>();
  const today = new Date().toISOString().slice(0, 10);

  const pushSignal = (item: SalesmotionSignalItem) => {
    const dedupeKey = (item.sourceUrl || item.title).toLowerCase().trim();
    if (!dedupeKey || seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    signals.push(item);
  };

  // 1) Workspace tracked signals
  const rawWsSignals = Array.isArray(wsIncluded.signals)
    ? (wsIncluded.signals as Array<Record<string, unknown>>)
    : [];
  let workspaceSignalCount = 0;
  for (let i = 0; i < rawWsSignals.length; i++) {
    const s = rawWsSignals[i];
    const headline = String(s.headline || '').trim();
    if (!headline) continue;
    const summary = String(s.smartSummary || s.description || headline).trim().slice(0, 420);
    const sources = Array.isArray(s.sources) ? (s.sources as Array<Record<string, unknown>>) : [];
    const primarySrc = sources.find((src) => sanitizePublicUrl(String(src.url || ''))) || sources[0];
    const sourceUrl = sanitizePublicUrl(String(primarySrc?.url || ''));
    const sourceName =
      String(primarySrc?.name || '').trim() || hostnameLabel(sourceUrl, 'Public market signal');
    const dnm = checkDoNotMention(`${headline} ${summary}`);
    const cat = mapSignalTypeToCatalogue(
      String(s.type || ''),
      String(s.subtype || ''),
      `${headline} ${summary}`
    );
    workspaceSignalCount += 1;
    pushSignal({
      id: `sm-sig-${s.id || i}`,
      catalogueId: cat.catalogueId,
      group: cat.group,
      title: headline,
      summary,
      label: sourceUrl ? 'Known' : 'Assumed',
      sourceName,
      sourceType: inferSourceTypeFromUrl(sourceUrl, sourceName),
      sourceUrl,
      publishedDate: normalizeDate(String(s.date || s.createdAt || '')),
      doNotMention: dnm.flagged,
      doNotMentionReason: dnm.reason,
      origin: 'public_exa',
    });
  }

  // 2) Public company structured insights (financials, projects, goals, opportunities, challenges, people changes)
  const rawInsightsObj = (companyDetailData?.insights || {}) as Record<string, unknown>;
  const insightContent = (rawInsightsObj.content || rawInsightsObj) as Record<string, unknown>;
  const dossierSections: string[] = [];
  let insightItemsCount = 0;

  // Profile & Fiscal Calendar
  const fiscalYearInfo = (baseCompany.fiscalYearInfo || null) as Record<string, unknown> | null;
  let fiscalYearSummary = '';
  if (fiscalYearInfo) {
    const fy = fiscalYearInfo.currentFiscalYear;
    const q = fiscalYearInfo.currentQuarter;
    const qEnd = typeof fiscalYearInfo.currentQuarterEnd === 'string'
      ? fiscalYearInfo.currentQuarterEnd.slice(0, 10)
      : '';
    const fyStart = typeof fiscalYearInfo.currentFiscalYearStart === 'string'
      ? fiscalYearInfo.currentFiscalYearStart.slice(0, 10)
      : '';
    fiscalYearSummary = `FY${fy || ''} Q${q || ''} (current quarter ends ${qEnd || 'N/A'}, fiscal year started ${fyStart || 'N/A'})`;
  }

  const profileLines: string[] = [];
  if (baseCompany.name) profileLines.push(`Company: ${String(baseCompany.name)}`);
  if (baseCompany.domain) profileLines.push(`Domain: ${String(baseCompany.domain)}`);
  if (baseCompany.industry) profileLines.push(`Industry: ${String(baseCompany.industry)}`);
  if (baseCompany.headquartersLocation) {
    profileLines.push(`Headquarters: ${String(baseCompany.headquartersLocation)}`);
  }
  if (baseCompany.numberOfEmployees) {
    profileLines.push(`Headcount: ${String(baseCompany.numberOfEmployees)} employees`);
  }
  if (baseCompany.mainStockSymbol) {
    profileLines.push(`Ticker: ${String(baseCompany.mainStockSymbol)}`);
  }
  if (fiscalYearSummary) profileLines.push(`Fiscal Calendar: ${fiscalYearSummary}`);
  if (baseCompany.description) {
    profileLines.push(`Overview: ${String(baseCompany.description).replace(/\s+/g, ' ').trim().slice(0, 600)}`);
  }
  if (profileLines.length > 0) {
    dossierSections.push(`COMPANY PROFILE & FISCAL CALENDAR:\n${profileLines.join('\n')}`);
  }

  const insightCategorySpecs: Array<{
    key: string;
    heading: string;
    catalogueId: string;
    group: SalesmotionSignalItem['group'];
  }> = [
    { key: 'financials', heading: 'FINANCIAL PERFORMANCE & GUIDANCE', catalogueId: 'C1', group: 'company' },
    { key: 'businessGoals', heading: 'LEADERSHIP & BUSINESS GOALS', catalogueId: 'C2', group: 'company' },
    { key: 'aspirations', heading: 'STRATEGIC ASPIRATIONS', catalogueId: 'C2', group: 'company' },
    { key: 'strategicInitiatives', heading: 'STRATEGIC & DIGITAL / AI INITIATIVES', catalogueId: 'B1', group: 'buying' },
    { key: 'keyProjects', heading: 'KEY PROJECTS & DEPLOYMENTS', catalogueId: 'B1', group: 'buying' },
    { key: 'keyPeopleChanges', heading: 'KEY LEADERSHIP & PEOPLE CHANGES', catalogueId: 'P1', group: 'person' },
    { key: 'opportunities', heading: 'COMMERCIAL & EXPANSION OPPORTUNITIES', catalogueId: 'B1', group: 'buying' },
    { key: 'challenges', heading: 'EXTERNAL PRESSURES & CHALLENGES', catalogueId: 'C2', group: 'company' },
    { key: 'risks', heading: 'RISK FACTORS & HEADWINDS', catalogueId: 'C2', group: 'company' },
    { key: 'macroeconomicPerspective', heading: 'MACROECONOMIC & MARKET CONTEXT', catalogueId: 'C2', group: 'company' },
    { key: 'businessModel', heading: 'BUSINESS MODEL & REVENUE DRIVERS', catalogueId: 'C1', group: 'company' },
    { key: 'recentPressAnnouncements', heading: 'RECENT PRESS ANNOUNCEMENTS', catalogueId: 'C2', group: 'company' },
  ];

  for (const spec of insightCategorySpecs) {
    const rawItems = insightContent[spec.key];
    if (!Array.isArray(rawItems) || rawItems.length === 0) continue;
    const lines: string[] = [];
    rawItems.slice(0, 6).forEach((entry, idx) => {
      let text = '';
      let citationUrl = '';
      if (typeof entry === 'string') {
        text = entry.trim();
      } else if (entry && typeof entry === 'object') {
        const e = entry as Record<string, unknown>;
        text = String(e.content || e.text || e.summary || '').trim();
        const cits = Array.isArray(e.citations) ? (e.citations as unknown[]) : [];
        const firstValid = cits
          .map((c) => (typeof c === 'string' ? sanitizePublicUrl(c) : ''))
          .find(Boolean);
        citationUrl = firstValid || '';
      }
      if (!text) return;
      const isMetaNoise =
        /^(?:the\s+(?:most\s+recently\s+available|supplied|provided|given|available)\s+(?:financial|content|text|document|source|sources|data|information)|based\s+on\s+the\s+(?:supplied|provided)\s+(?:sources|content)|no\s+(?:explicit|public|recent)\s+(?:mention|information|data|disclosure)|not\s+(?:disclosed|mentioned|specified|available)\s+in\s+the|there\s+is\s+no\s+(?:mention|explicit|public))/i.test(
          text
        );
      if (isMetaNoise) return;
      insightItemsCount += 1;
      lines.push(`- ${text}${citationUrl ? ` (source: ${citationUrl})` : ''}`);

      // Promote cited insight items to merged signals (top 2 per high-value category)
      if (citationUrl && idx < 2) {
        const dnm = checkDoNotMention(text);
        const headline = text.split(/(?<=[.!?])\s+/)[0].slice(0, 125);
        pushSignal({
          id: `sm-ins-${spec.key}-${idx}`,
          catalogueId: spec.catalogueId,
          group: spec.group,
          title: headline,
          summary: text.slice(0, 420),
          label: 'Known',
          sourceName: hostnameLabel(citationUrl, 'Company filing & investor release'),
          sourceType: inferSourceTypeFromUrl(citationUrl),
          sourceUrl: citationUrl,
          publishedDate: today,
          doNotMention: dnm.flagged,
          doNotMentionReason: dnm.reason,
          origin: 'public_filing',
        });
      }
    });
    if (lines.length > 0) {
      dossierSections.push(`${spec.heading}:\n${lines.join('\n')}`);
    }
  }

  // 3) Workspace Account Insights Summary, Research, SWOT & Value Hypothesis (when tracked)
  if (wsData) {
    const summaryObj = (wsData.summary || {}) as Record<string, unknown>;
    const researchObj = (wsData.research || {}) as Record<string, unknown>;
    const swotObj = (wsData.swotAnalysis || {}) as Record<string, unknown>;
    const valueObj = (wsData.value || {}) as Record<string, unknown>;

    const appendBlock = (title: string, items: string[]) => {
      if (items.length > 0) {
        dossierSections.push(`${title}:\n${items.map((x) => `- ${x}`).join('\n')}`);
      }
    };

    appendBlock('EXECUTIVE KEY INSIGHTS', toStringList(summaryObj.keyInsights, 8));
    appendBlock('STRATEGIC OPPORTUNITIES', toStringList(summaryObj.opportunities, 6));
    appendBlock('CHALLENGES & OBSTACLES', toStringList(summaryObj.challenges, 6));
    appendBlock('PEOPLE & LEADERSHIP UPDATES', [
      ...toStringList(summaryObj.peopleUpdates, 6),
      ...toStringList(researchObj.keyPeopleChanges, 6),
    ]);
    appendBlock('EXECUTIVE PERSPECTIVE', toStringList(summaryObj.executivePerspective, 5));
    appendBlock('TALKING POINTS & ANGLES', toStringList(summaryObj.talkingPoints, 6));
    appendBlock('ACCOUNT RESEARCH OVERVIEW', [
      ...toStringList(researchObj.companyOverview, 5),
      ...toStringList(researchObj.keyProjects, 6),
      ...toStringList(researchObj.strategicInitiatives, 6),
    ]);

    const swotLines: string[] = [];
    const sStr = toStringList(swotObj.strengths, 4);
    const sWeak = toStringList(swotObj.weaknesses, 4);
    const sOpp = toStringList(swotObj.opportunities, 4);
    const sThr = toStringList(swotObj.threats, 4);
    if (sStr.length) swotLines.push(`Strengths: ${sStr.join(' | ')}`);
    if (sWeak.length) swotLines.push(`Weaknesses: ${sWeak.join(' | ')}`);
    if (sOpp.length) swotLines.push(`Opportunities: ${sOpp.join(' | ')}`);
    if (sThr.length) swotLines.push(`Threats: ${sThr.join(' | ')}`);
    if (swotLines.length > 0) {
      dossierSections.push(`SWOT ANALYSIS:\n${swotLines.join('\n')}`);
    }

    appendBlock('VALUE HYPOTHESES & POV ANGLES', [
      ...toStringList(valueObj.valueHypothesis, 5),
      ...toStringList(valueObj.pointOfView, 5),
    ]);
  }

  // 4) Latest Earnings Call Analysis (if public company)
  const earningsAnalysis = companyDetailIncluded.latestEarningsCallAnalysis as
    | Record<string, unknown>
    | undefined;
  let hasEarningsAnalysis = false;
  if (earningsAnalysis && typeof earningsAnalysis === 'object') {
    const serialized = JSON.stringify(earningsAnalysis);
    if (serialized.length > 30) {
      hasEarningsAnalysis = true;
      dossierSections.push(
        `LATEST EARNINGS CALL ANALYSIS:\n${serialized.slice(0, 2600)}`
      );
    }
  }

  // 5) Dated News Articles
  for (let i = 0; i < newsArticles.length; i++) {
    const art = newsArticles[i];
    const headline = String(art.headline || '').trim();
    if (!headline) continue;
    const url = sanitizePublicUrl(String(art.url || ''));
    const publisher = String(art.publisher || '').trim() || hostnameLabel(url, 'News report');
    const summary = String(art.excerpt || art.description || headline).trim().slice(0, 400);
    const dnm = checkDoNotMention(`${headline} ${summary}`);
    const cat = mapSignalTypeToCatalogue('news', '', `${headline} ${summary}`);
    pushSignal({
      id: `sm-news-${art.id || i}`,
      catalogueId: cat.catalogueId,
      group: cat.group,
      title: headline,
      summary,
      label: url ? 'Known' : 'Assumed',
      sourceName: publisher,
      sourceType: inferSourceTypeFromUrl(url, publisher),
      sourceUrl: url,
      publishedDate: normalizeDate(String(art.datePublished || '')),
      doNotMention: dnm.flagged,
      doNotMentionReason: dnm.reason,
      origin: 'public_exa',
    });
  }

  // 6) Active Job Openings -> Adjacent Roles + Tech / Hiring Signals
  const adjacentRolesSet = new Set<string>();
  const jobLines: string[] = [];
  for (let i = 0; i < jobOpenings.length; i++) {
    const job = jobOpenings[i];
    const title = String(job.title || '').trim();
    if (!title) continue;
    const location = String(job.location || '').trim();
    const seniority = String(job.seniorityLevel || '').trim();
    const fn = String(job.jobFunction || '').trim();
    const posted = normalizeDate(String(job.postedOn || ''));
    const url = sanitizePublicUrl(String(job.url || ''));
    const descExcerpt = String(job.jobDescription || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    jobLines.push(
      `- ${title}${location ? ` (${location})` : ''}${seniority ? ` · ${seniority}` : ''}${fn ? ` · ${fn}` : ''} [posted ${posted}]${descExcerpt ? ` — ${descExcerpt}` : ''}`
    );

    if (/(vp|vice president|director|head|chief|principal|architect|lead|manager|ciso|cio|cto|ai|data|cloud|security|platform|enterprise|transformation)/i.test(title)) {
      adjacentRolesSet.add(location ? `${title} (${location})` : title);
    }

    // Add top 3 strategic leadership/tech job adverts as dated hiring signals
    if (
      i < 3 &&
      /(vp|vice president|director|head|chief|architect|ai|data|cloud|security|platform|digital)/i.test(title)
    ) {
      pushSignal({
        id: `sm-job-${job.id || i}`,
        catalogueId: 'B1',
        group: 'buying',
        title: `Active hiring: ${title}${location ? ` (${location})` : ''}`,
        summary: descExcerpt || `${companyName} is actively hiring for ${title} (${fn || seniority || 'Enterprise role'}).`,
        label: url ? 'Known' : 'Assumed',
        sourceName: hostnameLabel(url, 'Company Careers'),
        sourceType: 'Job advert',
        sourceUrl: url,
        publishedDate: posted,
        doNotMention: false,
        origin: 'public_exa',
      });
    }
  }

  if (jobLines.length > 0) {
    dossierSections.push(
      `ACTIVE HIRING & ADJACENT ROLES SIGNAL (${jobOpenings.length} open roles sampled — reveals active initiatives, tech stack & adjacent stakeholders):\n${jobLines.slice(0, 15).join('\n')}`
    );
  }

  // 7) Official Regulatory / SEC Filings
  const filingLines: string[] = [];
  for (let i = 0; i < filings.length; i++) {
    const f = filings[i];
    const type = String(f.type || 'Filing').trim();
    const filingDate = normalizeDate(String(f.filingDate || f.reportDate || ''));
    const url = sanitizePublicUrl(String(f.url || ''));
    const fyLabel = f.fiscalYear ? `FY${f.fiscalYear}${f.quarter ? ` Q${f.quarter}` : ''}` : '';
    filingLines.push(`- ${type} ${fyLabel} filed ${filingDate}${url ? ` (${url})` : ''}`);

    if (url && i < 2) {
      pushSignal({
        id: `sm-filing-${f.id || i}`,
        catalogueId: 'C1',
        group: 'company',
        title: `${companyName} ${type} regulatory filing${fyLabel ? ` (${fyLabel})` : ''}`,
        summary: `Official ${type} filing submitted on ${filingDate}${fyLabel ? ` covering ${fyLabel}` : ''}.`,
        label: 'Known',
        sourceName: hostnameLabel(url, 'Official Regulatory Filing'),
        sourceType: 'Official / Registry',
        sourceUrl: url,
        publishedDate: filingDate,
        doNotMention: false,
        origin: 'public_filing',
      });
    }
  }
  if (filingLines.length > 0) {
    dossierSections.push(`OFFICIAL REGULATORY FILINGS:\n${filingLines.join('\n')}`);
  }

  const structuredDossierText = dossierSections.join('\n\n').slice(0, 15000);
  const sourceKind: SalesmotionAccountDossier['sourceKind'] =
    hasWorkspaceInsights && hasPublicGraph
      ? 'combined'
      : hasWorkspaceInsights
        ? 'workspace_account_insights'
        : 'public_company_graph';

  return {
    matched: true,
    sourceKind,
    companyProfile: {
      name: typeof baseCompany.name === 'string' ? baseCompany.name : undefined,
      domain: typeof baseCompany.domain === 'string' ? baseCompany.domain : undefined,
      industry: typeof baseCompany.industry === 'string' ? baseCompany.industry : undefined,
      headquartersLocation:
        typeof baseCompany.headquartersLocation === 'string'
          ? baseCompany.headquartersLocation
          : undefined,
      numberOfEmployees:
        typeof baseCompany.numberOfEmployees === 'number'
          ? baseCompany.numberOfEmployees
          : undefined,
      mainStockSymbol:
        typeof baseCompany.mainStockSymbol === 'string'
          ? baseCompany.mainStockSymbol
          : undefined,
      description:
        typeof baseCompany.description === 'string' ? baseCompany.description : undefined,
      fiscalYearSummary: fiscalYearSummary || undefined,
    },
    signals,
    adjacentRolesFromHiring: Array.from(adjacentRolesSet).slice(0, 10),
    structuredDossierText,
    counts: {
      workspaceSignals: workspaceSignalCount,
      insightItems: insightItemsCount,
      newsArticles: newsArticles.length,
      jobOpenings: jobOpenings.length,
      filings: filings.length,
      hasEarningsAnalysis,
    },
    diagnostic: diagnostics.length > 0 ? diagnostics.join('; ') : undefined,
  };
}
