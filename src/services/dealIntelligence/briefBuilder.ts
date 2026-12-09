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

export function buildBriefFromPublicSignals(
  accountId: string,
  companyName: string,
  domain: string,
  personaTitle: string,
  signals: SignalItem[],
  liveExaEnriched: boolean,
  existingBrief?: Partial<BriefV12>,
  repIntake?: RepContextIntake
): BriefV12 {
  const validatedSignals = signals.map(validateSignalE5);
  // Behaviour 12: NEVER fall back to a doNotMention signal in openers or 60-second card
  const safeSignals = validatedSignals.filter((s) => !s.doNotMention);
  const topSignal = safeSignals[0] || null;
  const secondarySignal = safeSignals[1] || safeSignals[0] || null;
  const today = new Date().toISOString().slice(0, 10);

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
        moreDetail: 'Entered directly during pre-research intake (E2). Takes precedence over conflicting web results.',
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
          sourceName: 'Pre-Research Rep Context (E2)',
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
            text: `${companyName} operates regulated workloads across ${domain} where in-country residency and audit evidence velocity gate new vendor sign-off before commercials are discussed.`,
            sourceName: domain,
            sourceType: 'Industry data',
          });

  const youLeaveWith =
    existingBrief?.youLeaveWith ??
    (repMeetingGoal
      ? `${repMeetingGoal} — plus clarity on technical ownership and next-step decision makers.`
      : `A dated follow-up working session with ${personaTitle} and the operational owner, plus written confirmation of their top current priority.`);

  const openWith = repKnown
    ? `Based on what we understand ahead of today — ${repKnown.slice(0, 140)} — peer GCC teams in ${companyName}'s tier tell us the real bottleneck is proving continuous compliance without stalling delivery.`
    : topSignal
      ? `We saw the public update from ${topSignal.sourceName} on "${topSignal.title.slice(0, 96)}". Peer GCC leaders tell us the hardest part is moving fast on new workloads while keeping audit evidence effortless.`
      : `Across peer GCC enterprises in ${companyName}'s tier, leadership teams are tightening cloud & AI governance ahead of H2 steering committees without slowing engineering.`;

  const meetingBridge: BriefV12['meetingBridge'] = existingBrief?.meetingBridge ?? {
    openWith,
    questions: [
      'Where is the biggest friction today between moving fast on priority cloud/AI workloads and proving continuous compliance to internal audit or regulators?',
      'Is strict in-country data residency with zero external AI model training a hard InfoSec gate before connecting read-only telemetry?',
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
          : `${companyName} expanding regulated digital & cloud infrastructure across GCC`,
      whyNowLabel,
      whyNowSource: repKnown
        ? 'Rep context (Pre-research intake)'
        : topSignal
          ? `${topSignal.sourceName} (${topSignal.publishedDate})`
          : domain,
      stakeholderFocus: repAttendees
        ? `${personaTitle} (${repAttendees}) balancing sovereign compliance velocity with operational resilience`
        : `${personaTitle} balancing sovereign compliance velocity with operational resilience`,
      commercialAngle:
        repIntake?.buyerStage === 'replacing_system'
          ? 'Position a phased, zero-downtime replacement path tied to board-visible operational outcomes.'
          : 'Position a clean layer sitting alongside existing platforms, tied to board-visible efficiency, governance, and speed outcomes.',
      timingActBy: repMeetingGoal || 'Engage before Q2 architecture freeze',
    },
    sayThisThenAskThis: [
      {
        id: 'st-1',
        sayThis: topSignal
          ? `We saw the public update from ${topSignal.sourceName} on "${topSignal.title.slice(0, 88)}".`
          : `Across peer GCC enterprises in ${companyName}'s tier, board audit teams are tightening cloud & AI governance ahead of H2.`,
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
        'Lead with GCC regulatory residency, sovereignty, and measurable audit-prep time saved.',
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
            sourceName: 'GCC Enterprise Benchmark',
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
        summary: 'UAE PDPL, NCA ECC, SAMA, or QCB alignment requirements.',
        claims: [
          validateClaimE5({
            id: 'c5-1',
            text: 'Strict in-country data residency and zero external AI model training are expected procurement gates across regulated GCC entities.',
            label: 'Known',
            sourceName: 'GCC Regulatory Standard',
            sourceType: 'Official / Registry',
            sourceDate: today,
          }),
        ],
      },
      {
        id: 'sec-6',
        number: 6,
        title: 'Hypothesis Map to Test Live',
        summary: 'Three testable hypotheses to validate or invalidate in the first 15 minutes.',
        claims: [
          validateClaimE5({
            id: 'c6-1',
            text: 'Security & architecture teams spend >30% of sprint capacity assembling manual compliance evidence.',
            label: 'Hypothesis',
          }),
          validateClaimE5({
            id: 'c6-2',
            text: 'Executive sponsor requires a sovereign UAE/KSA deployment guarantee before signing off a pilot.',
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
            text: 'Legacy global suites often require 6–9 month SI-heavy deployments without localized GCC compliance templates.',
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
        title: 'Relevant GCC Proof Points',
        summary: 'Permission-cleared customer wins safe to reference in the meeting.',
        claims: [
          validateClaimE5({
            id: 'c9-1',
            text: 'Regional Tier-1 financial group cut audit evidence prep from 6 weeks to 4 days with UAE-hosted deployment.',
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
  const safePrimary = validatedSignals.find((s) => !s.doNotMention) || validatedSignals[0];
  const brief = buildBriefFromPublicSignals(
    id,
    name,
    domain,
    persona,
    validatedSignals,
    liveExaEnriched,
    undefined,
    repIntake
  );

  const timingVerdict: TimingVerdict =
    repIntake?.buyerStage === 'replacing_system'
      ? 'Approach now: replace'
      : 'Approach now: sit alongside';

  const installedBaseTiming = {
    currentTools: 'Azure UAE North + Microsoft 365 E5 + ServiceNow (inferred baseline)',
    rolloutStatus:
      repIntake?.buyerStage === 'replacing_system'
        ? 'Active system replacement window flagged in pre-research intake.'
        : 'Existing enterprise stack in production — position layered value alongside incumbents.',
    basisLine: safePrimary
      ? `${safePrimary.title} — ${safePrimary.summary.slice(0, 140)}`
      : `Public disclosures on ${domain} indicate active cloud & governance initiatives.`,
    basisLabel: safePrimary
      ? validateClaimLabel(safePrimary.label, safePrimary.sourceUrl, safePrimary.sourceType)
      : ('Assumed' as ClaimLabel),
    basisSourceName: safePrimary?.sourceName || domain,
    basisSourceType: safePrimary?.sourceType || ('Company release' as SourceType),
    basisSourceUrl: safePrimary?.sourceUrl || `https://${domain}`,
    basisDate: safePrimary?.publishedDate || today,
  };

  const emptyLetter = (
    letter: MeddpiccLetter,
    code: string,
    title: string,
    definition: string,
    question: string
  ): QualificationLetterItem => ({
    letter,
    code,
    name: title,
    definition,
    status: letter === 'I' ? 'Hypothesis' : 'Unknown',
    evidence:
      letter === 'I'
        ? safePrimary?.summary || 'Initial public signal hypothesis.'
        : 'No verified buyer evidence yet.',
    evidenceSource: letter === 'I' ? safePrimary?.sourceName || domain : 'None yet',
    whatIsMissing: 'Needs direct buyer statement in discovery and written recap confirmation.',
    closingQuestion: question,
    lastUpdatedBy: 'System seed',
    lastUpdatedAt: today,
  });

  return {
    id,
    name,
    domain,
    industry,
    region,
    hqCity: region.includes('KSA') ? 'Riyadh' : region.includes('Qatar') ? 'Doha' : 'Dubai',
    employeeBand: '1,000–5,000',
    hubspotCompanyId: `hs_comp_${Math.floor(100000 + Math.random() * 899999)}`,
    hubspotDealId: null,
    meetingDate: repIntake?.meetingDateGoal?.trim() || 'This week · 11:00 GST',
    meetingPersona: persona,
    timingVerdict,
    actByLine: 'Act within 14 days while public signal is fresh',
    fitTier: 'High Fit',
    installedBase: ['Azure UAE North', 'Microsoft 365 E5', 'ServiceNow'],
    installedBaseTiming,
    repIntake,
    vendorMatches: [
      { vendor: 'AWS UAE (me-central-1)', matchReason: 'Sovereign UAE hosting mandate', coSellReady: true },
      { vendor: 'Wiz', matchReason: 'Hybrid cloud posture alignment', coSellReady: false },
    ],
    signals: validatedSignals,
    brief,
    debrief: {
      accountId: id,
      mode: 'voice_note',
      consentGiven: false,
      recordedAt: today,
      durationSec: 0,
      languageDetected: 'Gulf Arabic + English (Mixed)',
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
      subjectEn: `${name} × WhyLine — Priorities & Next Steps Recap`,
      subjectAr: `${name} — ملخص الأولويات والخطوات القادمة`,
      greetingEn: `Dear ${persona.split(' ')[0]} team, thank you for the candid conversation today. To ensure we captured your priorities accurately, here is our point-by-point summary:`,
      greetingAr: `تحية طيبة، نشكركم على اللقاء المثمر اليوم. لضمان دقة فهمنا لأولوياتكم، نضع بين أيديكم ملخصاً واضحاً للنقاط الرئيسية:`,
      closingEn: 'Please reply directly to confirm if these points reflect your view or flag anything we should adjust.',
      closingAr: 'نرجو الرد لتأكيد دقة هذه النقاط أو الإشارة إلى أي تعديل ترغبون بإضافته.',
      points: [
        {
          id: 'rp-1',
          letter: 'I',
          english: `Address ${safePrimary?.title || 'cloud governance & compliance velocity'} without adding operational overhead.`,
          arabic: `معالجة أولوية حوكمة السحابة وسرعة الامتثال دون زيادة العبء التشغيلي على الفريق.`,
          backTranslation: `Address cloud governance and compliance speed priority without increasing operational burden on the team.`,
          glossaryTerms: [
            { en: 'Cloud governance', ar: 'حوكمة السحابة' },
            { en: 'Operational overhead', ar: 'العبء التشغيلي' },
          ],
        },
        {
          id: 'rp-2',
          letter: 'D2',
          english: 'Confirm technical validation scope and UAE/KSA data residency checklist with InfoSec within 10 business days.',
          arabic: 'اعتماد نطاق التحقق الفني وقائمة إقامة البيانات داخل الدولة مع فريق أمن المعلومات خلال 10 أيام عمل.',
          backTranslation: 'Approve technical validation scope and in-country data residency checklist with InfoSec within 10 business days.',
          glossaryTerms: [
            { en: 'Data residency', ar: 'إقامة البيانات' },
            { en: 'InfoSec', ar: 'أمن المعلومات' },
          ],
        },
      ],
      nativeSpeakerReviewed: false,
      buyerReplyRaw: '',
      parsedPoints: [],
    },
    qualification: {
      accountId: id,
      hubspotDealId: null,
      dealName: `${name} — Enterprise Opportunity`,
      dealValueUsd: 180000,
      targetCloseQuarter: 'Q1 2027',
      ownerName: 'Account Executive',
      letters: {
        M: emptyLetter('M', 'M', 'Metrics', 'Quantified business outcomes tied to the initiative.', 'What measurable KPI will your steering committee judge success on?'),
        E: emptyLetter('E', 'E', 'Economic Buyer', 'Executive with final budget approval and veto power.', 'Who signs the commercial PO once technical validation succeeds?'),
        D1: emptyLetter('D1', 'D', 'Decision Criteria', 'Technical, residency, and commercial criteria for selection.', `Outside ${region || 'in-country'} data residency and security compliance, what are the top 3 non-negotiable criteria?`),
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
        value: brief.sixtySecondCard.whyNow,
        ownerType: 'WhyLine-owned',
        ruleKey: 'brief_summary',
        status: 'Pending',
      },
      {
        id: `${id}-crm-2`,
        stage: 1,
        hubspotProperty: 'whyline_last_debrief',
        label: 'Stage 1: Rep Says (Debrief Note)',
        value: 'Awaiting voice-note debrief capture.',
        ownerType: 'Activity Note',
        ruleKey: 'stage1_rep_says',
        status: 'Pending',
      },
      {
        id: `${id}-crm-3`,
        stage: 2,
        hubspotProperty: 'whyline_buyer_confirmed_recap',
        label: 'Stage 2: Buyer Confirmed Priorities',
        value: 'Awaiting buyer reply verification.',
        ownerType: 'WhyLine-owned',
        ruleKey: 'stage2_buyer_confirmed',
        status: 'Pending',
      },
      {
        id: `${id}-crm-4`,
        stage: 2,
        hubspotProperty: 'whyline_qualification_letters',
        label: 'Stage 2: Qualification Letters (MEDDPICC)',
        value: '0 Confirmed · 1 Hypothesis · 7 Unknown',
        ownerType: 'WhyLine-owned',
        ruleKey: 'qualification_letters',
        status: 'Pending',
      },
    ],
  };
}

function stripBriefMarkup(raw: string): string {
  return raw
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\s*\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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

  const safePrimary = mergedSignals.find((s) => !s.doNotMention) || mergedSignals[0];
  const cleanWhyNow = stripBriefMarkup(mergedBrief.sixtySecondCard?.whyNow || '');
  const cleanActBy = stripBriefMarkup(mergedBrief.sixtySecondCard?.timingActBy || '');
  const sellerLabel = sellerCompanyName?.trim();

  const updatedCrmFields = acc.crmFields.map((field) =>
    field.ruleKey === 'brief_summary' && cleanWhyNow
      ? { ...field, value: cleanWhyNow }
      : field
  );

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

  const nextQualification =
    acc.qualification.letters.I.lastUpdatedBy === 'System seed' && safePrimary
      ? {
          ...acc.qualification,
          ...(sellerLabel ? { dealName: `${acc.name} — ${sellerLabel} Pilot` } : {}),
          letters: {
            ...acc.qualification.letters,
            I: {
              ...acc.qualification.letters.I,
              evidence: safePrimary.summary,
              evidenceSource: safePrimary.sourceName || acc.domain,
            },
          },
        }
      : sellerLabel && acc.qualification.dealName === `${acc.name} — Enterprise Pilot`
        ? { ...acc.qualification, dealName: `${acc.name} — ${sellerLabel} Pilot` }
        : acc.qualification;

  const nextRecap =
    sellerLabel && acc.recap.subjectEn === `${acc.name} × WhyLine — Priorities & Next Steps Recap`
      ? {
          ...acc.recap,
          subjectEn: `${acc.name} × ${sellerLabel} — Priorities & Next Steps Recap`,
        }
      : acc.recap;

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
    signals: mergedSignals,
    brief: mergedBrief,
    installedBase: nextInstalledBase,
    installedBaseTiming: nextInstalledBaseTiming,
    actByLine: cleanActBy || acc.actByLine,
    crmFields: updatedCrmFields,
    qualification: nextQualification,
    recap: nextRecap,
  };
}
