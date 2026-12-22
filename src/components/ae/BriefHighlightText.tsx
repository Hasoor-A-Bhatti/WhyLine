import React from 'react';
import { BriefSourceItem } from '../../types/whyline';

/**
 * Strips internal rule labels, prompt/spec jargon, and stray formatting artifacts
 * so sellers never see internal terminology even in older cached or seeded briefs.
 */
export function sanitizeBriefText(
  text?: string | null,
  options?: { preserveNewlines?: boolean }
): string {
  if (!text) return '';
  const preserveNewlines = Boolean(options?.preserveNewlines);

  let cleaned = text
    // Strip parenthetical or bracketed internal rule/guardrail tags, e.g. "(Behaviour 12 guardrail active)", "(X5 · Behaviour 12)", "(Rule 12m)"
    .replace(
      /\s*[\(\[]\s*(?:[A-Z]\d+\s*[·\-–—]\s*)?(?:Behaviour|Behavior)\s*\d+[a-z]?(?:\s+(?:guardrail\s*(?:active|enabled|applied)?|firewall|enforced|rule|compliance))?\s*[\)\]]/gi,
      ''
    )
    .replace(/\s*[\(\[]\s*Rule\s*\d+[a-z]?\b[^)\]]*[\)\]]/gi, '')
    // Strip "per Behaviour 12" / "under Behaviour 13" / "per Rule 12"
    .replace(
      /\s*\b(?:per|under|by)\s+(?:Behaviour|Behavior)\s*\d+[a-z]?(?:\s+(?:guardrail|firewall|rule|compliance))?\b/gi,
      ''
    )
    .replace(/\s*\b(?:per|under|by)\s+Rule\s*\d+[a-z]?\b/gi, '')
    // Strip any remaining inline Behaviour 12/13 or Rule 12 mentions (e.g. inside longer parentheticals)
    .replace(
      /\b(?:Behaviour|Behavior)\s*\d+[a-z]?(?:\s+(?:guardrail\s*(?:active|enabled|applied)?|firewall|enforced|rule|compliance))?\s*[:\-–—]?\s*/gi,
      ''
    )
    .replace(/\bRule\s*12[a-z]?\b\s*[:\-–—]?\s*/gi, '')
    // Strip internal platform jargon & prompt markers
    .replace(/\bWhyLine\s+Super\s+Intelligence\s+Control\s+Tower\b/gi, 'WhyLine')
    .replace(/\bSuper\s+Intelligence\s+Control\s+Tower\b/gi, 'account brief')
    .replace(/\s*\(GAP\)/gi, '')
    .replace(/\s*\(N\/A\s*\(([^)]+)\)\)/gi, ' ($1)')
    // Clean punctuation artifacts left behind after stripping
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/\(\s*[·\-–—:]\s*/g, '(')
    .replace(/\s*[·\-–—:]\s*\)/g, ')')
    .replace(/\s+([.,;:])/g, '$1');

  if (preserveNewlines) {
    cleaned = cleaned
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .trim();
  } else {
    cleaned = cleaned.replace(/\s+/g, ' ').trim();
  }

  return cleaned;
}

export function stripHighlightMarkup(text?: string | null): string {
  if (!text) return '';
  return sanitizeBriefText(text, { preserveNewlines: false })
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*\*/g, '')
    .replace(
      /\s*\[(?:win-\d+(?:\s*,\s*win-\d+)*|dossier|Product\s*Spec|Wins|Profile|Services|Seller\s*Profile|Rep\s*Context|Hypothesis|Assumed|Known|Gap|Unknown)\]/gi,
      ''
    )
    .replace(/\s*\[https?:\/\/[^\]]+\]/gi, '')
    .replace(/\s*\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const AUTO_KEYPOINT_REGEX =
  /(\b(?:AED|SAR|USD|GBP|EUR|QAR|\$|£|€)\s?\d[\d.,]*(?:\s?(?:million|billion|mn|bn|m|b|k))?\b|\b\d[\d.,]*\s?(?:%|percent|days?|weeks?|months?|years?|hours?|applications?|markets?|products?|systems?|workloads?|accounts?|times)\b|\b(?:Q[1-4]\s?20\d{2}|20\d{2}\/\d{2}|H[12]\s?20\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2})\b|\b(?:CBUAE|NCA\s+ECC(?:-\d)?|SAMA(?:\s+CSF)?|UAE\s+PDPL|QCB|FCA|SEC|GDPR|DORA|NIS2|SOC\s*2|HIPAA|ISO\s*27001|PCI-DSS|90-day|48-hour|in-country data residency|zero external AI training)\b)/gi;

interface BriefHighlightTextProps {
  text?: string | null;
  dark?: boolean;
  sources?: BriefSourceItem[];
  className?: string;
  /** Splits on `\n\n` (or `\n`) into cleanly spaced `<p>` paragraphs with generous `leading-[1.68]` readability. */
  multiline?: boolean;
}

/**
 * Normalizes accidental nested `**==...==**` or `==**...**==` combinations
 * emitted by LLMs so raw markdown tokens never leak into rendered prose.
 */
function normalizeNestedMarkup(raw: string): string {
  return sanitizeBriefText(raw, { preserveNewlines: true })
    .replace(/\*\*==([^=]+)==\*\*/g, '==$1==')
    .replace(/==\*\*([^*]+)\*\*==/g, '==$1==')
    .replace(/==([^=]+)==/g, (_m, inner: string) => `==${inner.replace(/\*\*/g, '')}==`)
    .replace(
      /\s*\[(?:win-\d+(?:\s*,\s*win-\d+)*|dossier|Product\s*Spec|Wins|Profile|Services|Seller\s*Profile|Rep\s*Context|Hypothesis|Assumed|Known|Gap|Unknown)\]/gi,
      ''
    )
    .replace(/\s*\[https?:\/\/[^\]]+\]/gi, '')
    .replace(/(\[\d{1,2}\])(?:\s*\1)+/g, '$1');
}

function renderInlineCitations(
  segment: string,
  dark: boolean,
  sourceMap: Map<number, BriefSourceItem>,
  keyPrefix: string
): React.ReactNode {
  if (!/\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/.test(segment)) return segment;
  const parts = segment.split(/(\[\d{1,2}(?:\s*,\s*\d{1,2})*\])/g).filter(Boolean);
  const badgeClass = dark
    ? 'inline-flex items-center align-super ml-0.5 px-1 py-0 text-[9.5px] font-bold leading-none rounded bg-[#8B5CF6]/25 text-[#E9E3FC] border border-[#C4B5FD]/45 hover:bg-[#C4B5FD] hover:text-[#111827] transition'
    : 'inline-flex items-center align-super ml-0.5 px-1 py-0 text-[9.5px] font-bold leading-none rounded bg-[#F3EFFE] text-[#6D28D9] border border-[#8B5CF6]/50 hover:bg-[#111827] hover:text-[#C4B5FD] transition';
  return parts.map((part, idx) => {
    const match = /^\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]$/.exec(part);
    if (!match) return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
    const nums = match[1]
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    const links = nums
      .map((num, nIdx) => {
        const src = sourceMap.get(num);
        if (!src) return null;
        return (
          <a
            key={`${keyPrefix}-cit-${idx}-${nIdx}`}
            href={src.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            title={`[${src.number}] ${src.title} · ${src.sourceName} (${src.publishedDate})`}
            className={badgeClass}
          >
            [{src.number}]
          </a>
        );
      })
      .filter(Boolean);
    if (links.length === 0) return null;
    return <React.Fragment key={`${keyPrefix}-citgrp-${idx}`}>{links}</React.Fragment>;
  });
}

function renderFormattedInline(
  normalized: string,
  dark: boolean,
  markClass: string,
  sourceMap: Map<number, BriefSourceItem>,
  keyPrefix: string
): React.ReactNode {
  const hasExplicitMarks = normalized.includes('==');
  const hasBoldMarks = normalized.includes('**');

  if (hasExplicitMarks || hasBoldMarks) {
    const tokens = normalized.split(/(==[^=]+==|\*\*[^*\n]+\*\*)/g).filter(Boolean);
    return tokens.map((tok, idx) => {
      if (tok.startsWith('==') && tok.endsWith('==') && tok.length > 4) {
        const inner = tok.slice(2, -2).replace(/\*\*/g, '');
        return (
          <mark key={`${keyPrefix}-${idx}`} className={markClass}>
            {renderInlineCitations(inner, dark, sourceMap, `${keyPrefix}-m-${idx}`)}
          </mark>
        );
      }
      if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
        const inner = tok.slice(2, -2).replace(/\*\*/g, '');
        return (
          <strong
            key={`${keyPrefix}-${idx}`}
            className={dark ? 'font-bold text-[#F8F9FC]' : 'font-bold text-[#111827]'}
          >
            {renderInlineCitations(inner, dark, sourceMap, `${keyPrefix}-b-${idx}`)}
          </strong>
        );
      }
      const cleanTok = tok.replace(/\*\*/g, '');
      return (
        <React.Fragment key={`${keyPrefix}-${idx}`}>
          {renderInlineCitations(cleanTok, dark, sourceMap, `${keyPrefix}-t-${idx}`)}
        </React.Fragment>
      );
    });
  }

  // Fallback smart highlighting for legacy seed text (highlights up to 3 high-signal metrics/dates)
  let highlightCount = 0;
  const parts = normalized.split(AUTO_KEYPOINT_REGEX);
  return parts.map((part, idx) => {
    if (!part) return null;
    const isMatch = idx % 2 === 1;
    if (isMatch && highlightCount < 3) {
      highlightCount += 1;
      return (
        <mark key={`${keyPrefix}-${idx}`} className={markClass}>
          {part}
        </mark>
      );
    }
    return (
      <React.Fragment key={`${keyPrefix}-${idx}`}>
        {renderInlineCitations(part, dark, sourceMap, `${keyPrefix}-f-${idx}`)}
      </React.Fragment>
    );
  });
}

/**
 * Flagship Executive Brief Text Renderer:
 * - Renders `==key point==` in brushed 18K champagne gold highlight pills (`.gold-keypoint` / `.gold-keypoint-dark`).
 * - Safely normalizes nested `**==...==**` or `==**...**==` so raw syntax never leaks.
 * - Converts verified inline `[1] [2]` citations into clickable gold superscript source links.
 * - With `multiline={true}`, splits on `\n\n` (or `\n`) into distinct `<p>` paragraphs with `space-y-2.5` & `leading-[1.68]`.
 * - For legacy/seed text without explicit `==...==`, subtly auto-highlights top 3 numbers/deadlines.
 */
export function BriefHighlightText({
  text,
  dark = false,
  sources = [],
  className,
  multiline = false,
}: BriefHighlightTextProps) {
  if (!text) return null;
  const normalized = normalizeNestedMarkup(text);
  const markClass = dark ? 'gold-keypoint-dark' : 'gold-keypoint';

  const sourceMap = new Map<number, BriefSourceItem>();
  for (const s of sources) {
    if (s && s.number && s.url) sourceMap.set(s.number, s);
  }

  if (multiline) {
    const rawParagraphs = normalized.includes('\n\n')
      ? normalized.split(/\n{2,}/)
      : normalized.split(/\n+/);
    const paragraphs = rawParagraphs.map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length === 0) return null;
    return (
      <div className={className ? `space-y-2.5 leading-[1.68] ${className}` : 'space-y-2.5 leading-[1.68]'}>
        {paragraphs.map((para, pIdx) => (
          <p key={pIdx} className="break-words">
            {renderFormattedInline(para, dark, markClass, sourceMap, `p${pIdx}`)}
          </p>
        ))}
      </div>
    );
  }

  return (
    <span className={className}>
      {renderFormattedInline(normalized, dark, markClass, sourceMap, 'in')}
    </span>
  );
}

/**
 * Editorial multi-paragraph prose wrapper around `BriefHighlightText` with `multiline` enabled.
 */
export function BriefProse(props: Omit<BriefHighlightTextProps, 'multiline'>) {
  return <BriefHighlightText {...props} multiline />;
}
