import React, { useMemo, useState } from 'react';
import { useTheme } from '../lib/theme';
import type { IntradaySignal } from '../types';

interface PriceChartProps {
  signal: IntradaySignal;
}

export const PriceChart: React.FC<PriceChartProps> = ({ signal }) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const bars = signal.chartBars || [];

  const layout = useMemo(() => {
    const width = 680;
    const height = 250;
    const padLeft = 14;
    const padRight = 68;
    const padTop = 18;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const prices: number[] = [
      signal.targetPrice1,
      signal.stopLoss,
      signal.entryPrice,
      signal.vwap,
    ];
    for (const b of bars) {
      prices.push(b.high, b.low, b.ema9, b.ema21);
    }
    const rawMin = Math.min(...prices);
    const rawMax = Math.max(...prices);
    const span = Math.max(rawMax - rawMin, 1);
    const minP = rawMin - span * 0.08;
    const maxP = rawMax + span * 0.08;

    const yOf = (p: number) =>
      padTop + ((maxP - p) / (maxP - minP)) * plotH;

    const stepX = bars.length > 0 ? plotW / bars.length : plotW;
    const xOf = (idx: number) => padLeft + idx * stepX + stepX / 2;

    const ema9Points = bars.map((b, i) => `${xOf(i).toFixed(1)},${yOf(b.ema9).toFixed(1)}`).join(' ');
    const ema21Points = bars.map((b, i) => `${xOf(i).toFixed(1)},${yOf(b.ema21).toFixed(1)}`).join(' ');

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      minP,
      maxP,
      yOf,
      xOf,
      stepX,
      ema9Points,
      ema21Points,
    };
  }, [bars, signal]);

  if (bars.length === 0) {
    return (
      <div className="h-60 flex items-center justify-center text-xs text-slate-500">
        Intraday candle series unavailable
      </div>
    );
  }

  const activeBar = hoverIdx !== null && bars[hoverIdx] ? bars[hoverIdx] : bars[bars.length - 1];
  const candleW = Math.max(4, Math.min(12, layout.stepX * 0.56));

  const levels = [
    { label: 'T1', price: signal.targetPrice1, color: '#059669', dash: '4 3' },
    { label: 'ENTRY', price: signal.entryPrice, color: '#2563EB', dash: '2 2' },
    { label: 'VWAP', price: signal.vwap, color: '#D97706', dash: '5 4' },
    { label: 'SL', price: signal.stopLoss, color: '#DC2626', dash: '4 3' },
  ];

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <span className="text-slate-500 dark:text-slate-400">{activeBar.time}</span>
          <span>O {activeBar.open.toFixed(2)}</span>
          <span>H {activeBar.high.toFixed(2)}</span>
          <span>L {activeBar.low.toFixed(2)}</span>
          <span className="font-semibold text-slate-900 dark:text-slate-100">C {activeBar.close.toFixed(2)}</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="w-3 h-0.5 bg-blue-600 dark:bg-blue-400 inline-block" />
            EMA 9
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="w-3 h-0.5 bg-slate-400 dark:bg-slate-500 inline-block" />
            EMA 21
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
            <span className="w-3 h-0.5 bg-amber-600 dark:bg-amber-400 inline-block" />
            VWAP
          </span>
        </div>
      </div>

      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="w-full h-auto select-none"
          role="img"
          aria-label={`${signal.symbol} intraday price chart with entry, target, and stop loss`}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = layout.padTop + t * layout.plotH;
            const p = layout.maxP - t * (layout.maxP - layout.minP);
            return (
              <g key={t}>
                <line
                  x1={layout.padLeft}
                  y1={y}
                  x2={layout.width - layout.padRight}
                  y2={y}
                  stroke={isDark ? '#1E293B' : '#E2E8F0'}
                  strokeWidth="1"
                />
                <text
                  x={layout.width - layout.padRight + 6}
                  y={y + 3}
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fill={isDark ? '#94A3B8' : '#64748B'}
                >
                  {p.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* Strategy levels (T1, Entry, VWAP, SL) */}
          {levels.map((lvl) => {
            const y = layout.yOf(lvl.price);
            return (
              <g key={lvl.label}>
                <line
                  x1={layout.padLeft}
                  y1={y}
                  x2={layout.width - layout.padRight}
                  y2={y}
                  stroke={lvl.color}
                  strokeWidth="1.15"
                  strokeDasharray={lvl.dash}
                  opacity={0.85}
                />
                <rect
                  x={layout.width - layout.padRight + 3}
                  y={y - 8}
                  width="62"
                  height="16"
                  rx="3"
                  fill={lvl.color}
                />
                <text
                  x={layout.width - layout.padRight + 7}
                  y={y + 3}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight="600"
                  fill="#FFFFFF"
                >
                  {lvl.label} {lvl.price.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* EMA curves */}
          <polyline
            fill="none"
            stroke="#94A3B8"
            strokeWidth="1.25"
            points={layout.ema21Points}
          />
          <polyline
            fill="none"
            stroke="#2563EB"
            strokeWidth="1.5"
            points={layout.ema9Points}
          />

          {/* Candlesticks */}
          {bars.map((bar, i) => {
            const x = layout.xOf(i);
            const yHigh = layout.yOf(bar.high);
            const yLow = layout.yOf(bar.low);
            const yOpen = layout.yOf(bar.open);
            const yClose = layout.yOf(bar.close);
            const up = bar.close >= bar.open;
            const color = up ? '#059669' : '#DC2626';
            const bodyTop = Math.min(yOpen, yClose);
            const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
            const isHovered = hoverIdx === i;

            return (
              <g
                key={`${bar.time}-${i}`}
                onMouseEnter={() => setHoverIdx(i)}
                className="cursor-crosshair"
              >
                {isHovered && (
                  <line
                    x1={x}
                    y1={layout.padTop}
                    x2={x}
                    y2={layout.height - layout.padBottom}
                    stroke={isDark ? '#475569' : '#CBD5E1'}
                    strokeWidth="1"
                  />
                )}
                <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth="1.2" />
                <rect
                  x={x - candleW / 2}
                  y={bodyTop}
                  width={candleW}
                  height={bodyH}
                  fill={color}
                  rx="1"
                />
                <rect
                  x={x - layout.stepX / 2}
                  y={layout.padTop}
                  width={layout.stepX}
                  height={layout.plotH}
                  fill="transparent"
                />
              </g>
            );
          })}

          {/* X-axis labels */}
          {bars.map((bar, i) => {
            if (i % 6 !== 0 && i !== bars.length - 1) return null;
            return (
              <text
                key={`lbl-${i}`}
                x={layout.xOf(i)}
                y={layout.height - 8}
                textAnchor="middle"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
                fill={isDark ? '#94A3B8' : '#64748B'}
              >
                {bar.time}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
};
