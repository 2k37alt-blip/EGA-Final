import crypto from 'node:crypto';

export interface RouterConfigData {
  boilerId: string;
  routerModel: string;
  routerVpnIp: string;
  routerLanIp: string;
  dtiIp: string;
  dtiPort: number;
  dtiUnitId: number;
  pollIntervalSec: number;
  batchSize: number;
  simPrimary: string;
  simBackup: string;
  autoFailover: boolean;
  ingestUrlOverride: string;
}

export function generateIngestApiKey(): {
  rawKey: string;
  keyHash: string;
  keyPrefix: string;
} {
  const randomPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `afl_${randomPart}`;
  const keyHash = hashApiKey(rawKey);
  const keyPrefix = `${rawKey.slice(0, 10)}...${rawKey.slice(-4)}`;
  return { rawKey, keyHash, keyPrefix };
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function verifyKeyHashTimingSafe(presentedKey: string, storedHashHex: string): boolean {
  if (!presentedKey || !storedHashHex || storedHashHex.length !== 64) return false;
  const presentedHash = Buffer.from(hashApiKey(presentedKey), 'hex');
  const storedHash = Buffer.from(storedHashHex, 'hex');
  if (presentedHash.length !== storedHash.length) return false;
  return crypto.timingSafeEqual(presentedHash, storedHash);
}

export function verifyEnvKeyTimingSafe(presentedKey: string, envKey: string): boolean {
  if (!presentedKey || !envKey) return false;
  const a = Buffer.from(presentedKey);
  const b = Buffer.from(envKey);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isValidHostOrIp(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 120) return false;
  // IPv4 check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trimmed);
  if (ipv4Match) {
    return ipv4Match.slice(1).every((oct) => {
      const n = Number(oct);
      return n >= 0 && n <= 255;
    });
  }
  // Hostname / DNS check
  return /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(
    trimmed
  );
}

export function sanitizeHeaderString(value: string): string {
  return value.replace(/[\r\n"\\]/g, '').trim();
}

export function buildRouterEnvSnippet(cfg: RouterConfigData, effectiveIngestUrl: string): string {
  const batchUrl = effectiveIngestUrl.endsWith('/api/ingest')
    ? `${effectiveIngestUrl}/batch`
    : `${effectiveIngestUrl.replace(/\/+$/, '')}/api/ingest/batch`;
  return [
    `# Cấu hình Collector cho ${cfg.routerModel} → Autoflame Render/Turso`,
    `BOILER_ID=${cfg.boilerId}`,
    `INGEST_URL=${effectiveIngestUrl}`,
    `INGEST_BATCH_URL=${batchUrl}`,
    `INGEST_API_KEY=<DAN_KHOA_API_VAO_DAY>`,
    `DTI_HOST=${cfg.dtiIp}`,
    `DTI_PORT=${cfg.dtiPort}`,
    `DTI_UNIT_ID=${cfg.dtiUnitId}`,
    `POLL_INTERVAL_SEC=${cfg.pollIntervalSec}`,
    `MAX_BATCH_SIZE=${cfg.batchSize}`,
    `SIM_PRIMARY=${cfg.simPrimary}`,
    `SIM_BACKUP=${cfg.simBackup}`,
    `QUEUE_FILE=/tmp/autoflame-queue.jsonl`,
  ].join('\n');
}

export function buildCollectorScript(cfg: RouterConfigData, effectiveIngestUrl: string): string {
  const batchUrl = effectiveIngestUrl.endsWith('/api/ingest')
    ? `${effectiveIngestUrl}/batch`
    : `${effectiveIngestUrl.replace(/\/+$/, '')}/api/ingest/batch`;

  return `#!/usr/bin/env node
/**
 * Autoflame DTI / EGA EVO Edge Collector cho ${cfg.routerModel}
 * Tự động đọc dữ liệu Modbus TCP, lưu đệm offline khi mất 5G và đẩy lên Render + Turso.
 *
 * Chạy thử (không cần cắm DTI):
 *   INGEST_API_KEY="<KHOA_CUA_BAN>" node glx3000-collector.mjs --mock
 *
 * Chạy thực tế:
 *   INGEST_API_KEY="<KHOA_CUA_BAN>" node glx3000-collector.mjs
 */
import fs from 'node:fs';
import net from 'node:net';

const CONFIG = {
  boilerId: process.env.BOILER_ID || '${sanitizeHeaderString(cfg.boilerId)}',
  ingestUrl: process.env.INGEST_URL || '${sanitizeHeaderString(effectiveIngestUrl)}',
  batchUrl: process.env.INGEST_BATCH_URL || '${sanitizeHeaderString(batchUrl)}',
  apiKey: (process.env.INGEST_API_KEY || '').trim(),
  dtiHost: process.env.DTI_HOST || '${sanitizeHeaderString(cfg.dtiIp)}',
  dtiPort: Number(process.env.DTI_PORT || ${Number(cfg.dtiPort) || 502}),
  dtiUnitId: Number(process.env.DTI_UNIT_ID || ${Number(cfg.dtiUnitId) || 1}),
  pollIntervalSec: Math.max(5, Number(process.env.POLL_INTERVAL_SEC || ${Number(cfg.pollIntervalSec) || 10})),
  maxBatchSize: Math.min(500, Math.max(1, Number(process.env.MAX_BATCH_SIZE || ${Number(cfg.batchSize) || 60}))),
  queueFile: process.env.QUEUE_FILE || '/tmp/autoflame-queue.jsonl',
  mockMode: process.argv.includes('--mock'),
};

if (!CONFIG.apiKey) {
  console.error('Thiếu biến môi trường INGEST_API_KEY. Thoát.');
  process.exit(1);
}

// Modbus TCP FC03 reader (đọc Holding Registers từ Autoflame DTI)
function readHoldingRegisters(host, port, unitId, startAddr, count, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const txId = Math.floor(Math.random() * 0xffff);
    const frame = Buffer.alloc(12);
    frame.writeUInt16BE(txId, 0);
    frame.writeUInt16BE(0, 2); // Protocol ID
    frame.writeUInt16BE(6, 4); // Length
    frame.writeUInt8(unitId, 6);
    frame.writeUInt8(3, 7); // Function Code 03: Read Holding Registers
    frame.writeUInt16BE(startAddr, 8);
    frame.writeUInt16BE(count, 10);

    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('Modbus TCP timeout'));
    }, timeoutMs);

    const startMs = Date.now();
    socket.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    socket.on('data', (buf) => {
      clearTimeout(timer);
      socket.destroy();
      if (buf.length < 9 + count * 2) {
        reject(new Error('Phản hồi Modbus không đủ byte'));
        return;
      }
      const regs = [];
      for (let i = 0; i < count; i++) {
        regs.push(buf.readUInt16BE(9 + i * 2));
      }
      resolve({ regs, latencyMs: Date.now() - startMs });
    });
    socket.connect(port, host, () => socket.write(frame));
  });
}

function appendQueue(record) {
  fs.appendFileSync(CONFIG.queueFile, JSON.stringify(record) + '\\n', 'utf8');
}

function readQueue() {
  if (!fs.existsSync(CONFIG.queueFile)) return [];
  const raw = fs.readFileSync(CONFIG.queueFile, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\\n').map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function writeQueue(records) {
  if (records.length === 0) {
    if (fs.existsSync(CONFIG.queueFile)) fs.unlinkSync(CONFIG.queueFile);
    return;
  }
  const keep = records.slice(-5000);
  fs.writeFileSync(CONFIG.queueFile, keep.map((r) => JSON.stringify(r)).join('\\n') + '\\n', 'utf8');
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + CONFIG.apiKey,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 120));
  }
  return res.json();
}

async function flushQueue() {
  const queued = readQueue();
  if (queued.length === 0) return;
  const chunk = queued.slice(0, CONFIG.maxBatchSize);
  await postJson(CONFIG.batchUrl, { records: chunk });
  writeQueue(queued.slice(chunk.length));
  console.log('[QUEUE] Đã đồng bộ lại ' + chunk.length + ' bản ghi từ bộ đệm offline.');
}

async function sampleOnce() {
  const ts = new Date().toISOString();
  if (CONFIG.mockMode) {
    return {
      boilerId: CONFIG.boilerId,
      ts,
      o2Pct: Number((3.2 + Math.random() * 0.6).toFixed(2)),
      coPpm: Number((22 + Math.random() * 14).toFixed(1)),
      noxPpm: Number((48 + Math.random() * 12).toFixed(1)),
      so2Ppm: Number((3 + Math.random() * 4).toFixed(1)),
      flueTempC: Number((158 + Math.random() * 8).toFixed(1)),
      efficiencyPct: Number((92.0 + Math.random() * 0.8).toFixed(2)),
      loadPct: Number((68 + Math.random() * 12).toFixed(1)),
      fuelServoPct: Number((62 + Math.random() * 10).toFixed(1)),
      airServoPct: Number((65 + Math.random() * 10).toFixed(1)),
      errorCode: '00',
      lockout: false,
      dtiLatencyMs: 18,
      activeSim: 'SIM1',
      firmwareVersion: 'collector-1.0',
    };
  }

  // CHÚ Ý: Chỉnh lại địa chỉ thanh ghi startAddr / hệ số scale theo tài liệu DTI Mk8 thực tế tại nhà máy
  const { regs, latencyMs } = await readHoldingRegisters(
    CONFIG.dtiHost,
    CONFIG.dtiPort,
    CONFIG.dtiUnitId,
    0,
    10
  );
  return {
    boilerId: CONFIG.boilerId,
    ts,
    o2Pct: regs[0] / 100,
    coPpm: regs[1],
    noxPpm: regs[2],
    so2Ppm: regs[3],
    flueTempC: regs[4] / 10,
    efficiencyPct: regs[5] / 10,
    loadPct: regs[6] / 10,
    fuelServoPct: regs[7] / 10,
    airServoPct: regs[8] / 10,
    errorCode: String(regs[9] || 0).padStart(2, '0'),
    lockout: regs[9] > 0,
    dtiLatencyMs: latencyMs,
    activeSim: process.env.ACTIVE_SIM || 'SIM1',
    firmwareVersion: 'collector-1.0',
  };
}

async function tick() {
  let record;
  try {
    record = await sampleOnce();
  } catch (err) {
    console.error('[DTI] Lỗi đọc dữ liệu:', err.message);
    return;
  }

  try {
    await flushQueue();
    const out = await postJson(CONFIG.ingestUrl, record);
    console.log('[OK] Đã gửi ' + record.ts + ' (alerts=' + (out.alertsTriggered ?? 0) + ')');
  } catch (err) {
    appendQueue(record);
    console.warn('[OFFLINE] Mất kết nối cloud (' + err.message + '), đã lưu đệm cục bộ.');
  }
}

console.log('Bắt đầu Collector cho ' + CONFIG.boilerId + ' -> ' + CONFIG.ingestUrl + (CONFIG.mockMode ? ' [MOCK]' : ''));
void tick();
setInterval(() => {
  void tick();
}, CONFIG.pollIntervalSec * 1000);
`;
}
