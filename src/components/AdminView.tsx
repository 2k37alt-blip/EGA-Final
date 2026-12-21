import { useState } from 'react';
import { UserPlus, Database } from 'lucide-react';
import { apiFetch, formatDateTimeVN } from '../lib/api';
import type { AuditLogItem, SystemInfo, UserItem, UserRole } from '../lib/types';

interface AdminViewProps {
  users: UserItem[];
  auditLogs: AuditLogItem[];
  systemInfo: SystemInfo | null;
  currentUser: UserItem | null;
  token: string | null;
  onRefresh: () => Promise<void>;
  onRequireAuth: (reason: string) => void;
}

const roleText: Record<UserRole, string> = {
  ADMIN: 'Admin',
  OPERATOR: 'Vận hành',
  VIEWER: 'Chỉ xem',
};

export function AdminView({
  users,
  auditLogs,
  systemInfo,
  currentUser,
  token,
  onRefresh,
  onRequireAuth,
}: AdminViewProps) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('OPERATOR');
  const [password, setPassword] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập tài khoản Admin để tạo người dùng mới.');
      return;
    }
    setFeedback(null);
    try {
      await apiFetch(
        '/api/admin/users',
        {
          method: 'POST',
          body: JSON.stringify({ fullName, email, role, password }),
        },
        token
      );
      setFullName('');
      setEmail('');
      setPassword('');
      setShowAdd(false);
      setFeedback({ kind: 'ok', text: 'Đã tạo tài khoản người dùng.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Không thể tạo người dùng.' });
    }
  };

  const handleRoleChange = async (userId: string, newRole: UserRole) => {
    if (!token) {
      onRequireAuth('Vui lòng đăng nhập tài khoản Admin để thay đổi phân quyền.');
      return;
    }
    setFeedback(null);
    try {
      await apiFetch(
        `/api/admin/users/${userId}`,
        { method: 'PATCH', body: JSON.stringify({ role: newRole }) },
        token
      );
      setFeedback({ kind: 'ok', text: 'Đã cập nhật quyền người dùng.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Không thể cập nhật quyền.' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Users & RBAC */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Người dùng &amp; phân quyền (Admin, Vận hành, Chỉ xem)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {currentUser
                ? `Đang đăng nhập: ${currentUser.fullName} (${roleText[currentUser.role]})`
                : 'Chế độ xem trực quan — đăng nhập Admin để thay đổi phân quyền.'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {feedback && (
              <span className={`text-xs font-medium ${feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                {feedback.text}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                if (!token) {
                  onRequireAuth('Vui lòng đăng nhập tài khoản Admin để thêm người dùng.');
                  return;
                }
                setShowAdd((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#094a8a]"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Thêm người dùng
            </button>
          </div>
        </div>

        {showAdd && (
          <form onSubmit={handleCreateUser} className="border-b border-slate-200 bg-slate-50/70 p-5 dark:border-slate-800 dark:bg-slate-900/40">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <input
                type="text"
                required
                placeholder="Họ và tên"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="email"
                required
                placeholder="email@nhamay.vn"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="ADMIN">Admin</option>
                <option value="OPERATOR">Vận hành</option>
                <option value="VIEWER">Chỉ xem</option>
              </select>
              <input
                type="password"
                required
                minLength={6}
                placeholder="Mật khẩu (tối thiểu 6 ký tự)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Hủy
              </button>
              <button type="submit" className="rounded-md bg-[#0B5CAD] px-3 py-1.5 text-xs font-medium text-white">
                Tạo tài khoản
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Họ tên</th>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 font-medium">Vai trò</th>
                <th className="px-4 py-2.5 font-medium">Trạng thái</th>
                <th className="px-4 py-2.5 font-medium">Đăng nhập gần nhất</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{u.fullName}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">{u.email}</td>
                  <td className="px-4 py-2.5">
                    <select
                      aria-label={`Vai trò của ${u.fullName}`}
                      value={u.role}
                      onChange={(e) => void handleRoleChange(u.id, e.target.value as UserRole)}
                      className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="ADMIN">Admin</option>
                      <option value="OPERATOR">Vận hành</option>
                      <option value="VIEWER">Chỉ xem</option>
                    </select>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={u.active ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}>
                      {u.active ? 'Hoạt động' : 'Đã khóa'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 tabular-nums">
                    {formatDateTimeVN(u.lastLoginAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Render + Turso & Ingest Endpoint Reference */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#131C26]">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-[#0B5CAD] dark:text-sky-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Kết nối nền tảng Render + Turso &amp; API nhận dữ liệu Collector
          </h2>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="border-b border-slate-100 pb-3 md:border-b-0 md:border-r md:pr-4 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Cơ sở dữ liệu hiện tại</p>
            <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {systemInfo?.dbLabel ?? 'Đang kiểm tra...'}
            </p>
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              Biến môi trường: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN
            </p>
          </div>
          <div className="border-b border-slate-100 pb-3 md:border-b-0 md:border-r md:px-4 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">Endpoint nhận dữ liệu từ GL.iNet GL-X3000</p>
            <p className="mt-1 font-mono text-sm font-semibold text-[#0B5CAD] dark:text-sky-400">
              POST /api/ingest
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Xác thực Bearer INGEST_API_KEY ({systemInfo?.ingestKeyConfigured ? 'đã cấu hình' : 'chưa thiết lập biến env'}).
            </p>
          </div>
          <div className="md:pl-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Mẫu JSON tối thiểu</p>
            <pre className="mt-1 overflow-x-auto rounded bg-slate-100 p-2 font-mono text-[10px] leading-relaxed text-slate-700 dark:bg-slate-900 dark:text-slate-300">
{`{"boilerId":"b-lh01","o2Pct":3.4,
 "coPpm":28,"noxPpm":54,"so2Ppm":4,
 "flueTempC":162,"efficiencyPct":92.4,
 "loadPct":74,"fuelServoPct":68,"airServoPct":71}`}
            </pre>
          </div>
        </div>
      </section>

      {/* Audit Log */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#131C26]">
        <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Nhật ký thao tác (Audit log)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Thời gian</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Người thực hiện</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Hành động</th>
                <th className="px-4 py-2.5 font-medium whitespace-nowrap">Đối tượng</th>
                <th className="px-4 py-2.5 font-medium">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                    {formatDateTimeVN(log.createdAt)}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-800 dark:text-slate-200">
                    {log.actorName} <span className="text-slate-400">· {log.actorRole}</span>
                  </td>
                  <td className="px-4 py-2 font-mono text-[11px] font-medium text-[#0B5CAD] whitespace-nowrap dark:text-sky-400">
                    {log.action}
                  </td>
                  <td className="px-4 py-2 font-mono text-[11px] whitespace-nowrap text-slate-600 dark:text-slate-400">
                    {log.target}
                  </td>
                  <td className="px-4 py-2 text-slate-700 dark:text-slate-300">{log.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
