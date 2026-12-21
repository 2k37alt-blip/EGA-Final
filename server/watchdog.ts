import { cleanupExpiredSessions, getDb, pruneOldTelemetry, rollupHourlyTelemetry } from './db';
import { closeRecoveredAlerts, raiseOrUpdateAlert } from './alertEngine';

let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let maintenanceTimer: ReturnType<typeof setInterval> | null = null;

export function isWatchdogRunning(): boolean {
  return watchdogTimer !== null;
}

export async function runWatchdogCheck(): Promise<{ staleCount: number; recoveredCount: number }> {
  const db = getDb();
  const res = await db.execute(
    `SELECT b.id, b.code, b.online, b.last_updated_at, COALESCE(t.stale_timeout_sec, 60) AS stale_timeout_sec
     FROM boilers b
     LEFT JOIN thresholds t ON t.boiler_id = b.id`
  );

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let staleCount = 0;
  let recoveredCount = 0;

  for (const row of res.rows) {
    const boilerId = String(row.id);
    const boilerCode = String(row.code);
    const isOnline = Number(row.online) === 1;
    const timeoutSec = Math.max(15, Number(row.stale_timeout_sec) || 60);
    const updatedMs = Date.parse(String(row.last_updated_at));
    const elapsedSec = Number.isNaN(updatedMs) ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor((nowMs - updatedMs) / 1000));

    if (elapsedSec > timeoutSec) {
      staleCount += 1;
      if (isOnline) {
        await db.execute({
          sql: `UPDATE boilers SET online = 0, dti_connected = 0, router_5g_connected = 0 WHERE id = ?`,
          args: [boilerId],
        });
        await db.execute({
          sql: `UPDATE devices SET status = 'OFFLINE' WHERE boiler_id = ?`,
          args: [boilerId],
        });
      }
      await raiseOrUpdateAlert({
        boilerId,
        boilerCode,
        type: 'DTI_DISCONNECT',
        severity: 'CRITICAL',
        parameter: 'DTI / 5G',
        message: `Mất dữ liệu từ bộ Autoflame DTI / GL.iNet GL-X3000 quá ngưỡng ${timeoutSec} giây`,
        valueText: Number.isFinite(elapsedSec) ? `Timeout (${elapsedSec}s)` : 'Không có dữ liệu',
        nowIso,
      });
    } else {
      recoveredCount += await closeRecoveredAlerts(boilerId, 'DTI_DISCONNECT', 'DTI / 5G', nowIso);
      recoveredCount += await closeRecoveredAlerts(boilerId, 'ROUTER_5G_LOSS', 'GL-X3000 5G', nowIso);
    }
  }

  return { staleCount, recoveredCount };
}

export function startWatchdog(): void {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => {
    void runWatchdogCheck().catch((err) => {
      console.error('Watchdog check error:', err instanceof Error ? err.message : err);
    });
  }, 15_000);
}

export function stopWatchdog(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
}

export function startMaintenanceScheduler(): void {
  if (maintenanceTimer) return;
  // Run rollup, expired session cleanup, and retention pruning every 6 hours
  maintenanceTimer = setInterval(() => {
    void (async () => {
      await cleanupExpiredSessions();
      await rollupHourlyTelemetry();
      await pruneOldTelemetry();
    })().catch((err) => {
      console.error('Maintenance job error:', err instanceof Error ? err.message : err);
    });
  }, 6 * 3600_000);
}

export function stopMaintenanceScheduler(): void {
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }
}
