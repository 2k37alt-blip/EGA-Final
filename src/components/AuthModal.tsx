import React, { useState } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { UserItem } from '../lib/types';

interface AuthModalProps {
  open: boolean;
  needsSetup: boolean;
  envOverride: boolean;
  reason?: string;
  onClose: () => void;
  onAuthenticated: (token: string, user: UserItem) => void;
}

export function AuthModal({
  open,
  needsSetup,
  envOverride,
  reason,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [mode, setMode] = useState<'setup' | 'login'>(needsSetup ? 'setup' : 'login');
  const [fullName, setFullName] = useState('Nguyễn Minh Tuấn');
  const [email, setEmail] = useState('tuan.nguyen@nhamay.vn');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const activeMode = needsSetup ? mode : 'login';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (activeMode === 'setup') {
      if (password.length < 6) {
        setError('Mật khẩu quản trị cần tối thiểu 6 ký tự.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Mật khẩu xác nhận không khớp.');
        return;
      }
    }
    setLoading(true);
    try {
      if (activeMode === 'setup') {
        const res = await apiFetch<{ token: string; user: UserItem }>('/api/auth/setup', {
          method: 'POST',
          body: JSON.stringify({ password, fullName }),
        });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await apiFetch<{ token: string; user: UserItem }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onAuthenticated(res.token, res.user);
      }
      setPassword('');
      setConfirmPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xác thực.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-dialog-title"
        className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-700 dark:bg-[#131C26]"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 shrink-0 text-[#0B5CAD] dark:text-sky-400" />
            <h2 id="auth-dialog-title" className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {activeMode === 'setup' ? 'Thiết lập mật khẩu Quản trị' : 'Đăng nhập vận hành'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại đăng nhập"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {reason && (
          <p className="mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            {reason}
          </p>
        )}

        <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          {activeMode === 'setup'
            ? 'Chưa có mật khẩu quản trị nào được thiết lập. Tạo mật khẩu lần đầu cho tài khoản Admin để xác nhận cảnh báo, cấu hình ngưỡng và quản lý phân quyền.'
            : envOverride
            ? 'Nhập email quản trị và mã truy cập ADMIN_PASSCODE (hoặc mật khẩu tài khoản đã cấp).'
            : 'Đăng nhập bằng email và mật khẩu tài khoản để thực hiện các thao tác có phân quyền.'}
        </p>

        {needsSetup && (
          <div className="mt-4 flex gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => {
                setMode('setup');
                setError('');
              }}
              className={`flex-1 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === 'setup'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              Thiết lập lần đầu
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131C26] dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
              }`}
            >
              Đăng nhập có sẵn
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {activeMode === 'setup' ? (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Tên người quản trị
              </label>
              <input
                id="auth-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#0B5CAD] focus:ring-2 focus:ring-[#0B5CAD]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#0B5CAD] focus:ring-2 focus:ring-[#0B5CAD]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {activeMode === 'setup' ? 'Mật khẩu mới (tối thiểu 6 ký tự)' : 'Mật khẩu'}
            </label>
            <input
              id="auth-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoFocus
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#0B5CAD] focus:ring-2 focus:ring-[#0B5CAD]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>

          {activeMode === 'setup' && (
            <div>
              <label htmlFor="auth-confirm" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Nhập lại mật khẩu
              </label>
              <input
                id="auth-confirm"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#0B5CAD] focus:ring-2 focus:ring-[#0B5CAD]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {error && <p className="text-xs font-medium text-red-700 dark:text-red-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={loading}
              className="rounded-md bg-[#0B5CAD] px-4 py-2 text-xs font-medium text-white hover:bg-[#094a8a] disabled:opacity-60"
            >
              {loading ? 'Đang xử lý...' : activeMode === 'setup' ? 'Lưu & đăng nhập Admin' : 'Đăng nhập'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
