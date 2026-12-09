import React from 'react';
import { BriefSourceItem } from '../../types/whyline';

export function stripHighlightMarkup(text?: string | null): string {
  if (!text) return '';
  return text
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(
      /\s*\[(?:Product\s*Spec|Wins|Profile|Services|Seller\s*Profile|Rep\s*Context|Hypothesis|Assumed|Known|Gap|Unknown)\]/gi,
      ''
    )
    .replace(/\s*\[\d{1,2}\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const AUTO_KEYPOINT_REGEX =
  /(\b(?:AED|SAR|USD|GBP|EUR|QAR|\$|£|€)\s?\d[\d.,]*(?:\s?(?:million|billion|mn|bn|m|b|k))?\b|\b\d[\d.,]*\s?(?:%|percent|days?|weeks?|months?|years?|hours?|applications?|markets?|products?|systems?|workloads?|accounts?|times)\b|\b(?:Q[1-4]\s?20\d{2}|20\d{2}\/\d{2}|H[12]\s?20\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2})\b|\b(?:CBUAE|NCA\s+ECC(?:-\d)?|SAMA(?:\s+CSF)?|UAE\s+PDPL|QCB|ISO\s*27001|PCI-DSS|90-day|48-hour|in-country data residency|zero external AI training)\b)/gi;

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
  return raw
    .replace(/\*\*==([^=]+)==\*\*/g, '==$1==')
    .replace(/==\*\*([^*]+)\*\*==/g, '==$1==')
    .replace(
      /\s*\[(?:Product\s*Spec|Wins|Profile|Services|Seller\s*Profile|Rep\s*Context|Hypothesis|Assumed|Known|Gap|Unknown)\]/gi,
      ''
    );
}

function renderInlineCitations(
  segment: string,
  dark: boolean,
  sourceMap: Map<number, BriefSourceItem>,
  keyPrefix: string
): React.ReactNode {
  if (!/\[\d{1,2}\]/.test(segment)) return segment;
  const parts = segment.split(/(\[\d{1,2}\])/g).filter(Boolean);
  return parts.map((part, idx) => {
    const match = /^\[(\d{1,2})\]$/.exec(part);
    if (!match) return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
    const num = Number(match[1]);
    const src = sourceMap.get(num);
    if (!src) return null; // Drop unverified/out-of-range citation numbers cleanly
    const badgeClass = dark
      ? 'inline-flex items-center align-super ml-0.5 px-1 py-0 text-[9.5px] font-bold leading-none rounded bg-[#C9A45C]/25 text-[#F6DFA2] border border-[#E6CA8A]/45 hover:bg-[#E6CA8A] hover:text-[#111114] transition'
      : 'inline-flex items-center align-super ml-0.5 px-1 py-0 text-[9.5px] font-bold leading-none rounded bg-[#FBF5E8] text-[#8A6520] border border-[#C9A45C]/50 hover:bg-[#111114] hover:text-[#E6CA8A] transition';
    return (
      <a
        key={`${keyPrefix}-cit-${idx}`}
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
    const tokens = normalized.split(/(==[^=]+==|\*\*[^*]+\*\*)/g).filter(Boolean);
    return tokens.map((tok, idx) => {
      if (tok.startsWith('==') && tok.endsWith('==') && tok.length > 4) {
        const inner = tok.slice(2, -2);
        return (
          <mark key={`${keyPrefix}-${idx}`} className={markClass}>
            {renderInlineCitations(inner, dark, sourceMap, `${keyPrefix}-m-${idx}`)}
          </mark>
        );
      }
      if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
        const inner = tok.slice(2, -2);
        return (
          <strong
            key={`${keyPrefix}-${idx}`}
            className={dark ? 'font-bold text-[#FAF8F4]' : 'font-bold text-[#111114]'}
          >
            {renderInlineCitations(inner, dark, sourceMap, `${keyPrefix}-b-${idx}`)}
          </strong>
        );
      }
      return (
        <React.Fragment key={`${keyPrefix}-${idx}`}>
          {renderInlineCitations(tok, dark, sourceMap, `${keyPrefix}-t-${idx}`)}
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
