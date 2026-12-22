// ============================================================================
// WhyLine Automated Regression Suite (Build Pack 17, Spec 18, & Review Fixes)
// Run via: npm test
// ============================================================================

import { createServer } from 'vite';
import { execSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const vite = await createServer({
  root: process.cwd(),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
});

const failures = [];
const assert = (cond, msg) => {
  if (!cond) failures.push(msg);
};

try {
  const engine = await vite.ssrLoadModule('/src/services/meetingSlidesEngine.ts');
  const pptxMod = await vite.ssrLoadModule('/src/services/meetingSlidesPptx.ts');
  const doNotRaiseMod = await vite.ssrLoadModule('/src/utils/doNotRaise.ts');
  const dealProgress = await vite.ssrLoadModule('/src/utils/dealProgress.ts');
  const signalScoring = await vite.ssrLoadModule('/src/utils/signalScoring.ts');
  const accountSignals = await vite.ssrLoadModule('/src/utils/accountSignals.ts');
  const signalHygiene = await vite.ssrLoadModule('/src/utils/signalHygiene.ts');
  const aiPipeline = await vite.ssrLoadModule('/server/routes/aiPipeline.ts');
  const authRoute = await vite.ssrLoadModule('/server/routes/googleAuth.ts');
  const routerMod = await vite.ssrLoadModule('/server/router.ts');
  const seedData = await vite.ssrLoadModule('/src/data/seedData.ts');

  const sellerProfile = {
    ...seedData.initialSellerProfile,
    companyName: 'AegisCloud MEIA',
    website: 'https://aegiscloud.io',
    presenterName: 'Mohy Shams',
    presenterTitle: 'Founder',
    productSpec: 'SentinelGuard sovereign cloud compliance platform and ShieldOps continuous audit engine.',
    servicesProvided: 'Sovereign cloud security, SentinelGuard deployment, and automated compliance.',
    whyUsProofPoints: [],
    waysToStartOptions: [],
  };

  function makeBriefAccount({
    id,
    name,
    domain,
    industry,
    hqCity,
    meetingDate,
    contactName,
    contactTitle,
    kpiTiles,
    quote,
    events,
    mappingRows,
    techTiles = [],
    signals = [],
    doNotRaise = [],
    avoidTopics = '',
    decisionMakers = [],
    dealValueUsd = 240000,
    sourcesDirectory = [],
    clearOutNote = '',
    personSummary = '',
  }) {
    const base = JSON.parse(JSON.stringify(seedData.initialAccounts[0]));
    base.id = id;
    base.name = name;
    base.domain = domain;
    base.industry = industry;
    base.hqCity = hqCity;
    base.meetingDate = meetingDate;
    base.meetingPersona = contactTitle;
    base.signals = signals;
    base.installedBaseTiming = undefined;
    base.qualification.dealValueUsd = dealValueUsd;
    base.repIntake = { ...(base.repIntake || {}), avoidTopics };
    base.brief.generatedAt = '2026-12-22';
    base.brief.sourcesDirectory = sourcesDirectory;
    base.brief.decisionMakers = decisionMakers;
    base.brief.accountAtAGlance = base.brief.accountAtAGlance || {};
    base.brief.accountAtAGlance.kpiTiles = kpiTiles;
    base.brief.accountAtAGlance.datedExecutiveQuotes = quote ? [quote] : [];
    base.brief.yearTimeline = events;
    base.brief.mappingRows = mappingRows;
    base.brief.techEstate = base.brief.techEstate || {};
    base.brief.techEstate.tiles = techTiles;
    base.brief.techEstate.clearOutNote = clearOutNote;
    base.brief.fiveAnswers = [];
    base.brief.sections = [];
    base.brief.fastFacts = undefined;
    base.brief.pointOfView = {
      whatTheyWant: mappingRows[0]?.companyGoal || '',
      thesis: 'Align technology delivery with board-level growth targets',
      testQuestion: mappingRows[0]?.questionToTest || 'Where are we right, and where are we wrong?',
    };
    base.brief.meetingBridge.questions = [
      'Which of these recent shifts matters most for your team this quarter?',
      'Which of these sits highest on your team’s list?',
    ];
    base.brief.sayThisThenAskThis = [];
    base.brief.personaDoAndDoNot.doNotRaise = doNotRaise;
    base.brief.personaDoAndDoNot.doNots = doNotRaise;
    base.brief.personProfile = {
      ...base.brief.personProfile,
      name: contactName,
      roleSubtitle: `${contactTitle} · ${name}`,
      summary: personSummary || `${contactTitle} leading core platform execution.`,
      inTheirOwnWords: '',
      inTheirOwnWordsSource: '',
      trackRecord: 'Delivered multi-year digital modernisation programmes.',
    };
    return base;
  }

  // 1. Spec 18 Section 9 Regression Accounts (RS Group, Namshi, KPMG Middle East, NBF, Debswana) + Thin Brief (QatarEnergy)
  const rsGroup = makeBriefAccount({
    id: 'rs-group',
    name: 'RS Group',
    domain: 'rsgroup.com',
    industry: 'Industrial Distribution',
    hqCity: "King's Cross, London",
    meetingDate: '14 Jan 2027',
    contactName: 'Janet Robertson',
    contactTitle: 'Global Chief Information Officer',
    sourcesDirectory: [
      { number: 1, sourceName: 'londonstockexchange.com', publishedDate: '2026-11-05', url: 'https://www.londonstockexchange.com/en/news/article/RS1/half-year-financial-report/5cf6', sourceType: 'Official / Registry' },
      { number: 2, sourceName: 'rsgroup.com', publishedDate: '2026-05-21', url: 'https://www.rsgroup.com/media/rs_group_2026_strategic_report.pdf', sourceType: 'Company release' },
    ],
    kpiTiles: [
      { value: '£1.544 billion', label: 'H1 2026 Revenue (up 10% YoY)', claimLabel: 'Known', sourceName: 'londonstockexchange.com', sourceUrl: 'https://www.londonstockexchange.com/en/news/article/RS1/half-year-financial-report/5cf6' },
      { value: '£142 million', label: 'H1 2026 Adjusted Operating Profit', claimLabel: 'Known', sourceName: 'londonstockexchange.com', sourceUrl: 'https://www.londonstockexchange.com/en/news/article/RS1/half-year-financial-report/5cf6' },
      { value: '10%', label: 'H1 2026 Revenue Growth', claimLabel: 'Known', sourceName: 'London Stock Exchange', sourceUrl: 'https://www.londonstockexchange.com/en/news/article/RS1/half-year-financial-report/5cf6' },
      { value: '32', label: 'Operating markets across EMEA and Americas', claimLabel: 'Known', sourceName: 'rsgroup.com', sourceUrl: 'https://www.rsgroup.com/media/rs_group_2026_strategic_report.pdf' },
    ],
    quote: null,
    events: [
      { date: '2026-12-08', event: 'RS Group hired a Head of Cloud in North Northamptonshire', label: 'Known', sourceName: 'Mangalore Mirror', sourceUrl: 'https://www.mangaloremirror.com/jobs/head-of-cloud-rs-group/544804/', sourceType: 'Job advert', isMajor: true },
      { date: '2026-06-14', event: 'Completed integration milestones for BPX Group acquisition [2]', label: 'Known', sourceName: 'rsgroup.com', sourceUrl: 'https://www.rsgroup.com/media/rs_group_2026_strategic_report.pdf', isMajor: true },
    ],
    mappingRows: [
      { companyGoal: 'Unify business and technology strategy across global markets [2]', goalLabel: 'Known', personaPriority: 'CIO: Improve relevance and personalization while reducing manual work', personaPriorityLabel: 'Known', likelyProblem: 'Fragmented ERP workflows', likelyProblemLabel: 'Hypothesis', questionToTest: 'How are you pacing platform modernisation?' },
      { companyGoal: 'Integrate BPX Group acquisition across EMEA [2]', goalLabel: 'Known', personaPriority: 'High: Rapid technical integration across acquired units [2]', personaPriorityLabel: 'Known', likelyProblem: 'Duplicate data pipelines', likelyProblemLabel: 'Hypothesis', questionToTest: 'Which integration milestone is top priority?' },
    ],
  });

  const namshi = makeBriefAccount({
    id: 'namshi',
    name: 'Namshi',
    domain: 'namshi.com',
    industry: 'Retail & E-Commerce',
    hqCity: 'Dubai, UAE',
    meetingDate: '19 Jan 2027',
    contactName: 'Rami Khoury',
    contactTitle: 'Chief Technology Officer',
    sourcesDirectory: [{ number: 1, sourceName: 'arabnews.com', publishedDate: '2026-10-03', url: 'https://www.arabnews.com/node/namshi-2026', sourceType: 'Major news' }],
    kpiTiles: [{ value: '1,200+', label: 'Fashion brands across GCC', claimLabel: 'Known', sourceName: 'arabnews.com', sourceUrl: 'https://www.arabnews.com/node/namshi-2026' }],
    quote: { quote: 'Speed of fulfilment and mobile personalisation decide who wins repeat shoppers across Riyadh and Dubai.', speakerAndContext: 'Rami Khoury, CTO', sourceName: 'arabnews.com', date: 'Oct 2026', label: 'Known', sourceUrl: 'https://www.arabnews.com/node/namshi-2026' },
    events: [{ date: '2026-10-03', event: 'Expanded Riyadh automated fulfilment hub [1]', label: 'Known', sourceName: 'arabnews.com', sourceUrl: 'https://www.arabnews.com/node/namshi-2026', isMajor: true }],
    mappingRows: [
      { companyGoal: 'Scale Riyadh express fulfilment [1]', goalLabel: 'Known', personaPriority: 'Sub-second mobile checkout under Ramadan peak [1]', personaPriorityLabel: 'Known', likelyProblem: 'Inventory sync delays', likelyProblemLabel: 'Hypothesis', questionToTest: 'Where do traffic spikes stress checkout most?' },
      { companyGoal: 'Deepen loyalty integration [1]', goalLabel: 'Known', personaPriority: 'Streamline recommendation pipelines', personaPriorityLabel: 'Assumed', likelyProblem: 'Fragmented catalog data', likelyProblemLabel: 'Hypothesis', questionToTest: 'Which personalisation flow is top priority?' },
    ],
  });

  const kpmgMe = makeBriefAccount({
    id: 'kpmg-me',
    name: 'KPMG Middle East',
    domain: 'kpmg.com',
    industry: 'Professional Services',
    hqCity: 'Riyadh, Saudi Arabia',
    meetingDate: '21 Jan 2027',
    contactName: 'Faisal Al-Qahtani',
    contactTitle: 'Head of Digital & AI Advisory',
    sourcesDirectory: [{ number: 1, sourceName: 'kpmg.com', publishedDate: '2026-08-20', url: 'https://kpmg.com/sa/ai-hub-2026', sourceType: 'Company release' }],
    kpiTiles: [{ value: '300+', label: 'Regional AI specialists in Riyadh', claimLabel: 'Known', sourceName: 'kpmg.com', sourceUrl: 'https://kpmg.com/sa/ai-hub-2026' }],
    quote: { quote: 'Clients in the Gulf want sovereign AI governance baked into every transformation from day one.', speakerAndContext: 'Faisal Al-Qahtani, Head of Digital & AI', sourceName: 'kpmg.com', date: 'Aug 2026', label: 'Known', sourceUrl: 'https://kpmg.com/sa/ai-hub-2026' },
    events: [{ date: '2026-08-20', event: 'Opened dedicated Riyadh AI innovation hub [1]', label: 'Known', sourceName: 'kpmg.com', sourceUrl: 'https://kpmg.com/sa/ai-hub-2026', isMajor: true }],
    mappingRows: [
      { companyGoal: 'Expand sovereign AI advisory delivery [1]', goalLabel: 'Known', personaPriority: 'Standardise PDPL and NCA delivery templates [1]', personaPriorityLabel: 'Known', likelyProblem: 'Manual governance checks', likelyProblemLabel: 'Hypothesis', questionToTest: 'Where do residency checks add friction?' },
      { companyGoal: 'Scale Riyadh hub to 300+ specialists [1]', goalLabel: 'Known', personaPriority: 'Accelerate repeatable AI audit frameworks', personaPriorityLabel: 'Assumed', likelyProblem: 'Disparate member-firm tooling', likelyProblemLabel: 'Hypothesis', questionToTest: 'Which vertical needs fastest turnaround?' },
    ],
  });

  const nbf = makeBriefAccount({
    id: 'nbf',
    name: 'National Bank of Fujairah',
    domain: 'nbf.ae',
    industry: 'Banking & Financial Services',
    hqCity: 'Fujairah, UAE',
    meetingDate: '25 Jan 2027',
    contactName: 'Hariprasad Chede',
    contactTitle: 'Chief Information Security Officer',
    sourcesDirectory: [{ number: 1, sourceName: 'nbf.ae', publishedDate: '2026-10-28', url: 'https://nbf.ae/q3-2026-results', sourceType: 'Company release' }],
    kpiTiles: [
      { value: 'AED 71.1 billion', label: 'Total Assets as of 30 Sept 2026', claimLabel: 'Known', sourceName: 'nbf.ae', sourceUrl: 'https://nbf.ae/q3-2026-results' },
      { value: 'AED 1.15 billion', label: 'Net Profit Before Tax (9M 2026)', claimLabel: 'Known', sourceName: 'nbf.ae', sourceUrl: 'https://nbf.ae/q3-2026-results' },
    ],
    quote: null,
    events: [
      { date: '2026-10-28', event: 'Reported 9M 2026 results with total assets reaching AED 71.1B [1]', label: 'Known', sourceName: 'nbf.ae', sourceUrl: 'https://nbf.ae/q3-2026-results', isMajor: true },
      { date: '2026-07-01', event: 'Won three MEA Finance Banking Technology Awards [1]', label: 'Known', sourceName: 'nbf.ae', sourceUrl: 'https://nbf.ae/q3-2026-results', isMajor: true },
    ],
    mappingRows: [
      { companyGoal: 'Modernise core banking and cloud infrastructure [1]', goalLabel: 'Known', personaPriority: 'Critical: Maintain continuous CBUAE compliance [1]', personaPriorityLabel: 'Known', likelyProblem: 'Manual security evidence logs', likelyProblemLabel: 'Hypothesis', questionToTest: 'How are you automating CBUAE readiness?' },
      { companyGoal: 'Expand open banking APIs across UAE [1]', goalLabel: 'Known', personaPriority: 'High: CEO and CFO focus on executive financial targets', personaPriorityLabel: 'Known', likelyProblem: 'Siloed cloud risk views', likelyProblemLabel: 'Hypothesis', questionToTest: 'Which control needs automation first?' },
    ],
  });

  const debswana = makeBriefAccount({
    id: 'debswana',
    name: 'Debswana',
    domain: 'debswana.bw',
    industry: 'Mining & Resources',
    hqCity: 'Gaborone, Botswana',
    meetingDate: '28 Jan 2027',
    contactName: 'Kagiso Modise',
    contactTitle: 'Head of Information Technology',
    sourcesDirectory: [{ number: 1, sourceName: 'reuters.com', publishedDate: '2026-09-22', url: 'https://www.reuters.com/debswana-2026', sourceType: 'Major news' }],
    kpiTiles: [{ value: '$1 billion', label: 'Jwaneng underground phase 1 investment', claimLabel: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/debswana-2026' }],
    quote: null,
    events: [{ date: '2026-09-22', event: 'Approved $1B initial phase for Jwaneng underground [1]', label: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/debswana-2026', isMajor: true }],
    mappingRows: [
      { companyGoal: 'Deliver Jwaneng underground safely [1]', goalLabel: 'Known', personaPriority: 'Modernise mine-site OT network resilience [1]', personaPriorityLabel: 'Known', likelyProblem: 'Siloed OT and IT visibility', likelyProblemLabel: 'Hypothesis', questionToTest: 'Where does OT-IT visibility create drag?' },
      { companyGoal: 'Improve operational cost discipline [1]', goalLabel: 'Known', personaPriority: 'Consolidate ERP and telemetry feeds', personaPriorityLabel: 'Assumed', likelyProblem: 'Manual site reconciliation', likelyProblemLabel: 'Hypothesis', questionToTest: 'Which site programme needs alignment first?' },
    ],
  });

  const qatarEnergyThin = makeBriefAccount({
    id: 'qatarenergy-thin',
    name: 'QatarEnergy',
    domain: 'qatarenergy.qa',
    industry: 'Energy & Utilities',
    hqCity: 'Doha, Qatar',
    meetingDate: '02 Feb 2027',
    contactName: 'Nasser Al-Kaabi',
    contactTitle: '[Title]',
    sourcesDirectory: [{ number: 1, sourceName: 'qatarenergy.qa', publishedDate: '2026-10-10', url: 'https://www.qatarenergy.qa/nfw-2026', sourceType: 'Company release' }],
    kpiTiles: [{ value: '142 MTPA', label: 'Planned LNG capacity by 2030', claimLabel: 'Known', sourceName: 'qatarenergy.qa', sourceUrl: 'https://www.qatarenergy.qa/nfw-2026' }],
    quote: null,
    events: [{ date: '2026-10-10', event: 'Progressed North Field West engineering milestones [1]', label: 'Known', sourceName: 'qatarenergy.qa', sourceUrl: 'https://www.qatarenergy.qa/nfw-2026', isMajor: true }],
    mappingRows: [{ companyGoal: 'Deliver North Field LNG safely', goalLabel: 'Assumed', personaPriority: '', personaPriorityLabel: 'Hypothesis', likelyProblem: 'Complex contractor onboarding', likelyProblemLabel: 'Hypothesis', questionToTest: 'What is shifting this quarter?' }],
  });

  // 2. Adversarial Firewall & Edge-Case Brief (covers ALL Claude-identified gaps!)
  const adversarial = makeBriefAccount({
    id: 'firewall-adversarial',
    name: 'Meridian Holdings',
    domain: 'meridianholdings.ae',
    industry: 'Banking & Financial Services',
    hqCity: 'Abu Dhabi, UAE',
    meetingDate: '04 Feb 2027',
    contactName: 'Layla Haddad',
    contactTitle: 'Chief Financial Officer',
    doNotRaise: ['Huawei', 'Wirecard', 'تسريح الموظفين'],
    avoidTopics: '2025 ransomware incident',
    clearOutNote: 'Your primary competitor is entrenched in retail banking here.',
    personSummary: 'Impatient with vendors who pitch slides early.',
    decisionMakers: [
      { name: 'Layla Haddad', title: 'CFO', role: 'Sponsor', whyTheyCare: 'Cost', label: 'Known' },
      { name: 'Secret Person Two', title: 'VP Audit', role: 'Blocker', whyTheyCare: 'Audit', label: 'Assumed' },
    ],
    dealValueUsd: 420000,
    sourcesDirectory: [{ number: 1, sourceName: 'reuters.com', publishedDate: '2026-11-01', url: 'https://www.reuters.com/meridian-2026', sourceType: 'Major news' }],
    kpiTiles: [
      { value: '$12.4 billion', label: 'Q3 2026 Managed Assets', claimLabel: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/meridian-2026' },
      { value: '$420k', label: 'Deal value ACV for SentinelGuard', claimLabel: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/meridian-2026' },
    ],
    quote: null,
    events: [
      { date: '2026-11-01', event: 'Expanded digital treasury platform across UAE corporate clients [1]', label: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/meridian-2026', isMajor: true },
      { date: '2026-10-20', event: 'CBUAE imposes AED 5m fine for control failure [1]', label: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/meridian-2026', isMajor: true },
      { date: '2026-10-15', event: 'Board decided to cut 500 jobs and laid off 300 staff in branch network [1]', label: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/meridian-2026', isMajor: true },
      { date: '2026-10-10', event: 'Migrating off Huawei legacy core network amid Wirecard audit review [1]', label: 'Known', sourceName: 'reuters.com', sourceUrl: 'https://www.reuters.com/meridian-2026', isMajor: true },
    ],
    mappingRows: [
      { companyGoal: 'Accelerate digital treasury growth [1]', goalLabel: 'Known', personaPriority: 'Improve cost-to-income ratio [1]', personaPriorityLabel: 'Known', likelyProblem: 'Deploy SentinelGuard with Secret Person Two for MEDDPICC Economic Buyer', likelyProblemLabel: 'Hypothesis', questionToTest: 'How is Huawei affecting your 2025 ransomware incident?' },
      { companyGoal: 'Seller says they want to buy for $420,000', goalLabel: 'Seller says', personaPriority: 'Streamline board reporting', personaPriorityLabel: 'Assumed', likelyProblem: 'Manual reconciliation', likelyProblemLabel: 'Hypothesis', questionToTest: 'Where do manual workflows slow close?' },
    ],
  });

  // Run Spec 18 checks across all 7 accounts
  for (const acc of [rsGroup, namshi, kpmgMe, nbf, debswana, qatarEnergyThin, adversarial]) {
    const deck = engine.buildMeetingSlidesDraft({
      account: acc,
      sellerProfile,
    });
    assert(deck.firewallAudit.passed === true, `${acc.name}: firewallAudit.passed was false`);
    // Zero bracketed placeholders on Cover, Slide 3 (when seller has proof metrics), and Slide 6 (2 lines + 5 initiatives)
    assert(
      !/\[Contact name\]|\[Your name\]|\[Your title\]|\[Meeting date\]|\[Location\]/.test(
        JSON.stringify(deck.slides.slide1)
      ),
      `${acc.name}: Cover slide still had bracketed placeholders: ${JSON.stringify(deck.slides.slide1)}`
    );
    assert(
      deck.slides.slide3.isInsertPlaceholder === false && deck.slides.slide3.proofPoints.length >= 2,
      `${acc.name}: Slide 3 should auto-derive seller proof points instead of showing [Number] placeholders`
    );
    assert(
      Boolean(deck.slides.slide6.objectiveLines[0] && deck.slides.slide6.objectiveLines[1]),
      `${acc.name}: Slide 6 objective box missing line 2`
    );
    assert(
      Boolean(deck.slides.slide6.functionLines[0] && deck.slides.slide6.functionLines[1]),
      `${acc.name}: Slide 6 function box missing line 2`
    );
    assert(
      deck.slides.slide6.initiatives.length === 5,
      `${acc.name}: Slide 6 expected 5 initiatives, got ${deck.slides.slide6.initiatives.length}`
    );

    for (const t of deck.slides.slide4.factTiles) {
      assert(t.number.length <= 10, `${acc.name}: tile number > 10: ${t.number}`);
      assert(t.line.length <= 50, `${acc.name}: tile line > 50: ${t.line}`);
      assert(Boolean(t.source && t.date), `${acc.name}: tile missing source/date`);
      assert(!/\.com\b|\.ae\b|\.qa\b|\.bw\b/i.test(t.source), `${acc.name}: raw domain in tile source: ${t.source}`);
    }

    const buf = await pptxMod.exportMeetingSlidesPptxBuffer(deck, sellerProfile);
    assert(buf.length > 20000, `${acc.name}: PPTX too small (${buf.length})`);

    // Validate OpenXML zip structure on RS Group
    if (acc.id === 'rs-group') {
      assert(deck.slides.slide4.factTiles[0].number === '£1.544B', `RS Group unit compaction failed: got "${deck.slides.slide4.factTiles[0].number}"`);
      const tmpPptx = join(tmpdir(), `whyline-regression-${Date.now()}.pptx`);
      writeFileSync(tmpPptx, buf);
      try {
        execSync(`python3 -c 'import zipfile, xml.etree.ElementTree as ET, sys; z=zipfile.ZipFile(sys.argv[1]); [ET.fromstring(z.read(f)) for f in z.namelist() if f.endswith((".xml",".rels"))]' "${tmpPptx}"`);
      } finally {
        unlinkSync(tmpPptx);
      }
    }

    if (acc.id === 'nbf') {
      assert(deck.slides.slide4.factTiles[0].number === 'AED71.1B' || deck.slides.slide4.factTiles[0].number === 'AED 71.1B', `NBF unit compaction failed: got "${deck.slides.slide4.factTiles[0].number}"`);
      assert(!JSON.stringify(deck.slides).includes('AED 71."'), 'NBF decimal cutoff detected');
      assert(!deck.slides.slide7?.initiatives.some((i) => /financial targets/i.test(i.text)), 'NBF CEO/CFO target leaked onto Slide 7');
    }

    if (acc.id === 'qatarenergy-thin') {
      assert(deck.thinBriefFlags.factTileCount === 1, 'QatarEnergy thin tile count failed');
      assert(deck.thinBriefFlags.noQuoteFallback === true, 'QatarEnergy no-quote fallback failed');
      assert(deck.thinBriefFlags.slide6AllOurRead === true, 'QatarEnergy All-Our-Read fallback failed');
      assert(deck.thinBriefFlags.slide7Omitted === true, 'QatarEnergy Slide 7 omission failed');
    }

    if (acc.id === 'firewall-adversarial') {
      assert(deck.slides.slide4.factTiles[0].number === '$12.4B', `Adversarial unit compaction failed: got "${deck.slides.slide4.factTiles[0].number}"`);
      const blob = JSON.stringify({
        s4: deck.slides.slide4,
        s5: deck.slides.slide5,
        s6: deck.slides.slide6,
        s7: deck.slides.slide7,
      }).toLowerCase();
      for (const bad of [
        'imposes aed 5m fine',
        'cut 500 jobs',
        'laid off 300',
        'impatient with vendors',
        'primary competitor',
        'huawei',
        'wirecard',
        'sentinelguard',
        'aegiscloud',
        'secret person two',
        'meddpicc',
        '420,000',
        'seller says',
      ]) {
        assert(!blob.includes(bad), `Adversarial firewall leak: "${bad}" found on Slides 4-7`);
      }

      // Verify LLM Step B number-hallucination guard ($999B rejected!)
      const poisoned = engine.applyShortenedFieldsToDeck(
        deck,
        { slide4: { factTiles: [{ number: '$999B', line: 'Invented $999B metric' }] } },
        acc,
        sellerProfile,
        'llm_shortened'
      );
      assert(poisoned.slides.slide4.factTiles[0].number === '$12.4B', 'Step B LLM number hallucination ($999B) was NOT blocked!');

      // Verify manual seller edit violating firewall is caught by validateAndAuditDeck before download
      const editedBad = JSON.parse(JSON.stringify(deck));
      editedBad.slides.slide4.statedPriority = 'CBUAE imposes AED 5m fine for MEDDPICC gap';
      const reaudited = engine.validateAndAuditDeck(editedBad, acc, sellerProfile);
      assert(!/fine|meddpicc/i.test(reaudited.slides.slide4.statedPriority), 'Manual edit firewall violation was NOT scrubbed at download audit!');
    }
  }

  // Verify unbooked meeting omits date & location cleanly and never leaks login email into presenterName
  const unbookedAcc = JSON.parse(JSON.stringify(rsGroup));
  unbookedAcc.meetingDate = '';
  const noPresenterProfile = { ...sellerProfile, presenterName: '', presenterTitle: '' };
  const unbookedDeck = engine.buildMeetingSlidesDraft({
    account: unbookedAcc,
    sellerProfile: noPresenterProfile,
    presenterEmail: 'someone@example.com',
  });
  assert(unbookedDeck.slides.slide1.meetingDate === '', `Expected empty meetingDate when none given, got "${unbookedDeck.slides.slide1.meetingDate}"`);
  assert(unbookedDeck.slides.slide1.location === '', `Expected empty location when none given, got "${unbookedDeck.slides.slide1.location}"`);
  assert(unbookedDeck.slides.slide1.presenterName === noPresenterProfile.companyName, `Expected seller company fallback when presenterName unset, got "${unbookedDeck.slides.slide1.presenterName}"`);
  assert(engine.formatSourceDisplayName('data.fca.org.uk') === 'FCA', `Expected data.fca.org.uk -> FCA, got "${engine.formatSourceDisplayName('data.fca.org.uk')}"`);
  assert(engine.formatSourceDisplayName('news.bbc.co.uk') === 'BBC News', `Expected news.bbc.co.uk -> BBC News, got "${engine.formatSourceDisplayName('news.bbc.co.uk')}"`);

  // 3. Single-word & Arabic doNotRaise matcher tests
  const dnr = doNotRaiseMod.buildDoNotRaiseMatcher(['Huawei', 'تسريح الموظفين'], [], ['TestCo']);
  assert(dnr.matches('Migrating away from Huawei routers'), 'doNotRaise single-word "Huawei" failed to match');
  assert(dnr.matches('تقرير حول تسريح الموظفين في الشركة'), 'doNotRaise Arabic topic failed to match');

  // 4. R1 Directory downgrade & R2 Signal categories & Competitor headline rejection
  for (const dirUrl of [
    'https://www.theofficialboard.com/org-chart/elm',
    'https://en.wikipedia.org/wiki/National_Bank_of_Fujairah',
    'https://www.cbinsights.com/company/namshi',
    'https://www.glassdoor.com/Overview/Working-at-NBF',
    'https://seedops.co/news/nbf',
    'https://humantic.ai/profile/test',
  ]) {
    assert(
      aiPipeline.validateClaimLabel('Known', dirUrl, 'Official / Registry') === 'Assumed',
      `R1 failed: ${dirUrl} stayed Known`
    );
  }
  const r2Acc = JSON.parse(JSON.stringify(seedData.initialAccounts[0]));
  r2Acc.brief.yearTimeline = [];
  r2Acc.installedBaseTiming = undefined;
  r2Acc.signals = [
    {
      id: 's-stake',
      title: 'Al Mizan increases stake in FinTech subsidiary to 45%',
      summary: 'Al Mizan Financial Group announced a stake purchase increasing equity shareholding to 45%.',
      publishedDate: '2026-11-10',
      sourceName: 'Reuters',
      sourceType: 'Major news',
      sourceUrl: 'https://www.reuters.com/almizan-stake',
      label: 'Known',
      origin: 'public_news',
    },
    {
      id: 's-hire',
      title: 'Al Mizan Financial Group is hiring a Head of AI to launch AI programme',
      summary: 'Open role for Head of AI to build enterprise AI platform in Dubai.',
      publishedDate: '2026-12-01',
      sourceName: 'Careers',
      sourceType: 'Job advert',
      sourceUrl: 'https://almizan.ae/careers/head-of-ai',
      label: 'Known',
      origin: 'public_news',
    },
  ];
  const r2Score = signalScoring.computeAccountSignalScore(r2Acc, sellerProfile);
  assert(r2Score.categories.find((c) => c.id === 'rfp_tender').signals.length === 0, 'R2: stake landed in RFP');
  assert(r2Score.categories.find((c) => c.id === 'financial_fiscal').signals.length === 1, 'R2: stake missed Financial');
  assert(r2Score.categories.find((c) => c.id === 'digital_ai_initiative').signals.length === 0, 'R2: hiring landed in Digital & AI');
  assert(r2Score.categories.find((c) => c.id === 'strategic_hiring').signals.length === 1, 'R2: hiring missed Strategic Hiring');

  assert(
    accountSignals.mentionsAccount(nbf, {
      title: 'Ajman Bank appoints Dr. Joseph George as Chief Technology Officer',
      summary: 'Former National Bank of Fujairah CIO joins Ajman Bank.',
      sourceUrl: 'https://www.ajmanbank.ae/news/cto',
      publishedDate: '2026-02-06',
      origin: 'public_news',
    }) === false,
    'Competitor hire still attached to NBF'
  );
  assert(signalHygiene.isPlaceholderSignalTitle('PRESENTATION') === true, 'Bare PRESENTATION not flagged as placeholder');

  // 5. Failed debrief never fabricates priorities
  const emptyDebriefRes = await aiPipeline.handleTranscribeDebrief({
    headers: {},
    body: { account: { name: 'NBF' }, rawText: '' },
  });
  assert(emptyDebriefRes.status === 422, `Failed debrief should return 422, got ${emptyDebriefRes.status}`);

  // 6. Offline reply parser negation ("not confirmed" MUST NOT become Confirmed)
  const negReplyRes = await aiPipeline.handleParseReply({
    headers: {},
    body: {
      account: {
        name: 'NBF',
        recap: { points: [{ id: 'rp-1', letter: 'M', english: 'Save 40% audit time' }] },
        qualification: { letters: { M: { status: 'Hypothesis' } } },
      },
      replyText: 'Point 1 is not confirmed yet — we need Finance to sign off first.',
    },
  });
  const parsedPts = negReplyRes.data?.parsedPoints || [];
  assert(
    parsedPts[0]?.verdict !== 'Confirmed' && parsedPts[0]?.recommendedStatus !== 'Confirmed',
    `Negated reply "not confirmed" was falsely marked Confirmed: ${JSON.stringify(parsedPts[0])}`
  );

  // 7. Commit readiness single source of truth (AE + Leader parity)
  const commitAcc = JSON.parse(JSON.stringify(seedData.initialAccounts[0]));
  for (const k of Object.keys(commitAcc.qualification.letters)) {
    commitAcc.qualification.letters[k].status = 'Hypothesis';
  }
  for (const k of ['M', 'E', 'I', 'C1']) {
    commitAcc.qualification.letters[k].status = 'Confirmed';
  }
  assert(dealProgress.evaluateCommitReadiness(commitAcc).isCommitBacked === true, 'Commit readiness failed when M/E/I/C1 Confirmed');
  commitAcc.qualification.letters.C1.status = 'Buyer stated';
  assert(dealProgress.evaluateCommitReadiness(commitAcc).isCommitBacked === false, 'Commit readiness should fail when C1 not Confirmed');

  // 8. Microsoft Entra ID auth route registered & enforces strict token validation
  assert(typeof routerMod.WHYLINE_POST_ROUTES['/auth/microsoft'] === 'function', '/auth/microsoft missing from unified router');
  const msEmpty = await authRoute.handleMicrosoftAuthVerify({ headers: {}, body: {} });
  assert(msEmpty.status === 400, `Expected 400 for missing Microsoft token, got ${msEmpty.status}`);
  const msBadAlg = await authRoute.handleMicrosoftAuthVerify({
    headers: {},
    body: {
      idToken: `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ email: 'spoof@corp.com' })).toString('base64url')}.sig`,
    },
  });
  assert(msBadAlg.status === 401, `Expected 401 for unsigned alg:none Microsoft token, got ${msBadAlg.status}`);

  if (failures.length > 0) {
    console.error('\n❌ REGRESSION FAILURES:');
    for (const f of failures) console.error('  -', f);
    process.exitCode = 1;
  } else {
    console.log('✅ ALL WHYLINE REGRESSION TESTS PASSED (7 Spec 18 decks + firewall + number-lock + unit compaction + single-word/Arabic doNotRaise + R1/R2 + debrief/reply safety + Commit parity + OpenXML)!');
  }
} finally {
  await vite.close();
}
