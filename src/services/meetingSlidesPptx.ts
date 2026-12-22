// ============================================================================
// WhyLine Epic E28: Native Editable PowerPoint (.pptx) Generator
// Matches "Meeting slides template v3 - Northgate sample.pptx" geometry
// (13.333" x 7.5", LAYOUT_WIDE, Arial, native shapes & editable text only).
// Works cleanly in both Vite browser ESM and Node.js.
// ============================================================================

import PptxGenJS from 'pptxgenjs';
import {
  MeetingSlideUnderstanding,
  MeetingSlidesDeck,
  SellerProfile,
} from '../types/whyline';

const FONT_FACE = 'Arial';

interface DeckPalette {
  navy: string;
  blue: string;
  slate: string;
  ice: string;
  surface: string;
  muted: string;
  knownGreen: string;
  ourReadAmber: string;
  ink: string;
  white: string;
  quoteHighlight: string;
  coverMuted: string;
  subtleBorder: string;
}

function getPptxConstructor(): typeof PptxGenJS {
  const mod = PptxGenJS as unknown as { default?: typeof PptxGenJS };
  return (mod && typeof mod.default === 'function' ? mod.default : PptxGenJS) as typeof PptxGenJS;
}

function normalizeHex(input?: string | null): string | null {
  if (!input) return null;
  let cleaned = input.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{3}$/.test(cleaned)) {
    cleaned = cleaned
      .split('')
      .map((c) => `${c}${c}`)
      .join('');
  }
  return /^[0-9A-F]{6}$/.test(cleaned) ? cleaned : null;
}

function blendTowardWhite(hex: string, ratio: number): string {
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const nr = clamp(r + (255 - r) * ratio);
  const ng = clamp(g + (255 - g) * ratio);
  const nb = clamp(b + (255 - b) * ratio);
  return [nr, ng, nb].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function resolveDeckPalette(sellerProfile: SellerProfile): DeckPalette {
  const customNavy = normalizeHex(sellerProfile.brandPrimaryColor);
  const customBlue = normalizeHex(sellerProfile.brandAccentColor);

  const navy = customNavy || '14254F';
  const blue = customBlue || '2F5BEA';
  const slate = customNavy && customNavy !== '14254F' ? blendTowardWhite(customNavy, 0.38) : '6B7FB5';
  const ice = customBlue && customBlue !== '2F5BEA' ? blendTowardWhite(customBlue, 0.87) : 'E6EBF7';
  const quoteHighlight =
    customBlue && customBlue !== '2F5BEA' ? blendTowardWhite(customBlue, 0.52) : '9DB4FF';

  return {
    navy,
    blue,
    slate,
    ice,
    surface: 'F3F5FA',
    muted: '5B6270',
    knownGreen: '1F8A5B',
    ourReadAmber: 'C77700',
    ink: '111318',
    white: 'FFFFFF',
    quoteHighlight,
    coverMuted: 'D6E0F5',
    subtleBorder: 'D9E1F2',
  };
}

function getInitials(name: string): string {
  const parts = (name || '')
    .replace(/^(?:Dr\.?|Mr\.?|Ms\.?|Mrs\.?|H\.E\.?)\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function buildHighlightedRuns(
  fullText: string,
  highlight: string | undefined,
  baseOpts: PptxGenJS.TextPropsOptions,
  highlightOpts: PptxGenJS.TextPropsOptions
): PptxGenJS.TextProps[] {
  if (!highlight || !highlight.trim()) {
    return [{ text: fullText, options: baseOpts }];
  }
  const idx = fullText.toLowerCase().indexOf(highlight.trim().toLowerCase());
  if (idx === -1) {
    return [{ text: fullText, options: baseOpts }];
  }
  const runs: PptxGenJS.TextProps[] = [];
  const before = fullText.slice(0, idx);
  const match = fullText.slice(idx, idx + highlight.trim().length);
  const after = fullText.slice(idx + highlight.trim().length);
  if (before) runs.push({ text: before, options: baseOpts });
  runs.push({ text: match, options: { ...baseOpts, ...highlightOpts } });
  if (after) runs.push({ text: after, options: baseOpts });
  return runs;
}

function isSupportedLogoDataUrl(dataUrl?: string): boolean {
  if (!dataUrl) return false;
  return /^data:image\/(?:png|jpeg|jpg|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(dataUrl.trim());
}

function addSlideHeader(
  slide: PptxGenJS.Slide,
  title: string,
  palette: DeckPalette,
  slideNumber: number
): void {
  slide.background = { color: palette.white };
  slide.addText(title, {
    x: 0.6,
    y: 0.45,
    w: 12.13,
    h: 0.72,
    fontFace: FONT_FACE,
    fontSize: title.length > 44 ? 26 : 34,
    bold: true,
    color: palette.navy,
    valign: 'middle',
    margin: 0,
  });

  slide.addText(String(slideNumber), {
    x: 12.1,
    y: 6.95,
    w: 0.6,
    h: 0.3,
    fontFace: FONT_FACE,
    fontSize: 10,
    color: palette.muted,
    align: 'right',
    valign: 'middle',
    margin: 0,
  });
}

function addQuestionBar(
  slide: PptxGenJS.Slide,
  question: string,
  palette: DeckPalette
): void {
  slide.addShape('roundRect', {
    x: 0.6,
    y: 6.05,
    w: 12.13,
    h: 0.65,
    fill: { color: palette.navy },
    line: { type: 'none' },
    rectRadius: 0.12,
  });
  slide.addText(question, {
    x: 0.9,
    y: 6.05,
    w: 11.53,
    h: 0.65,
    fontFace: FONT_FACE,
    fontSize: question.length > 62 ? 14.5 : 16,
    bold: true,
    color: palette.white,
    valign: 'middle',
    margin: 0,
  });
}

function renderSlide1Cover(
  pptx: PptxGenJS,
  deck: MeetingSlidesDeck,
  sellerProfile: SellerProfile,
  palette: DeckPalette
): void {
  const s1 = deck.slides.slide1;
  const slide = pptx.addSlide();
  slide.background = { color: palette.navy };

  // Top-left seller logo OR clean seller wordmark badge (no empty "[Your logo]" box)
  if (isSupportedLogoDataUrl(sellerProfile.companyLogoDataUrl)) {
    slide.addImage({
      data: sellerProfile.companyLogoDataUrl!.trim(),
      x: 0.9,
      y: 0.7,
      w: 2.0,
      h: 0.65,
      sizing: { type: 'contain', w: 2.0, h: 0.65 },
    });
  } else {
    slide.addShape('roundRect', {
      x: 0.9,
      y: 0.7,
      w: 2.05,
      h: 0.65,
      fill: { color: palette.blue },
      line: { type: 'none' },
      rectRadius: 0.1,
    });
    slide.addText((s1.sellerCompanyName || sellerProfile.companyName || 'Executive').slice(0, 24), {
      x: 0.96,
      y: 0.7,
      w: 1.93,
      h: 0.65,
      fontFace: FONT_FACE,
      fontSize: (s1.sellerCompanyName || '').length > 16 ? 11 : 13,
      bold: true,
      color: palette.white,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });
  }

  // Vertical divider
  slide.addShape('line', {
    x: 3.15,
    y: 0.75,
    w: 0,
    h: 0.55,
    line: { color: palette.slate, width: 1.25 },
  });

  // Account name
  slide.addText(s1.accountName, {
    x: 3.4,
    y: 0.7,
    w: 9.0,
    h: 0.65,
    fontFace: FONT_FACE,
    fontSize: s1.accountName.length > 36 ? 15 : 18,
    bold: true,
    color: palette.white,
    valign: 'middle',
    margin: 0,
  });

  // Eyebrow
  slide.addText('EXECUTIVE BRIEFING', {
    x: 0.9,
    y: 1.95,
    w: 6.0,
    h: 0.3,
    fontFace: FONT_FACE,
    fontSize: 11,
    bold: true,
    color: palette.quoteHighlight,
    charSpacing: 2,
    margin: 0,
  });

  // Main title
  slide.addText(s1.title, {
    x: 0.9,
    y: 2.38,
    w: 11.4,
    h: 1.42,
    fontFace: FONT_FACE,
    fontSize: s1.title.length > 52 ? 30 : s1.title.length > 36 ? 34 : 40,
    bold: true,
    color: palette.white,
    valign: 'top',
    margin: 0,
  });

  // Subtitle (generous 2-line height so long subtitles never clip or touch divider)
  slide.addText(s1.subtitle, {
    x: 0.9,
    y: 3.92,
    w: 11.4,
    h: 0.92,
    fontFace: FONT_FACE,
    fontSize: s1.subtitle.length > 72 ? 15.5 : 17.5,
    color: palette.coverMuted,
    valign: 'top',
    margin: 0,
  });

  // Horizontal divider
  slide.addShape('line', {
    x: 0.9,
    y: 5.26,
    w: 11.53,
    h: 0,
    line: { color: palette.slate, width: 1 },
  });

  // Footer columns (omit Date & Location column completely when neither is provided)
  const hasDateOrLocation = Boolean(s1.meetingDate?.trim() || s1.location?.trim());
  const dateLabel = s1.meetingDate?.trim() && s1.location?.trim()
    ? 'DATE & LOCATION'
    : s1.meetingDate?.trim()
      ? 'DATE'
      : 'LOCATION';
  const footerCols = hasDateOrLocation
    ? [
        { x: 0.9, w: 3.7, label: 'PREPARED FOR', primary: s1.contactName, secondary: s1.contactTitle },
        { x: 4.9, w: 3.7, label: 'PRESENTED BY', primary: s1.presenterName, secondary: s1.presenterTitle },
        {
          x: 8.9,
          w: 3.53,
          label: dateLabel,
          primary: s1.meetingDate?.trim() || s1.location?.trim() || '',
          secondary: s1.meetingDate?.trim() ? s1.location?.trim() || '' : '',
        },
      ]
    : [
        { x: 0.9, w: 5.5, label: 'PREPARED FOR', primary: s1.contactName, secondary: s1.contactTitle },
        { x: 6.8, w: 5.6, label: 'PRESENTED BY', primary: s1.presenterName, secondary: s1.presenterTitle },
      ];

  for (const col of footerCols) {
    slide.addText(col.label, {
      x: col.x,
      y: 5.44,
      w: col.w,
      h: 0.26,
      fontFace: FONT_FACE,
      fontSize: 9.5,
      bold: true,
      color: palette.quoteHighlight,
      charSpacing: 1.5,
      margin: 0,
    });
    if (col.primary) {
      slide.addText(col.primary, {
        x: col.x,
        y: 5.74,
        w: col.w,
        h: 0.36,
        fontFace: FONT_FACE,
        fontSize: col.primary.length > 26 ? 12.5 : 14,
        bold: true,
        color: palette.white,
        margin: 0,
      });
    }
    if (col.secondary) {
      slide.addText(col.secondary, {
        x: col.x,
        y: 6.14,
        w: col.w,
        h: 0.72,
        fontFace: FONT_FACE,
        fontSize: 11,
        color: palette.coverMuted,
        valign: 'top',
        margin: 0,
      });
    }
  }

  slide.addNotes(s1.speakerNotes);
}

function renderSlide2Agenda(
  pptx: PptxGenJS,
  deck: MeetingSlidesDeck,
  palette: DeckPalette,
  slideNumber: number
): void {
  const s2 = deck.slides.slide2;
  const slide = pptx.addSlide();
  addSlideHeader(slide, s2.title, palette, slideNumber);

  const circleXs = [1.55, 4.55, 7.55, 10.55];
  const circleY = 2.6;
  const circleSize = 1.2;

  // Connecting horizontal arrows between circles (matches Northgate v3 template)
  for (let i = 0; i < circleXs.length - 1; i += 1) {
    const startX = circleXs[i] + circleSize + 0.35;
    const endX = circleXs[i + 1] - 0.35;
    slide.addShape('line', {
      x: startX,
      y: circleY + circleSize / 2,
      w: endX - startX,
      h: 0,
      line: { color: palette.muted, width: 1.75, endArrowType: 'triangle' },
    });
  }

  // 4 numbered circles + labels
  s2.steps.forEach((stepLabel, idx) => {
    const cx = circleXs[idx];
    const fill = idx === 0 ? palette.slate : palette.navy;

    slide.addShape('ellipse', {
      x: cx,
      y: circleY,
      w: circleSize,
      h: circleSize,
      fill: { color: fill },
      line: { type: 'none' },
    });
    slide.addText(String(idx + 1), {
      x: cx,
      y: circleY,
      w: circleSize,
      h: circleSize,
      fontFace: FONT_FACE,
      fontSize: 28,
      bold: true,
      color: palette.white,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });

    slide.addText(stepLabel, {
      x: cx - 0.75,
      y: 4.05,
      w: 2.7,
      h: 1.0,
      fontFace: FONT_FACE,
      fontSize: stepLabel.length > 26 ? 14 : 16,
      bold: true,
      color: palette.navy,
      align: 'center',
      valign: 'top',
      margin: 0,
    });
  });

  // Italic footnote
  slide.addText(s2.footnote, {
    x: 0.6,
    y: 5.6,
    w: 12.13,
    h: 0.48,
    fontFace: FONT_FACE,
    fontSize: 14,
    italic: true,
    color: palette.muted,
    align: 'center',
    valign: 'middle',
    margin: 0,
  });

  slide.addNotes(s2.speakerNotes);
}

function renderSlide3WhySeller(
  pptx: PptxGenJS,
  deck: MeetingSlidesDeck,
  palette: DeckPalette,
  slideNumber: number
): void {
  const s3 = deck.slides.slide3;
  const slide = pptx.addSlide();
  addSlideHeader(slide, s3.title, palette, slideNumber);

  if (s3.isInsertPlaceholder) {
    slide.addShape('roundRect', {
      x: 0.6,
      y: 1.45,
      w: 12.13,
      h: 5.25,
      fill: { color: palette.white },
      line: { color: palette.blue, width: 1.75, dashType: 'dash' },
      rectRadius: 0.04,
    });
    slide.addShape('roundRect', {
      x: 0.9,
      y: 1.7,
      w: 1.25,
      h: 0.3,
      fill: { color: palette.blue },
      line: { type: 'none' },
      rectRadius: 0.5,
    });
    slide.addText('INSERT', {
      x: 0.9,
      y: 1.7,
      w: 1.25,
      h: 0.3,
      fontFace: FONT_FACE,
      fontSize: 10,
      bold: true,
      color: palette.white,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });
    slide.addText('Replace this slide with your own. Four proof points, one number each. Keep it to 60 seconds.', {
      x: 2.3,
      y: 1.7,
      w: 10.1,
      h: 0.32,
      fontFace: FONT_FACE,
      fontSize: 12.5,
      color: palette.muted,
      valign: 'middle',
      margin: 0,
    });
  }

  const points = s3.proofPoints.slice(0, 4);
  const count = Math.max(1, points.length);
  const circleSize = 1.9;
  const totalSpan = 11.4;
  const startX = 0.96;
  const colW = totalSpan / count;
  const circleY = s3.isInsertPlaceholder ? 2.95 : 2.3;

  points.forEach((pt, idx) => {
    const cx = startX + idx * colW + (colW - circleSize) / 2;
    slide.addShape('ellipse', {
      x: cx,
      y: circleY,
      w: circleSize,
      h: circleSize,
      fill: { color: palette.ice },
      line: { type: 'none' },
    });
    slide.addText(pt.number, {
      x: cx + 0.08,
      y: circleY,
      w: circleSize - 0.16,
      h: circleSize,
      fontFace: FONT_FACE,
      fontSize: pt.number.length > 8 ? 17.5 : pt.number.length > 6 ? 21 : 26,
      bold: true,
      color: palette.navy,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });

    slide.addText(pt.label, {
      x: startX + idx * colW + 0.12,
      y: circleY + circleSize + 0.22,
      w: colW - 0.24,
      h: 1.05,
      fontFace: FONT_FACE,
      fontSize: pt.label.length > 42 ? 12.5 : 13.5,
      color: palette.ink,
      align: 'center',
      valign: 'top',
      margin: 0,
    });
  });

  slide.addNotes(s3.speakerNotes);
}

function renderSlide4WhatWeFound(
  pptx: PptxGenJS,
  deck: MeetingSlidesDeck,
  palette: DeckPalette,
  slideNumber: number
): void {
  const s4 = deck.slides.slide4;
  const slide = pptx.addSlide();
  addSlideHeader(slide, s4.title, palette, slideNumber);

  const tiles = s4.factTiles.slice(0, 3);
  if (tiles.length === 0) {
    slide.addShape('roundRect', {
      x: 0.6,
      y: 1.55,
      w: 12.13,
      h: 1.95,
      fill: { color: palette.surface },
      line: { type: 'none' },
      rectRadius: 0.08,
    });
    slide.addText('Public metrics are limited for this organisation. Use this meeting to confirm key baselines directly.', {
      x: 0.95,
      y: 1.95,
      w: 11.4,
      h: 1.1,
      fontFace: FONT_FACE,
      fontSize: 15,
      italic: true,
      color: palette.muted,
      valign: 'middle',
      margin: 0,
    });
  } else {
    const layout =
      tiles.length === 3
        ? { w: 3.9, xs: [0.6, 4.71, 8.83] }
        : tiles.length === 2
          ? { w: 5.9, xs: [0.6, 6.83] }
          : { w: 12.13, xs: [0.6] };

    tiles.forEach((tile, idx) => {
      const tx = layout.xs[idx];
      const tw = layout.w;

      slide.addShape('roundRect', {
        x: tx,
        y: 1.5,
        w: tw,
        h: 2.02,
        fill: { color: palette.surface },
        line: { type: 'none' },
        rectRadius: 0.08,
      });

      if (deck.includeInfographics) {
        slide.addShape('rect', {
          x: tx + 0.16,
          y: 1.5,
          w: tw - 0.32,
          h: 0.06,
          fill: { color: palette.blue },
          line: { type: 'none' },
        });
      }

      slide.addText(tile.number, {
        x: tx + 0.24,
        y: 1.6,
        w: tw - 0.48,
        h: 0.6,
        fontFace: FONT_FACE,
        fontSize: tile.number.length > 8 ? 28 : tile.number.length > 6 ? 32 : 36,
        bold: true,
        color: palette.navy,
        valign: 'middle',
        margin: 0,
      });

      slide.addText(tile.line, {
        x: tx + 0.24,
        y: 2.24,
        w: tw - 0.48,
        h: 0.66,
        fontFace: FONT_FACE,
        fontSize: tile.line.length > 42 ? 12.5 : 13.5,
        color: palette.ink,
        valign: 'top',
        margin: 0,
      });

      slide.addText(`Source: ${tile.source}, ${tile.date}`, {
        x: tx + 0.24,
        y: 2.94,
        w: tw - 0.48,
        h: 0.48,
        fontFace: FONT_FACE,
        fontSize: 9.5,
        color: palette.muted,
        valign: 'bottom',
        margin: 0,
      });
    });
  }

  // Your Stated Priority panel
  slide.addShape('roundRect', {
    x: 0.6,
    y: 3.74,
    w: 12.13,
    h: 2.06,
    fill: { color: palette.ice },
    line: { type: 'none' },
    rectRadius: 0.06,
  });

  slide.addShape('ellipse', {
    x: 0.95,
    y: 4.32,
    w: 0.9,
    h: 0.9,
    fill: { color: palette.navy },
    line: { type: 'none' },
  });
  slide.addText('1', {
    x: 0.95,
    y: 4.32,
    w: 0.9,
    h: 0.9,
    fontFace: FONT_FACE,
    fontSize: 24,
    bold: true,
    color: palette.white,
    align: 'center',
    valign: 'middle',
    margin: 0,
  });

  slide.addText('YOUR STATED PRIORITY', {
    x: 2.15,
    y: 3.92,
    w: 10.2,
    h: 0.28,
    fontFace: FONT_FACE,
    fontSize: 10.5,
    bold: true,
    color: palette.blue,
    charSpacing: 1.5,
    margin: 0,
  });

  const priorityFontSize = s4.statedPriority.length > 56 ? 21 : 24;
  const priorityRuns = buildHighlightedRuns(
    s4.statedPriority,
    s4.statedPriorityHighlight,
    { fontFace: FONT_FACE, fontSize: priorityFontSize, bold: true, color: palette.navy },
    { color: palette.blue }
  );
  slide.addText(priorityRuns, {
    x: 2.15,
    y: 4.24,
    w: 10.2,
    h: 0.94,
    valign: 'middle',
    margin: 0,
  });

  slide.addText(s4.statedPrioritySource, {
    x: 2.15,
    y: 5.24,
    w: 10.2,
    h: 0.42,
    fontFace: FONT_FACE,
    fontSize: 10,
    color: palette.muted,
    valign: 'middle',
    margin: 0,
  });

  addQuestionBar(slide, s4.question, palette);
  slide.addNotes(s4.speakerNotes);
}

function renderSlide5InYourWords(
  pptx: PptxGenJS,
  deck: MeetingSlidesDeck,
  palette: DeckPalette,
  slideNumber: number
): void {
  const s5 = deck.slides.slide5;
  const slide = pptx.addSlide();
  addSlideHeader(slide, s5.title, palette, slideNumber);

  if (s5.mode === 'quote_and_events' && s5.quote) {
    const q = s5.quote;

    // Left Navy quote card
    slide.addShape('roundRect', {
      x: 0.6,
      y: 1.52,
      w: 6.7,
      h: 4.28,
      fill: { color: palette.navy },
      line: { type: 'none' },
      rectRadius: 0.06,
    });

    const quotedStr = `“${q.text}”`;
    const quoteFontSize = q.text.length > 135 ? 19 : q.text.length > 95 ? 21.5 : 24;
    const quoteRuns = buildHighlightedRuns(
      quotedStr,
      q.highlight,
      { fontFace: FONT_FACE, fontSize: quoteFontSize, bold: true, color: palette.white },
      { color: palette.quoteHighlight }
    );
    slide.addText(quoteRuns, {
      x: 0.95,
      y: 1.72,
      w: 6.0,
      h: 2.4,
      valign: 'middle',
      margin: 0,
    });

    // Divider inside quote card
    slide.addShape('line', {
      x: 0.95,
      y: 4.24,
      w: 6.0,
      h: 0,
      line: { color: palette.slate, width: 1 },
    });

    // Speaker initials badge (crisp white badge with navy initials matching Northgate v3)
    slide.addShape('ellipse', {
      x: 0.95,
      y: 4.52,
      w: 0.78,
      h: 0.78,
      fill: { color: palette.white },
      line: { type: 'none' },
    });
    slide.addText(getInitials(q.speakerName), {
      x: 0.95,
      y: 4.52,
      w: 0.78,
      h: 0.78,
      fontFace: FONT_FACE,
      fontSize: 14,
      bold: true,
      color: palette.navy,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });

    slide.addText(q.speakerName, {
      x: 1.9,
      y: 4.42,
      w: 5.1,
      h: 0.32,
      fontFace: FONT_FACE,
      fontSize: 13.5,
      bold: true,
      color: palette.white,
      margin: 0,
    });
    slide.addText(q.speakerTitle, {
      x: 1.9,
      y: 4.76,
      w: 5.1,
      h: 0.42,
      fontFace: FONT_FACE,
      fontSize: 10.5,
      color: palette.coverMuted,
      valign: 'top',
      margin: 0,
    });
    slide.addText(`${q.source}, ${q.date}`, {
      x: 1.9,
      y: 5.22,
      w: 5.1,
      h: 0.4,
      fontFace: FONT_FACE,
      fontSize: 9.5,
      color: palette.quoteHighlight,
      valign: 'bottom',
      margin: 0,
    });

    // Right column: WHAT HAS CHANGED + vertical timeline rail + 2 event cards
    slide.addText('WHAT HAS CHANGED', {
      x: 7.75,
      y: 1.52,
      w: 4.98,
      h: 0.3,
      fontFace: FONT_FACE,
      fontSize: 11,
      bold: true,
      color: palette.blue,
      charSpacing: 1.5,
      margin: 0,
    });

    slide.addShape('line', {
      x: 7.88,
      y: 2.25,
      w: 0,
      h: 2.9,
      line: { color: palette.subtleBorder, width: 2 },
    });

    const eventYs = [1.96, 3.96];
    s5.events.slice(0, 2).forEach((ev, idx) => {
      const ey = eventYs[idx];
      // Timeline dot
      slide.addShape('ellipse', {
        x: 7.78,
        y: ey + 0.32,
        w: 0.2,
        h: 0.2,
        fill: { color: palette.blue },
        line: { color: palette.white, width: 1.5 },
      });

      // Event surface card
      slide.addShape('roundRect', {
        x: 8.2,
        y: ey,
        w: 4.53,
        h: 1.8,
        fill: { color: palette.surface },
        line: { type: 'none' },
        rectRadius: 0.08,
      });

      slide.addText(ev.date, {
        x: 8.42,
        y: ey + 0.14,
        w: 4.1,
        h: 0.24,
        fontFace: FONT_FACE,
        fontSize: 10.5,
        bold: true,
        color: palette.blue,
        margin: 0,
      });

      const evRuns = buildHighlightedRuns(
        ev.text,
        ev.highlight,
        { fontFace: FONT_FACE, fontSize: ev.text.length > 60 ? 12.5 : 13.5, color: palette.ink },
        { bold: true, color: palette.blue }
      );
      slide.addText(evRuns, {
        x: 8.42,
        y: ey + 0.4,
        w: 4.1,
        h: 0.88,
        valign: 'top',
        margin: 0,
      });

      slide.addText(`Source: ${ev.source}`, {
        x: 8.42,
        y: ey + 1.32,
        w: 4.1,
        h: 0.38,
        fontFace: FONT_FACE,
        fontSize: 9.5,
        color: palette.muted,
        valign: 'bottom',
        margin: 0,
      });
    });
  } else {
    // Thin-brief fallback mode: What Has Changed (full-width up to 3 dated events)
    slide.addText('RECENT PUBLIC DEVELOPMENTS', {
      x: 0.6,
      y: 1.48,
      w: 12.13,
      h: 0.3,
      fontFace: FONT_FACE,
      fontSize: 11,
      bold: true,
      color: palette.blue,
      charSpacing: 1.5,
      margin: 0,
    });

    const events = s5.events.slice(0, 3);
    if (events.length === 0) {
      slide.addShape('roundRect', {
        x: 0.6,
        y: 1.95,
        w: 12.13,
        h: 3.75,
        fill: { color: palette.surface },
        line: { type: 'none' },
        rectRadius: 0.08,
      });
      slide.addText('Limited recent public announcements were available. Ask the buyer what has shifted most in the last 6 months.', {
        x: 1.0,
        y: 3.1,
        w: 11.33,
        h: 1.2,
        fontFace: FONT_FACE,
        fontSize: 16,
        italic: true,
        color: palette.muted,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
    } else {
      const layout =
        events.length === 3
          ? { w: 3.85, xs: [0.6, 4.74, 8.88] }
          : events.length === 2
            ? { w: 5.9, xs: [0.6, 6.83] }
            : { w: 12.13, xs: [0.6] };

      // Horizontal timeline rail across cards
      if (events.length > 1) {
        slide.addShape('line', {
          x: layout.xs[0] + 0.5,
          y: 2.04,
          w: layout.xs[events.length - 1] - layout.xs[0],
          h: 0,
          line: { color: palette.subtleBorder, width: 2 },
        });
      }

      events.forEach((ev, idx) => {
        const ex = layout.xs[idx];
        const ew = layout.w;

        // Node dot on rail
        slide.addShape('ellipse', {
          x: ex + 0.4,
          y: 1.94,
          w: 0.2,
          h: 0.2,
          fill: { color: palette.blue },
          line: { color: palette.white, width: 1.5 },
        });

        // Event card
        slide.addShape('roundRect', {
          x: ex,
          y: 2.3,
          w: ew,
          h: 3.45,
          fill: { color: palette.surface },
          line: { type: 'none' },
          rectRadius: 0.08,
        });

        // Date pill
        slide.addShape('roundRect', {
          x: ex + 0.28,
          y: 2.55,
          w: Math.min(2.0, ew - 0.56),
          h: 0.34,
          fill: { color: palette.ice },
          line: { type: 'none' },
          rectRadius: 0.5,
        });
        slide.addText(ev.date, {
          x: ex + 0.28,
          y: 2.55,
          w: Math.min(2.0, ew - 0.56),
          h: 0.34,
          fontFace: FONT_FACE,
          fontSize: 11,
          bold: true,
          color: palette.blue,
          align: 'center',
          valign: 'middle',
          margin: 0,
        });

        const evRuns = buildHighlightedRuns(
          ev.text,
          ev.highlight,
          { fontFace: FONT_FACE, fontSize: ev.text.length > 60 ? 14 : 15, color: palette.ink },
          { bold: true, color: palette.blue }
        );
        slide.addText(evRuns, {
          x: ex + 0.28,
          y: 3.06,
          w: ew - 0.56,
          h: 1.88,
          valign: 'top',
          margin: 0,
        });

        slide.addText(`Source: ${ev.source}`, {
          x: ex + 0.28,
          y: 5.04,
          w: ew - 0.56,
          h: 0.56,
          fontFace: FONT_FACE,
          fontSize: 9.5,
          color: palette.muted,
          valign: 'bottom',
          margin: 0,
        });
      });
    }
  }

  addQuestionBar(slide, s5.question, palette);
  slide.addNotes(s5.speakerNotes);
}

function renderUnderstandingSlide(
  pptx: PptxGenJS,
  data: MeetingSlideUnderstanding,
  palette: DeckPalette,
  slideNumber: number,
  includeInfographics: boolean
): void {
  const slide = pptx.addSlide();
  addSlideHeader(slide, data.title, palette, slideNumber);

  // Left column: Objective box
  slide.addText('Your Objective', {
    x: 0.6,
    y: 1.48,
    w: 4.6,
    h: 0.32,
    fontFace: FONT_FACE,
    fontSize: 11.5,
    bold: true,
    color: palette.navy,
    margin: 0,
  });

  slide.addShape('roundRect', {
    x: 0.6,
    y: 1.85,
    w: 4.6,
    h: 1.45,
    fill: { color: palette.navy },
    line: { type: 'none' },
    rectRadius: 0.08,
  });
  const objectiveBullets = data.objectiveLines
    .map((l) => l.replace(/^[•\-–—*]\s*/, '').trim())
    .filter(Boolean);
  const objFontSize = objectiveBullets.some((b) => b.length > 32) ? 13 : 14.5;
  slide.addText(
    objectiveBullets.map((line, idx) => ({
      text: line,
      options: {
        fontFace: FONT_FACE,
        fontSize: objFontSize,
        color: palette.white,
        bullet: true,
        paraSpaceAfter: idx === 0 && objectiveBullets.length > 1 ? 4 : 0,
        breakLine: idx < objectiveBullets.length - 1,
      },
    })),
    {
      x: 0.8,
      y: 1.92,
      w: 4.2,
      h: 1.32,
      valign: 'middle',
      margin: 0,
    }
  );

  // Down arrow
  slide.addShape('downArrow', {
    x: 2.6,
    y: 3.38,
    w: 0.6,
    h: 0.42,
    fill: { color: palette.ice },
    line: { color: palette.slate, width: 1 },
  });

  // Function box
  slide.addText('How Your Function Supports It', {
    x: 0.6,
    y: 3.88,
    w: 4.6,
    h: 0.32,
    fontFace: FONT_FACE,
    fontSize: 11.5,
    bold: true,
    color: palette.slate,
    margin: 0,
  });

  slide.addShape('roundRect', {
    x: 0.6,
    y: 4.23,
    w: 4.6,
    h: 1.45,
    fill: { color: palette.slate },
    line: { type: 'none' },
    rectRadius: 0.08,
  });
  const functionBullets = data.functionLines
    .map((l) => l.replace(/^[•\-–—*]\s*/, '').trim())
    .filter(Boolean);
  const fnFontSize = functionBullets.some((b) => b.length > 32) ? 13 : 14.5;
  slide.addText(
    functionBullets.map((line, idx) => ({
      text: line,
      options: {
        fontFace: FONT_FACE,
        fontSize: fnFontSize,
        color: palette.white,
        bullet: true,
        paraSpaceAfter: idx === 0 && functionBullets.length > 1 ? 4 : 0,
        breakLine: idx < functionBullets.length - 1,
      },
    })),
    {
      x: 0.8,
      y: 4.3,
      w: 4.2,
      h: 1.32,
      valign: 'middle',
      margin: 0,
    }
  );

  // Right arrow connecting left boxes to initiatives
  slide.addShape('rightArrow', {
    x: 5.4,
    y: 3.3,
    w: 0.7,
    h: 0.6,
    fill: { color: palette.ice },
    line: { color: palette.blue, width: 1 },
  });

  // Right column header
  slide.addText('Initiatives We Expect on Your List', {
    x: 6.3,
    y: 1.48,
    w: 4.0,
    h: 0.32,
    fontFace: FONT_FACE,
    fontSize: 11.5,
    bold: true,
    color: palette.navy,
    margin: 0,
  });

  const initiatives = data.initiatives.slice(0, 5);
  if (includeInfographics && initiatives.length > 0) {
    const knownCount = initiatives.filter((i) => i.tag === 'Known').length;
    const readCount = initiatives.length - knownCount;
    slide.addShape('roundRect', {
      x: 10.48,
      y: 1.46,
      w: 2.25,
      h: 0.3,
      fill: { color: palette.surface },
      line: { color: palette.subtleBorder, width: 0.75 },
      rectRadius: 0.5,
    });
    slide.addText(
      [
        { text: `${knownCount} Known`, options: { fontFace: FONT_FACE, fontSize: 9.5, bold: true, color: palette.knownGreen } },
        { text: ' · ', options: { fontFace: FONT_FACE, fontSize: 9.5, color: palette.muted } },
        { text: `${readCount} Our read`, options: { fontFace: FONT_FACE, fontSize: 9.5, bold: true, color: palette.ourReadAmber } },
      ],
      {
        x: 10.48,
        y: 1.46,
        w: 2.25,
        h: 0.3,
        align: 'center',
        valign: 'middle',
        margin: 0,
      }
    );
  }

  // Up to 5 initiative rows (text padded strictly left of pill so ZERO overlap)
  initiatives.forEach((init, idx) => {
    const ry = 1.85 + idx * 0.78;
    slide.addShape('roundRect', {
      x: 6.3,
      y: ry,
      w: 6.43,
      h: 0.65,
      fill: { color: palette.ice },
      line: { type: 'none' },
      rectRadius: 0.1,
    });

    slide.addText(init.text, {
      x: 6.52,
      y: ry,
      w: 4.62,
      h: 0.65,
      fontFace: FONT_FACE,
      fontSize: init.text.length > 34 ? 12.5 : 13.5,
      bold: true,
      color: palette.navy,
      valign: 'middle',
      margin: 0,
    });

    const isKnown = init.tag === 'Known';
    slide.addShape('roundRect', {
      x: 11.3,
      y: ry + 0.17,
      w: 1.25,
      h: 0.3,
      fill: { color: isKnown ? palette.knownGreen : palette.ourReadAmber },
      line: { type: 'none' },
      rectRadius: 0.5,
    });
    slide.addText(isKnown ? 'Known' : 'Our read', {
      x: 11.3,
      y: ry + 0.17,
      w: 1.25,
      h: 0.3,
      fontFace: FONT_FACE,
      fontSize: 9.5,
      bold: true,
      color: palette.white,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });
  });

  addQuestionBar(slide, data.question, palette);
  slide.addNotes(data.speakerNotes);
}

function renderSlide8Evaluation(
  pptx: PptxGenJS,
  deck: MeetingSlidesDeck,
  palette: DeckPalette,
  slideNumber: number
): void {
  const s8 = deck.slides.slide8;
  const slide = pptx.addSlide();
  addSlideHeader(slide, s8.title, palette, slideNumber);

  // Step 1: Next Meeting(s) circle on left, copy on right
  slide.addShape('ellipse', {
    x: 1.0,
    y: 1.8,
    w: 2.0,
    h: 2.0,
    fill: { color: palette.navy },
    line: { type: 'none' },
  });
  slide.addText('Next\nMeeting(s)', {
    x: 1.0,
    y: 1.8,
    w: 2.0,
    h: 2.0,
    fontFace: FONT_FACE,
    fontSize: 17,
    bold: true,
    color: palette.white,
    align: 'center',
    valign: 'middle',
    margin: 0,
  });

  const buildStepRuns = (highlight: string, text: string): PptxGenJS.TextProps[] => {
    const cleanText = (text || '').trim();
    const cleanHighlight = (highlight || '').trim();
    // If step text already contains the highlight substring (Northgate v3 standard), bold that phrase in ink
    if (cleanHighlight && cleanText.toLowerCase().includes(cleanHighlight.toLowerCase())) {
      return buildHighlightedRuns(
        cleanText,
        cleanHighlight,
        { fontFace: FONT_FACE, fontSize: 18, color: palette.ink },
        { bold: true, color: palette.ink }
      );
    }
    // Backwards compatibility for legacy saved decks where highlight preceded text
    return [
      ...(cleanHighlight
        ? [
            {
              text: `${cleanHighlight} `,
              options: { fontFace: FONT_FACE, fontSize: 18, bold: true, color: palette.ink },
            },
          ]
        : []),
      {
        text: cleanText,
        options: { fontFace: FONT_FACE, fontSize: 18, color: palette.ink },
      },
    ];
  };

  slide.addText(buildStepRuns(s8.step1Highlight, s8.step1Text), {
    x: 3.4,
    y: 2.1,
    w: 8.85,
    h: 1.4,
    valign: 'middle',
    margin: 0,
  });

  // Optional native connecting chevron accent
  if (deck.includeInfographics) {
    slide.addShape('line', {
      x: 3.4,
      y: 3.98,
      w: 6.5,
      h: 0,
      line: { color: palette.subtleBorder, width: 1.5, dashType: 'dash' },
    });
    slide.addShape('chevron', {
      x: 6.45,
      y: 3.84,
      w: 0.42,
      h: 0.28,
      fill: { color: palette.blue },
      line: { type: 'none' },
    });
  }

  // Step 2: Align Capabilities circle on right, right-aligned copy on left
  slide.addShape('ellipse', {
    x: 10.3,
    y: 4.2,
    w: 2.0,
    h: 2.0,
    fill: { color: palette.slate },
    line: { type: 'none' },
  });
  slide.addText('Align\nCapabilities', {
    x: 10.3,
    y: 4.2,
    w: 2.0,
    h: 2.0,
    fontFace: FONT_FACE,
    fontSize: 17,
    bold: true,
    color: palette.white,
    align: 'center',
    valign: 'middle',
    margin: 0,
  });

  slide.addText(buildStepRuns(s8.step2Highlight, s8.step2Text), {
    x: 1.0,
    y: 4.5,
    w: 8.9,
    h: 1.4,
    align: 'right',
    valign: 'middle',
    margin: 0,
  });

  slide.addNotes(s8.speakerNotes);
}

function renderSlide9WaysToStart(
  pptx: PptxGenJS,
  deck: MeetingSlidesDeck,
  palette: DeckPalette,
  slideNumber: number
): void {
  const s9 = deck.slides.slide9;
  const slide = pptx.addSlide();
  addSlideHeader(slide, s9.title, palette, slideNumber);

  if (s9.isInsertPlaceholder) {
    slide.addShape('roundRect', {
      x: 0.6,
      y: 1.45,
      w: 12.13,
      h: 5.25,
      fill: { color: palette.white },
      line: { color: palette.blue, width: 1.75, dashType: 'dash' },
      rectRadius: 0.04,
    });
    slide.addShape('roundRect', {
      x: 0.9,
      y: 1.7,
      w: 1.25,
      h: 0.3,
      fill: { color: palette.blue },
      line: { type: 'none' },
      rectRadius: 0.5,
    });
    slide.addText('INSERT', {
      x: 0.9,
      y: 1.7,
      w: 1.25,
      h: 0.3,
      fontFace: FONT_FACE,
      fontSize: 10,
      bold: true,
      color: palette.white,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });
    slide.addText('Replace with your own. Offer the buyer a choice of next step, each tied to their objective.', {
      x: 2.3,
      y: 1.7,
      w: 10.1,
      h: 0.32,
      fontFace: FONT_FACE,
      fontSize: 12.5,
      color: palette.muted,
      valign: 'middle',
      margin: 0,
    });
  }

  const colXs = [0.9, 3.83, 6.76, 9.69];
  const colW = 2.75;
  const headerY = s9.isInsertPlaceholder ? 2.3 : 1.85;
  const bodyY = headerY + 0.95;
  const bodyH = s9.isInsertPlaceholder ? 3.1 : 3.65;

  s9.options.slice(0, 4).forEach((opt, idx) => {
    const cx = colXs[idx];

    // Header box (centered Option N + Title matching Northgate v3)
    slide.addShape('rect', {
      x: cx,
      y: headerY,
      w: colW,
      h: 0.95,
      fill: { color: palette.navy },
      line: { type: 'none' },
    });
    slide.addText(`Option ${idx + 1}`, {
      x: cx + 0.14,
      y: headerY + 0.07,
      w: colW - 0.28,
      h: 0.24,
      fontFace: FONT_FACE,
      fontSize: 10.5,
      bold: true,
      color: palette.quoteHighlight,
      align: 'center',
      margin: 0,
    });
    slide.addText(opt.title, {
      x: cx + 0.14,
      y: headerY + 0.31,
      w: colW - 0.28,
      h: 0.58,
      fontFace: FONT_FACE,
      fontSize: opt.title.length > 26 ? 12 : 13.5,
      bold: true,
      color: palette.white,
      align: 'center',
      valign: 'middle',
      margin: 0,
    });

    // Body box
    slide.addShape('rect', {
      x: cx,
      y: bodyY,
      w: colW,
      h: bodyH,
      fill: { color: palette.surface },
      line: { type: 'none' },
    });
    const cleanDesc = opt.description.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
    slide.addText(cleanDesc, {
      x: cx + 0.2,
      y: bodyY + 0.24,
      w: colW - 0.4,
      h: bodyH - 0.44,
      fontFace: FONT_FACE,
      fontSize: cleanDesc.length > 95 ? 12 : 13,
      color: palette.ink,
      valign: 'top',
      margin: 0,
    });
  });

  slide.addNotes(s9.speakerNotes);
}

// ============================================================================
// Public Export API
// ============================================================================

export function buildMeetingSlidesPptx(
  deck: MeetingSlidesDeck,
  sellerProfile: SellerProfile
): PptxGenJS {
  const PptxCtor = getPptxConstructor();
  const pptx = new PptxCtor();
  const palette = resolveDeckPalette(sellerProfile);

  pptx.layout = 'LAYOUT_WIDE';
  pptx.theme = { headFontFace: FONT_FACE, bodyFontFace: FONT_FACE };
  pptx.author = deck.slides.slide1.presenterName || sellerProfile.companyName || 'WhyLine';
  pptx.company = sellerProfile.companyName || 'WhyLine';
  pptx.subject = `${deck.slides.slide1.accountName} Executive Briefing`;
  pptx.title = deck.slides.slide1.title;

  let slideNum = 1;
  renderSlide1Cover(pptx, deck, sellerProfile, palette);

  slideNum += 1;
  renderSlide2Agenda(pptx, deck, palette, slideNum);

  slideNum += 1;
  renderSlide3WhySeller(pptx, deck, palette, slideNum);

  slideNum += 1;
  renderSlide4WhatWeFound(pptx, deck, palette, slideNum);

  slideNum += 1;
  renderSlide5InYourWords(pptx, deck, palette, slideNum);

  slideNum += 1;
  renderUnderstandingSlide(pptx, deck.slides.slide6, palette, slideNum, deck.includeInfographics);

  if (deck.includeSlide7 && deck.slides.slide7) {
    slideNum += 1;
    renderUnderstandingSlide(pptx, deck.slides.slide7, palette, slideNum, deck.includeInfographics);
  }

  slideNum += 1;
  renderSlide8Evaluation(pptx, deck, palette, slideNum);

  slideNum += 1;
  renderSlide9WaysToStart(pptx, deck, palette, slideNum);

  return pptx;
}

function buildDefaultFilename(deck: MeetingSlidesDeck): string {
  const safeAccount = (deck.slides.slide1.accountName || 'Account')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return `${safeAccount || 'Meeting'}_Meeting_Slides.pptx`;
}

export async function downloadMeetingSlidesPptx(
  deck: MeetingSlidesDeck,
  sellerProfile: SellerProfile,
  filename?: string
): Promise<void> {
  const pptx = buildMeetingSlidesPptx(deck, sellerProfile);
  const resolved = (filename || buildDefaultFilename(deck)).endsWith('.pptx')
    ? (filename || buildDefaultFilename(deck))
    : `${filename}.pptx`;
  await pptx.writeFile({ fileName: resolved });
}

export async function exportMeetingSlidesPptxBuffer(
  deck: MeetingSlidesDeck,
  sellerProfile: SellerProfile
): Promise<Uint8Array> {
  const pptx = buildMeetingSlidesPptx(deck, sellerProfile);
  const raw = await pptx.write({ outputType: 'uint8array' });
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (typeof raw === 'string') return new TextEncoder().encode(raw);
  if (typeof Blob !== 'undefined' && raw instanceof Blob) {
    return new Uint8Array(await raw.arrayBuffer());
  }
  throw new Error('Unexpected PPTX output buffer type.');
}
