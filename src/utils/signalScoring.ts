// ============================================================================
// WhyLine Multi-Signal Convergence Scoring Engine
// Evaluates converging B2B buying triggers across live public signals & filings
// using vertical-specific weights, recency decay, source credibility, and
// strict single-signal capping so vague isolated mentions never rank hot.
//
// Enforces:
//   - Behaviour 11: "Leave until" / frozen accounts are strictly capped & parked
//   - Behaviour 12: Flagged sensitive signals excluded from positive intent score
//   - White-label hygiene: Zero third-party signal provider names exposed
// ============================================================================

import { AccountRecord, ClaimLabel, SellerProfile, SourceType } from '../types/whyline';

export type SignalCategoryId =
  | 'leadership_change'
  | 'rfp_tender'
  | 'digital_ai_initiative'
  | 'strategic_hiring'
  | 'financial_fiscal'
  | 'regulatory_compliance';

export type ConvergenceTier =
  | 'high_convergence'
  | 'emerging'
  | 'single_signal'
  | 'minimal'
  | 'parked';

export type VerticalProfileId =
  | 'enterprise_software'
  | 'financial_services'
  | 'education'
  | 'enterprise_general';

export interface ScoredSignalEvidence {
  id: string;
  title: string;
  summary: string;
  publishedDate: string;
  sourceName: string;
  sourceType: SourceType;
  sourceUrl: string;
  label: ClaimLabel;
  recencyLabel: string;
  recencyMultiplier: number;
  credibilityMultiplier: number;
}

export interface ScoredTriggerCategory {
  id: SignalCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  verticalWeight: number;
  pointsEarned: number;
  matched: boolean;
  corroborated: boolean;
  signals: ScoredSignalEvidence[];
}

export interface AccountSignalScore {
  score: number;
  tier: ConvergenceTier;
  tierLabel: string;
  verticalId: VerticalProfileId;
  verticalLabel: string;
  matchedCategoryCount: number;
  totalSafeSignalCount: number;
  basePoints: number;
  convergenceBonus: number;
  icpFitBonus: number;
  cappedBySingleSignal: boolean;
  parkedByFreeze: boolean;
  summaryLine: string;
  categories: ScoredTriggerCategory[];
  matchedCategories: ScoredTriggerCategory[];
  unobservedCategories: ScoredTriggerCategory[];
  sensitiveSignals: Array<{
    id: string;
    title: string;
    reason?: string;
    publishedDate: string;
    sourceName: string;
    sourceUrl: string;
  }>;
}

interface CategoryDefinition {
  id: SignalCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  pattern: RegExp;
}

const CATEGORY_DEFINITIONS: CategoryDefinition[] = [
  {
    id: 'leadership_change',
    label: 'Executive & IT Leadership Change',
    shortLabel: 'Leadership',
    description: 'New CIO, CISO, CTO, CDO, VP Technology, or executive committee appointment.',
    pattern:
      /\b(cio|ciso|cto|cdo|chief information|chief technology|chief security|chief digital|chief data|chief ai|vp technology|vp engineering|head of it|head of cloud|head of security|appointed|appoints|joins as|new ceo|new cfo|executive committee|leadership change|new head|named chief)\b/i,
  },
  {
    id: 'rfp_tender',
    label: 'RFP, Tender & Vendor Selection',
    shortLabel: 'RFP / Switch',
    description: 'Open tender, procurement cycle, system replacement, or strategic vendor partnership.',
    pattern:
      /\b(rfp|rfi|tender|procurement|vendor|partner|partnership|alliance|replace|replacement|switching|contract award|selected|standardize|standardise|migration from|consolidat|retiring|clear-out|decommission|sit alongside|multi-year agreement)\b/i,
  },
  {
    id: 'digital_ai_initiative',
    label: 'Digital, AI & Cloud Initiative',
    shortLabel: 'AI / Digital',
    description: 'Active enterprise AI, sovereign cloud, data platform, or digital modernization programme.',
    pattern:
      /\b(ai\b|artificial intelligence|genai|generative ai|llm|agentic|machine learning|digital transformation|cloud|sovereign|modernization|modernisation|automation|telemetry|smart-grid|smart grid|data platform|analytics|cybersecurity|zero-trust|zero trust|autonomous|platform launch|rollout|roadmap)\b/i,
  },
  {
    id: 'strategic_hiring',
    label: 'Strategic Hiring & Team Expansion',
    shortLabel: 'Hiring',
    description: 'Active recruitment for technical, security, data, AI, or transformation leadership roles.',
    pattern:
      /\b(active hiring|hiring|job opening|recruiting|recruitment|careers|headcount|expanding team|building out|seeking a|director,|vice president,|architect|engineer|manager,|controller|head of )\b/i,
  },
  {
    id: 'financial_fiscal',
    label: 'Financial Catalyst & Fiscal Window',
    shortLabel: 'Financial / FY',
    description: 'Earnings momentum, capex/funding allocation, M&A, or fiscal year-end buying window.',
    pattern:
      /\b(revenue|earnings|q1\b|q2\b|q3\b|q4\b|fy20|fiscal|quarter|margin|profit|acv|rpo|capex|investment|funding|raises|raised|million|billion|\$\d|aed \d|sar \d|acquisition|acquire|merger|m&a|ipo|expansion|budget|annual report|10-k|10-q|8-k|filing)\b/i,
  },
  {
    id: 'regulatory_compliance',
    label: 'Regulatory & Compliance Pressure',
    shortLabel: 'Regulatory',
    description: 'Central bank, sovereign data residency, cybersecurity, or industry regulatory mandate.',
    pattern:
      /\b(regulat|compliance|cbuae|sama|nca\b|adgm|difc|qcb|gdpr|pdpl|iso 27001|nist|sovereign data|data residency|audit|governance|mandate|circular|central bank|sec filing|risk committee|board oversight)\b/i,
  },
];

const VERTICAL_PROFILES: Record<
  VerticalProfileId,
  { label: string; weights: Record<SignalCategoryId, number> }
> = {
  enterprise_software: {
    label: 'Enterprise Software & Tech',
    weights: {
      leadership_change: 20,
      rfp_tender: 19,
      digital_ai_initiative: 19,
      strategic_hiring: 13,
      financial_fiscal: 12,
      regulatory_compliance: 10,
    },
  },
  financial_services: {
    label: 'Banking & Financial Services',
    weights: {
      regulatory_compliance: 21,
      digital_ai_initiative: 18,
      leadership_change: 18,
      rfp_tender: 16,
      financial_fiscal: 12,
      strategic_hiring: 11,
    },
  },
  education: {
    label: 'Education & Academic',
    weights: {
      financial_fiscal: 22,
      rfp_tender: 20,
      digital_ai_initiative: 15,
      leadership_change: 15,
      regulatory_compliance: 12,
      strategic_hiring: 10,
    },
  },
  enterprise_general: {
    label: 'Enterprise & Operations',
    weights: {
      rfp_tender: 20,
      digital_ai_initiative: 18,
      leadership_change: 18,
      financial_fiscal: 14,
      strategic_hiring: 13,
      regulatory_compliance: 12,
    },
  },
};

function stripMarkup(text: string): string {
  return String(text || '')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectVerticalProfile(
  industry: string,
  sellerIndustries?: string[]
): VerticalProfileId {
  const hay = `${industry || ''} ${(sellerIndustries || []).join(' ')}`.toLowerCase();
  if (/(education|university|school|academic|edtech|higher ed|ministry of education)/.test(industry.toLowerCase())) {
    return 'education';
  }
  if (/(bank|financial|fintech|insurance|wealth|capital|asset management|payments)/.test(industry.toLowerCase())) {
    return 'financial_services';
  }
  if (/(software|saas|cloud|telecom|technology|cybersecurity|it services|ai\b|data)/.test(industry.toLowerCase())) {
    return 'enterprise_software';
  }
  if (/(education|university|school|academic)/.test(hay)) {
    return 'education';
  }
  return 'enterprise_general';
}

function computeRecency(publishedDate?: string): { multiplier: number; label: string } {
  const s = String(publishedDate || '').trim();
  const match = s.match(/\d{4}-\d{2}-\d{2}/);
  if (!match) return { multiplier: 0.85, label: 'Recent' };
  const parsed = Date.parse(match[0]);
  if (Number.isNaN(parsed)) return { multiplier: 0.85, label: 'Recent' };
  const ageDays = Math.max(0, Math.floor((Date.now() - parsed) / (1000 * 60 * 60 * 24)));
  if (ageDays <= 60) return { multiplier: 1.0, label: ageDays <= 14 ? 'Last 14d' : `${ageDays}d ago` };
  if (ageDays <= 180) return { multiplier: 0.88, label: `${Math.round(ageDays / 30)}mo ago` };
  return { multiplier: 0.7, label: '6mo+ ago' };
}

function computeCredibility(sourceType?: SourceType, label?: ClaimLabel): number {
  if (label === 'Gap' || label === 'Unknown') return 0.45;
  if (label === 'Hypothesis') return 0.65;
  switch (sourceType) {
    case 'Official / Registry':
    case 'Company release':
      return 1.0;
    case 'Major news':
    case 'Job advert':
      return 0.95;
    case 'Rep context':
      return 0.92;
    case 'Industry data':
      return 0.85;
    case 'Blog / Opinion':
      return 0.72;
    default:
      return label === 'Known' ? 0.95 : 0.82;
  }
}

export function computeAccountSignalScore(
  account: AccountRecord,
  sellerProfile?: SellerProfile
): AccountSignalScore {
  const verticalId = detectVerticalProfile(account.industry, sellerProfile?.icpIndustries);
  const vertical = VERTICAL_PROFILES[verticalId];
  const isParked = account.timingVerdict === 'Leave until';

  // Collect all unique public signals from account.signals + brief.yearTimeline
  const sensitiveSignals: AccountSignalScore['sensitiveSignals'] = [];
  const rawSafeEvidence: Array<{
    id: string;
    title: string;
    summary: string;
    publishedDate: string;
    sourceName: string;
    sourceType: SourceType;
    sourceUrl: string;
    label: ClaimLabel;
    catalogueId?: string;
    group?: string;
  }> = [];

  const seenKeys = new Set<string>();

  for (const sig of account.signals || []) {
    if (!sig || !sig.title) continue;
    const cleanTitle = stripMarkup(sig.title);
    const cleanSummary = stripMarkup(sig.summary || sig.title);
    if (sig.doNotMention) {
      sensitiveSignals.push({
        id: sig.id,
        title: cleanTitle,
        reason: sig.doNotMentionReason,
        publishedDate: sig.publishedDate || '',
        sourceName: sig.sourceName || 'Public source',
        sourceUrl: sig.sourceUrl || '',
      });
      continue;
    }
    const key = (sig.sourceUrl || cleanTitle).toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    rawSafeEvidence.push({
      id: sig.id,
      title: cleanTitle,
      summary: cleanSummary,
      publishedDate: sig.publishedDate || '',
      sourceName: sig.sourceName || account.domain,
      sourceType: sig.sourceType || 'Major news',
      sourceUrl: sig.sourceUrl || '',
      label: sig.label || 'Assumed',
      catalogueId: sig.catalogueId,
      group: sig.group,
    });
  }

  const timelineItems = account.brief?.yearTimeline || [];
  for (let idx = 0; idx < timelineItems.length; idx++) {
    const ev = timelineItems[idx];
    if (!ev || !ev.event) continue;
    const cleanEvent = stripMarkup(ev.event);
    const key = (ev.sourceUrl || cleanEvent.slice(0, 72)).toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const headline = cleanEvent.split(/(?<=[.!?])\s+/)[0].slice(0, 125);
    rawSafeEvidence.push({
      id: `tl-${account.id}-${idx}`,
      title: headline,
      summary: cleanEvent,
      publishedDate: ev.date || account.brief.generatedAt || '',
      sourceName: ev.sourceName || account.domain,
      sourceType: ev.sourceType || 'Major news',
      sourceUrl: ev.sourceUrl || '',
      label: ev.label || 'Assumed',
    });
  }

  // Classify every safe signal into its matching trigger category (or categories)
  const bucketMap = new Map<SignalCategoryId, ScoredSignalEvidence[]>();
  for (const def of CATEGORY_DEFINITIONS) {
    bucketMap.set(def.id, []);
  }

  for (const item of rawSafeEvidence) {
    const hay = `${item.title} ${item.summary}`;
    const recency = computeRecency(item.publishedDate);
    const credibility = computeCredibility(item.sourceType, item.label);
    const evidence: ScoredSignalEvidence = {
      id: item.id,
      title: item.title,
      summary: item.summary,
      publishedDate: item.publishedDate,
      sourceName: item.sourceName,
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl,
      label: item.label,
      recencyLabel: recency.label,
      recencyMultiplier: recency.multiplier,
      credibilityMultiplier: credibility,
    };

    const matchedIds = new Set<SignalCategoryId>();

    // Explicit sourceType / group / catalogue hints first
    if (item.sourceType === 'Job advert') {
      matchedIds.add('strategic_hiring');
    }
    if (item.group === 'people' || item.catalogueId === 'P1') {
      matchedIds.add('leadership_change');
    }
    if (item.group === 'tenders') {
      matchedIds.add('rfp_tender');
    }
    if (item.group === 'rules') {
      matchedIds.add('regulatory_compliance');
    }
    if (item.group === 'money' || item.sourceType === 'Official / Registry') {
      if (/(revenue|earnings|fiscal|quarter|profit|margin|10-k|10-q|8-k|filing|funding|m&a|capex|billion|million)/i.test(hay)) {
        matchedIds.add('financial_fiscal');
      }
      if (/(regulat|compliance|cbuae|sama|nca|adgm|difc|central bank|audit|mandate)/i.test(hay)) {
        matchedIds.add('regulatory_compliance');
      }
    }

    // Keyword matching across all 6 B2B trigger definitions
    for (const def of CATEGORY_DEFINITIONS) {
      if (def.pattern.test(hay)) {
        matchedIds.add(def.id);
      }
    }

    // Cap a single signal to at most 2 highest-weight categories so one generic press release
    // cannot artificially inflate 4 different trigger buckets
    const prioritized = Array.from(matchedIds)
      .sort((a, b) => vertical.weights[b] - vertical.weights[a])
      .slice(0, 2);

    for (const catId of prioritized) {
      bucketMap.get(catId)!.push(evidence);
    }
  }

  // Incorporate explicit timing verdict context if tender open / replace with installedBaseTiming
  if (
    (account.timingVerdict === 'Approach now: tender open' ||
      account.timingVerdict === 'Approach now: replace') &&
    bucketMap.get('rfp_tender')!.length === 0 &&
    account.installedBaseTiming
  ) {
    const t = account.installedBaseTiming;
    const recency = computeRecency(t.basisDate);
    bucketMap.get('rfp_tender')!.push({
      id: `timing-${account.id}`,
      title: `${account.timingVerdict}: ${t.currentTools}`,
      summary: stripMarkup(t.basisLine),
      publishedDate: t.basisDate || '',
      sourceName: t.basisSourceName || account.domain,
      sourceType: t.basisSourceType || 'Major news',
      sourceUrl: t.basisSourceUrl || '',
      label: t.basisLabel || 'Assumed',
      recencyLabel: recency.label,
      recencyMultiplier: recency.multiplier,
      credibilityMultiplier: computeCredibility(t.basisSourceType, t.basisLabel),
    });
  }

  // Score each category transparently
  const categories: ScoredTriggerCategory[] = CATEGORY_DEFINITIONS.map((def) => {
    const items = bucketMap.get(def.id) || [];
    const verticalWeight = vertical.weights[def.id];
    if (items.length === 0) {
      return {
        id: def.id,
        label: def.label,
        shortLabel: def.shortLabel,
        description: def.description,
        verticalWeight,
        pointsEarned: 0,
        matched: false,
        corroborated: false,
        signals: [],
      };
    }

    // Sort signals within category by strength (recency * credibility) descending
    const sorted = [...items].sort(
      (a, b) =>
        b.recencyMultiplier * b.credibilityMultiplier -
        a.recencyMultiplier * a.credibilityMultiplier
    );
    const strongest = sorted[0];
    const corroborated = sorted.length >= 2;
    const rawPts =
      verticalWeight * strongest.recencyMultiplier * strongest.credibilityMultiplier +
      (corroborated ? 3 : 0);
    const pointsEarned = Math.min(verticalWeight + 3, Math.round(rawPts));

    return {
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      description: def.description,
      verticalWeight,
      pointsEarned,
      matched: true,
      corroborated,
      signals: sorted,
    };
  });

  const matchedCategories = categories
    .filter((c) => c.matched)
    .sort((a, b) => b.pointsEarned - a.pointsEarned);
  const unobservedCategories = categories.filter((c) => !c.matched);
  const matchedCategoryCount = matchedCategories.length;

  // ICP Vertical & Region Fit Bonus (max +6)
  let icpFitBonus = 0;
  if (sellerProfile) {
    const accInd = (account.industry || '').toLowerCase();
    const accReg = (account.region || '').toLowerCase();
    const indMatch = (sellerProfile.icpIndustries || []).some(
      (i) => i && (accInd.includes(i.toLowerCase()) || i.toLowerCase().includes(accInd))
    );
    const regMatch = (sellerProfile.icpRegions || []).some(
      (r) => r && (accReg.includes(r.toLowerCase()) || r.toLowerCase().includes(accReg))
    );
    if (indMatch) icpFitBonus += 4;
    if (regMatch) icpFitBonus += 2;
  }

  const basePoints = matchedCategories.reduce((sum, c) => sum + c.pointsEarned, 0);

  // Multi-Signal Convergence Bonus & Single-Signal Cap
  let convergenceBonus = 0;
  let score = 0;
  let tier: ConvergenceTier = 'minimal';
  let tierLabel = 'No Active Triggers';
  let cappedBySingleSignal = false;
  let summaryLine = '';

  if (isParked) {
    score = Math.min(22, Math.max(8, Math.round(basePoints * 0.25)));
    tier = 'parked';
    tierLabel = 'Parked · Freeze';
    summaryLine = account.leaveUntilLabel
      ? `Frozen until ${account.leaveUntilLabel} — deprioritized even if isolated mentions appear.`
      : 'Account currently in change freeze — deprioritized until timing opens.';
  } else if (matchedCategoryCount === 0) {
    score = Math.min(18, icpFitBonus);
    tier = 'minimal';
    tierLabel = 'No Active Triggers';
    summaryLine = 'No dated buying triggers detected yet — refresh brief or monitor for change.';
  } else if (matchedCategoryCount === 1) {
    // Core client rule: a single isolated trigger (e.g. "mentioned AI") MUST NEVER rank hot
    const uncapped = basePoints + icpFitBonus;
    score = Math.min(38, uncapped);
    cappedBySingleSignal = true;
    tier = 'single_signal';
    tierLabel = 'Single Signal · Monitor';
    summaryLine = `Only 1 trigger (${matchedCategories[0].shortLabel}) detected — capped until a 2nd converging signal confirms timing.`;
  } else if (matchedCategoryCount === 2) {
    convergenceBonus = 8;
    score = Math.min(72, basePoints + convergenceBonus + icpFitBonus);
    tier = 'emerging';
    tierLabel = 'Emerging Momentum';
    summaryLine = `2 converging triggers (${matchedCategories.map((c) => c.shortLabel).join(' + ')}) point to an active window.`;
  } else {
    convergenceBonus = matchedCategoryCount >= 5 ? 16 : matchedCategoryCount === 4 ? 13 : 10;
    score = Math.min(97, basePoints + convergenceBonus + icpFitBonus);
    tier = 'high_convergence';
    tierLabel = 'High Convergence';
    const topThree = matchedCategories
      .slice(0, 3)
      .map((c) => c.shortLabel)
      .join(' + ');
    summaryLine = `${matchedCategoryCount} converging triggers (${topThree}${
      matchedCategoryCount > 3 ? ` +${matchedCategoryCount - 3}` : ''
    }) confirm a high-priority buying window.`;
  }

  return {
    score,
    tier,
    tierLabel,
    verticalId,
    verticalLabel: vertical.label,
    matchedCategoryCount,
    totalSafeSignalCount: rawSafeEvidence.length,
    basePoints,
    convergenceBonus,
    icpFitBonus,
    cappedBySingleSignal,
    parkedByFreeze: isParked,
    summaryLine,
    categories,
    matchedCategories,
    unobservedCategories,
    sensitiveSignals,
  };
}
