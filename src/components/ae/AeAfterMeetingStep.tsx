import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  ImagePlus,
  Languages,
  ListChecks,
  Loader2,
  Mail,
  MessageCircle,
  Mic,
  MicOff,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  Video,
  Volume2,
} from 'lucide-react';
import {
  AccountRecord,
  DebriefRecord,
  ReplyPointAssessment,
  SellerProfile,
} from '../../types/whyline';
import { SAMPLE_BUYER_REPLY_ALMIZAN } from '../../data/seedData';
import { StatusPill } from '../shared/UiPrimitives';
import { formatQualificationStrip, upsertCrmField } from '../../utils/crmFields';
import {
  ApiConnectionsConfig,
  generateBilingualRecap,
  hasLiveLlm,
  hasLiveStt,
  parseBuyerReplyLive,
  transcribeAndExtractDebrief,
} from '../../services/liveApiClient';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode file.'));
    reader.readAsDataURL(blob);
  });
}

interface AeAfterMeetingStepProps {
  account: AccountRecord;
  sellerProfile: SellerProfile;
  connections: ApiConnectionsConfig;
  initialSubTab?: 'debrief' | 'recap' | 'reply';
  onSubTabChange?: (tab: 'debrief' | 'recap' | 'reply') => void;
  onUpdateAccount: (updater: (acc: AccountRecord) => AccountRecord) => void;
  onNextStep: () => void;
}

/**
 * AE / BD Step 3: After the Meeting
 * ----------------------------------------------------------------------
 * Behaviour 3: Voice note is GCC default; "Record with consent" keeps Record button disabled until consent box ticked.
 * Behaviour 4: WhyLine NEVER sends. Opens in Gmail / Outlook / WhatsApp; buyer reply pasted/forwarded.
 * Behaviour 5: Arabic generated from English + glossary + back-translation check + RTL layout + native speaker review flag.
 * Behaviour 6: Buyer correction drops a letter back to Buyer stated; only seller click moves status.
 */
export function AeAfterMeetingStep({
  account,
  sellerProfile,
  connections,
  initialSubTab,
  onSubTabChange,
  onUpdateAccount,
  onNextStep,
}: AeAfterMeetingStepProps) {
  const [subTab, setSubTab] = useState<'debrief' | 'recap' | 'reply'>(initialSubTab || 'debrief');
  const changeSubTab = (next: 'debrief' | 'recap' | 'reply') => {
    setSubTab(next);
    onSubTabChange?.(next);
  };
  const [captureMode, setCaptureMode] = useState<DebriefRecord['mode']>(
    account.debrief.mode || 'voice_note'
  );
  const [consentChecked, setConsentChecked] = useState(account.debrief.consentGiven);
  const [remoteTool, setRemoteTool] = useState(account.debrief.remoteTool || 'Teams');
  const [remotePaste, setRemotePaste] = useState('');
  const [photoName, setPhotoName] = useState(account.debrief.photoFileName || '');
  const [replyShotName, setReplyShotName] = useState('');
  const [replyShotBase64, setReplyShotBase64] = useState<string | null>(null);
  const [replyShotMimeType, setReplyShotMimeType] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [processingDebrief, setProcessingDebrief] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [micMessage, setMicMessage] = useState<string | null>(null);
  const [debriefModeBadge, setDebriefModeBadge] = useState<'live' | 'fallback' | null>(null);
  const [recapLang, setRecapLang] = useState<'en' | 'ar'>('en');
  const [showBackTranslation, setShowBackTranslation] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState<boolean>(
    () => (account.debrief.transcript?.length || 0) <= 220
  );
  const [auditPointsOpen, setAuditPointsOpen] = useState<boolean>(
    () => (account.debrief.tookItems?.length || 0) <= 3
  );
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [regeneratingRecap, setRegeneratingRecap] = useState(false);
  const [recapStatusNote, setRecapStatusNote] = useState<string | null>(null);
  const [recapModeBadge, setRecapModeBadge] = useState<'live' | 'fallback' | null>(null);
  const [replyInput, setReplyInput] = useState(account.recap.buyerReplyRaw || '');
  const [parsingReply, setParsingReply] = useState(false);
  const [replyParseNote, setReplyParseNote] = useState<string | null>(null);
  const [replyModeBadge, setReplyModeBadge] = useState<'live' | 'fallback' | null>(null);
  const [appliedBanner, setAppliedBanner] = useState<string | null>(null);
  const [appliedPointIds, setAppliedPointIds] = useState<Record<string, boolean>>({});
  const [ladderOpen, setLadderOpen] = useState(false);
  const [spokenConsentNoticeActive, setSpokenConsentNoticeActive] = useState<boolean>(
    Boolean(account.debrief.consentAudit?.spokenNoticePlayed)
  );

  const timerRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const consentAuditRef = useRef<DebriefRecord['consentAudit']>(account.debrief.consentAudit);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Cleanup active mic tracks & recording timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        try {
          if (recorder.state !== 'inactive') {
            recorder.onstop = null;
            recorder.stop();
          }
        } catch {
          // ignore
        }
        recorder.stream.getTracks().forEach((t) => t.stop());
        mediaRecorderRef.current = null;
      }
    };
  }, []);

  const canRecord = captureMode === 'voice_note' || consentChecked;
  const sttLive = hasLiveStt(connections);
  const llmLive = hasLiveLlm(connections);

  const startRecording = async () => {
    if (!canRecord) return;
    setMicMessage(null);
    setDebriefModeBadge(null);
    setRecordSeconds(0);
    setIsRecording(true);
    audioChunksRef.current = [];

    // E8: Spoken Consent Notice & Audit Metadata when recording with consent
    if (captureMode === 'consent_recording' && consentChecked) {
      try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const notice = new SpeechSynthesisUtterance(
            'WhyLine recording started with participant consent.'
          );
          notice.lang = 'en-US';
          notice.rate = 1.0;
          window.speechSynthesis.speak(notice);
        }
      } catch {
        // Safely continue if browser speechSynthesis is unavailable
      }
      const auditRecord = {
        tickedAt: new Date().toLocaleString(),
        attendees: account.meetingPersona,
        spokenNoticePlayed: true,
      };
      consentAuditRef.current = auditRecord;
      setSpokenConsentNoticeActive(true);
      onUpdateAccount((acc) => ({
        ...acc,
        debrief: {
          ...acc.debrief,
          consentGiven: true,
          consentAudit: auditRecord,
        },
      }));
    }

    timerRef.current = window.setInterval(() => {
      setRecordSeconds((s) => s + 1);
    }, 1000);

    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };
        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setMicMessage(
          sttLive
            ? 'Live microphone active — capturing audio for real Gulf Arabic / mixed AR-EN transcription.'
            : 'Live microphone active — speak naturally in Gulf Arabic, English, or mixed AR/EN.'
        );
      } else {
        setMicMessage('Simulated voice-note timer running (browser mic unavailable in this context).');
      }
    } catch {
      setMicMessage('Mic permission not granted — running simulated Gulf AR/EN voice debrief capture.');
    }
  };

  const commitDebriefAndSyncCrm = (
    mode: DebriefRecord['mode'],
    transcript: string,
    durationSec: number,
    extra?: Partial<DebriefRecord>
  ) => {
    const summaryText = `(${mode.replace('_', ' ')}) ${transcript.slice(0, 150)}${transcript.length > 150 ? '…' : ''}`;
    onUpdateAccount((acc) => {
      const nextStructuredSummary =
        extra?.structuredSummary &&
        (extra.structuredSummary.buyerPriorities.length > 0 ||
          extra.structuredSummary.confirmedPains.length > 0 ||
          extra.structuredSummary.commitments.length > 0)
          ? extra.structuredSummary
          : acc.debrief.structuredSummary.buyerPriorities.length > 0
            ? acc.debrief.structuredSummary
            : {
                buyerPriorities: [
                  'Automate regional cloud compliance evidence without data egress.',
                  'Secure executive sponsor sign-off for scoped 90-day pilot.',
                ],
                confirmedPains: ['Manual audit reporting bottleneck slowing cloud rollout.'],
                objectionsRaised: ['InfoSec residency checklist required before read-only onboarding.'],
                commitments: ['Send bilingual recap today and confirm priorities in writing.'],
                openRisks: ['Procurement paper process duration still unknown.'],
              };

      let updatedCrm = upsertCrmField(acc.crmFields, acc.id, 'stage1_rep_says', summaryText);
      if (nextStructuredSummary.commitments.length > 0) {
        updatedCrm = upsertCrmField(
          updatedCrm,
          acc.id,
          'next_steps_activity',
          nextStructuredSummary.commitments.join(' · ')
        );
      }

      return {
        ...acc,
        debrief: {
          ...acc.debrief,
          mode,
          consentGiven: consentChecked,
          recordedAt: new Date().toLocaleString(),
          durationSec,
          languageDetected: extra?.languageDetected || acc.debrief.languageDetected || 'Gulf Arabic + English (Mixed)',
          transcript,
          ...extra,
          structuredSummary: nextStructuredSummary,
        },
        crmFields: updatedCrm,
      };
    });
  };

  const runLiveDebriefExtraction = async (params: {
    mode: DebriefRecord['mode'];
    durationSec: number;
    audioBase64?: string;
    audioMimeType?: string;
    photoBase64?: string;
    photoMimeType?: string;
    rawText?: string;
    extraRecord?: Partial<DebriefRecord>;
    fallbackTranscript: string;
  }) => {
    setProcessingDebrief(true);
    setDebriefModeBadge(null);
    try {
      const res = await transcribeAndExtractDebrief(connections, {
        account,
        mode: params.mode,
        audioBase64: params.audioBase64,
        audioMimeType: params.audioMimeType,
        photoBase64: params.photoBase64,
        photoMimeType: params.photoMimeType,
        rawText: params.rawText,
      });

      const finalTranscript = res?.transcript?.trim() || params.fallbackTranscript;
      commitDebriefAndSyncCrm(params.mode, finalTranscript, params.durationSec, {
        ...params.extraRecord,
        languageDetected: res?.languageDetected || 'Gulf Arabic + English (Mixed)',
        tookItems: res?.tookItems && res.tookItems.length > 0 ? res.tookItems : account.debrief.tookItems,
        structuredSummary: res?.structuredSummary,
      });
      setDebriefModeBadge(res?.mode === 'live' ? 'live' : 'fallback');
      setMicMessage(res?.note || 'Debrief extracted and queued for HubSpot Stage 1.');
    } catch (err) {
      commitDebriefAndSyncCrm(params.mode, params.fallbackTranscript, params.durationSec, params.extraRecord);
      setDebriefModeBadge('fallback');
      setMicMessage(
        err instanceof Error
          ? `${err.message} — saved debrief locally.`
          : 'Debrief captured locally and synced to HubSpot Stage 1.'
      );
    } finally {
      setProcessingDebrief(false);
    }
  };

  const stopRecording = async () => {
    const capturedSeconds = Math.max(recordSeconds, 1);
    setIsRecording(false);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    let audioBase64: string | undefined;
    let audioMimeType: string | undefined;

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        try {
          recorder.stop();
        } catch {
          resolve();
        }
      });
      recorder.stream.getTracks().forEach((t) => t.stop());

      if (audioChunksRef.current.length > 0) {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mime });
        if (blob.size > 0) {
          try {
            audioBase64 = await blobToBase64(blob);
            audioMimeType = mime;
          } catch {
            // fallback below
          }
        }
      }
    }

    const fallbackTranscript =
      account.debrief.transcript ||
      `الاجتماع مع ${account.meetingPersona} في ${account.name} كان ممتاز. أكدوا إن أهم أولوية حالياً هي أتمتة أدلة الامتثال السحابي داخل المنطقة بدون خروج البيانات، والـ timeline المستهدف قبل نهاية الربع. اتفقنا نرسل ملخص واضح بالإنجليزي والعربي لتأكيد النقاط قبل اجتماع الـ CFO.`;

    await runLiveDebriefExtraction({
      mode: captureMode,
      durationSec: Math.max(capturedSeconds, 12),
      audioBase64,
      audioMimeType,
      extraRecord:
        captureMode === 'consent_recording' && consentAuditRef.current
          ? { consentAudit: consentAuditRef.current }
          : undefined,
      fallbackTranscript,
    });
  };

  const handleRegenerateRecap = async () => {
    setRegeneratingRecap(true);
    setRecapStatusNote(null);
    setRecapModeBadge(null);
    try {
      const res = await generateBilingualRecap(connections, {
        account,
        sellerProfile,
      });
      if (res?.recap) {
        onUpdateAccount((acc) => ({
          ...acc,
          recap: {
            ...acc.recap,
            subjectEn: res.recap.subjectEn || acc.recap.subjectEn,
            subjectAr: res.recap.subjectAr || acc.recap.subjectAr,
            greetingEn: res.recap.greetingEn || acc.recap.greetingEn,
            greetingAr: res.recap.greetingAr || acc.recap.greetingAr,
            closingEn: res.recap.closingEn || acc.recap.closingEn,
            closingAr: res.recap.closingAr || acc.recap.closingAr,
            points: res.recap.points && res.recap.points.length > 0 ? res.recap.points : acc.recap.points,
            nativeSpeakerReviewed: false,
          },
        }));
      }
      setRecapModeBadge(res?.mode === 'live' ? 'live' : 'fallback');
      setRecapStatusNote(res?.note || 'Regenerated EN & AR recap with glossary & back-translation check.');
    } catch (err) {
      setRecapModeBadge('fallback');
      setRecapStatusNote(err instanceof Error ? err.message : 'Unable to regenerate bilingual recap.');
    } finally {
      setRegeneratingRecap(false);
    }
  };

  const buildFullRecapText = (lang: 'en' | 'ar') => {
    const r = account.recap;
    const greeting = lang === 'en' ? r.greetingEn : r.greetingAr;
    const closing = lang === 'en' ? r.closingEn : r.closingAr;
    const bullets = r.points.map((pt, i) => `${i + 1}. ${lang === 'en' ? pt.english : pt.arabic}`).join('\n');
    return `${greeting}\n\n${bullets}\n\n${closing}`;
  };

  const handleCopyRecap = async () => {
    const text = buildFullRecapText(recapLang);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard restriction
    }
    setCopiedNotice(true);
    setTimeout(() => setCopiedNotice(false), 2000);
  };

  const recapSubject = recapLang === 'en' ? account.recap.subjectEn : account.recap.subjectAr;
  const recapBody = buildFullRecapText(recapLang);
  const gmailHref = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent(recapSubject)}&body=${encodeURIComponent(recapBody)}`;
  const outlookHref = `mailto:?subject=${encodeURIComponent(recapSubject)}&body=${encodeURIComponent(recapBody)}`;
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`${recapSubject}\n\n${recapBody}`)}`;

  // Dynamically build realistic sample reply tailored to the active account
  const getSampleReplyForAccount = () => {
    if (account.id === 'acc-almizan') return SAMPLE_BUYER_REPLY_ALMIZAN;
    const pts = account.recap.points;
    if (!pts.length) {
      return `Hi,\n\nThanks for the recap on ${account.name}. Confirmed on our core priorities — let's align with InfoSec and schedule our next working session.\n\nBest regards`;
    }
    return [
      `Hi,`,
      ``,
      `Thanks for summarizing our ${account.name} discussion. Point by point:`,
      ...pts.map((p, i) =>
        i === pts.length - 1 && pts.length > 1
          ? `${i + 1}. Small correction on #${i + 1}: let's adjust the validation window to 15 business days so InfoSec can complete sign-off.`
          : `${i + 1}. Confirmed — "${p.english.slice(0, 72)}..." captures our exact priority.`
      ),
      ``,
      `Best regards`,
    ].join('\n');
  };

  // Point-by-point buyer reply parser (Behaviour 6: silence never advances status)
  const parseBuyerReplyLocally = (text: string): ReplyPointAssessment[] => {
    const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    return account.recap.points.map((pt, idx) => {
      const pointNum = idx + 1;
      const existingStatus = account.qualification.letters[pt.letter]?.status || 'Unknown';
      const matchingLine =
        lines.find((l) => new RegExp(`(^|\\s)#?${pointNum}[.):\\s]`).test(l)) || '';

      const lower = matchingLine.toLowerCase();
      const hasCorrection =
        lower.includes('correction') ||
        lower.includes('not $') ||
        lower.includes('instead') ||
        lower.includes('actually') ||
        lower.includes('adjust') ||
        lower.includes('small');
      const hasConfirm =
        lower.includes('confirmed') ||
        lower.includes('agreed') ||
        lower.includes('penciled') ||
        lower.includes('yes') ||
        lower.includes('accurate');

      if (hasCorrection) {
        return {
          recapPointId: pt.id,
          letter: pt.letter,
          recapSummary: pt.english,
          buyerQuote: matchingLine || 'Buyer adjusted scope/number in reply.',
          verdict: 'Correction',
          recommendedStatus: 'Buyer stated',
          rationale: 'Buyer modified a figure or scope — moves this letter back to "Buyer stated" until re-confirmed.',
        };
      }

      if (hasConfirm) {
        return {
          recapPointId: pt.id,
          letter: pt.letter,
          recapSummary: pt.english,
          buyerQuote: matchingLine || 'Explicit written confirmation found in reply.',
          verdict: 'Confirmed',
          recommendedStatus: 'Confirmed',
          rationale: 'Explicit written buyer confirmation against recap point.',
        };
      }

      return {
        recapPointId: pt.id,
        letter: pt.letter,
        recapSummary: pt.english,
        buyerQuote: 'Not addressed in buyer reply (silence never counts).',
        verdict: 'Not mentioned',
        recommendedStatus: existingStatus,
        rationale: `Keeps current status (${existingStatus}) — silence or polite tone never advances qualification.`,
      };
    });
  };

  const handleParseBuyerReply = async (rawText: string) => {
    const text = rawText.trim();
    if (!text && !replyShotBase64) return;

    setParsingReply(true);
    setReplyParseNote(null);
    setReplyModeBadge(null);
    setAppliedPointIds({});
    setAppliedBanner(null);

    try {
      const res = await parseBuyerReplyLive(connections, {
        account,
        replyText: text,
        screenshotBase64: replyShotBase64 || undefined,
        screenshotMimeType: replyShotMimeType || undefined,
      });

      const parsed =
        res?.parsedPoints && res.parsedPoints.length > 0
          ? res.parsedPoints
          : parseBuyerReplyLocally(text);

      onUpdateAccount((acc) => {
        const summaryLine = parsed
          .map((p) => `[${p.letter}: ${p.verdict}] ${p.buyerQuote.slice(0, 80)}`)
          .join(' | ');
        const confirmedQuotes = parsed
          .filter((p) => p.verdict === 'Confirmed')
          .map((p) => p.buyerQuote.slice(0, 90));

        let nextCrm = upsertCrmField(acc.crmFields, acc.id, 'stage2_buyer_confirmed', summaryLine);
        if (confirmedQuotes.length > 0) {
          nextCrm = upsertCrmField(
            nextCrm,
            acc.id,
            'next_steps_activity',
            `Buyer confirmed: ${confirmedQuotes.join(' · ')}`
          );
        }

        return {
          ...acc,
          recap: {
            ...acc.recap,
            buyerReplyRaw: text || (replyShotName ? `[Screenshot uploaded: ${replyShotName}]` : ''),
            buyerReplyDate: new Date().toISOString().slice(0, 10),
            parsedPoints: parsed,
          },
          crmFields: nextCrm,
        };
      });
      setReplyModeBadge(res?.mode === 'live' ? 'live' : 'fallback');
      setReplyParseNote(
        res?.note || 'Evaluated buyer reply point by point (silence never counts as confirmation).'
      );
    } catch (err) {
      const parsed = parseBuyerReplyLocally(text);
      onUpdateAccount((acc) => {
        const summaryLine = parsed
          .map((p) => `[${p.letter}: ${p.verdict}] ${p.buyerQuote.slice(0, 80)}`)
          .join(' | ');
        return {
          ...acc,
          recap: {
            ...acc.recap,
            buyerReplyRaw: text,
            buyerReplyDate: new Date().toISOString().slice(0, 10),
            parsedPoints: parsed,
          },
          crmFields: upsertCrmField(acc.crmFields, acc.id, 'stage2_buyer_confirmed', summaryLine),
        };
      });
      setReplyModeBadge('fallback');
      setReplyParseNote(
        err instanceof Error ? `${err.message} — parsed locally (silence never counts as confirmation).` : 'Parsed with Smart Local parser.'
      );
    } finally {
      setParsingReply(false);
    }
  };

  const handleApplyParsedPoint = (assessment: ReplyPointAssessment) => {
    if (assessment.verdict === 'Not mentioned') {
      setAppliedBanner(`No change applied to Letter ${assessment.letter} — silence never advances qualification.`);
      return;
    }
    const nextStatus =
      assessment.verdict === 'Correction'
        ? 'Buyer stated'
        : assessment.verdict === 'Not a priority'
          ? assessment.recommendedStatus === 'Confirmed'
            ? 'Unknown'
            : assessment.recommendedStatus
          : 'Confirmed';
    onUpdateAccount((acc) => {
      const existing = acc.qualification.letters[assessment.letter];
      const updatedLetters = {
        ...acc.qualification.letters,
        [assessment.letter]: {
          ...existing,
          status: nextStatus,
          evidence: `${assessment.buyerQuote}`,
          evidenceSource: `Buyer written reply (${acc.recap.buyerReplyDate || 'Today'})`,
          lastUpdatedBy: 'Seller click' as const,
          lastUpdatedAt: new Date().toISOString().slice(0, 10),
        },
      };
      return {
        ...acc,
        qualification: {
          ...acc.qualification,
          letters: updatedLetters,
        },
        crmFields: upsertCrmField(
          acc.crmFields,
          acc.id,
          'qualification_letters',
          formatQualificationStrip(updatedLetters)
        ),
      };
    });
    setAppliedPointIds((prev) => ({ ...prev, [assessment.recapPointId]: true }));
    setAppliedBanner(`Seller click applied: Letter ${assessment.letter} moved to "${nextStatus}" in Qualification Wheel.`);
  };

  const handleToggleTookTag = (itemId: string) => {
    onUpdateAccount((acc) => ({
      ...acc,
      debrief: {
        ...acc.debrief,
        tookItems: (acc.debrief.tookItems || []).map((t) =>
          t.id === itemId ? { ...t, tag: t.tag === 'Buyer said' ? 'Still a guess' : 'Buyer said' } : t
        ),
      },
    }));
  };

  const hasDebrief = Boolean(account.debrief.transcript);
  const hasRecap = account.recap.points.length > 0;
  const hasReply = account.recap.parsedPoints.length > 0;

  return (
    <div className="space-y-4">
      {/* Crisp Parchment 3-Tab Segmented Bar — Always ONE crisp row on 430px & real mobile */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-2.5 sm:p-3.5">
        <div className="glass-pill grid grid-cols-3 keep-3-col w-full gap-1 rounded-xl p-1 lg:w-auto">
          {(
            [
              { id: 'debrief', num: 1, label: '1. Capture Debrief', short: '1. Debrief', done: hasDebrief },
              { id: 'recap', num: 2, label: '2. Send Recap', short: '2. Recap', done: hasRecap },
              { id: 'reply', num: 3, label: '3. Buyer Reply', short: '3. Reply', done: hasReply },
            ] as const
          ).map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => changeSubTab(t.id)}
                className={`compact-pill inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[9px] px-2 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                  active
                    ? 'btn-claret'
                    : 'text-[#5c4c47] hover:text-[#1c1013]'
                }`}
              >
                <span
                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-[10px] font-bold ${
                    active
                      ? t.done
                        ? 'bg-[#2f7b55] text-[#fdfaf5] ring-1 ring-[#7fe0ab]/45'
                        : 'bg-white/20 text-[#fdfaf5]'
                      : t.done
                        ? 'bg-[#e7f2ec] text-[#1e5a3d] border border-[#bedbc9]'
                        : 'bg-[#e8e0d3] text-[#6c5b55]'
                  }`}
                >
                  {t.done ? <Check className="h-2.5 w-2.5" /> : t.num}
                </span>
                <span className="mobile-only-view truncate">{t.short}</span>
                <span className="desktop-only-view truncate">{t.label}</span>
              </button>
            );
          })}
        </div>
        <span className="desktop-only-view text-xs font-medium text-[#7c6b65]">
          Stage 2 of 4 · Capture → Recap (EN/AR) → Verify reply
        </span>
      </div>

      {/* SECTION A: MULTI-MODE DEBRIEF */}
      {subTab === 'debrief' && (
      <div className="glass-card animate-glass-in rounded-2xl p-4 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <span className="eyebrow-rule">
              Stage 2 of 4 · After the Meeting
            </span>
            <h2 className="font-display mt-1 text-2xl sm:text-[32px] font-bold leading-tight text-[#1c1013]">
              Meeting Debrief
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
              Record a 60-second voice note, upload notebook photos, or paste a call transcript to structure priorities.
            </p>
          </div>

          <div className="glass-pill flex max-w-full items-center gap-0.5 overflow-x-auto no-scrollbar whitespace-nowrap rounded-xl p-1 lg:shrink-0">
            {(
              [
                ['voice_note', 'Voice note'],
                ['consent_recording', 'Record Call (Consent)'],
                ['photo_notes', 'Notes photo'],
                ['remote_call', 'Remote call'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                disabled={(isRecording || processingDebrief) && captureMode !== m}
                title={isRecording ? 'Stop recording before switching capture mode' : undefined}
                onClick={() => {
                  if (isRecording || processingDebrief) return;
                  setCaptureMode(m);
                }}
                className={`compact-pill shrink-0 whitespace-nowrap rounded-[9px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  captureMode === m ? 'btn-claret' : 'text-[#5c4c47] hover:text-[#1c1013]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Voice-Note & Consent-Gated Recorder Studio Card in Deep Claret Velvet */}
        {(captureMode === 'voice_note' || captureMode === 'consent_recording') && (
          <div className="claret-velvet-hero relative mt-3.5 overflow-hidden rounded-2xl p-4 sm:p-5 text-[#fdfaf5]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-[#2f7b55]/25 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 left-1/4 h-24 w-44 bg-[#dec280]/15 blur-3xl"
            />

            <div className="relative flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="eyebrow-rule !text-[#e8d5c8]">
                  {captureMode === 'voice_note' ? 'GCC Voice-Note Studio' : 'Consent-Gated Studio'}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-[#f3e6df] backdrop-blur-md">
                  AR / EN STT
                </span>
              </div>

              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#6bd49c]/35 bg-[#2f7b55]/35 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#e6f7ee] backdrop-blur-md">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#7fe0ab]" />
                {captureMode === 'consent_recording'
                  ? consentChecked
                    ? 'Consent verified'
                    : 'Consent locked'
                  : 'Private UAE storage'}
              </span>
            </div>

            <p className="relative mt-1.5 text-xs leading-snug text-[#dfd0c8]">
              {captureMode === 'voice_note'
                ? 'Speak for 60s after stepping out of the room. Priorities, pains, and risks structure automatically.'
                : 'Requires explicit verbal or written participant consent. Plays a spoken notice & logs timestamped consent record.'}
            </p>

            {/* Consent Gate (Behaviour 3 + E8 Spoken Consent Notice & Audit Metadata) */}
            {captureMode === 'consent_recording' && (
              <div className="relative mt-3 space-y-2">
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#eedba6]/35 bg-black/25 p-3 text-xs text-[#f8efe6] backdrop-blur-md">
                  <input
                    type="checkbox"
                    checked={consentChecked}
                    onChange={(e) => setConsentChecked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#eedba6] accent-[#dec280]"
                  />
                  <span className="min-w-0 leading-snug">
                    <strong className="text-[#eedba6]">Consent gate required:</strong> All participants gave explicit consent; stays in UAE private storage with zero AI training.
                  </span>
                </label>

                {(spokenConsentNoticeActive || account.debrief.consentAudit) && (
                  <div className="claret-refracted-bar flex flex-wrap items-center justify-between gap-1.5 rounded-xl px-3 py-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#6bd49c]/40 bg-[#2f7b55]/45 px-2 py-0.5 text-[10px] font-bold text-[#ecfaf2]">
                        <Volume2 className="h-3 w-3 text-[#7fe0ab]" />
                        Spoken notice played
                      </span>
                      {account.debrief.consentAudit && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#f2e5dd]">
                          <Clock className="h-3 w-3 text-[#eedba6]" />
                          {account.debrief.consentAudit.tickedAt}
                        </span>
                      )}
                    </div>
                    {account.debrief.consentAudit && (
                      <span className="text-[10.5px] font-medium text-[#e5d5cd] truncate">
                        {account.debrief.consentAudit.attendees}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Studio Recording Controls — Record/Stop + Upload Notes Photo side-by-side */}
            <div className="relative mt-3 grid grid-cols-2 keep-2-col gap-2 sm:flex sm:flex-wrap sm:items-center">
              {!isRecording ? (
                <button
                  type="button"
                  disabled={!canRecord || processingDebrief}
                  onClick={startRecording}
                  className="btn-champagne inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] px-3 sm:px-4 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  <Mic className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {captureMode === 'voice_note' ? 'Record Voice' : 'Record (Consent)'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] border border-[#f0a3b5]/50 bg-[#9b1d39] px-3 sm:px-4 py-2 text-xs font-bold text-[#fdfaf5] shadow-lg hover:bg-[#b22343] cursor-pointer"
                >
                  <MicOff className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                  <span className="truncate">Stop ({recordSeconds}s)</span>
                </button>
              )}

              <label className="inline-flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-white/22 bg-white/10 px-3 sm:px-3.5 py-2 text-xs font-semibold text-[#fdfaf5] backdrop-blur-md transition hover:bg-white/18">
                <Camera className="h-3.5 w-3.5 shrink-0 text-[#eedba6]" />
                <span className="truncate">Notes Photo</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={processingDebrief}
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                      setPhotoName(file.name);
                      const base64 = await blobToBase64(file).catch(() => undefined);
                      const fallback = `Extracted from handwritten notes (${file.name}): ${account.meetingPersona} confirmed priority pain; [unclear] budget line; next step send bilingual recap.`;
                      await runLiveDebriefExtraction({
                        mode: 'photo_notes',
                        durationSec: 0,
                        photoBase64: base64,
                        photoMimeType: file.type || 'image/jpeg',
                        extraRecord: { photoFileName: file.name },
                        fallbackTranscript: fallback,
                      });
                    }
                  }}
                />
              </label>

              <label className="col-span-2 iphone-span-2 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-white/16 bg-black/20 px-3 py-1.5 text-[11px] font-semibold text-[#f3e8e0] backdrop-blur-md transition hover:bg-white/15 sm:col-span-1">
                {processingDebrief ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#eedba6]" />
                ) : (
                  <Upload className="h-3.5 w-3.5 shrink-0 text-[#eedba6]" />
                )}
                <span>{processingDebrief ? 'Transcribing...' : 'Upload Audio (.m4a / .mp3)'}</span>
                <input
                  type="file"
                  accept="audio/*"
                  disabled={processingDebrief}
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) {
                      const base64 = await blobToBase64(f).catch(() => undefined);
                      const fallback = `Uploaded audio debrief (${f.name}) for ${account.name}: confirmed executive compliance priorities, UAE residency gate, and target pilot scope.`;
                      await runLiveDebriefExtraction({
                        mode: 'voice_note',
                        durationSec: 75,
                        audioBase64: base64,
                        audioMimeType: f.type || 'audio/mpeg',
                        fallbackTranscript: fallback,
                      });
                    }
                  }}
                />
              </label>
            </div>

            {!canRecord && (
              <p className="relative mt-2 text-[11px] font-semibold text-[#eedba6]">
                Tick the consent box above to unlock recording.
              </p>
            )}
            {isRecording && captureMode === 'consent_recording' && spokenConsentNoticeActive && (
              <div className="relative mt-2">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-[#6bd49c]/40 bg-[#2f7b55]/45 px-2.5 py-1 text-[11px] font-bold text-[#ecfaf2]">
                  <Volume2 className="h-3.5 w-3.5 animate-pulse text-[#7fe0ab]" />
                  Spoken consent notice played
                </span>
              </div>
            )}
          </div>
        )}

        {/* Photo of Handwritten Notes Mode */}
        {captureMode === 'photo_notes' && (
          <div className="mt-4 glass-inset rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1c1013]">
                <Camera className="h-4 w-4 text-[#541625]" />
                Snap or Upload Handwritten Meeting Notes
              </div>
              <span className="text-[11px] text-[#7c6b65]">Unclear words are marked [unclear] — never guessed.</span>
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#541625]/30 bg-[#fffdf9] p-5 text-xs font-semibold text-[#541625] transition hover:bg-[#f7eef0]/60">
              <ImagePlus className="h-5 w-5" />
              {photoName ? `Attached photo: ${photoName}` : 'Choose notebook photo (.jpg / .png / .heic)'}
              <input
                type="file"
                accept="image/*"
                disabled={processingDebrief}
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) {
                    setPhotoName(file.name);
                    const base64 = await blobToBase64(file).catch(() => undefined);
                    const fallback = `Extracted from handwritten notes (${file.name}): ${account.meetingPersona} confirmed priority pain; [unclear] budget line; next step send bilingual recap.`;
                    await runLiveDebriefExtraction({
                      mode: 'photo_notes',
                      durationSec: 0,
                      photoBase64: base64,
                      photoMimeType: file.type || 'image/jpeg',
                      extraRecord: { photoFileName: file.name },
                      fallbackTranscript: fallback,
                    });
                  }
                }}
              />
            </label>
          </div>
        )}

        {/* Remote Call Transcript Mode */}
        {captureMode === 'remote_call' && (
          <div className="mt-4 glass-inset rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#1c1013]">
                <Video className="h-4 w-4 text-[#541625]" />
                Paste Transcript from Your Call Tool (WhyLine does not join calls)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {['Teams', 'Zoom', 'Google Meet', 'Gong', 'Granola'].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setRemoteTool(t)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                      remoteTool === t ? 'btn-claret' : 'border border-[#dfd5c6] bg-[#fffdf9] text-[#5c4c47]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={3}
              value={remotePaste}
              onChange={(e) => setRemotePaste(e.target.value)}
              placeholder={`Paste ${remoteTool} transcript or summary notes here...`}
              className="w-full rounded-xl border border-[#dfd5c6] bg-[#fffdf9] p-3 text-xs text-[#1c1013] outline-none focus:border-[#541625]/50"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={!remotePaste.trim() || processingDebrief}
                onClick={() =>
                  runLiveDebriefExtraction({
                    mode: 'remote_call',
                    durationSec: 0,
                    rawText: remotePaste.trim(),
                    extraRecord: { remoteTool },
                    fallbackTranscript: remotePaste.trim(),
                  })
                }
                className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                {processingDebrief && <Loader2 className="h-3 w-3 animate-spin" />}
                {processingDebrief ? 'Extracting...' : `Extract Debrief from ${remoteTool}`}
              </button>
            </div>
          </div>
        )}

        {processingDebrief && (
          <div className="glass-tint-violet mt-3 flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-[#5c3e0d]">
            <Loader2 className="h-4 w-4 animate-spin text-[#8f6920]" />
            Running {sttLive || llmLive ? 'live STT & AI debrief extraction' : 'structured debrief extraction'}...
          </div>
        )}

        {micMessage && !processingDebrief && (
          <div
            className={`mt-3 flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              debriefModeBadge === 'live'
                ? 'glass-tint-sky border-[#bedbc9] text-[#1e5a3d]'
                : 'glass-tint-violet border-[#e8d39f] text-[#5c3e0d]'
            }`}
          >
            {debriefModeBadge && (
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  debriefModeBadge === 'live' ? 'bg-[#2f7b55] text-white' : 'bg-[#541625] text-[#fdfaf5]'
                }`}
              >
                {debriefModeBadge === 'live' ? 'Live AI' : 'Smart Local'}
              </span>
            )}
            <span className="flex-1">{micMessage}</span>
          </div>
        )}

        {/* Structured Summary Chips FIRST (compact above-the-fold on iPhone) + Collapsible Raw Transcript Drawer */}
        {account.debrief.transcript && (
          <div className="mt-5 grid gap-4 lg:grid-cols-2 items-start">
            {/* Compact Summary Chips & Priorities (Always right at top on mobile/iPhone) */}
            <div className="glass-inset rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#541625]">
                  Structured Debrief Summary (Stage 1: Rep Says)
                </div>
                <span className="text-[10px] font-semibold text-[#7c6b65]">
                  Confirmed · Rejected · Open
                </span>
              </div>

              {/* Prototype p. 6 Debrief Summary Chips (Confirmed / Rejected / Open) */}
              {(() => {
                const derivedChips: Array<{ status: 'Confirmed' | 'Rejected' | 'Open'; text: string }> =
                  account.debrief.summaryChips && account.debrief.summaryChips.length > 0
                    ? account.debrief.summaryChips
                    : [
                        ...(account.debrief.structuredSummary.confirmedPains[0]
                          ? [{ status: 'Confirmed' as const, text: account.debrief.structuredSummary.confirmedPains[0] }]
                          : account.debrief.structuredSummary.buyerPriorities[0]
                            ? [{ status: 'Confirmed' as const, text: account.debrief.structuredSummary.buyerPriorities[0] }]
                            : []),
                        ...(account.debrief.structuredSummary.objectionsRaised[0]
                          ? [{ status: 'Rejected' as const, text: account.debrief.structuredSummary.objectionsRaised[0] }]
                          : []),
                        ...(account.debrief.structuredSummary.openRisks[0]
                          ? [{ status: 'Open' as const, text: account.debrief.structuredSummary.openRisks[0] }]
                          : []),
                      ];

                if (derivedChips.length === 0) return null;

                return (
                  <div className="flex flex-col gap-1.5">
                    {derivedChips.map((chip, idx) => {
                      const style =
                        chip.status === 'Confirmed'
                          ? 'border-[#bedbc9] bg-[#eaf4ee] text-[#1e5a3d]'
                          : chip.status === 'Rejected'
                            ? 'border-[#e6c5ce] bg-[#faecef] text-[#7c2238]'
                            : 'border-[#e8d39f] bg-[#faf2de] text-[#6d4d12]';
                      const pill =
                        chip.status === 'Confirmed'
                          ? 'bg-[#2f7b55] text-white'
                          : chip.status === 'Rejected'
                            ? 'bg-[#8a223a] text-[#fdfaf5]'
                            : 'bg-[#b38225] text-white';
                      return (
                        <div
                          key={`${chip.status}-${idx}`}
                          className={`flex items-start gap-2 rounded-xl border px-2.5 py-2 text-xs ${style}`}
                        >
                          <span className={`mt-0.5 shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${pill}`}>
                            {chip.status}
                          </span>
                          <span className="leading-snug">{chip.text}</span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              <div>
                <div className="text-xs font-bold text-[#1c1013]">Buyer Priorities</div>
                <ul className="mt-1 space-y-1 text-xs text-[#4b3b36]">
                  {account.debrief.structuredSummary.buyerPriorities.map((p, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2f7b55]" /> {p}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-xs font-bold text-[#1c1013]">Commitments &amp; Open Risks</div>
                <ul className="mt-1 space-y-1 text-xs text-[#4b3b36]">
                  {account.debrief.structuredSummary.commitments.map((c, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#541625]" /> {c}
                    </li>
                  ))}
                  {account.debrief.structuredSummary.openRisks.map((r, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-[#835e18]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#b38225]" /> {r}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Collapsible Raw Transcript Glass Drawer */}
            <div className="glass-inset rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => setTranscriptOpen((v) => !v)}
                aria-expanded={transcriptOpen}
                className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-[#fffdf9]/70 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#7c6b65]">
                    <span>Raw Transcript</span>
                    <span className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-[#541625]">
                      {account.debrief.languageDetected}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#8c7b74] tabular-nums">
                    {account.debrief.durationSec}s · {account.debrief.recordedAt}
                  </div>
                </div>
                <span className="btn-parchment inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#541625]">
                  {transcriptOpen ? 'Hide' : 'Read'}
                  {transcriptOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </span>
              </button>

              {account.debrief.consentAudit && (
                <div className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#bedbc9] bg-[#eaf4ee] px-3 py-1.5 text-[11px] text-[#1e5a3d]">
                  <Volume2 className="h-3.5 w-3.5 shrink-0 text-[#2f7b55]" />
                  <span className="font-semibold">Consent audit:</span>
                  <span>{account.debrief.consentAudit.tickedAt}</span>
                  <span className="text-[#236142]">· {account.debrief.consentAudit.attendees}</span>
                </div>
              )}

              {transcriptOpen ? (
                <div className="animate-accordion border-t border-[#e3dace] px-4 pb-4 pt-3">
                  <p
                    dir="auto"
                    className="font-arabic text-sm leading-relaxed text-[#1c1013]"
                  >
                    {account.debrief.transcript}
                  </p>
                </div>
              ) : (
                <div className="border-t border-[#e3dace] px-4 py-2.5">
                  <p dir="auto" className="font-arabic line-clamp-2 text-xs text-[#6c5b55]">
                    {account.debrief.transcript}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
        {/* Collapsible Audit Extracted Points Drawer (Buyer said vs Still a guess — 1-click seller verification) */}
        {account.debrief.tookItems && account.debrief.tookItems.length > 0 && (() => {
          const buyerSaidCount = account.debrief.tookItems.filter((t) => t.tag === 'Buyer said').length;
          const guessCount = account.debrief.tookItems.length - buyerSaidCount;
          return (
            <div className="mt-4 glass-inset rounded-2xl overflow-hidden">
              <button
                type="button"
                onClick={() => setAuditPointsOpen((v) => !v)}
                aria-expanded={auditPointsOpen}
                className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-[#fffdf9]/70 cursor-pointer"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#5c4c47]">
                    Audit Extracted Points ({account.debrief.tookItems.length})
                  </span>
                  <span className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-2 py-0.5 text-[10px] font-bold text-[#541625] tabular-nums">
                    {buyerSaidCount} Buyer said
                  </span>
                  <span className="rounded-md border border-[#e8d39f] bg-[#faf2de] px-2 py-0.5 text-[10px] font-bold text-[#835e18] tabular-nums">
                    {guessCount} Still a guess
                  </span>
                </div>
                <span className="btn-parchment inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#541625]">
                  {auditPointsOpen ? 'Collapse' : 'Audit points'}
                  {auditPointsOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </span>
              </button>

              {auditPointsOpen && (
                <div className="animate-accordion border-t border-[#e3dace] p-3.5 space-y-2">
                  <div className="text-[11px] text-[#7c6b65]">
                    Tap any pill to toggle between <strong className="text-[#1c1013]">Buyer said</strong> and <strong className="text-[#1c1013]">Still a guess</strong>.
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {account.debrief.tookItems.map((item) => (
                      <div key={item.id} className="rounded-xl border border-[#e3dace] bg-[#fffdf9] flex items-start gap-2.5 p-3 text-xs">
                        <button
                          type="button"
                          onClick={() => handleToggleTookTag(item.id)}
                          className={`compact-pill shrink-0 rounded-md border px-2.5 py-0.5 text-[10px] font-bold transition cursor-pointer ${
                            item.tag === 'Buyer said'
                              ? 'border-[#e4cfd4] bg-[#f7eef0] text-[#541625]'
                              : 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]'
                          }`}
                          title="Click to toggle Buyer said / Still a guess"
                        >
                          {item.tag}
                        </button>
                        <div className="text-[#4b3b36] leading-snug">
                          <strong className="text-[#1c1013]">{item.field}:</strong> {item.text}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
        <div className="mt-5 flex items-center justify-end border-t border-[#e3dace] pt-4">
          <button
            type="button"
            onClick={() => changeSubTab('recap')}
            className="btn-sage inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs font-semibold cursor-pointer"
          >
            Continue to Send Recap <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      )}

      {/* SECTION B: BILINGUAL RECAP (EN / AR RTL + BACK-TRANSLATION + SIDE-BY-SIDE CONFIRMATION LADDER) */}
      {subTab === 'recap' && (
      <div className="animate-glass-in grid items-start gap-4 lg:grid-cols-12">
        <div className="glass-card rounded-2xl p-4 sm:p-6 lg:col-span-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="eyebrow-rule">Step 2 of 3 · Bilingual Follow-Up Draft</span>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl sm:text-[28px] font-bold leading-tight text-[#1c1013]">Bilingual Follow-Up Recap</h2>
              <span
                title="Behaviour 4: WhyLine prepares the draft; you review and send from your own Gmail, Outlook, or WhatsApp."
                className="inline-flex items-center gap-1 rounded-md border border-[#bedbc9] bg-[#eaf4ee] px-2 py-0.5 text-[10.5px] font-semibold text-[#1e5a3d]"
              >
                <ShieldCheck className="h-3 w-3 shrink-0 text-[#2f7b55]" /> Never sent automatically
              </span>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
              Review the English and RTL Arabic draft, then open it in Gmail, Outlook, or WhatsApp to send yourself.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={regeneratingRecap}
              onClick={handleRegenerateRecap}
              className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#541625] cursor-pointer disabled:opacity-50"
            >
              {regeneratingRecap ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {regeneratingRecap ? 'Regenerating...' : 'Regenerate EN/AR'}
            </button>

            <div className="glass-pill inline-flex rounded-xl p-1">
              <button
                type="button"
                onClick={() => setRecapLang('en')}
                className={`compact-pill rounded-[9px] px-3 sm:px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  recapLang === 'en' ? 'btn-claret' : 'text-[#5c4c47] hover:text-[#1c1013]'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setRecapLang('ar')}
                className={`compact-pill inline-flex items-center gap-1 rounded-[9px] px-3 sm:px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  recapLang === 'ar' ? 'btn-claret' : 'text-[#5c4c47] hover:text-[#1c1013]'
                }`}
              >
                <Languages className="h-3.5 w-3.5" /> العربية (RTL)
              </button>
            </div>
          </div>
        </div>

        {recapStatusNote && (
          <div
            className={`mt-3 flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium ${
              recapModeBadge === 'live'
                ? 'glass-tint-sky border-[#bedbc9] text-[#1e5a3d]'
                : 'glass-tint-violet border-[#e8d39f] text-[#5c3e0d]'
            }`}
          >
            {recapModeBadge && (
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  recapModeBadge === 'live' ? 'bg-[#2f7b55] text-white' : 'bg-[#541625] text-[#fdfaf5]'
                }`}
              >
                {recapModeBadge === 'live' ? 'Live AI' : 'Smart Local'}
              </span>
            )}
            <span className="flex-1">{recapStatusNote}</span>
          </div>
        )}

        {/* Recap Preview Card */}
        <div
          dir={recapLang === 'ar' ? 'rtl' : 'ltr'}
          className={`glass-inset mt-3.5 rounded-2xl p-3.5 sm:p-5 ${recapLang === 'ar' ? 'font-arabic text-right' : ''}`}
        >
          <div className="border-b border-[#e3dace] pb-2 text-xs font-bold text-[#6c5b55] break-words">
            {recapLang === 'en' ? 'Subject: ' : 'الموضوع: '}
            <span className="text-[#1c1013]">{recapSubject}</span>
          </div>
          <p className="mt-2.5 text-xs sm:text-sm leading-relaxed text-[#4b3b36] break-words">
            {recapLang === 'en' ? account.recap.greetingEn : account.recap.greetingAr}
          </p>
          <ol className="mt-2.5 space-y-2 text-xs sm:text-sm leading-relaxed text-[#1c1013]">
            {account.recap.points.map((pt, idx) => (
              <li key={pt.id} className="rounded-xl bg-[#fffdf9] p-2.5 sm:p-3 border border-[#e3dace]">
                <div className="flex items-start gap-2">
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#f5e7eb] text-[11px] font-bold text-[#541625]">
                    {idx + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{recapLang === 'en' ? pt.english : pt.arabic}</span>
                  <span className="shrink-0 rounded-md border border-[#dfd5c6] bg-[#f4efe6] px-1.5 py-0.5 text-[10px] font-bold text-[#5c4c47]">
                    {pt.letter}
                  </span>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-2.5 text-xs sm:text-sm text-[#4b3b36] break-words">
            {recapLang === 'en' ? account.recap.closingEn : account.recap.closingAr}
          </p>
        </div>

        {/* Arabic Standard Spec 09 Back-Translation Verification (Collapsed by default) */}
        {recapLang === 'ar' && (
          <div className="glass-tint-violet mt-4 rounded-2xl p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#5c3e0d]">
                <Languages className="h-4 w-4 shrink-0 text-[#8f6920]" />
                Arabic Accuracy Check (Glossary &amp; Back-Translation)
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#5c3e0d]">
                  <input
                    type="checkbox"
                    checked={account.recap.nativeSpeakerReviewed}
                    onChange={(e) =>
                      onUpdateAccount((acc) => ({
                        ...acc,
                        recap: { ...acc.recap, nativeSpeakerReviewed: e.target.checked },
                      }))
                    }
                    className="h-3.5 w-3.5 rounded accent-[#541625]"
                  />
                  Native speaker reviewed
                </label>
                <button
                  type="button"
                  onClick={() => setShowBackTranslation((v) => !v)}
                  aria-expanded={showBackTranslation}
                  className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold text-[#541625] cursor-pointer"
                >
                  {showBackTranslation
                    ? 'Hide back-translation parity check'
                    : 'View back-translation parity check'}
                  {showBackTranslation ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {showBackTranslation && (
              <div className="animate-accordion mt-3 space-y-2">
                {account.recap.points.map((pt, idx) => (
                  <div key={pt.id} className="rounded-xl border border-[#e8d8b5] bg-[#fffdf9] p-3 text-xs">
                    <div className="grid gap-2 md:grid-cols-2">
                      <div>
                        <span className="font-bold text-[#7c6b65]">Original EN #{idx + 1}:</span>
                        <p className="mt-0.5 text-[#4b3b36]">{pt.english}</p>
                      </div>
                      <div>
                        <span className="font-bold text-[#541625]">Back-translated from AR:</span>
                        <p className="mt-0.5 text-[#1c1013]">{pt.backTranslation}</p>
                      </div>
                    </div>
                    {pt.glossaryTerms.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[#e3dace] pt-2">
                        {pt.glossaryTerms.map((g, gi) => (
                          <span key={gi} className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-2.5 py-0.5 text-[11px] font-medium text-[#541625]">
                            {g.en} → <span className="font-arabic font-semibold">{g.ar}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Handoff Buttons (WhyLine NEVER sends — opens seller's own apps; crisp 2-col on mobile/iPhone 430px) */}
        <p className="mt-4 text-[11px] font-medium text-[#6c5b55]">
          Opens a pre-filled draft in your app — WhyLine never sends automatically.
        </p>
        <div className="mt-2 grid grid-cols-2 keep-2-col gap-2 sm:grid-cols-4">
          <button
            type="button"
            onClick={handleCopyRecap}
            className="btn-claret touch-cta inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-semibold cursor-pointer"
          >
            {copiedNotice ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Copy className="h-3.5 w-3.5 shrink-0" />}
            <span className="truncate">{copiedNotice ? 'Copied' : 'Copy Recap'}</span>
          </button>
          <a
            href={gmailHref}
            target="_blank"
            rel="noreferrer"
            title="Open Draft in Gmail (You Send)"
            className="btn-parchment touch-cta inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-semibold text-[#27161a] transition"
          >
            <Mail className="h-3.5 w-3.5 shrink-0 text-[#8a223a]" />
            <span className="truncate">Gmail</span>
            <ExternalLink className="h-3 w-3 shrink-0 text-[#8c7b74]" />
          </a>
          <a
            href={outlookHref}
            title="Open Draft in Outlook (You Send)"
            className="btn-parchment touch-cta inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-semibold text-[#27161a] transition"
          >
            <Mail className="h-3.5 w-3.5 shrink-0 text-[#541625]" />
            <span className="truncate">Outlook</span>
          </a>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noreferrer"
            title="Open Draft in WhatsApp (You Send)"
            className="btn-sage touch-cta inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-semibold transition"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">WhatsApp</span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-80" />
          </a>
        </div>
        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#e3dace] pt-4">
          <button
            type="button"
            onClick={() => changeSubTab('debrief')}
            className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#5c4c47] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Debrief
          </button>
          <button
            type="button"
            onClick={() => changeSubTab('reply')}
            className="btn-sage inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs font-semibold cursor-pointer"
          >
            Continue to Buyer Reply <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
        </div>

        {/* Prototype p. 6 Side-by-Side E9 Confirmation per Priority Live Ladder (Collapsible on Mobile/iPhone) */}
        <aside className="glass-tint-violet rounded-2xl p-4 sm:p-5 lg:col-span-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#835e18]">
                  <ListChecks className="h-3.5 w-3.5 shrink-0 text-[#8f6920]" />
                  Confirmation per Priority
                </span>
                <span className="rounded-md border border-[#e8d39f] bg-[#fffdf9] px-2 py-0.5 text-[10px] font-bold text-[#835e18]">
                  {account.recap.points.length} rungs
                </span>
              </div>
              <p className="mt-1 text-xs text-[#5c4c47]">
                Only written buyer replies move priorities up the ladder.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLadderOpen((v) => !v)}
              aria-expanded={ladderOpen}
              className="mobile-only-flex btn-parchment compact-pill shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#835e18] cursor-pointer"
            >
              {ladderOpen ? 'Hide' : 'View'}
              {ladderOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          <div className={ladderOpen ? 'animate-accordion space-y-2.5' : 'desktop-only-view space-y-2.5'}>
            {account.recap.points.map((pt, idx) => {
              const parsed =
                account.recap.parsedPoints.find((p) => p.recapPointId === pt.id) ||
                account.recap.parsedPoints.find((p) => p.letter === pt.letter);
              const letterStatus = account.qualification.letters[pt.letter]?.status;

              let rungLabel: 'Confirmed' | 'Corrected' | 'Rep says' | 'Not a priority' = 'Rep says';
              let rungStyle = 'border-[#dbb8c2] bg-[#f5e7eb] text-[#541625]';
              let rungDot = 'bg-[#541625]';
              let rungLevel = 2;
              let rungHint = 'In recap — waiting for written buyer reply.';

              if (parsed?.verdict === 'Correction') {
                rungLabel = 'Corrected';
                rungStyle = 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]';
                rungDot = 'bg-[#c3912e]';
                rungLevel = 3;
                rungHint = 'Buyer adjusted scope or figure — dropped to Buyer stated.';
              } else if (parsed?.verdict === 'Not a priority') {
                rungLabel = 'Not a priority';
                rungStyle = 'border-[#e6c5ce] bg-[#f9ecef] text-[#7c2238]';
                rungDot = 'bg-[#942b44]';
                rungLevel = 1;
                rungHint = 'Buyer flagged as out of scope.';
              } else if (parsed?.verdict === 'Confirmed' || letterStatus === 'Confirmed') {
                rungLabel = 'Confirmed';
                rungStyle = 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]';
                rungDot = 'bg-[#2f7b55]';
                rungLevel = 4;
                rungHint = 'Confirmed in writing by the buyer.';
              }

              return (
                <div
                  key={pt.id}
                  className="rounded-xl border border-[#e8d8b5] bg-[#fffdf9]/90 p-3.5 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#faf2de] border border-[#e8d39f] text-[10px] font-bold text-[#835e18]">
                        {idx + 1}
                      </span>
                      <span className="rounded-md border border-[#dfd5c6] bg-[#f4efe6] px-1.5 py-0.5 text-[10px] font-bold text-[#5c4c47]">
                        {pt.letter}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${rungStyle}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-[2px] ${rungDot}`} />
                      {rungLabel}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs font-medium leading-snug text-[#1c1013]">
                    {pt.english}
                  </p>
                  <div className="mt-2.5 flex items-center gap-1">
                    {[1, 2, 3, 4].map((stepNum) => (
                      <span
                        key={stepNum}
                        className={`h-1.5 flex-1 rounded-sm ${
                          stepNum <= rungLevel ? rungDot : 'bg-[#e7dfd4]'
                        }`}
                      />
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#7c6b65]">{rungHint}</p>
                </div>
              );
            })}

            {/* Open risks shown as Guessed — Not in the recap */}
            {account.debrief.structuredSummary.openRisks.slice(0, 2).map((risk, rIdx) => (
              <div
                key={`risk-rung-${rIdx}`}
                className="rounded-xl border border-dashed border-[#c9a966] bg-[#fffdf9]/65 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7c6b65]">
                    Open risk
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#ddd3c4] bg-[#f2ede4] px-2 py-0.5 text-[10px] font-bold text-[#6c5e58]">
                    <span className="h-1.5 w-1.5 rounded-[2px] bg-[#a99c8e]" />
                    Guessed
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-snug text-[#4b3b36]">{risk}</p>
                <p className="mt-1.5 text-[11px] font-medium text-[#835e18]">
                  Not in the recap. Test at the session.
                </p>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => changeSubTab('reply')}
            className="btn-parchment flex w-full items-center justify-center gap-1.5 rounded-[10px] py-2.5 text-xs font-bold text-[#541625] cursor-pointer"
          >
            Paste Buyer Reply to Update Ladder <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </aside>
      </div>
      )}

      {/* SECTION C: BUYER REPLY POINT-BY-POINT PARSER */}
      {subTab === 'reply' && (
      <div className="glass-card animate-glass-in rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="eyebrow-rule">Step 3 of 3 · Buyer Written Verification</span>
            <h2 className="font-display mt-1 text-2xl sm:text-[28px] font-bold leading-tight text-[#1c1013]">Buyer&rsquo;s Reply — Point by Point</h2>
            <p className="mt-1 text-xs sm:text-sm text-[#6c5b55]">
              Paste the buyer&rsquo;s email or WhatsApp reply to verify each point — corrections drop letters back to <strong className="text-[#1c1013]">Buyer stated</strong>.
            </p>
          </div>
          <button
            type="button"
            disabled={parsingReply}
            onClick={() => {
              const sample = getSampleReplyForAccount();
              setReplyInput(sample);
              handleParseBuyerReply(sample);
            }}
            className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#541625] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#8f6920]" /> Insert Sample Buyer Reply
          </button>
        </div>

        <div className="mt-3.5">
          <textarea
            rows={4}
            value={replyInput}
            onChange={(e) => setReplyInput(e.target.value)}
            placeholder="Paste the buyer's email or WhatsApp reply here to verify each recap point..."
            className="w-full rounded-xl border border-[#dfd5c6] bg-[#fffdf9] p-3.5 text-xs sm:text-sm text-[#1c1013] placeholder:text-[#9c8c84] outline-none focus:border-[#541625]/50 focus:ring-4 focus:ring-[#541625]/10"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="btn-parchment inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold text-[#3a282d]">
                <ImagePlus className="h-3.5 w-3.5 text-[#541625]" />
                {replyShotName ? `Screenshot: ${replyShotName}` : 'Add WhatsApp / Email Screenshot'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) {
                      setReplyShotName(f.name);
                      setReplyShotMimeType(f.type || 'image/png');
                      const b64 = await blobToBase64(f).catch(() => null);
                      setReplyShotBase64(b64);
                    }
                  }}
                />
              </label>
              <span className="text-[11px] text-[#7c6b65]">
                Tone and silence never advance qualification.
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleParseBuyerReply(replyInput)}
              disabled={(!replyInput.trim() && !replyShotBase64) || parsingReply}
              className="btn-claret inline-flex items-center gap-1.5 rounded-[10px] px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              {parsingReply ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {parsingReply ? 'Analysing Buyer Reply...' : 'Analyse Buyer Reply Point by Point'}
            </button>
          </div>
        </div>

        {replyParseNote && (
          <div
            className={`mt-3 flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
              replyModeBadge === 'live'
                ? 'glass-tint-sky border-[#bedbc9] text-[#1e5a3d]'
                : 'glass-tint-violet border-[#e8d39f] text-[#5c3e0d]'
            }`}
          >
            {replyModeBadge && (
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  replyModeBadge === 'live' ? 'bg-[#2f7b55] text-white' : 'bg-[#541625] text-[#fdfaf5]'
                }`}
              >
                {replyModeBadge === 'live' ? 'Live AI' : 'Smart Local'}
              </span>
            )}
            <span className="flex-1">{replyParseNote}</span>
          </div>
        )}

        {appliedBanner && (
          <div className="glass-tint-sky mt-3 flex items-center gap-2 rounded-xl border border-[#bedbc9] px-4 py-2.5 text-xs font-semibold text-[#1e5a3d]">
            <CheckCircle2 className="h-4 w-4 text-[#2f7b55]" />
            {appliedBanner}
          </div>
        )}

        {account.recap.parsedPoints.length > 0 && (
          <div className="mt-4 space-y-2.5">
            {account.recap.parsedPoints.map((pt, idx) => (
              <div key={pt.recapPointId} className="glass-inset min-w-0 rounded-2xl p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${
                        pt.verdict === 'Confirmed'
                          ? 'border-[#2f7b55] bg-[#2f7b55] text-white'
                          : pt.verdict === 'Correction'
                            ? 'border-[#c3912e] bg-[#faf2de] text-[#835e18]'
                            : 'border-[#c9beb0] bg-[#f2ede4] text-[#6c5e58]'
                      }`}
                    >
                      {pt.verdict === 'Confirmed' ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                    </span>
                    <span className="rounded-md border border-[#e4cfd4] bg-[#f7eef0] px-2 py-0.5 text-[11px] font-bold text-[#541625]">
                      Letter {pt.letter}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                        pt.verdict === 'Confirmed'
                          ? 'border-[#bedbc9] bg-[#e7f2ec] text-[#1e5a3d]'
                          : pt.verdict === 'Correction'
                            ? 'border-[#e8d39f] bg-[#faf2de] text-[#835e18]'
                            : 'border-[#ddd3c4] bg-[#f2ede4] text-[#6c5e58]'
                      }`}
                    >
                      {pt.verdict === 'Correction' ? 'Correction (→ Buyer stated)' : pt.verdict}
                    </span>
                  </div>

                  {pt.verdict === 'Not mentioned' ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#ddd3c4] bg-[#f2ede4] px-2.5 py-1 text-[11px] font-semibold text-[#6c5e58]">
                      No change ({pt.recommendedStatus})
                    </span>
                  ) : appliedPointIds[pt.recapPointId] ? (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[#bedbc9] bg-[#e7f2ec] px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#1e5a3d]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#2f7b55]" />
                      Applied to Wheel ✓
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleApplyParsedPoint(pt)}
                      className="btn-parchment compact-pill inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#541625] cursor-pointer"
                    >
                      <span>Approve &amp; Update Wheel →</span>
                      <StatusPill
                        status={
                          pt.verdict === 'Not a priority' && pt.recommendedStatus === 'Confirmed'
                            ? 'Unknown'
                            : pt.recommendedStatus
                        }
                        compact
                      />
                    </button>
                  )}
                </div>

                <div className="mt-2.5 grid gap-2.5 md:grid-cols-2 text-xs">
                  <div className="min-w-0 rounded-xl border border-[#e3dace] bg-[#fffdf9] p-3">
                    <div className="font-bold text-[#7c6b65] uppercase tracking-[0.12em] text-[10px]">Recap Point</div>
                    <p className="mt-1 text-[#4b3b36] break-words">{pt.recapSummary}</p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-[#e3dace] bg-[#fffdf9] p-3">
                    <div className="font-bold text-[#541625] uppercase tracking-[0.12em] text-[10px]">Buyer&rsquo;s Exact Quote</div>
                    <p className="mt-1 font-medium text-[#1c1013] break-words">&ldquo;{pt.buyerQuote}&rdquo;</p>
                    <p className="mt-1 text-[11px] text-[#7c6b65] break-words">{pt.rationale}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between gap-2 border-t border-[#e3dace] pt-4">
          <button
            type="button"
            onClick={() => changeSubTab('recap')}
            className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#5c4c47] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Recap
          </button>
          <button
            type="button"
            onClick={onNextStep}
            className="btn-sage inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
          >
            Continue to Qualification Wheel <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
