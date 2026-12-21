export type FiringStatus = 'FIRING' | 'MODULATING' | 'STANDBY' | 'STOPPED' | 'LOCKOUT';
export type GasType = 'co' | 'nox' | 'so2';
export type ConcentrationUnit = 'ppm' | 'mg_nm3';
export type UserRole = 'ADMIN' | 'OPERATOR' | 'VIEWER';
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'CLOSED';
export type AlertSeverity = 'WARNING' | 'CRITICAL' | 'INFO';
export type AlertType =
  | 'EMISSION'
  | 'TEMPERATURE'
  | 'DTI_DISCONNECT'
  | 'ROUTER_5G_LOSS'
  | 'FLATLINE'
  | 'LOCKOUT';

export interface BoilerSummary {
  id: string;
  code: string;
  name: string;
  location: string;
  fuelType: string;
  capacityLabel: string;
  refO2Pct: number;
  online: boolean;
  firingStatus: FiringStatus;
  burnerLoadPct: number;
  fuelServoPct: number;
  airServoPct: number;
  errorCode: string;
  lockoutStatus: boolean;
  lockoutReason: string;
  dtiConnected: boolean;
  router5gConnected: boolean;
  simMode: 'NORMAL' | 'STALE' | 'HIGH_NOX' | 'FLATLINE_CO';
  lastUpdatedAt: string;
  openAlertsCount: number;
  latest: {
    o2Pct: number;
    coPpm: number;
    noxPpm: number;
    so2Ppm: number;
    flueTempC: number;
    efficiencyPct: number;
    ts: string;
  };
  thresholds: BoilerThreshold;
}

export interface BoilerThreshold {
  boilerId: string;
  o2Min: number;
  o2Max: number;
  coWarn: number;
  coCrit: number;
  noxWarn: number;
  noxCrit: number;
  so2Warn: number;
  so2Crit: number;
  tempWarn: number;
  tempCrit: number;
  staleTimeoutSec: number;
  flatlineMinutes: number;
  updatedAt: string;
  updatedBy: string;
}

export interface TelemetryPoint {
  ts: string;
  o2Pct: number;
  coPpm: number;
  noxPpm: number;
  so2Ppm: number;
  flueTempC: number;
  efficiencyPct: number;
  loadPct: number;
  fuelServoPct: number;
  airServoPct: number;
}

export interface AlertItem {
  id: number;
  boilerId: string;
  boilerCode: string;
  boilerName: string;
  type: AlertType;
  severity: AlertSeverity;
  parameter: string;
  message: string;
  valueText: string;
  status: AlertStatus;
  createdAt: string;
  ackedAt: string | null;
  ackedBy: string | null;
  ackNote: string | null;
  closedAt: string | null;
}

export interface WebhookConfig {
  id: string;
  channel: 'EMAIL' | 'TELEGRAM' | 'ZALO_OA';
  name: string;
  enabled: boolean;
  endpointUrl: string;
  recipient: string;
  updatedAt: string;
}

export interface DeviceItem {
  id: string;
  boilerId: string;
  boilerCode: string;
  role: 'COLLECTOR' | 'ROUTER' | 'DTI' | 'EGA_EVO' | 'MK8';
  model: string;
  serialNo: string;
  firmware: string;
  ipVpn: string;
  protocol: string;
  status: 'ONLINE' | 'DEGRADED' | 'OFFLINE';
  rssiDbm: number | null;
  signalLabel: string;
  lastSeenAt: string;
  notes: string;
}

export interface SensorCellItem {
  id: string;
  boilerId: string;
  boilerCode: string;
  gasType: string;
  serialNo: string;
  installedAt: string;
  calibratedAt: string;
  nextCalAt: string;
  replaceDueAt: string;
  healthPct: number;
  status: 'GOOD' | 'DUE_SOON' | 'EXPIRED';
}

export interface MaintenanceLogItem {
  id: number;
  boilerId: string;
  boilerCode: string;
  deviceId: string;
  actionType: 'CALIBRATION' | 'CELL_REPLACE' | 'PREVENTIVE' | 'REPAIR';
  performedAt: string;
  performedBy: string;
  summary: string;
  certificateNo: string;
  nextDueAt: string | null;
}

export interface UserItem {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  hasPassword: boolean;
}

export interface AuditLogItem {
  id: number;
  actorName: string;
  actorRole: string;
  action: string;
  target: string;
  detail: string;
  createdAt: string;
}

export interface AuthState {
  needsSetup: boolean;
  envOverride: boolean;
  user: UserItem | null;
  token: string | null;
}

export interface ReportRow {
  boilerId: string;
  boilerCode: string;
  boilerName: string;
  refO2Pct: number;
  dataValidityPct: number;
  expectedSamples: number;
  validSamples: number;
  metrics: {
    o2: { avg: number; max: number; min: number; exceedPct: number; limit: number; unit: string };
    co: { avg: number; max: number; min: number; exceedPct: number; limit: number; unit: string };
    nox: { avg: number; max: number; min: number; exceedPct: number; limit: number; unit: string };
    so2: { avg: number; max: number; min: number; exceedPct: number; limit: string | number; unit: string };
    temp: { avg: number; max: number; min: number; exceedPct: number; limit: number; unit: string };
    efficiency: { avg: number; max: number; min: number };
  };
}

export interface SystemInfo {
  dbMode: 'TURSO_REMOTE' | 'LOCAL_SQLITE';
  dbLabel: string;
  renderReady: boolean;
  ingestKeyConfigured: boolean;
  serverTime: string;
  simulatorRunning: boolean;
}

export interface RouterConfig {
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
  apiKeyConfigured: boolean;
  apiKeyPrefix: string;
  apiKeyUpdatedAt: string | null;
  updatedAt: string;
  updatedBy: string;
}

export interface CollectorStatusItem {
  boilerId: string;
  lastIngestAt: string;
  lastBatchSize: number;
  bufferedReplayed: number;
  routerRsrpDbm: number | null;
  activeSim: string;
  dtiLatencyMs: number | null;
  firmwareVersion: string;
}

export interface RouterConfigResponse {
  config: RouterConfig;
  collectorStatus: CollectorStatusItem | null;
  envKeyConfigured: boolean;
  effectiveIngestUrl: string;
  effectiveBatchUrl: string;
  healthUrl: string;
  envSnippet: string;
}

export type NavSection =
  | 'overview'
  | 'live'
  | 'history'
  | 'alerts'
  | 'reports'
  | 'devices'
  | 'admin';
