import { getDb } from './db';
import { detectFlatline } from '../src/lib/emissionsMath';

let timer: ReturnType<typeof setInterval> | null = null;
let tickCounter = 0;

export function isSimulatorRunning(): boolean {
  return timer !== null;
}

export function startTelemetrySimulator(): void {
  if (timer) return;
  timer = setInterval(() => {
    void runSimulationTick().catch((err) => {
      console.error('Simulation tick error:', err instanceof Error ? err.message : err);
    });
  }, 5000);
}

export async function runSimulationTick(): Promise<void> {
  const db = getDb();
  tickCounter += 1;

  const boilersRes = await db.execute(
    'SELECT id, code, online, firing_status, burner_load_pct, sim_mode, dti_connected, router_5g_connected FROM boilers'
  );

  const nowIso = new Date().toISOString();

  for (const row of boilersRes.rows) {
    const id = String(row.id);
    const simMode = String(row.sim_mode);

    // Leave STALE boiler untouched so the UI demonstrates >60s dimmed "Mất dữ liệu" state
    if (simMode === 'STALE') continue;

    const latestRes = await db.execute({
      sql: 'SELECT o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, load_pct FROM telemetry WHERE boiler_id = ? ORDER BY ts DESC LIMIT 8',
      args: [id],
    });
    const prev = latestRes.rows[0];
    const baseO2 = prev ? Number(prev.o2_pct) : 3.5;
    const baseCo = prev ? Number(prev.co_ppm) : 32;
    const baseNox = prev ? Number(prev.nox_ppm) : 60;
    const baseSo2 = prev ? Number(prev.so2_ppm) : 8;
    const baseTemp = prev ? Number(prev.flue_temp_c) : 165;
    const baseLoad = prev ? Number(prev.load_pct) : 68;

    const wave = Math.sin(tickCounter * 0.45 + id.charCodeAt(4));
    const jitter = (Math.random() - 0.5);

    const loadPct = Number(Math.max(35, Math.min(96, baseLoad + wave * 1.4 + jitter * 1.2)).toFixed(1));
    const o2Pct = Number(Math.max(2.1, Math.min(5.9, baseO2 + jitter * 0.22 + (simMode === 'HIGH_NOX' ? -0.05 : 0))).toFixed(2));
    const coPpm =
      simMode === 'FLATLINE_CO'
        ? 34.0
        : Number(Math.max(12, Math.min(140, baseCo + jitter * 4.5 + wave * 1.8)).toFixed(1));
    const noxTarget = simMode === 'HIGH_NOX' ? 114 : id === 'b-lh01' ? 54 : 49;
    const noxPpm = Number(
      Math.max(25, Math.min(175, baseNox * 0.72 + noxTarget * 0.28 + jitter * 3.8 + wave * 1.9)).toFixed(1)
    );
    const so2Ppm = Number(Math.max(1, Math.min(120, baseSo2 + jitter * 1.1)).toFixed(1));
    const flueTempC = Number(Math.max(132, Math.min(238, baseTemp + jitter * 1.6 + (loadPct - baseLoad) * 0.25)).toFixed(1));
    const efficiencyPct = Number(
      Math.max(84, Math.min(94.8, 97.6 - (flueTempC - 28) * 0.036 - (o2Pct - 2.0) * 0.45)).toFixed(2)
    );
    const fuelServoPct = Number(Math.max(0, Math.min(100, loadPct * 0.92 + jitter * 0.6)).toFixed(1));
    const airServoPct = Number(Math.max(0, Math.min(100, fuelServoPct + 2.8 + (o2Pct - 3.0) * 1.4)).toFixed(1));

    await db.execute({
      sql: `INSERT INTO telemetry (boiler_id, ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [id, nowIso, o2Pct, coPpm, noxPpm, so2Ppm, flueTempC, efficiencyPct, loadPct, fuelServoPct, airServoPct],
    });

    await db.execute({
      sql: `UPDATE boilers
            SET online = 1, dti_connected = 1, router_5g_connected = 1,
                burner_load_pct = ?, fuel_servo_pct = ?, air_servo_pct = ?, last_updated_at = ?
            WHERE id = ?`,
      args: [loadPct, fuelServoPct, airServoPct, nowIso, id],
    });

    await db.execute({
      sql: `UPDATE devices SET last_seen_at = ?, status = CASE WHEN status = 'DEGRADED' THEN 'DEGRADED' ELSE 'ONLINE' END WHERE boiler_id = ?`,
      args: [nowIso, id],
    });

    // Periodic check for flatline sensor alert
    if (tickCounter % 12 === 0 && latestRes.rows.length >= 6) {
      const coSeries = latestRes.rows.map((r) => Number(r.co_ppm));
      if (detectFlatline(coSeries, 6, 0.01)) {
        const existing = await db.execute({
          sql: `SELECT id FROM alerts WHERE boiler_id = ? AND type = 'FLATLINE' AND parameter = 'CO' AND status IN ('OPEN', 'ACKNOWLEDGED') LIMIT 1`,
          args: [id],
        });
        if (existing.rows.length === 0) {
          await db.execute({
            sql: `INSERT INTO alerts (boiler_id, type, severity, parameter, message, value_text, status, created_at)
                  VALUES (?, 'FLATLINE', 'WARNING', 'CO', 'Giá trị cảm biến CO đứng yên bất thường qua nhiều chu kỳ liên tiếp', ?, 'OPEN', ?)`,
            args: [id, `${coPpm.toFixed(1)} ppm (Δ=0)`, nowIso],
          });
        }
      }
    }
  }
}
