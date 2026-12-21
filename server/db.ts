import { createClient, type Client } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';

let clientInstance: Client | null = null;

export function getDbMode(): 'TURSO_REMOTE' | 'LOCAL_SQLITE' {
  const url = process.env.TURSO_DATABASE_URL?.trim();
  return url && (url.startsWith('libsql://') || url.startsWith('https://'))
    ? 'TURSO_REMOTE'
    : 'LOCAL_SQLITE';
}

export function getDb(): Client {
  if (clientInstance) return clientInstance;
  const remoteUrl = process.env.TURSO_DATABASE_URL?.trim();
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim();

  if (remoteUrl && (remoteUrl.startsWith('libsql://') || remoteUrl.startsWith('https://'))) {
    clientInstance = createClient({
      url: remoteUrl,
      authToken: authToken || undefined,
    });
  } else {
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const dbPath = path.join(dataDir, 'emissions.db');
    clientInstance = createClient({
      url: `file:${dbPath}`,
    });
  }
  return clientInstance;
}

export async function closeDb(): Promise<void> {
  if (!clientInstance) return;
  try {
    clientInstance.close();
  } catch (err) {
    console.error('Error closing database client:', err instanceof Error ? err.message : err);
  } finally {
    clientInstance = null;
  }
}

export async function initDatabase(): Promise<void> {
  const db = getDb();

  try {
    await db.execute('PRAGMA foreign_keys = ON');
  } catch {
    // Some remote libSQL configurations manage PRAGMAs automatically
  }

  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS boilers (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      fuel_type TEXT NOT NULL,
      capacity_label TEXT NOT NULL,
      ref_o2_pct REAL NOT NULL DEFAULT 3,
      online INTEGER NOT NULL DEFAULT 1,
      firing_status TEXT NOT NULL DEFAULT 'FIRING',
      burner_load_pct REAL NOT NULL DEFAULT 0,
      fuel_servo_pct REAL NOT NULL DEFAULT 0,
      air_servo_pct REAL NOT NULL DEFAULT 0,
      error_code TEXT NOT NULL DEFAULT '00',
      lockout_status INTEGER NOT NULL DEFAULT 0,
      lockout_reason TEXT NOT NULL DEFAULT '',
      dti_connected INTEGER NOT NULL DEFAULT 1,
      router_5g_connected INTEGER NOT NULL DEFAULT 1,
      sim_mode TEXT NOT NULL DEFAULT 'NORMAL',
      last_updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS telemetry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      boiler_id TEXT NOT NULL,
      ts TEXT NOT NULL,
      o2_pct REAL NOT NULL,
      co_ppm REAL NOT NULL,
      nox_ppm REAL NOT NULL,
      so2_ppm REAL NOT NULL,
      flue_temp_c REAL NOT NULL,
      efficiency_pct REAL NOT NULL,
      load_pct REAL NOT NULL,
      fuel_servo_pct REAL NOT NULL,
      air_servo_pct REAL NOT NULL,
      FOREIGN KEY (boiler_id) REFERENCES boilers(id)
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_boiler_ts ON telemetry(boiler_id, ts);

    CREATE TABLE IF NOT EXISTS thresholds (
      boiler_id TEXT PRIMARY KEY,
      o2_min REAL NOT NULL DEFAULT 2.0,
      o2_max REAL NOT NULL DEFAULT 6.0,
      co_warn REAL NOT NULL DEFAULT 80,
      co_crit REAL NOT NULL DEFAULT 150,
      nox_warn REAL NOT NULL DEFAULT 100,
      nox_crit REAL NOT NULL DEFAULT 150,
      so2_warn REAL NOT NULL DEFAULT 60,
      so2_crit REAL NOT NULL DEFAULT 120,
      temp_warn REAL NOT NULL DEFAULT 210,
      temp_crit REAL NOT NULL DEFAULT 245,
      stale_timeout_sec INTEGER NOT NULL DEFAULT 60,
      flatline_minutes INTEGER NOT NULL DEFAULT 10,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      boiler_id TEXT NOT NULL,
      type TEXT NOT NULL,
      severity TEXT NOT NULL,
      parameter TEXT NOT NULL,
      message TEXT NOT NULL,
      value_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TEXT NOT NULL,
      acked_at TEXT,
      acked_by TEXT,
      ack_note TEXT,
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_alerts_status_created ON alerts(status, created_at);

    CREATE TABLE IF NOT EXISTS webhook_configs (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      endpoint_url TEXT NOT NULL DEFAULT '',
      recipient TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      boiler_id TEXT NOT NULL,
      role TEXT NOT NULL,
      model TEXT NOT NULL,
      serial_no TEXT NOT NULL,
      firmware TEXT NOT NULL,
      ip_vpn TEXT NOT NULL,
      protocol TEXT NOT NULL,
      status TEXT NOT NULL,
      rssi_dbm REAL,
      signal_label TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS sensor_cells (
      id TEXT PRIMARY KEY,
      boiler_id TEXT NOT NULL,
      gas_type TEXT NOT NULL,
      serial_no TEXT NOT NULL,
      installed_at TEXT NOT NULL,
      calibrated_at TEXT NOT NULL,
      next_cal_at TEXT NOT NULL,
      replace_due_at TEXT NOT NULL,
      health_pct INTEGER NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS maintenance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      boiler_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      performed_at TEXT NOT NULL,
      performed_by TEXT NOT NULL,
      summary TEXT NOT NULL,
      certificate_no TEXT NOT NULL DEFAULT '',
      next_due_at TEXT
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alert_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alert_id INTEGER NOT NULL,
      webhook_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER,
      error_message TEXT NOT NULL DEFAULT '',
      sent_at TEXT NOT NULL,
      FOREIGN KEY (alert_id) REFERENCES alerts(id) ON DELETE CASCADE,
      FOREIGN KEY (webhook_id) REFERENCES webhook_configs(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_alert_deliveries_sent ON alert_deliveries(sent_at DESC);
    CREATE INDEX IF NOT EXISTS idx_alert_deliveries_dedup ON alert_deliveries(alert_id, webhook_id, sent_at DESC);

    CREATE TABLE IF NOT EXISTS telemetry_hourly (
      boiler_id TEXT NOT NULL,
      bucket_ts TEXT NOT NULL,
      samples INTEGER NOT NULL,
      o2_avg REAL NOT NULL,
      co_avg REAL NOT NULL,
      co_max REAL NOT NULL,
      nox_avg REAL NOT NULL,
      nox_max REAL NOT NULL,
      so2_avg REAL NOT NULL,
      so2_max REAL NOT NULL,
      temp_avg REAL NOT NULL,
      temp_max REAL NOT NULL,
      eff_avg REAL NOT NULL,
      load_avg REAL NOT NULL,
      PRIMARY KEY (boiler_id, bucket_ts)
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_hourly_ts ON telemetry_hourly(boiler_id, bucket_ts);

    CREATE TABLE IF NOT EXISTS collector_status (
      boiler_id TEXT PRIMARY KEY,
      last_ingest_at TEXT NOT NULL,
      last_batch_size INTEGER NOT NULL DEFAULT 1,
      buffered_replayed INTEGER NOT NULL DEFAULT 0,
      router_rsrp_dbm REAL,
      active_sim TEXT NOT NULL DEFAULT 'SIM1',
      dti_latency_ms REAL,
      firmware_version TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (boiler_id) REFERENCES boilers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS router_configs (
      boiler_id TEXT PRIMARY KEY,
      router_model TEXT NOT NULL DEFAULT 'GL.iNet GL-X3000',
      router_vpn_ip TEXT NOT NULL DEFAULT '10.8.0.1',
      router_lan_ip TEXT NOT NULL DEFAULT '192.168.10.1',
      dti_ip TEXT NOT NULL DEFAULT '192.168.10.21',
      dti_port INTEGER NOT NULL DEFAULT 502,
      dti_unit_id INTEGER NOT NULL DEFAULT 1,
      poll_interval_sec INTEGER NOT NULL DEFAULT 10,
      batch_size INTEGER NOT NULL DEFAULT 60,
      sim_primary TEXT NOT NULL DEFAULT 'Viettel',
      sim_backup TEXT NOT NULL DEFAULT 'VNPT',
      auto_failover INTEGER NOT NULL DEFAULT 1,
      ingest_url_override TEXT NOT NULL DEFAULT '',
      api_key_hash TEXT NOT NULL DEFAULT '',
      api_key_prefix TEXT NOT NULL DEFAULT '',
      api_key_updated_at TEXT,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      FOREIGN KEY (boiler_id) REFERENCES boilers(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  `);

  // Safe idempotent migration: remove any duplicate (boiler_id, ts) telemetry rows before enforcing uniqueness
  await db.execute(
    `DELETE FROM telemetry
     WHERE id NOT IN (
       SELECT MIN(id) FROM telemetry GROUP BY boiler_id, ts
     )`
  );
  await db.execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_telemetry_boiler_ts_unique ON telemetry(boiler_id, ts)`
  );

  const countRes = await db.execute('SELECT COUNT(*) AS cnt FROM boilers');
  const existingBoilers = Number(countRes.rows[0]?.cnt ?? 0);
  if (existingBoilers === 0) {
    await seedInitialData(db);
  } else if (existingBoilers > 1) {
    // Migrate existing multi-boiler database down to the single primary boiler (LH-01)
    await db.executeMultiple(`
      DELETE FROM telemetry WHERE boiler_id != 'b-lh01';
      DELETE FROM thresholds WHERE boiler_id != 'b-lh01';
      DELETE FROM alerts WHERE boiler_id != 'b-lh01';
      DELETE FROM devices WHERE boiler_id != 'b-lh01';
      DELETE FROM sensor_cells WHERE boiler_id != 'b-lh01';
      DELETE FROM maintenance_logs WHERE boiler_id != 'b-lh01';
      DELETE FROM boilers WHERE id != 'b-lh01';
    `);
    const cellCheck = await db.execute(`SELECT COUNT(*) AS cnt FROM sensor_cells WHERE gas_type LIKE 'SO%' AND boiler_id = 'b-lh01'`);
    if (Number(cellCheck.rows[0]?.cnt ?? 0) === 0) {
      await db.execute({
        sql: `INSERT INTO sensor_cells (id, boiler_id, gas_type, serial_no, installed_at, calibrated_at, next_cal_at, replace_due_at, health_pct, status)
              VALUES ('cell-1-so2', 'b-lh01', 'SO₂ (Sulfur Dioxide)', 'SN-SO2-7741', '2024-05-10', '2026-10-10', '2027-01-10', '2027-02-15', 34, 'DUE_SOON')`,
        args: [],
      });
    }
  }

  // Ensure default GL.iNet GL-X3000 router config exists for primary boiler
  await db.execute({
    sql: `INSERT OR IGNORE INTO router_configs
            (boiler_id, router_model, router_vpn_ip, router_lan_ip, dti_ip, dti_port, dti_unit_id, poll_interval_sec, batch_size, sim_primary, sim_backup, auto_failover, ingest_url_override, updated_at, updated_by)
          VALUES ('b-lh01', 'GL.iNet GL-X3000', '10.8.0.1', '192.168.10.1', '192.168.10.21', 502, 1, 10, 60, 'Viettel', 'VNPT', 1, '', ?, 'Hệ thống')`,
    args: [new Date().toISOString()],
  });

  // Ensure initial hourly rollup exists so reports/history can leverage it immediately
  await rollupHourlyTelemetry();
}

export async function cleanupExpiredSessions(): Promise<number> {
  const db = getDb();
  const res = await db.execute({
    sql: 'DELETE FROM sessions WHERE expires_at < ?',
    args: [new Date().toISOString()],
  });
  return Number(res.rowsAffected ?? 0);
}

export async function rollupHourlyTelemetry(lookbackHours = 24 * 8): Promise<number> {
  const db = getDb();
  const sinceIso = new Date(Date.now() - lookbackHours * 3600_000).toISOString();
  const res = await db.execute({
    sql: `INSERT OR REPLACE INTO telemetry_hourly
            (boiler_id, bucket_ts, samples, o2_avg, co_avg, co_max, nox_avg, nox_max, so2_avg, so2_max, temp_avg, temp_max, eff_avg, load_avg)
          SELECT
            boiler_id,
            strftime('%Y-%m-%dT%H:00:00.000Z', ts) AS bucket_ts,
            COUNT(*) AS samples,
            ROUND(AVG(o2_pct), 2) AS o2_avg,
            ROUND(AVG(co_ppm), 2) AS co_avg,
            ROUND(MAX(co_ppm), 2) AS co_max,
            ROUND(AVG(nox_ppm), 2) AS nox_avg,
            ROUND(MAX(nox_ppm), 2) AS nox_max,
            ROUND(AVG(so2_ppm), 2) AS so2_avg,
            ROUND(MAX(so2_ppm), 2) AS so2_max,
            ROUND(AVG(flue_temp_c), 2) AS temp_avg,
            ROUND(MAX(flue_temp_c), 2) AS temp_max,
            ROUND(AVG(efficiency_pct), 2) AS eff_avg,
            ROUND(AVG(load_pct), 2) AS load_avg
          FROM telemetry
          WHERE ts >= ?
          GROUP BY boiler_id, strftime('%Y-%m-%dT%H:00:00.000Z', ts)`,
    args: [sinceIso],
  });
  return Number(res.rowsAffected ?? 0);
}

export async function pruneOldTelemetry(retentionDays?: number): Promise<{ deletedTelemetry: number; deletedDeliveries: number }> {
  const rawDays = retentionDays ?? Number(process.env.RETENTION_DAYS || 90);
  const days = Number.isFinite(rawDays) && rawDays >= 7 ? Math.floor(rawDays) : 90;
  const cutoffIso = new Date(Date.now() - days * 86400_000).toISOString();
  const db = getDb();

  // Roll up before deleting raw rows so hourly history stays preserved
  await rollupHourlyTelemetry(days * 24 + 48);

  const telRes = await db.execute({
    sql: 'DELETE FROM telemetry WHERE ts < ?',
    args: [cutoffIso],
  });
  const delRes = await db.execute({
    sql: 'DELETE FROM alert_deliveries WHERE sent_at < ?',
    args: [cutoffIso],
  });

  return {
    deletedTelemetry: Number(telRes.rowsAffected ?? 0),
    deletedDeliveries: Number(delRes.rowsAffected ?? 0),
  };
}

function pseudoNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

async function seedInitialData(db: Client): Promise<void> {
  const now = Date.now();
  const iso = (msOffset: number) => new Date(now + msOffset).toISOString();

  const boilers = [
    {
      id: 'b-lh01',
      code: 'LH-01',
      name: 'Lò hơi 1 — 20 T/h',
      location: 'Nhà lò chính',
      fuel_type: 'Khí tự nhiên (NG)',
      capacity_label: '20 tấn hơi/giờ',
      ref_o2_pct: 3,
      online: 1,
      firing_status: 'FIRING',
      burner_load_pct: 74.5,
      fuel_servo_pct: 68.2,
      air_servo_pct: 71.4,
      error_code: '00',
      lockout_status: 0,
      lockout_reason: '',
      dti_connected: 1,
      router_5g_connected: 1,
      sim_mode: 'NORMAL',
      last_updated_at: iso(-8_000),
    },
  ];

  for (const b of boilers) {
    await db.execute({
      sql: `INSERT INTO boilers (id, code, name, location, fuel_type, capacity_label, ref_o2_pct, online, firing_status, burner_load_pct, fuel_servo_pct, air_servo_pct, error_code, lockout_status, lockout_reason, dti_connected, router_5g_connected, sim_mode, last_updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        b.id, b.code, b.name, b.location, b.fuel_type, b.capacity_label, b.ref_o2_pct,
        b.online, b.firing_status, b.burner_load_pct, b.fuel_servo_pct, b.air_servo_pct,
        b.error_code, b.lockout_status, b.lockout_reason, b.dti_connected, b.router_5g_connected,
        b.sim_mode, b.last_updated_at,
      ],
    });

    await db.execute({
      sql: `INSERT INTO thresholds (boiler_id, o2_min, o2_max, co_warn, co_crit, nox_warn, nox_crit, so2_warn, so2_crit, temp_warn, temp_crit, stale_timeout_sec, flatline_minutes, updated_at, updated_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        b.id, 2.0, 6.0,
        80, 150,
        95, 140,
        50, 100,
        205, 240, 60, 10, iso(-86400_000 * 3), 'Nguyễn Minh Tuấn',
      ],
    });
  }

  // Seed 7 days of historical telemetry:
  // - Older 6 days + 16 hours at 15-minute intervals
  // - Most recent 2 hours at 1-minute intervals for crisp 1h/1min history & live charts
  const batchStmts: Array<{ sql: string; args: (string | number)[] }> = [];
  const boilerProfiles: Record<string, { o2: number; co: number; nox: number; so2: number; temp: number; eff: number; load: number }> = {
    'b-lh01': { o2: 3.4, co: 28, nox: 54, so2: 4, temp: 162, eff: 92.4, load: 74 },
  };

  let stepIdx = 0;
  const sevenDaysMs = 7 * 24 * 3600_000;
  const twoHoursMs = 2 * 3600_000;
  for (let offset = -sevenDaysMs; offset < -twoHoursMs; offset += 15 * 60_000) {
    stepIdx += 1;
    const hourOfDay = new Date(now + offset).getHours();
    const shiftFactor = 0.85 + 0.25 * Math.sin(((hourOfDay - 6) / 24) * Math.PI * 2);

    const prof = boilerProfiles['b-lh01'];
    const s = stepIdx * 1.3 + 10;
    const load = Number(Math.max(25, Math.min(98, prof.load * shiftFactor + pseudoNoise(s) * 8)).toFixed(1));
    const o2 = Number(Math.max(1.8, Math.min(7.5, prof.o2 + pseudoNoise(s + 1) * 0.9)).toFixed(2));
    const spike = stepIdx % 55 === 0 ? 32 : 0;
    const co = Number(Math.max(8, prof.co + pseudoNoise(s + 2) * 18 + (spike ? 26 : 0)).toFixed(1));
    const nox = Number(Math.max(22, prof.nox * (0.9 + 0.1 * shiftFactor) + pseudoNoise(s + 3) * 16 + spike).toFixed(1));
    const so2 = Number(Math.max(1, prof.so2 + pseudoNoise(s + 4) * 4).toFixed(1));
    const temp = Number(Math.max(115, prof.temp + (load - 65) * 0.45 + pseudoNoise(s + 5) * 7).toFixed(1));
    const eff = Number(Math.max(82, Math.min(95, prof.eff - (temp - prof.temp) * 0.045 - (o2 - 3) * 0.35)).toFixed(2));
    const fuelServo = Number((load * 0.92 + pseudoNoise(s + 6) * 2).toFixed(1));
    const airServo = Number((fuelServo + 3.1).toFixed(1));
    batchStmts.push({
      sql: `INSERT INTO telemetry (boiler_id, ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: ['b-lh01', iso(offset), o2, co, nox, so2, temp, eff, load, fuelServo, airServo],
    });
  }

  for (let offset = -twoHoursMs; offset <= -10_000; offset += 2 * 60_000) {
    stepIdx += 1;
    const prof = boilerProfiles['b-lh01'];
    const s = stepIdx * 2.1 + 10;
    const load = Number(Math.max(30, Math.min(98, prof.load + pseudoNoise(s) * 5)).toFixed(1));
    const o2 = Number(Math.max(2.0, Math.min(6.8, prof.o2 + pseudoNoise(s + 1) * 0.6)).toFixed(2));
    const co = Number(Math.max(10, prof.co + pseudoNoise(s + 2) * 14).toFixed(1));
    const nox = Number(Math.max(25, prof.nox + pseudoNoise(s + 3) * 14).toFixed(1));
    const so2 = Number(Math.max(1, prof.so2 + pseudoNoise(s + 4) * 3).toFixed(1));
    const temp = Number(Math.max(125, prof.temp + pseudoNoise(s + 5) * 5).toFixed(1));
    const eff = Number(Math.max(84, Math.min(94.8, prof.eff - (o2 - 3.2) * 0.32)).toFixed(2));
    const fuelServo = Number((load * 0.92).toFixed(1));
    const airServo = Number((fuelServo + 3.0).toFixed(1));
    batchStmts.push({
      sql: `INSERT INTO telemetry (boiler_id, ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: ['b-lh01', iso(offset), o2, co, nox, so2, temp, eff, load, fuelServo, airServo],
    });
  }

  for (let i = 0; i < batchStmts.length; i += 200) {
    await db.batch(batchStmts.slice(i, i + 200), 'write');
  }

  const alerts = [
    ['b-lh01', 'EMISSION', 'WARNING', 'CO', 'CO tăng nhẹ trong chu kỳ chuyển tải đầu đốt', '86.2 ppm', 'OPEN', iso(-5400_000), null, null, null, null],
    ['b-lh01', 'DTI_DISCONNECT', 'CRITICAL', 'DTI', 'Mất kết nối Modbus TCP tới bộ Autoflame DTI-01 (đã tự khôi phục)', 'Timeout (68s)', 'CLOSED', iso(-86400_000 * 2), iso(-86400_000 * 2 + 400_000), 'Trần Văn Hùng', 'Đã kiểm tra jack RJ45 và khởi động lại cổng DTI', iso(-86400_000 * 2 + 900_000)],
    ['b-lh01', 'ROUTER_5G_LOSS', 'WARNING', 'GL-X3000 5G', 'Chuyển đổi dự phòng từ SIM1 sang SIM2 do sóng 5G yếu', 'RSRP -109 dBm', 'CLOSED', iso(-86400_000 * 3), iso(-86400_000 * 3 + 600_000), 'Nguyễn Minh Tuấn', 'Đã cố định lại anten ngoài trời 5G', iso(-86400_000 * 3 + 1200_000)],
  ];
  for (const a of alerts) {
    await db.execute({
      sql: `INSERT INTO alerts (boiler_id, type, severity, parameter, message, value_text, status, created_at, acked_at, acked_by, ack_note, closed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: a,
    });
  }

  const webhooks = [
    ['wh-email', 'EMAIL', 'Webhook Email (SMTP / SendGrid / Resend)', 0, '', 'van-hanh@nhamay.example.vn', iso(-86400_000 * 5)],
    ['wh-telegram', 'TELEGRAM', 'Bot Telegram cảnh báo vận hành', 0, '', '-1002384719001', iso(-86400_000 * 5)],
    ['wh-zalo', 'ZALO_OA', 'Zalo OA Webhook (nhóm kỹ thuật)', 0, '', 'oa_kythuat_group', iso(-86400_000 * 5)],
  ];
  for (const w of webhooks) {
    await db.execute({
      sql: `INSERT INTO webhook_configs (id, channel, name, enabled, endpoint_url, recipient, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: w,
    });
  }

  const devices = [
    ['dev-col-01', 'b-lh01', 'COLLECTOR', 'Industrial Edge Collector (ARM64)', 'COL-VN-2026-01', 'v2.4.1', '10.8.0.11', 'HTTPS Push / WireGuard', 'ONLINE', null, 'LAN 100 Mbps', iso(-6_000), 'Thu thập dữ liệu trực tiếp LH-01'],
    ['dev-rtr-01', 'b-lh01', 'ROUTER', 'GL.iNet GL-X3000 (Spitz AX 5G)', 'GLX3K-A102', '4.7.0', '10.8.0.1', '5G SA / WireGuard VPN', 'ONLINE', -78, 'RSRP -78 dBm · Rất tốt', iso(-4_000), 'SIM kép Viettel + VNPT dự phòng'],
    ['dev-dti-01', 'b-lh01', 'DTI', 'Autoflame DTI Mk8', 'DTI-88241', 'Mk8.32', '192.168.10.21', 'Modbus TCP :502', 'ONLINE', null, 'Độ trễ 18 ms', iso(-8_000), 'Kết nối trực tiếp bus Comms Mk8'],
    ['dev-ega-01', 'b-lh01', 'EGA_EVO', 'Autoflame EGA EVO', 'EGA-EVO-4401', 'EVO 4.12', '192.168.10.22', 'Comms via DTI', 'ONLINE', null, 'Bơm mẫu 0.8 L/ph', iso(-8_000), 'Bẫy nước sấy khí hoạt động tốt'],
  ];
  for (const d of devices) {
    await db.execute({
      sql: `INSERT INTO devices (id, boiler_id, role, model, serial_no, firmware, ip_vpn, protocol, status, rssi_dbm, signal_label, last_seen_at, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: d,
    });
  }

  const cells = [
    ['cell-1-o2', 'b-lh01', 'O₂ (Oxygen)', 'SN-O2-9012', '2025-11-15', '2026-10-10', '2027-01-10', '2027-11-15', 86, 'GOOD'],
    ['cell-1-co', 'b-lh01', 'CO (Carbon Monoxide)', 'SN-CO-3341', '2025-11-15', '2026-10-10', '2027-01-10', '2027-11-15', 81, 'GOOD'],
    ['cell-1-nox', 'b-lh01', 'NO / NO₂', 'SN-NO-5521', '2025-05-01', '2026-10-10', '2027-01-10', '2027-05-01', 64, 'GOOD'],
    ['cell-1-so2', 'b-lh01', 'SO₂ (Sulfur Dioxide)', 'SN-SO2-7741', '2024-05-10', '2026-10-10', '2027-01-10', '2027-02-15', 34, 'DUE_SOON'],
  ];
  for (const c of cells) {
    await db.execute({
      sql: `INSERT INTO sensor_cells (id, boiler_id, gas_type, serial_no, installed_at, calibrated_at, next_cal_at, replace_due_at, health_pct, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: c,
    });
  }

  const logs = [
    ['b-lh01', 'dev-ega-01', 'CALIBRATION', '2026-10-10T09:15:00.000Z', 'Nguyễn Minh Tuấn', 'Hiệu chuẩn span bằng khí chuẩn O₂ 4.0%, CO 200 ppm, NO 100 ppm. Sai số < 1.2%.', 'HC-2026-1010', '2027-01-10'],
    ['b-lh01', 'dev-ega-01', 'PREVENTIVE', '2026-11-22T14:00:00.000Z', 'Trần Văn Hùng', 'Thay lọc bụi đầu dò mẫu khí và kiểm tra bẫy ẩm Peltier trên EGA EVO.', 'BT-2026-1122', '2027-02-22'],
  ];
  for (const l of logs) {
    await db.execute({
      sql: `INSERT INTO maintenance_logs (boiler_id, device_id, action_type, performed_at, performed_by, summary, certificate_no, next_due_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: l,
    });
  }

  // Seed users without hardcoded passwords (Admin password is claimed via first-run setup or ADMIN_PASSCODE env var)
  const users = [
    ['u-admin', 'Nguyễn Minh Tuấn', 'tuan.nguyen@nhamay.vn', 'ADMIN', null, 1, iso(-86400_000 * 30), null],
    ['u-op1', 'Trần Văn Hùng', 'hung.tran@nhamay.vn', 'OPERATOR', null, 1, iso(-86400_000 * 24), null],
    ['u-op2', 'Lê Thị Mai', 'mai.le@nhamay.vn', 'OPERATOR', null, 1, iso(-86400_000 * 18), null],
    ['u-view', 'Phạm Quốc Bảo', 'bao.pham@nhamay.vn', 'VIEWER', null, 1, iso(-86400_000 * 10), null],
  ];
  for (const u of users) {
    await db.execute({
      sql: `INSERT INTO users (id, full_name, email, role, password_hash, active, created_at, last_login_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: u,
    });
  }

  // Audit logs
  const audits = [
    ['Nguyễn Minh Tuấn', 'ADMIN', 'UPDATE_THRESHOLD', 'LH-01', 'Điều chỉnh ngưỡng cảnh báo NOx theo QCVN vận hành', iso(-86400_000 * 3)],
    ['Trần Văn Hùng', 'OPERATOR', 'ACK_ALERT', 'LH-01 · CO', 'Xác nhận cảnh báo CO 86.2 ppm và ghi chú tinh chỉnh Servo gió', iso(-4800_000)],
    ['Nguyễn Minh Tuấn', 'ADMIN', 'ADD_CALIBRATION', 'EGA-EVO-4401', 'Lưu biên bản hiệu chuẩn khí chuẩn HC-2026-1010', iso(-86400_000 * 7)],
  ];
  for (const a of audits) {
    await db.execute({
      sql: `INSERT INTO audit_logs (actor_name, actor_role, action, target, detail, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: a,
    });
  }
}
