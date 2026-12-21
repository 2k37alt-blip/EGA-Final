import { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { ShieldAlert, Gauge, WifiOff, RefreshCw } from 'lucide-react';
import { GaugeArc } from './GaugeArc';
import { apiFetch, formatTimeShort } from '../lib/api';
import { formatRelativeSeconds, getFreshnessStatus } from '../lib/emissionsMath';
import type { BoilerSummary, TelemetryPoint } from '../lib/types';

interface LiveViewProps {
  boilers: BoilerSummary[];
  selectedBoilerId: string;
  nowMs: number;
  isDark: boolean;
  onSelectBoiler: (id: string) => void;
  onToggleSimMode: (boilerId: string, mode: 'NORMAL' | 'STALE') => Promise<void>;
}

type RangeKey = '1h' | '8h' | '24h' | '7d';
type ParamKey = 'noxPpm' | 'coPpm' | 'so2Ppm' | 'o2Pct' | 'flueTempC';

const paramMeta: Record<ParamKey, { label: string; unit: string; color: string }> = {
  noxPpm: { label: 'NOx', unit: 'ppm', color: '#0B5CAD' },
  coPpm: { label: 'CO', unit: 'ppm', color: '#D97706' },
  so2Ppm: { label: 'SO₂', unit: 'ppm', color: '#7C3AED' },
  o2Pct: { label: 'O₂', unit: '%', color: '#059669' },
  flueTempC: { label: 'Nhiệt độ khói', unit: '°C', color: '#DC2626' },
};

const ranges: Array<{ key: RangeKey; label: string }> = [
  { key: '1h', label: '1 giờ' },
  { key: '8h', label: '8 giờ' },
  { key: '24h', label: '24 giờ' },
  { key: '7d', label: '7 ngày' },
];

export function LiveView({
  boilers,
  selectedBoilerId,
  nowMs,
  isDark,
  onSelectBoiler,
  onToggleSimMode,
}: LiveViewProps) {
  const [range, setRange] = useState<RangeKey>('1h');
  const [activeParam, setActiveParam] = useState<ParamKey>('noxPpm');
  const [points, setPoints] = useState<TelemetryPoint[]>([]);
  const [loading, setLoading] = useState(false);

  const boiler = boilers.find((b) => b.id === selectedBoilerId) ?? boilers[0];

  useEffect(() => {
    if (!boiler) return;
    let cancelled = false;
    setLoading(true);
    apiFetch<{ points: TelemetryPoint[] }>(`/api/boilers/${boiler.id}/series?range=${range}`)
      .then((res) => {
        if (!cancelled) setPoints(res.points);
      })
      .catch(() => {
        if (!cancelled) setPoints([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [boiler?.id, boiler?.lastUpdatedAt, range]);

  if (!boiler) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#131C26]">
        Chưa có thiết bị lò hơi nào được cấu hình.
      </div>
    );
  }

  const { secondsAgo, isStale } = getFreshnessStatus(boiler.lastUpdatedAt, nowMs, 60);
  const th = boiler.thresholds;
  const warnLimit =
    activeParam === 'noxPpm'
      ? th?.noxWarn
      : activeParam === 'coPpm'
      ? th?.coWarn
      : activeParam === 'so2Ppm'
      ? th?.so2Warn
      : activeParam === 'o2Pct'
      ? th?.o2Max
      : th?.tempWarn;

  const critLimit =
    activeParam === 'noxPpm'
      ? th?.noxCrit
      : activeParam === 'coPpm'
      ? th?.coCrit
      : activeParam === 'so2Ppm'
      ? th?.so2Crit
      : activeParam === 'flueTempC'
      ? th?.tempCrit
      : undefined;

  const chartData = points.map((p) => ({
    ...p,
    label:
      range === '7d'
        ? new Date(p.ts).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })
        : formatTimeShort(p.ts),
  }));

  const gridStroke = isDark ? '#243040' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#64748B';

  return (
    <div className="space-y-6">
      {/* Boiler info & Freshness bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-mono font-semibold text-slate-900 dark:text-slate-50">{boiler.code}</span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
          <span className="font-medium text-slate-800 dark:text-slate-200">{boiler.name}</span>
          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
          <span className="text-xs text-slate-500 dark:text-slate-400">{boiler.location}</span>
        </div>

        <div className="flex items-center gap-3 text-xs">
          {isStale ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-400">
              <WifiOff className="h-3.5 w-3.5" />
              Mất dữ liệu · {formatRelativeSeconds(secondsAgo)}
            </span>
          ) : (
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {formatRelativeSeconds(secondsAgo)}
            </span>
          )}
          <button
            type="button"
            onClick={() => void onToggleSimMode(boiler.id, boiler.simMode === 'STALE' ? 'NORMAL' : 'STALE')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#131C26] dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3 w-3" />
            {boiler.simMode === 'STALE' ? 'Khôi phục tín hiệu' : 'Giả lập mất tín hiệu'}
          </button>
        </div>
      </div>

      {/* Top row: 6 large gauges */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <GaugeArc
          label="O₂ khói"
          value={boiler.latest.o2Pct}
          unit="%"
          min={0}
          max={12}
          warnThreshold={th?.o2Max ?? 6}
          decimals={2}
          stale={isStale}
          subText={`Chuẩn: ${boiler.refO2Pct}%`}
        />
        <GaugeArc
          label="CO"
          value={boiler.latest.coPpm}
          unit="ppm"
          max={200}
          warnThreshold={th?.coWarn ?? 80}
          critThreshold={th?.coCrit ?? 150}
          decimals={1}
          stale={isStale}
        />
        <GaugeArc
          label="NOx"
          value={boiler.latest.noxPpm}
          unit="ppm"
          max={200}
          warnThreshold={th?.noxWarn ?? 100}
          critThreshold={th?.noxCrit ?? 150}
          decimals={1}
          stale={isStale}
        />
        <GaugeArc
          label="SO₂"
          value={boiler.latest.so2Ppm}
          unit="ppm"
          max={160}
          warnThreshold={th?.so2Warn ?? 60}
          critThreshold={th?.so2Crit ?? 120}
          decimals={1}
          stale={isStale}
        />
        <GaugeArc
          label="Nhiệt độ khói"
          value={boiler.latest.flueTempC}
          unit="°C"
          min={60}
          max={280}
          warnThreshold={th?.tempWarn ?? 205}
          critThreshold={th?.tempCrit ?? 240}
          decimals={1}
          stale={isStale}
        />
        <GaugeArc
          label="Hiệu suất đốt"
          value={boiler.latest.efficiencyPct}
          unit="%"
          min={70}
          max={100}
          decimals={2}
          stale={isStale}
          subText="Tính theo Siegert"
        />
      </div>

      {/* Middle row: Interactive Trend Chart with Threshold Lines */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131C26]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Biểu đồ xu hướng — {paramMeta[activeParam].label} ({paramMeta[activeParam].unit})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Đường nét đứt hiển thị giới hạn cảnh báo ({warnLimit ?? '—'} {paramMeta[activeParam].unit})
              {critLimit !== undefined ? ` và nguy cấp (${critLimit} ${paramMeta[activeParam].unit})` : ''}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Parameter tabs */}
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
              {(Object.keys(paramMeta) as ParamKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveParam(key)}
                  className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    activeParam === key
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-50'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {paramMeta[key].label}
                </button>
              ))}
            </div>

            {/* Range quick buttons */}
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
              {ranges.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setRange(r.key)}
                  className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    range === r.key
                      ? 'bg-[#0B5CAD] text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-3 h-[265px] w-full">
          {loading && chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              Đang tải dữ liệu xu hướng...
            </div>
          ) : chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              Không có dữ liệu trong khoảng thời gian đã chọn.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 12, right: 18, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: tickColor, fontSize: 11 }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                  minTickGap={28}
                />
                <YAxis
                  tick={{ fill: tickColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                    borderColor: isDark ? '#334155' : '#E2E8F0',
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                  formatter={(val: unknown) => [
                    `${Number(val).toFixed(2)} ${paramMeta[activeParam].unit}`,
                    paramMeta[activeParam].label,
                  ]}
                  labelFormatter={(_lbl, payload) => {
                    const ts = payload?.[0]?.payload?.ts;
                    return ts ? new Date(ts).toLocaleString('vi-VN') : '';
                  }}
                />
                {warnLimit !== undefined && (
                  <ReferenceLine
                    y={warnLimit}
                    stroke="#D97706"
                    strokeDasharray="5 4"
                    label={{
                      value: `Cảnh báo ${warnLimit}`,
                      position: 'insideTopRight',
                      fill: '#D97706',
                      fontSize: 11,
                    }}
                  />
                )}
                {critLimit !== undefined && (
                  <ReferenceLine
                    y={critLimit}
                    stroke="#DC2626"
                    strokeDasharray="4 4"
                    label={{
                      value: `Nguy cấp ${critLimit}`,
                      position: 'insideTopRight',
                      fill: '#DC2626',
                      fontSize: 11,
                    }}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey={activeParam}
                  stroke={paramMeta[activeParam].color}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Bottom row: Autoflame Mk8 Burner Status */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131C26]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-[#0B5CAD] dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Trạng thái đầu đốt Autoflame Mk8
            </h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Nhiên liệu: {boiler.fuelType} · Công suất: {boiler.capacityLabel}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-4">
          {/* Load % */}
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-slate-500 dark:text-slate-400">Tải đầu đốt (Firing Rate)</span>
              <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                {boiler.burnerLoadPct.toFixed(1)}%
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-[#0B5CAD] transition-all dark:bg-sky-400"
                style={{ width: `${Math.min(100, Math.max(0, boiler.burnerLoadPct))}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              Chế độ: {boiler.firingStatus === 'FIRING' ? 'Đang đốt tự động' : boiler.firingStatus === 'MODULATING' ? 'Đang điều chỉnh tải' : boiler.firingStatus === 'STOPPED' ? 'Đang dừng' : boiler.firingStatus}
            </p>
          </div>

          {/* Fuel Servo */}
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-slate-500 dark:text-slate-400">Servo nhiên liệu (Fuel)</span>
              <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                {boiler.fuelServoPct.toFixed(1)}°
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-amber-600 transition-all dark:bg-amber-400"
                style={{ width: `${Math.min(100, Math.max(0, boiler.fuelServoPct))}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">Biên độ hành trình 0° – 90°</p>
          </div>

          {/* Air Servo */}
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-slate-500 dark:text-slate-400">Servo gió (Air Damper)</span>
              <span className="font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                {boiler.airServoPct.toFixed(1)}°
              </span>
            </div>
            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all dark:bg-emerald-400"
                style={{ width: `${Math.min(100, Math.max(0, boiler.airServoPct))}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">Đang bám đường cam EGA Trim</p>
          </div>

          {/* Error code & Lockout */}
          <div className="flex flex-col justify-between border-t border-slate-100 pt-3 md:border-l md:border-t-0 md:pl-6 md:pt-0 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500 dark:text-slate-400">Mã lỗi / Lockout</span>
              <span
                className={`font-mono text-sm font-semibold ${
                  boiler.lockoutStatus || boiler.errorCode !== '00'
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {boiler.errorCode === '00' ? '00 · Bình thường' : boiler.errorCode}
              </span>
            </div>

            {boiler.lockoutStatus ? (
              <div className="mt-2 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>Lockout: {boiler.lockoutReason || 'Cần kiểm tra tại tủ Mk8'}</span>
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                DTI: <strong className={boiler.dtiConnected ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>{boiler.dtiConnected ? 'Đã kết nối' : 'Mất kết nối'}</strong>
                {' · '}
                5G: <strong className={boiler.router5gConnected ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>{boiler.router5gConnected ? 'Ổn định' : 'Mất sóng'}</strong>
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
