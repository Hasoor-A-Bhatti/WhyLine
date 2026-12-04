import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AccountRecord, OutreachProspect, SellerProfile } from '../../types/whyline';
import { AccountLogo, ClaimBadge, GlassModal, TimingBadge } from './UiPrimitives';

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

function buildOutreachCopy(
  account: AccountRecord,
  sellerProfile: SellerProfile,
  channel: OutreachChannel,
  angle: OutreachAngle,
  lang: OutreachLang,
  prospect?: OutreachProspect | null
): { subject: string; body: string } {
  // Behaviour 12: Strictly exclude any doNotMention signal from outreach drafts
  const safeSignal = account.signals.find((s) => !s.doNotMention) || null;
  const recipientFullName = prospect?.fullName || account.brief.personProfile?.name || account.meetingPersona;
  const recipientFirstName =
    recipientFullName && !/^(ciso|cio|cfo|ceo|vp|head|chief|group|director)/i.test(recipientFullName.trim())
      ? recipientFullName.replace(/^Dr\.?\s+/i, '').split(/\s+/)[0]
      : '';
  const greetingNameEn = recipientFirstName || account.meetingPersona.split(/[&,]/)[0].trim();
  const sellerName = sellerProfile.companyName.trim() || 'our team';
  const sellerOffering =
    (sellerProfile.servicesProvided || sellerProfile.productSpec || 'modernising enterprise operations')
      .split(/[.;]/)[0]
      .trim();
  const topWin = sellerProfile.wins[0];
  const proofLine = topWin
    ? `${topWin.permission === 'Public' ? topWin.customer : `a regional ${account.industry.toLowerCase()} peer`} — ${topWin.outcome}`
    : `a peer ${account.region} enterprise cut manual compliance & delivery bottlenecks inside a 90-day pilot`;

  const signalHeadline = safeSignal
    ? safeSignal.title
    : cleanMarkup(account.brief.sixtySecondCard.whyNow) || `${account.name}'s current transformation priorities`;
  const signalSource = safeSignal ? `${safeSignal.sourceName} (${safeSignal.publishedDate})` : account.domain;
  const killerQ =
    cleanMarkup(account.brief.meetingBridge?.questions?.[0]) ||
    cleanMarkup(account.brief.sixtySecondCard.askThem).replace(/^["“]|["”]$/g, '') ||
    `Where is the biggest operational friction today across ${account.name}'s priority initiatives?`;
  const senderName = account.qualification.ownerName || 'Your Name';

  if (lang === 'ar') {
    const subjectAr =
      angle === 'proof'
        ? `${account.name} — تجربة مشابهة في ${account.region}`
        : `${account.name} — ملاحظة سريعة حول أولويات المرحلة الحالية`;

    if (channel === 'call') {
      return {
        subject: 'افتتاحية مكالمة (30 ثانية)',
        body: `مرحباً ${recipientFirstName || 'فريق القيادة'}، معك ${senderName} من ${sellerName}.\n\nاطلعنا على التحديث العام حول ${account.name} (${signalHeadline}). نحن نساعد فرقاً مشابهة في ${account.region} عبر ${sellerOffering} دون استبدال الأنظمة القائمة.\n\nسؤال سريع قبل أن نأخذ من وقتك: ما أكبر تحدٍ عملي يواجه فريقكم حالياً في تنفيذ هذه الأولوية دون إبطاء الفرق؟`,
      };
    }

    if (channel === 'whatsapp' || channel === 'linkedin') {
      return {
        subject: channel === 'linkedin' ? 'رسالة LinkedIn مختصرة' : 'رسالة WhatsApp مختصرة',
        body: `السلام عليكم ${recipientFirstName || 'أستاذ'}،\n\nلفت انتباهي التحديث الأخير حول ${account.name} (${signalHeadline}).\n\nنعمل مع مؤسسات رائدة في ${account.region} (${proofLine}).\n\nهل يناسبك اتصال سريع لمدة 15 دقيقة الأسبوع القادم لمشاركة خلاصة عملية من صفحة واحدة؟\n\nتحياتي،\n${senderName} · ${sellerName}`,
      };
    }

    return {
      subject: subjectAr,
      body: `تحية طيبة ${recipientFirstName || 'فريق القيادة'}،\n\nاطلعت على التحديث الأخير حول ${account.name}: "${signalHeadline}".\n\nفي ${sellerName} نساعد المؤسسات في ${account.region} على ${sellerOffering}، مع إمكانية العمل بجانب أنظمتكم الحالية دون تعطيل.\n\nمثال حديث: ${proofLine}.\n\nهل يناسبك اجتماع تعارفي قصير لمدة 20 دقيقة الأسبوع القادم لبحث إن كانت هذه المقاربة مفيدة لفريقكم؟\n\nمع خالص التقدير،\n${senderName}\n${sellerName}`,
    };
  }

  // English outreach variants by channel + angle
  if (channel === 'call') {
    return {
      subject: '30-Second Call Opener',
      body: `"Hi ${greetingNameEn}, this is ${senderName} from ${sellerName} — I'll be brief.\n\nWe saw the public update from ${signalSource} on ${signalHeadline}. We work alongside teams in ${account.region} on ${sellerOffering} without asking them to rip out their existing stack.\n\nQuick question: ${killerQ}"`,
    };
  }

  if (channel === 'linkedin') {
    const body =
      angle === 'proof'
        ? `Hi ${greetingNameEn} — saw the recent update on ${account.name} (${signalHeadline}).\n\nWe recently helped ${proofLine}. Happy to share a 1-page breakdown of how they approached it if relevant to your priorities this quarter.\n\n— ${senderName}, ${sellerName}`
        : angle === 'direct'
          ? `Hi ${greetingNameEn} — quick note after reading about ${account.name}'s work on ${signalHeadline}.\n\n${killerQ}\n\nOpen to a brief 15-minute exchange next week?\n\n— ${senderName}, ${sellerName}`
          : `Hi ${greetingNameEn} — followed the ${signalSource} update on ${signalHeadline}.\n\nWith ${account.actByLine.toLowerCase()}, peer ${account.industry.toLowerCase()} leaders in ${account.region} tell us the hardest part is moving fast without adding new tool overhead. Would a 15-minute conversation next week be useful?\n\n— ${senderName}, ${sellerName}`;
    return { subject: 'LinkedIn Connection / InMail', body };
  }

  if (channel === 'whatsapp') {
    const body =
      angle === 'proof'
        ? `Hi ${greetingNameEn}, ${senderName} from ${sellerName}. Saw the update on ${account.name} (${signalHeadline}). We recently helped ${proofLine}. Worth a quick 15-min call next week to share the 1-page summary?`
        : `Hi ${greetingNameEn}, ${senderName} from ${sellerName}. Saw the public update on ${account.name} (${signalHeadline}). ${killerQ} Open to a brief 15-min chat next week?`;
    return { subject: 'WhatsApp / Direct Note', body };
  }

  // Default: Email
  if (angle === 'proof') {
    return {
      subject: `${account.name} — how a peer cut bottlenecks in 90 days`,
      body: `Hi ${greetingNameEn},\n\nI saw the recent update on ${account.name}: "${signalHeadline}" (${signalSource}).\n\nWe recently worked with ${proofLine} — sitting cleanly alongside their existing platforms rather than replacing them.\n\nI would be glad to share a concise 1-page summary of what worked and hear how your team is approaching ${account.actByLine.toLowerCase()}. Would 20 minutes next week work?\n\nBest regards,\n${senderName}\n${sellerName}`,
    };
  }

  if (angle === 'direct') {
    return {
      subject: `Quick question on ${account.name}'s ${account.industry.split('&')[0].trim().toLowerCase()} roadmap`,
      body: `Hi ${greetingNameEn},\n\nNoticed ${signalSource} highlighted ${account.name}'s initiative around "${signalHeadline}".\n\nOne quick question before saying anything about ${sellerName}: ${killerQ}\n\nIf that is on your radar ahead of ${account.actByLine.toLowerCase()}, would you be open to a 15-minute conversation next week?\n\nBest,\n${senderName}\n${sellerName}`,
    };
  }

  return {
    subject: `${account.name} × ${sellerName} — ${signalHeadline.slice(0, 64)}`,
    body: `Hi ${greetingNameEn},\n\nWe read the ${signalSource} update on "${signalHeadline}" and noted the active timing window (${account.actByLine}).\n\nAt ${sellerName}, we focus on ${sellerOffering} — designed to sit alongside your existing stack and prove measurable impact inside a scoped 90-day pilot.\n\n${killerQ}\n\nIf helpful, I can send over a 1-page peer view ahead of a brief 20-minute call next week.\n\nBest regards,\n${senderName}\n${sellerName}`,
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

  const safeSignal = useMemo(
    () => account?.signals.find((s) => !s.doNotMention) || null,
    [account]
  );
  const hiddenSensitiveCount = useMemo(
    () => (account ? account.signals.filter((s) => s.doNotMention).length : 0),
    [account]
  );

  useEffect(() => {
    if (!open || !account) return;
    const generated = buildOutreachCopy(account, sellerProfile, channel, angle, lang, prospect);
    setSubject(generated.subject);
    setBody(generated.body);
    setCopied(false);
  }, [open, account?.id, prospect?.id, channel, angle, lang, sellerProfile.companyName]);

  useEffect(() => {
    if (open) {
      setMarkedSent(false);
    }
  }, [open, account?.id, prospect?.id]);

  if (!account) return null;

  const recipientLabel = prospect
    ? `${prospect.fullName} · ${prospect.title}`
    : account.meetingPersona;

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
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#DFD8CC] bg-[#FAF8F4] px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <AccountLogo name={account.name} domain={account.domain} size="md" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[#111114]">{account.name}</div>
              <div className="truncate text-xs text-[#5C5750]">{recipientLabel}</div>
            </div>
          </div>
          <TimingBadge verdict={account.timingVerdict} leaveLabel={account.leaveUntilLabel} />
        </div>

        {/* Public Signal Basis (Behaviour 12 enforced) */}
        {safeSignal && (
          <div className="rounded-xl border border-[#14533C]/20 bg-[#F3F9F6] px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#14533C]">
                Public Trigger Used
              </span>
              <ClaimBadge label={safeSignal.label} />
              <span className="text-[11px] text-[#5C5750]">
                {safeSignal.sourceName} ({safeSignal.publishedDate})
              </span>
            </div>
            <p className="mt-1 line-clamp-1 font-medium text-[#111114]">{safeSignal.title}</p>
          </div>
        )}

        {hiddenSensitiveCount > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-[#B87A4B]/30 bg-[#FBF4EC] px-3 py-2 text-[11px] text-[#7A4420]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>
              {hiddenSensitiveCount} flagged sensitive signal{hiddenSensitiveCount > 1 ? 's' : ''} excluded automatically from this message.
            </span>
          </div>
        )}

        {/* Channel & Angle Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CC] bg-[#F5F2EB] p-1">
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
                onClick={() => setChannel(id)}
                className={`compact-pill inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                  channel === id
                    ? 'bg-white text-[#111114] shadow-2xs ring-1 ring-[#C9A45C]/35'
                    : 'text-[#5C5750] hover:text-[#111114]'
                }`}
              >
                <Icon className="h-3 w-3" />
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-[#DFD8CC] bg-[#F5F2EB] p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`compact-pill rounded-md px-2 py-1 transition cursor-pointer ${
                  lang === 'en' ? 'bg-white text-[#111114] shadow-2xs' : 'text-[#5C5750]'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLang('ar')}
                className={`compact-pill rounded-md px-2 py-1 transition cursor-pointer ${
                  lang === 'ar' ? 'bg-white text-[#111114] shadow-2xs' : 'text-[#5C5750]'
                }`}
              >
                AR
              </button>
            </div>

            <button
              type="button"
              onClick={handleCycleAngle}
              title="Switch message angle (Signal Trigger · Peer Proof · Short & Direct)"
              className="btn-parchment compact-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-[#111114] cursor-pointer"
            >
              <RefreshCw className="h-3 w-3 text-[#8F6B29]" />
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
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[#736C63]">
                Subject
              </label>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                dir={lang === 'ar' ? 'rtl' : 'ltr'}
                className={`w-full rounded-xl border border-[#D8D0C4] bg-white px-3.5 py-2 text-xs font-semibold text-[#111114] outline-none focus:border-[#C9A45C] ${
                  lang === 'ar' ? 'font-arabic text-right' : ''
                }`}
              />
            </div>
          )}

          <div>
            <label className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.1em] text-[#736C63]">
              <span>{channel === 'email' ? 'Message Body' : subject}</span>
              <span className="inline-flex items-center gap-1 font-normal normal-case tracking-normal text-[#8F6B29]">
                <Sparkles className="h-3 w-3" /> Editable draft
              </span>
            </label>
            <textarea
              rows={8}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              dir={lang === 'ar' ? 'rtl' : 'ltr'}
              className={`w-full rounded-xl border border-[#D8D0C4] bg-white p-3.5 text-[13px] leading-relaxed text-[#111114] outline-none focus:border-[#C9A45C] ${
                lang === 'ar' ? 'font-arabic text-right' : ''
              }`}
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DFD8CC] pt-3">
          {onMarkSent ? (
            <button
              type="button"
              onClick={handleMarkSent}
              disabled={markedSent}
              className={`compact-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                markedSent
                  ? 'border border-[#14533C]/30 bg-[#EAF4EF] text-[#14533C]'
                  : 'btn-parchment text-[#111114]'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {markedSent ? 'Outreach Logged' : 'Mark as Reached Out'}
            </button>
          ) : (
            <span className="text-[11px] text-[#736C63]">
              Review &amp; paste into your email or messaging tool
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-parchment rounded-xl px-3.5 py-2 text-xs font-semibold text-[#5C5750] cursor-pointer"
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
                  <Check className="h-3.5 w-3.5 text-[#E6CA8A]" />
                  Copied Message
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#E6CA8A]" />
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
