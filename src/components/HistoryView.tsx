import { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { Download, FileSpreadsheet } from 'lucide-react';
import { apiFetch, formatDateTimeVN, formatTimeShort } from '../lib/api';
import { formatGasValue } from '../lib/emissionsMath';
import type { BoilerSummary, ConcentrationUnit, TelemetryPoint } from '../lib/types';

interface HistoryViewProps {
  boilers: BoilerSummary[];
  selectedBoilerId: string;
  isDark: boolean;
  onSelectBoiler: (id: string) => void;
}

type SeriesKey = 'o2' | 'co' | 'nox' | 'so2' | 'temp' | 'eff';

const seriesDefs: Array<{ key: SeriesKey; label: string; color: string; isGas: boolean; defaultUnit: string }> = [
  { key: 'o2', label: 'O₂', color: '#059669', isGas: false, defaultUnit: '%' },
  { key: 'co', label: 'CO', color: '#D97706', isGas: true, defaultUnit: 'ppm' },
  { key: 'nox', label: 'NOx', color: '#0B5CAD', isGas: true, defaultUnit: 'ppm' },
  { key: 'so2', label: 'SO₂', color: '#7C3AED', isGas: true, defaultUnit: 'ppm' },
  { key: 'temp', label: 'Nhiệt độ khói', color: '#DC2626', isGas: false, defaultUnit: '°C' },
  { key: 'eff', label: 'Hiệu suất', color: '#0891B2', isGas: false, defaultUnit: '%' },
];

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function HistoryView({ boilers, selectedBoilerId, isDark, onSelectBoiler }: HistoryViewProps) {
  const [fromLocal, setFromLocal] = useState(() => toDatetimeLocalValue(new Date(Date.now() - 24 * 3600_000)));
  const [toLocal, setToLocal] = useState(() => toDatetimeLocalValue(new Date()));
  const [bucket, setBucket] = useState<1 | 15 | 60>(15);
  const [unit, setUnit] = useState<ConcentrationUnit>('ppm');
  const [normalizeO2, setNormalizeO2] = useState(false);
  const [refO2Pct, setRefO2Pct] = useState(3);
  const [selectedParams, setSelectedParams] = useState<SeriesKey[]>(['co', 'nox', 'o2']);
  const [points, setPoints] = useState<TelemetryPoint[]>([]);
  const [loading, setLoading] = useState(false);

  const boiler = boilers.find((b) => b.id === selectedBoilerId) ?? boilers[0];

  useEffect(() => {
    if (boiler) setRefO2Pct(boiler.refO2Pct);
  }, [boiler?.id, boiler?.refO2Pct]);

  useEffect(() => {
    if (!boiler) return;
    const fromIso = new Date(fromLocal).toISOString();
    const toIso = new Date(toLocal).toISOString();
    let cancelled = false;
    setLoading(true);
    apiFetch<{ points: TelemetryPoint[] }>(
      `/api/history?boilerId=${encodeURIComponent(boiler.id)}&from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&bucket=${bucket}`
    )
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
  }, [boiler?.id, fromLocal, toLocal, bucket]);

  const toggleParam = (key: SeriesKey) => {
    setSelectedParams((prev) =>
      prev.includes(key) ? (prev.length > 1 ? prev.filter((k) => k !== key) : prev) : [...prev, key]
    );
  };

  const transformed = useMemo(() => {
    return points.map((p) => {
      const co = formatGasValue(p.coPpm, 'co', p.o2Pct, { unit, normalizeO2, refO2Pct });
      const nox = formatGasValue(p.noxPpm, 'nox', p.o2Pct, { unit, normalizeO2, refO2Pct });
      const so2 = formatGasValue(p.so2Ppm, 'so2', p.o2Pct, { unit, normalizeO2, refO2Pct });
      return {
        ts: p.ts,
        label: formatTimeShort(p.ts),
        o2: Number(p.o2Pct.toFixed(2)),
        co: co !== null ? Number(co.toFixed(2)) : null,
        nox: nox !== null ? Number(nox.toFixed(2)) : null,
        so2: so2 !== null ? Number(so2.toFixed(2)) : null,
        temp: Number(p.flueTempC.toFixed(1)),
        eff: Number(p.efficiencyPct.toFixed(2)),
        load: Number(p.loadPct.toFixed(1)),
      };
    });
  }, [points, unit, normalizeO2, refO2Pct]);

  const unitLabel = unit === 'mg_nm3' ? 'mg/Nm³' : 'ppm';

  const exportUrl = (fmt: 'csv' | 'xlsx') => {
    if (!boiler) return '#';
    const qs = new URLSearchParams({
      boilerId: boiler.id,
      from: new Date(fromLocal).toISOString(),
      to: new Date(toLocal).toISOString(),
      bucket: String(bucket),
      unit,
      normalizeO2: String(normalizeO2),
      refO2: String(refO2Pct),
    });
    return `/api/history/export.${fmt}?${qs.toString()}`;
  };

  const gridStroke = isDark ? '#243040' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#64748B';

  return (
    <div className="space-y-5">
      {/* Filter & Controls Toolbar */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131C26]">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="hist-from" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Từ thời điểm
            </label>
            <input
              id="hist-from"
              type="datetime-local"
              value={fromLocal}
              onChange={(e) => setFromLocal(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label htmlFor="hist-to" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Đến thời điểm
            </label>
            <input
              id="hist-to"
              type="datetime-local"
              value={toLocal}
              onChange={(e) => setToLocal(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-600 dark:text-slate-400">Độ gộp dữ liệu</span>
            <div className="mt-1 flex gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
              {([1, 15, 60] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setBucket(m)}
                  className={`flex-1 rounded px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    bucket === m
                      ? 'bg-[#0B5CAD] text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  {m === 60 ? '1 giờ' : `${m} phút`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Row 2: parameter selection */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3.5 dark:border-slate-800">
          <span className="mr-1 text-xs font-medium text-slate-500 dark:text-slate-400">Tham số:</span>
          {seriesDefs.map((s) => {
            const checked = selectedParams.includes(s.key);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={checked}
                onClick={() => toggleParam(s.key)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  checked
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                }`}
              >
                <span className="h-2.5 w-1 rounded-[1px]" style={{ backgroundColor: s.color }} />
                {s.label}
              </button>
            );
          })}
        </div>

        {/* Row 3: unit switch + O2 normalization on left, exports on right */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3">
            {/* Unit toggle ppm <-> mg/Nm³ */}
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setUnit('ppm')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  unit === 'ppm' ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-50' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                ppm
              </button>
              <button
                type="button"
                onClick={() => setUnit('mg_nm3')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  unit === 'mg_nm3' ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-50' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                mg/Nm³
              </button>
            </div>

            {/* O2 reference correction */}
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={normalizeO2}
                onChange={(e) => setNormalizeO2(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#0B5CAD]"
              />
              <span>Quy đổi O₂ chuẩn</span>
              <input
                type="number"
                min={0}
                max={15}
                step={0.5}
                value={refO2Pct}
                onChange={(e) => setRefO2Pct(Number(e.target.value))}
                aria-label="Phần trăm O2 chuẩn"
                className="w-14 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-xs tabular-nums dark:border-slate-700 dark:bg-slate-900"
              />
              <span className="font-mono text-slate-500">%</span>
            </label>
          </div>

          {/* Export buttons */}
          <div className="flex items-center gap-2">
            <a
              href={exportUrl('csv')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất CSV
            </a>
            <a
              href={exportUrl('xlsx')}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap hover:bg-[#094a8a]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Xuất Excel
            </a>
          </div>
        </div>
      </section>

      {/* Chart */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131C26]">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Phân tích chuỗi thời gian ({transformed.length} bản ghi)
          </h2>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Đơn vị khí: {unitLabel}
            {normalizeO2 ? ` · Hiệu chỉnh @ O₂ = ${refO2Pct}%` : ' · Giá trị đo khô thực tế'}
          </p>
        </div>

        <div className="mt-4 h-[300px] w-full">
          {loading ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">Đang truy xuất lịch sử...</div>
          ) : transformed.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              Không tìm thấy bản ghi trong khoảng thời gian đã chọn.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={transformed} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                <XAxis dataKey="label" tick={{ fill: tickColor, fontSize: 11 }} tickLine={false} minTickGap={30} />
                <YAxis tick={{ fill: tickColor, fontSize: 11 }} tickLine={false} axisLine={false} width={48} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                    borderColor: isDark ? '#334155' : '#E2E8F0',
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                  labelFormatter={(_lbl, payload) => {
                    const ts = payload?.[0]?.payload?.ts;
                    return ts ? formatDateTimeVN(ts) : '';
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {seriesDefs
                  .filter((s) => selectedParams.includes(s.key))
                  .map((s) => (
                    <Line
                      key={s.key}
                      type="monotone"
                      dataKey={s.key}
                      name={`${s.label} (${s.isGas ? unitLabel : s.defaultUnit})`}
                      stroke={s.color}
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                  ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Data Table */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
        <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Bảng dữ liệu chi tiết (hiển thị tối đa 60 dòng gần nhất)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Thời gian</th>
                <th className="px-4 py-2.5 text-right font-medium whitespace-nowrap">O₂ (%)</th>
                <th className="px-4 py-2.5 text-right font-medium whitespace-nowrap">CO ({unitLabel})</th>
                <th className="px-4 py-2.5 text-right font-medium whitespace-nowrap">NOx ({unitLabel})</th>
                <th className="px-4 py-2.5 text-right font-medium whitespace-nowrap">SO₂ ({unitLabel})</th>
                <th className="px-4 py-2.5 text-right font-medium whitespace-nowrap">Nhiệt khói (°C)</th>
                <th className="px-4 py-2.5 text-right font-medium whitespace-nowrap">Hiệu suất (%)</th>
                <th className="px-4 py-2.5 text-right font-medium whitespace-nowrap">Tải (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums dark:divide-slate-800/80">
              {transformed.slice(-60).reverse().map((row) => (
                <tr key={row.ts} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2 font-sans text-slate-700 whitespace-nowrap dark:text-slate-300">
                    {formatDateTimeVN(row.ts)}
                  </td>
                  <td className="px-4 py-2 text-right">{row.o2.toFixed(2)}</td>
                  <td className="px-4 py-2 text-right">{row.co !== null ? row.co.toFixed(2) : '—'}</td>
                  <td className="px-4 py-2 text-right">{row.nox !== null ? row.nox.toFixed(2) : '—'}</td>
                  <td className="px-4 py-2 text-right">{row.so2 !== null ? row.so2.toFixed(2) : '—'}</td>
                  <td className="px-4 py-2 text-right">{row.temp.toFixed(1)}</td>
                  <td className="px-4 py-2 text-right">{row.eff.toFixed(2)}</td>
                  <td className="px-4 py-2 text-right">{row.load.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
