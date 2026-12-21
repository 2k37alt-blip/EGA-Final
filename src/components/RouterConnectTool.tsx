import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  RefreshCw,
  Router,
  Send,
  ShieldCheck,
  Terminal,
  Wifi,
} from 'lucide-react';
import { apiFetch, formatDateTimeVN } from '../lib/api';
import type { RouterConfigResponse, UserItem } from '../lib/types';

interface RouterConnectToolProps {
  boilerId: string;
  currentUser: UserItem | null;
  token: string | null;
  onRefreshDevices: () => Promise<void>;
  onRequireAuth: (reason: string) => void;
}

type ToolTab = 'config' | 'test' | 'setup';

export function RouterConnectTool({
  boilerId,
  currentUser,
  token,
  onRefreshDevices,
  onRequireAuth,
}: RouterConnectToolProps) {
  const [tab, setTab] = useState<ToolTab>('config');
  const [data, setData] = useState<RouterConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [testing, setTesting] = useState(false);
  const [probing, setProbing] = useState(false);

  // Editable router fields
  const [routerModel, setRouterModel] = useState('GL.iNet GL-X3000');
  const [routerVpnIp, setRouterVpnIp] = useState('10.8.0.1');
  const [routerLanIp, setRouterLanIp] = useState('192.168.10.1');
  const [dtiIp, setDtiIp] = useState('192.168.10.21');
  const [dtiPort, setDtiPort] = useState(502);
  const [dtiUnitId, setDtiUnitId] = useState(1);
  const [pollIntervalSec, setPollIntervalSec] = useState(10);
  const [batchSize, setBatchSize] = useState(60);
  const [simPrimary, setSimPrimary] = useState('Viettel');
  const [simBackup, setSimBackup] = useState('VNPT');
  const [autoFailover, setAutoFailover] = useState(true);
  const [ingestUrlOverride, setIngestUrlOverride] = useState('');

  // One-time freshly generated API key (never persisted in browser storage)
  const [newApiKey, setNewApiKey] = useState<string | null>(null);
  const [probeUrl, setProbeUrl] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    keyActive?: boolean;
    message: string;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    try {
      const res = await apiFetch<RouterConfigResponse>(
        `/api/router/config?boilerId=${encodeURIComponent(boilerId)}`
      );
      setData(res);
      setRouterModel(res.config.routerModel);
      setRouterVpnIp(res.config.routerVpnIp);
      setRouterLanIp(res.config.routerLanIp);
      setDtiIp(res.config.dtiIp);
      setDtiPort(res.config.dtiPort);
      setDtiUnitId(res.config.dtiUnitId);
      setPollIntervalSec(res.config.pollIntervalSec);
      setBatchSize(res.config.batchSize);
      setSimPrimary(res.config.simPrimary);
      setSimBackup(res.config.simBackup);
      setAutoFailover(res.config.autoFailover);
      setIngestUrlOverride(res.config.ingestUrlOverride);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Không tải được cấu hình Router.',
      });
    } finally {
      setLoading(false);
    }
  }, [boilerId]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setFeedback({ kind: 'err', text: 'Trình duyệt không cho phép sao chép tự động.' });
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập (Admin / Vận hành) để lưu cấu hình Router GL-X3000.');
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await apiFetch(
        '/api/router/config',
        {
          method: 'PUT',
          body: JSON.stringify({
            boilerId,
            routerModel,
            routerVpnIp,
            routerLanIp,
            dtiIp,
            dtiPort: Number(dtiPort),
            dtiUnitId: Number(dtiUnitId),
            pollIntervalSec: Number(pollIntervalSec),
            batchSize: Number(batchSize),
            simPrimary,
            simBackup,
            autoFailover,
            ingestUrlOverride,
          }),
        },
        token
      );
      setFeedback({ kind: 'ok', text: 'Đã lưu cấu hình Router GL.iNet GL-X3000.' });
      await Promise.all([loadConfig(), onRefreshDevices()]);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Lỗi lưu cấu hình.' });
    } finally {
      setSaving(false);
    }
  };

  const handleRotateKey = async () => {
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập tài khoản Admin để tạo hoặc đổi khóa API.');
      return;
    }
    if (currentUser?.role !== 'ADMIN') {
      setFeedback({ kind: 'err', text: 'Chỉ tài khoản Admin mới có quyền tạo/đổi khóa API.' });
      return;
    }
    setRotating(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ apiKey: string; apiKeyPrefix: string }>(
        '/api/router/rotate-key',
        { method: 'POST', body: JSON.stringify({ boilerId }) },
        token
      );
      setNewApiKey(res.apiKey);
      setFeedback({
        kind: 'ok',
        text: 'Đã tạo khóa API mới. Hãy sao chép và lưu vào cấu hình Router ngay bây giờ.',
      });
      await loadConfig();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Lỗi tạo khóa API.' });
    } finally {
      setRotating(false);
    }
  };

  const handleTestIngest = async (dryRun: boolean) => {
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập để kiểm tra đường truyền Router.');
      return;
    }
    setTesting(true);
    setTestResult(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        latencyMs: number;
        keyActive: boolean;
        message: string;
      }>(
        '/api/router/test-ingest',
        { method: 'POST', body: JSON.stringify({ boilerId, dryRun }) },
        token
      );
      setTestResult(res);
      if (!dryRun) {
        await Promise.all([loadConfig(), onRefreshDevices()]);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Kiểm tra kết nối thất bại.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleProbeUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập để kiểm tra URL gateway công khai.');
      return;
    }
    if (!probeUrl.trim()) return;
    setProbing(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; latencyMs?: number; message: string }>(
        '/api/router/probe-url',
        { method: 'POST', body: JSON.stringify({ url: probeUrl.trim() }) },
        token
      );
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Không thể kết nối tới URL gateway.',
      });
    } finally {
      setProbing(false);
    }
  };

  const effectiveIngestUrl =
    data?.effectiveIngestUrl ||
    `${typeof window !== 'undefined' ? window.location.origin : ''}/api/ingest`;

  const curlSnippet = `curl -X POST "${effectiveIngestUrl}" \\
  -H "Authorization: Bearer ${newApiKey || '<INGEST_API_KEY>'}" \\
  -H "Content-Type: application/json" \\
  -d '{"boilerId":"${boilerId}","o2Pct":3.4,"coPpm":28.5,"noxPpm":54.0,"so2Ppm":4.2,"flueTempC":162.5,"efficiencyPct":92.4,"loadPct":74.0,"fuelServoPct":68.2,"airServoPct":71.4,"errorCode":"00","lockout":false,"dtiLatencyMs":18,"routerRsrpDbm":-78,"activeSim":"SIM1"}'`;

  const keyReady = Boolean(data?.config.apiKeyConfigured || data?.envKeyConfigured);
  const col = data?.collectorStatus;

  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <Router className="h-4 w-4 text-[#0B5CAD] dark:text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Công cụ kết nối Router GL.iNet GL-X3000 5G
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Cấu hình cầu nối Autoflame DTI → GL-X3000 → Render / Turso, quản lý khóa API và kiểm tra đường truyền.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span
            className={`inline-flex items-center gap-1 font-semibold ${
              keyReady
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {keyReady ? 'Khóa API đã sẵn sàng' : 'Chưa tạo khóa API'}
          </span>
          {col && (
            <span className="hidden items-center gap-1 font-mono text-[11px] text-slate-500 sm:inline-flex">
              <Wifi className="h-3.5 w-3.5 text-emerald-600" />
              {col.activeSim}
              {col.routerRsrpDbm !== null ? ` · ${col.routerRsrpDbm} dBm` : ''}
              {col.dtiLatencyMs !== null ? ` · ${Math.round(col.dtiLatencyMs)} ms` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 bg-slate-50/70 px-4 dark:border-slate-800 dark:bg-slate-900/40">
        {(
          [
            { id: 'config', label: 'Cấu hình & Khóa API', icon: KeyRound },
            { id: 'test', label: 'Kiểm tra kết nối', icon: Send },
            { id: 'setup', label: 'Cài đặt trên GL-X3000', icon: Terminal },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'border-[#0B5CAD] text-[#0B5CAD] dark:border-sky-400 dark:text-sky-300'
                  : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="p-5">
        {loading ? (
          <div className="py-6 text-center text-xs text-slate-500">Đang tải cấu hình Router...</div>
        ) : (
          <>
            {feedback && (
              <div
                className={`mb-4 rounded-md border px-3.5 py-2.5 text-xs ${
                  feedback.kind === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-800 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Tab 1: Config & API Key */}
            {tab === 'config' && (
              <div className="space-y-6">
                {/* Collector live summary strip */}
                <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3.5 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-900/40">
                  <div>
                    <div className="text-[11px] text-slate-500">Endpoint Ingest</div>
                    <div className="mt-0.5 truncate font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200">
                      {effectiveIngestUrl}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Gói tin gần nhất</div>
                    <div className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-slate-800 dark:text-slate-200">
                      {col ? formatDateTimeVN(col.lastIngestAt) : 'Chưa nhận từ Router'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Bản ghi đồng bộ bù</div>
                    <div className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-slate-800 dark:text-slate-200">
                      {col ? `${col.bufferedReplayed} mẫu` : '0 mẫu'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Cập nhật cấu hình</div>
                    <div className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-slate-800 dark:text-slate-200">
                      {data?.config.updatedAt ? formatDateTimeVN(data.config.updatedAt) : '—'}
                    </div>
                  </div>
                </div>

                {/* API Key Management */}
                <div className="rounded-md border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Khóa xác thực Ingest (Bearer API Key)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {data?.config.apiKeyConfigured
                          ? `Khóa đang hoạt động trong DB: ${data.config.apiKeyPrefix}`
                          : data?.envKeyConfigured
                          ? 'Đang sử dụng biến môi trường INGEST_API_KEY trên server.'
                          : 'Chưa có khóa API. Bấm Tạo khóa API mới để cấp quyền cho GL-X3000.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={rotating}
                      onClick={() => void handleRotateKey()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${rotating ? 'animate-spin' : ''}`} />
                      {data?.config.apiKeyConfigured ? 'Đổi khóa API mới' : 'Tạo khóa API mới'}
                    </button>
                  </div>

                  {newApiKey && (
                    <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700/70 dark:bg-amber-950/30">
                      <div className="text-[11px] font-semibold text-amber-900 dark:text-amber-300">
                        Khóa API mới (chỉ hiển thị một lần duy nhất — hãy lưu vào GL-X3000 ngay):
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <code className="flex-1 overflow-x-auto rounded bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:bg-slate-950 dark:text-slate-100">
                          {newApiKey}
                        </code>
                        <button
                          type="button"
                          onClick={() => void copyText('apikey', newApiKey)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                        >
                          {copiedId === 'apikey' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedId === 'apikey' ? 'Đã chép' : 'Sao chép'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Router & DTI Network Form */}
                <form onSubmit={handleSaveConfig} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Model Router
                      </label>
                      <input
                        type="text"
                        required
                        value={routerModel}
                        onChange={(e) => setRouterModel(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        IP WireGuard VPN (Router)
                      </label>
                      <input
                        type="text"
                        required
                        value={routerVpnIp}
                        onChange={(e) => setRouterVpnIp(e.target.value)}
                        placeholder="10.8.0.1"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        IP LAN Router
                      </label>
                      <input
                        type="text"
                        required
                        value={routerLanIp}
                        onChange={(e) => setRouterLanIp(e.target.value)}
                        placeholder="192.168.10.1"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                    <div className="md:col-span-2">
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        IP Autoflame DTI (Modbus TCP)
                      </label>
                      <input
                        type="text"
                        required
                        value={dtiIp}
                        onChange={(e) => setDtiIp(e.target.value)}
                        placeholder="192.168.10.21"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Cổng Modbus
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        required
                        value={dtiPort}
                        onChange={(e) => setDtiPort(Number(e.target.value))}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Slave / Unit ID
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={247}
                        required
                        value={dtiUnitId}
                        onChange={(e) => setDtiUnitId(Number(e.target.value))}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Chu kỳ đẩy dữ liệu (giây)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={3600}
                        required
                        value={pollIntervalSec}
                        onChange={(e) => setPollIntervalSec(Number(e.target.value))}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Batch khi replay (mẫu/lần)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        required
                        value={batchSize}
                        onChange={(e) => setBatchSize(Number(e.target.value))}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Nhà mạng SIM1 (chính)
                      </label>
                      <input
                        type="text"
                        required
                        value={simPrimary}
                        onChange={(e) => setSimPrimary(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Nhà mạng SIM2 (dự phòng)
                      </label>
                      <input
                        type="text"
                        value={simBackup}
                        onChange={(e) => setSimBackup(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Ghi đè URL Ingest (tùy chọn — để trống sẽ tự dùng URL Render hiện tại)
                    </label>
                    <input
                      type="url"
                      value={ingestUrlOverride}
                      onChange={(e) => setIngestUrlOverride(e.target.value)}
                      placeholder="https://ten-app-cua-ban.onrender.com/api/ingest"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={autoFailover}
                        onChange={(e) => setAutoFailover(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-[#0B5CAD]"
                      />
                      Tự động chuyển SIM1 → SIM2 khi rớt 5G hoặc mất ping
                    </label>
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-md bg-[#0B5CAD] px-4 py-2 text-xs font-medium text-white hover:bg-[#094a8a] disabled:opacity-50"
                    >
                      {saving ? 'Đang lưu...' : 'Lưu cấu hình Router'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Tab 2: Diagnostics & Live Test */}
            {tab === 'test' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => void handleTestIngest(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#094a8a] disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {testing ? 'Đang kiểm tra...' : 'Kiểm tra sẵn sàng Ingest (Dry-run)'}
                  </button>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={() => void handleTestIngest(false)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Gửi 1 mẫu thử vào {boilerId === 'b-lh01' ? 'LH-01' : boilerId}
                  </button>
                </div>

                {testResult && (
                  <div
                    className={`rounded-md border px-3.5 py-2.5 text-xs ${
                      testResult.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-red-200 bg-red-50 text-red-800 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300'
                    }`}
                  >
                    <span>{testResult.message}</span>
                    {typeof testResult.latencyMs === 'number' && (
                      <span className="ml-2 font-mono text-[11px] opacity-80">
                        ({testResult.latencyMs} ms)
                      </span>
                    )}
                  </div>
                )}

                {/* Copyable curl test */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Lệnh cURL kiểm tra từ Router GL-X3000 (SSH / Terminal)
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText('curl', curlSnippet)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0B5CAD] hover:underline dark:text-sky-400"
                    >
                      {copiedId === 'curl' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedId === 'curl' ? 'Đã chép' : 'Sao chép lệnh'}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100 dark:border-slate-800">
                    {curlSnippet}
                  </pre>
                </div>

                {/* External public gateway probe (SSRF-safe) */}
                <form
                  onSubmit={handleProbeUrl}
                  className="rounded-md border border-slate-200 p-4 dark:border-slate-800"
                >
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Kiểm tra URL trạng thái công khai của Gateway (tùy chọn)
                  </label>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Chỉ hỗ trợ địa chỉ http/https công khai (ví dụ DDNS/Reverse Proxy) — hệ thống tự chặn IP nội bộ để đảm bảo an toàn.
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <input
                      type="url"
                      value={probeUrl}
                      onChange={(e) => setProbeUrl(e.target.value)}
                      placeholder="https://boiler-gw.example.com/health"
                      className="min-w-[220px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={probing || !probeUrl.trim()}
                      className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {probing ? 'Đang ping...' : 'Kiểm tra URL'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Tab 3: OpenWrt / Edge Collector Setup */}
            {tab === 'setup' && (
              <div className="space-y-5 text-xs">
                <ol className="list-inside list-decimal space-y-1.5 text-slate-700 dark:text-slate-300">
                  <li>
                    Mở tab <strong>Cấu hình &amp; Khóa API</strong>, lưu đúng IP Autoflame DTI (<code className="font-mono">{dtiIp}:{dtiPort}</code>) và bấm tạo khóa API mới.
                  </li>
                  <li>
                    Tải file collector <code className="font-mono">glx3000-collector.mjs</code> bên dưới về máy tính hoặc thiết bị Edge gắn LAN sau GL.iNet GL-X3000.
                  </li>
                  <li>
                    Chạy thử trước khi cắm Modbus bằng cờ <code className="font-mono">--mock</code>:
                    <code className="ml-1 font-mono text-[11px] text-[#0B5CAD] dark:text-sky-400">
                      INGEST_API_KEY=&quot;...&quot; node glx3000-collector.mjs --mock
                    </code>
                  </li>
                  <li>
                    Khi thấy dữ liệu cập nhật trên trang <strong>Tổng quan</strong>, bỏ <code className="font-mono">--mock</code> và đặt <code className="font-mono">ENABLE_SIMULATOR=false</code> trên Render.
                  </li>
                </ol>

                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href={`/api/router/collector-script?boilerId=${encodeURIComponent(boilerId)}`}
                    download="glx3000-collector.mjs"
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#094a8a]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Tải script glx3000-collector.mjs
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyText('env', data?.envSnippet || '')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {copiedId === 'env' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedId === 'env' ? 'Đã chép file .env' : 'Sao chép cấu hình .env'}
                  </button>
                </div>

                <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100 dark:border-slate-800">
                  {data?.envSnippet}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
