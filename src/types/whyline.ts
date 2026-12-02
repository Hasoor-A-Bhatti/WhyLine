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
  likelyProblem: string;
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

/**
 * Brief v12 Record — PUBLIC PRIMARY SOURCES ONLY.
 * Behaviour 13: Never references OutreachProspect or ContactEnrichment types.
 */
export interface BriefV12 {
  accountId: string;
  generatedAt: string;
  rechecked24h?: boolean;
  sourceCount: number;
  liveExaEnriched: boolean;
  /** Entity disambiguation — prevents confusing GCC holding group subsidiaries */
  companyCheck?: {
    matchedEntity: string;
    parentGroup?: string;
    excludedNamesakes?: string[];
  };
  /** 3-row Strategy-to-Question Mapping ("How the mapping works") */
  mappingRows?: MappingRow[];
  /** What they could choose instead */
  alternatives?: AlternativeOption[];
  /** Anti-hallucination honesty list */
  searchedNotFound?: string[];
  /** E6: Highlighted insight that beats a one-prompt AI brief */
  factYouCouldNotHaveKnown?: {
    text: string;
    sourceName: string;
    sourceType: SourceType;
    sourceUrl?: string;
  };
  /** E6: Clear exit goal for the meeting */
  youLeaveWith?: string;
  /** E20: Meeting Bridge — Open with -> 3 questions in order -> Close */
  meetingBridge?: {
    openWith: string;
    questions: string[];
    closeWith: string;
  };
  /** E2: Skipped intake questions flagged transparently as gaps */
  intakeGaps?: string[];
  /** Light view (60-second card) */
  sixtySecondCard: {
    whyNow: string;
    whyNowLabel: ClaimLabel;
    whyNowSource: string;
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
  };
  /** Full view: 10 v12 sections */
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
  source: 'Exa People Finder' | 'Manual';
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

export interface SellerProfile {
  companyName: string;
  website: string;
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
  hubspotConnected: boolean;
  hubspotPortalName: string;
  peopleFinderEnabled: boolean;
  contactEnrichmentEnabled: boolean;
  enrichmentProvider: EnrichmentProvider;
  enrichmentUnitCostUsd: number;
  writeBackRules: Record<WriteBackRuleKey, WriteBackMode>;
}
