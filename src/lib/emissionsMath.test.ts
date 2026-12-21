import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateSeries,
  computeComplianceStats,
  convertMgNm3ToPpm,
  convertPpmToMgNm3,
  detectFlatline,
  formatRelativeSeconds,
  getFreshnessStatus,
  normalizeToReferenceO2,
} from './emissionsMath';

test('ppm <-> mg/Nm³ round-trip accuracy for CO, NOx, SO2', () => {
  const gases = ['co', 'nox', 'so2'] as const;
  for (const gas of gases) {
    const mg = convertPpmToMgNm3(100, gas);
    const backToPpm = convertMgNm3ToPpm(mg, gas);
    assert.ok(Math.abs(backToPpm - 100) < 0.001, `Round-trip failed for ${gas}`);
  }
  // CO at 100 ppm ≈ 124.97 mg/Nm³
  assert.ok(Math.abs(convertPpmToMgNm3(100, 'co') - 124.97) < 0.1);
  // NOx (as NO2) at 100 ppm ≈ 205.25 mg/Nm³
  assert.ok(Math.abs(convertPpmToMgNm3(100, 'nox') - 205.25) < 0.1);
});

test('reference O2 normalization formula and ambient guard', () => {
  // C_ref = 100 * (21 - 3) / (21 - 6) = 120
  const norm = normalizeToReferenceO2(100, 6, 3);
  assert.equal(norm, 120);
  // Guard near ambient O2 (21%)
  assert.equal(normalizeToReferenceO2(50, 20.8, 3), null);
  assert.equal(normalizeToReferenceO2(50, -1, 3), null);
});

test('freshness flags stale strictly after 60 seconds', () => {
  const now = Date.parse('2026-12-20T12:01:00.000Z');
  const fresh = getFreshnessStatus('2026-12-20T12:00:00.000Z', now, 60);
  assert.equal(fresh.secondsAgo, 60);
  assert.equal(fresh.isStale, false);

  const stale = getFreshnessStatus('2026-12-20T11:59:59.000Z', now, 60);
  assert.equal(stale.secondsAgo, 61);
  assert.equal(stale.isStale, true);

  assert.equal(formatRelativeSeconds(14), 'cập nhật cách đây 14 giây');
});

test('flatline detector identifies stuck sensors', () => {
  assert.equal(detectFlatline([42.0, 42.0, 42.0, 42.0, 42.0, 42.0], 6, 0.01), true);
  assert.equal(detectFlatline([42.0, 42.1, 42.0, 41.9, 42.0, 42.0], 6, 0.01), false);
  assert.equal(detectFlatline([42.0, 42.0, 42.0], 6, 0.01), false);
});

test('aggregateSeries buckets into 15-minute intervals', () => {
  const base = Date.parse('2026-12-20T08:00:00.000Z');
  const points = [
    { ts: new Date(base).toISOString(), o2Pct: 3, coPpm: 20, noxPpm: 60, so2Ppm: 10, flueTempC: 150, efficiencyPct: 91, loadPct: 60, fuelServoPct: 50, airServoPct: 52 },
    { ts: new Date(base + 5 * 60_000).toISOString(), o2Pct: 5, coPpm: 40, noxPpm: 80, so2Ppm: 20, flueTempC: 170, efficiencyPct: 89, loadPct: 70, fuelServoPct: 60, airServoPct: 62 },
    { ts: new Date(base + 20 * 60_000).toISOString(), o2Pct: 4, coPpm: 30, noxPpm: 70, so2Ppm: 15, flueTempC: 160, efficiencyPct: 90, loadPct: 65, fuelServoPct: 55, airServoPct: 57 },
  ];
  const agg = aggregateSeries(points, 15);
  assert.equal(agg.length, 2);
  assert.equal(agg[0].o2Pct, 4);
  assert.equal(agg[0].coPpm, 30);
  assert.equal(agg[1].coPpm, 30);
});

test('compliance stats calculate avg, max, exceedance %, and data validity %', () => {
  const stats = computeComplianceStats([50, 80, 120, 150], 100, 5);
  assert.equal(stats.avg, 100);
  assert.equal(stats.max, 150);
  assert.equal(stats.min, 50);
  assert.equal(stats.exceedPct, 50);
  assert.equal(stats.validityPct, 80);
});
