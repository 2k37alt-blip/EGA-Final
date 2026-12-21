#!/usr/bin/env node
/**
 * Autoflame DTI / EGA EVO Edge Collector cho GL.iNet GL-X3000 5G
 * Đọc Modbus TCP từ DTI, lưu đệm JSONL cục bộ khi mất 5G, tự replay batch lên Render + Turso.
 *
 * Chạy thử (không cần cắm DTI):
 *   INGEST_URL="https://<app>.onrender.com/api/ingest" INGEST_API_KEY="<KHOA>" node collector/glx3000-collector.mjs --mock
 */
import fs from 'node:fs';
import net from 'node:net';

const CONFIG = {
  boilerId: process.env.BOILER_ID || 'b-lh01',
  ingestUrl: process.env.INGEST_URL || 'http://localhost:3000/api/ingest',
  batchUrl: process.env.INGEST_BATCH_URL || 'http://localhost:3000/api/ingest/batch',
  apiKey: (process.env.INGEST_API_KEY || '').trim(),
  dtiHost: process.env.DTI_HOST || '192.168.10.21',
  dtiPort: Number(process.env.DTI_PORT || 502),
  dtiUnitId: Number(process.env.DTI_UNIT_ID || 1),
  pollIntervalSec: Math.max(5, Number(process.env.POLL_INTERVAL_SEC || 10)),
  maxBatchSize: Math.min(500, Math.max(1, Number(process.env.MAX_BATCH_SIZE || 60))),
  queueFile: process.env.QUEUE_FILE || '/tmp/autoflame-queue.jsonl',
  mockMode: process.argv.includes('--mock'),
};

if (!CONFIG.apiKey) {
  console.error('Thiếu biến môi trường INGEST_API_KEY.');
  process.exit(1);
}

function readHoldingRegisters(host, port, unitId, startAddr, count, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const txId = Math.floor(Math.random() * 0xffff);
    const frame = Buffer.alloc(12);
    frame.writeUInt16BE(txId, 0);
    frame.writeUInt16BE(0, 2);
    frame.writeUInt16BE(6, 4);
    frame.writeUInt8(unitId, 6);
    frame.writeUInt8(3, 7);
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
        reject(new Error('Phản hồi Modbus không đủ dữ liệu'));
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
  fs.appendFileSync(CONFIG.queueFile, `${JSON.stringify(record)}\n`, 'utf8');
}

function readQueue() {
  if (!fs.existsSync(CONFIG.queueFile)) return [];
  const raw = fs.readFileSync(CONFIG.queueFile, 'utf8').trim();
  if (!raw) return [];
  return raw
    .split('\n')
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function writeQueue(records) {
  if (records.length === 0) {
    if (fs.existsSync(CONFIG.queueFile)) fs.unlinkSync(CONFIG.queueFile);
    return;
  }
  const keep = records.slice(-5000);
  fs.writeFileSync(CONFIG.queueFile, `${keep.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${CONFIG.apiKey}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
  }
  return res.json();
}

async function flushQueue() {
  const queued = readQueue();
  if (queued.length === 0) return;
  const chunk = queued.slice(0, CONFIG.maxBatchSize);
  await postJson(CONFIG.batchUrl, { records: chunk });
  writeQueue(queued.slice(chunk.length));
  console.log(`[QUEUE] Đã đồng bộ ${chunk.length} bản ghi từ bộ đệm offline.`);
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
    console.error('[DTI] Lỗi đọc Modbus:', err instanceof Error ? err.message : err);
    return;
  }

  try {
    await flushQueue();
    const out = await postJson(CONFIG.ingestUrl, record);
    console.log(`[OK] ${record.ts} -> alerts=${out.alertsTriggered ?? 0}`);
  } catch (err) {
    appendQueue(record);
    console.warn(`[OFFLINE] Mất kết nối cloud (${err instanceof Error ? err.message : err}), đã lưu đệm.`);
  }
}

console.log(`Autoflame Collector (${CONFIG.boilerId}) -> ${CONFIG.ingestUrl}${CONFIG.mockMode ? ' [MOCK]' : ''}`);
void tick();
setInterval(() => {
  void tick();
}, CONFIG.pollIntervalSec * 1000);
