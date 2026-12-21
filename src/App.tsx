import { useCallback, useEffect, useState } from 'react';
import {
  LayoutGrid,
  Activity,
  LineChart,
  Bell,
  FileText,
  Cpu,
  Shield,
  Sun,
  Moon,
  Menu,
  X,
  LogOut,
  User,
} from 'lucide-react';
import { apiFetch } from './lib/api';
import { OverviewView } from './components/OverviewView';
import { LiveView } from './components/LiveView';
import { HistoryView } from './components/HistoryView';
import { AlertsView } from './components/AlertsView';
import { ReportsView } from './components/ReportsView';
import { DevicesView } from './components/DevicesView';
import { AdminView } from './components/AdminView';
import { AuthModal } from './components/AuthModal';
import type {
  AlertItem,
  AuditLogItem,
  BoilerSummary,
  DeviceItem,
  MaintenanceLogItem,
  NavSection,
  SensorCellItem,
  SystemInfo,
  UserItem,
  WebhookConfig,
} from './lib/types';

const navItems: Array<{ id: NavSection; label: string; shortLabel: string; icon: typeof LayoutGrid }> = [
  { id: 'overview', label: 'Tổng quan', shortLabel: 'Tổng quan', icon: LayoutGrid },
  { id: 'live', label: 'Chi tiết trực tiếp', shortLabel: 'Trực tiếp', icon: Activity },
  { id: 'history', label: 'Lịch sử & phân tích', shortLabel: 'Lịch sử', icon: LineChart },
  { id: 'alerts', label: 'Cảnh báo', shortLabel: 'Cảnh báo', icon: Bell },
  { id: 'reports', label: 'Báo cáo', shortLabel: 'Báo cáo', icon: FileText },
  { id: 'devices', label: 'Thiết bị & hiệu chuẩn', shortLabel: 'Thiết bị', icon: Cpu },
  { id: 'admin', label: 'Quản trị', shortLabel: 'Quản trị', icon: Shield },
];

const sectionTitles: Record<NavSection, { title: string; subtitle: string }> = {
  overview: { title: 'Tổng quan vận hành', subtitle: 'Theo dõi trạng thái Online, chế độ đốt và 4 chỉ số khí thải chính của lò hơi.' },
  live: { title: 'Chi tiết thiết bị trực tiếp', subtitle: 'Đồng hồ đo O₂, CO, NOx, SO₂, nhiệt độ khói, xu hướng và trạng thái đầu đốt Autoflame Mk8.' },
  history: { title: 'Lịch sử và phân tích', subtitle: 'Tra cứu đa tham số, chuyển đổi đơn vị ppm ↔ mg/Nm³, quy đổi O₂ chuẩn và xuất CSV / Excel.' },
  alerts: { title: 'Quản lý cảnh báo', subtitle: 'Danh sách cảnh báo khí thải & hệ thống (DTI, 5G, đứng yên giá trị), ngưỡng và Webhook.' },
  reports: { title: 'Báo cáo tuân thủ', subtitle: 'Tổng hợp trung bình, cực đại, tỷ lệ vượt ngưỡng và tỷ lệ dữ liệu hợp lệ ngày/tháng.' },
  devices: { title: 'Thiết bị & nhật ký hiệu chuẩn', subtitle: 'Trạng thái Collector, GL.iNet GL-X3000, DTI, EGA EVO và lịch thay cell cảm biến.' },
  admin: { title: 'Quản trị hệ thống', subtitle: 'Phân quyền người dùng (Admin, Vận hành, Chỉ xem), kết nối Render + Turso và Audit log.' },
};

export default function App() {
  const [section, setSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isDark, setIsDark] = useState(false);

  // Auth held strictly in React memory (never localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserItem | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envOverride, setEnvOverride] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authReason, setAuthReason] = useState<string | undefined>(undefined);

  // Data state
  const [boilers, setBoilers] = useState<BoilerSummary[]>([]);
  const [selectedBoilerId, setSelectedBoilerId] = useState<string>('b-lh01');
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookConfig[]>([]);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [sensorCells, setSensorCells] = useState<SensorCellItem[]>([]);
  const [maintenanceLogs, setMaintenanceLogs] = useState<MaintenanceLogItem[]>([]);
  const [users, setUsers] = useState<UserItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Apply Tailwind v4 dark class to root <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  // 1-second local clock for accurate "cập nhật cách đây X giây" counters
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const loadAuthStatus = useCallback(async () => {
    try {
      const res = await apiFetch<{ needsSetup: boolean; envOverride: boolean; user: UserItem | null }>(
        '/api/auth/status',
        {},
        authToken
      );
      setNeedsSetup(res.needsSetup);
      setEnvOverride(res.envOverride);
      setCurrentUser(res.user);
    } catch {
      // ignore transient error
    }
  }, [authToken]);

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch<{ boilers: BoilerSummary[]; serverTime: string }>('/api/overview');
      setBoilers(res.boilers);
      setSelectedBoilerId((prev) =>
        res.boilers.some((b) => b.id === prev) ? prev : res.boilers[0]?.id ?? 'b-lh01'
      );
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadAlertsAndWebhooks = useCallback(async () => {
    const [aRes, wRes] = await Promise.all([
      apiFetch<{ alerts: AlertItem[] }>('/api/alerts'),
      apiFetch<{ webhooks: WebhookConfig[] }>('/api/webhooks'),
    ]);
    setAlerts(aRes.alerts);
    setWebhooks(wRes.webhooks);
  }, []);

  const loadDevices = useCallback(async () => {
    const res = await apiFetch<{
      devices: DeviceItem[];
      sensorCells: SensorCellItem[];
      maintenanceLogs: MaintenanceLogItem[];
    }>('/api/devices');
    setDevices(res.devices);
    setSensorCells(res.sensorCells);
    setMaintenanceLogs(res.maintenanceLogs);
  }, []);

  const loadAdmin = useCallback(async () => {
    const res = await apiFetch<{
      users: UserItem[];
      auditLogs: AuditLogItem[];
      systemInfo: SystemInfo;
    }>('/api/admin/overview');
    setUsers(res.users);
    setAuditLogs(res.auditLogs);
    setSystemInfo(res.systemInfo);
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadOverview(), loadAlertsAndWebhooks(), loadDevices(), loadAdmin()]);
  }, [loadOverview, loadAlertsAndWebhooks, loadDevices, loadAdmin]);

  useEffect(() => {
    void loadAuthStatus();
    void refreshAll();
    const poller = setInterval(() => {
      void loadOverview();
      void loadAlertsAndWebhooks();
    }, 5000);
    return () => clearInterval(poller);
  }, [loadAuthStatus, refreshAll, loadOverview, loadAlertsAndWebhooks]);

  const handleRequireAuth = (reason: string) => {
    setAuthReason(reason);
    setAuthModalOpen(true);
  };

  const handleAuthenticated = (token: string, user: UserItem) => {
    setAuthToken(token);
    setCurrentUser(user);
    setNeedsSetup(false);
    setAuthReason(undefined);
    void loadAdmin();
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' }, authToken);
    } catch {
      // ignore
    }
    setAuthToken(null);
    setCurrentUser(null);
  };

  const handleToggleSimMode = async (boilerId: string, mode: 'NORMAL' | 'STALE') => {
    if (!authToken) {
      handleRequireAuth('Vui lòng đăng nhập để thay đổi trạng thái mô phỏng tín hiệu.');
      return;
    }
    await apiFetch(`/api/boilers/${boilerId}/sim-mode`, { method: 'POST', body: JSON.stringify({ mode }) }, authToken);
    await loadOverview();
  };

  const openAlertsCount = alerts.filter((a) => a.status === 'OPEN').length;
  const activeMeta = sectionTitles[section];

  const handleNavClick = (id: NavSection) => {
    setSection(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F4F6F8] text-slate-900 dark:bg-[#0B1117] dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 flex w-[252px] flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:translate-x-0 dark:border-slate-800 dark:bg-[#0F161E] ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <span className="truncate text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Autoflame Khí thải
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Đóng menu"
            className="rounded p-1 text-slate-500 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="Điều hướng chính" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-[13px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#0B5CAD]/10 text-[#0B5CAD] dark:bg-sky-500/15 dark:text-sky-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'alerts' && openAlertsCount > 0 && (
                  <span className="font-mono text-[11px] font-semibold text-red-700 tabular-nums dark:text-red-400">
                    {openAlertsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 px-4 py-3 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <div className="font-medium text-slate-700 dark:text-slate-300">
            {systemInfo?.dbMode === 'TURSO_REMOTE' ? 'Turso Cloud' : 'SQLite cục bộ'} · Render
          </div>
          <div className="mt-0.5 truncate">GL.iNet GL-X3000 · DTI · EGA EVO</div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-h-screen flex-col lg:pl-[252px]">
        {/* Top Bar (Clean 1-row, 3-zone contract) */}
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-sm sm:px-6 dark:border-slate-800 dark:bg-[#0F161E]/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Mở menu điều hướng"
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="truncate text-base font-semibold text-slate-900 dark:text-slate-50">
              {activeMeta.title}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              className="rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            {currentUser ? (
              <div className="flex items-center gap-2 pl-1">
                <span className="hidden text-xs font-medium text-slate-700 sm:inline whitespace-nowrap dark:text-slate-300">
                  {currentUser.fullName}
                </span>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  aria-label="Đăng xuất"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Đăng xuất</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthReason(undefined);
                  setAuthModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0B5CAD] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap hover:bg-[#094a8a]"
              >
                <User className="h-3.5 w-3.5" />
                {needsSetup ? 'Thiết lập Admin' : 'Đăng nhập'}
              </button>
            )}
          </div>
        </header>

        {/* Page Body */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
          <p className="no-print mb-5 text-xs text-slate-500 dark:text-slate-400">
            {activeMeta.subtitle}
          </p>

          {section === 'overview' && (
            <OverviewView
              boilers={boilers}
              nowMs={nowMs}
              loading={loadingOverview}
              onSelectBoiler={(id) => {
                setSelectedBoilerId(id);
                setSection('live');
              }}
              onOpenAlerts={() => setSection('alerts')}
              onToggleSimMode={handleToggleSimMode}
            />
          )}

          {section === 'live' && (
            <LiveView
              boilers={boilers}
              selectedBoilerId={selectedBoilerId}
              nowMs={nowMs}
              isDark={isDark}
              onSelectBoiler={setSelectedBoilerId}
              onToggleSimMode={handleToggleSimMode}
            />
          )}

          {section === 'history' && (
            <HistoryView
              boilers={boilers}
              selectedBoilerId={selectedBoilerId}
              isDark={isDark}
              onSelectBoiler={setSelectedBoilerId}
            />
          )}

          {section === 'alerts' && (
            <AlertsView
              boilers={boilers}
              alerts={alerts}
              webhooks={webhooks}
              currentUser={currentUser}
              token={authToken}
              onRefresh={async () => {
                await Promise.all([loadAlertsAndWebhooks(), loadOverview(), loadAdmin()]);
              }}
              onRequireAuth={handleRequireAuth}
            />
          )}

          {section === 'reports' && <ReportsView />}

          {section === 'devices' && (
            <DevicesView
              boilers={boilers}
              devices={devices}
              sensorCells={sensorCells}
              maintenanceLogs={maintenanceLogs}
              currentUser={currentUser}
              token={authToken}
              onRefresh={async () => {
                await Promise.all([loadDevices(), loadAdmin()]);
              }}
              onRequireAuth={handleRequireAuth}
            />
          )}

          {section === 'admin' && (
            <AdminView
              users={users}
              auditLogs={auditLogs}
              systemInfo={systemInfo}
              currentUser={currentUser}
              token={authToken}
              onRefresh={loadAdmin}
              onRequireAuth={handleRequireAuth}
            />
          )}
        </main>
      </div>

      <AuthModal
        open={authModalOpen}
        needsSetup={needsSetup}
        envOverride={envOverride}
        reason={authReason}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
