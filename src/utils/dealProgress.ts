import { AccountRecord, MeddpiccLetter } from '../types/whyline';
import { isCrmFieldPlaceholder } from './crmFields';
import { extractScheduledMeetingDate } from '../services/dealIntelligence/briefBuilder';

export type DealStageNumber = 1 | 2 | 3 | 4;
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
export function computeDealProgress(account: AccountRecord): DealProgress {
  const briefReady = Boolean(
    account.brief?.sixtySecondCard?.whyNow &&
      (account.brief.sourceCount > 0 || account.signals.length > 0)
  );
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
      stage: 2,
      subTab: 'debrief',
      subHint: 'Capture 60-sec voice note or handwritten notes',
    };
  } else if (!replyVerified) {
    nextAction = {
      label: 'Read Buyer Reply',
      stage: 2,
      subTab: 'reply',
      subHint: 'Verify buyer reply point by point',
    };
  } else if (confirmedLettersCount < 4) {
    nextAction = {
      label: 'Review Wheel',
      stage: 3,
      subHint: `${confirmedLettersCount}/8 letters verified — review missing proof`,
    };
  } else if (crmPendingCount > 0) {
    nextAction = {
      label: `Approve ${crmPendingCount} CRM Field${crmPendingCount === 1 ? '' : 's'}`,
      stage: 4,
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

  const stage2Status: DealStageStatus =
    debriefDone && replyVerified
      ? 'done'
      : debriefDone || Boolean(scheduledMeetingDate)
        ? 'attention'
        : 'idle';

  const stage3Status: DealStageStatus =
    confirmedLettersCount >= 4
      ? 'done'
      : replyVerified || confirmedLettersCount > 0
        ? 'attention'
        : 'idle';

  const stage4Status: DealStageStatus = crmSynced
    ? 'done'
    : crmPendingCount > 0
      ? 'attention'
      : 'idle';

  const stageStates: Record<DealStageNumber, DealStageStatus> = {
    1: stage1Status,
    2: stage2Status,
    3: stage3Status,
    4: stage4Status,
  };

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
      label: 'After the meeting',
      short: 'Debrief',
      status: stage2Status,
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
      stage: 3,
      label: 'Qualification',
      short: 'Wheel',
      status: stage3Status,
      badge: `${confirmedLettersCount}/${totalLettersCount} letters`,
      detail:
        confirmedLettersCount >= 4
          ? 'Evidence backing core deal letters'
          : 'Click letters to confirm buyer proof',
    },
    {
      stage: 4,
      label: 'Sync CRM',
      short: 'CRM',
      status: stage4Status,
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
