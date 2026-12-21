import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  cleanupExpiredSessions,
  closeDb,
  getDb,
  getDbMode,
  initDatabase,
  pruneOldTelemetry,
  rollupHourlyTelemetry,
} from './server/db';
import {
  generateSessionToken,
  hashPassword,
  hashToken,
  roleAllows,
  verifyEnvAdminPasscode,
  verifyPassword,
} from './server/auth';
import { closeRecoveredAlerts, processTelemetryAlerts } from './server/alertEngine';
import { computeDataValidityPct, computeExpectedSamplesFromSpan, computeSensorHealth } from './server/alertRules';
import { isSimulatorRunning, startTelemetrySimulator, stopTelemetrySimulator } from './server/simulator';
import {
  isWatchdogRunning,
  startMaintenanceScheduler,
  startWatchdog,
  stopMaintenanceScheduler,
  stopWatchdog,
} from './server/watchdog';
import { sendWebhookNotification, validateWebhookUrl } from './server/webhook';
import {
  buildCollectorScript,
  buildRouterEnvSnippet,
  generateIngestApiKey,
  isValidHostOrIp,
  verifyEnvKeyTimingSafe,
  verifyKeyHashTimingSafe,
  type RouterConfigData,
} from './server/routerHelpers';
import { aggregateSeries, computeComplianceStats, formatGasValue } from './src/lib/emissionsMath';
import type { ConcentrationUnit, TelemetryPoint, UserItem, UserRole } from './src/lib/types';

interface AuthedUser extends UserItem {}

interface AuthedRequest extends Request {
  user?: AuthedUser;
  sessionTokenHash?: string;
}

const app = express();
app.use(express.json({ limit: '2mb' }));

// Helper to ensure rejected promises in Express 4 routes go to error middleware
function asyncRoute<T extends Request = Request>(
  handler: (req: T, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: T, res: Response, next: NextFunction): void => {
    void handler(req, res, next).catch(next);
  };
}

function getRetentionDays(): number {
  const raw = Number(process.env.RETENTION_DAYS || 90);
  return Number.isFinite(raw) && raw >= 7 ? Math.floor(raw) : 90;
}

async function verifyIngestKey(req: Request, res: Response): Promise<boolean> {
  const auth = req.headers.authorization || '';
  const presented = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';

  const envKey = process.env.INGEST_API_KEY?.trim() || '';
  if (envKey && verifyEnvKeyTimingSafe(presented, envKey)) {
    return true;
  }

  const db = getDb();
  const keyRes = await db.execute(
    `SELECT api_key_hash FROM router_configs WHERE api_key_hash IS NOT NULL AND api_key_hash != ''`
  );
  const hasDbKey = keyRes.rows.length > 0;
  for (const row of keyRes.rows) {
    const storedHash = String(row.api_key_hash || '');
    if (verifyKeyHashTimingSafe(presented, storedHash)) {
      return true;
    }
  }

  if (!envKey && !hasDbKey) {
    res.status(403).json({
      error: 'Chưa cấu hình INGEST_API_KEY trên server hoặc chưa tạo khóa API trong Công cụ kết nối Router.',
    });
    return false;
  }

  res.status(401).json({ error: 'INGEST_API_KEY không hợp lệ.' });
  return false;
}

function getEffectiveBaseUrl(req: Request): string {
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && /^https?:\/\//i.test(appUrl)) {
    return appUrl.replace(/\/+$/, '');
  }
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000').split(',')[0].trim();
  return `${protoHeader}://${host}`;
}

function rowToRouterConfig(row: Record<string, unknown>): RouterConfigData & {
  apiKeyConfigured: boolean;
  apiKeyPrefix: string;
  apiKeyUpdatedAt: string | null;
  updatedAt: string;
  updatedBy: string;
} {
  return {
    boilerId: String(row.boiler_id),
    routerModel: String(row.router_model),
    routerVpnIp: String(row.router_vpn_ip),
    routerLanIp: String(row.router_lan_ip),
    dtiIp: String(row.dti_ip),
    dtiPort: Number(row.dti_port),
    dtiUnitId: Number(row.dti_unit_id),
    pollIntervalSec: Number(row.poll_interval_sec),
    batchSize: Number(row.batch_size),
    simPrimary: String(row.sim_primary),
    simBackup: String(row.sim_backup),
    autoFailover: Number(row.auto_failover) === 1,
    ingestUrlOverride: String(row.ingest_url_override || ''),
    apiKeyConfigured: Boolean(String(row.api_key_hash || '').trim()),
    apiKeyPrefix: String(row.api_key_prefix || ''),
    apiKeyUpdatedAt: row.api_key_updated_at ? String(row.api_key_updated_at) : null,
    updatedAt: String(row.updated_at),
    updatedBy: String(row.updated_by),
  };
}

function parseIsoOrFallback(raw: unknown, fallbackIso: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallbackIso;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? fallbackIso : new Date(ms).toISOString();
}

async function writeAudit(
  actorName: string,
  actorRole: string,
  action: string,
  target: string,
  detail: string
): Promise<void> {
  const db = getDb();
  await db.execute({
    sql: `INSERT INTO audit_logs (actor_name, actor_role, action, target, detail, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [actorName, actorRole, action, target, detail, new Date().toISOString()],
  });
}

async function resolveSession(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next();
    return;
  }
  const rawToken = header.slice(7).trim();
  if (!rawToken) {
    next();
    return;
  }
  try {
    const tokenHash = hashToken(rawToken);
    const db = getDb();
    const res = await db.execute({
      sql: `SELECT u.id, u.full_name, u.email, u.role, u.active, u.created_at, u.last_login_at, u.password_hash, s.expires_at
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? LIMIT 1`,
      args: [tokenHash],
    });
    const row = res.rows[0];
    if (!row || Number(row.active) !== 1) {
      next();
      return;
    }
    if (Date.parse(String(row.expires_at)) < Date.now()) {
      await db.execute({ sql: 'DELETE FROM sessions WHERE token_hash = ?', args: [tokenHash] });
      next();
      return;
    }
    req.user = {
      id: String(row.id),
      fullName: String(row.full_name),
      email: String(row.email),
      role: String(row.role) as UserRole,
      active: Number(row.active) === 1,
      createdAt: String(row.created_at),
      lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
      hasPassword: Boolean(row.password_hash),
    };
    req.sessionTokenHash = tokenHash;
  } catch (err) {
    console.error('Session resolution error:', err instanceof Error ? err.message : err);
  }
  next();
}

function requireRole(roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Vui lòng đăng nhập để thực hiện thao tác này.' });
      return;
    }
    if (!roleAllows(req.user.role, roles)) {
      res.status(403).json({ error: 'Tài khoản hiện tại không đủ quyền thực hiện thao tác này.' });
      return;
    }
    next();
  };
}

app.use(resolveSession);

async function getAdminSetupStatus(): Promise<{ needsSetup: boolean; envOverride: boolean }> {
  const envOverride = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const db = getDb();
  const res = await db.execute(
    `SELECT COUNT(*) AS cnt FROM users WHERE role = 'ADMIN' AND password_hash IS NOT NULL AND password_hash != ''`
  );
  const claimedCount = Number(res.rows[0]?.cnt ?? 0);
  return { needsSetup: !envOverride && claimedCount === 0, envOverride };
}

function rowToThreshold(row: Record<string, unknown>) {
  return {
    boilerId: String(row.boiler_id),
    o2Min: Number(row.o2_min),
    o2Max: Number(row.o2_max),
    coWarn: Number(row.co_warn),
    coCrit: Number(row.co_crit),
    noxWarn: Number(row.nox_warn),
    noxCrit: Number(row.nox_crit),
    so2Warn: Number(row.so2_warn),
    so2Crit: Number(row.so2_crit),
    tempWarn: Number(row.temp_warn),
    tempCrit: Number(row.temp_crit),
    staleTimeoutSec: Number(row.stale_timeout_sec),
    flatlineMinutes: Number(row.flatline_minutes),
    updatedAt: String(row.updated_at),
    updatedBy: String(row.updated_by),
  };
}

// ---------------------------------------------------------------------------
// Health Check (Render / Monitoring)
// ---------------------------------------------------------------------------
app.get(
  '/api/health',
  asyncRoute(async (_req: Request, res: Response) => {
    const startMs = Date.now();
    const db = getDb();
    await db.execute('SELECT 1 AS ok');
    const dbLatencyMs = Date.now() - startMs;

    const lastRes = await db.execute(
      `SELECT ts FROM telemetry ORDER BY ts DESC LIMIT 1`
    );
    const lastTelemetryAt = lastRes.rows[0] ? String(lastRes.rows[0].ts) : null;

    res.json({
      status: 'ok',
      dbMode: getDbMode(),
      dbLatencyMs,
      lastTelemetryAt,
      simulatorRunning: isSimulatorRunning(),
      watchdogRunning: isWatchdogRunning(),
      retentionDays: getRetentionDays(),
      uptimeSec: Math.floor(process.uptime()),
      serverTime: new Date().toISOString(),
    });
  })
);

// ---------------------------------------------------------------------------
// Auth routes
// ---------------------------------------------------------------------------
app.get('/api/auth/status', async (req: AuthedRequest, res: Response) => {
  const setup = await getAdminSetupStatus();
  res.json({
    needsSetup: setup.needsSetup,
    envOverride: setup.envOverride,
    user: req.user ?? null,
  });
});

app.post(
  '/api/auth/change-password',
  requireRole(['ADMIN', 'OPERATOR', 'VIEWER']),
  asyncRoute(async (req: AuthedRequest, res: Response) => {
    const parsed = z
      .object({
        currentPassword: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại').max(128),
        newPassword: z.string().min(6, 'Mật khẩu mới tối thiểu 6 ký tự').max(128),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
      return;
    }

    const db = getDb();
    const userRes = await db.execute({
      sql: 'SELECT id, password_hash, role FROM users WHERE id = ? LIMIT 1',
      args: [req.user!.id],
    });
    const row = userRes.rows[0];
    if (!row) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    const storedOk = row.password_hash ? verifyPassword(parsed.data.currentPassword, String(row.password_hash)) : false;
    const envOk = String(row.role) === 'ADMIN' && verifyEnvAdminPasscode(parsed.data.currentPassword);
    if (!storedOk && !envOk) {
      res.status(401).json({ error: 'Mật khẩu hiện tại không đúng.' });
      return;
    }

    await db.execute({
      sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
      args: [hashPassword(parsed.data.newPassword), req.user!.id],
    });

    // Invalidate other sessions for this user while preserving the current one
    if (req.sessionTokenHash) {
      await db.execute({
        sql: 'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?',
        args: [req.user!.id, req.sessionTokenHash],
      });
    }

    await writeAudit(req.user!.fullName, req.user!.role, 'CHANGE_PASSWORD', req.user!.email, 'Đổi mật khẩu tài khoản');
    res.json({ ok: true });
  })
);

app.post('/api/auth/setup', async (req: Request, res: Response) => {
  const parsed = z
    .object({
      password: z.string().min(6, 'Mật khẩu tối thiểu 6 ký tự').max(128),
      fullName: z.string().min(2).max(80).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
    return;
  }

  const setup = await getAdminSetupStatus();
  if (!setup.needsSetup) {
    res.status(409).json({ error: 'Tài khoản quản trị đã được thiết lập trước đó.' });
    return;
  }

  const db = getDb();
  const pwHash = hashPassword(parsed.data.password);
  const nowIso = new Date().toISOString();
  const adminRes = await db.execute(`SELECT id, full_name, email, role, active, created_at FROM users WHERE role = 'ADMIN' LIMIT 1`);

  let userId = 'u-admin';
  let fullName = parsed.data.fullName?.trim() || 'Nguyễn Minh Tuấn';
  let email = 'tuan.nguyen@nhamay.vn';
  let createdAt = nowIso;

  if (adminRes.rows.length > 0) {
    const row = adminRes.rows[0];
    userId = String(row.id);
    fullName = parsed.data.fullName?.trim() || String(row.full_name);
    email = String(row.email);
    createdAt = String(row.created_at);
    await db.execute({
      sql: `UPDATE users SET password_hash = ?, full_name = ?, last_login_at = ? WHERE id = ?`,
      args: [pwHash, fullName, nowIso, userId],
    });
  } else {
    await db.execute({
      sql: `INSERT INTO users (id, full_name, email, role, password_hash, active, created_at, last_login_at)
            VALUES (?, ?, ?, 'ADMIN', ?, 1, ?, ?)`,
      args: [userId, fullName, email, pwHash, nowIso, nowIso],
    });
  }

  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();
  await db.execute({
    sql: `INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    args: [tokenHash, userId, expiresAt, nowIso],
  });

  await writeAudit(fullName, 'ADMIN', 'INIT_ADMIN', email, 'Thiết lập mật khẩu Quản trị lần đầu');

  res.json({
    token: rawToken,
    user: { id: userId, fullName, email, role: 'ADMIN', active: true, createdAt, lastLoginAt: nowIso, hasPassword: true },
  });
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  const parsed = z
    .object({
      email: z.string().email('Email không hợp lệ').max(120),
      password: z.string().min(1, 'Vui lòng nhập mật khẩu').max(128),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ.' });
    return;
  }

  const db = getDb();
  const userRes = await db.execute({
    sql: `SELECT id, full_name, email, role, password_hash, active, created_at FROM users WHERE lower(email) = lower(?) LIMIT 1`,
    args: [parsed.data.email],
  });
  const row = userRes.rows[0];
  if (!row || Number(row.active) !== 1) {
    res.status(401).json({ error: 'Email hoặc mật khẩu không đúng.' });
    return;
  }

  const isAdminEnvMatch = String(row.role) === 'ADMIN' && verifyEnvAdminPasscode(parsed.data.password);
  const isStoredMatch = row.password_hash ? verifyPassword(parsed.data.password, String(row.password_hash)) : false;

  if (!isAdminEnvMatch && !isStoredMatch) {
    res.status(401).json({ error: 'Email hoặc mật khẩu không đúng.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();

  await db.execute({
    sql: `INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    args: [tokenHash, String(row.id), expiresAt, nowIso],
  });
  await db.execute({
    sql: `UPDATE users SET last_login_at = ? WHERE id = ?`,
    args: [nowIso, String(row.id)],
  });

  await writeAudit(String(row.full_name), String(row.role), 'LOGIN', String(row.email), 'Đăng nhập hệ thống giám sát');

  res.json({
    token: rawToken,
    user: {
      id: String(row.id),
      fullName: String(row.full_name),
      email: String(row.email),
      role: String(row.role) as UserRole,
      active: true,
      createdAt: String(row.created_at),
      lastLoginAt: nowIso,
      hasPassword: Boolean(row.password_hash),
    },
  });
});

app.post('/api/auth/logout', async (req: AuthedRequest, res: Response) => {
  if (req.sessionTokenHash) {
    const db = getDb();
    await db.execute({ sql: 'DELETE FROM sessions WHERE token_hash = ?', args: [req.sessionTokenHash] });
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Overview & Live Boilers
// ---------------------------------------------------------------------------
app.get('/api/overview', async (_req: Request, res: Response) => {
  const db = getDb();
  const boilersRes = await db.execute('SELECT * FROM boilers ORDER BY code ASC');
  const thresholdsRes = await db.execute('SELECT * FROM thresholds');
  const alertCountsRes = await db.execute(
    `SELECT boiler_id, COUNT(*) AS cnt FROM alerts WHERE status = 'OPEN' GROUP BY boiler_id`
  );

  const thresholdMap = new Map<string, ReturnType<typeof rowToThreshold>>();
  for (const r of thresholdsRes.rows) {
    thresholdMap.set(String(r.boiler_id), rowToThreshold(r));
  }
  const alertCountMap = new Map<string, number>();
  for (const r of alertCountsRes.rows) {
    alertCountMap.set(String(r.boiler_id), Number(r.cnt));
  }

  const items = [];
  for (const b of boilersRes.rows) {
    const id = String(b.id);
    const latestRes = await db.execute({
      sql: 'SELECT * FROM telemetry WHERE boiler_id = ? ORDER BY ts DESC LIMIT 1',
      args: [id],
    });
    const l = latestRes.rows[0];
    items.push({
      id,
      code: String(b.code),
      name: String(b.name),
      location: String(b.location),
      fuelType: String(b.fuel_type),
      capacityLabel: String(b.capacity_label),
      refO2Pct: Number(b.ref_o2_pct),
      online: Number(b.online) === 1,
      firingStatus: String(b.firing_status),
      burnerLoadPct: Number(b.burner_load_pct),
      fuelServoPct: Number(b.fuel_servo_pct),
      airServoPct: Number(b.air_servo_pct),
      errorCode: String(b.error_code),
      lockoutStatus: Number(b.lockout_status) === 1,
      lockoutReason: String(b.lockout_reason),
      dtiConnected: Number(b.dti_connected) === 1,
      router5gConnected: Number(b.router_5g_connected) === 1,
      simMode: String(b.sim_mode),
      lastUpdatedAt: String(b.last_updated_at),
      openAlertsCount: alertCountMap.get(id) ?? 0,
      latest: l
        ? {
            o2Pct: Number(l.o2_pct),
            coPpm: Number(l.co_ppm),
            noxPpm: Number(l.nox_ppm),
            so2Ppm: Number(l.so2_ppm),
            flueTempC: Number(l.flue_temp_c),
            efficiencyPct: Number(l.efficiency_pct),
            ts: String(l.ts),
          }
        : { o2Pct: 0, coPpm: 0, noxPpm: 0, so2Ppm: 0, flueTempC: 0, efficiencyPct: 0, ts: String(b.last_updated_at) },
      thresholds: thresholdMap.get(id),
    });
  }

  res.json({ boilers: items, serverTime: new Date().toISOString() });
});

// Toggle boiler simulation mode for quick testing (e.g., reconnect LH-04)
app.post('/api/boilers/:id/sim-mode', requireRole(['ADMIN', 'OPERATOR']), async (req: AuthedRequest, res: Response) => {
  const parsed = z.object({ mode: z.enum(['NORMAL', 'STALE', 'HIGH_NOX', 'FLATLINE_CO']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Chế độ mô phỏng không hợp lệ.' });
    return;
  }
  const db = getDb();
  const boilerId = req.params.id;
  const nowIso = new Date().toISOString();
  if (parsed.data.mode === 'STALE') {
    await db.execute({
      sql: `UPDATE boilers SET sim_mode = 'STALE', online = 0, dti_connected = 0, router_5g_connected = 0, last_updated_at = ? WHERE id = ?`,
      args: [new Date(Date.now() - 95_000).toISOString(), boilerId],
    });
  } else {
    await db.execute({
      sql: `UPDATE boilers SET sim_mode = ?, online = 1, firing_status = 'FIRING', dti_connected = 1, router_5g_connected = 1, lockout_status = 0, lockout_reason = '', error_code = '00', last_updated_at = ? WHERE id = ?`,
      args: [parsed.data.mode, nowIso, boilerId],
    });
  }
  await writeAudit(req.user!.fullName, req.user!.role, 'CHANGE_SIM_MODE', boilerId, `Chuyển chế độ nguồn dữ liệu sang ${parsed.data.mode}`);
  res.json({ ok: true });
});

// Live trend series
app.get('/api/boilers/:id/series', async (req: Request, res: Response) => {
  const boilerId = req.params.id;
  const range = String(req.query.range || '1h');
  const rangeMsMap: Record<string, number> = {
    '1h': 3600_000,
    '8h': 8 * 3600_000,
    '24h': 24 * 3600_000,
    '7d': 7 * 24 * 3600_000,
  };
  const windowMs = rangeMsMap[range] ?? 3600_000;
  const sinceIso = new Date(Date.now() - windowMs).toISOString();

  const db = getDb();
  const rowsRes = await db.execute({
    sql: `SELECT ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct
          FROM telemetry
          WHERE boiler_id = ? AND ts >= ?
          ORDER BY ts ASC`,
    args: [boilerId, sinceIso],
  });

  const raw: TelemetryPoint[] = rowsRes.rows.map((r) => ({
    ts: String(r.ts),
    o2Pct: Number(r.o2_pct),
    coPpm: Number(r.co_ppm),
    noxPpm: Number(r.nox_ppm),
    so2Ppm: Number(r.so2_ppm),
    flueTempC: Number(r.flue_temp_c),
    efficiencyPct: Number(r.efficiency_pct),
    loadPct: Number(r.load_pct),
    fuelServoPct: Number(r.fuel_servo_pct),
    airServoPct: Number(r.air_servo_pct),
  }));

  const bucket: 1 | 15 | 60 = range === '7d' ? 60 : range === '24h' ? 15 : 1;
  const points = range === '1h' ? raw.slice(-180) : aggregateSeries(raw, bucket);

  res.json({ points, range, bucketMinutes: bucket });
});

// ---------------------------------------------------------------------------
// History & Analysis + CSV / Excel Export
// ---------------------------------------------------------------------------
async function queryHistoryPoints(
  boilerId: string,
  fromIso: string,
  toIso: string,
  bucketMinutes: 1 | 15 | 60
): Promise<{ points: TelemetryPoint[]; refO2Pct: number; boilerCode: string }> {
  const db = getDb();
  const bRes = await db.execute({ sql: 'SELECT code, ref_o2_pct FROM boilers WHERE id = ?', args: [boilerId] });
  const refO2Pct = bRes.rows[0] ? Number(bRes.rows[0].ref_o2_pct) : 3;
  const boilerCode = bRes.rows[0] ? String(bRes.rows[0].code) : boilerId;

  const tRes = await db.execute({
    sql: `SELECT ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct
          FROM telemetry
          WHERE boiler_id = ? AND ts >= ? AND ts <= ?
          ORDER BY ts ASC
          LIMIT 5000`,
    args: [boilerId, fromIso, toIso],
  });

  const raw: TelemetryPoint[] = tRes.rows.map((r) => ({
    ts: String(r.ts),
    o2Pct: Number(r.o2_pct),
    coPpm: Number(r.co_ppm),
    noxPpm: Number(r.nox_ppm),
    so2Ppm: Number(r.so2_ppm),
    flueTempC: Number(r.flue_temp_c),
    efficiencyPct: Number(r.efficiency_pct),
    loadPct: Number(r.load_pct),
    fuelServoPct: Number(r.fuel_servo_pct),
    airServoPct: Number(r.air_servo_pct),
  }));

  return { points: aggregateSeries(raw, bucketMinutes), refO2Pct, boilerCode };
}

function parseBucket(raw: unknown): 1 | 15 | 60 {
  const n = Number(raw);
  if (n === 15) return 15;
  if (n === 60) return 60;
  return 1;
}

app.get('/api/history', asyncRoute(async (req: Request, res: Response) => {
  const boilerId = String(req.query.boilerId || 'b-lh01');
  const fromIso = parseIsoOrFallback(req.query.from, new Date(Date.now() - 24 * 3600_000).toISOString());
  const toIso = parseIsoOrFallback(req.query.to, new Date().toISOString());
  const bucket = parseBucket(req.query.bucket);

  const data = await queryHistoryPoints(boilerId, fromIso, toIso, bucket);
  res.json({ ...data, bucketMinutes: bucket });
}));

app.get('/api/history/export.csv', async (req: Request, res: Response) => {
  const boilerId = String(req.query.boilerId || 'b-lh01');
  const fromIso = String(req.query.from || new Date(Date.now() - 24 * 3600_000).toISOString());
  const toIso = String(req.query.to || new Date().toISOString());
  const bucket = parseBucket(req.query.bucket);
  const unit: ConcentrationUnit = req.query.unit === 'mg_nm3' ? 'mg_nm3' : 'ppm';
  const normalizeO2 = req.query.normalizeO2 === 'true';
  const refO2Override = Number(req.query.refO2);

  const { points, refO2Pct, boilerCode } = await queryHistoryPoints(boilerId, fromIso, toIso, bucket);
  const refO2 = Number.isFinite(refO2Override) && refO2Override >= 0 && refO2Override < 20 ? refO2Override : refO2Pct;
  const unitLabel = unit === 'mg_nm3' ? 'mg/Nm³' : 'ppm';
  const normTag = normalizeO2 ? ` @O2=${refO2}%` : '';

  const header = [
    'Thoi gian (ISO)',
    'O2 (%)',
    `CO (${unitLabel}${normTag})`,
    `NOx (${unitLabel}${normTag})`,
    `SO2 (${unitLabel}${normTag})`,
    'Nhiet do khoi (°C)',
    'Hieu suat (%)',
    'Tai dau dot (%)',
  ].join(',');

  const lines = points.map((p) => {
    const co = formatGasValue(p.coPpm, 'co', p.o2Pct, { unit, normalizeO2, refO2Pct: refO2 });
    const nox = formatGasValue(p.noxPpm, 'nox', p.o2Pct, { unit, normalizeO2, refO2Pct: refO2 });
    const so2 = formatGasValue(p.so2Ppm, 'so2', p.o2Pct, { unit, normalizeO2, refO2Pct: refO2 });
    return [
      p.ts,
      p.o2Pct.toFixed(2),
      co !== null ? co.toFixed(2) : '',
      nox !== null ? nox.toFixed(2) : '',
      so2 !== null ? so2.toFixed(2) : '',
      p.flueTempC.toFixed(1),
      p.efficiencyPct.toFixed(2),
      p.loadPct.toFixed(1),
    ].join(',');
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="khi-thai-${boilerCode}-${bucket}m.csv"`);
  res.send(`\uFEFF${header}\n${lines.join('\n')}`);
});

app.get('/api/history/export.xlsx', async (req: Request, res: Response) => {
  const boilerId = String(req.query.boilerId || 'b-lh01');
  const fromIso = String(req.query.from || new Date(Date.now() - 24 * 3600_000).toISOString());
  const toIso = String(req.query.to || new Date().toISOString());
  const bucket = parseBucket(req.query.bucket);
  const unit: ConcentrationUnit = req.query.unit === 'mg_nm3' ? 'mg_nm3' : 'ppm';
  const normalizeO2 = req.query.normalizeO2 === 'true';
  const refO2Override = Number(req.query.refO2);

  const { points, refO2Pct, boilerCode } = await queryHistoryPoints(boilerId, fromIso, toIso, bucket);
  const refO2 = Number.isFinite(refO2Override) && refO2Override >= 0 && refO2Override < 20 ? refO2Override : refO2Pct;
  const unitLabel = unit === 'mg_nm3' ? 'mg/Nm³' : 'ppm';
  const normTag = normalizeO2 ? ` @O₂=${refO2}%` : '';

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Autoflame Emissions Monitor';
  const sheet = workbook.addWorksheet(`Lịch sử ${boilerCode}`);

  sheet.columns = [
    { header: 'Thời gian', key: 'ts', width: 22 },
    { header: 'O₂ (%)', key: 'o2', width: 10 },
    { header: `CO (${unitLabel}${normTag})`, key: 'co', width: 18 },
    { header: `NOx (${unitLabel}${normTag})`, key: 'nox', width: 18 },
    { header: `SO₂ (${unitLabel}${normTag})`, key: 'so2', width: 18 },
    { header: 'Nhiệt độ khói (°C)', key: 'temp', width: 18 },
    { header: 'Hiệu suất (%)', key: 'eff', width: 14 },
    { header: 'Tải đầu đốt (%)', key: 'load', width: 15 },
  ];

  sheet.getRow(1).font = { bold: true };
  for (const p of points) {
    const co = formatGasValue(p.coPpm, 'co', p.o2Pct, { unit, normalizeO2, refO2Pct: refO2 });
    const nox = formatGasValue(p.noxPpm, 'nox', p.o2Pct, { unit, normalizeO2, refO2Pct: refO2 });
    const so2 = formatGasValue(p.so2Ppm, 'so2', p.o2Pct, { unit, normalizeO2, refO2Pct: refO2 });
    sheet.addRow({
      ts: new Date(p.ts).toLocaleString('vi-VN'),
      o2: Number(p.o2Pct.toFixed(2)),
      co: co !== null ? Number(co.toFixed(2)) : null,
      nox: nox !== null ? Number(nox.toFixed(2)) : null,
      so2: so2 !== null ? Number(so2.toFixed(2)) : null,
      temp: Number(p.flueTempC.toFixed(1)),
      eff: Number(p.efficiencyPct.toFixed(2)),
      load: Number(p.loadPct.toFixed(1)),
    });
  }

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="khi-thai-${boilerCode}-${bucket}m.xlsx"`);
  await workbook.xlsx.write(res);
  res.end();
});

// ---------------------------------------------------------------------------
// Alerts, Thresholds & Webhooks
// ---------------------------------------------------------------------------
app.get('/api/alerts', async (_req: Request, res: Response) => {
  const db = getDb();
  const rowsRes = await db.execute(
    `SELECT a.*, b.code AS boiler_code, b.name AS boiler_name
     FROM alerts a
     LEFT JOIN boilers b ON b.id = a.boiler_id
     ORDER BY CASE a.status WHEN 'OPEN' THEN 0 WHEN 'ACKNOWLEDGED' THEN 1 ELSE 2 END, a.created_at DESC`
  );
  const items = rowsRes.rows.map((r) => ({
    id: Number(r.id),
    boilerId: String(r.boiler_id),
    boilerCode: String(r.boiler_code ?? r.boiler_id),
    boilerName: String(r.boiler_name ?? ''),
    type: String(r.type),
    severity: String(r.severity),
    parameter: String(r.parameter),
    message: String(r.message),
    valueText: String(r.value_text),
    status: String(r.status),
    createdAt: String(r.created_at),
    ackedAt: r.acked_at ? String(r.acked_at) : null,
    ackedBy: r.acked_by ? String(r.acked_by) : null,
    ackNote: r.ack_note ? String(r.ack_note) : null,
    closedAt: r.closed_at ? String(r.closed_at) : null,
  }));
  res.json({ alerts: items });
});

app.post('/api/alerts/:id/ack', requireRole(['ADMIN', 'OPERATOR']), async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      handlerName: z.string().min(2).max(80).optional(),
      note: z.string().max(240).optional(),
      close: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Thông tin xác nhận không hợp lệ.' });
    return;
  }

  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Mã cảnh báo không hợp lệ.' });
    return;
  }
  const db = getDb();
  const existing = await db.execute({ sql: 'SELECT id, boiler_id, parameter FROM alerts WHERE id = ?', args: [id] });
  if (existing.rows.length === 0) {
    res.status(404).json({ error: 'Không tìm thấy cảnh báo.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const actor = parsed.data.handlerName?.trim() || req.user!.fullName;
  const note = parsed.data.note?.trim() || '';
  const nextStatus = parsed.data.close ? 'CLOSED' : 'ACKNOWLEDGED';

  await db.execute({
    sql: `UPDATE alerts
          SET status = ?, acked_at = COALESCE(acked_at, ?), acked_by = ?, ack_note = ?, closed_at = ?
          WHERE id = ?`,
    args: [nextStatus, nowIso, actor, note, parsed.data.close ? nowIso : null, id],
  });

  await writeAudit(
    req.user!.fullName,
    req.user!.role,
    parsed.data.close ? 'CLOSE_ALERT' : 'ACK_ALERT',
    `${String(existing.rows[0].boiler_id)} · ${String(existing.rows[0].parameter)}`,
    `${actor} đã ${parsed.data.close ? 'đóng' : 'xác nhận'} cảnh báo #${id}${note ? `: ${note}` : ''}`
  );

  res.json({ ok: true });
});

app.put('/api/thresholds/:boilerId', requireRole(['ADMIN', 'OPERATOR']), async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      o2Min: z.number().min(0).max(15),
      o2Max: z.number().min(1).max(20),
      coWarn: z.number().min(1).max(5000),
      coCrit: z.number().min(1).max(5000),
      noxWarn: z.number().min(1).max(5000),
      noxCrit: z.number().min(1).max(5000),
      so2Warn: z.number().min(1).max(5000),
      so2Crit: z.number().min(1).max(5000),
      tempWarn: z.number().min(50).max(600),
      tempCrit: z.number().min(50).max(700),
      staleTimeoutSec: z.number().min(15).max(600),
      flatlineMinutes: z.number().min(2).max(120),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Giá trị ngưỡng cảnh báo nằm ngoài giới hạn hợp lệ.' });
    return;
  }

  const boilerId = req.params.boilerId;
  const d = parsed.data;
  const nowIso = new Date().toISOString();
  const db = getDb();
  await db.execute({
    sql: `UPDATE thresholds
          SET o2_min = ?, o2_max = ?, co_warn = ?, co_crit = ?, nox_warn = ?, nox_crit = ?,
              so2_warn = ?, so2_crit = ?, temp_warn = ?, temp_crit = ?,
              stale_timeout_sec = ?, flatline_minutes = ?, updated_at = ?, updated_by = ?
          WHERE boiler_id = ?`,
    args: [
      d.o2Min, d.o2Max, d.coWarn, d.coCrit, d.noxWarn, d.noxCrit,
      d.so2Warn, d.so2Crit, d.tempWarn, d.tempCrit,
      d.staleTimeoutSec, d.flatlineMinutes, nowIso, req.user!.fullName, boilerId,
    ],
  });

  await writeAudit(req.user!.fullName, req.user!.role, 'UPDATE_THRESHOLD', boilerId, `CO ${d.coWarn}/${d.coCrit}, NOx ${d.noxWarn}/${d.noxCrit}, Tkhói ${d.tempWarn}/${d.tempCrit}°C`);
  res.json({ ok: true });
});

app.get('/api/webhooks', async (_req: Request, res: Response) => {
  const db = getDb();
  const rowsRes = await db.execute('SELECT * FROM webhook_configs ORDER BY channel ASC');
  res.json({
    webhooks: rowsRes.rows.map((r) => ({
      id: String(r.id),
      channel: String(r.channel),
      name: String(r.name),
      enabled: Number(r.enabled) === 1,
      endpointUrl: String(r.endpoint_url),
      recipient: String(r.recipient),
      updatedAt: String(r.updated_at),
    })),
  });
});

app.put('/api/webhooks/:id', requireRole(['ADMIN']), async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      enabled: z.boolean(),
      endpointUrl: z.string().max(400),
      recipient: z.string().max(180),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dữ liệu cấu hình webhook không hợp lệ.' });
    return;
  }

  if (parsed.data.endpointUrl.trim()) {
    const check = await validateWebhookUrl(parsed.data.endpointUrl.trim());
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
  }

  const db = getDb();
  await db.execute({
    sql: `UPDATE webhook_configs SET enabled = ?, endpoint_url = ?, recipient = ?, updated_at = ? WHERE id = ?`,
    args: [parsed.data.enabled ? 1 : 0, parsed.data.endpointUrl.trim(), parsed.data.recipient.trim(), new Date().toISOString(), req.params.id],
  });
  await writeAudit(req.user!.fullName, req.user!.role, 'UPDATE_WEBHOOK', req.params.id, `Cập nhật kênh webhook (${parsed.data.enabled ? 'Bật' : 'Tắt'})`);
  res.json({ ok: true });
});

app.post('/api/webhooks/:id/test', requireRole(['ADMIN', 'OPERATOR']), async (req: AuthedRequest, res: Response) => {
  const db = getDb();
  const whRes = await db.execute({ sql: 'SELECT * FROM webhook_configs WHERE id = ?', args: [req.params.id] });
  const row = whRes.rows[0];
  if (!row) {
    res.status(404).json({ error: 'Không tìm thấy kênh webhook.' });
    return;
  }
  const url = String(row.endpoint_url || '').trim();
  if (!url) {
    res.status(400).json({ error: 'Vui lòng nhập URL webhook trước khi gửi thử.' });
    return;
  }
  const result = await sendWebhookNotification({
    channel: String(row.channel) as 'EMAIL' | 'TELEGRAM' | 'ZALO_OA',
    endpointUrl: url,
    recipient: String(row.recipient),
    subject: 'Kiểm tra kết nối cảnh báo',
    message: `Tin nhắn thử nghiệm từ hệ thống Giám sát Khí thải Autoflame bởi ${req.user!.fullName}.`,
  });
  await writeAudit(req.user!.fullName, req.user!.role, 'TEST_WEBHOOK', String(row.name), result.ok ? 'Gửi thử thành công' : `Thất bại: ${result.error}`);
  if (!result.ok) {
    res.status(502).json({ error: result.error });
    return;
  }
  res.json({ ok: true, status: result.status });
});

app.get(
  '/api/alerts/deliveries',
  asyncRoute(async (_req: Request, res: Response) => {
    const db = getDb();
    const rowsRes = await db.execute(
      `SELECT d.id, d.alert_id, d.webhook_id, d.channel, d.status, d.http_status, d.error_message, d.sent_at,
              w.name AS webhook_name, a.parameter AS alert_parameter, a.severity AS alert_severity
       FROM alert_deliveries d
       LEFT JOIN webhook_configs w ON w.id = d.webhook_id
       LEFT JOIN alerts a ON a.id = d.alert_id
       ORDER BY d.sent_at DESC
       LIMIT 100`
    );
    res.json({
      deliveries: rowsRes.rows.map((r) => ({
        id: Number(r.id),
        alertId: Number(r.alert_id),
        webhookId: String(r.webhook_id),
        webhookName: String(r.webhook_name ?? r.webhook_id),
        channel: String(r.channel),
        status: String(r.status),
        httpStatus: r.http_status !== null ? Number(r.http_status) : null,
        errorMessage: String(r.error_message ?? ''),
        alertParameter: String(r.alert_parameter ?? ''),
        alertSeverity: String(r.alert_severity ?? ''),
        sentAt: String(r.sent_at),
      })),
    });
  })
);

// ---------------------------------------------------------------------------
// Reports (Daily / Monthly)
// ---------------------------------------------------------------------------
app.get(
  '/api/reports',
  asyncRoute(async (req: Request, res: Response) => {
    const period = req.query.period === 'monthly' ? 'monthly' : 'daily';
    const windowMs = period === 'monthly' ? 30 * 24 * 3600_000 : 24 * 3600_000;
    const sinceIso = new Date(Date.now() - windowMs).toISOString();

    const db = getDb();
    const boilersRes = await db.execute('SELECT * FROM boilers ORDER BY code ASC');
    const thresholdsRes = await db.execute('SELECT * FROM thresholds');
    const tMap = new Map(thresholdsRes.rows.map((r) => [String(r.boiler_id), rowToThreshold(r)]));

    const reportRows = [];
    for (const b of boilersRes.rows) {
      const id = String(b.id);
      const th = tMap.get(id);
      const [telRes, hourlyRes] = await Promise.all([
        db.execute({
          sql: `SELECT ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct FROM telemetry WHERE boiler_id = ? AND ts >= ? ORDER BY ts ASC`,
          args: [id, sinceIso],
        }),
        db.execute({
          sql: `SELECT COUNT(*) AS cnt FROM telemetry_hourly WHERE boiler_id = ? AND bucket_ts >= ?`,
          args: [id, sinceIso],
        }),
      ]);

      const rows = telRes.rows;
      const hourlyBuckets = Number(hourlyRes.rows[0]?.cnt ?? 0);
      const baselineExpected = period === 'monthly' ? 2880 : 96; // 15-min baseline buckets
      const timestampsMs = rows
        .map((r) => Date.parse(String(r.ts)))
        .filter((ms) => Number.isFinite(ms));

      // Compute real data validity from actual observed telemetry coverage (no hardcoded placeholder)
      const observedHours = period === 'monthly' ? 30 * 24 : 24;
      const expectedSamples = rows.length > 0
        ? Math.max(
            computeExpectedSamplesFromSpan(timestampsMs, 900),
            Math.min(baselineExpected, hourlyBuckets * 4 || rows.length)
          )
        : baselineExpected;

      // Penalize outage periods when boiler is currently stale beyond timeout
      const isStaleNow =
        Date.now() - Date.parse(String(b.last_updated_at)) > (th?.staleTimeoutSec ?? 60) * 1000;
      const validityFromHours =
        hourlyBuckets > 0
          ? computeDataValidityPct(hourlyBuckets, Math.min(observedHours, Math.max(hourlyBuckets, period === 'daily' ? 24 : hourlyBuckets)))
          : computeDataValidityPct(rows.length, expectedSamples);
      const dataValidityPct = isStaleNow
        ? Math.max(0, Number((validityFromHours * 0.92).toFixed(1)))
        : validityFromHours;

      const o2Vals = rows.map((r) => Number(r.o2_pct));
      const coVals = rows.map((r) => Number(r.co_ppm));
      const noxVals = rows.map((r) => Number(r.nox_ppm));
      const so2Vals = rows.map((r) => Number(r.so2_ppm));
      const tempVals = rows.map((r) => Number(r.flue_temp_c));
      const effVals = rows.map((r) => Number(r.efficiency_pct));

      const coStats = computeComplianceStats(coVals, th?.coWarn ?? 80, expectedSamples);
      const noxStats = computeComplianceStats(noxVals, th?.noxWarn ?? 100, expectedSamples);
      const so2Stats = computeComplianceStats(so2Vals, th?.so2Warn ?? 60, expectedSamples);
      const tempStats = computeComplianceStats(tempVals, th?.tempWarn ?? 205, expectedSamples);
      const o2Stats = computeComplianceStats(o2Vals, th?.o2Max ?? 6, expectedSamples);
      const effStats = computeComplianceStats(effVals, 100, expectedSamples);

      reportRows.push({
        boilerId: id,
        boilerCode: String(b.code),
        boilerName: String(b.name),
        refO2Pct: Number(b.ref_o2_pct),
        dataValidityPct,
        expectedSamples: baselineExpected,
        validSamples: rows.length,
        hourlyBuckets,
        metrics: {
          o2: { ...o2Stats, limit: th?.o2Max ?? 6, unit: '%' },
          co: { ...coStats, limit: th?.coWarn ?? 80, unit: 'ppm' },
          nox: { ...noxStats, limit: th?.noxWarn ?? 100, unit: 'ppm' },
          so2: { ...so2Stats, limit: th?.so2Warn ?? 60, unit: 'ppm' },
          temp: { ...tempStats, limit: th?.tempWarn ?? 205, unit: '°C' },
          efficiency: { avg: effStats.avg, max: effStats.max, min: effStats.min },
        },
      });
    }

    res.json({ period, generatedAt: new Date().toISOString(), rows: reportRows });
  })
);

// ---------------------------------------------------------------------------
// Devices, Sensor Cells & Calibration / Maintenance Logs
// ---------------------------------------------------------------------------
app.get('/api/devices', async (_req: Request, res: Response) => {
  const db = getDb();
  const [devRes, cellRes, logRes] = await Promise.all([
    db.execute(`SELECT d.*, b.code AS boiler_code FROM devices d LEFT JOIN boilers b ON b.id = d.boiler_id ORDER BY b.code, d.role`),
    db.execute(`SELECT c.*, b.code AS boiler_code FROM sensor_cells c LEFT JOIN boilers b ON b.id = c.boiler_id ORDER BY c.health_pct ASC`),
    db.execute(`SELECT m.*, b.code AS boiler_code FROM maintenance_logs m LEFT JOIN boilers b ON b.id = m.boiler_id ORDER BY m.performed_at DESC`),
  ]);

  res.json({
    devices: devRes.rows.map((r) => ({
      id: String(r.id),
      boilerId: String(r.boiler_id),
      boilerCode: String(r.boiler_code ?? ''),
      role: String(r.role),
      model: String(r.model),
      serialNo: String(r.serial_no),
      firmware: String(r.firmware),
      ipVpn: String(r.ip_vpn),
      protocol: String(r.protocol),
      status: String(r.status),
      rssiDbm: r.rssi_dbm !== null ? Number(r.rssi_dbm) : null,
      signalLabel: String(r.signal_label),
      lastSeenAt: String(r.last_seen_at),
      notes: String(r.notes),
    })),
    sensorCells: cellRes.rows.map((r) => ({
      id: String(r.id),
      boilerId: String(r.boiler_id),
      boilerCode: String(r.boiler_code ?? ''),
      gasType: String(r.gas_type),
      serialNo: String(r.serial_no),
      installedAt: String(r.installed_at),
      calibratedAt: String(r.calibrated_at),
      nextCalAt: String(r.next_cal_at),
      replaceDueAt: String(r.replace_due_at),
      healthPct: Number(r.health_pct),
      status: String(r.status),
    })),
    maintenanceLogs: logRes.rows.map((r) => ({
      id: Number(r.id),
      boilerId: String(r.boiler_id),
      boilerCode: String(r.boiler_code ?? ''),
      deviceId: String(r.device_id),
      actionType: String(r.action_type),
      performedAt: String(r.performed_at),
      performedBy: String(r.performed_by),
      summary: String(r.summary),
      certificateNo: String(r.certificate_no),
      nextDueAt: r.next_due_at ? String(r.next_due_at) : null,
    })),
  });
});

app.post(
  '/api/maintenance',
  requireRole(['ADMIN', 'OPERATOR']),
  asyncRoute(async (req: AuthedRequest, res: Response) => {
    const parsed = z
      .object({
        boilerId: z.string().min(1),
        deviceId: z.string().min(1),
        cellId: z.string().min(1).optional(),
        actionType: z.enum(['CALIBRATION', 'CELL_REPLACE', 'PREVENTIVE', 'REPAIR']),
        performedAt: z.string().min(4),
        performedBy: z.string().min(2).max(80),
        summary: z.string().min(5).max(400),
        certificateNo: z.string().max(60).optional(),
        nextDueAt: z.string().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu nhật ký không hợp lệ.' });
      return;
    }

    const d = parsed.data;
    const db = getDb();
    await db.execute({
      sql: `INSERT INTO maintenance_logs (boiler_id, device_id, action_type, performed_at, performed_by, summary, certificate_no, next_due_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [d.boilerId, d.deviceId, d.actionType, d.performedAt, d.performedBy, d.summary, d.certificateNo ?? '', d.nextDueAt || null],
    });

    // Automatically sync EGA EVO sensor cell schedule on calibration or cell replacement
    const performedDate = d.performedAt.slice(0, 10);
    if (d.actionType === 'CALIBRATION') {
      const nextCal = d.nextDueAt
        ? d.nextDueAt.slice(0, 10)
        : new Date(Date.parse(d.performedAt) + 90 * 86400_000).toISOString().slice(0, 10);
      await db.execute({
        sql: d.cellId
          ? `UPDATE sensor_cells SET calibrated_at = ?, next_cal_at = ? WHERE id = ? AND boiler_id = ?`
          : `UPDATE sensor_cells SET calibrated_at = ?, next_cal_at = ? WHERE boiler_id = ?`,
        args: d.cellId ? [performedDate, nextCal, d.cellId, d.boilerId] : [performedDate, nextCal, d.boilerId],
      });
    } else if (d.actionType === 'CELL_REPLACE') {
      const replaceDue = d.nextDueAt
        ? d.nextDueAt.slice(0, 10)
        : new Date(Date.parse(d.performedAt) + 730 * 86400_000).toISOString().slice(0, 10);
      const nextCal = new Date(Date.parse(d.performedAt) + 90 * 86400_000).toISOString().slice(0, 10);
      const health = computeSensorHealth(performedDate, replaceDue, nextCal);
      await db.execute({
        sql: d.cellId
          ? `UPDATE sensor_cells SET installed_at = ?, calibrated_at = ?, next_cal_at = ?, replace_due_at = ?, health_pct = ?, status = ? WHERE id = ? AND boiler_id = ?`
          : `UPDATE sensor_cells SET installed_at = ?, calibrated_at = ?, next_cal_at = ?, replace_due_at = ?, health_pct = ?, status = ? WHERE boiler_id = ?`,
        args: d.cellId
          ? [performedDate, performedDate, nextCal, replaceDue, health.healthPct, health.status, d.cellId, d.boilerId]
          : [performedDate, performedDate, nextCal, replaceDue, health.healthPct, health.status, d.boilerId],
      });
    }

    await writeAudit(req.user!.fullName, req.user!.role, 'ADD_MAINTENANCE', `${d.boilerId} · ${d.deviceId}`, `${d.actionType}: ${d.summary}`);
    res.status(201).json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// Administration: Users, Roles, Audit Logs, System Info
// ---------------------------------------------------------------------------
app.get('/api/admin/overview', async (_req: Request, res: Response) => {
  const db = getDb();
  const [usersRes, auditRes] = await Promise.all([
    db.execute('SELECT id, full_name, email, role, active, created_at, last_login_at, password_hash FROM users ORDER BY created_at ASC'),
    db.execute('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100'),
  ]);

  res.json({
    users: usersRes.rows.map((r) => ({
      id: String(r.id),
      fullName: String(r.full_name),
      email: String(r.email),
      role: String(r.role),
      active: Number(r.active) === 1,
      createdAt: String(r.created_at),
      lastLoginAt: r.last_login_at ? String(r.last_login_at) : null,
      hasPassword: Boolean(r.password_hash),
    })),
    auditLogs: auditRes.rows.map((r) => ({
      id: Number(r.id),
      actorName: String(r.actor_name),
      actorRole: String(r.actor_role),
      action: String(r.action),
      target: String(r.target),
      detail: String(r.detail),
      createdAt: String(r.created_at),
    })),
    systemInfo: {
      dbMode: getDbMode(),
      dbLabel: getDbMode() === 'TURSO_REMOTE' ? 'Turso Cloud (libSQL)' : 'SQLite cục bộ (tương thích Turso)',
      renderReady: true,
      ingestKeyConfigured: Boolean(process.env.INGEST_API_KEY?.trim()),
      serverTime: new Date().toISOString(),
      simulatorRunning: isSimulatorRunning(),
    },
  });
});

app.post('/api/admin/users', requireRole(['ADMIN']), async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      fullName: z.string().min(2).max(80),
      email: z.string().email().max(120),
      role: z.enum(['ADMIN', 'OPERATOR', 'VIEWER']),
      password: z.string().min(6).max(128),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Dữ liệu người dùng không hợp lệ.' });
    return;
  }

  const db = getDb();
  const id = `u-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  try {
    await db.execute({
      sql: `INSERT INTO users (id, full_name, email, role, password_hash, active, created_at)
            VALUES (?, ?, ?, ?, ?, 1, ?)`,
      args: [id, parsed.data.fullName.trim(), parsed.data.email.trim().toLowerCase(), parsed.data.role, hashPassword(parsed.data.password), nowIso],
    });
  } catch {
    res.status(409).json({ error: 'Email này đã tồn tại trong hệ thống.' });
    return;
  }

  await writeAudit(req.user!.fullName, req.user!.role, 'CREATE_USER', parsed.data.email, `Tạo người dùng ${parsed.data.fullName} (${parsed.data.role})`);
  res.status(201).json({ ok: true, id });
});

app.patch('/api/admin/users/:id', requireRole(['ADMIN']), async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      role: z.enum(['ADMIN', 'OPERATOR', 'VIEWER']).optional(),
      active: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dữ liệu cập nhật không hợp lệ.' });
    return;
  }
  const db = getDb();
  const userId = req.params.id;
  if (parsed.data.role) {
    await db.execute({ sql: 'UPDATE users SET role = ? WHERE id = ?', args: [parsed.data.role, userId] });
  }
  if (typeof parsed.data.active === 'boolean') {
    await db.execute({ sql: 'UPDATE users SET active = ? WHERE id = ?', args: [parsed.data.active ? 1 : 0, userId] });
  }
  await writeAudit(req.user!.fullName, req.user!.role, 'UPDATE_USER', userId, JSON.stringify(parsed.data));
  res.json({ ok: true });
});

app.post(
  '/api/admin/maintenance/cleanup',
  requireRole(['ADMIN']),
  asyncRoute(async (req: AuthedRequest, res: Response) => {
    const expiredSessionsDeleted = await cleanupExpiredSessions();
    const hourlyBucketsUpdated = await rollupHourlyTelemetry();
    const retention = await pruneOldTelemetry(getRetentionDays());

    await writeAudit(
      req.user!.fullName,
      req.user!.role,
      'DB_CLEANUP',
      'TURSO_DATABASE',
      `Dọn dẹp: ${expiredSessionsDeleted} session, ${hourlyBucketsUpdated} bucket giờ, ${retention.deletedTelemetry} dòng telemetry cũ`
    );

    res.json({
      ok: true,
      expiredSessionsDeleted,
      hourlyBucketsUpdated,
      ...retention,
      retentionDays: getRetentionDays(),
    });
  })
);

// ---------------------------------------------------------------------------
// Production Field Collector Ingest API (DTI / EGA EVO via GL.iNet GL-X3000)
// ---------------------------------------------------------------------------
const telemetryIngestSchema = z.object({
  boilerId: z.string().min(1).max(40),
  ts: z.string().optional(),
  o2Pct: z.number().min(0).max(21),
  coPpm: z.number().min(0).max(10000),
  noxPpm: z.number().min(0).max(10000),
  so2Ppm: z.number().min(0).max(10000),
  flueTempC: z.number().min(0).max(1000),
  efficiencyPct: z.number().min(0).max(100),
  loadPct: z.number().min(0).max(100),
  fuelServoPct: z.number().min(0).max(100),
  airServoPct: z.number().min(0).max(100),
  errorCode: z.string().max(16).optional(),
  lockout: z.boolean().optional(),
  lockoutReason: z.string().max(160).optional(),
  firingStatus: z.enum(['FIRING', 'MODULATING', 'STANDBY', 'STOPPED', 'LOCKOUT']).optional(),
  dtiLatencyMs: z.number().min(0).max(60000).optional(),
  routerRsrpDbm: z.number().min(-150).max(0).optional(),
  activeSim: z.string().max(16).optional(),
  firmwareVersion: z.string().max(40).optional(),
});

app.get(
  '/api/collector/status',
  asyncRoute(async (_req: Request, res: Response) => {
    const db = getDb();
    const resRows = await db.execute('SELECT * FROM collector_status ORDER BY boiler_id ASC');
    res.json({
      collectors: resRows.rows.map((r) => ({
        boilerId: String(r.boiler_id),
        lastIngestAt: String(r.last_ingest_at),
        lastBatchSize: Number(r.last_batch_size),
        bufferedReplayed: Number(r.buffered_replayed),
        routerRsrpDbm: r.router_rsrp_dbm !== null ? Number(r.router_rsrp_dbm) : null,
        activeSim: String(r.active_sim),
        dtiLatencyMs: r.dti_latency_ms !== null ? Number(r.dti_latency_ms) : null,
        firmwareVersion: String(r.firmware_version),
      })),
    });
  })
);

// ---------------------------------------------------------------------------
// Router Connection Tool (GL.iNet GL-X3000 5G ↔ Render + Turso)
// ---------------------------------------------------------------------------
async function loadOrDefaultRouterConfig(boilerId: string) {
  const db = getDb();
  const res = await db.execute({
    sql: 'SELECT * FROM router_configs WHERE boiler_id = ? LIMIT 1',
    args: [boilerId],
  });
  if (res.rows.length > 0) {
    return rowToRouterConfig(res.rows[0]);
  }
  const nowIso = new Date().toISOString();
  await db.execute({
    sql: `INSERT OR IGNORE INTO router_configs
            (boiler_id, router_model, router_vpn_ip, router_lan_ip, dti_ip, dti_port, dti_unit_id, poll_interval_sec, batch_size, sim_primary, sim_backup, auto_failover, ingest_url_override, updated_at, updated_by)
          VALUES (?, 'GL.iNet GL-X3000', '10.8.0.1', '192.168.10.1', '192.168.10.21', 502, 1, 10, 60, 'Viettel', 'VNPT', 1, '', ?, 'Hệ thống')`,
    args: [boilerId, nowIso],
  });
  const reloaded = await db.execute({
    sql: 'SELECT * FROM router_configs WHERE boiler_id = ? LIMIT 1',
    args: [boilerId],
  });
  return rowToRouterConfig(reloaded.rows[0]);
}

app.get(
  '/api/router/config',
  asyncRoute(async (req: Request, res: Response) => {
    const boilerId = String(req.query.boilerId || 'b-lh01');
    const db = getDb();
    const config = await loadOrDefaultRouterConfig(boilerId);
    const colRes = await db.execute({
      sql: 'SELECT * FROM collector_status WHERE boiler_id = ? LIMIT 1',
      args: [boilerId],
    });
    const colRow = colRes.rows[0];
    const baseUrl = getEffectiveBaseUrl(req);
    const effectiveIngestUrl = config.ingestUrlOverride.trim() || `${baseUrl}/api/ingest`;
    const effectiveBatchUrl = effectiveIngestUrl.endsWith('/api/ingest')
      ? `${effectiveIngestUrl}/batch`
      : `${effectiveIngestUrl.replace(/\/+$/, '')}/api/ingest/batch`;

    res.json({
      config,
      collectorStatus: colRow
        ? {
            boilerId: String(colRow.boiler_id),
            lastIngestAt: String(colRow.last_ingest_at),
            lastBatchSize: Number(colRow.last_batch_size),
            bufferedReplayed: Number(colRow.buffered_replayed),
            routerRsrpDbm: colRow.router_rsrp_dbm !== null ? Number(colRow.router_rsrp_dbm) : null,
            activeSim: String(colRow.active_sim),
            dtiLatencyMs: colRow.dti_latency_ms !== null ? Number(colRow.dti_latency_ms) : null,
            firmwareVersion: String(colRow.firmware_version),
          }
        : null,
      envKeyConfigured: Boolean(process.env.INGEST_API_KEY?.trim()),
      effectiveIngestUrl,
      effectiveBatchUrl,
      healthUrl: `${baseUrl}/api/health`,
      envSnippet: buildRouterEnvSnippet(config, effectiveIngestUrl),
    });
  })
);

app.put(
  '/api/router/config',
  requireRole(['ADMIN', 'OPERATOR']),
  asyncRoute(async (req: AuthedRequest, res: Response) => {
    const parsed = z
      .object({
        boilerId: z.string().min(1).max(40).default('b-lh01'),
        routerModel: z.string().min(2).max(80),
        routerVpnIp: z.string().min(1).max(120),
        routerLanIp: z.string().min(1).max(120),
        dtiIp: z.string().min(1).max(120),
        dtiPort: z.number().int().min(1).max(65535),
        dtiUnitId: z.number().int().min(1).max(247),
        pollIntervalSec: z.number().int().min(5).max(3600),
        batchSize: z.number().int().min(1).max(500),
        simPrimary: z.string().min(1).max(40),
        simBackup: z.string().max(40),
        autoFailover: z.boolean(),
        ingestUrlOverride: z.string().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Cấu hình router không hợp lệ.' });
      return;
    }

    const d = parsed.data;
    if (!isValidHostOrIp(d.routerVpnIp) || !isValidHostOrIp(d.routerLanIp) || !isValidHostOrIp(d.dtiIp)) {
      res.status(400).json({ error: 'Địa chỉ IP / hostname của Router hoặc DTI không hợp lệ.' });
      return;
    }

    const overrideUrl = (d.ingestUrlOverride || '').trim();
    if (overrideUrl) {
      const urlCheck = await validateWebhookUrl(overrideUrl);
      if (!urlCheck.ok) {
        res.status(400).json({ error: `URL Ingest không hợp lệ: ${urlCheck.error}` });
        return;
      }
    }

    const db = getDb();
    await loadOrDefaultRouterConfig(d.boilerId);
    const nowIso = new Date().toISOString();
    await db.execute({
      sql: `UPDATE router_configs
            SET router_model = ?, router_vpn_ip = ?, router_lan_ip = ?, dti_ip = ?, dti_port = ?, dti_unit_id = ?,
                poll_interval_sec = ?, batch_size = ?, sim_primary = ?, sim_backup = ?, auto_failover = ?,
                ingest_url_override = ?, updated_at = ?, updated_by = ?
            WHERE boiler_id = ?`,
      args: [
        d.routerModel.trim(),
        d.routerVpnIp.trim(),
        d.routerLanIp.trim(),
        d.dtiIp.trim(),
        d.dtiPort,
        d.dtiUnitId,
        d.pollIntervalSec,
        d.batchSize,
        d.simPrimary.trim(),
        d.simBackup.trim(),
        d.autoFailover ? 1 : 0,
        overrideUrl,
        nowIso,
        req.user!.fullName,
        d.boilerId,
      ],
    });

    await db.execute({
      sql: `UPDATE devices SET model = ?, ip_vpn = ? WHERE boiler_id = ? AND role = 'ROUTER'`,
      args: [d.routerModel.trim(), d.routerVpnIp.trim(), d.boilerId],
    });
    await db.execute({
      sql: `UPDATE devices SET ip_vpn = ?, protocol = ? WHERE boiler_id = ? AND role = 'DTI'`,
      args: [d.dtiIp.trim(), `Modbus TCP :${d.dtiPort}`, d.boilerId],
    });

    await writeAudit(
      req.user!.fullName,
      req.user!.role,
      'UPDATE_ROUTER_CONFIG',
      `${d.boilerId} · ${d.routerModel}`,
      `DTI ${d.dtiIp}:${d.dtiPort}, chu kỳ ${d.pollIntervalSec}s, SIM ${d.simPrimary}/${d.simBackup || '—'}`
    );

    res.json({ ok: true, updatedAt: nowIso });
  })
);

app.post(
  '/api/router/rotate-key',
  requireRole(['ADMIN']),
  asyncRoute(async (req: AuthedRequest, res: Response) => {
    const boilerId = String(req.body?.boilerId || 'b-lh01');
    await loadOrDefaultRouterConfig(boilerId);

    const { rawKey, keyHash, keyPrefix } = generateIngestApiKey();
    const nowIso = new Date().toISOString();
    const db = getDb();
    await db.execute({
      sql: `UPDATE router_configs
            SET api_key_hash = ?, api_key_prefix = ?, api_key_updated_at = ?, updated_at = ?, updated_by = ?
            WHERE boiler_id = ?`,
      args: [keyHash, keyPrefix, nowIso, nowIso, req.user!.fullName, boilerId],
    });

    await writeAudit(
      req.user!.fullName,
      req.user!.role,
      'ROTATE_INGEST_KEY',
      boilerId,
      `Tạo mới khóa API kết nối Router (${keyPrefix})`
    );

    // Return plaintext key strictly once upon generation
    res.json({
      ok: true,
      apiKey: rawKey,
      apiKeyPrefix: keyPrefix,
      updatedAt: nowIso,
    });
  })
);

app.post(
  '/api/router/test-ingest',
  requireRole(['ADMIN', 'OPERATOR']),
  asyncRoute(async (req: AuthedRequest, res: Response) => {
    const parsed = z
      .object({
        boilerId: z.string().min(1).max(40).default('b-lh01'),
        dryRun: z.boolean().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Tham số kiểm tra không hợp lệ.' });
      return;
    }

    const startMs = Date.now();
    const db = getDb();
    const config = await loadOrDefaultRouterConfig(parsed.data.boilerId);
    const boilerRes = await db.execute({
      sql: 'SELECT id, code FROM boilers WHERE id = ? LIMIT 1',
      args: [parsed.data.boilerId],
    });
    if (boilerRes.rows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy mã lò hơi.' });
      return;
    }

    const envKeyActive = Boolean(process.env.INGEST_API_KEY?.trim());
    const keyActive = envKeyActive || config.apiKeyConfigured;
    const nowIso = new Date().toISOString();

    if (!parsed.data.dryRun) {
      // Push one realistic test sample through the exact telemetry/alert pipeline
      const sample = {
        boilerId: parsed.data.boilerId,
        o2Pct: 3.35,
        coPpm: 26.4,
        noxPpm: 52.8,
        so2Ppm: 4.1,
        flueTempC: 161.2,
        efficiencyPct: 92.5,
        loadPct: 72.0,
        fuelServoPct: 66.2,
        airServoPct: 69.5,
      };
      await db.execute({
        sql: `INSERT OR IGNORE INTO telemetry (boiler_id, ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          sample.boilerId, nowIso, sample.o2Pct, sample.coPpm, sample.noxPpm,
          sample.so2Ppm, sample.flueTempC, sample.efficiencyPct, sample.loadPct,
          sample.fuelServoPct, sample.airServoPct,
        ],
      });
      await db.execute({
        sql: `INSERT INTO collector_status (boiler_id, last_ingest_at, last_batch_size, buffered_replayed, router_rsrp_dbm, active_sim, dti_latency_ms, firmware_version)
              VALUES (?, ?, 1, 0, -76, ?, 17, 'web-test-tool')
              ON CONFLICT(boiler_id) DO UPDATE SET
                last_ingest_at = excluded.last_ingest_at,
                last_batch_size = 1,
                router_rsrp_dbm = -76,
                dti_latency_ms = 17,
                firmware_version = 'web-test-tool'`,
        args: [sample.boilerId, nowIso, config.simPrimary || 'SIM1'],
      });
      await db.execute({
        sql: `UPDATE boilers SET online = 1, dti_connected = 1, router_5g_connected = 1, last_updated_at = ? WHERE id = ?`,
        args: [nowIso, sample.boilerId],
      });
      await db.execute({
        sql: `UPDATE devices SET last_seen_at = ?, status = 'ONLINE' WHERE boiler_id = ?`,
        args: [nowIso, sample.boilerId],
      });
      await closeRecoveredAlerts(sample.boilerId, 'DTI_DISCONNECT', 'DTI / 5G', nowIso);
      await writeAudit(req.user!.fullName, req.user!.role, 'TEST_ROUTER_INGEST', sample.boilerId, 'Gửi 1 mẫu kiểm tra đường truyền Router → Turso');
    }

    const latencyMs = Date.now() - startMs;
    res.json({
      ok: true,
      dryRun: parsed.data.dryRun,
      latencyMs,
      dbReady: true,
      keyActive,
      keySource: config.apiKeyConfigured ? 'DB_KEY' : envKeyActive ? 'ENV_KEY' : 'NONE',
      checkedAt: nowIso,
      message: parsed.data.dryRun
        ? keyActive
          ? 'Đường truyền API Ingest & database sẵn sàng nhận gói tin từ GL.iNet GL-X3000.'
          : 'Database sẵn sàng, nhưng bạn cần tạo khóa API (hoặc đặt biến INGEST_API_KEY) trước khi nối Router thật.'
        : 'Đã ghi nhận 1 mẫu thử vào database và cập nhật trạng thái Router sang Online.',
    });
  })
);

app.post(
  '/api/router/probe-url',
  requireRole(['ADMIN', 'OPERATOR']),
  asyncRoute(async (req: AuthedRequest, res: Response) => {
    const parsed = z.object({ url: z.string().min(5).max(300) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Vui lòng nhập URL kiểm tra hợp lệ.' });
      return;
    }

    const check = await validateWebhookUrl(parsed.data.url.trim());
    if (!check.ok || !check.url) {
      res.status(400).json({ error: check.error || 'URL không được phép kiểm tra.' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const startMs = Date.now();
    try {
      const response = await fetch(check.url.toString(), {
        method: 'GET',
        signal: controller.signal,
      });
      const latencyMs = Date.now() - startMs;
      res.json({
        ok: response.ok,
        status: response.status,
        latencyMs,
        message: response.ok
          ? `Kết nối thành công tới gateway (HTTP ${response.status} · ${latencyMs} ms).`
          : `Gateway phản hồi HTTP ${response.status} (${latencyMs} ms).`,
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Hết thời gian chờ phản hồi (5 giây).'
          : 'Không thể kết nối tới URL gateway.';
      res.status(502).json({ ok: false, error: msg });
    } finally {
      clearTimeout(timeout);
    }
  })
);

app.get(
  '/api/router/collector-script',
  asyncRoute(async (req: Request, res: Response) => {
    const boilerId = String(req.query.boilerId || 'b-lh01');
    const config = await loadOrDefaultRouterConfig(boilerId);
    const baseUrl = getEffectiveBaseUrl(req);
    const effectiveIngestUrl = config.ingestUrlOverride.trim() || `${baseUrl}/api/ingest`;
    const script = buildCollectorScript(config, effectiveIngestUrl);

    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="glx3000-collector.mjs"');
    res.send(script);
  })
);

app.post(
  '/api/ingest',
  asyncRoute(async (req: Request, res: Response) => {
    if (!(await verifyIngestKey(req, res))) return;

    const parsed = telemetryIngestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Payload dữ liệu thiết bị không hợp lệ.' });
      return;
    }

    const d = parsed.data;
    const db = getDb();
    const boilerCheck = await db.execute({ sql: 'SELECT id FROM boilers WHERE id = ? LIMIT 1', args: [d.boilerId] });
    if (boilerCheck.rows.length === 0) {
      res.status(404).json({ error: 'Không tìm thấy mã lò hơi.' });
      return;
    }

    const ts = parseIsoOrFallback(d.ts, new Date().toISOString());
    const insertRes = await db.execute({
      sql: `INSERT OR IGNORE INTO telemetry (boiler_id, ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [d.boilerId, ts, d.o2Pct, d.coPpm, d.noxPpm, d.so2Ppm, d.flueTempC, d.efficiencyPct, d.loadPct, d.fuelServoPct, d.airServoPct],
    });
    const duplicate = Number(insertRes.rowsAffected ?? 0) === 0;

    const firingStatus = d.lockout ? 'LOCKOUT' : d.firingStatus ?? (d.loadPct > 1 ? 'FIRING' : 'STANDBY');
    await db.execute({
      sql: `UPDATE boilers
            SET online = 1, dti_connected = 1, router_5g_connected = 1,
                firing_status = ?, burner_load_pct = ?, fuel_servo_pct = ?, air_servo_pct = ?,
                error_code = COALESCE(?, error_code), lockout_status = ?,
                lockout_reason = COALESCE(?, lockout_reason), last_updated_at = ?
            WHERE id = ?`,
      args: [
        firingStatus,
        d.loadPct,
        d.fuelServoPct,
        d.airServoPct,
        d.errorCode ?? null,
        d.lockout ? 1 : 0,
        d.lockout ? d.lockoutReason ?? '' : '',
        ts,
        d.boilerId,
      ],
    });

    // Update collector heartbeat & GL-X3000 / DTI telemetry status
    await db.execute({
      sql: `INSERT INTO collector_status (boiler_id, last_ingest_at, last_batch_size, buffered_replayed, router_rsrp_dbm, active_sim, dti_latency_ms, firmware_version)
            VALUES (?, ?, 1, 0, ?, ?, ?, ?)
            ON CONFLICT(boiler_id) DO UPDATE SET
              last_ingest_at = excluded.last_ingest_at,
              last_batch_size = 1,
              router_rsrp_dbm = COALESCE(excluded.router_rsrp_dbm, collector_status.router_rsrp_dbm),
              active_sim = COALESCE(NULLIF(excluded.active_sim, ''), collector_status.active_sim),
              dti_latency_ms = COALESCE(excluded.dti_latency_ms, collector_status.dti_latency_ms),
              firmware_version = COALESCE(NULLIF(excluded.firmware_version, ''), collector_status.firmware_version)`,
      args: [d.boilerId, ts, d.routerRsrpDbm ?? null, d.activeSim ?? 'SIM1', d.dtiLatencyMs ?? null, d.firmwareVersion ?? ''],
    });

    await db.execute({
      sql: `UPDATE devices SET last_seen_at = ?, status = 'ONLINE' WHERE boiler_id = ?`,
      args: [ts, d.boilerId],
    });
    if (d.routerRsrpDbm !== undefined) {
      const quality = d.routerRsrpDbm >= -85 ? 'Rất tốt' : d.routerRsrpDbm >= -98 ? 'Khá' : 'Yếu';
      await db.execute({
        sql: `UPDATE devices SET rssi_dbm = ?, signal_label = ? WHERE boiler_id = ? AND role = 'ROUTER'`,
        args: [d.routerRsrpDbm, `RSRP ${d.routerRsrpDbm} dBm · ${quality}`, d.boilerId],
      });
    }
    if (d.dtiLatencyMs !== undefined) {
      await db.execute({
        sql: `UPDATE devices SET signal_label = ? WHERE boiler_id = ? AND role = 'DTI'`,
        args: [`Độ trễ ${Math.round(d.dtiLatencyMs)} ms`, d.boilerId],
      });
    }

    // Auto-recover disconnect alerts upon fresh ingest & evaluate threshold alerts
    await closeRecoveredAlerts(d.boilerId, 'DTI_DISCONNECT', 'DTI / 5G', ts);
    await closeRecoveredAlerts(d.boilerId, 'ROUTER_5G_LOSS', 'GL-X3000 5G', ts);

    const alertOutcome = await processTelemetryAlerts({
      boilerId: d.boilerId,
      reading: {
        o2Pct: d.o2Pct,
        coPpm: d.coPpm,
        noxPpm: d.noxPpm,
        so2Ppm: d.so2Ppm,
        flueTempC: d.flueTempC,
        lockout: d.lockout ?? false,
        lockoutReason: d.lockoutReason,
        errorCode: d.errorCode,
      },
      nowIso: ts,
    });

    res.status(202).json({
      ok: true,
      ts,
      duplicate,
      alertsTriggered: alertOutcome.alertsTriggered,
      alertsClosed: alertOutcome.alertsClosed,
    });
  })
);

app.post(
  '/api/ingest/batch',
  asyncRoute(async (req: Request, res: Response) => {
    if (!(await verifyIngestKey(req, res))) return;

    const parsed = z
      .object({
        records: z.array(telemetryIngestSchema).min(1).max(500),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Danh sách bản ghi batch không hợp lệ (1–500 bản ghi).' });
      return;
    }

    const db = getDb();
    const uniqueBoilerIds = Array.from(new Set(parsed.data.records.map((r) => r.boilerId)));
    const placeholders = uniqueBoilerIds.map(() => '?').join(',');
    const foundRes = await db.execute({
      sql: `SELECT id FROM boilers WHERE id IN (${placeholders})`,
      args: uniqueBoilerIds,
    });
    const foundSet = new Set(foundRes.rows.map((r) => String(r.id)));
    const missing = uniqueBoilerIds.filter((id) => !foundSet.has(id));
    if (missing.length > 0) {
      res.status(404).json({ error: `Không tìm thấy mã lò hơi: ${missing.join(', ')}.` });
      return;
    }

    const sorted = [...parsed.data.records].sort(
      (a, b) => Date.parse(a.ts || '') - Date.parse(b.ts || '')
    );

    const stmts = sorted.map((d) => ({
      sql: `INSERT OR IGNORE INTO telemetry (boiler_id, ts, o2_pct, co_ppm, nox_ppm, so2_ppm, flue_temp_c, efficiency_pct, load_pct, fuel_servo_pct, air_servo_pct)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        d.boilerId,
        parseIsoOrFallback(d.ts, new Date().toISOString()),
        d.o2Pct,
        d.coPpm,
        d.noxPpm,
        d.so2Ppm,
        d.flueTempC,
        d.efficiencyPct,
        d.loadPct,
        d.fuelServoPct,
        d.airServoPct,
      ],
    }));

    const batchResults = await db.batch(stmts, 'write');
    const insertedCount = batchResults.reduce((acc, r) => acc + Number(r.rowsAffected ?? 0), 0);
    const duplicateCount = sorted.length - insertedCount;

    const latest = sorted[sorted.length - 1];
    const latestTs = parseIsoOrFallback(latest.ts, new Date().toISOString());
    const firingStatus = latest.lockout ? 'LOCKOUT' : latest.firingStatus ?? (latest.loadPct > 1 ? 'FIRING' : 'STANDBY');

    await db.execute({
      sql: `UPDATE boilers
            SET online = 1, dti_connected = 1, router_5g_connected = 1,
                firing_status = ?, burner_load_pct = ?, fuel_servo_pct = ?, air_servo_pct = ?,
                error_code = COALESCE(?, error_code), lockout_status = ?, last_updated_at = ?
            WHERE id = ?`,
      args: [
        firingStatus,
        latest.loadPct,
        latest.fuelServoPct,
        latest.airServoPct,
        latest.errorCode ?? null,
        latest.lockout ? 1 : 0,
        latestTs,
        latest.boilerId,
      ],
    });

    await db.execute({
      sql: `INSERT INTO collector_status (boiler_id, last_ingest_at, last_batch_size, buffered_replayed, router_rsrp_dbm, active_sim, dti_latency_ms, firmware_version)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(boiler_id) DO UPDATE SET
              last_ingest_at = excluded.last_ingest_at,
              last_batch_size = excluded.last_batch_size,
              buffered_replayed = collector_status.buffered_replayed + excluded.buffered_replayed,
              router_rsrp_dbm = COALESCE(excluded.router_rsrp_dbm, collector_status.router_rsrp_dbm),
              active_sim = COALESCE(NULLIF(excluded.active_sim, ''), collector_status.active_sim),
              dti_latency_ms = COALESCE(excluded.dti_latency_ms, collector_status.dti_latency_ms)`,
      args: [
        latest.boilerId,
        latestTs,
        sorted.length,
        insertedCount,
        latest.routerRsrpDbm ?? null,
        latest.activeSim ?? 'SIM1',
        latest.dtiLatencyMs ?? null,
        latest.firmwareVersion ?? '',
      ],
    });

    await db.execute({
      sql: `UPDATE devices SET last_seen_at = ?, status = 'ONLINE' WHERE boiler_id = ?`,
      args: [latestTs, latest.boilerId],
    });

    await closeRecoveredAlerts(latest.boilerId, 'DTI_DISCONNECT', 'DTI / 5G', latestTs);
    const alertOutcome = await processTelemetryAlerts({
      boilerId: latest.boilerId,
      reading: {
        o2Pct: latest.o2Pct,
        coPpm: latest.coPpm,
        noxPpm: latest.noxPpm,
        so2Ppm: latest.so2Ppm,
        flueTempC: latest.flueTempC,
        lockout: latest.lockout ?? false,
        lockoutReason: latest.lockoutReason,
        errorCode: latest.errorCode,
      },
      nowIso: latestTs,
    });

    res.status(202).json({
      ok: true,
      receivedCount: sorted.length,
      insertedCount,
      duplicateCount,
      latestTs,
      alertsTriggered: alertOutcome.alertsTriggered,
    });
  })
);

// Centralized error handler (avoids leaking internal stack traces)
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Dữ liệu JSON gửi lên không hợp lệ.' });
    return;
  }
  console.error('Unhandled API error:', err instanceof Error ? err.message : err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Đã xảy ra lỗi máy chủ nội bộ. Vui lòng thử lại sau.' });
});

async function startServer(): Promise<void> {
  await initDatabase();
  startWatchdog();
  startMaintenanceScheduler();
  if (process.env.ENABLE_SIMULATOR !== 'false') {
    startTelemetrySimulator();
  }

  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Autoflame Emissions Monitor running on http://localhost:${port} (${getDbMode()})`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    stopTelemetrySimulator();
    stopWatchdog();
    stopMaintenanceScheduler();
    server.close(() => {
      void closeDb().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void startServer();
