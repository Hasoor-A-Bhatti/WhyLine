import { AccountRecord, MeddpiccLetter } from '../types/whyline';
import { isCrmFieldPlaceholder } from './crmFields';
import { extractScheduledMeetingDate } from '../services/dealIntelligence/briefBuilder';

export type DealStageNumber = 1 | 2 | 3 | 4 | 5;
export type DealStageStatus = 'done' | 'attention' | 'idle';

export interface DealStageInfo {
  stage: DealStageNumber;
  label: string;
  short: string;
  status: DealStageStatus;
  badge: string;
  detail: string;
}

export interface DealNextAction {
  label: string;
  stage: DealStageNumber;
  subTab?: 'debrief' | 'recap' | 'reply';
  subHint: string;
}

export interface DealProgress {
  briefReady: boolean;
  slidesReady: boolean;
  debriefDone: boolean;
  recapReady: boolean;
  replyVerified: boolean;
  confirmedLettersCount: number;
  totalLettersCount: number;
  crmPendingCount: number;
  crmSynced: boolean;
  nextAction: DealNextAction;
  stageStates: Record<DealStageNumber, DealStageStatus>;
  stages: DealStageInfo[];
}

const MEDDPICC_KEYS: MeddpiccLetter[] = ['M', 'E', 'D1', 'D2', 'P', 'I', 'C1', 'C2'];

/**
 * Computes real per-account deal stage completion from underlying evidence.
 * Strictly non-positional and Behaviour 8 compliant (NEVER a single % health score).
 */
export const COMMIT_REQUIRED_LETTERS = ['M', 'E', 'I', 'C1'] as const;
export type CommitRequiredLetter = (typeof COMMIT_REQUIRED_LETTERS)[number];

export const COMMIT_CRITERION_LABELS: Record<CommitRequiredLetter, string> = {
  M: 'Metrics',
  E: 'Economic Buyer',
  I: 'Identify Pain',
  C1: 'Champion',
};

/**
 * Single source of truth for Evidence-Backed Commit readiness shared by
 * AE Qualification and Sales Leader views (eliminates AE vs Leader drift).
 */
export function evaluateCommitReadiness(account: AccountRecord): {
  isCommitBacked: boolean;
  missingLetters: CommitRequiredLetter[];
  missingLabels: string[];
  confirmedCount: number;
} {
  const letters = account.qualification.letters;
  const isConfirmed = (status?: string) => status === 'Confirmed';
  const missingLetters = COMMIT_REQUIRED_LETTERS.filter(
    (k) => !isConfirmed(letters[k]?.status)
  );
  const confirmedCount = Object.values(letters).filter((l) => isConfirmed(l?.status)).length;
  return {
    isCommitBacked: missingLetters.length === 0,
    missingLetters,
    missingLabels: missingLetters.map((k) => COMMIT_CRITERION_LABELS[k]),
    confirmedCount,
  };
}

export function computeDealProgress(account: AccountRecord): DealProgress {
  const briefReady = Boolean(
    account.brief?.sixtySecondCard?.whyNow &&
      (account.brief.sourceCount > 0 || account.signals.length > 0)
  );
  const slidesReady = Boolean(account.meetingSlides?.slides?.slide1);
  const debriefDone = Boolean(account.debrief?.transcript && account.debrief.transcript.trim().length > 0);
  const recapReady = Boolean(account.recap?.points && account.recap.points.length > 0);
  const replyVerified = Boolean(account.recap?.parsedPoints && account.recap.parsedPoints.length > 0);

  const letters = account.qualification?.letters;
  const confirmedLettersCount = letters
    ? MEDDPICC_KEYS.filter((k) => letters[k]?.status === 'Confirmed').length
    : 0;
  const totalLettersCount = MEDDPICC_KEYS.length;

  const crmFields = account.crmFields || [];
  const populatedCrmFields = crmFields.filter((f) => !isCrmFieldPlaceholder(f.value));
  const crmPendingCount = populatedCrmFields.filter((f) => f.status === 'Pending').length;
  const crmSynced = populatedCrmFields.length > 0 && crmPendingCount === 0;

  const scheduledMeetingDate = extractScheduledMeetingDate(account.meetingDate);

  // Smart next step for a salesperson
  let nextAction: DealNextAction;
  if (!briefReady) {
    nextAction = {
      label: 'Open Brief',
      stage: 1,
      subHint: 'Generate v12 pre-call brief from public sources',
    };
  } else if (!debriefDone && scheduledMeetingDate) {
    nextAction = {
      label: 'Open Brief',
      stage: 1,
      subHint: `Prep 60-sec card for ${scheduledMeetingDate}`,
    };
  } else if (!debriefDone) {
    nextAction = {
      label: 'Record Debrief',
      stage: 3,
      subTab: 'debrief',
      subHint: 'Capture 60-sec voice note or handwritten notes',
    };
  } else if (!replyVerified) {
    nextAction = {
      label: 'Read Buyer Reply',
      stage: 3,
      subTab: 'reply',
      subHint: 'Verify buyer reply point by point',
    };
  } else if (confirmedLettersCount < 4) {
    nextAction = {
      label: 'Review Wheel',
      stage: 4,
      subHint: `${confirmedLettersCount}/8 letters verified — review missing proof`,
    };
  } else if (crmPendingCount > 0) {
    nextAction = {
      label: `Approve ${crmPendingCount} CRM Field${crmPendingCount === 1 ? '' : 's'}`,
      stage: 5,
      subHint: 'Review and sync verified fields to your CRM',
    };
  } else {
    nextAction = {
      label: 'View Deal',
      stage: 1,
      subHint: 'Brief, debrief, qualification & CRM all synced',
    };
  }

  const stage1Status: DealStageStatus = briefReady ? 'done' : 'attention';

  // Stage 2 (Meeting Slides) is optional per Spec 18 — never blocks moving to After Meeting
  const stage2Status: DealStageStatus = slidesReady ? 'done' : 'idle';

  const stage3Status: DealStageStatus =
    debriefDone && replyVerified
      ? 'done'
      : debriefDone || Boolean(scheduledMeetingDate)
        ? 'attention'
        : 'idle';

  const stage4Status: DealStageStatus =
    confirmedLettersCount >= 4
      ? 'done'
      : replyVerified || confirmedLettersCount > 0
        ? 'attention'
        : 'idle';

  const stage5Status: DealStageStatus = crmSynced
    ? 'done'
    : crmPendingCount > 0
      ? 'attention'
      : 'idle';

  const stageStates: Record<DealStageNumber, DealStageStatus> = {
    1: stage1Status,
    2: stage2Status,
    3: stage3Status,
    4: stage4Status,
    5: stage5Status,
  };

  const activeSlideCount = account.meetingSlides
    ? account.meetingSlides.includeSlide7 && account.meetingSlides.slides.slide7
      ? 9
      : 8
    : 0;

  const stages: DealStageInfo[] = [
    {
      stage: 1,
      label: 'Brief v12',
      short: 'Brief',
      status: stage1Status,
      badge: briefReady ? `${account.brief.sourceCount} src` : 'Needs brief',
      detail: briefReady ? '60-sec card & 10 sections ready' : 'Run public signal research',
    },
    {
      stage: 2,
      label: 'Meeting Slides',
      short: 'Slides',
      status: stage2Status,
      badge: slidesReady ? `${activeSlideCount} slides` : 'Optional',
      detail: slidesReady
        ? 'Buyer-safe PowerPoint deck ready to preview & download'
        : 'Optional 1-click buyer deck from this brief',
    },
    {
      stage: 3,
      label: 'After the meeting',
      short: 'Debrief',
      status: stage3Status,
      badge:
        debriefDone && replyVerified
          ? 'Verified'
          : debriefDone
            ? 'Reply waiting'
            : recapReady
              ? 'Debrief due'
              : 'Not started',
      detail:
        debriefDone && replyVerified
          ? 'Debrief captured & buyer reply parsed'
          : debriefDone
            ? 'Debrief saved — paste buyer reply'
            : 'Record voice note, photo, or transcript',
    },
    {
      stage: 4,
      label: 'Qualification',
      short: 'Wheel',
      status: stage4Status,
      badge: `${confirmedLettersCount}/${totalLettersCount} letters`,
      detail:
        confirmedLettersCount >= 4
          ? 'Evidence backing core deal letters'
          : 'Click letters to confirm buyer proof',
    },
    {
      stage: 5,
      label: 'Sync CRM',
      short: 'CRM',
      status: stage5Status,
      badge: crmSynced
        ? 'Synced'
        : crmPendingCount > 0
          ? `${crmPendingCount} pending`
          : 'No fields',
      detail: crmSynced
        ? 'All whyline_* fields synced cleanly'
        : crmPendingCount > 0
          ? `${crmPendingCount} field${crmPendingCount === 1 ? '' : 's'} waiting for approval`
          : 'No write-back fields queued',
    },
  ];

  return {
    briefReady,
    slidesReady,
    debriefDone,
    recapReady,
    replyVerified,
    confirmedLettersCount,
    totalLettersCount,
    crmPendingCount,
    crmSynced,
    nextAction,
    stageStates,
    stages,
  };
}

// ---------------------------------------------------------------------------
// Debrief status (shared by Accounts and Team views so their counts always agree)
// ---------------------------------------------------------------------------

export type DebriefStatus = 'Captured' | 'Overdue debrief' | 'Upcoming' | 'Not due';


const MONTH_INDEX_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const PLACEHOLDER_MEETING_DATE_RE = /^this week\s*[·,\-–]\s*11:00\s*gst$/i;

export function classifyScheduledMeeting(meetingDate?: string): 'past' | 'future' | 'none' {
  const raw = String(meetingDate || '').trim();
  if (!raw) return 'none';

  const cleaned = raw
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'none';
  if (PLACEHOLDER_MEETING_DATE_RE.test(cleaned) || PLACEHOLDER_MEETING_DATE_RE.test(raw)) {
    return 'none';
  }

  const hasIsoDate = /\b\d{4}-\d{1,2}-\d{1,2}\b/.test(cleaned);
  const hasSlashDate = /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/.test(cleaned);
  const hasMonthDay =
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\b/i.test(
      cleaned
    ) ||
    /\b\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(
      cleaned
    );
  const hasClockTime =
    /\b\d{1,2}:\d{2}\b/.test(cleaned) || /\b\d{1,2}\s*(?:am|pm)\b/i.test(cleaned);
  const hasDayWord =
    /\b(?:yesterday|today|tomorrow|(?:last|next|this)\s+(?:week|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?)\b/i.test(
      cleaned
    );
  const hasExplicitPastWord =
    /\b(?:yesterday|last\s+(?:week|month|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|held|completed|past|ago)\b/i.test(
      cleaned
    );

  // Non-date goal strings (e.g. "First discovery & pain validation") are not scheduled meetings
  if (
    !hasIsoDate &&
    !hasSlashDate &&
    !hasMonthDay &&
    !hasClockTime &&
    !hasDayWord &&
    !hasExplicitPastWord
  ) {
    return 'none';
  }

  if (hasExplicitPastWord) {
    return 'past';
  }

  const isExplicitFutureWord =
    /\b(?:next\s+(?:week|month|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)|tomorrow|upcoming|tbd)\b/i.test(
      cleaned
    );
  if (isExplicitFutureWord) {
    return 'future';
  }

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  let hours: number | null = null;
  let minutes = 0;
  const hmMatch = cleaned.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
  if (hmMatch) {
    let h = Number(hmMatch[1]);
    const m = Number(hmMatch[2]);
    const meridiem = hmMatch[3]?.toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      hours = h;
      minutes = m;
    }
  } else {
    const ampmMatch = cleaned.match(/\b(\d{1,2})\s*(am|pm)\b/i);
    if (ampmMatch) {
      let h = Number(ampmMatch[1]);
      const meridiem = ampmMatch[2].toLowerCase();
      if (meridiem === 'pm' && h < 12) h += 12;
      if (meridiem === 'am' && h === 12) h = 0;
      if (h >= 0 && h <= 23) {
        hours = h;
        minutes = 0;
      }
    }
  }

  let parsedDate: Date | null = null;
  const isoMatch = cleaned.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (isoMatch) {
    parsedDate = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  } else {
    const dmyMonthMatch = cleaned.match(
      /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?\b/i
    );
    const mdyMonthMatch = cleaned.match(
      /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/i
    );
    if (dmyMonthMatch) {
      const day = Number(dmyMonthMatch[1]);
      const month = MONTH_INDEX_MAP[dmyMonthMatch[2].toLowerCase()];
      const year = dmyMonthMatch[3] ? Number(dmyMonthMatch[3]) : now.getFullYear();
      if (month !== undefined && day >= 1 && day <= 31) {
        parsedDate = new Date(year, month, day);
      }
    } else if (mdyMonthMatch) {
      const month = MONTH_INDEX_MAP[mdyMonthMatch[1].toLowerCase()];
      const day = Number(mdyMonthMatch[2]);
      const year = mdyMonthMatch[3] ? Number(mdyMonthMatch[3]) : now.getFullYear();
      if (month !== undefined && day >= 1 && day <= 31) {
        parsedDate = new Date(year, month, day);
      }
    } else if (/\btoday\b/i.test(cleaned)) {
      parsedDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    }
  }

  if (parsedDate && !Number.isNaN(parsedDate.getTime())) {
    const dateDayStart = parsedDate.getTime();
    if (dateDayStart < startOfToday) return 'past';
    if (dateDayStart > startOfToday) return 'future';
    if (hours !== null) {
      const scheduledMs = new Date(
        parsedDate.getFullYear(),
        parsedDate.getMonth(),
        parsedDate.getDate(),
        hours,
        minutes
      ).getTime();
      return scheduledMs < now.getTime() ? 'past' : 'future';
    }
    return 'future';
  }

  return 'future';
}

export function getDebriefStatus(acc: AccountRecord): DebriefStatus {
  const hasDebrief = Boolean(
    acc.debrief?.transcript && acc.debrief.transcript.trim().length > 0
  );
  if (hasDebrief) return 'Captured';

  if (acc.timingVerdict === 'Leave until') return 'Not due';

  const meetingTemporal = classifyScheduledMeeting(acc.meetingDate);
  const isExplicitCommit = acc.qualification.dealStage === 'Commit';

  if (meetingTemporal === 'past' || isExplicitCommit) {
    return 'Overdue debrief';
  }

  if (meetingTemporal === 'future') {
    return 'Upcoming';
  }

  return 'Not due';
}
