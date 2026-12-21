import { useState } from 'react';
import { Plus, Wrench, Wifi, WifiOff, AlertCircle } from 'lucide-react';
import { apiFetch, formatDateTimeVN, formatDateVN } from '../lib/api';
import { RouterConnectTool } from './RouterConnectTool';
import type { BoilerSummary, DeviceItem, MaintenanceLogItem, SensorCellItem, UserItem } from '../lib/types';

interface DevicesViewProps {
  boilers: BoilerSummary[];
  devices: DeviceItem[];
  sensorCells: SensorCellItem[];
  maintenanceLogs: MaintenanceLogItem[];
  currentUser: UserItem | null;
  token: string | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: (reason: string) => void;
}

const roleLabel: Record<DeviceItem['role'], string> = {
  COLLECTOR: 'Edge Collector',
  ROUTER: 'Router 5G (GL-X3000)',
  DTI: 'Autoflame DTI',
  EGA_EVO: 'EGA EVO',
  MK8: 'Autoflame Mk8',
};

const actionLabel: Record<MaintenanceLogItem['actionType'], string> = {
  CALIBRATION: 'Hiệu chuẩn khí chuẩn',
  CELL_REPLACE: 'Thay cell cảm biến',
  PREVENTIVE: 'Bảo dưỡng định kỳ',
  REPAIR: 'Sửa chữa sự cố',
};

export function DevicesView({
  boilers,
  devices,
  sensorCells,
  maintenanceLogs,
  currentUser,
  token,
  onRefresh,
  onRequireAuth,
}: DevicesViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [boilerId, setBoilerId] = useState(boilers[0]?.id ?? 'b-lh01');
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? 'dev-ega-01');
  const [actionType, setActionType] = useState<MaintenanceLogItem['actionType']>('CALIBRATION');
  const [performedBy, setPerformedBy] = useState(currentUser?.fullName ?? 'Nguyễn Minh Tuấn');
  const [certificateNo, setCertificateNo] = useState('');
  const [nextDueAt, setNextDueAt] = useState('');
  const [summary, setSummary] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập để ghi nhật ký hiệu chuẩn & bảo trì.');
      return;
    }
    setMsg(null);
    try {
      await apiFetch(
        '/api/maintenance',
        {
          method: 'POST',
          body: JSON.stringify({
            boilerId,
            deviceId,
            actionType,
            performedAt: new Date().toISOString(),
            performedBy: performedBy.trim() || currentUser?.fullName || 'Kỹ thuật viên',
            summary: summary.trim(),
            certificateNo: certificateNo.trim(),
            nextDueAt: nextDueAt || undefined,
          }),
        },
        token
      );
      setSummary('');
      setCertificateNo('');
      setShowForm(false);
      setMsg({ kind: 'ok', text: 'Đã lưu biên bản hiệu chuẩn / bảo trì.' });
      await onRefresh();
    } catch (err) {
      setMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Lỗi lưu nhật ký.' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Devices status table */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Trạng thái Collector, Router GL.iNet GL-X3000, DTI và EGA EVO
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Vai trò</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Thiết bị / Serial</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Firmware</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">IP / VPN</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Tín hiệu</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Trạng thái</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Lần cuối</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {devices.map((d) => (
                <tr key={d.id} className={d.status === 'OFFLINE' ? 'opacity-65' : ''}>
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-700 dark:text-slate-300">{roleLabel[d.role]}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{d.model}</div>
                    <div className="font-mono text-[11px] text-slate-500">{d.serialNo}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">{d.firmware}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">{d.ipVpn}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-600 dark:text-slate-300">{d.signalLabel}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {d.status === 'ONLINE' && (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <Wifi className="h-3.5 w-3.5" />
                        Online
                      </span>
                    )}
                    {d.status === 'DEGRADED' && (
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                        <AlertCircle className="h-3.5 w-3.5" />
                        Cần kiểm tra
                      </span>
                    )}
                    {d.status === 'OFFLINE' && (
                      <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-400">
                        <WifiOff className="h-3.5 w-3.5" />
                        Offline
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                    {formatDateTimeVN(d.lastSeenAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* GL.iNet GL-X3000 Router Connection Tool */}
      <RouterConnectTool
        boilerId={boilerId}
        currentUser={currentUser}
        token={token}
        onRefreshDevices={onRefresh}
        onRequireAuth={onRequireAuth}
      />

      {/* EGA EVO Sensor Cells Schedule */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Lịch hiệu chuẩn &amp; tuổi thọ cell cảm biến EGA EVO
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Lò</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Loại cell</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Serial</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Hiệu chuẩn gần nhất</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Hạn hiệu chuẩn kế tiếp</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Dự kiến thay cell</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Tuổi thọ còn lại</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {sensorCells.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2.5 font-mono font-semibold">{c.boilerCode}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{c.gasType}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{c.serialNo}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">{formatDateVN(c.calibratedAt)}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">{formatDateVN(c.nextCalAt)}</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">{formatDateVN(c.replaceDueAt)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full ${
                            c.status === 'EXPIRED'
                              ? 'bg-red-600'
                              : c.status === 'DUE_SOON'
                              ? 'bg-amber-500'
                              : 'bg-emerald-600'
                          }`}
                          style={{ width: `${c.healthPct}%` }}
                        />
                      </div>
                      <span
                        className={`font-mono text-xs font-semibold tabular-nums ${
                          c.status === 'EXPIRED'
                            ? 'text-red-700 dark:text-red-400'
                            : c.status === 'DUE_SOON'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {c.healthPct}%
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Maintenance & Calibration Logs */}
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-[#0B5CAD] dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Lịch sử bảo trì &amp; hiệu chuẩn
            </h2>
          </div>
          <div className="flex items-center gap-3">
            {msg && (
              <span className={`text-xs font-medium ${msg.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                {msg.text}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                if (!token) {
                  onRequireAuth('Vui lòng đăng nhập để thêm nhật ký bảo trì.');
                  return;
                }
                setPerformedBy(currentUser?.fullName ?? '');
                setShowForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#094a8a]"
            >
              <Plus className="h-3.5 w-3.5" />
              Ghi nhận bảo trì
            </button>
          </div>
        </div>

        {showForm && (
          <form onSubmit={handleSubmit} className="border-b border-slate-200 bg-slate-50/70 p-5 dark:border-slate-800 dark:bg-slate-900/40">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Thiết bị</label>
                <select
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>{d.model}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Loại công việc</label>
                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as MaintenanceLogItem['actionType'])}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="CALIBRATION">Hiệu chuẩn khí chuẩn</option>
                  <option value="CELL_REPLACE">Thay cell cảm biến</option>
                  <option value="PREVENTIVE">Bảo dưỡng định kỳ</option>
                  <option value="REPAIR">Sửa chữa sự cố</option>
                </select>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Người thực hiện</label>
                <input
                  type="text"
                  required
                  value={performedBy}
                  onChange={(e) => setPerformedBy(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Số biên bản / chứng nhận</label>
                <input
                  type="text"
                  placeholder="VD: HC-2026-1220"
                  value={certificateNo}
                  onChange={(e) => setCertificateNo(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Hạn tiếp theo</label>
                <input
                  type="date"
                  value={nextDueAt}
                  onChange={(e) => setNextDueAt(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Nội dung thực hiện</label>
                <input
                  type="text"
                  required
                  placeholder="Mô tả kết quả hiệu chuẩn, sai số, thay thế cell hoặc lọc..."
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="rounded-md bg-[#0B5CAD] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#094a8a]"
              >
                Lưu nhật ký
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {maintenanceLogs.map((log) => (
            <div key={log.id} className="flex flex-wrap items-start justify-between gap-4 px-5 py-3.5 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{log.boilerCode}</span>
                  <span>·</span>
                  <span className="font-medium text-slate-700 dark:text-slate-300">{actionLabel[log.actionType]}</span>
                  {log.certificateNo && (
                    <>
                      <span>·</span>
                      <span className="font-mono">{log.certificateNo}</span>
                    </>
                  )}
                </div>
                <p className="mt-1 text-slate-800 dark:text-slate-200">{log.summary}</p>
              </div>
              <div className="shrink-0 text-right text-[11px] text-slate-500 tabular-nums">
                <div>{log.performedBy}</div>
                <div className="font-mono">{formatDateTimeVN(log.performedAt)}</div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
