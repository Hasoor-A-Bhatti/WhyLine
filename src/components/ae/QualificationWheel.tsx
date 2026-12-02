import React from 'react';
import { FrameworkViewItem } from '../../services/frameworkMapper';
import { QualificationStatus } from '../../types/whyline';

interface QualificationWheelProps {
  items: FrameworkViewItem[];
  activeCode: string | null;
  onSelect: (item: FrameworkViewItem) => void;
}

const EDITORIAL_WHEEL_COLORS: Record<QualificationStatus, string> = {
  Confirmed: '#2f7b55',
  'Confirmed verbal': '#541625',
  'Buyer stated': '#c3912e',
  Hypothesis: '#942b44',
  Unknown: '#b5aa9c',
};

/**
 * Interactive SVG Qualification Wheel
 * Behaviour 8: Shows every letter colored by its evidence status. NEVER displays a single % score!
 */
export function QualificationWheel({ items, activeCode, onSelect }: QualificationWheelProps) {
  const size = 290;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 122;
  const innerR = 64;
  const count = items.length;
  const gapAngle = 0.045;

  const confirmedCount = items.filter((i) => i.status === 'Confirmed').length;
  const verbalCount = items.filter((i) => i.status === 'Confirmed verbal').length;

  const polarToCartesian = (r: number, angleRad: number) => ({
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  });

  const buildArcPath = (startAngle: number, endAngle: number) => {
    const p1 = polarToCartesian(outerR, startAngle);
    const p2 = polarToCartesian(outerR, endAngle);
    const p3 = polarToCartesian(innerR, endAngle);
    const p4 = polarToCartesian(innerR, startAngle);
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

    return [
      `M ${p1.x} ${p1.y}`,
      `A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x} ${p2.y}`,
      `L ${p3.x} ${p3.y}`,
      `A ${innerR} ${innerR} 0 ${largeArc} 0 ${p4.x} ${p4.y}`,
      'Z',
    ].join(' ');
  };

  return (
    <div className="flex w-full max-w-full flex-col items-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="max-w-[240px] sm:max-w-[300px] mx-auto w-full h-auto drop-shadow-[0_14px_28px_rgba(54,13,24,0.14)]"
        role="img"
        aria-label="Qualification wheel by letter status"
      >
        {/* Subtle parchment outer guide ring */}
        <circle
          cx={cx}
          cy={cy}
          r={outerR + 6}
          fill="none"
          stroke="rgba(227,218,206,0.75)"
          strokeWidth={1}
        />

        {items.map((item, idx) => {
          const stepAngle = (Math.PI * 2) / count;
          const start = -Math.PI / 2 + idx * stepAngle + gapAngle / 2;
          const end = -Math.PI / 2 + (idx + 1) * stepAngle - gapAngle / 2;
          const mid = (start + end) / 2;
          const labelPos = polarToCartesian((outerR + innerR) / 2, mid);
          const fillHex = EDITORIAL_WHEEL_COLORS[item.status];
          const key = `${item.displayCode}-${item.displayName}`;
          const isSelected = activeCode === key;

          return (
            <g
              key={key}
              role="button"
              tabIndex={0}
              aria-label={`${item.displayCode} ${item.displayName} — ${item.status}`}
              onClick={() => onSelect(item)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(item);
                }
              }}
              className="cursor-pointer transition-opacity duration-200 hover:opacity-95 focus:outline-none"
            >
              <path
                d={buildArcPath(start, end)}
                fill={fillHex}
                fillOpacity={isSelected ? 1 : 0.88}
                stroke={isSelected ? '#2b0912' : '#fffdf9'}
                strokeWidth={isSelected ? 2.8 : 2}
              />
              <text
                x={labelPos.x}
                y={labelPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                className="pointer-events-none select-none fill-[#fdfaf5] text-[13px] font-bold tracking-tight"
              >
                {item.displayCode}
              </text>
            </g>
          );
        })}

        {/* Crisp Ivory Glass Center Disc — explicitly letter counts, NEVER a single deal health % */}
        <circle
          cx={cx}
          cy={cy}
          r={innerR - 4}
          fill="#fffdf9"
          stroke="rgba(227,218,206,0.95)"
          strokeWidth={1.5}
        />
        <circle
          cx={cx}
          cy={cy}
          r={innerR - 8}
          fill="none"
          stroke="rgba(84,22,37,0.10)"
          strokeWidth={1}
        />
        <text
          x={cx}
          y={cy - 10}
          textAnchor="middle"
          className="font-display fill-[#1c1013] text-[22px] font-bold tabular-nums"
        >
          {confirmedCount} / {count}
        </text>
        <text
          x={cx}
          y={cy + 8}
          textAnchor="middle"
          className="fill-[#7c6b65] text-[9.5px] font-bold uppercase tracking-[0.14em]"
        >
          Confirmed
        </text>
        <text
          x={cx}
          y={cy + 23}
          textAnchor="middle"
          className="fill-[#541625] text-[10.5px] font-semibold tabular-nums"
        >
          +{verbalCount} verbal
        </text>
      </svg>

      {/* Architectural Legend */}
      <div className="mt-2.5 flex flex-wrap justify-center gap-x-2.5 gap-y-1 text-[10.5px] sm:text-[11px]">
        {(['Confirmed', 'Confirmed verbal', 'Buyer stated', 'Hypothesis', 'Unknown'] as const).map((st) => (
          <span key={st} className="inline-flex items-center gap-1 font-medium text-[#5c4c47]">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-[3px] ring-1 ring-black/10"
              style={{ backgroundColor: EDITORIAL_WHEEL_COLORS[st] }}
            />
            {st}
          </span>
        ))}
      </div>
    </div>
  );
}
