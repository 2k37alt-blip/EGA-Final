import { Flame, WifiOff, AlertTriangle, ArrowUpRight, PauseCircle, RefreshCw } from 'lucide-react';
import { formatRelativeSeconds, getFreshnessStatus } from '../lib/emissionsMath';
import type { BoilerSummary } from '../lib/types';

interface OverviewViewProps {
  boilers: BoilerSummary[];
  nowMs: number;
  loading: boolean;
  onSelectBoiler: (boilerId: string) => void;
  onOpenAlerts: () => void;
  onToggleSimMode: (boilerId: string, mode: 'NORMAL' | 'STALE') => Promise<void>;
}

const firingLabelMap: Record<BoilerSummary['firingStatus'], string> = {
  FIRING: 'Đang đốt',
  MODULATING: 'Điều tải',
  STANDBY: 'Chờ đốt',
  STOPPED: 'Đang dừng',
  LOCKOUT: 'Lockout',
};

export function OverviewView({
  boilers,
  nowMs,
  loading,
  onSelectBoiler,
  onOpenAlerts,
  onToggleSimMode,
}: OverviewViewProps) {
  const boiler = boilers[0];

  if (loading && !boiler) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]" />
      </div>
    );
  }

  if (!boiler) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#131C26]">
        Chưa có cấu hình lò hơi.
      </div>
    );
  }

  const { secondsAgo, isStale } = getFreshnessStatus(boiler.lastUpdatedAt, nowMs, 60);
  const isOffline = isStale || !boiler.online;
  const isFiring = !isOffline && (boiler.firingStatus === 'FIRING' || boiler.firingStatus === 'MODULATING');
  const coWarn = boiler.thresholds?.coWarn ?? 80;
  const noxWarn = boiler.thresholds?.noxWarn ?? 95;
  const tempWarn = boiler.thresholds?.tempWarn ?? 205;

  const coHigh = !isOffline && boiler.latest.coPpm > coWarn;
  const noxHigh = !isOffline && boiler.latest.noxPpm > noxWarn;
  const tempHigh = !isOffline && boiler.latest.flueTempC > tempWarn;

  return (
    <div className="space-y-6">
      {/* Compact single-boiler status strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-[#131C26]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Trạng thái kết nối</p>
          <p
            className={`mt-1.5 text-lg font-semibold ${
              isOffline ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {isOffline ? 'Mất dữ liệu' : 'Online'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-[#131C26]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Chế độ đầu đốt</p>
          <p className="mt-1.5 flex items-baseline gap-2 text-lg font-semibold text-slate-900 dark:text-slate-50">
            <span>{isOffline ? 'Ngắt kết nối' : firingLabelMap[boiler.firingStatus]}</span>
            {!isOffline && (
              <span className="font-mono text-sm font-medium text-slate-500 tabular-nums">
                {boiler.burnerLoadPct.toFixed(0)}% tải
              </span>
            )}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-[#131C26]">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Hiệu suất đốt</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
            {isOffline ? '—' : boiler.latest.efficiencyPct.toFixed(2)}
            {!isOffline && <span className="ml-1 text-sm font-normal text-slate-400">%</span>}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenAlerts}
          className="rounded-lg border border-slate-200 bg-white px-5 py-4 text-left transition-colors hover:border-[#0B5CAD]/50 dark:border-slate-800 dark:bg-[#131C26] dark:hover:border-sky-500/50"
        >
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Cảnh báo đang mở</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              boiler.openAlertsCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-50'
            }`}
          >
            {boiler.openAlertsCount} <span className="text-sm font-normal text-slate-400">mục</span>
          </p>
        </button>
      </div>

      {/* Primary Single-Boiler Focal Card */}
      <article
        data-testid={`boiler-card-${boiler.code}`}
        data-stale={isOffline ? 'true' : 'false'}
        className={`rounded-lg border border-slate-200 bg-white p-6 transition-opacity dark:border-slate-800 dark:bg-[#131C26] ${
          isOffline ? 'opacity-60 grayscale-[20%]' : ''
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{boiler.code}</span>
              <span aria-hidden="true">·</span>
              <span>{boiler.location}</span>
              <span aria-hidden="true">·</span>
              <span>{boiler.fuelType}</span>
              <span aria-hidden="true">·</span>
              <span>{boiler.capacityLabel}</span>
            </div>
            <h2 className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50">
              {boiler.name}
            </h2>
          </div>

          <div className="flex flex-col items-end gap-1">
            {isOffline ? (
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-700 dark:text-red-400">
                <WifiOff className="h-4 w-4" />
                Mất dữ liệu
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                Online
              </span>
            )}

            <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              {isFiring ? (
                <Flame className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              ) : (
                <PauseCircle className="h-3.5 w-3.5 text-slate-400" />
              )}
              {isOffline ? 'Ngắt kết nối' : `${firingLabelMap[boiler.firingStatus]} · tải ${boiler.burnerLoadPct.toFixed(1)}%`}
            </span>
          </div>
        </div>

        {/* 4 Primary Indicators */}
        <div className="mt-6 grid grid-cols-2 gap-6 border-y border-slate-100 py-6 md:grid-cols-4 dark:border-slate-800">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">O₂ khói</p>
            <p className="mt-2 font-mono text-3xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
              {boiler.latest.o2Pct.toFixed(2)}
              <span className="ml-1.5 text-sm font-normal text-slate-400">%</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Dải vận hành: {boiler.thresholds?.o2Min ?? 2}–{boiler.thresholds?.o2Max ?? 6}%
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">CO</p>
            <p
              className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${
                coHigh ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-50'
              }`}
            >
              {boiler.latest.coPpm.toFixed(1)}
              <span className="ml-1.5 text-sm font-normal text-slate-400">ppm</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Ngưỡng cảnh báo: {coWarn} ppm
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">NOx</p>
            <p
              className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${
                noxHigh ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-50'
              }`}
            >
              {boiler.latest.noxPpm.toFixed(1)}
              <span className="ml-1.5 text-sm font-normal text-slate-400">ppm</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Ngưỡng cảnh báo: {noxWarn} ppm
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Nhiệt độ khói</p>
            <p
              className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${
                tempHigh ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-50'
              }`}
            >
              {boiler.latest.flueTempC.toFixed(1)}
              <span className="ml-1.5 text-sm font-normal text-slate-400">°C</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Ngưỡng cảnh báo: {tempWarn} °C
            </p>
          </div>
        </div>

        {/* Footer: freshness + actions */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span
              className={`font-mono tabular-nums ${
                isOffline
                  ? 'font-semibold text-red-700 dark:text-red-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {formatRelativeSeconds(secondsAgo)}
            </span>
            {boiler.openAlertsCount > 0 && (
              <button
                type="button"
                onClick={onOpenAlerts}
                className="inline-flex items-center gap-1 font-medium text-amber-700 hover:underline dark:text-amber-400"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {boiler.openAlertsCount} cảnh báo cần xử lý
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void onToggleSimMode(boiler.id, boiler.simMode === 'STALE' ? 'NORMAL' : 'STALE')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {boiler.simMode === 'STALE' ? 'Khôi phục tín hiệu' : 'Giả lập mất tín hiệu'}
            </button>

            <button
              type="button"
              onClick={() => onSelectBoiler(boiler.id)}
              className="inline-flex items-center gap-1 rounded-md bg-[#0B5CAD] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#094a8a]"
            >
              Chi tiết trực tiếp
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </article>

      {/* Hardware pipeline context row */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <span>Chuỗi thu thập: Autoflame Mk8 · EGA EVO · DTI · GL.iNet GL-X3000 5G → Render / Turso</span>
        <span className="font-mono tabular-nums">
          DTI: {boiler.dtiConnected && !isOffline ? 'Đã kết nối' : 'Mất kết nối'} · 5G: {boiler.router5gConnected && !isOffline ? 'Ổn định' : 'Mất sóng'} · Ngưỡng mất dữ liệu: &gt; 60 giây
        </span>
      </div>
    </div>
  );
}
