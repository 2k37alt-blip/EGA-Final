import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.replace('::ffff:', ''));
    }
  }
  return false;
}

export async function validateWebhookUrl(rawUrl: string): Promise<{ ok: boolean; error?: string; url?: URL }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'Địa chỉ webhook không hợp lệ.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Webhook chỉ hỗ trợ giao thức http:// hoặc https://.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: 'Không cho phép gọi tới địa chỉ nội bộ (localhost/private).' };
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      return { ok: false, error: 'Không cho phép địa chỉ IP nội bộ hoặc link-local.' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        return { ok: false, error: 'Tên miền webhook phân giải về địa chỉ IP nội bộ.' };
      }
    }
  } catch {
    return { ok: false, error: 'Không thể phân giải DNS cho tên miền webhook.' };
  }

  return { ok: true, url: parsed };
}

export async function sendWebhookNotification(params: {
  channel: 'EMAIL' | 'TELEGRAM' | 'ZALO_OA';
  endpointUrl: string;
  recipient: string;
  subject: string;
  message: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  const check = await validateWebhookUrl(params.endpointUrl);
  if (!check.ok || !check.url) {
    return { ok: false, error: check.error };
  }

  const payload =
    params.channel === 'TELEGRAM'
      ? { chat_id: params.recipient, text: `[Autoflame Khí thải]\n${params.subject}\n${params.message}` }
      : params.channel === 'ZALO_OA'
      ? { recipient: { user_id: params.recipient }, message: { text: `${params.subject}: ${params.message}` } }
      : { to: params.recipient, subject: params.subject, text: params.message, source: 'autoflame-emissions' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(check.url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Máy chủ webhook phản hồi HTTP ${res.status}.` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    const msg = err instanceof Error && err.name === 'AbortError'
      ? 'Hết thời gian chờ phản hồi từ webhook (6 giây).'
      : 'Không thể kết nối tới địa chỉ webhook.';
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timeout);
  }
}
