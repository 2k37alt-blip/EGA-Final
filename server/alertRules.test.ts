import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDataValidityPct,
  computeSensorHealth,
  evaluateTelemetryAlerts,
  type ThresholdRuleInput,
} from './alertRules';

const baseThreshold: ThresholdRuleInput = {
  o2Min: 2.0,
  o2Max: 6.0,
  coWarn: 80,
  coCrit: 150,
  noxWarn: 95,
  noxCrit: 140,
  so2Warn: 50,
  so2Crit: 100,
  tempWarn: 205,
  tempCrit: 240,
  staleTimeoutSec: 60,
  flatlineMinutes: 10,
};

test('evaluateTelemetryAlerts returns no triggers and recovers when values are healthy', () => {
  const result = evaluateTelemetryAlerts(
    {
      o2Pct: 3.4,
      coPpm: 25,
      noxPpm: 55,
      so2Ppm: 5,
      flueTempC: 162,
      lockout: false,
    },
    baseThreshold,
    [22, 24, 26, 25, 27, 25]
  );
  assert.equal(result.triggered.length, 0);
  assert.ok(result.recoverKeys.some((k) => k.parameter === 'CO' && k.type === 'EMISSION'));
  assert.ok(result.recoverKeys.some((k) => k.parameter === 'NOx' && k.type === 'EMISSION'));
  assert.ok(result.recoverKeys.some((k) => k.parameter === 'Mk8 Lockout' && k.type === 'LOCKOUT'));
  assert.ok(result.recoverKeys.some((k) => k.parameter === 'CO' && k.type === 'FLATLINE'));
});

test('evaluateTelemetryAlerts distinguishes WARNING vs CRITICAL and respects hysteresis', () => {
  const warnResult = evaluateTelemetryAlerts(
    { o2Pct: 3.5, coPpm: 90, noxPpm: 145, so2Ppm: 10, flueTempC: 210, lockout: false },
    baseThreshold
  );
  const coAlert = warnResult.triggered.find((a) => a.parameter === 'CO');
  const noxAlert = warnResult.triggered.find((a) => a.parameter === 'NOx');
  const tempAlert = warnResult.triggered.find((a) => a.parameter === 'T khói');
  assert.equal(coAlert?.severity, 'WARNING');
  assert.equal(noxAlert?.severity, 'CRITICAL');
  assert.equal(tempAlert?.type, 'TEMPERATURE');
  assert.equal(tempAlert?.severity, 'WARNING');

  // Within hysteresis band (78 ppm >= 80 * 0.95 = 76) -> should NOT auto-recover yet
  const bandResult = evaluateTelemetryAlerts(
    { o2Pct: 3.5, coPpm: 78, noxPpm: 50, so2Ppm: 10, flueTempC: 160 },
    baseThreshold
  );
  assert.equal(bandResult.triggered.filter((a) => a.parameter === 'CO').length, 0);
  assert.equal(bandResult.recoverKeys.filter((k) => k.parameter === 'CO').length, 0);
});

test('evaluateTelemetryAlerts catches O2 bounds, lockout, and flatline CO', () => {
  const result = evaluateTelemetryAlerts(
    {
      o2Pct: 1.5,
      coPpm: 34.0,
      noxPpm: 50,
      so2Ppm: 60,
      flueTempC: 245,
      lockout: true,
      errorCode: 'E14',
      lockoutReason: 'Flame failure',
    },
    baseThreshold,
    [34, 34, 34, 34, 34, 34]
  );
  assert.ok(result.triggered.some((a) => a.parameter === 'O₂' && a.severity === 'WARNING'));
  assert.ok(result.triggered.some((a) => a.parameter === 'SO₂' && a.severity === 'WARNING'));
  assert.ok(result.triggered.some((a) => a.parameter === 'T khói' && a.severity === 'CRITICAL'));
  assert.ok(result.triggered.some((a) => a.type === 'LOCKOUT' && a.severity === 'CRITICAL'));
  assert.ok(result.triggered.some((a) => a.type === 'FLATLINE' && a.parameter === 'CO'));
});

test('computeDataValidityPct clamps cleanly between 0 and 100', () => {
  assert.equal(computeDataValidityPct(0, 96), 0);
  assert.equal(computeDataValidityPct(96, 96), 100);
  assert.equal(computeDataValidityPct(120, 96), 100);
  assert.equal(computeDataValidityPct(87, 96), 90.6);
});

test('computeSensorHealth marks GOOD, DUE_SOON, and EXPIRED accurately', () => {
  const start = '2026-01-01T00:00:00.000Z';
  const due = '2027-01-01T00:00:00.000Z';
  const good = computeSensorHealth(start, due, '2026-09-01T00:00:00.000Z', Date.parse('2026-04-01T00:00:00.000Z'));
  assert.equal(good.status, 'GOOD');
  assert.ok(good.healthPct > 70);

  const dueSoon = computeSensorHealth(start, due, '2026-12-01T00:00:00.000Z', Date.parse('2026-11-25T00:00:00.000Z'));
  assert.equal(dueSoon.status, 'DUE_SOON');

  const expired = computeSensorHealth(start, due, '2026-12-01T00:00:00.000Z', Date.parse('2027-02-01T00:00:00.000Z'));
  assert.equal(expired.status, 'EXPIRED');
  assert.equal(expired.healthPct, 0);
});
