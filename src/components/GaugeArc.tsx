interface GaugeArcProps {
  label: string;
  value: number;
  unit: string;
  min?: number;
  max: number;
  warnThreshold?: number;
  critThreshold?: number;
  decimals?: number;
  stale?: boolean;
  subText?: string;
}

export function GaugeArc({
  label,
  value,
  unit,
  min = 0,
  max,
  warnThreshold,
  critThreshold,
  decimals = 1,
  stale = false,
  subText,
}: GaugeArcProps) {
  const radius = 44;
  const stroke = 8;
  const cx = 60;
  const cy = 58;
  const startAngle = -210;
  const endAngle = 30;
  const sweep = endAngle - startAngle; // 240 deg

  const clampRatio = (v: number) => Math.max(0, Math.min(1, (v - min) / Math.max(max - min, 0.001)));
  const ratio = clampRatio(value);

  const polar = (angleDeg: number, r = radius) => {
    const rad = (angleDeg * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  const arcPath = (a0: number, a1: number, r = radius) => {
    const p0 = polar(a0, r);
    const p1 = polar(a1, r);
    const largeArc = a1 - a0 > 180 ? 1 : 0;
    return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  };

  let state: 'normal' | 'warn' | 'crit' = 'normal';
  if (!stale) {
    if (critThreshold !== undefined && value >= critThreshold) state = 'crit';
    else if (warnThreshold !== undefined && value >= warnThreshold) state = 'warn';
  }

  const arcColor = stale
    ? 'stroke-slate-300 dark:stroke-slate-700'
    : state === 'crit'
    ? 'stroke-red-600 dark:stroke-red-500'
    : state === 'warn'
    ? 'stroke-amber-600 dark:stroke-amber-500'
    : 'stroke-[#0B5CAD] dark:stroke-sky-400';

  const valueColor = stale
    ? 'text-slate-400 dark:text-slate-500'
    : state === 'crit'
    ? 'text-red-700 dark:text-red-400'
    : state === 'warn'
    ? 'text-amber-700 dark:text-amber-400'
    : 'text-slate-900 dark:text-slate-50';

  const warnMarkerAngle = warnThreshold !== undefined ? startAngle + sweep * clampRatio(warnThreshold) : null;
  const warnPtOuter = warnMarkerAngle !== null ? polar(warnMarkerAngle, radius + 6) : null;
  const warnPtInner = warnMarkerAngle !== null ? polar(warnMarkerAngle, radius - 6) : null;

  return (
    <div
      className={`flex flex-col items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-3 transition-opacity dark:border-slate-800 dark:bg-[#131C26] ${
        stale ? 'opacity-60' : ''
      }`}
    >
      <div className="flex w-full items-baseline justify-between gap-1">
        <span className="truncate text-xs font-medium text-slate-600 dark:text-slate-400">{label}</span>
        {!stale && state === 'crit' && (
          <span className="shrink-0 text-[10px] font-semibold text-red-700 dark:text-red-400">Vượt</span>
        )}
        {!stale && state === 'warn' && (
          <span className="shrink-0 text-[10px] font-semibold text-amber-700 dark:text-amber-400">Cảnh báo</span>
        )}
        {stale && (
          <span className="shrink-0 text-[10px] font-medium text-slate-500">Mất DL</span>
        )}
      </div>

      <div className="relative mt-0.5 flex items-center justify-center">
        <svg viewBox="0 0 120 86" className="h-[88px] w-[124px]" aria-label={`${label}: ${value} ${unit}`}>
          <path
            d={arcPath(startAngle, endAngle)}
            fill="none"
            className="stroke-slate-200 dark:stroke-slate-800"
            strokeWidth={stroke}
            strokeLinecap="round"
          />
          {ratio > 0.005 && (
            <path
              d={arcPath(startAngle, startAngle + sweep * ratio)}
              fill="none"
              className={arcColor}
              strokeWidth={stroke}
              strokeLinecap="round"
            />
          )}
          {warnPtOuter && warnPtInner && (
            <line
              x1={warnPtInner.x}
              y1={warnPtInner.y}
              x2={warnPtOuter.x}
              y2={warnPtOuter.y}
              className="stroke-amber-600 dark:stroke-amber-400"
              strokeWidth={2}
            />
          )}
        </svg>

        <div className="absolute inset-x-0 bottom-1.5 flex flex-col items-center">
          <div className={`font-mono text-xl font-semibold leading-none tabular-nums ${valueColor}`}>
            {Number.isFinite(value) ? value.toFixed(decimals) : '—'}
          </div>
          <span className="mt-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">{unit}</span>
        </div>
      </div>

      <div className="mt-1 flex w-full items-center justify-between border-t border-slate-100 pt-1.5 text-[10px] text-slate-500 tabular-nums dark:border-slate-800/80 dark:text-slate-400">
        <span className="truncate">{subText ?? `Giới hạn: ${warnThreshold ?? max} ${unit}`}</span>
        <span className="shrink-0 font-mono">/{max}</span>
      </div>
    </div>
  );
}
