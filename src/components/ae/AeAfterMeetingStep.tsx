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
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Volume2,
} from 'lucide-react';
import {
  AccountRecord,
  DebriefRecord,
  MeddpiccLetter,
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
import type { GoogleAuthUser } from '../../services/googleAuth';
import { uploadMediaToCloud } from '../../services/cloudStorageClient';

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
  authUser?: GoogleAuthUser | null;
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
  authUser,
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
  // Voice Note is always the clean default primary studio in Step 2A
  const [captureMode, setCaptureMode] = useState<DebriefRecord['mode']>('voice_note');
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
  const [isEditingRecap, setIsEditingRecap] = useState(false);
  const [recapActioned, setRecapActioned] = useState(false);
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

  useEffect(() => {
    setCaptureMode('voice_note');
    setConsentChecked(account.debrief.consentGiven);
    setRemoteTool(account.debrief.remoteTool || 'Teams');
    setPhotoName(account.debrief.photoFileName || '');
    setReplyInput(account.recap.buyerReplyRaw || '');
    setIsEditingRecap(false);
    setRecapActioned(false);
    setAppliedPointIds({});
    setAppliedBanner(null);
    setReplyParseNote(null);
    setRecapStatusNote(null);
    setMicMessage(null);
    setSpokenConsentNoticeActive(Boolean(account.debrief.consentAudit?.spokenNoticePlayed));
    consentAuditRef.current = account.debrief.consentAudit;
  }, [account.id]);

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
                  'Secure executive sponsor sign-off on initial scope and next-step timeline.',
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
    fileName?: string;
    rawText?: string;
    extraRecord?: Partial<DebriefRecord>;
    fallbackTranscript: string;
  }) => {
    setProcessingDebrief(true);
    setDebriefModeBadge(null);

    // Non-blocking GCS binary media archive for voice recordings & handwritten note photos
    if (authUser && (params.audioBase64 || params.photoBase64)) {
      const targetAccountId = account.id;
      const isAudio = Boolean(params.audioBase64);
      const base64Data = isAudio ? params.audioBase64! : params.photoBase64!;
      const mimeType = isAudio
        ? params.audioMimeType || 'audio/webm'
        : params.photoMimeType || 'image/jpeg';

      void uploadMediaToCloud(authUser, {
        accountId: targetAccountId,
        kind: isAudio ? 'audio' : 'photo',
        base64Data,
        mimeType,
        fileName: params.fileName || params.extraRecord?.photoFileName,
      })
        .then((uploadRes) => {
          if (uploadRes.uploaded && uploadRes.objectPath) {
            onUpdateAccount((acc) =>
              acc.id === targetAccountId
                ? {
                    ...acc,
                    debrief: {
                      ...acc.debrief,
                      cloudMediaPath: uploadRes.objectPath,
                      cloudMediaMimeType: uploadRes.mimeType || mimeType,
                    },
                  }
                : acc
            );
          }
        })
        .catch(() => {
          // Non-blocking: local debrief & transcription succeed even if cloud upload is offline
        });
    }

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
      setMicMessage(res?.note || 'Debrief extracted and queued for CRM Stage 1.');
    } catch (err) {
      commitDebriefAndSyncCrm(params.mode, params.fallbackTranscript, params.durationSec, params.extraRecord);
      setDebriefModeBadge('fallback');
      setMicMessage(
        err instanceof Error
          ? `${err.message} — saved debrief locally.`
          : 'Debrief captured locally and queued for CRM Stage 1.'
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
    setRecapActioned(true);
    setCopiedNotice(true);
    setTimeout(() => setCopiedNotice(false), 2000);
  };

  // E9: Inline Recap Wording Edits (English & Arabic)
  const MEDDPICC_LETTERS: MeddpiccLetter[] = ['M', 'E', 'D1', 'D2', 'P', 'I', 'C1', 'C2'];

  const handleUpdateRecapField = (
    field: 'subjectEn' | 'subjectAr' | 'greetingEn' | 'greetingAr' | 'closingEn' | 'closingAr',
    value: string
  ) => {
    setRecapActioned(true);
    onUpdateAccount((acc) => ({
      ...acc,
      recap: {
        ...acc.recap,
        [field]: value,
        nativeSpeakerReviewed: field.endsWith('Ar') ? false : acc.recap.nativeSpeakerReviewed,
      },
    }));
  };

  const handleUpdateRecapBullet = (pointId: string, lang: 'en' | 'ar', value: string) => {
    setRecapActioned(true);
    onUpdateAccount((acc) => ({
      ...acc,
      recap: {
        ...acc.recap,
        nativeSpeakerReviewed: lang === 'ar' ? false : acc.recap.nativeSpeakerReviewed,
        points: acc.recap.points.map((pt) =>
          pt.id === pointId
            ? {
                ...pt,
                english: lang === 'en' ? value : pt.english,
                arabic: lang === 'ar' ? value : pt.arabic,
              }
            : pt
        ),
      },
    }));
  };

  const handleUpdateRecapBulletLetter = (pointId: string, letter: MeddpiccLetter) => {
    onUpdateAccount((acc) => ({
      ...acc,
      recap: {
        ...acc.recap,
        points: acc.recap.points.map((pt) => (pt.id === pointId ? { ...pt, letter } : pt)),
      },
    }));
  };

  const handleAddRecapBullet = () => {
    setRecapActioned(true);
    const usedLetters = new Set(account.recap.points.map((p) => p.letter));
    const nextLetter = MEDDPICC_LETTERS.find((l) => !usedLetters.has(l)) || 'M';
    const newId = `rp-custom-${Date.now()}`;
    onUpdateAccount((acc) => ({
      ...acc,
      recap: {
        ...acc.recap,
        nativeSpeakerReviewed: recapLang === 'ar' ? false : acc.recap.nativeSpeakerReviewed,
        points: [
          ...acc.recap.points,
          {
            id: newId,
            letter: nextLetter,
            english: recapLang === 'en' ? '' : 'New agreed priority or next step...',
            arabic: recapLang === 'ar' ? '' : 'أولوية متفق عليها أو خطوة تالية...',
            backTranslation: 'Custom point edited directly by seller.',
            glossaryTerms: [],
          },
        ],
      },
    }));
  };

  const handleDeleteRecapBullet = (pointId: string) => {
    setRecapActioned(true);
    onUpdateAccount((acc) => ({
      ...acc,
      recap: {
        ...acc.recap,
        points: acc.recap.points.filter((pt) => pt.id !== pointId),
      },
    }));
  };

  const handleToggleEditRecap = () => {
    if (isEditingRecap) {
      // Trim completely blank custom bullets on exit so exports stay clean
      onUpdateAccount((acc) => ({
        ...acc,
        recap: {
          ...acc.recap,
          points: acc.recap.points.filter(
            (pt) => pt.english.trim().length > 0 || pt.arabic.trim().length > 0
          ),
        },
      }));
      setRecapActioned(true);
      setIsEditingRecap(false);
    } else {
      setIsEditingRecap(true);
    }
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

    if (authUser && replyShotBase64) {
      void uploadMediaToCloud(authUser, {
        accountId: account.id,
        kind: 'photo',
        base64Data: replyShotBase64,
        mimeType: replyShotMimeType || 'image/png',
        fileName: replyShotName || undefined,
      }).catch(() => {
        // Non-blocking screenshot archive
      });
    }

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

  const debriefDone = Boolean(account.debrief.transcript);
  const recapReadyAndReviewed =
    account.recap.points.length > 0 &&
    (recapActioned || account.recap.nativeSpeakerReviewed || account.recap.parsedPoints.length > 0);
  const replyVerified = account.recap.parsedPoints.length > 0;

  return (
    <div className="space-y-4">
      {/* Purpose-Driven 3-Step Horizontal Flow Strip (2A · 2B · 2C) */}
      <div className="glass-card rounded-2xl p-2 sm:p-2.5">
        <div className="grid grid-cols-3 keep-3-col gap-1.5 sm:gap-2">
          {(
            [
              {
                id: 'debrief',
                code: '2A',
                title: '2A · Capture Debrief',
                shortTitle: '2A · Debrief',
                sub: 'Record voice or add notes',
                done: debriefDone,
              },
              {
                id: 'recap',
                code: '2B',
                title: '2B · Edit & Send Recap',
                shortTitle: '2B · Recap',
                sub: 'Review EN / AR draft',
                done: recapReadyAndReviewed,
              },
              {
                id: 'reply',
                code: '2C',
                title: '2C · Verify Buyer Reply',
                shortTitle: '2C · Reply',
                sub: 'Confirm points in writing',
                done: replyVerified,
              },
            ] as const
          ).map((step) => {
            const active = subTab === step.id;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => changeSubTab(step.id)}
                className={`group flex min-w-0 items-center gap-2 sm:gap-2.5 rounded-xl border px-2.5 py-2 sm:px-3.5 sm:py-2.5 text-left transition cursor-pointer ${
                  active
                    ? 'btn-claret border-transparent'
                    : 'border-[#DFD8CC] bg-[#FAF8F4]/80 text-[#5C5750] hover:border-[#C9A45C]/40 hover:bg-[#FAF8F4]'
                }`}
              >
                <span
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold transition ${
                    step.done
                      ? active
                        ? 'bg-[#14533C] text-[#FAF8F4] ring-1 ring-[#6ED3A5]/45'
                        : 'border border-[#14533C]/25 bg-[#EAF4EF] text-[#14533C]'
                      : active
                        ? 'border border-[#C9A45C]/35 bg-[#C9A45C]/20 text-[#E6CA8A]'
                        : 'border border-[#C9A45C]/30 bg-[#FBF5E8] text-[#8A6520]'
                  }`}
                >
                  {step.done ? <Check className="h-3.5 w-3.5" /> : step.code}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-[11px] sm:text-xs font-bold leading-tight ${
                      active ? 'text-[#FAF8F4]' : 'text-[#111114]'
                    }`}
                  >
                    <span className="mobile-only-view">{step.shortTitle}</span>
                    <span className="desktop-only-view">{step.title}</span>
                  </div>
                  <div
                    className={`desktop-only-view mt-0.5 truncate text-[11px] leading-tight ${
                      active ? 'text-[#C8C2B8]' : 'text-[#787168]'
                    }`}
                  >
                    {step.sub}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 2A: CAPTURE DEBRIEF (Voice Note Default Front-and-Center — Zero Nested 4-Tab Bar!) */}
      {subTab === 'debrief' && (
      <div className="glass-card animate-glass-in rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0">
            <span className="eyebrow-rule">
              Step 2A · Capture Debrief
            </span>
            <h2 className="font-display mt-1 text-2xl sm:text-[30px] font-bold leading-tight text-[#111114]">
              {captureMode === 'voice_note'
                ? 'Voice Note Debrief'
                : captureMode === 'consent_recording'
                  ? 'Record Live Call (Consent)'
                  : captureMode === 'photo_notes'
                    ? 'Scan Handwritten Notes Photo'
                    : 'Paste Call Transcript'}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#5C5750]">
              {captureMode === 'voice_note'
                ? 'Speak for 60 seconds after stepping out of the room — WhyLine structures buyer priorities, pains, and risks automatically.'
                : captureMode === 'consent_recording'
                  ? 'Explicit participant consent is required before recording — plays a spoken notice and logs timestamped audit metadata.'
                  : captureMode === 'photo_notes'
                    ? 'Snap or upload notebook photos from the meeting — unclear handwriting is flagged as [unclear], never guessed.'
                    : 'Paste a transcript or summary from your call tool — WhyLine never joins live customer calls.'}
            </p>
          </div>

          {captureMode !== 'voice_note' && (
            <button
              type="button"
              disabled={isRecording || processingDebrief}
              onClick={() => setCaptureMode('voice_note')}
              className="btn-parchment compact-pill inline-flex shrink-0 items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#111114] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#8A6520]" />
              Back to Voice Note
            </button>
          )}
        </div>

        {/* Voice-Note & Consent-Gated Recorder Studio Card in Piano-Lacquer Obsidian */}
        {(captureMode === 'voice_note' || captureMode === 'consent_recording') && (
          <div className="claret-velvet-hero relative mt-3.5 overflow-hidden rounded-2xl p-4 sm:p-5 text-[#FAF8F4]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-[#14533C]/30 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 left-1/4 h-24 w-44 bg-[#C9A45C]/18 blur-3xl"
            />

            <div className="relative flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="eyebrow-rule !text-[#E6CA8A]">
                  {captureMode === 'voice_note' ? 'GCC Voice-Note Studio' : 'Consent-Gated Studio'}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-[#C9A45C]/30 bg-[#18171B]/75 px-2 py-0.5 text-[10px] font-semibold text-[#E6CA8A] backdrop-blur-md">
                  AR / EN STT
                </span>
              </div>

              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#48B485]/35 bg-[#14533C]/45 px-2.5 py-0.5 text-[10.5px] font-semibold text-[#EAF4EF] backdrop-blur-md">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#6ED3A5]" />
                {captureMode === 'consent_recording'
                  ? consentChecked
                    ? 'Consent verified'
                    : 'Consent locked'
                  : 'Private UAE storage'}
              </span>
            </div>

            <p className="relative mt-1.5 text-xs leading-snug text-[#C8C2B8]">
              {captureMode === 'voice_note'
                ? 'Speak naturally in Gulf Arabic, English, or mixed AR/EN. Priorities, pains, and risks structure automatically.'
                : 'Requires explicit verbal or written participant consent. Plays a spoken notice & logs timestamped consent record.'}
            </p>

            {/* Consent Gate (Behaviour 3 + E8 Spoken Consent Notice & Audit Metadata) */}
            {captureMode === 'consent_recording' && (
              <div className="relative mt-3 space-y-2">
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#C9A45C]/35 bg-[#111114]/55 p-3 text-xs text-[#FAF8F4] backdrop-blur-md">
                  <input
                    type="checkbox"
                    checked={consentChecked}
                    onChange={(e) => setConsentChecked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#C9A45C] accent-[#C9A45C]"
                  />
                  <span className="min-w-0 leading-snug">
                    <strong className="text-[#E6CA8A]">Consent gate required:</strong> All participants gave explicit consent; stays in UAE private storage with zero AI training.
                  </span>
                </label>

                {(spokenConsentNoticeActive || account.debrief.consentAudit) && (
                  <div className="claret-refracted-bar flex flex-wrap items-center justify-between gap-1.5 rounded-xl px-3 py-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#48B485]/40 bg-[#14533C]/50 px-2 py-0.5 text-[10px] font-bold text-[#EAF4EF]">
                        <Volume2 className="h-3 w-3 text-[#6ED3A5]" />
                        Spoken notice played
                      </span>
                      {account.debrief.consentAudit && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#FAF8F4]">
                          <Clock className="h-3 w-3 text-[#E6CA8A]" />
                          {account.debrief.consentAudit.tickedAt}
                        </span>
                      )}
                    </div>
                    {account.debrief.consentAudit && (
                      <span className="text-[10.5px] font-medium text-[#C8C2B8] truncate">
                        {account.debrief.consentAudit.attendees}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Studio Recording Controls — Record/Stop + Upload Audio */}
            <div className="relative mt-3.5 flex flex-wrap items-center gap-2">
              {!isRecording ? (
                <button
                  type="button"
                  disabled={!canRecord || processingDebrief}
                  onClick={startRecording}
                  className="btn-champagne inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  <Mic className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {captureMode === 'voice_note' ? 'Record Voice Note' : 'Record Live Call (Consent)'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] border border-[#E88A98]/45 bg-[#8C2434] px-4 py-2 text-xs font-bold text-[#FAF8F4] shadow-lg hover:bg-[#A32B3D] cursor-pointer"
                >
                  <MicOff className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                  <span>Stop ({recordSeconds}s)</span>
                </button>
              )}

              <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-[#C9A45C]/30 bg-[#18171B]/75 px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] backdrop-blur-md transition hover:border-[#C9A45C]/55 hover:bg-[#18171B]">
                {processingDebrief ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E6CA8A]" />
                ) : (
                  <Upload className="h-3.5 w-3.5 shrink-0 text-[#E6CA8A]" />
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
                        fileName: f.name,
                        fallbackTranscript: fallback,
                      });
                    }
                  }}
                />
              </label>
            </div>

            {!canRecord && (
              <p className="relative mt-2 text-[11px] font-semibold text-[#E6CA8A]">
                Tick the consent box above to unlock recording.
              </p>
            )}
            {isRecording && captureMode === 'consent_recording' && spokenConsentNoticeActive && (
              <div className="relative mt-2">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-[#48B485]/40 bg-[#14533C]/50 px-2.5 py-1 text-[11px] font-bold text-[#EAF4EF]">
                  <Volume2 className="h-3.5 w-3.5 animate-pulse text-[#6ED3A5]" />
                  Spoken consent notice played
                </span>
              </div>
            )}
          </div>
        )}

        {/* Quiet Secondary Switcher Strip — Replaces 3rd-Layer Competing Tabs */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#DFD8CC] bg-[#F5F1E9]/75 px-3 py-2 text-xs">
          <span className="text-[11px] font-semibold text-[#787168] mr-1">
            Or add notes another way:
          </span>
          {(
            [
              {
                mode: 'consent_recording' as const,
                label: 'Record Live Call (Consent)',
                icon: ShieldCheck,
              },
              {
                mode: 'photo_notes' as const,
                label: 'Scan Notes Photo',
                icon: Camera,
              },
              {
                mode: 'remote_call' as const,
                label: 'Paste Call Transcript',
                icon: Video,
              },
            ] as const
          ).map(({ mode, label, icon: Icon }) => {
            const isCurrent = captureMode === mode;
            return (
              <button
                key={mode}
                type="button"
                disabled={(isRecording || processingDebrief) && !isCurrent}
                onClick={() => {
                  if (isRecording || processingDebrief) return;
                  setCaptureMode(isCurrent ? 'voice_note' : mode);
                }}
                className={`compact-pill inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  isCurrent
                    ? 'border-[#C9A45C]/50 bg-[#18171B] text-[#E6CA8A]'
                    : 'border-[#DFD8CC] bg-[#FAF8F4] text-[#5C5750] hover:border-[#C9A45C]/45 hover:text-[#111114]'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Photo of Handwritten Notes Mode */}
        {captureMode === 'photo_notes' && (
          <div className="mt-4 glass-inset rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#111114]">
                <Camera className="h-4 w-4 text-[#9A742B]" />
                Snap or Upload Handwritten Meeting Notes
              </div>
              <span className="text-[11px] text-[#787168]">Unclear words are marked [unclear] — never guessed.</span>
            </div>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#C9A45C]/50 bg-[#FAF8F4] p-5 text-xs font-semibold text-[#8A6520] transition hover:bg-[#FBF5E8]/70">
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
                      fileName: file.name,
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
              <div className="flex items-center gap-2 text-xs font-bold text-[#111114]">
                <Video className="h-4 w-4 text-[#9A742B]" />
                Paste Transcript from Your Call Tool (WhyLine does not join calls)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {['Teams', 'Zoom', 'Google Meet', 'Gong', 'Granola'].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setRemoteTool(t)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                      remoteTool === t ? 'btn-claret' : 'border border-[#DFD8CC] bg-[#FAF8F4] text-[#5C5750]'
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
              className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] p-3 text-xs text-[#111114] outline-none focus:border-[#C9A45C]/70"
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
          <div className="glass-tint-violet mt-3 flex items-center gap-2 rounded-xl border-[#C9A45C]/30 px-3.5 py-2.5 text-xs font-semibold text-[#8A6520]">
            <Loader2 className="h-4 w-4 animate-spin text-[#9A742B]" />
            Running {sttLive || llmLive ? 'live STT & AI debrief extraction' : 'structured debrief extraction'}...
          </div>
        )}

        {micMessage && !processingDebrief && (
          <div
            className={`mt-3 flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
              debriefModeBadge === 'live'
                ? 'glass-tint-sky border-[#14533C]/25 text-[#14533C]'
                : 'glass-tint-violet border-[#C9A45C]/35 text-[#8A6520]'
            }`}
          >
            {debriefModeBadge && (
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  debriefModeBadge === 'live' ? 'bg-[#14533C] text-[#FAF8F4]' : 'bg-[#18171B] text-[#E6CA8A]'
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
            <div className="glass-inset rounded-2xl border-[#C9A45C]/28 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8A6520]">
                  Structured Debrief Summary (Stage 1: Rep Says)
                </div>
                <span className="text-[10px] font-semibold text-[#787168]">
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
                          ? 'border-[#14533C]/25 bg-[#EAF4EF] text-[#14533C]'
                          : chip.status === 'Rejected'
                            ? 'border-[#8C2434]/22 bg-[#FAF0F1] text-[#8C2434]'
                            : 'border-[#C9A45C]/35 bg-[#FBF5E8] text-[#8A6520]';
                      const pill =
                        chip.status === 'Confirmed'
                          ? 'bg-[#14533C] text-[#FAF8F4]'
                          : chip.status === 'Rejected'
                            ? 'bg-[#8C2434] text-[#FAF8F4]'
                            : 'bg-[#9A742B] text-[#FAF8F4]';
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
                <div className="text-xs font-bold text-[#111114]">Buyer Priorities</div>
                <ul className="mt-1 space-y-1 text-xs text-[#5C5750]">
                  {account.debrief.structuredSummary.buyerPriorities.map((p, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#14533C]" /> {p}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="text-xs font-bold text-[#111114]">Commitments &amp; Open Risks</div>
                <ul className="mt-1 space-y-1 text-xs text-[#5C5750]">
                  {account.debrief.structuredSummary.commitments.map((c, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A742B]" /> {c}
                    </li>
                  ))}
                  {account.debrief.structuredSummary.openRisks.map((r, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-[#8A6520]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A742B]" /> {r}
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
                className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-[#FAF8F4]/70 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#787168]">
                    <span>Raw Transcript</span>
                    <span className="rounded-md border border-[#C9A45C]/30 bg-[#FBF5E8] px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-[#8A6520]">
                      {account.debrief.languageDetected}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#787168] tabular-nums">
                    {account.debrief.durationSec}s · {account.debrief.recordedAt}
                  </div>
                </div>
                <span className="btn-parchment inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111114]">
                  {transcriptOpen ? 'Hide' : 'Read'}
                  {transcriptOpen ? <ChevronUp className="h-3.5 w-3.5 text-[#8A6520]" /> : <ChevronDown className="h-3.5 w-3.5 text-[#8A6520]" />}
                </span>
              </button>

              {account.debrief.consentAudit && (
                <div className="mx-4 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#14533C]/25 bg-[#EAF4EF] px-3 py-1.5 text-[11px] text-[#14533C]">
                  <Volume2 className="h-3.5 w-3.5 shrink-0 text-[#19674B]" />
                  <span className="font-semibold">Consent audit:</span>
                  <span>{account.debrief.consentAudit.tickedAt}</span>
                  <span className="text-[#19674B]">· {account.debrief.consentAudit.attendees}</span>
                </div>
              )}

              {transcriptOpen ? (
                <div className="animate-accordion border-t border-[#DFD8CC] px-4 pb-4 pt-3">
                  <p
                    dir="auto"
                    className="font-arabic text-sm leading-relaxed text-[#111114]"
                  >
                    {account.debrief.transcript}
                  </p>
                </div>
              ) : (
                <div className="border-t border-[#DFD8CC] px-4 py-2.5">
                  <p dir="auto" className="font-arabic line-clamp-2 text-xs text-[#5C5750]">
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
                className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left transition hover:bg-[#FAF8F4]/70 cursor-pointer"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#5C5750]">
                    Audit Extracted Points ({account.debrief.tookItems.length})
                  </span>
                  <span className="rounded-md border border-[#C9A45C]/35 bg-[#FBF5E8] px-2 py-0.5 text-[10px] font-bold text-[#8A6520] tabular-nums">
                    {buyerSaidCount} Buyer said
                  </span>
                  <span className="rounded-md border border-[#DFD8CC] bg-[#F5F1E9] px-2 py-0.5 text-[10px] font-bold text-[#5C5750] tabular-nums">
                    {guessCount} Still a guess
                  </span>
                </div>
                <span className="btn-parchment inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#111114]">
                  {auditPointsOpen ? 'Collapse' : 'Audit points'}
                  {auditPointsOpen ? <ChevronUp className="h-3.5 w-3.5 text-[#8A6520]" /> : <ChevronDown className="h-3.5 w-3.5 text-[#8A6520]" />}
                </span>
              </button>

              {auditPointsOpen && (
                <div className="animate-accordion border-t border-[#DFD8CC] p-3.5 space-y-2">
                  <div className="text-[11px] text-[#787168]">
                    Tap any pill to toggle between <strong className="text-[#111114]">Buyer said</strong> and <strong className="text-[#111114]">Still a guess</strong>.
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {account.debrief.tookItems.map((item) => (
                      <div key={item.id} className="rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] flex items-start gap-2.5 p-3 text-xs">
                        <button
                          type="button"
                          onClick={() => handleToggleTookTag(item.id)}
                          className={`compact-pill shrink-0 rounded-md border px-2.5 py-0.5 text-[10px] font-bold transition cursor-pointer ${
                            item.tag === 'Buyer said'
                              ? 'border-[#C9A45C]/40 bg-[#FBF5E8] text-[#8A6520]'
                              : 'border-[#DFD8CC] bg-[#F5F1E9] text-[#5C5750]'
                          }`}
                          title="Click to toggle Buyer said / Still a guess"
                        >
                          {item.tag}
                        </button>
                        <div className="text-[#5C5750] leading-snug">
                          <strong className="text-[#111114]">{item.field}:</strong> {item.text}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
        <div className="mt-5 flex items-center justify-end border-t border-[#DFD8CC] pt-4">
          <button
            type="button"
            onClick={() => changeSubTab('recap')}
            className="btn-sage inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs font-semibold cursor-pointer"
          >
            Continue to Edit &amp; Send Recap <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      )}

      {/* SECTION 2B: EDIT & SEND RECAP (EN / AR RTL + INLINE EDITING E9 + BACK-TRANSLATION + SIDE-BY-SIDE CONFIRMATION LADDER) */}
      {subTab === 'recap' && (
      <div className="animate-glass-in grid items-start gap-4 lg:grid-cols-12">
        <div className="glass-card rounded-2xl p-4 sm:p-6 lg:col-span-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="eyebrow-rule">Step 2B · Edit &amp; Send Recap</span>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl sm:text-[28px] font-bold leading-tight text-[#111114]">Bilingual Follow-Up Recap</h2>
              <span
                title="Behaviour 4: WhyLine prepares the draft; you review and send from your own Gmail, Outlook, or WhatsApp."
                className="inline-flex items-center gap-1 rounded-md border border-[#14533C]/25 bg-[#EAF4EF] px-2 py-0.5 text-[10.5px] font-semibold text-[#14533C]"
              >
                <ShieldCheck className="h-3 w-3 shrink-0 text-[#19674B]" /> Never sent automatically
              </span>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-[#5C5750]">
              Review or fine-tune the English and RTL Arabic draft, then open it in Gmail, Outlook, or WhatsApp to send yourself.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleEditRecap}
              className={`compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold transition cursor-pointer ${
                isEditingRecap ? 'btn-sage' : 'btn-parchment text-[#111114]'
              }`}
            >
              {isEditingRecap ? (
                <>
                  <Check className="h-3.5 w-3.5" /> Done Editing
                </>
              ) : (
                <>
                  <Pencil className="h-3.5 w-3.5 text-[#8A6520]" /> Edit Wording
                </>
              )}
            </button>

            <button
              type="button"
              disabled={regeneratingRecap}
              onClick={handleRegenerateRecap}
              className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#111114] cursor-pointer disabled:opacity-50"
            >
              {regeneratingRecap ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8A6520]" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5 text-[#8A6520]" />
              )}
              {regeneratingRecap ? 'Regenerating...' : 'Regenerate EN/AR'}
            </button>

            <div className="glass-pill inline-flex rounded-xl p-1">
              <button
                type="button"
                onClick={() => setRecapLang('en')}
                className={`compact-pill rounded-[9px] px-3 sm:px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  recapLang === 'en' ? 'btn-claret' : 'text-[#5C5750] hover:text-[#111114]'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setRecapLang('ar')}
                className={`compact-pill inline-flex items-center gap-1 rounded-[9px] px-3 sm:px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  recapLang === 'ar' ? 'btn-claret' : 'text-[#5C5750] hover:text-[#111114]'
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
                ? 'glass-tint-sky border-[#14533C]/25 text-[#14533C]'
                : 'glass-tint-violet border-[#C9A45C]/35 text-[#8A6520]'
            }`}
          >
            {recapModeBadge && (
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  recapModeBadge === 'live' ? 'bg-[#14533C] text-[#FAF8F4]' : 'bg-[#18171B] text-[#E6CA8A]'
                }`}
              >
                {recapModeBadge === 'live' ? 'Live AI' : 'Smart Local'}
              </span>
            )}
            <span className="flex-1">{recapStatusNote}</span>
          </div>
        )}

        {isEditingRecap && (
          <div className="glass-tint-sky mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#14533C]/25 px-3.5 py-2 text-xs text-[#14533C]">
            <span>
              <strong>Inline edit active ({recapLang === 'en' ? 'English' : 'العربية'}):</strong>{' '}
              Every edit saves directly into your draft and exports immediately to Copy, Gmail, Outlook, and WhatsApp.
            </span>
          </div>
        )}

        {/* Recap Preview / Inline-Editable Card (Roadmap E9) */}
        <div
          dir={recapLang === 'ar' ? 'rtl' : 'ltr'}
          className={`glass-inset mt-3.5 rounded-2xl border-[#C9A45C]/28 p-3.5 sm:p-5 ${recapLang === 'ar' ? 'font-arabic text-right' : ''}`}
        >
          {/* Subject */}
          <div className="border-b border-[#DFD8CC] pb-2.5 text-xs font-bold text-[#5C5750] break-words">
            {isEditingRecap ? (
              <label className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                <span className="shrink-0">{recapLang === 'en' ? 'Subject:' : 'الموضوع:'}</span>
                <input
                  type="text"
                  value={recapLang === 'en' ? account.recap.subjectEn : account.recap.subjectAr}
                  onChange={(e) =>
                    handleUpdateRecapField(
                      recapLang === 'en' ? 'subjectEn' : 'subjectAr',
                      e.target.value
                    )
                  }
                  className="w-full rounded-lg border border-[#DFD8CC] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#111114] outline-none focus:border-[#C9A45C]/70 focus:ring-2 focus:ring-[#C9A45C]/15"
                />
              </label>
            ) : (
              <>
                {recapLang === 'en' ? 'Subject: ' : 'الموضوع: '}
                <span className="text-[#111114]">{recapSubject}</span>
              </>
            )}
          </div>

          {/* Greeting */}
          {isEditingRecap ? (
            <textarea
              rows={2}
              value={recapLang === 'en' ? account.recap.greetingEn : account.recap.greetingAr}
              onChange={(e) =>
                handleUpdateRecapField(
                  recapLang === 'en' ? 'greetingEn' : 'greetingAr',
                  e.target.value
                )
              }
              aria-label={recapLang === 'en' ? 'English greeting' : 'Arabic greeting'}
              className="mt-2.5 w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] p-2.5 text-xs sm:text-sm leading-relaxed text-[#5C5750] outline-none focus:border-[#C9A45C]/70 focus:ring-2 focus:ring-[#C9A45C]/15"
            />
          ) : (
            <p className="mt-2.5 text-xs sm:text-sm leading-relaxed text-[#5C5750] break-words">
              {recapLang === 'en' ? account.recap.greetingEn : account.recap.greetingAr}
            </p>
          )}

          {/* Bullets (Inline-Editable for both EN and AR) */}
          <ol className="mt-2.5 space-y-2 text-xs sm:text-sm leading-relaxed text-[#111114]">
            {account.recap.points.map((pt, idx) => (
              <li
                key={pt.id}
                onClick={!isEditingRecap ? () => setIsEditingRecap(true) : undefined}
                title={!isEditingRecap ? 'Click to edit wording inline' : undefined}
                className={`rounded-xl bg-[#FAF8F4] p-2.5 sm:p-3 border transition ${
                  isEditingRecap
                    ? 'border-[#C9A45C]/50 ring-1 ring-[#C9A45C]/18'
                    : 'border-[#DFD8CC] hover:border-[#C9A45C]/45 cursor-pointer group'
                }`}
              >
                <div className="flex items-start gap-2">
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[#C9A45C]/35 bg-[#18171B] text-[11px] font-bold text-[#E6CA8A] mt-0.5">
                    {idx + 1}
                  </span>

                  {isEditingRecap ? (
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <textarea
                        rows={2}
                        dir={recapLang === 'ar' ? 'rtl' : 'ltr'}
                        value={recapLang === 'en' ? pt.english : pt.arabic}
                        onChange={(e) => handleUpdateRecapBullet(pt.id, recapLang, e.target.value)}
                        placeholder={
                          recapLang === 'en'
                            ? 'Write recap priority or commitment...'
                            : 'اكتب الأولوية أو الخطوة المتفق عليها...'
                        }
                        className="w-full rounded-lg border border-[#DFD8CC] bg-[#F5F1E9] px-2.5 py-1.5 text-xs sm:text-sm leading-relaxed text-[#111114] outline-none focus:border-[#C9A45C]/70 focus:bg-[#FAF8F4]"
                      />
                    </div>
                  ) : (
                    <span className="min-w-0 flex-1 break-words">
                      {recapLang === 'en' ? pt.english : pt.arabic}
                    </span>
                  )}

                  {isEditingRecap ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <select
                        aria-label={`Qualification letter for bullet ${idx + 1}`}
                        value={pt.letter}
                        onChange={(e) =>
                          handleUpdateRecapBulletLetter(pt.id, e.target.value as MeddpiccLetter)
                        }
                        className="rounded-md border border-[#DFD8CC] bg-[#F5F1E9] px-1.5 py-1 text-[10.5px] font-bold text-[#111114] outline-none focus:border-[#C9A45C]/70 cursor-pointer"
                      >
                        {MEDDPICC_LETTERS.map((l) => (
                          <option key={l} value={l}>
                            {l}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleDeleteRecapBullet(pt.id)}
                        aria-label={`Delete bullet ${idx + 1}`}
                        title="Remove bullet"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#8C2434]/22 bg-[#FAF0F1] text-[#8C2434] transition hover:bg-[#F5E0E3] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="rounded-md border border-[#DFD8CC] bg-[#F5F1E9] px-1.5 py-0.5 text-[10px] font-bold text-[#5C5750]">
                        {pt.letter}
                      </span>
                      <Pencil className="h-3 w-3 text-[#787168] opacity-0 transition group-hover:opacity-100" />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>

          {isEditingRecap && (
            <div className="mt-2.5 flex justify-start">
              <button
                type="button"
                onClick={handleAddRecapBullet}
                className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#111114] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[#8A6520]" />
                {recapLang === 'en' ? 'Add Bullet' : 'إضافة نقطة'}
              </button>
            </div>
          )}

          {/* Closing */}
          {isEditingRecap ? (
            <textarea
              rows={2}
              value={recapLang === 'en' ? account.recap.closingEn : account.recap.closingAr}
              onChange={(e) =>
                handleUpdateRecapField(
                  recapLang === 'en' ? 'closingEn' : 'closingAr',
                  e.target.value
                )
              }
              aria-label={recapLang === 'en' ? 'English closing' : 'Arabic closing'}
              className="mt-2.5 w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] p-2.5 text-xs sm:text-sm leading-relaxed text-[#5C5750] outline-none focus:border-[#C9A45C]/70 focus:ring-2 focus:ring-[#C9A45C]/15"
            />
          ) : (
            <p className="mt-2.5 text-xs sm:text-sm text-[#5C5750] break-words">
              {recapLang === 'en' ? account.recap.closingEn : account.recap.closingAr}
            </p>
          )}
        </div>

        {/* Arabic Standard Spec 09 Back-Translation Verification (Collapsed by default) */}
        {recapLang === 'ar' && (
          <div className="glass-tint-violet mt-4 rounded-2xl border-[#C9A45C]/30 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#8A6520]">
                <Languages className="h-4 w-4 shrink-0 text-[#9A742B]" />
                Arabic Accuracy Check (Glossary &amp; Back-Translation)
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#8A6520]">
                  <input
                    type="checkbox"
                    checked={account.recap.nativeSpeakerReviewed}
                    onChange={(e) =>
                      onUpdateAccount((acc) => ({
                        ...acc,
                        recap: { ...acc.recap, nativeSpeakerReviewed: e.target.checked },
                      }))
                    }
                    className="h-3.5 w-3.5 rounded accent-[#18171B]"
                  />
                  Native speaker reviewed
                </label>
                <button
                  type="button"
                  onClick={() => setShowBackTranslation((v) => !v)}
                  aria-expanded={showBackTranslation}
                  className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold text-[#111114] cursor-pointer"
                >
                  {showBackTranslation
                    ? 'Hide back-translation parity check'
                    : 'View back-translation parity check'}
                  {showBackTranslation ? (
                    <ChevronUp className="h-3.5 w-3.5 text-[#8A6520]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-[#8A6520]" />
                  )}
                </button>
              </div>
            </div>

            {showBackTranslation && (
              <div className="animate-accordion mt-3 space-y-2">
                {account.recap.points.map((pt, idx) => (
                  <div key={pt.id} className="rounded-xl border border-[#C9A45C]/28 bg-[#FAF8F4] p-3 text-xs">
                    <div className="grid gap-2 md:grid-cols-2">
                      <div>
                        <span className="font-bold text-[#787168]">Original EN #{idx + 1}:</span>
                        <p className="mt-0.5 text-[#5C5750]">{pt.english}</p>
                      </div>
                      <div>
                        <span className="font-bold text-[#8A6520]">Back-translated from AR:</span>
                        <p className="mt-0.5 text-[#111114]">{pt.backTranslation}</p>
                      </div>
                    </div>
                    {pt.glossaryTerms.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[#DFD8CC] pt-2">
                        {pt.glossaryTerms.map((g, gi) => (
                          <span key={gi} className="rounded-md border border-[#C9A45C]/30 bg-[#FBF5E8] px-2.5 py-0.5 text-[11px] font-medium text-[#8A6520]">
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
        <p className="mt-4 text-[11px] font-medium text-[#5C5750]">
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
            onClick={() => setRecapActioned(true)}
            title="Open Draft in Gmail (You Send)"
            className="btn-parchment touch-cta inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-semibold text-[#111114] transition"
          >
            <Mail className="h-3.5 w-3.5 shrink-0 text-[#9A742B]" />
            <span className="truncate">Gmail</span>
            <ExternalLink className="h-3 w-3 shrink-0 text-[#787168]" />
          </a>
          <a
            href={outlookHref}
            onClick={() => setRecapActioned(true)}
            title="Open Draft in Outlook (You Send)"
            className="btn-parchment touch-cta inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-semibold text-[#111114] transition"
          >
            <Mail className="h-3.5 w-3.5 shrink-0 text-[#18171B]" />
            <span className="truncate">Outlook</span>
          </a>
          <a
            href={whatsappHref}
            target="_blank"
            rel="noreferrer"
            onClick={() => setRecapActioned(true)}
            title="Open Draft in WhatsApp (You Send)"
            className="btn-sage touch-cta inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-xs font-semibold transition"
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">WhatsApp</span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-80" />
          </a>
        </div>
        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#DFD8CC] pt-4">
          <button
            type="button"
            onClick={() => changeSubTab('debrief')}
            className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#5C5750] cursor-pointer"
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
        <aside className="glass-tint-violet rounded-2xl border-[#C9A45C]/30 p-4 sm:p-5 lg:col-span-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#8A6520]">
                  <ListChecks className="h-3.5 w-3.5 shrink-0 text-[#9A742B]" />
                  Confirmation per Priority
                </span>
                <span className="rounded-md border border-[#C9A45C]/35 bg-[#FAF8F4] px-2 py-0.5 text-[10px] font-bold text-[#8A6520]">
                  {account.recap.points.length} rungs
                </span>
              </div>
              <p className="mt-1 text-xs text-[#5C5750]">
                Only written buyer replies move priorities up the ladder.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLadderOpen((v) => !v)}
              aria-expanded={ladderOpen}
              className="mobile-only-flex btn-parchment compact-pill shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-[#8A6520] cursor-pointer"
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
              let rungStyle = 'border-[#C9A45C]/35 bg-[#FBF5E8] text-[#8A6520]';
              let rungDot = 'bg-[#18171B]';
              let rungLevel = 2;
              let rungHint = 'In recap — waiting for written buyer reply.';

              if (parsed?.verdict === 'Correction') {
                rungLabel = 'Corrected';
                rungStyle = 'border-[#C9A45C]/45 bg-[#FBF5E8] text-[#8A6520]';
                rungDot = 'bg-[#C49A45]';
                rungLevel = 3;
                rungHint = 'Buyer adjusted scope or figure — dropped to Buyer stated.';
              } else if (parsed?.verdict === 'Not a priority') {
                rungLabel = 'Not a priority';
                rungStyle = 'border-[#8C2434]/22 bg-[#FAF0F1] text-[#8C2434]';
                rungDot = 'bg-[#8C2434]';
                rungLevel = 1;
                rungHint = 'Buyer flagged as out of scope.';
              } else if (parsed?.verdict === 'Confirmed' || letterStatus === 'Confirmed') {
                rungLabel = 'Confirmed';
                rungStyle = 'border-[#14533C]/25 bg-[#EAF4EF] text-[#14533C]';
                rungDot = 'bg-[#14533C]';
                rungLevel = 4;
                rungHint = 'Confirmed in writing by the buyer.';
              }

              return (
                <div
                  key={pt.id}
                  className="rounded-xl border border-[#C9A45C]/28 bg-[#FAF8F4]/92 p-3.5 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#FBF5E8] border border-[#C9A45C]/35 text-[10px] font-bold text-[#8A6520]">
                        {idx + 1}
                      </span>
                      <span className="rounded-md border border-[#DFD8CC] bg-[#F5F1E9] px-1.5 py-0.5 text-[10px] font-bold text-[#5C5750]">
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
                  <p className="mt-2 line-clamp-2 text-xs font-medium leading-snug text-[#111114]">
                    {pt.english}
                  </p>
                  <div className="mt-2.5 flex items-center gap-1">
                    {[1, 2, 3, 4].map((stepNum) => (
                      <span
                        key={stepNum}
                        className={`h-1.5 flex-1 rounded-sm ${
                          stepNum <= rungLevel ? rungDot : 'bg-[#E5DFD3]'
                        }`}
                      />
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-[#787168]">{rungHint}</p>
                </div>
              );
            })}

            {/* Open risks shown as Guessed — Not in the recap */}
            {account.debrief.structuredSummary.openRisks.slice(0, 2).map((risk, rIdx) => (
              <div
                key={`risk-rung-${rIdx}`}
                className="rounded-xl border border-dashed border-[#C9A45C]/45 bg-[#FAF8F4]/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#787168]">
                    Open risk
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#DFD8CC] bg-[#F5F1E9] px-2 py-0.5 text-[10px] font-bold text-[#5C5750]">
                    <span className="h-1.5 w-1.5 rounded-[2px] bg-[#C7BFA9]" />
                    Guessed
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-snug text-[#5C5750]">{risk}</p>
                <p className="mt-1.5 text-[11px] font-medium text-[#8A6520]">
                  Not in the recap. Test at the session.
                </p>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => changeSubTab('reply')}
            className="btn-parchment flex w-full items-center justify-center gap-1.5 rounded-[10px] py-2.5 text-xs font-bold text-[#111114] cursor-pointer"
          >
            Paste Buyer Reply to Update Ladder <ArrowRight className="h-3.5 w-3.5 text-[#8A6520]" />
          </button>
        </aside>
      </div>
      )}

      {/* SECTION 2C: VERIFY BUYER REPLY (POINT-BY-POINT PARSER) */}
      {subTab === 'reply' && (
      <div className="glass-card animate-glass-in rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="eyebrow-rule">Step 2C · Verify Buyer Reply</span>
            <h2 className="font-display mt-1 text-2xl sm:text-[28px] font-bold leading-tight text-[#111114]">Buyer&rsquo;s Reply — Point by Point</h2>
            <p className="mt-1 text-xs sm:text-sm text-[#5C5750]">
              Paste the buyer&rsquo;s email or WhatsApp reply below — or upload a phone screenshot — to verify each priority point by point.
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
            className="btn-parchment compact-pill inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#111114] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#9A742B]" /> Insert Sample Buyer Reply
          </button>
        </div>

        <div className="mt-3.5">
          <textarea
            rows={4}
            value={replyInput}
            onChange={(e) => setReplyInput(e.target.value)}
            placeholder="Paste the buyer's email or WhatsApp reply here to verify each recap point..."
            className="w-full rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] p-3.5 text-xs sm:text-sm text-[#111114] placeholder:text-[#787168] outline-none focus:border-[#C9A45C]/70 focus:ring-4 focus:ring-[#C9A45C]/15"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="btn-parchment inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] font-semibold text-[#111114]">
                <ImagePlus className="h-3.5 w-3.5 text-[#9A742B]" />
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
              <span className="text-[11px] text-[#787168]">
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
                ? 'glass-tint-sky border-[#14533C]/25 text-[#14533C]'
                : 'glass-tint-violet border-[#C9A45C]/35 text-[#8A6520]'
            }`}
          >
            {replyModeBadge && (
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  replyModeBadge === 'live' ? 'bg-[#14533C] text-[#FAF8F4]' : 'bg-[#18171B] text-[#E6CA8A]'
                }`}
              >
                {replyModeBadge === 'live' ? 'Live AI' : 'Smart Local'}
              </span>
            )}
            <span className="flex-1">{replyParseNote}</span>
          </div>
        )}

        {appliedBanner && (
          <div className="glass-tint-sky mt-3 flex items-center gap-2 rounded-xl border border-[#14533C]/25 px-4 py-2.5 text-xs font-semibold text-[#14533C]">
            <CheckCircle2 className="h-4 w-4 text-[#19674B]" />
            {appliedBanner}
          </div>
        )}

        {account.recap.parsedPoints.length > 0 && (
          <div className="mt-4 space-y-2.5">
            {account.recap.parsedPoints.map((pt, idx) => {
              const letterRecord = account.qualification.letters[pt.letter];
              const isAlreadyApplied =
                Boolean(appliedPointIds[pt.recapPointId]) ||
                (letterRecord?.lastUpdatedBy === 'Seller click' &&
                  letterRecord?.evidence === pt.buyerQuote);
              return (
              <div key={pt.recapPointId} className="glass-inset min-w-0 rounded-2xl p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold ${
                        pt.verdict === 'Confirmed'
                          ? 'border-[#14533C] bg-[#14533C] text-[#FAF8F4]'
                          : pt.verdict === 'Correction'
                            ? 'border-[#C49A45] bg-[#FBF5E8] text-[#8A6520]'
                            : 'border-[#DFD8CC] bg-[#F5F1E9] text-[#5C5750]'
                      }`}
                    >
                      {pt.verdict === 'Confirmed' ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                    </span>
                    <span className="rounded-md border border-[#C9A45C]/35 bg-[#18171B] px-2 py-0.5 text-[11px] font-bold text-[#E6CA8A]">
                      Letter {pt.letter}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                        pt.verdict === 'Confirmed'
                          ? 'border-[#14533C]/25 bg-[#EAF4EF] text-[#14533C]'
                          : pt.verdict === 'Correction'
                            ? 'border-[#C9A45C]/35 bg-[#FBF5E8] text-[#8A6520]'
                            : 'border-[#DFD8CC] bg-[#F5F1E9] text-[#5C5750]'
                      }`}
                    >
                      {pt.verdict === 'Correction' ? 'Correction (→ Buyer stated)' : pt.verdict}
                    </span>
                  </div>

                  {pt.verdict === 'Not mentioned' ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#DFD8CC] bg-[#F5F1E9] px-2.5 py-1 text-[11px] font-semibold text-[#5C5750]">
                      No change ({pt.recommendedStatus})
                    </span>
                  ) : isAlreadyApplied ? (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[#14533C]/25 bg-[#EAF4EF] px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#14533C]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#19674B]" />
                      Applied to Wheel ✓
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleApplyParsedPoint(pt)}
                      className="btn-parchment compact-pill inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-[#111114] cursor-pointer"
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
                  <div className="min-w-0 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] p-3">
                    <div className="font-bold text-[#787168] uppercase tracking-[0.12em] text-[10px]">Recap Point</div>
                    <p className="mt-1 text-[#5C5750] break-words">{pt.recapSummary}</p>
                  </div>
                  <div className="min-w-0 rounded-xl border border-[#C9A45C]/28 bg-[#FAF8F4] p-3">
                    <div className="font-bold text-[#8A6520] uppercase tracking-[0.12em] text-[10px]">Buyer&rsquo;s Exact Quote</div>
                    <p className="mt-1 font-medium text-[#111114] break-words">&ldquo;{pt.buyerQuote}&rdquo;</p>
                    <p className="mt-1 text-[11px] text-[#787168] break-words">{pt.rationale}</p>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between gap-2 border-t border-[#DFD8CC] pt-4">
          <button
            type="button"
            onClick={() => changeSubTab('recap')}
            className="btn-parchment inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-xs font-semibold text-[#5C5750] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Recap
          </button>
          <button
            type="button"
            onClick={onNextStep}
            className="btn-sage inline-flex items-center gap-2 rounded-[10px] px-5 py-2.5 text-xs sm:text-sm font-semibold cursor-pointer"
          >
            Next: Qualify Deal <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
