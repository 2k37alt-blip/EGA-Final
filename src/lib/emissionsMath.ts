import type { ConcentrationUnit, GasType, TelemetryPoint } from './types';

// Standard molar volume of an ideal gas at Normal conditions (0 °C, 101.325 kPa)
const MOLAR_VOLUME_NM3 = 22.414;

export const GAS_MOLAR_MASS: Record<GasType, number> = {
  co: 28.01,
  nox: 46.0055, // Reported as NO₂ equivalent per QCVN / EN standard
  so2: 64.066,
};

/**
 * Convert gas concentration from ppm (dry) to mg/Nm³.
 */
export function convertPpmToMgNm3(valuePpm: number, gas: GasType): number {
  if (!Number.isFinite(valuePpm)) return 0;
  return (valuePpm * GAS_MOLAR_MASS[gas]) / MOLAR_VOLUME_NM3;
}

/**
 * Convert gas concentration from mg/Nm³ to ppm (dry).
 */
export function convertMgNm3ToPpm(valueMg: number, gas: GasType): number {
  if (!Number.isFinite(valueMg)) return 0;
  return (valueMg * MOLAR_VOLUME_NM3) / GAS_MOLAR_MASS[gas];
}

/**
 * Normalize a measured flue gas concentration to reference O₂%.
 * Formula: C_ref = C_meas * (21 - O2_ref) / (21 - O2_meas)
 * Returns null if measured O₂ is invalid or too close to ambient air (>= 20.5%).
 */
export function normalizeToReferenceO2(
  concentration: number,
  measuredO2Pct: number,
  refO2Pct: number
): number | null {
  if (!Number.isFinite(concentration) || !Number.isFinite(measuredO2Pct) || !Number.isFinite(refO2Pct)) {
    return null;
  }
  if (measuredO2Pct < 0 || measuredO2Pct >= 20.5 || refO2Pct < 0 || refO2Pct >= 20.9) {
    return null;
  }
  return concentration * ((21 - refO2Pct) / (21 - measuredO2Pct));
}

/**
 * Transform a raw ppm gas reading into display value with optional unit conversion and O₂ correction.
 */
export function formatGasValue(
  rawPpm: number,
  gas: GasType,
  measuredO2Pct: number,
  options: { unit: ConcentrationUnit; normalizeO2: boolean; refO2Pct: number }
): number | null {
  let value: number | null = rawPpm;
  if (options.normalizeO2) {
    value = normalizeToReferenceO2(rawPpm, measuredO2Pct, options.refO2Pct);
  }
  if (value === null) return null;
  if (options.unit === 'mg_nm3') {
    return convertPpmToMgNm3(value, gas);
  }
  return value;
}

/**
 * Compute freshness state against the 60-second stale data threshold.
 */
export function getFreshnessStatus(
  lastUpdatedIso: string,
  nowMs: number,
  thresholdSec = 60
): { secondsAgo: number; isStale: boolean } {
  const updatedMs = Date.parse(lastUpdatedIso);
  if (Number.isNaN(updatedMs)) {
    return { secondsAgo: Number.POSITIVE_INFINITY, isStale: true };
  }
  const secondsAgo = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));
  return {
    secondsAgo,
    isStale: secondsAgo > thresholdSec,
  };
}

/**
 * Format Vietnamese elapsed freshness text as required ("cập nhật cách đây X giây").
 */
export function formatRelativeSeconds(secondsAgo: number): string {
  if (!Number.isFinite(secondsAgo)) return 'chưa có dữ liệu';
  if (secondsAgo < 120) {
    return `cập nhật cách đây ${secondsAgo} giây`;
  }
  if (secondsAgo < 3600) {
    const mins = Math.floor(secondsAgo / 60);
    const rem = secondsAgo % 60;
    return `cập nhật cách đây ${mins} phút ${rem} giây`;
  }
  const hours = Math.floor(secondsAgo / 3600);
  const mins = Math.floor((secondsAgo % 3600) / 60);
  return `cập nhật cách đây ${hours} giờ ${mins} phút`;
}

/**
 * Detect stuck/frozen sensor reading (flatline) when variance across consecutive samples <= epsilon.
 */
export function detectFlatline(
  values: number[],
  minSamples = 6,
  epsilon = 0.01
): boolean {
  if (values.length < minSamples) return false;
  const recent = values.slice(-minSamples);
  const minVal = Math.min(...recent);
  const maxVal = Math.max(...recent);
  return maxVal - minVal <= epsilon;
}

/**
 * Bucket telemetry points into 1, 15, or 60-minute averages.
 */
export function aggregateSeries(
  points: TelemetryPoint[],
  bucketMinutes: 1 | 15 | 60
): TelemetryPoint[] {
  if (points.length === 0) return [];
  const bucketMs = bucketMinutes * 60 * 1000;
  const groups = new Map<number, TelemetryPoint[]>();

  for (const pt of points) {
    const t = Date.parse(pt.ts);
    if (Number.isNaN(t)) continue;
    const key = Math.floor(t / bucketMs) * bucketMs;
    const arr = groups.get(key);
    if (arr) {
      arr.push(pt);
    } else {
      groups.set(key, [pt]);
    }
  }

  const keys = Array.from(groups.keys()).sort((a, b) => a - b);
  return keys.map((key) => {
    const arr = groups.get(key)!;
    const n = arr.length;
    const avg = (fn: (p: TelemetryPoint) => number) =>
      Number((arr.reduce((acc, item) => acc + fn(item), 0) / n).toFixed(2));
    return {
      ts: new Date(key).toISOString(),
      o2Pct: avg((p) => p.o2Pct),
      coPpm: avg((p) => p.coPpm),
      noxPpm: avg((p) => p.noxPpm),
      so2Ppm: avg((p) => p.so2Ppm),
      flueTempC: avg((p) => p.flueTempC),
      efficiencyPct: avg((p) => p.efficiencyPct),
      loadPct: avg((p) => p.loadPct),
      fuelServoPct: avg((p) => p.fuelServoPct),
      airServoPct: avg((p) => p.airServoPct),
    };
  });
}

/**
 * Compute daily/monthly compliance report statistics.
 */
export function computeComplianceStats(
  values: number[],
  limitValue: number,
  expectedCount: number
): { avg: number; max: number; min: number; exceedPct: number; validityPct: number } {
  const valid = values.filter((v) => Number.isFinite(v));
  const validCount = valid.length;
  if (validCount === 0) {
    return { avg: 0, max: 0, min: 0, exceedPct: 0, validityPct: 0 };
  }
  const sum = valid.reduce((a, b) => a + b, 0);
  const avg = Number((sum / validCount).toFixed(2));
  const max = Number(Math.max(...valid).toFixed(2));
  const min = Number(Math.min(...valid).toFixed(2));
  const exceedCount = valid.filter((v) => v > limitValue).length;
  const exceedPct = Number(((exceedCount / validCount) * 100).toFixed(2));
  const denom = Math.max(expectedCount, validCount, 1);
  const validityPct = Number(Math.min(100, (validCount / denom) * 100).toFixed(2));

  return { avg, max, min, exceedPct, validityPct };
}
