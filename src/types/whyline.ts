// ============================================================================
// WhyLine Core Domain Types
// Architecture: Account-First Record + Behaviour 13 Hard Data Firewall
// ============================================================================

export type UserRole = 'sdr' | 'ae' | 'leader' | 'partner';

export type ClaimLabel = 'Known' | 'Assumed' | 'Hypothesis' | 'Gap' | 'Unknown' | 'Seller says';

export type QualificationStatus =
  | 'Unknown'
  | 'Hypothesis'
  | 'Buyer stated'
  | 'Confirmed verbal'
  | 'Confirmed';

export type FrameworkKey = 'MEDDPICC' | 'BANT' | 'SPICED' | 'NONE' | 'CUSTOM';

export type SourceType =
  | 'Official / Registry'
  | 'Company release'
  | 'Major news'
  | 'Job advert'
  | 'Industry data'
  | 'Blog / Opinion'
  | 'Rep context';

export type TimingVerdict =
  | 'Approach now: sit alongside'
  | 'Approach now: replace'
  | 'Approach now: tender open'
  | 'Watch'
  | 'Leave until';

export interface InstalledBaseTiming {
  currentTools: string;
  rolloutStatus: string;
  basisLine: string;
  basisLabel: ClaimLabel;
  basisSourceName: string;
  basisSourceType: SourceType;
  basisSourceUrl: string;
  basisDate: string;
}

export interface RepContextIntake {
  attendees: string;
  buyerStage: 'new_entrant' | 'existing_customer' | 'replacing_system';
  dealType: 'new_business' | 'add_on' | 'renewal';
  repKnownContext: string;
  meetingDateGoal: string;
  avoidTopics: string;
  skippedFields: string[];
}

export type WriteBackMode = 'Auto' | 'Approve';

export type MeddpiccLetter = 'M' | 'E' | 'D1' | 'D2' | 'P' | 'I' | 'C1' | 'C2';

export interface SignalItem {
  id: string;
  catalogueId?: string;
  group?: 'people' | 'money' | 'strategy' | 'tenders' | 'rules' | 'tech' | 'seller';
  title: string;
  summary: string;
  label: ClaimLabel;
  sourceName: string;
  sourceType?: SourceType;
  sourceUrl: string;
  publishedDate: string;
  /** Behaviour 12: Flagged signals (incident, fine, job cuts, website visit) must NEVER be named in an opener or message */
  doNotMention: boolean;
  doNotMentionReason?: string;
  origin: 'public_exa' | 'public_filing' | 'public_news' | 'seller_note';
}

export interface MappingRow {
  companyGoal: string;
  goalLabel: ClaimLabel;
  personaPriority: string;
  personaPriorityLabel?: ClaimLabel;
  likelyProblem: string;
  likelyProblemLabel?: ClaimLabel;
  whereYouFit: string;
  questionToTest: string;
}

export interface AlternativeOption {
  name: string;
  type: string;
  whyThem: string;
  whereYouWin: string;
  whereAtRisk: string;
  label: ClaimLabel;
}

export interface BriefClaim {
  id: string;
  text: string;
  label: ClaimLabel;
  sourceName?: string;
  sourceType?: SourceType;
  sourceUrl?: string;
  sourceDate?: string;
  moreDetail?: string;
}

export interface BriefSection {
  id: string;
  number: number;
  title: string;
  summary: string;
  claims: BriefClaim[];
  moreDetail?: string;
}

export interface BriefObjection {
  objection: string;
  response: string;
  label: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface BriefStakeholderRow {
  name: string;
  title: string;
  /** Optional status subtitle matching PDF col 1 (e.g. "In the meeting", "Executive Committee · joined May 2024", "Name to confirm") */
  statusNote?: string;
  /** Optional organizational tier for visual People Map grouping */
  tier?: 'above' | 'meeting' | 'beside' | 'under';
  /** Concise decision badge (e.g. "SETS THE AGENDA", "LIKELY SIGNS", "OWNS ALLIANCES", "TO CONFIRM") */
  badgeTag?: string;
  roleInDecision: string;
  label: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface AccountFastFacts {
  headquarters?: string;
  industry?: string;
  employeeCount?: string;
  stockSymbol?: string;
  fiscalYearSummary?: string;
  description?: string;
}

export interface BriefKpiTile {
  value: string;
  label: string;
  claimLabel: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface BriefDatedQuote {
  quote: string;
  speakerAndContext: string;
  date?: string;
  label: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface BriefQualificationEvidenceRow {
  element: string;
  status: 'HYPOTHESIS' | 'UNKNOWN' | 'ASSUMED' | 'KNOWN';
  whereItStands: string;
  questionToMoveIt: string;
  evidenceNeededBeforeCommit: string;
  claimLabel?: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface BriefCareerMilestone {
  period: string;
  detail: string;
  label?: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface BriefTimelineItem {
  date: string;
  event: string;
  label: ClaimLabel;
  isMajor?: boolean;
  sourceName?: string;
  sourceType?: SourceType;
  sourceUrl?: string;
}

export interface BriefTechTile {
  category: string;
  detail: string;
  label: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface BriefFiveAnswer {
  question: string;
  answer: string;
  implication?: string;
  implicationLabel?: ClaimLabel;
  label: ClaimLabel;
  sourceName?: string;
  sourceUrl?: string;
}

export interface BriefMeetingBlock {
  window: string;
  phase: string;
  goal: string;
  guidance: string;
}

export interface BriefSourceItem {
  number: number;
  title: string;
  sourceName: string;
  sourceType: SourceType;
  publishedDate: string;
  url: string;
}

/**
 * Brief v12 Record — PUBLIC PRIMARY SOURCES ONLY.
 * Behaviour 13: Never references OutreachProspect or ContactEnrichment types.
 * Tailored after WhyLine's real executive pre-call brief (60-sec card + 5-6 page Extended Brief).
 */
export interface BriefV12 {
  accountId: string;
  generatedAt: string;
  rechecked24h?: boolean;
  sourceCount: number;
  liveExaEnriched: boolean;
  exaResearchMode?: 'deep' | 'deep-lite' | 'auto' | 'fallback';
  /** Entity disambiguation — prevents confusing holding group subsidiaries */
  companyCheck?: {
    matchedEntity: string;
    parentGroup?: string;
    excludedNamesakes?: string[];
  };
  /** Standardized Salesmotion-inspired Fast Facts firmographics & fiscal metadata */
  fastFacts?: AccountFastFacts;
  /** Seller-account commercial relationship check (partner, reseller, alliance, existing customer, or net-new) */
  sellerRelationship?: {
    status: string;
    detail: string;
    isExistingPartnerOrCustomer: boolean;
    label: ClaimLabel;
    sourceName?: string;
    sourceUrl?: string;
  };
  /** Standardized Account At A Glance card (KPIs, dated leadership quotes, strategic missing-document insight) */
  accountAtAGlance?: {
    entitySummary: string;
    kpiTiles: BriefKpiTile[];
    datedExecutiveQuotes?: BriefDatedQuote[];
    missingDocumentInsight?: string;
    missingDocumentLabel?: ClaimLabel;
  };
  /** 3-row Strategy-to-Question Mapping ("From the CEO's goals to your questions") */
  mappingRows?: MappingRow[];
  /** What they could choose instead */
  alternatives?: AlternativeOption[];
  /** Anti-hallucination honesty list */
  searchedNotFound?: string[];
  /** E6: Highlighted insight that beats a one-prompt AI brief */
  factYouCouldNotHaveKnown?: {
    text: string;
    label?: ClaimLabel;
    sourceName: string;
    sourceType: SourceType;
    sourceUrl?: string;
    sourceNums?: number[];
  };
  /** E6: Clear exit goal for the meeting */
  youLeaveWith?: string;
  /** Real-brief transparency disclaimer (e.g. Built from public sources on DATE; Account has not reviewed) */
  disclaimerNote?: string;
  /** E20: Meeting Bridge — Open with -> ordered questions -> Close */
  meetingBridge?: {
    openWith: string;
    openWithLabel?: ClaimLabel;
    questions: string[];
    questionLabels?: ClaimLabel[];
    closeWith: string;
  };
  /** E2: Skipped intake questions flagged transparently as gaps */
  intakeGaps?: string[];
  /** Light view (The Brief in 60 Seconds — 4 executive quadrants + golden rule) */
  sixtySecondCard: {
    who?: string;
    whoLabel?: ClaimLabel;
    yourView?: string;
    askThem?: string;
    leaveWith?: string;
    goldenRule?: string;
    dealTypeSummary?: string;
    whyNow: string;
    whyNowLabel: ClaimLabel;
    whyNowSource: string;
    whyNowSourceUrl?: string;
    stakeholderFocus: string;
    commercialAngle: string;
    timingActBy: string;
  };
  sayThisThenAskThis: Array<{
    id: string;
    sayThis: string;
    thenAsk: string;
    label: ClaimLabel;
  }>;
  /** Protected section (Behaviour 1: NEVER cut from Light view) */
  personaDoAndDoNot: {
    personaTitle: string;
    dos: string[];
    doNots: string[];
    beforeYouGoInVerify?: string[];
    doNotRaise?: string[];
  };
  /** Real WhyLine Flagship Brief Structured Modules (powers the ~5-6 page Extended Brief) */
  meetingObjectives?: Array<{
    title: string;
    detail: string;
    label?: ClaimLabel;
    jumpTarget?: string;
    jumpLabel?: string;
  }>;
  meetingPlan?: {
    shortCallRule: string;
    blocks: BriefMeetingBlock[];
  };
  rapportHooks?: Array<{
    text: string;
    label: ClaimLabel;
    sourceName?: string;
    sourceUrl?: string;
  }>;
  proofPoint?: {
    template: string;
    publicExample?: string;
    permissionNote: string;
    label: ClaimLabel;
    sourceUrl?: string;
  };
  objections?: BriefObjection[];
  personProfile?: {
    /** Named individual in the meeting (e.g. "Phil Scully" or "Tariq Al-Mazrouei") */
    name?: string;
    /** Whether contact was confirmed by rep intake, suggested from public sources, or a generic role fallback */
    matchType?: 'confirmed' | 'suggested' | 'role_fallback';
    /** Role / office / location line under the name */
    roleSubtitle?: string;
    summary: string;
    titleDiscrepancyNote?: string;
    /** Callout heading above tenureWarning (e.g. "NOT NEW IN ROLE" or "AUTHORITY & TENURE") */
    tenureHeading?: string;
    tenureWarning?: string;
    trackRecord?: string;
    publicVoice?: string;
    /** Structured dated career timeline matching PDF "Where they have come from" */
    careerTimeline?: BriefCareerMilestone[];
    careerHighlights: string[];
    /** Domain / operational areas the executive knows cold from prior roles */
    whatTheyKnowCold?: string;
    inTheirOwnWords?: string;
    inTheirOwnWordsSource?: string;
    inTheirOwnWordsCoaching?: string;
    traits: Array<{ title: string; detail: string }>;
  };
  yearTimelineHygieneCheck?: string;
  yearTimeline?: BriefTimelineItem[];
  fiveAnswers?: BriefFiveAnswer[];
  techEstate?: {
    tiles: BriefTechTile[];
    /** Optional consolidation / clear-out balancing note above "What it means for you" */
    clearOutNote?: string;
    whatItMeansForYou: string;
  };
  pointOfView?: {
    whatTheyWant: string;
    whatNumbersAllow: string;
    whereYouFit: string;
    thesis: string;
    testQuestion: string;
    fallbackPivot?: string;
    mappingCue?: string;
  };
  decisionMakers?: BriefStakeholderRow[];
  whoElseToReach?: Array<{
    role: string;
    reason: string;
    label: ClaimLabel;
    sourceUrl?: string;
  }>;
  whoElseToReachReferralAsk?: string;
  /** Tiered People Map callouts: ExCo structural fact, profile staleness warning, unfound roles (GAP), and internal warm-intro tip */
  peopleMapInsights?: {
    structuralFact?: string;
    profileVerificationWarning?: string;
    missingRoles?: Array<{
      roleTitle: string;
      whyItMatters: string;
      actionTag?: string;
    }>;
    internalWarmIntroTip?: string;
  };
  /** Pre-meeting Qualification as Evidence table (MEDDPICC / BANT) */
  qualificationEvidence?: BriefQualificationEvidenceRow[];
  postMeetingCheck?: {
    painPrompt: string;
    budgetPrompt: string;
    timingPrompt: string;
    timingLabel?: ClaimLabel;
    pursueCriteria: string;
    nurtureCriteria: string;
    dropCriteria: string;
  };
  sourcesDirectory?: BriefSourceItem[];
  /** Full view: categorized, dated, source-linked sections */
  sections: BriefSection[];
}

export interface DebriefExtractedItem {
  id: string;
  field: string;
  text: string;
  tag: 'Buyer said' | 'Still a guess';
}

export interface DebriefRecord {
  accountId: string;
  mode: 'voice_note' | 'consent_recording' | 'photo_notes' | 'remote_call';
  consentGiven: boolean;
  consentAudit?: {
    tickedAt: string;
    attendees: string;
    spokenNoticePlayed: boolean;
  };
  remoteTool?: string;
  photoFileName?: string;
  cloudMediaPath?: string;
  cloudMediaMimeType?: string;
  recordedAt: string;
  durationSec: number;
  languageDetected: string;
  transcript: string;
  summaryChips?: Array<{ status: 'Confirmed' | 'Rejected' | 'Open'; text: string }>;
  tookItems?: DebriefExtractedItem[];
  structuredSummary: {
    buyerPriorities: string[];
    confirmedPains: string[];
    objectionsRaised: string[];
    commitments: string[];
    openRisks: string[];
  };
}

export interface RecapPoint {
  id: string;
  letter: MeddpiccLetter;
  english: string;
  arabic: string;
  backTranslation: string;
  glossaryTerms: Array<{ en: string; ar: string }>;
}

export interface ReplyPointAssessment {
  recapPointId: string;
  letter: MeddpiccLetter;
  recapSummary: string;
  buyerQuote: string;
  verdict: 'Confirmed' | 'Correction' | 'Not mentioned' | 'Not a priority';
  recommendedStatus: QualificationStatus;
  rationale: string;
}

export interface RecapAndReplyRecord {
  accountId: string;
  subjectEn: string;
  subjectAr: string;
  greetingEn: string;
  greetingAr: string;
  closingEn: string;
  closingAr: string;
  points: RecapPoint[];
  nativeSpeakerReviewed: boolean;
  buyerReplyRaw: string;
  buyerReplyDate?: string;
  parsedPoints: ReplyPointAssessment[];
}

export interface QualificationLetterItem {
  letter: MeddpiccLetter;
  code: string;
  name: string;
  definition: string;
  status: QualificationStatus;
  evidence: string;
  evidenceSource: string;
  whatIsMissing: string;
  closingQuestion: string;
  lastUpdatedBy: 'Seller click' | 'System seed';
  lastUpdatedAt: string;
}

export interface QualificationRecord {
  accountId: string;
  /** Nullable: Opportunity attached later without duplicating account data */
  hubspotDealId: string | null;
  dealName: string;
  dealValueUsd: number;
  dealStage?: 'Commit' | 'Best case' | 'Pipeline';
  biggestGap?: string;
  targetCloseQuarter: string;
  ownerName: string;
  letters: Record<MeddpiccLetter, QualificationLetterItem>;
}

export interface CrmWriteBackField {
  id: string;
  stage: 1 | 2;
  hubspotProperty: string;
  label: string;
  value: string;
  ownerType: 'WhyLine-owned' | 'Activity Note';
  ruleKey: WriteBackRuleKey;
  status: 'Pending' | 'Approved & Synced';
  syncedAt?: string;
}

export type WriteBackRuleKey =
  | 'brief_summary'
  | 'stage1_rep_says'
  | 'stage2_buyer_confirmed'
  | 'qualification_letters'
  | 'next_steps_activity';

export interface AccountRecord {
  id: string;
  name: string;
  domain: string;
  industry: string;
  region: string;
  hqCity: string;
  employeeBand: string;
  hubspotCompanyId: string;
  hubspotDealId: string | null;
  meetingDate?: string;
  meetingPersona: string;
  timingVerdict: TimingVerdict;
  leaveUntilLabel?: string;
  actByLine: string;
  fitTier: 'High Fit' | 'Strong Fit' | 'Watchlist';
  callFeedback?: 'right_call' | 'not_relevant' | null;
  installedBase: string[];
  installedBaseTiming?: InstalledBaseTiming;
  repIntake?: RepContextIntake;
  vendorMatches: Array<{ vendor: string; matchReason: string; coSellReady: boolean }>;
  /** E23: Cross-vendor matrix scores (Easy win / Possible / No fit) */
  vendorScores?: Record<string, 'Easy win' | 'Possible' | 'No fit'>;
  signals: SignalItem[];
  brief: BriefV12;
  debrief: DebriefRecord;
  recap: RecapAndReplyRecord;
  qualification: QualificationRecord;
  crmFields: CrmWriteBackField[];
  /** Epic E28: Structured buyer-facing 9-slide meeting deck record (linked to brief, preserves seller edits) */
  meetingSlides?: MeetingSlidesDeck;
}

// ============================================================================
// EPIC E28: BUYER-FACING MEETING SLIDES (STRICT SECTION 5 FIREWALL)
// Never holds doNotRaise items, persona coaching, MEDDPICC, deal value, or PII.
// ============================================================================

export type MeetingSlideInitiativeTag = 'Known' | 'Our read';

export interface SellerProofPoint {
  number: string;
  label: string;
}

export interface SellerWayToStart {
  title: string;
  line1: string;
  line2: string;
}

export interface MeetingSlideFactTile {
  number: string;
  line: string;
  source: string;
  date: string;
  sourceUrl?: string;
}

export interface MeetingSlideQuote {
  text: string;
  highlight?: string;
  speakerName: string;
  speakerTitle: string;
  source: string;
  date: string;
  sourceUrl?: string;
}

export interface MeetingSlideEvent {
  date: string;
  text: string;
  highlight?: string;
  source: string;
  sourceUrl?: string;
}

export interface MeetingSlideInitiative {
  text: string;
  tag: MeetingSlideInitiativeTag;
  sourceUrl?: string;
}

export interface MeetingSlideUnderstanding {
  title: string;
  subjectLabel: string;
  objectiveLines: [string, string];
  functionLines: [string, string];
  initiatives: MeetingSlideInitiative[];
  question: string;
  speakerNotes: string;
}

export interface MeetingSlidesThinBriefFlags {
  factTileCount: number;
  noQuoteFallback: boolean;
  slide6AllOurRead: boolean;
  slide7Omitted: boolean;
}

export interface MeetingSlidesFirewallAudit {
  passed: boolean;
  blockedCount: number;
  checksRun: string[];
  notes: string[];
}

export interface MeetingSlidesAnalytics {
  generatedCount: number;
  downloadCount: number;
  lastDownloadedAt?: string;
  editedSlideIds: number[];
  editedFieldCount: number;
}

export interface MeetingSlidesDeck {
  version: number;
  accountId: string;
  generatedAt: string;
  briefGeneratedAt: string;
  generationMode: 'llm_shortened' | 'deterministic';
  includeSlide7: boolean;
  includeInfographics: boolean;
  editedFields: Record<string, boolean>;
  thinBriefFlags: MeetingSlidesThinBriefFlags;
  firewallAudit: MeetingSlidesFirewallAudit;
  analytics: MeetingSlidesAnalytics;
  slides: {
    slide1: {
      sellerCompanyName: string;
      accountName: string;
      title: string;
      subtitle: string;
      contactName: string;
      contactTitle: string;
      presenterName: string;
      presenterTitle: string;
      meetingDate: string;
      location: string;
      speakerNotes: string;
    };
    slide2: {
      title: string;
      steps: [string, string, string, string];
      footnote: string;
      speakerNotes: string;
    };
    slide3: {
      title: string;
      isInsertPlaceholder: boolean;
      proofPoints: SellerProofPoint[];
      speakerNotes: string;
    };
    slide4: {
      title: string;
      factTiles: MeetingSlideFactTile[];
      statedPriority: string;
      statedPriorityHighlight?: string;
      statedPrioritySource: string;
      question: string;
      speakerNotes: string;
    };
    slide5: {
      title: string;
      mode: 'quote_and_events' | 'what_has_changed';
      quote?: MeetingSlideQuote;
      events: MeetingSlideEvent[];
      question: string;
      speakerNotes: string;
    };
    slide6: MeetingSlideUnderstanding;
    slide7: MeetingSlideUnderstanding | null;
    slide8: {
      title: string;
      sellerCompanyName: string;
      step1Highlight: string;
      step1Text: string;
      step2Highlight: string;
      step2Text: string;
      speakerNotes: string;
    };
    slide9: {
      title: string;
      isInsertPlaceholder: boolean;
      options: Array<{ title: string; description: string }>;
      speakerNotes: string;
    };
  };
}

// ============================================================================
// BEHAVIOUR 13 FIREWALL — ISOLATED OUTREACH DOMAIN TYPES
// Never imported by Brief Engine or Qualification Evidence!
// ============================================================================

export type EnrichmentProvider = 'Lusha' | 'Apollo' | 'Other';

export interface OutreachProspect {
  id: string;
  /** Reference ID only — never joined into Brief evidence */
  accountId: string;
  fullName: string;
  title: string;
  decisionMakerRank: 'Primary Decision Maker' | 'Economic Buyer' | 'Technical Evaluator' | 'Champion';
  source: 'People Discovery' | 'WhyLine People Finder' | 'Exa People Finder' | 'Manual';
  publicProfileUrl: string;
  publicSnippet: string;
  checkStillInRole?: boolean;
  pulledDate: string;
  provider: EnrichmentProvider;
  maskedEmail: string;
  revealedEmail: string;
  maskedPhone: string;
  revealedPhone: string;
  isRevealed: boolean;
  revealCostUsd: number;
}

export interface CreditLedgerEntry {
  id: string;
  prospectId: string;
  prospectName: string;
  accountName: string;
  provider: EnrichmentProvider;
  costUsd: number;
  revealedAt: string;
}

// ============================================================================
// SELLER SETUP & WORKSPACE CONFIG
// ============================================================================

export interface SellerWin {
  id: string;
  customer: string;
  outcome: string;
  permission: 'Public' | 'Named in meeting' | 'Anonymised';
}

export interface UploadedAccountItem {
  name: string;
  domain: string;
  industry?: string;
  region?: string;
}

export interface SellerProfile {
  companyName: string;
  website: string;
  /** Epic E28: Seller deck branding & reusable slides (Set up Step 1) */
  companyLogoDataUrl?: string;
  companyLogoFileName?: string;
  brandPrimaryColor?: string;
  brandAccentColor?: string;
  presenterName?: string;
  presenterTitle?: string;
  whyUsProofPoints?: SellerProofPoint[];
  waysToStartOptions?: SellerWayToStart[];
  /** Auto-extracted company overview & product portfolio pulled directly from website */
  websiteSummary?: string;
  websiteEnrichedAt?: string;
  /** True once user completes or saves initial setup (routes first-time logins to Setup first) */
  setupCompleted?: boolean;
  /** Enables Sales Manager-only Team & Pipeline view (hidden from individual reps) */
  isSalesManager?: boolean;
  servicesProvided: string;
  additionalServices: string;
  productSpec: string;
  competitors: string[];
  whyCustomersPickUs: string[];
  wins: SellerWin[];
  icpIndustries: string[];
  icpRegions: string[];
  icpSizes: string[];
  icpRoles: string[];
  salesCycle: string;
  goToMarket: 'Direct' | 'Partners' | 'Direct + Partners';
  framework: FrameworkKey;
  customFrameworkName?: string;
  customFrameworkCriteria?: Array<{ code: string; name: string; definition: string }>;
  salesProcesses?: Record<
    'new_business' | 'add_on' | 'renewal',
    { stages: string; exitCriteria: string; approver: string }
  >;
  skipAccountListForAiDiscovery?: boolean;
  uploadedAccountList?: UploadedAccountItem[];
  hubspotConnected: boolean;
  hubspotPortalName: string;
  peopleFinderEnabled: boolean;
  contactEnrichmentEnabled: boolean;
  enrichmentProvider: EnrichmentProvider;
  enrichmentUnitCostUsd: number;
  writeBackRules: Record<WriteBackRuleKey, WriteBackMode>;
}
