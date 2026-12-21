import type { AlertSeverity, AlertType } from '../src/lib/types';
import { detectFlatline } from '../src/lib/emissionsMath';

export interface ThresholdRuleInput {
  o2Min: number;
  o2Max: number;
  coWarn: number;
  coCrit: number;
  noxWarn: number;
  noxCrit: number;
  so2Warn: number;
  so2Crit: number;
  tempWarn: number;
  tempCrit: number;
  staleTimeoutSec: number;
  flatlineMinutes: number;
}

export interface TelemetryRuleInput {
  o2Pct: number;
  coPpm: number;
  noxPpm: number;
  so2Ppm: number;
  flueTempC: number;
  lockout?: boolean;
  lockoutReason?: string;
  errorCode?: string;
}

export interface TriggeredAlertRule {
  type: AlertType;
  severity: AlertSeverity;
  parameter: string;
  message: string;
  valueText: string;
}

export interface AlertRecoveryKey {
  type: AlertType;
  parameter: string;
}

export interface AlertEvaluationResult {
  triggered: TriggeredAlertRule[];
  recoverKeys: AlertRecoveryKey[];
}

// 5% hysteresis factor prevents alert open/close flapping near thresholds
const HYSTERESIS = 0.95;

/**
 * Pure, deterministic evaluation of one telemetry reading against boiler thresholds.
 */
export function evaluateTelemetryAlerts(
  reading: TelemetryRuleInput,
  threshold: ThresholdRuleInput,
  recentCoSeries: number[] = []
): AlertEvaluationResult {
  const triggered: TriggeredAlertRule[] = [];
  const recoverKeys: AlertRecoveryKey[] = [];

  // O₂ range check (with 0.2% hysteresis on recovery)
  if (reading.o2Pct < threshold.o2Min) {
    triggered.push({
      type: 'EMISSION',
      severity: 'WARNING',
      parameter: 'O₂',
      message: `O₂ thấp dưới ngưỡng tối thiểu (${threshold.o2Min.toFixed(1)}%) — nguy cơ thiếu gió, tăng CO`,
      valueText: `${reading.o2Pct.toFixed(2)}%`,
    });
  } else if (reading.o2Pct > threshold.o2Max) {
    triggered.push({
      type: 'EMISSION',
      severity: 'WARNING',
      parameter: 'O₂',
      message: `O₂ cao vượt ngưỡng tối đa (${threshold.o2Max.toFixed(1)}%) — dư gió làm giảm hiệu suất đốt`,
      valueText: `${reading.o2Pct.toFixed(2)}%`,
    });
  } else if (reading.o2Pct >= threshold.o2Min + 0.2 && reading.o2Pct <= threshold.o2Max - 0.2) {
    recoverKeys.push({ type: 'EMISSION', parameter: 'O₂' });
  }

  // CO warning / critical
  if (reading.coPpm >= threshold.coCrit) {
    triggered.push({
      type: 'EMISSION',
      severity: 'CRITICAL',
      parameter: 'CO',
      message: `CO vượt ngưỡng nghiêm trọng (${threshold.coCrit} ppm)`,
      valueText: `${reading.coPpm.toFixed(1)} ppm`,
    });
  } else if (reading.coPpm >= threshold.coWarn) {
    triggered.push({
      type: 'EMISSION',
      severity: 'WARNING',
      parameter: 'CO',
      message: `CO vượt ngưỡng cảnh báo (${threshold.coWarn} ppm)`,
      valueText: `${reading.coPpm.toFixed(1)} ppm`,
    });
  } else if (reading.coPpm < threshold.coWarn * HYSTERESIS) {
    recoverKeys.push({ type: 'EMISSION', parameter: 'CO' });
  }

  // NOx warning / critical
  if (reading.noxPpm >= threshold.noxCrit) {
    triggered.push({
      type: 'EMISSION',
      severity: 'CRITICAL',
      parameter: 'NOx',
      message: `NOx vượt ngưỡng nghiêm trọng (${threshold.noxCrit} ppm)`,
      valueText: `${reading.noxPpm.toFixed(1)} ppm`,
    });
  } else if (reading.noxPpm >= threshold.noxWarn) {
    triggered.push({
      type: 'EMISSION',
      severity: 'WARNING',
      parameter: 'NOx',
      message: `NOx vượt ngưỡng cảnh báo (${threshold.noxWarn} ppm)`,
      valueText: `${reading.noxPpm.toFixed(1)} ppm`,
    });
  } else if (reading.noxPpm < threshold.noxWarn * HYSTERESIS) {
    recoverKeys.push({ type: 'EMISSION', parameter: 'NOx' });
  }

  // SO₂ warning / critical
  if (reading.so2Ppm >= threshold.so2Crit) {
    triggered.push({
      type: 'EMISSION',
      severity: 'CRITICAL',
      parameter: 'SO₂',
      message: `SO₂ vượt ngưỡng nghiêm trọng (${threshold.so2Crit} ppm)`,
      valueText: `${reading.so2Ppm.toFixed(1)} ppm`,
    });
  } else if (reading.so2Ppm >= threshold.so2Warn) {
    triggered.push({
      type: 'EMISSION',
      severity: 'WARNING',
      parameter: 'SO₂',
      message: `SO₂ vượt ngưỡng cảnh báo (${threshold.so2Warn} ppm)`,
      valueText: `${reading.so2Ppm.toFixed(1)} ppm`,
    });
  } else if (reading.so2Ppm < threshold.so2Warn * HYSTERESIS) {
    recoverKeys.push({ type: 'EMISSION', parameter: 'SO₂' });
  }

  // Flue gas temperature warning / critical
  if (reading.flueTempC >= threshold.tempCrit) {
    triggered.push({
      type: 'TEMPERATURE',
      severity: 'CRITICAL',
      parameter: 'T khói',
      message: `Nhiệt độ khói vượt ngưỡng nghiêm trọng (${threshold.tempCrit}°C)`,
      valueText: `${reading.flueTempC.toFixed(1)}°C`,
    });
  } else if (reading.flueTempC >= threshold.tempWarn) {
    triggered.push({
      type: 'TEMPERATURE',
      severity: 'WARNING',
      parameter: 'T khói',
      message: `Nhiệt độ khói vượt ngưỡng cảnh báo (${threshold.tempWarn}°C)`,
      valueText: `${reading.flueTempC.toFixed(1)}°C`,
    });
  } else if (reading.flueTempC < threshold.tempWarn * HYSTERESIS) {
    recoverKeys.push({ type: 'TEMPERATURE', parameter: 'T khói' });
  }

  // Autoflame Mk8 Lockout
  if (reading.lockout) {
    const code = reading.errorCode && reading.errorCode !== '00' ? `Mã lỗi ${reading.errorCode}` : 'Lockout đầu đốt';
    const detail = reading.lockoutReason?.trim() ? ` — ${reading.lockoutReason.trim()}` : '';
    triggered.push({
      type: 'LOCKOUT',
      severity: 'CRITICAL',
      parameter: 'Mk8 Lockout',
      message: `Đầu đốt Autoflame Mk8 bị khóa an toàn (${code})${detail}`,
      valueText: reading.errorCode || 'LOCKOUT',
    });
  } else if (reading.lockout === false) {
    recoverKeys.push({ type: 'LOCKOUT', parameter: 'Mk8 Lockout' });
  }

  // Flatline detection on CO sensor series
  if (recentCoSeries.length >= 6) {
    if (detectFlatline(recentCoSeries, 6, 0.01)) {
      triggered.push({
        type: 'FLATLINE',
        severity: 'WARNING',
        parameter: 'CO',
        message: 'Giá trị cảm biến CO đứng yên bất thường qua nhiều chu kỳ liên tiếp',
        valueText: `${reading.coPpm.toFixed(1)} ppm (Δ=0)`,
      });
    } else {
      recoverKeys.push({ type: 'FLATLINE', parameter: 'CO' });
    }
  }

  return { triggered, recoverKeys };
}

/**
 * Compute real data validity percentage from observed vs expected sample counts.
 */
export function computeDataValidityPct(validCount: number, expectedCount: number): number {
  if (!Number.isFinite(validCount) || validCount <= 0) return 0;
  if (!Number.isFinite(expectedCount) || expectedCount <= 0) return 100;
  return Number(Math.min(100, Math.max(0, (validCount / expectedCount) * 100)).toFixed(1));
}

/**
 * Compute sensor cell remaining health % and status from install/replacement/calibration dates.
 */
export function computeSensorHealth(
  installedAtIso: string,
  replaceDueAtIso: string,
  nextCalAtIso: string,
  nowMs = Date.now()
): { healthPct: number; status: 'GOOD' | 'DUE_SOON' | 'EXPIRED' } {
  const startMs = Date.parse(installedAtIso);
  const dueMs = Date.parse(replaceDueAtIso);
  const calMs = Date.parse(nextCalAtIso);

  if (Number.isNaN(startMs) || Number.isNaN(dueMs) || dueMs <= startMs) {
    return { healthPct: 100, status: 'GOOD' };
  }

  const totalSpan = dueMs - startMs;
  const remaining = dueMs - nowMs;
  const healthPct = Math.round(Math.max(0, Math.min(100, (remaining / totalSpan) * 100)));

  if (remaining <= 0) {
    return { healthPct: 0, status: 'EXPIRED' };
  }
  const daysToReplace = remaining / 86400_000;
  const daysToCal = Number.isNaN(calMs) ? Number.POSITIVE_INFINITY : (calMs - nowMs) / 86400_000;
  if (healthPct <= 35 || daysToReplace <= 45 || daysToCal <= 14) {
    return { healthPct, status: 'DUE_SOON' };
  }
  return { healthPct, status: 'GOOD' };
}

/**
 * Calculate expected number of raw telemetry samples inside an active window
 * based on median gap estimation or baseline 15-min/2-min cadence.
 */
export function computeExpectedSamplesFromSpan(
  timestampsMs: number[],
  fallbackIntervalSec = 900,
  windowDurationSec?: number
): number {
  if (timestampsMs.length === 0) return 0;
  if (timestampsMs.length === 1) return 1;

  const sorted = [...timestampsMs].sort((a, b) => a - b);
  const minTs = sorted[0];
  const maxTs = sorted[sorted.length - 1];
  const spanSec = Math.max(1, (maxTs - minTs) / 1000);

  // Use total window if caller wants gap penalization for outage periods
  const targetSpanSec = windowDurationSec ? Math.max(spanSec, windowDurationSec) : spanSec;
  const estimatedInterval = Math.max(5, Math.min(900, fallbackIntervalSec));
  return Math.max(sorted.length, Math.ceil(targetSpanSec / estimatedInterval));
}
