import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { apiFetch, formatDateTimeVN } from '../lib/api';
import type { ReportRow } from '../lib/types';

export function ReportsView() {
  const [period, setPeriod] = useState<'daily' | 'monthly'>('daily');
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [generatedAt, setGeneratedAt] = useState<string>('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    apiFetch<{ period: string; generatedAt: string; rows: ReportRow[] }>(`/api/reports?period=${period}`)
      .then((res) => {
        if (!cancelled) {
          setRows(res.rows);
          setGeneratedAt(res.generatedAt);
        }
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period]);

  const report = rows[0];

  const paramRows = report
    ? [
        {
          label: 'O₂ khói',
          unit: '%',
          avg: report.metrics.o2.avg.toFixed(2),
          min: report.metrics.o2.min.toFixed(2),
          max: report.metrics.o2.max.toFixed(2),
          limit: `≤ ${report.metrics.o2.limit} %`,
          exceedPct: report.metrics.o2.exceedPct,
        },
        {
          label: 'CO (Carbon Monoxide)',
          unit: 'ppm',
          avg: report.metrics.co.avg.toFixed(1),
          min: report.metrics.co.min.toFixed(1),
          max: report.metrics.co.max.toFixed(1),
          limit: `≤ ${report.metrics.co.limit} ppm`,
          exceedPct: report.metrics.co.exceedPct,
        },
        {
          label: 'NOx (quy đổi NO₂)',
          unit: 'ppm',
          avg: report.metrics.nox.avg.toFixed(1),
          min: report.metrics.nox.min.toFixed(1),
          max: report.metrics.nox.max.toFixed(1),
          limit: `≤ ${report.metrics.nox.limit} ppm`,
          exceedPct: report.metrics.nox.exceedPct,
        },
        {
          label: 'SO₂ (Sulfur Dioxide)',
          unit: 'ppm',
          avg: report.metrics.so2.avg.toFixed(1),
          min: report.metrics.so2.min.toFixed(1),
          max: report.metrics.so2.max.toFixed(1),
          limit: `≤ ${report.metrics.so2.limit} ppm`,
          exceedPct: report.metrics.so2.exceedPct,
        },
        {
          label: 'Nhiệt độ khói',
          unit: '°C',
          avg: report.metrics.temp.avg.toFixed(1),
          min: report.metrics.temp.min.toFixed(1),
          max: report.metrics.temp.max.toFixed(1),
          limit: `≤ ${report.metrics.temp.limit} °C`,
          exceedPct: report.metrics.temp.exceedPct,
        },
        {
          label: 'Hiệu suất đốt',
          unit: '%',
          avg: report.metrics.efficiency.avg.toFixed(2),
          min: report.metrics.efficiency.min.toFixed(2),
          max: report.metrics.efficiency.max.toFixed(2),
          limit: 'Tham chiếu',
          exceedPct: null,
        },
      ]
    : [];

  return (
    <div className="space-y-5 print-full">
      {/* Toolbar (hidden in PDF print) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-md bg-slate-200/70 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setPeriod('daily')}
            className={`rounded px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
              period === 'daily'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-50'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Báo cáo ngày (24h)
          </button>
          <button
            type="button"
            onClick={() => setPeriod('monthly')}
            className={`rounded px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
              period === 'monthly'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-50'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Báo cáo tháng (30 ngày)
          </button>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-4 py-2 text-xs font-medium text-white whitespace-nowrap hover:bg-[#094a8a]"
        >
          <Printer className="h-3.5 w-3.5" />
          Xuất PDF
        </button>
      </div>

      {/* Printable Report Sheet */}
      <article className="rounded-lg border border-slate-200 bg-white p-6 print-full dark:border-slate-800 dark:bg-[#131C26]">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {report ? `${report.boilerCode} · ${report.boilerName}` : 'Autoflame Mk8 / EGA EVO / DTI'}
            </p>
            <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-50">
              {period === 'daily'
                ? 'Báo cáo tổng hợp phát thải ngày (24 giờ)'
                : 'Báo cáo tổng hợp phát thải tháng (30 ngày)'}
            </h2>
          </div>
          <div className="text-right text-xs text-slate-500 tabular-nums dark:text-slate-400">
            <p>Thời điểm lập: {formatDateTimeVN(generatedAt)}</p>
            <p className="mt-0.5 font-mono">Đơn vị đo: ppm · % · °C (khí khô)</p>
          </div>
        </div>

        {/* Executive Summary Strip */}
        <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="border-b border-slate-100 pb-3 lg:border-b-0 lg:border-r lg:pr-4 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Tỷ lệ dữ liệu hợp lệ</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
              {report ? `${report.dataValidityPct.toFixed(1)}%` : '—'}
            </p>
          </div>
          <div className="border-b border-slate-100 pb-3 lg:border-b-0 lg:border-r lg:px-4 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">NOx trung bình / đỉnh</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
              {report ? `${report.metrics.nox.avg.toFixed(1)} / ${report.metrics.nox.max.toFixed(1)}` : '—'}
              {report && <span className="ml-1 text-xs font-normal text-slate-400">ppm</span>}
            </p>
          </div>
          <div className="border-b border-slate-100 pb-3 lg:border-b-0 lg:border-r lg:px-4 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">CO trung bình / đỉnh</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
              {report ? `${report.metrics.co.avg.toFixed(1)} / ${report.metrics.co.max.toFixed(1)}` : '—'}
              {report && <span className="ml-1 text-xs font-normal text-slate-400">ppm</span>}
            </p>
          </div>
          <div className="lg:pl-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Hiệu suất đốt trung bình</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
              {report ? `${report.metrics.efficiency.avg.toFixed(2)}%` : '—'}
            </p>
          </div>
        </div>

        {/* Per-Parameter Compliance Table for the single boiler */}
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-y border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
              <tr>
                <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Chỉ tiêu khí thải</th>
                <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Trung bình</th>
                <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Nhỏ nhất (Min)</th>
                <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Lớn nhất (Max)</th>
                <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Ngưỡng cho phép</th>
                <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">Tỷ lệ vượt ngưỡng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center font-sans text-slate-400">
                    Đang tổng hợp dữ liệu báo cáo...
                  </td>
                </tr>
              ) : (
                paramRows.map((item) => (
                  <tr key={item.label} className="print-break-inside-avoid">
                    <td className="px-4 py-3 font-sans font-medium text-slate-900 dark:text-slate-100">
                      {item.label}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {item.avg} <span className="text-slate-400">{item.unit}</span>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600 dark:text-slate-400">
                      {item.min} <span className="text-slate-400">{item.unit}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-slate-100">
                      {item.max} <span className="font-normal text-slate-400">{item.unit}</span>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-500">{item.limit}</td>
                    <td
                      className={`px-4 py-3 text-right font-semibold ${
                        item.exceedPct !== null && item.exceedPct > 0
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-slate-500'
                      }`}
                    >
                      {item.exceedPct === null ? '—' : `${item.exceedPct.toFixed(2)}%`}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Signature footer visible on PDF print */}
        <div className="print-only mt-10 grid grid-cols-3 gap-6 text-center text-xs text-slate-700">
          <div>
            <p className="font-semibold">Người lập báo cáo</p>
            <p className="mt-12 text-slate-400">(Ký, ghi rõ họ tên)</p>
          </div>
          <div>
            <p className="font-semibold">Phụ trách kỹ thuật lò</p>
            <p className="mt-12 text-slate-400">(Ký, ghi rõ họ tên)</p>
          </div>
          <div>
            <p className="font-semibold">Ban lãnh đạo nhà máy</p>
            <p className="mt-12 text-slate-400">(Ký duyệt)</p>
          </div>
        </div>
      </article>
    </div>
  );
}
