import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AccountRecord, OutreachProspect, SellerProfile, SignalItem } from '../../types/whyline';
import { AccountLogo, ClaimBadge, GlassModal, LiquidGlassTrack, TimingBadge } from './UiPrimitives';
import { draftOutreachMessageLive, getStoredConnections } from '../../services/liveApiClient';
import { buildAccountDoNotRaiseMatcher } from '../../utils/doNotRaise';

interface OutreachMessageModalProps {
  open: boolean;
  onClose: () => void;
  account: AccountRecord | null;
  sellerProfile: SellerProfile;
  prospect?: OutreachProspect | null;
  onMarkSent?: (account: AccountRecord, channel: OutreachChannel, prospect?: OutreachProspect | null) => void;
}

export type OutreachChannel = 'email' | 'linkedin' | 'whatsapp' | 'call';
type OutreachAngle = 'signal' | 'proof' | 'direct';
type OutreachLang = 'en' | 'ar';

function cleanMarkup(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\s*\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function humanizeSourceName(raw?: string): string {
  const s = (raw || '').trim();
  if (!s) return 'recent public announcement';
  // If it looks like a raw domain (e.g., "mediaoffice.ae" or "www.consultancy-me.com"), convert to clean phrasing
  if (/^(?:https?:\/\/)?(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(s)) {
    return 'recent public announcement';
  }
  return s;
}

function resolveRecipientIdentity(
  account: AccountRecord,
  prospect?: OutreachProspect | null
): { fullName: string; title: string; label: string; firstName: string } {
  const briefName = account.brief.personProfile?.name?.trim() || '';
  const briefTitle = (account.brief.personProfile?.roleSubtitle || '')
    .split(/\s*[·|]\s*/)[0]
    .split(/,\s*/)[0]
    .trim();
  const isBriefRoleFallback = account.brief.personProfile?.matchType === 'role_fallback';

  const fullName =
    prospect?.fullName?.trim() ||
    (!isBriefRoleFallback && briefName ? briefName : '') ||
    account.meetingPersona;
  const title = prospect?.title?.trim() || briefTitle || account.meetingPersona;

  const isRoleLike = /^(ciso|cio|cto|cfo|ceo|coo|vp|svp|evp|head|chief|group|director|partner)/i.test(
    fullName.trim()
  );
  const firstName =
    fullName && !isRoleLike ? fullName.replace(/^(?:Dr|Eng)\.?\s+/i, '').split(/\s+/)[0] : '';

  const label =
    !isRoleLike && fullName && title && fullName.toLowerCase() !== title.toLowerCase()
      ? `${fullName} · ${title}`
      : title || fullName;

  return { fullName, title, label, firstName };
}

function isNoisyTriggerTitle(title?: string): boolean {
  const t = String(title || '').trim();
  if (!t || t.length < 10) return true;
  if (/^(?:home\s*page|about\s+us|contact\s+us|overview|index)$/i.test(t)) return true;
  if (
    /^(?:the\s+(?:most\s+recently\s+available|supplied|provided|given)\s+(?:financial|content|text|document|source|sources)|based\s+on\s+the\s+(?:supplied|provided)|no\s+(?:explicit|public)\s+mention|not\s+(?:disclosed|mentioned)\s+in\s+the)/i.test(
      t
    )
  ) {
    return true;
  }
  return false;
}

function parseSignalDateMs(rawDate?: string): number {
  const s = String(rawDate || '').trim();
  if (!s || /^(?:undated|recent|unknown|n\/a)$/i.test(s)) return 0;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : 0;
}

function pickBestOutreachSignal(
  signals: SignalItem[],
  account?: AccountRecord,
  sellerName?: string
): SignalItem | null {
  const matcher = account ? buildAccountDoNotRaiseMatcher(account, sellerName) : null;
  const safe = signals
    .filter((s) => {
      if (s.doNotMention) return false;
      if (matcher?.hasTopics && matcher.matches(`${s.title} ${s.summary}`)) return false;
      return true;
    })
    .slice()
    .sort((a, b) => parseSignalDateMs(b.publishedDate) - parseSignalDateMs(a.publishedDate));
  return safe.find((s) => !isNoisyTriggerTitle(s.title)) || safe[0] || null;
}

function resolveSenderDisplayName(account: AccountRecord, sellerProfile: SellerProfile): string {
  const owner = String(account.qualification?.ownerName || '').trim();
  if (owner && !/^mohy shams$/i.test(owner) && !/^account executive$/i.test(owner)) {
    return owner;
  }
  return sellerProfile.companyName ? `${sellerProfile.companyName} Team` : 'Your Name';
}

function buildOutreachCopy(
  account: AccountRecord,
  sellerProfile: SellerProfile,
  channel: OutreachChannel,
  angle: OutreachAngle,
  lang: OutreachLang,
  prospect?: OutreachProspect | null
): { subject: string; body: string } {
  // Behaviour 12: Strictly exclude any doNotMention signal or doNotRaise topic from outreach drafts
  const doNotRaiseMatcher = buildAccountDoNotRaiseMatcher(account, sellerProfile.companyName);
  const safeSignal = pickBestOutreachSignal(account.signals, account, sellerProfile.companyName);
  const recipient = resolveRecipientIdentity(account, prospect);
  const greetingNameEn = recipient.firstName || recipient.title.split(/[&,]/)[0].trim();
  const sellerName = sellerProfile.companyName.trim() || 'our team';
  const sellerOffering =
    (sellerProfile.servicesProvided || sellerProfile.productSpec || 'enterprise workflow and technology modernisation')
      .split(/[.;]/)[0]
      .trim();
  const topWin = sellerProfile.wins[0];
  const proofLine = topWin
    ? `${topWin.permission === 'Public' ? topWin.customer : `a regional ${account.industry.toLowerCase()} peer`} — ${topWin.outcome}`
    : `peer ${account.industry.toLowerCase()} leaders across ${account.region} streamline critical workflows without disrupting existing core systems`;

  const isExistingPartner = Boolean(account.brief.sellerRelationship?.isExistingPartnerOrCustomer);
  const rawWhyNow = cleanMarkup(account.brief.sixtySecondCard.whyNow);
  const safeWhyNow = rawWhyNow && !doNotRaiseMatcher.matches(rawWhyNow) ? rawWhyNow : '';
  const signalHeadline = safeSignal
    ? cleanMarkup(safeSignal.title)
    : safeWhyNow || `${account.name}'s current transformation priorities`;
  const cleanSource = safeSignal ? humanizeSourceName(safeSignal.sourceName) : '';
  const signalLead =
    cleanSource && cleanSource !== 'recent public announcement'
      ? `Saw the ${cleanSource} update on ${signalHeadline}`
      : `Noticed the recent update on ${signalHeadline}`;
  const rawAsk = cleanMarkup(account.brief.sixtySecondCard.askThem).replace(/^["“]|["”]$/g, '');
  const rawBridgeQ = cleanMarkup(account.brief.meetingBridge?.questions?.[0]);
  const killerQ =
    (rawAsk && !doNotRaiseMatcher.matches(rawAsk) ? rawAsk : '') ||
    (rawBridgeQ && !doNotRaiseMatcher.matches(rawBridgeQ) ? rawBridgeQ : '') ||
    `Where is the biggest operational friction today across ${account.name}'s priority initiatives?`;
  const senderName = resolveSenderDisplayName(account, sellerProfile);

  if (lang === 'ar') {
    const subjectAr =
      angle === 'proof'
        ? `${account.name} — تجربة عملية في ${account.region}`
        : `${account.name} — ملاحظة سريعة حول ${signalHeadline.slice(0, 48)}`;

    if (channel === 'call') {
      return {
        subject: 'افتتاحية مكالمة (30 ثانية)',
        body: `مرحباً ${recipient.firstName || 'فريق القيادة'}، معك ${senderName} من ${sellerName}.\n\nاطلعنا على التحديث الأخير حول ${account.name} (${signalHeadline}). ${killerQ}`,
      };
    }

    if (channel === 'whatsapp' || channel === 'linkedin') {
      return {
        subject: channel === 'linkedin' ? 'رسالة LinkedIn مختصرة' : 'رسالة WhatsApp مختصرة',
        body: `السلام عليكم ${recipient.firstName || 'أستاذ'}،\n\nلفت انتباهي التحديث الأخير حول ${account.name} (${signalHeadline}).\n\n${killerQ}\n\nهل يناسبك اتصال سريع لمدة 15 دقيقة الأسبوع القادم؟\n\nتحياتي،\n${senderName} · ${sellerName}`,
      };
    }

    return {
      subject: subjectAr,
      body: `تحية طيبة ${recipient.firstName || 'فريق القيادة'}،\n\nاطلعت على التحديث الأخير حول ${account.name}: ${signalHeadline}.\n\nفي ${sellerName} نركز على ${sellerOffering}، ونساعد فرقاً مشابهة في ${account.region} عبر ${proofLine}.\n\n${killerQ}\n\nهل يناسبك اجتماع قصير لمدة 15 دقيقة الأسبوع القادم لمناقشة هذا الموضوع؟\n\nمع خالص التقدير،\n${senderName}\n${sellerName}`,
    };
  }

  // English outreach variants by channel + angle (clean, natural, zero hardcoded 90-day pilot, zero raw domains)
  if (channel === 'call') {
    return {
      subject: '30-Second Call Opener',
      body: `"Hi ${greetingNameEn}, this is ${senderName} from ${sellerName} — I'll be brief.\n\n${signalLead}. Before I say anything about us, one quick question: ${killerQ}"`,
    };
  }

  if (channel === 'linkedin') {
    const body =
      angle === 'proof'
        ? `Hi ${greetingNameEn} — ${signalLead.charAt(0).toLowerCase()}${signalLead.slice(1)}.\n\nWe recently helped ${proofLine}. Happy to share a concise 1-page summary if relevant to your priorities this quarter.\n\n— ${senderName}, ${sellerName}`
        : angle === 'direct'
          ? `Hi ${greetingNameEn} — quick note after following ${account.name}'s work on ${signalHeadline}.\n\n${killerQ}\n\nOpen to a brief 15-minute exchange next week?\n\n— ${senderName}, ${sellerName}`
          : `Hi ${greetingNameEn} — ${signalLead.charAt(0).toLowerCase()}${signalLead.slice(1)}.\n\n${killerQ}\n\nWould a 15-minute conversation next week be useful?\n\n— ${senderName}, ${sellerName}`;
    return { subject: 'LinkedIn Note', body };
  }

  if (channel === 'whatsapp') {
    const body =
      angle === 'proof'
        ? `Hi ${greetingNameEn}, ${senderName} from ${sellerName}. ${signalLead}. We recently helped ${proofLine}. Worth a quick 15-min call next week?`
        : `Hi ${greetingNameEn}, ${senderName} from ${sellerName}. ${signalLead}. ${killerQ} Open to a quick 15-min chat next week?`;
    return { subject: 'WhatsApp Note', body };
  }

  // Default: Email
  if (angle === 'proof') {
    return {
      subject: `${account.name} — ${signalHeadline.slice(0, 56)}`,
      body: `Hi ${greetingNameEn},\n\n${signalLead}.\n\nWe recently worked with ${proofLine}, and it struck me how directly that maps to what ${account.name} is prioritising right now.\n\n${killerQ}\n\nHappy to share a short 1-page summary ahead of a brief 15-minute call next week if useful.\n\nBest regards,\n${senderName}\n${sellerName}`,
    };
  }

  if (angle === 'direct') {
    return {
      subject: `Quick question on ${account.name}`,
      body: `Hi ${greetingNameEn},\n\n${signalLead}.\n\nOne quick question before I share anything on ${sellerName}: ${killerQ}\n\nIf that is on your radar this quarter, would 15 minutes next week make sense?\n\nBest,\n${senderName}\n${sellerName}`,
    };
  }

  const accountValueFit = cleanMarkup(
    account.brief.pointOfView?.whereYouFit ||
      account.brief.mappingRows?.[0]?.whereYouFit ||
      ''
  )
    .split(/(?<=[.!?])\s+/)[0]
    ?.trim();
  const sellerDifferentiator = (sellerProfile.whyCustomersPickUs || [])
    .map((d) => String(d || '').trim())
    .find(Boolean);

  const middleLine = isExistingPartner
    ? `Given the existing relationship between ${account.name} and ${sellerName}, I wanted to understand how this connects to your regional roadmap rather than pitch you on capabilities you already know.`
    : accountValueFit && accountValueFit.length >= 24
      ? accountValueFit
      : sellerDifferentiator
        ? `At ${sellerName}, we help teams with ${sellerOffering} — specifically where ${sellerDifferentiator.charAt(0).toLowerCase()}${sellerDifferentiator.slice(1)}.`
        : `At ${sellerName}, we focus on ${sellerOffering} alongside existing enterprise platforms rather than adding new complexity.`;

  return {
    subject: `${account.name} — ${signalHeadline.slice(0, 56)}`,
    body: `Hi ${greetingNameEn},\n\n${signalLead}.\n\n${middleLine}\n\n${killerQ}\n\nWould you be open to a brief 15-minute conversation next week?\n\nBest regards,\n${senderName}\n${sellerName}`,
  };
}

export function OutreachMessageModal({
  open,
  onClose,
  account,
  sellerProfile,
  prospect,
  onMarkSent,
}: OutreachMessageModalProps) {
  const [channel, setChannel] = useState<OutreachChannel>('email');
  const [angle, setAngle] = useState<OutreachAngle>('signal');
  const [lang, setLang] = useState<OutreachLang>('en');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [copied, setCopied] = useState(false);
  const [markedSent, setMarkedSent] = useState(false);
  const [draftingLive, setDraftingLive] = useState(false);
  const [liveDrafted, setLiveDrafted] = useState(false);
  const [draftNonce, setDraftNonce] = useState(0);

  const safeSignal = useMemo(
    () => (account ? pickBestOutreachSignal(account.signals) : null),
    [account]
  );
  const hiddenSensitiveCount = useMemo(
    () => (account ? account.signals.filter((s) => s.doNotMention).length : 0),
    [account]
  );

  useEffect(() => {
    if (!open || !account) return;
    let cancelled = false;
    // Set immediate clean draft so modal is never blank, then upgrade with live AI copy
    const immediate = buildOutreachCopy(account, sellerProfile, channel, angle, lang, prospect);
    setSubject(immediate.subject);
    setBody(immediate.body);
    setCopied(false);
    setLiveDrafted(false);
    setDraftingLive(true);

    void draftOutreachMessageLive(getStoredConnections(), {
      account,
      sellerProfile,
      prospect,
      channel,
      angle,
      lang,
    }).then((res) => {
      if (cancelled) return;
      if (res.mode === 'live' && res.body) {
        const matcher = buildAccountDoNotRaiseMatcher(account, sellerProfile.companyName);
        const safeSubj = res.subject && !matcher.matches(res.subject) ? res.subject : undefined;
        const safeBody = matcher.matches(res.body) ? matcher.stripMatchingSentences(res.body) : res.body;
        if (safeSubj) setSubject(safeSubj);
        if (safeBody && safeBody.length >= 40) {
          setBody(safeBody);
          setLiveDrafted(true);
        }
      }
      setDraftingLive(false);
    });

    return () => {
      cancelled = true;
    };
  }, [
    open,
    account?.id,
    safeSignal?.id,
    prospect?.id,
    channel,
    angle,
    lang,
    sellerProfile.companyName,
    sellerProfile.servicesProvided,
    sellerProfile.wins.length,
    draftNonce,
  ]);

  useEffect(() => {
    if (open) {
      setMarkedSent(false);
    }
  }, [open, account?.id, prospect?.id]);

  if (!account) return null;

  const recipientLabel = resolveRecipientIdentity(account, prospect).label;

  const handleCopy = async () => {
    const fullText = channel === 'email' && subject ? `Subject: ${subject}\n\n${body}` : body;
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  const handleCycleAngle = () => {
    const order: OutreachAngle[] = ['signal', 'proof', 'direct'];
    setAngle(order[(order.indexOf(angle) + 1) % order.length]);
    setDraftNonce((n) => n + 1);
  };

  const handleMarkSent = () => {
    setMarkedSent(true);
    onMarkSent?.(account, channel, prospect);
  };

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title="Act Now · Outreach Message"
      subtitle="Signal-backed message ready to review and copy — nothing sends automatically."
    >
      <div className="space-y-4">
        {/* Account & Recipient Context Header */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#ECEEF4] bg-[#F8F9FC] px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <AccountLogo name={account.name} domain={account.domain} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <div className="truncate text-sm font-semibold text-[#111827]">{account.name}</div>
                {draftingLive ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#8B5CF6]/40 bg-[#F3EFFE] px-2 py-0.5 text-[10px] font-semibold text-[#51228C]">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" /> Polishing copy
                  </span>
                ) : liveDrafted ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#12804A]/25 bg-[#E7F8EE] px-2 py-0.5 text-[10px] font-semibold text-[#12804A]">
                    <Sparkles className="h-2.5 w-2.5" /> Tailored AI draft
                  </span>
                ) : null}
              </div>
              <div className="truncate text-xs text-[#4B5563]">{recipientLabel}</div>
            </div>
          </div>
          <TimingBadge verdict={account.timingVerdict} leaveLabel={account.leaveUntilLabel} />
        </div>

        {/* Public Signal Basis (Behaviour 12 enforced) */}
        {safeSignal && (
          <div className="rounded-xl border border-[#12804A]/20 bg-[#F3F9F6] px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#12804A]">
                Public Trigger Used
              </span>
              <ClaimBadge label={safeSignal.label} />
              <span className="text-[11px] text-[#4B5563]">
                {safeSignal.sourceName} ({safeSignal.publishedDate})
              </span>
            </div>
            <p className="mt-1 line-clamp-1 font-medium text-[#111827]">{safeSignal.title}</p>
          </div>
        )}

        {hiddenSensitiveCount > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-[#8B5CF6]/30 bg-[#F3EFFE] px-3 py-2 text-[11px] text-[#6D28D9]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>
              {hiddenSensitiveCount} flagged sensitive signal{hiddenSensitiveCount > 1 ? 's' : ''} excluded automatically from this message.
            </span>
          </div>
        )}

        {/* Channel & Angle Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <LiquidGlassTrack
            activeKey={channel}
            variant="light"
            pillClassName="rounded-lg"
            role="tablist"
            aria-label="Outreach channel"
            className="inline-flex items-center gap-1 rounded-xl border border-[#ECEEF4] bg-[#F3EFFE] p-1"
          >
            {(
              [
                { id: 'email', label: 'Email', icon: Mail },
                { id: 'linkedin', label: 'LinkedIn', icon: MessageSquare },
                { id: 'whatsapp', label: 'WhatsApp', icon: Send },
                { id: 'call', label: 'Call Opener', icon: Phone },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                data-liquid-key={id}
                aria-selected={channel === id}
                onClick={() => setChannel(id)}
                className={`compact-pill inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                  channel === id
                    ? 'text-[#111827]'
                    : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                <Icon className="h-3 w-3" />
                {label}
              </button>
            ))}
          </LiquidGlassTrack>

          <div className="flex items-center gap-1.5">
            <LiquidGlassTrack
              activeKey={lang}
              variant="light"
              pillClassName="rounded-md"
              role="group"
              aria-label="Message language"
              className="inline-flex rounded-lg border border-[#ECEEF4] bg-[#F3EFFE] p-0.5 text-[11px] font-semibold"
            >
              <button
                type="button"
                data-liquid-key="en"
                aria-pressed={lang === 'en'}
                onClick={() => setLang('en')}
                className={`compact-pill rounded-md px-2 py-1 transition cursor-pointer ${
                  lang === 'en' ? 'text-[#111827]' : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                data-liquid-key="ar"
                aria-pressed={lang === 'ar'}
                onClick={() => setLang('ar')}
                className={`compact-pill rounded-md px-2 py-1 transition cursor-pointer ${
                  lang === 'ar' ? 'text-[#111827]' : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                AR
              </button>
            </LiquidGlassTrack>

            <button
              type="button"
              onClick={handleCycleAngle}
              title="Switch message angle (Signal Trigger · Peer Proof · Short & Direct)"
              className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#111827] cursor-pointer"
            >
              <RefreshCw className="h-3 w-3 text-[#6D28D9]" />
              <span>
                {angle === 'signal' ? 'Signal Angle' : angle === 'proof' ? 'Proof Angle' : 'Short Direct'}
              </span>
            </button>
          </div>
        </div>

        {/* Editable Message Draft */}
        <div className="space-y-2.5">
          {channel === 'email' && (
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#6B7280]">
                Subject
              </label>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                dir={lang === 'ar' ? 'rtl' : 'ltr'}
                className={`w-full rounded-xl border border-[#ECEEF4] bg-white px-3.5 py-2 text-xs font-semibold text-[#111827] outline-none focus:border-[#8B5CF6] ${
                  lang === 'ar' ? 'font-arabic text-right' : ''
                }`}
              />
            </div>
          )}

          <div>
            <label className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.1em] text-[#6B7280]">
              <span>{channel === 'email' ? 'Message Body' : subject}</span>
              <span className="inline-flex items-center gap-1 font-normal normal-case tracking-normal text-[#6D28D9]">
                <Sparkles className="h-3 w-3" /> Editable draft
              </span>
            </label>
            <textarea
              rows={8}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              dir={lang === 'ar' ? 'rtl' : 'ltr'}
              className={`w-full rounded-xl border border-[#ECEEF4] bg-white p-3.5 text-[13px] leading-relaxed text-[#111827] outline-none focus:border-[#8B5CF6] ${
                lang === 'ar' ? 'font-arabic text-right' : ''
              }`}
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEEF4] pt-3">
          {onMarkSent ? (
            <button
              type="button"
              onClick={handleMarkSent}
              disabled={markedSent}
              className={`compact-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                markedSent
                  ? 'border border-[#12804A]/30 bg-[#E7F8EE] text-[#12804A]'
                  : 'btn-parchment text-[#111827]'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {markedSent ? 'Outreach Logged' : 'Mark as Reached Out'}
            </button>
          ) : (
            <span className="text-[11px] text-[#6B7280]">
              Review &amp; paste into your email or messaging tool
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-parchment rounded-xl px-3.5 py-2 text-xs font-semibold text-[#4B5563] cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="btn-claret inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#C4B5FD]" />
                  Copied Message
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#C4B5FD]" />
                  Copy Message
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </GlassModal>
  );
}
