// ============================================================================
// Deal Intelligence Domain — Brief v12 Builder
// Behaviour 13: Strictly imports public SignalItem ONLY. Zero Outreach imports.
// E5: Claim-Label & Source-Type Validator enforced on every signal and claim.
// ============================================================================

import {
  AccountRecord,
  BriefClaim,
  BriefV12,
  ClaimLabel,
  MeddpiccLetter,
  QualificationLetterItem,
  RepContextIntake,
  SignalItem,
  SourceType,
  TimingVerdict,
} from '../../types/whyline';
import { sanitizeCrmBriefSummary } from '../../utils/crmFields';
import { deepStripInapplicableRegulators } from '../../utils/regulatorFit';

const PLACEHOLDER_MEETING_DATE_RE = /^this week\s*[·,\-–]\s*11:00\s*gst$/i;
const REAL_MEETING_DATE_RE =
  /\b(mon|tue|tues|wed|thu|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|next week|jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december|\d{1,2}[:.]\d{2}(?:\s*(?:am|pm|gst|ast|utc|cet|gmt))?|\d{1,2}\s*(?:am|pm|gst|ast|utc|cet|gmt)|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|q[1-4]\s*202\d)\b/i;

/**
 * Returns a real scheduled meeting date/time string only when the input contains
 * an actual date, day-of-week, or time indicator and is not the legacy placeholder.
 * Pure meeting goals (e.g. "Pre-outreach account research") return ''.
 */
export function extractScheduledMeetingDate(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const withoutVenue = trimmed.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  if (!withoutVenue) return '';
  if (PLACEHOLDER_MEETING_DATE_RE.test(withoutVenue) || PLACEHOLDER_MEETING_DATE_RE.test(trimmed)) {
    return '';
  }
  return REAL_MEETING_DATE_RE.test(withoutVenue) ? trimmed : '';
}

function summarizeQualificationCounts(
  letters: Record<MeddpiccLetter, QualificationLetterItem>
): string {
  const keys: MeddpiccLetter[] = ['M', 'E', 'D1', 'D2', 'P', 'I', 'C1', 'C2'];
  let confirmed = 0;
  let buyerStated = 0;
  let hypothesis = 0;
  let unknown = 0;
  for (const k of keys) {
    const status = letters[k]?.status;
    if (status === 'Confirmed') confirmed += 1;
    else if (status === 'Buyer stated' || status === 'Confirmed verbal') buyerStated += 1;
    else if (status === 'Hypothesis') hypothesis += 1;
    else unknown += 1;
  }
  const parts = [`${confirmed} Confirmed`];
  if (buyerStated > 0) parts.push(`${buyerStated} Buyer stated`);
  parts.push(`${hypothesis} Hypothesis`, `${unknown} Unknown`);
  return parts.join(' · ');
}

/**
 * E5 Claim-Label & Source-Type Validator:
 * 1. A claim WITHOUT a source URL (unless sourceType === 'Rep context') CANNOT be 'Known' -> downgrades to 'Assumed'.
 * 2. A claim whose sourceType === 'Blog / Opinion' CANNOT be 'Known' -> downgrades to 'Assumed'.
 */
export function validateClaimLabel(
  label: ClaimLabel,
  sourceUrl?: string | null,
  sourceType?: SourceType | null
): ClaimLabel {
  if (label !== 'Known') return label;
  if (sourceType === 'Blog / Opinion') return 'Assumed';
  if (sourceType !== 'Rep context' && (!sourceUrl || !sourceUrl.trim())) return 'Assumed';
  return 'Known';
}

export function inferSourceType(
  sourceUrl?: string | null,
  sourceName?: string | null,
  origin?: SignalItem['origin']
): SourceType {
  if (origin === 'seller_note') return 'Rep context';
  const haystack = `${sourceUrl || ''} ${sourceName || ''}`.toLowerCase();
  if (
    origin === 'public_filing' ||
    /\.(gov|ae\/|sa\/)/.test(haystack) ||
    /(centralbank|cbuae|sama|nca\.gov|qcb|adgm|difc|tadawul|sec\.gov|registry|circular|regulatory|filing)/.test(
      haystack
    )
  ) {
    return 'Official / Registry';
  }
  if (/(careers|jobs|hiring|greenhouse|lever\.co|workday|job advert)/.test(haystack)) {
    return 'Job advert';
  }
  if (/(blog|medium\.com|substack|opinion|forum|watch|reddit|wordpress)/.test(haystack)) {
    return 'Blog / Opinion';
  }
  if (/(gartner|idc|forrester|mckinsey|bcg|benchmark|industry data|statista)/.test(haystack)) {
    return 'Industry data';
  }
  if (/(press|newsroom|investor|\/ir\b|release|annual report|earnings)/.test(haystack)) {
    return 'Company release';
  }
  return 'Major news';
}

export function validateSignalE5(signal: SignalItem): SignalItem {
  const sourceType: SourceType =
    signal.sourceType || inferSourceType(signal.sourceUrl, signal.sourceName, signal.origin);
  const label = validateClaimLabel(signal.label, signal.sourceUrl, sourceType);
  return {
    ...signal,
    sourceType,
    label,
  };
}

function validateClaimE5(claim: BriefClaim): BriefClaim {
  return {
    ...claim,
    label: validateClaimLabel(claim.label, claim.sourceUrl, claim.sourceType),
  };
}

function stripBriefMarkup(raw: string): string {
  return String(raw || '')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/)[^)]+\)/g, '$1')
    .replace(/(^|\n)\s*#{1,6}\s+/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?=[^\w*]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/\s*\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function deriveHqCityFromRegion(region?: string): string {
  const r = String(region || '').trim().toLowerCase();
  if (!r) return '';
  if (/\b(ksa|saudi|saudi arabia)\b/.test(r)) return 'Riyadh';
  if (/\b(uae|united arab emirates|dubai|abu dhabi)\b/.test(r)) return 'Dubai';
  if (/\bqatar\b/.test(r)) return 'Doha';
  if (/\bbahrain\b/.test(r)) return 'Manama';
  if (/\bkuwait\b/.test(r)) return 'Kuwait City';
  if (/\boman\b/.test(r)) return 'Muscat';
  return '';
}

function isRecentDatedSignal(signal: SignalItem): boolean {
  if (!signal || signal.doNotMention) return false;
  const raw = String(signal.publishedDate || '').trim();
  if (!raw || /^(undated|unknown|recent|n\/a|none|-|—)$/i.test(raw)) return false;

  let ts: number | null = null;
  const iso = raw.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) {
    ts = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  } else {
    const ym = raw.match(/\b(20\d{2})-(\d{2})\b/);
    if (ym) {
      ts = Date.UTC(Number(ym[1]), Number(ym[2]) - 1, 15);
    } else {
      const parsed = Date.parse(raw);
      if (!Number.isNaN(parsed)) ts = parsed;
    }
  }
  if (ts === null) return false;
  const ageDays = Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24));
  return ageDays <= 180;
}

function countRecentDatedSignals(signals: SignalItem[]): number {
  return signals.filter(isRecentDatedSignal).length;
}

const FINANCIAL_METRIC_RE =
  /\b(revenue|revenues|earnings|eps|net income|operating income|profit|profits|ebitda|market cap|market capitalization|stock price|share price|stock quote|dividend|guidance|beat estimates|fiscal year|q[1-4]\s*20\d{2}\s+results|fy\s*20\d{2}\s+results|billion|million|\$\d|aed\s*\d|sar\s*\d|eur\s*\d|gbp\s*\d|yoy|year-over-year|52-week|trading at)\b/i;

const BUYER_PAIN_CUE_RE =
  /\b(bottleneck|friction|manual|legacy|fragment|risk|compliance|audit|delay|slow|outage|challenge|pain|struggl|gap|complexity|moderniz|modernis|migrat|replace|replacement|consolidat|silo|governance|security|residency|visibility|inefficien|overhead|backlog|pressure|mandate|directive|unify|automate|automation|bottlenecks|stalled|blocked)\b/i;

const PURE_QUOTE_RE =
  /\b(stock quote|share price|trading at|52-week|p\/e ratio|market capitalization|ticker symbol)\b/i;

const PAIN_PLACEHOLDER_RE =
  /^(unknown|none yet|not confirmed|not yet confirmed|no verified|initial public signal|n\/a|tbd)/i;

function isFinancialMetricOnly(text: string): boolean {
  const clean = stripBriefMarkup(text);
  if (!clean) return true;
  if (PURE_QUOTE_RE.test(clean)) return true;
  if (FINANCIAL_METRIC_RE.test(clean) && !BUYER_PAIN_CUE_RE.test(clean)) {
    return true;
  }
  return false;
}

/**
 * Extracts a genuine operational buyer-pain hypothesis from brief evidence or safe signals.
 * Never returns a raw revenue, earnings, or stock-quote metric as "Identify Pain".
 */
export function extractPainHypothesis(
  brief: Partial<BriefV12> | undefined,
  signals: SignalItem[]
): { text: string; sourceName: string } | null {
  // 1. Qualification Evidence row explicitly for Identify / Implicate Pain
  const qualRows = brief?.qualificationEvidence || [];
  const painRow = qualRows.find((row) =>
    /(identify\s*pain|implicate\s*pain|\bpain\b)/i.test(row.element || '')
  );
  if (painRow?.whereItStands) {
    const candidate = stripBriefMarkup(painRow.whereItStands);
    if (
      candidate.length >= 16 &&
      !PAIN_PLACEHOLDER_RE.test(candidate) &&
      !isFinancialMetricOnly(candidate)
    ) {
      return {
        text: candidate,
        sourceName: painRow.sourceName || 'Brief qualification analysis',
      };
    }
  }

  // 2. Strategy-to-Question mapping row's likelyProblem
  for (const row of brief?.mappingRows || []) {
    const candidate = stripBriefMarkup(row.likelyProblem || '');
    if (
      candidate.length >= 16 &&
      !PAIN_PLACEHOLDER_RE.test(candidate) &&
      !isFinancialMetricOnly(candidate)
    ) {
      return {
        text: candidate,
        sourceName: 'Brief strategy-to-pain mapping',
      };
    }
  }

  // 3. Executive Point of View thesis / whereYouFit (only if it expresses a buyer problem)
  const povCandidate = stripBriefMarkup(
    brief?.pointOfView?.thesis || brief?.pointOfView?.whereYouFit || ''
  );
  if (
    povCandidate.length >= 20 &&
    BUYER_PAIN_CUE_RE.test(povCandidate) &&
    !isFinancialMetricOnly(povCandidate)
  ) {
    return {
      text: povCandidate,
      sourceName: 'Brief executive thesis',
    };
  }

  // 4. Five Answers challenge/pain/priority entry
  for (const ans of brief?.fiveAnswers || []) {
    if (!/(challenge|pain|problem|risk|bottleneck|pressure|priority|friction)/i.test(ans.question || '')) {
      continue;
    }
    const candidate = stripBriefMarkup(ans.answer || '');
    if (
      candidate.length >= 20 &&
      BUYER_PAIN_CUE_RE.test(candidate) &&
      !isFinancialMetricOnly(candidate)
    ) {
      return {
        text: candidate,
        sourceName: ans.sourceName || 'Brief analysis',
      };
    }
  }

  // 5. Safe non-sensitive signals ONLY when they describe an operational challenge (never raw earnings/revenue)
  const safeSignals = (signals || []).filter((s) => s && !s.doNotMention);
  for (const sig of safeSignals) {
    const candidate = stripBriefMarkup(sig.summary || '');
    if (
      candidate.length >= 20 &&
      BUYER_PAIN_CUE_RE.test(candidate) &&
      !isFinancialMetricOnly(candidate)
    ) {
      return {
        text: candidate,
        sourceName: sig.sourceName || 'Public source',
      };
    }
  }

  return null;
}

export function buildBriefFromPublicSignals(
  accountId: string,
  companyName: string,
  domain: string,
  personaTitle: string,
  signals: SignalItem[],
  liveExaEnriched: boolean,
  existingBrief?: Partial<BriefV12>,
  repIntake?: RepContextIntake,
  region?: string
): BriefV12 {
  const validatedSignals = signals.map(validateSignalE5);
  // Behaviour 12: NEVER fall back to a doNotMention signal or static navigation page in openers / 60-second card
  const safeSignals = validatedSignals.filter((s) => !s.doNotMention);
  const substantiveSignals = safeSignals.filter((s) => {
    const t = String(s.title || '').trim();
    if (!t || t.length < 10) return false;
    if (
      /^(?:our\s+leadership|about\s+us|leadership\s+team|executive\s+(?:team|committee|leadership)|board\s+of\s+directors|who\s+we\s+are|contact\s+us|home\s*page|investor\s+relations|latest\s+news|press\s+releases|careers)\b/i.test(
        t
      ) ||
      /\b(?:about\s+us\s*[-–|]|ex-?dividend\s+date|days\s+left\s+to\s+buy)\b/i.test(t)
    ) {
      return false;
    }
    return true;
  });
  const topSignal = substantiveSignals[0] || null;
  const secondarySignal = substantiveSignals[1] || substantiveSignals[0] || null;
  const today = new Date().toISOString().slice(0, 10);
  const regionLabel = (region || '').trim() || 'in-country';
  const marketScope = (region || '').trim() || 'regional';

  const repKnown = repIntake?.repKnownContext?.trim() || '';
  const repAttendees = repIntake?.attendees?.trim() || '';
  const repMeetingGoal = repIntake?.meetingDateGoal?.trim() || '';
  const repAvoid = repIntake?.avoidTopics?.trim() || '';
  const intakeGaps =
    repIntake && repIntake.skippedFields.length > 0
      ? repIntake.skippedFields
      : existingBrief?.intakeGaps;

  const repKnownClaim: BriefClaim | null = repKnown
    ? validateClaimE5({
        id: 'c-rep-known',
        text: repKnown,
        label: 'Known',
        sourceName: 'Rep context (overrides conflicting web findings)',
        sourceType: 'Rep context',
        sourceDate: today,
        moreDetail: 'Entered directly during pre-research intake. Takes precedence over conflicting web results.',
      })
    : null;

  const whyNowLabel: ClaimLabel = repKnown
    ? validateClaimLabel('Known', undefined, 'Rep context')
    : topSignal
      ? validateClaimLabel(topSignal.label, topSignal.sourceUrl, topSignal.sourceType)
      : 'Assumed';

  const factYouCouldNotHaveKnown: BriefV12['factYouCouldNotHaveKnown'] =
    existingBrief?.factYouCouldNotHaveKnown ??
    (repKnown
      ? {
          text: repKnown,
          sourceName: 'Pre-Research Rep Context',
          sourceType: 'Rep context',
        }
      : secondarySignal
        ? {
            text: `${secondarySignal.title} — ${secondarySignal.summary}`,
            sourceName: secondarySignal.sourceName,
            sourceType: secondarySignal.sourceType || inferSourceType(secondarySignal.sourceUrl, secondarySignal.sourceName, secondarySignal.origin),
            sourceUrl: secondarySignal.sourceUrl || undefined,
          }
        : {
            text: `${companyName} operates regulated workloads across ${domain} where ${regionLabel} residency and audit evidence velocity gate new vendor sign-off before commercials are discussed.`,
            sourceName: domain,
            sourceType: 'Industry data',
          });

  const youLeaveWith =
    existingBrief?.youLeaveWith ??
    (repMeetingGoal
      ? `${repMeetingGoal} — plus clarity on technical ownership and next-step decision makers.`
      : `A dated follow-up working session with ${personaTitle} and the operational owner, plus written confirmation of their top current priority.`);

  const openWith = repKnown
    ? `Based on what we understand ahead of today — ${repKnown.slice(0, 140)} — peer ${marketScope} teams in ${companyName}'s tier tell us the real bottleneck is proving continuous compliance without stalling delivery.`
    : topSignal
      ? `We saw the public update from ${topSignal.sourceName} on "${topSignal.title.slice(0, 96)}". Peer ${marketScope} leaders tell us the hardest part is moving fast on new workloads while keeping audit evidence effortless.`
      : `Across peer ${marketScope} enterprises in ${companyName}'s tier, leadership teams are tightening cloud & AI governance ahead of upcoming steering committees without slowing engineering.`;

  const meetingBridge: BriefV12['meetingBridge'] = existingBrief?.meetingBridge ?? {
    openWith,
    questions: [
      'Where is the biggest friction today between moving fast on priority cloud/AI workloads and proving continuous compliance to internal audit or regulators?',
      `Is strict ${regionLabel} data residency with zero external AI model training a hard InfoSec gate before connecting read-only telemetry?`,
      'If an initial phase proved measurable operational impact, who besides you would need to co-sign the business case and next step?',
    ],
    closeWith: repMeetingGoal
      ? `Before we wrap: lock the next date toward "${repMeetingGoal}" and confirm who joins the technical validation review.`
      : 'Before leaving the room: book the 20-minute InfoSec residency review & sponsor alignment date on the calendar.',
  };

  const baseDoNots = [
    ...(repAvoid ? [`Rep intake guardrail: Avoid raising "${repAvoid}" in this meeting.`] : []),
    'Never mention flagged incidents, regulatory fines, or workforce reductions in opening remarks.',
    'Do not open with a 25-slide vendor overview or generic global case studies outside the buyer region.',
    'Never cite LinkedIn or contact-enrichment profile details as account evidence.',
  ];

  const section1Claims: BriefClaim[] = [
    ...(repKnownClaim ? [repKnownClaim] : []),
    ...validatedSignals.slice(0, 2).map((s, i) =>
      validateClaimE5({
        id: `c1-${i}`,
        text: `${s.title}: ${s.summary}`,
        label: s.label,
        sourceName: s.sourceName,
        sourceType: s.sourceType,
        sourceUrl: s.sourceUrl,
        sourceDate: s.publishedDate,
        moreDetail: s.doNotMention ? s.doNotMentionReason : `Verified from public source ${s.sourceName}.`,
      })
    ),
  ];

  return {
    accountId,
    generatedAt: today,
    rechecked24h: existingBrief?.rechecked24h ?? false,
    sourceCount: validatedSignals.length,
    liveExaEnriched,
    companyCheck: existingBrief?.companyCheck ?? {
      matchedEntity: `${companyName} (${domain})`,
    },
    mappingRows: existingBrief?.mappingRows,
    alternatives: existingBrief?.alternatives,
    searchedNotFound: existingBrief?.searchedNotFound,
    factYouCouldNotHaveKnown,
    youLeaveWith,
    meetingBridge,
    intakeGaps,
    sixtySecondCard: {
      whyNow: repKnown
        ? repKnown
        : topSignal
          ? topSignal.title
          : `${companyName} expanding regulated digital & cloud infrastructure (${regionLabel})`,
      whyNowLabel,
      whyNowSource: repKnown
        ? 'Rep context (Pre-research intake)'
        : topSignal
          ? topSignal.publishedDate
            ? `${topSignal.sourceName} (${topSignal.publishedDate})`
            : topSignal.sourceName
          : domain,
      stakeholderFocus: repAttendees
        ? `${personaTitle} (${repAttendees}) balancing sovereign compliance velocity with operational resilience`
        : `${personaTitle} balancing sovereign compliance velocity with operational resilience`,
      commercialAngle:
        repIntake?.buyerStage === 'replacing_system'
          ? 'Position a phased, zero-downtime replacement path tied to board-visible operational outcomes.'
          : 'Position a clean layer sitting alongside existing platforms, tied to board-visible efficiency, governance, and speed outcomes.',
      timingActBy: repMeetingGoal || 'Confirm timing window before booking executive time',
    },
    sayThisThenAskThis: [
      {
        id: 'st-1',
        sayThis: topSignal
          ? `We saw the public update from ${topSignal.sourceName} on "${topSignal.title.slice(0, 88)}".`
          : `Across peer ${marketScope} enterprises in ${companyName}'s tier, board audit teams are tightening cloud & AI governance.`,
        thenAsk:
          'Where is the biggest friction today between moving fast on new cloud/AI workloads and proving continuous compliance to regulators?',
        label: topSignal ? topSignal.label : 'Assumed',
      },
      {
        id: 'st-2',
        sayThis:
          'Most leaders we meet do not want another monitoring dashboard—they want verifiable evidence that satisfies risk committees without slowing engineering.',
        thenAsk:
          'If you could eliminate one manual reporting bottleneck before your next steering committee, which workload would you start with?',
        label: 'Hypothesis',
      },
    ],
    personaDoAndDoNot: {
      personaTitle: repAttendees ? `${personaTitle} · ${repAttendees}` : personaTitle,
      dos: [
        `Lead with ${regionLabel} regulatory residency, sovereignty, and measurable audit-prep time saved.`,
        'Anchor every claim as Known vs. Hypothesis and invite the executive to correct assumptions.',
        'Propose a scoped 2-week technical validation with clear exit criteria before discussing multi-year commercials.',
      ],
      doNots: baseDoNots,
    },
    sections: [
      {
        id: 'sec-1',
        number: 1,
        title: 'Executive Snapshot & Strategic Mandate',
        summary: `Public operating context and near-term executive priorities for ${companyName}.`,
        claims: section1Claims,
      },
      {
        id: 'sec-2',
        number: 2,
        title: 'Why Now Triggers (Public Sources)',
        summary: 'Dated external catalysts creating buying urgency right now.',
        claims: validatedSignals.map((s, i) =>
          validateClaimE5({
            id: `c2-${i}`,
            text: s.summary,
            label: s.label,
            sourceName: s.sourceName,
            sourceType: s.sourceType,
            sourceUrl: s.sourceUrl,
            sourceDate: s.publishedDate,
          })
        ),
      },
      {
        id: 'sec-3',
        number: 3,
        title: 'Financial & Commercial Context',
        summary: 'Budget envelope, capex/opex framing, and fiscal timing.',
        claims: [
          validateClaimE5({
            id: 'c3-1',
            text: `Budget cycles for ${companyName} typically lock strategic IT allocations ahead of mid-year committee review.`,
            label: 'Assumed',
            sourceName: `${marketScope} Enterprise Benchmark`,
            sourceType: 'Industry data',
            sourceDate: today,
          }),
          validateClaimE5({
            id: 'c3-2',
            text: 'Exact unallocated budget for this initiative has not yet been disclosed publicly.',
            label: 'Gap',
          }),
        ],
      },
      {
        id: 'sec-4',
        number: 4,
        title: 'Technology Footprint & Installed Base',
        summary: 'Observed cloud, data, and security stack signals.',
        claims: [
          validateClaimE5({
            id: 'c4-1',
            text: `Hybrid cloud footprint spanning regional hyperscalers and on-prem core systems inferred from public job postings and ${domain} disclosures.`,
            label: 'Assumed',
            sourceName: domain,
            sourceType: 'Job advert',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-5',
        number: 5,
        title: 'Regulatory & Sovereign Residency Posture',
        summary: `${regionLabel} data residency, privacy, and sector regulatory alignment requirements.`,
        claims: [
          validateClaimE5({
            id: 'c5-1',
            text: `Strict ${regionLabel} data residency and zero external AI model training are expected procurement gates across regulated enterprises.`,
            label: 'Assumed',
            sourceName: `${regionLabel} Regulatory Standard`,
            sourceType: 'Official / Registry',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-6',
        number: 6,
        title: 'Hypothesis Map to Test Live',
        summary: 'Testable hypotheses to validate or invalidate in the first 15 minutes.',
        claims: [
          validateClaimE5({
            id: 'c6-1',
            text: 'Security & architecture teams spend >30% of sprint capacity assembling manual compliance evidence.',
            label: 'Hypothesis',
          }),
          validateClaimE5({
            id: 'c6-2',
            text: `Executive sponsor requires a sovereign ${regionLabel} deployment guarantee before signing off a pilot.`,
            label: 'Hypothesis',
          }),
        ],
      },
      {
        id: 'sec-7',
        number: 7,
        title: 'Public Stakeholder Landscape (Primary Sources Only)',
        summary: 'Executive leadership referenced strictly in press releases and annual reports.',
        claims: [
          validateClaimE5({
            id: 'c7-1',
            text: repAttendees
              ? `Target executive function: ${personaTitle} (In the room: ${repAttendees}).`
              : `Target executive function: ${personaTitle}. Public mandate focuses on resilient digital growth.`,
            label: repAttendees ? 'Known' : 'Assumed',
            sourceName: repAttendees ? 'Pre-Research Rep Intake' : domain,
            sourceType: repAttendees ? 'Rep context' : 'Company release',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-8',
        number: 8,
        title: 'Competitive Positioning & Traps',
        summary: 'Incumbent vendors likely defending the account and differentiation angles.',
        claims: [
          validateClaimE5({
            id: 'c8-1',
            text: `Legacy global suites often require 6–9 month SI-heavy deployments without localized ${regionLabel} compliance templates.`,
            label: 'Assumed',
            sourceName: 'Regional Market Benchmark',
            sourceType: 'Industry data',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-9',
        number: 9,
        title: `Relevant ${marketScope} Proof Points`,
        summary: 'Permission-cleared customer wins safe to reference in the meeting.',
        claims: [
          validateClaimE5({
            id: 'c9-1',
            text: `Peer enterprise cut audit evidence prep from 6 weeks to 4 days with an ${regionLabel} deployment.`,
            label: 'Known',
            sourceName: 'Seller Win Library (Named in meeting)',
            sourceType: 'Rep context',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-10',
        number: 10,
        title: 'Evidence Gaps & Discovery Checklist',
        summary: 'Unknowns that must move from Unknown/Hypothesis to Buyer Stated during the meeting.',
        claims: [
          validateClaimE5({
            id: 'c10-1',
            text: 'Exact procurement Paper Process steps and InfoSec sign-off lead time.',
            label: 'Unknown',
          }),
          validateClaimE5({
            id: 'c10-2',
            text: 'Whether CFO, COO, or CIO holds final Economic Buyer authority for a new enterprise programme.',
            label: 'Gap',
          }),
        ],
      },
    ],
  };
}

export function createNewAccountFromExa(
  name: string,
  domain: string,
  industry: string,
  region: string,
  persona: string,
  signals: SignalItem[],
  liveExaEnriched: boolean,
  repIntake?: RepContextIntake
): AccountRecord {
  const id = `acc-${Date.now()}`;
  const today = new Date().toISOString().slice(0, 10);
  const regionLabel = (region || '').trim() || 'in-country';

  const repSignal: SignalItem[] = repIntake?.repKnownContext?.trim()
    ? [
        validateSignalE5({
          id: `rep-ctx-${Date.now()}`,
          catalogueId: 'O1',
          group: 'seller',
          title: 'Rep context from pre-research intake',
          summary: repIntake.repKnownContext.trim(),
          label: 'Known',
          sourceName: 'Rep context (Pre-research intake)',
          sourceType: 'Rep context',
          sourceUrl: '',
          publishedDate: today,
          doNotMention: false,
          origin: 'seller_note',
        }),
      ]
    : [];

  const validatedSignals = [...repSignal, ...signals.map(validateSignalE5)];
  const safePrimary = validatedSignals.find((s) => !s.doNotMention) || null;
  const brief = buildBriefFromPublicSignals(
    id,
    name,
    domain,
    persona,
    validatedSignals,
    liveExaEnriched,
    undefined,
    repIntake,
    region
  );

  const recentDatedCount = countRecentDatedSignals(validatedSignals);
  const timingVerdict: TimingVerdict =
    repIntake?.buyerStage === 'replacing_system'
      ? 'Approach now: replace'
      : recentDatedCount >= 2
        ? 'Approach now: sit alongside'
        : 'Watch';

  const installedBaseTiming = {
    currentTools: 'Not yet verified from public disclosures',
    rolloutStatus:
      repIntake?.buyerStage === 'replacing_system'
        ? 'Active system replacement window flagged in pre-research intake.'
        : 'Verify incumbent systems and current rollout timeline in discovery.',
    basisLine: safePrimary
      ? `${safePrimary.title} — ${safePrimary.summary.slice(0, 140)}`
      : `Public disclosures on ${domain} have not yet confirmed installed stack.`,
    basisLabel: safePrimary
      ? validateClaimLabel(safePrimary.label, safePrimary.sourceUrl, safePrimary.sourceType)
      : ('Assumed' as ClaimLabel),
    basisSourceName: safePrimary?.sourceName || domain,
    basisSourceType: safePrimary?.sourceType || ('Company release' as SourceType),
    basisSourceUrl: safePrimary?.sourceUrl || `https://${domain}`,
    basisDate: safePrimary?.publishedDate || '',
  };

  const painHypothesis = extractPainHypothesis(brief, validatedSignals);
  const defaultUnknownPain =
    'No buyer pain hypothesis confirmed yet — probe operational bottlenecks in discovery.';

  const emptyLetter = (
    letter: MeddpiccLetter,
    code: string,
    title: string,
    definition: string,
    question: string
  ): QualificationLetterItem => {
    const isPainWithHypothesis = letter === 'I' && Boolean(painHypothesis);
    return {
      letter,
      code,
      name: title,
      definition,
      status: isPainWithHypothesis ? 'Hypothesis' : 'Unknown',
      evidence: isPainWithHypothesis
        ? painHypothesis!.text
        : letter === 'I'
          ? defaultUnknownPain
          : 'No verified buyer evidence yet.',
      evidenceSource: isPainWithHypothesis ? painHypothesis!.sourceName : 'None yet',
      whatIsMissing: 'Needs direct buyer statement in discovery and written recap confirmation.',
      closingQuestion: question,
      lastUpdatedBy: 'System seed',
      lastUpdatedAt: today,
    };
  };

  const doNotRaiseGuardrails = [
    ...(brief.personaDoAndDoNot?.doNotRaise || []),
    ...(repIntake?.avoidTopics?.trim()
      ? repIntake.avoidTopics
          .split(/[,;\n]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : []),
  ];
  const sensitiveSignals = validatedSignals.filter((s) => s.doNotMention);
  const sanitizedBriefSummary =
    sanitizeCrmBriefSummary(
      stripBriefMarkup(brief.sixtySecondCard.whyNow || ''),
      doNotRaiseGuardrails,
      sensitiveSignals
    ) ||
    (safePrimary ? stripBriefMarkup(safePrimary.title) : `${name} — pre-call brief ready`);

  const isArabicRegion = /\b(uae|ksa|saudi|qatar|bahrain|kuwait|oman|gcc|mena|egypt|jordan|lebanon|morocco)\b/i.test(
    region || ''
  );

  return {
    id,
    name,
    domain,
    industry,
    region,
    hqCity: deriveHqCityFromRegion(region),
    employeeBand: '',
    hubspotCompanyId: `hs_comp_${Math.floor(100000 + Math.random() * 899999)}`,
    hubspotDealId: null,
    meetingDate: extractScheduledMeetingDate(repIntake?.meetingDateGoal),
    meetingPersona: persona,
    timingVerdict,
    actByLine:
      repIntake?.meetingDateGoal?.trim() ||
      (timingVerdict === 'Watch'
        ? 'Monitor for fresh dated triggers before booking executive time'
        : 'Act within 14 days while dated public signals are fresh'),
    fitTier: 'High Fit',
    installedBase: [],
    installedBaseTiming,
    repIntake,
    vendorMatches: [],
    signals: validatedSignals,
    brief,
    debrief: {
      accountId: id,
      mode: 'voice_note',
      consentGiven: false,
      recordedAt: today,
      durationSec: 0,
      languageDetected: isArabicRegion ? 'Arabic + English (Mixed)' : 'English',
      transcript: '',
      structuredSummary: {
        buyerPriorities: [],
        confirmedPains: [],
        objectionsRaised: [],
        commitments: [],
        openRisks: [],
      },
    },
    recap: {
      accountId: id,
      subjectEn: '',
      subjectAr: '',
      greetingEn: '',
      greetingAr: '',
      closingEn: '',
      closingAr: '',
      points: [],
      nativeSpeakerReviewed: false,
      buyerReplyRaw: '',
      parsedPoints: [],
    },
    qualification: {
      accountId: id,
      hubspotDealId: null,
      dealName: `${name} — Enterprise Opportunity`,
      // Never invent a deal size or close date: both stay empty until the seller enters them
      dealValueUsd: 0,
      targetCloseQuarter: '',
      ownerName: 'Account Executive',
      letters: {
        M: emptyLetter('M', 'M', 'Metrics', 'Quantified business outcomes tied to the initiative.', 'What measurable KPI will your steering committee judge success on?'),
        E: emptyLetter('E', 'E', 'Economic Buyer', 'Executive with final budget approval and veto power.', 'Who signs the commercial PO once technical validation succeeds?'),
        D1: emptyLetter('D1', 'D', 'Decision Criteria', 'Technical, residency, and commercial criteria for selection.', `Outside ${regionLabel} data residency and security compliance, what are the top 3 non-negotiable criteria?`),
        D2: emptyLetter('D2', 'D', 'Decision Process', 'Internal steps, committees, and timeline to reach a decision.', 'Walk me through the milestones from technical evaluation to production approval.'),
        P: emptyLetter('P', 'P', 'Paper Process', 'Legal, InfoSec, vendor onboarding, and procurement steps.', 'How many weeks do vendor registration and InfoSec review typically take?'),
        I: emptyLetter('I', 'I', 'Identify Pain', 'Confirmed executive pain and cost of inaction.', 'What happens next quarter if these operational gaps remain unaddressed?'),
        C1: emptyLetter('C1', 'C', 'Champion', 'Internal advocate with influence who actively sells on your behalf.', 'Who internally is willing to co-present the business case to the CIO/CFO?'),
        C2: emptyLetter('C2', 'C', 'Competition', 'Alternatives including incumbents and doing nothing.', 'What other approaches or vendors are you benchmarking alongside us?'),
      },
    },
    crmFields: [
      {
        id: `${id}-crm-1`,
        stage: 1,
        hubspotProperty: 'whyline_brief_summary',
        label: 'WhyLine Pre-Call Brief (v12)',
        value: sanitizedBriefSummary,
        ownerType: 'WhyLine-owned',
        ruleKey: 'brief_summary',
        status: 'Pending',
      },
      {
        id: `${id}-crm-2`,
        stage: 1,
        hubspotProperty: 'whyline_last_debrief',
        label: 'Stage 1: Rep Says (Debrief Note)',
        value: '',
        ownerType: 'Activity Note',
        ruleKey: 'stage1_rep_says',
        status: 'Pending',
      },
      {
        id: `${id}-crm-3`,
        stage: 2,
        hubspotProperty: 'whyline_buyer_confirmed_recap',
        label: 'Stage 2: Buyer Confirmed Priorities',
        value: '',
        ownerType: 'WhyLine-owned',
        ruleKey: 'stage2_buyer_confirmed',
        status: 'Pending',
      },
      {
        id: `${id}-crm-4`,
        stage: 2,
        hubspotProperty: 'whyline_qualification_letters',
        label: 'Stage 2: Qualification Letters (MEDDPICC)',
        value: painHypothesis
          ? '0 Confirmed · 1 Hypothesis · 7 Unknown'
          : '0 Confirmed · 0 Hypothesis · 8 Unknown',
        ownerType: 'WhyLine-owned',
        ruleKey: 'qualification_letters',
        status: 'Pending',
      },
    ],
  };
}

/**
 * Hydrates an AccountRecord with the result of the 2-stage Deep Search + Deep Analysis brief pipeline,
 * ensuring signals, full brief, observed tech stack, act-by timing, and CRM brief summary stay in sync.
 */
export function applyLiveBriefToAccount(
  acc: AccountRecord,
  liveBrief: BriefV12,
  liveSignals?: SignalItem[],
  sellerCompanyName?: string
): AccountRecord {
  const mergedSignals =
    Array.isArray(liveSignals) && liveSignals.length > 0
      ? liveSignals.map(validateSignalE5)
      : acc.signals;

  const mergedBrief: BriefV12 = {
    ...liveBrief,
    accountId: acc.id,
    fastFacts: liveBrief.fastFacts || acc.brief.fastFacts,
    companyCheck: liveBrief.companyCheck || acc.brief.companyCheck,
    factYouCouldNotHaveKnown:
      liveBrief.factYouCouldNotHaveKnown || acc.brief.factYouCouldNotHaveKnown,
    youLeaveWith: liveBrief.youLeaveWith || acc.brief.youLeaveWith,
    meetingBridge: liveBrief.meetingBridge || acc.brief.meetingBridge,
    intakeGaps:
      liveBrief.intakeGaps && liveBrief.intakeGaps.length > 0
        ? liveBrief.intakeGaps
        : acc.brief.intakeGaps,
    mappingRows:
      liveBrief.mappingRows && liveBrief.mappingRows.length > 0
        ? liveBrief.mappingRows
        : acc.brief.mappingRows,
    alternatives:
      liveBrief.alternatives && liveBrief.alternatives.length > 0
        ? liveBrief.alternatives
        : acc.brief.alternatives,
    searchedNotFound:
      liveBrief.searchedNotFound && liveBrief.searchedNotFound.length > 0
        ? liveBrief.searchedNotFound
        : acc.brief.searchedNotFound,
  };

  const derivedStack = (mergedBrief.techEstate?.tiles || [])
    .map((tile) => tile.category?.trim())
    .filter((cat): cat is string => Boolean(cat))
    .slice(0, 5);
  const nextInstalledBase = derivedStack.length > 0 ? derivedStack : acc.installedBase;

  const safePrimary = mergedSignals.find((s) => !s.doNotMention) || null;
  const rawWhyNow = stripBriefMarkup(mergedBrief.sixtySecondCard?.whyNow || '');
  const doNotRaiseGuardrails = [
    ...(mergedBrief.personaDoAndDoNot?.doNotRaise || []),
    ...(acc.repIntake?.avoidTopics?.trim()
      ? acc.repIntake.avoidTopics
          .split(/[,;\n]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : []),
  ];
  const sensitiveSignals = mergedSignals.filter((s) => s.doNotMention);
  const cleanWhyNow =
    sanitizeCrmBriefSummary(rawWhyNow, doNotRaiseGuardrails, sensitiveSignals) ||
    (safePrimary ? stripBriefMarkup(safePrimary.title) : '');
  const cleanActBy = stripBriefMarkup(mergedBrief.sixtySecondCard?.timingActBy || '');
  const sellerLabel = sellerCompanyName?.trim();

  const nextInstalledBaseTiming = acc.installedBaseTiming
    ? {
        ...acc.installedBaseTiming,
        currentTools:
          nextInstalledBase.length > 0
            ? nextInstalledBase.join(' + ')
            : acc.installedBaseTiming.currentTools,
        ...(mergedBrief.techEstate?.whatItMeansForYou
          ? { rolloutStatus: stripBriefMarkup(mergedBrief.techEstate.whatItMeansForYou) }
          : {}),
        ...(safePrimary
          ? {
              basisLine: `${safePrimary.title} — ${safePrimary.summary.slice(0, 140)}`,
              basisLabel: validateClaimLabel(
                safePrimary.label,
                safePrimary.sourceUrl,
                safePrimary.sourceType
              ),
              basisSourceName: safePrimary.sourceName,
              basisSourceType: safePrimary.sourceType || inferSourceType(safePrimary.sourceUrl, safePrimary.sourceName, safePrimary.origin),
              basisSourceUrl: safePrimary.sourceUrl || acc.installedBaseTiming.basisSourceUrl,
              basisDate: safePrimary.publishedDate || acc.installedBaseTiming.basisDate,
            }
          : {}),
      }
    : undefined;

  const livePainHypothesis = extractPainHypothesis(mergedBrief, mergedSignals);
  const defaultUnknownPain =
    'No buyer pain hypothesis confirmed yet — probe operational bottlenecks in discovery.';

  const nextQualification =
    acc.qualification.letters.I.lastUpdatedBy === 'System seed'
      ? {
          ...acc.qualification,
          ...(sellerLabel ? { dealName: `${acc.name} — ${sellerLabel} Pilot` } : {}),
          letters: {
            ...acc.qualification.letters,
            I: livePainHypothesis
              ? {
                  ...acc.qualification.letters.I,
                  status: 'Hypothesis' as const,
                  evidence: livePainHypothesis.text,
                  evidenceSource: livePainHypothesis.sourceName,
                }
              : {
                  ...acc.qualification.letters.I,
                  status: 'Unknown' as const,
                  evidence: defaultUnknownPain,
                  evidenceSource: 'None yet',
                },
          },
        }
      : sellerLabel && acc.qualification.dealName === `${acc.name} — Enterprise Pilot`
        ? { ...acc.qualification, dealName: `${acc.name} — ${sellerLabel} Pilot` }
        : acc.qualification;

  const qualificationLettersChanged = nextQualification.letters !== acc.qualification.letters;
  const refreshedQualificationSummary = summarizeQualificationCounts(nextQualification.letters);

  const updatedCrmFields = acc.crmFields.map((field) => {
    if (field.ruleKey === 'brief_summary' && cleanWhyNow) {
      return { ...field, value: cleanWhyNow };
    }
    if (
      field.ruleKey === 'qualification_letters' &&
      (qualificationLettersChanged || /^\d+\s+Confirmed\s*·/i.test(field.value.trim()))
    ) {
      return { ...field, value: refreshedQualificationSummary };
    }
    return field;
  });

  // Never pre-fill or mutate recap content before a debrief actually exists
  const hasDebrief = Boolean(
    acc.debrief?.transcript?.trim() ||
      (acc.debrief?.structuredSummary?.buyerPriorities?.length || 0) > 0 ||
      (acc.debrief?.structuredSummary?.confirmedPains?.length || 0) > 0 ||
      (acc.debrief?.tookItems?.length || 0) > 0
  );
  const nextRecap =
    hasDebrief &&
    acc.recap.points.length > 0 &&
    sellerLabel &&
    acc.recap.subjectEn === `${acc.name} × WhyLine — Priorities & Next Steps Recap`
      ? {
          ...acc.recap,
          subjectEn: `${acc.name} × ${sellerLabel} — Priorities & Next Steps Recap`,
        }
      : acc.recap;

  const nextTimingVerdict: TimingVerdict =
    acc.timingVerdict === 'Watch' && countRecentDatedSignals(mergedSignals) >= 2
      ? 'Approach now: sit alongside'
      : acc.timingVerdict;

  // Sync meetingPersona from the resolved brief executive's verified title so headers & Act Now
  // never display a stale default role (e.g., "CISO") when the brief actually profiled the CIO or CTO.
  const extractSyncedPersona = (): string => {
    const subtitle = (mergedBrief.personProfile?.roleSubtitle || '').trim();
    if (!subtitle) return acc.meetingPersona;
    // Take the title portion before company/location separators ("Partner and Chief Technology Officer, KPMG · Riyadh")
    const primaryRole = subtitle
      .split(/\s*[·|]\s*/)[0]
      .split(/,\s*/)[0]
      .trim();
    if (
      primaryRole &&
      primaryRole.length >= 3 &&
      primaryRole.length <= 72 &&
      !primaryRole.toLowerCase().includes(acc.name.toLowerCase())
    ) {
      return primaryRole;
    }
    return acc.meetingPersona;
  };
  const syncedMeetingPersona = extractSyncedPersona();

  // Sync real HQ city from live Fast Facts only when it doesn't conflict with the selected non-US region
  // (prevents global root-domain lookup like kpmg.com -> "New York, NY" overwriting "Riyadh" on KPMG KSA)
  const syncedHqCity = (() => {
    const rawHq = (mergedBrief.fastFacts?.headquarters || '').trim();
    if (!rawHq) return acc.hqCity;
    const isNonUsRegion = Boolean(acc.region) && !/\b(united states|usa|us|north america|global)\b/i.test(acc.region);
    const isUsHq = /\b(united states|u\.s\.|new york|california|texas|chicago|boston|san francisco|seattle|atlanta|washington,?\s*dc|,\s*(?:ny|ca|tx|il|ma|wa|va|nj|ga|fl))\b/i.test(
      rawHq
    );
    if (isNonUsRegion && isUsHq) return acc.hqCity;
    const cityPart = rawHq.split(',')[0].trim();
    return cityPart && cityPart.length >= 2 && cityPart.length <= 48 ? cityPart : acc.hqCity;
  })();

  return {
    ...acc,
    hqCity: syncedHqCity,
    employeeBand: mergedBrief.fastFacts?.employeeCount || acc.employeeBand,
    meetingPersona: syncedMeetingPersona,
    timingVerdict: nextTimingVerdict,
    signals: mergedSignals,
    // Banking regulators never appear in a non-financial account's regulator lists
    brief: deepStripInapplicableRegulators(mergedBrief, acc.industry),
    installedBase: nextInstalledBase,
    installedBaseTiming: nextInstalledBaseTiming,
    actByLine: cleanActBy || acc.actByLine,
    crmFields: updatedCrmFields,
    qualification: nextQualification,
    recap: nextRecap,
  };
}
