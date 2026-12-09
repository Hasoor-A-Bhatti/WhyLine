import React from 'react';
import { FrameworkViewItem } from '../../services/frameworkMapper';
import { QualificationStatus } from '../../types/whyline';

interface QualificationWheelProps {
  items: FrameworkViewItem[];
  activeCode: string | null;
  onSelect: (item: FrameworkViewItem) => void;
  showLegend?: boolean;
}

export const EDITORIAL_WHEEL_COLORS: Record<QualificationStatus, string> = {
  Confirmed: '#12804A',
  'Confirmed verbal': '#1B1A1F',
  'Buyer stated': '#8B5CF6',
  Hypothesis: '#6D28D9',
  Unknown: '#A1A1AA',
};

export const STATUS_PLAIN_ENGLISH: Record<QualificationStatus, string> = {
  Unknown: 'Not discussed',
  Hypothesis: 'Our assumption',
  'Buyer stated': 'Mentioned on call',
  'Confirmed verbal': 'Agreed on call',
  Confirmed: 'Verified in writing',
};

/**
 * Interactive Glossy SVG Qualification Wheel
 * Behaviour 8: Shows every letter colored by its evidence status. NEVER displays a single % score!
 */
export function QualificationWheel({
  items,
  activeCode,
  onSelect,
  showLegend = false,
}: QualificationWheelProps) {
  const size = 296;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 122;
  const innerR = 64;
  const count = Math.max(items.length, 1);
  const gapAngle = 0.048;

  const confirmedCount = items.filter((i) => i.status === 'Confirmed').length;
  const verbalCount = items.filter((i) => i.status === 'Confirmed verbal').length;

  const polarToCartesian = (r: number, angleRad: number) => ({
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  });

  const buildArcPath = (startAngle: number, endAngle: number, rOuter = outerR, rInner = innerR) => {
    const p1 = polarToCartesian(rOuter, startAngle);
    const p2 = polarToCartesian(rOuter, endAngle);
    const p3 = polarToCartesian(rInner, endAngle);
    const p4 = polarToCartesian(rInner, startAngle);
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

    return [
      `M ${p1.x} ${p1.y}`,
      `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${p2.x} ${p2.y}`,
      `L ${p3.x} ${p3.y}`,
      `A ${rInner} ${rInner} 0 ${largeArc} 0 ${p4.x} ${p4.y}`,
      'Z',
    ].join(' ');
  };

  return (
    <div className="flex w-full max-w-full flex-col items-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="mx-auto h-auto w-full max-w-[236px] sm:max-w-[280px] drop-shadow-[0_14px_28px_rgba(17,24,39,0.14)]"
        role="img"
        aria-label={`Qualification wheel: ${confirmedCount} of ${items.length} confirmed`}
      >
        <defs>
          <radialGradient id="whyline-ivory-sheen" cx="35%" cy="25%" r="75%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="68%" stopColor="#F8F9FC" />
            <stop offset="100%" stopColor="#F3EFFE" />
          </radialGradient>
          <linearGradient id="whyline-wedge-gloss" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.20" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#111827" stopOpacity="0.12" />
          </linearGradient>
          <linearGradient id="whyline-gold-ring" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#C4B5FD" />
            <stop offset="42%" stopColor="#8B5CF6" />
            <stop offset="72%" stopColor="#7C3AED" />
            <stop offset="100%" stopColor="#C4B5FD" />
          </linearGradient>
        </defs>

        {/* Fine 18K brushed gold metallic outer ring */}
        <circle
          cx={cx}
          cy={cy}
          r={outerR + 8}
          fill="none"
          stroke="url(#whyline-gold-ring)"
          strokeOpacity={0.72}
          strokeWidth={1.2}
        />
        <circle
          cx={cx}
          cy={cy}
          r={outerR + 4.5}
          fill="none"
          stroke="#8B5CF6"
          strokeOpacity={0.22}
          strokeWidth={0.75}
        />

        {items.map((item, idx) => {
          const stepAngle = (Math.PI * 2) / count;
          const start = -Math.PI / 2 + idx * stepAngle + gapAngle / 2;
          const end = -Math.PI / 2 + (idx + 1) * stepAngle - gapAngle / 2;
          const mid = (start + end) / 2;
          const key = `${item.displayCode}-${item.displayName}`;
          const isSelected = activeCode === key;
          const wedgeOuterR = isSelected ? outerR + 3 : outerR;
          const labelPos = polarToCartesian((wedgeOuterR + innerR) / 2, mid);
          const fillHex = EDITORIAL_WHEEL_COLORS[item.status];
          const plainHint = STATUS_PLAIN_ENGLISH[item.status];

          return (
            <g
              key={key}
              role="button"
              tabIndex={0}
              aria-label={`${item.displayCode} ${item.displayName} — ${item.status} (${plainHint})`}
              onClick={() => onSelect(item)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(item);
                }
              }}
              className="cursor-pointer transition-all duration-200 hover:opacity-100 focus:outline-none"
            >
              <title>{`${item.displayCode} · ${item.displayName} — ${item.status} (${plainHint})`}</title>
              <path
                d={buildArcPath(start, end, wedgeOuterR, innerR)}
                fill={fillHex}
                fillOpacity={isSelected ? 1 : 0.92}
                stroke={
                  isSelected
                    ? item.status === 'Confirmed verbal'
                      ? '#8B5CF6'
                      : '#111827'
                    : '#F8F9FC'
                }
                strokeWidth={isSelected ? 2.6 : 2}
              />
              {/* Subtle specular liquid-glass glaze over wedge */}
              <path
                d={buildArcPath(start, end, wedgeOuterR, innerR)}
                fill="url(#whyline-wedge-gloss)"
                className="pointer-events-none"
              />
              <text
                x={labelPos.x}
                y={labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                className={`pointer-events-none select-none text-[13px] font-bold tracking-tight ${
                  item.status === 'Unknown' ? 'fill-[#191626]' : 'fill-[#F8F9FC]'
                }`}
              >
                {item.displayCode}
              </text>
            </g>
          );
        })}

        {/* Pure Ivory Center Disc with 18K Gold Hairline — explicitly letter counts, NEVER a single deal health % */}
        <circle
          cx={cx}
          cy={cy}
          r={innerR - 4}
          fill="url(#whyline-ivory-sheen)"
          stroke="#8B5CF6"
          strokeOpacity={0.55}
          strokeWidth={1.35}
        />
        <circle
          cx={cx}
          cy={cy}
          r={innerR - 8}
          fill="none"
          stroke="#8B5CF6"
          strokeOpacity={0.22}
          strokeWidth={0.9}
        />
        <text
          x={cx}
          y={cy - 10}
          textAnchor="middle"
          className="font-display fill-[#111827] text-[22px] font-bold tabular-nums"
        >
          {confirmedCount} / {items.length}
        </text>
        <text
          x={cx}
          y={cy + 8}
          textAnchor="middle"
          className="fill-[#6B7280] text-[9.5px] font-bold uppercase tracking-[0.14em]"
        >
          Confirmed
        </text>
        <text
          x={cx}
          y={cy + 23}
          textAnchor="middle"
          className="fill-[#6D28D9] text-[10.5px] font-semibold tabular-nums"
        >
          +{verbalCount} verbal
        </text>
      </svg>

      {showLegend && (
        <div className="mt-2.5 flex flex-wrap justify-center gap-x-2.5 gap-y-1 text-[10.5px] sm:text-[11px]">
          {(['Unknown', 'Hypothesis', 'Buyer stated', 'Confirmed verbal', 'Confirmed'] as const).map((st) => (
            <span key={st} className="inline-flex items-center gap-1 font-medium text-[#4B5563]">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[3px] ring-1 ring-black/10"
                style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[st] }}
              />
              {st}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
