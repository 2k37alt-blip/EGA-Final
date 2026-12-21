import { useEffect, useState } from 'react';
import { Check, Send, AlertTriangle, Radio, Save } from 'lucide-react';
import { apiFetch, formatDateTimeVN } from '../lib/api';
import type { AlertItem, BoilerSummary, BoilerThreshold, UserItem, WebhookConfig } from '../lib/types';

interface AlertsViewProps {
  boilers: BoilerSummary[];
  alerts: AlertItem[];
  webhooks: WebhookConfig[];
  currentUser: UserItem | null;
  token: string | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: (reason: string) => void;
}

const alertTypeLabel: Record<AlertItem['type'], string> = {
  EMISSION: 'Vượt ngưỡng khí thải',
  TEMPERATURE: 'Nhiệt độ khói',
  DTI_DISCONNECT: 'Mất kết nối DTI',
  ROUTER_5G_LOSS: 'Mất 5G GL-X3000',
  FLATLINE: 'Đứng yên bất thường',
  LOCKOUT: 'Lockout đầu đốt',
};

export function AlertsView({
  boilers,
  alerts,
  webhooks,
  currentUser,
  token,
  onRefresh,
  onRequireAuth,
}: AlertsViewProps) {
  const [tab, setTab] = useState<'open' | 'closed' | 'thresholds' | 'webhooks'>('open');
  const [ackTarget, setAckTarget] = useState<AlertItem | null>(null);
  const [handlerName, setHandlerName] = useState('');
  const [ackNote, setAckNote] = useState('');
  const [closeOnAck, setCloseOnAck] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Thresholds editor state
  const [thBoilerId, setThBoilerId] = useState(boilers[0]?.id ?? 'b-lh01');
  const [draftTh, setDraftTh] = useState<BoilerThreshold | null>(null);

  // Webhooks editor state
  const [draftWebhooks, setDraftWebhooks] = useState<WebhookConfig[]>(webhooks);

  useEffect(() => {
    const b = boilers.find((x) => x.id === thBoilerId) ?? boilers[0];
    if (b?.thresholds) {
      setDraftTh({ ...b.thresholds });
    }
  }, [thBoilerId, boilers]);

  useEffect(() => {
    setDraftWebhooks(webhooks);
  }, [webhooks]);

  useEffect(() => {
    if (currentUser?.fullName) setHandlerName(currentUser.fullName);
  }, [currentUser]);

  const openAlerts = alerts.filter((a) => a.status === 'OPEN' || a.status === 'ACKNOWLEDGED');
  const closedAlerts = alerts.filter((a) => a.status === 'CLOSED');

  const handleAckSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ackTarget) return;
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập tài khoản Vận hành hoặc Admin để xác nhận cảnh báo.');
      return;
    }
    setFeedback(null);
    try {
      await apiFetch(
        `/api/alerts/${ackTarget.id}/ack`,
        {
          method: 'POST',
          body: JSON.stringify({
            handlerName: handlerName.trim() || currentUser?.fullName,
            note: ackNote.trim(),
            close: closeOnAck,
          }),
        },
        token
      );
      setAckTarget(null);
      setAckNote('');
      setCloseOnAck(false);
      setFeedback({ kind: 'ok', text: closeOnAck ? 'Đã xác nhận và đóng cảnh báo.' : 'Đã xác nhận cảnh báo kèm tên người xử lý.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Lỗi xác nhận cảnh báo.' });
    }
  };

  const handleSaveThreshold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTh) return;
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập để lưu cấu hình ngưỡng cảnh báo.');
      return;
    }
    setFeedback(null);
    try {
      await apiFetch(
        `/api/thresholds/${draftTh.boilerId}`,
        { method: 'PUT', body: JSON.stringify(draftTh) },
        token
      );
      setFeedback({ kind: 'ok', text: 'Đã cập nhật ngưỡng cảnh báo thiết bị.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Không thể lưu ngưỡng.' });
    }
  };

  const handleSaveWebhook = async (wh: WebhookConfig) => {
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập tài khoản Admin để cấu hình webhook.');
      return;
    }
    setFeedback(null);
    try {
      await apiFetch(
        `/api/webhooks/${wh.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ enabled: wh.enabled, endpointUrl: wh.endpointUrl, recipient: wh.recipient }),
        },
        token
      );
      setFeedback({ kind: 'ok', text: `Đã lưu cấu hình kênh ${wh.name}.` });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Không thể lưu webhook.' });
    }
  };

  const handleTestWebhook = async (wh: WebhookConfig) => {
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập để gửi thử webhook.');
      return;
    }
    setFeedback(null);
    try {
      await apiFetch(`/api/webhooks/${wh.id}/test`, { method: 'POST' }, token);
      setFeedback({ kind: 'ok', text: `Đã gửi thông báo thử tới ${wh.name}.` });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Gửi thử thất bại.' });
    }
  };

  const updateNumField = (key: keyof BoilerThreshold, raw: string) => {
    if (!draftTh) return;
    setDraftTh({ ...draftTh, [key]: Number(raw) });
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-md bg-slate-200/70 p-1 dark:bg-slate-800">
          {[
            {
              id: 'open',
              label: `Đang mở (${alerts.filter((a) => a.status === 'OPEN').length} chưa Ack · ${alerts.filter((a) => a.status === 'ACKNOWLEDGED').length} đã Ack)`,
            },
            { id: 'closed', label: `Đã đóng (${closedAlerts.length})` },
            { id: 'thresholds', label: 'Ngưỡng thiết bị' },
            { id: 'webhooks', label: 'Thông báo Webhook' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id as typeof tab);
                setFeedback(null);
              }}
              className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                tab === item.id
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-50'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {feedback && (
          <p
            className={`text-xs font-medium ${
              feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </div>

      {/* OPEN / CLOSED LISTS */}
      {(tab === 'open' || tab === 'closed') && (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Thiết bị</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Phân loại</th>
                  <th className="px-4 py-3 font-medium">Nội dung cảnh báo</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Giá trị</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Thời gian</th>
                  <th className="px-4 py-3 font-medium whitespace-nowrap">Xử lý / Trạng thái</th>
                  <th className="px-4 py-3 text-right font-medium whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {(tab === 'open' ? openAlerts : closedAlerts).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Không có cảnh báo nào trong danh sách này.
                    </td>
                  </tr>
                ) : (
                  (tab === 'open' ? openAlerts : closedAlerts).map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-800 whitespace-nowrap dark:text-slate-200">
                        {a.boilerCode}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            a.severity === 'CRITICAL'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {a.type === 'DTI_DISCONNECT' || a.type === 'ROUTER_5G_LOSS' ? (
                            <Radio className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {alertTypeLabel[a.type]}
                        </span>
                      </td>
                      <td className="max-w-sm px-4 py-3 text-slate-700 dark:text-slate-300">
                        <div>{a.message}</div>
                        {a.ackNote && (
                          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            Ghi chú: {a.ackNote}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-900 whitespace-nowrap dark:text-slate-100">
                        {a.valueText}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                        {formatDateTimeVN(a.createdAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {a.status === 'OPEN' ? (
                          <span className="font-semibold text-red-700 dark:text-red-400">Chưa xác nhận</span>
                        ) : (
                          <div className="text-[11px]">
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {a.status === 'CLOSED' ? 'Đã đóng' : 'Đã Ack'}
                            </span>
                            {a.ackedBy && <span className="block text-slate-500">{a.ackedBy}</span>}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {tab === 'open' && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!token) {
                                onRequireAuth('Vui lòng đăng nhập để xác nhận (Ack) cảnh báo.');
                                return;
                              }
                              setAckTarget(a);
                              setHandlerName(currentUser?.fullName ?? '');
                              setCloseOnAck(a.status === 'ACKNOWLEDGED');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {a.status === 'ACKNOWLEDGED' ? 'Đóng' : 'Xác nhận'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* THRESHOLDS CONFIG */}
      {tab === 'thresholds' && draftTh && (
        <form
          onSubmit={handleSaveThreshold}
          className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131C26]"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Cấu hình ngưỡng cảnh báo — {boilers[0]?.code ?? 'LH-01'} ({boilers[0]?.name ?? 'Lò hơi 1'})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Cập nhật gần nhất bởi {draftTh.updatedBy} · {formatDateTimeVN(draftTh.updatedAt)}
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              { label: 'O₂ thấp nhất (%)', key: 'o2Min' },
              { label: 'O₂ cao nhất (%)', key: 'o2Max' },
              { label: 'CO cảnh báo (ppm)', key: 'coWarn' },
              { label: 'CO nguy cấp (ppm)', key: 'coCrit' },
              { label: 'NOx cảnh báo (ppm)', key: 'noxWarn' },
              { label: 'NOx nguy cấp (ppm)', key: 'noxCrit' },
              { label: 'SO₂ cảnh báo (ppm)', key: 'so2Warn' },
              { label: 'SO₂ nguy cấp (ppm)', key: 'so2Crit' },
              { label: 'Nhiệt khói cảnh báo (°C)', key: 'tempWarn' },
              { label: 'Nhiệt khói nguy cấp (°C)', key: 'tempCrit' },
              { label: 'Timeout mất dữ liệu (giây)', key: 'staleTimeoutSec' },
              { label: 'Cảnh báo đứng yên (phút)', key: 'flatlineMinutes' },
            ].map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  {field.label}
                </label>
                <input
                  type="number"
                  step="any"
                  value={Number(draftTh[field.key as keyof BoilerThreshold])}
                  onChange={(e) => updateNumField(field.key as keyof BoilerThreshold, e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            ))}
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-4 py-2 text-xs font-medium text-white hover:bg-[#094a8a]"
            >
              <Save className="h-3.5 w-3.5" />
              Lưu ngưỡng cảnh báo
            </button>
          </div>
        </form>
      )}

      {/* WEBHOOKS CONFIG */}
      {tab === 'webhooks' && (
        <div className="space-y-4">
          {draftWebhooks.map((wh, idx) => (
            <section
              key={wh.id}
              className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131C26]"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{wh.name}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Kênh: {wh.channel === 'ZALO_OA' ? 'Zalo OA Webhook' : wh.channel === 'TELEGRAM' ? 'Telegram Bot Webhook' : 'Email Webhook'}
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={wh.enabled}
                    onChange={(e) => {
                      const next = [...draftWebhooks];
                      next[idx] = { ...wh, enabled: e.target.checked };
                      setDraftWebhooks(next);
                    }}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Kích hoạt gửi tự động
                </label>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Endpoint URL (HTTPS công khai)
                  </label>
                  <input
                    type="url"
                    placeholder="https://hooks.example.com/notify"
                    value={wh.endpointUrl}
                    onChange={(e) => {
                      const next = [...draftWebhooks];
                      next[idx] = { ...wh, endpointUrl: e.target.value };
                      setDraftWebhooks(next);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Người nhận / Chat ID / OA ID
                  </label>
                  <input
                    type="text"
                    value={wh.recipient}
                    onChange={(e) => {
                      const next = [...draftWebhooks];
                      next[idx] = { ...wh, recipient: e.target.value };
                      setDraftWebhooks(next);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              </div>

              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => void handleTestWebhook(wh)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Send className="h-3.5 w-3.5" />
                  Gửi thử
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveWebhook(wh)}
                  className="rounded-md bg-[#0B5CAD] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#094a8a]"
                >
                  Lưu cấu hình
                </button>
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Acknowledge Modal */}
      {ackTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleAckSubmit}
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-700 dark:bg-[#131C26]"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Xác nhận cảnh báo #{ackTarget.id} ({ackTarget.boilerCode})
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{ackTarget.message}</p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tên người xử lý
                </label>
                <input
                  type="text"
                  required
                  value={handlerName}
                  onChange={(e) => setHandlerName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Ghi chú xử lý
                </label>
                <textarea
                  rows={3}
                  value={ackNote}
                  onChange={(e) => setAckNote(e.target.value)}
                  placeholder="Ví dụ: Đã kiểm tra cáp RS485/DTI, vệ sinh lọc khí..."
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={closeOnAck}
                  onChange={(e) => setCloseOnAck(e.target.checked)}
                />
                Đóng cảnh báo luôn sau khi xác nhận
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAckTarget(null)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#0B5CAD] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#094a8a]"
              >
                Lưu xác nhận
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
