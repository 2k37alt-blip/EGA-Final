import { getDb } from './db';
import {
  evaluateTelemetryAlerts,
  type TelemetryRuleInput,
  type ThresholdRuleInput,
} from './alertRules';
import { sendWebhookNotification } from './webhook';
import type { AlertSeverity, AlertType } from '../src/lib/types';

// 15-minute cooldown prevents flooding Telegram/Zalo/Email on repeated alerts
const WEBHOOK_COOLDOWN_MS = 15 * 60_000;

async function dispatchWebhooksForAlert(params: {
  alertId: number;
  boilerCode: string;
  severity: AlertSeverity;
  parameter: string;
  message: string;
  valueText: string;
}): Promise<void> {
  const db = getDb();
  const whRes = await db.execute(
    `SELECT id, channel, name, endpoint_url, recipient
     FROM webhook_configs
     WHERE enabled = 1 AND endpoint_url != ''`
  );
  if (whRes.rows.length === 0) return;

  const nowMs = Date.now();
  const cutoffIso = new Date(nowMs - WEBHOOK_COOLDOWN_MS).toISOString();
  const severityLabel = params.severity === 'CRITICAL' ? 'NGHIÊM TRỌNG' : params.severity === 'WARNING' ? 'CẢNH BÁO' : 'THÔNG TIN';

  for (const wh of whRes.rows) {
    const webhookId = String(wh.id);
    const channel = String(wh.channel) as 'EMAIL' | 'TELEGRAM' | 'ZALO_OA';
    const endpointUrl = String(wh.endpoint_url).trim();
    const recipient = String(wh.recipient).trim();

    // Respect per-alert, per-webhook cooldown
    const recentRes = await db.execute({
      sql: `SELECT id FROM alert_deliveries
            WHERE alert_id = ? AND webhook_id = ? AND sent_at >= ?
            LIMIT 1`,
      args: [params.alertId, webhookId, cutoffIso],
    });
    if (recentRes.rows.length > 0) continue;

    const result = await sendWebhookNotification({
      channel,
      endpointUrl,
      recipient,
      subject: `[${severityLabel}] ${params.boilerCode} · ${params.parameter}`,
      message: `${params.message}\nGiá trị: ${params.valueText}\nThời điểm: ${new Date(nowMs).toLocaleString('vi-VN')}`,
    });

    await db.execute({
      sql: `INSERT INTO alert_deliveries (alert_id, webhook_id, channel, status, http_status, error_message, sent_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        params.alertId,
        webhookId,
        channel,
        result.ok ? 'SENT' : 'FAILED',
        result.status ?? null,
        result.error ?? '',
        new Date().toISOString(),
      ],
    });
  }
}

export async function raiseOrUpdateAlert(params: {
  boilerId: string;
  boilerCode: string;
  type: AlertType;
  severity: AlertSeverity;
  parameter: string;
  message: string;
  valueText: string;
  nowIso?: string;
}): Promise<{ alertId: number; created: boolean; upgraded: boolean }> {
  const db = getDb();
  const nowIso = params.nowIso || new Date().toISOString();

  const existingRes = await db.execute({
    sql: `SELECT id, severity, status FROM alerts
          WHERE boiler_id = ? AND type = ? AND parameter = ? AND status IN ('OPEN', 'ACKNOWLEDGED')
          ORDER BY created_at DESC LIMIT 1`,
    args: [params.boilerId, params.type, params.parameter],
  });

  if (existingRes.rows.length > 0) {
    const row = existingRes.rows[0];
    const alertId = Number(row.id);
    const prevSeverity = String(row.severity) as AlertSeverity;
    const upgraded = prevSeverity !== 'CRITICAL' && params.severity === 'CRITICAL';

    await db.execute({
      sql: `UPDATE alerts
            SET value_text = ?, message = ?, severity = ?, status = CASE WHEN ? THEN 'OPEN' ELSE status END
            WHERE id = ?`,
      args: [params.valueText, params.message, upgraded ? 'CRITICAL' : prevSeverity, upgraded ? 1 : 0, alertId],
    });

    if (upgraded) {
      void dispatchWebhooksForAlert({
        alertId,
        boilerCode: params.boilerCode,
        severity: 'CRITICAL',
        parameter: params.parameter,
        message: params.message,
        valueText: params.valueText,
      }).catch((err) => {
        console.error('Webhook dispatch error:', err instanceof Error ? err.message : err);
      });
    }

    return { alertId, created: false, upgraded };
  }

  const insertRes = await db.execute({
    sql: `INSERT INTO alerts (boiler_id, type, severity, parameter, message, value_text, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
    args: [params.boilerId, params.type, params.severity, params.parameter, params.message, params.valueText, nowIso],
  });

  const alertId = Number(insertRes.lastInsertRowid ?? 0);
  if (alertId > 0) {
    void dispatchWebhooksForAlert({
      alertId,
      boilerCode: params.boilerCode,
      severity: params.severity,
      parameter: params.parameter,
      message: params.message,
      valueText: params.valueText,
    }).catch((err) => {
      console.error('Webhook dispatch error:', err instanceof Error ? err.message : err);
    });
  }

  return { alertId, created: true, upgraded: false };
}

export async function closeRecoveredAlerts(
  boilerId: string,
  type: AlertType,
  parameter: string,
  nowIso?: string
): Promise<number> {
  const db = getDb();
  const ts = nowIso || new Date().toISOString();
  const res = await db.execute({
    sql: `UPDATE alerts
          SET status = 'CLOSED', closed_at = ?
          WHERE boiler_id = ? AND type = ? AND parameter = ? AND status = 'OPEN'`,
    args: [ts, boilerId, type, parameter],
  });
  return Number(res.rowsAffected ?? 0);
}

/**
 * Evaluate a single incoming telemetry reading against stored boiler thresholds,
 * create/upgrade active alerts, auto-close recovered OPEN alerts, and trigger webhooks.
 */
export async function processTelemetryAlerts(params: {
  boilerId: string;
  reading: TelemetryRuleInput;
  nowIso?: string;
}): Promise<{ alertsTriggered: number; alertsClosed: number }> {
  const db = getDb();
  const [thRes, boilerRes, coRes] = await Promise.all([
    db.execute({ sql: 'SELECT * FROM thresholds WHERE boiler_id = ? LIMIT 1', args: [params.boilerId] }),
    db.execute({ sql: 'SELECT code FROM boilers WHERE id = ? LIMIT 1', args: [params.boilerId] }),
    db.execute({
      sql: 'SELECT co_ppm FROM telemetry WHERE boiler_id = ? ORDER BY ts DESC LIMIT 8',
      args: [params.boilerId],
    }),
  ]);

  const thRow = thRes.rows[0];
  if (!thRow) return { alertsTriggered: 0, alertsClosed: 0 };

  const threshold: ThresholdRuleInput = {
    o2Min: Number(thRow.o2_min),
    o2Max: Number(thRow.o2_max),
    coWarn: Number(thRow.co_warn),
    coCrit: Number(thRow.co_crit),
    noxWarn: Number(thRow.nox_warn),
    noxCrit: Number(thRow.nox_crit),
    so2Warn: Number(thRow.so2_warn),
    so2Crit: Number(thRow.so2_crit),
    tempWarn: Number(thRow.temp_warn),
    tempCrit: Number(thRow.temp_crit),
    staleTimeoutSec: Number(thRow.stale_timeout_sec),
    flatlineMinutes: Number(thRow.flatline_minutes),
  };

  const boilerCode = boilerRes.rows[0] ? String(boilerRes.rows[0].code) : params.boilerId;
  const recentCo = coRes.rows.map((r) => Number(r.co_ppm)).reverse();

  const evaluation = evaluateTelemetryAlerts(params.reading, threshold, recentCo);
  let alertsTriggered = 0;
  let alertsClosed = 0;

  for (const item of evaluation.triggered) {
    const out = await raiseOrUpdateAlert({
      boilerId: params.boilerId,
      boilerCode,
      type: item.type,
      severity: item.severity,
      parameter: item.parameter,
      message: item.message,
      valueText: item.valueText,
      nowIso: params.nowIso,
    });
    if (out.created || out.upgraded) alertsTriggered += 1;
  }

  for (const key of evaluation.recoverKeys) {
    alertsClosed += await closeRecoveredAlerts(params.boilerId, key.type, key.parameter, params.nowIso);
  }

  return { alertsTriggered, alertsClosed };
}
