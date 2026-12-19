import type { OverviewField, OverviewLayout } from './overview'

export type TimerM1 = {
  enabled: boolean | null
  max_kw: number | null
  window: { start: number; end: number; days: number } | null
  stale: boolean
}
export type GiraOption = { layout_key: string; name: string; object_key: string; icon?: string }
export type GiraItem = { id: number; layout_key: string; name: string; icon?: string; decimals?: number | null; unit: string; value: string | number | null; timestamp: string | null; quality: string }
export type HistorySettings = { enabled: boolean; retention_days: number; fields: { register: number; label: string; unit: string }[] }
export type HistoryPoint = { time: string; value: number; min?: number; max?: number; source?: string }
export type HistorySeries = { label: string; unit: string; points: HistoryPoint[]; step_seconds?: number }
export type TransportId = 'cloud' | 'standard_modbus' | 'display_modbus' | 'warmlink_raw'
export type Metric = { value: number | string; unit: string; raw: number | null; quality: string; timestamp: string; source_code?: string; label?: string } | null
export type Dashboard = {
  transport: TransportId
  status: 'online' | 'partial' | 'unavailable'
  timestamp: string
  error: string | null
  device_name?: string
  metrics: Record<'power' | 'mode' | 'flow' | 'tank' | 'outdoor' | 'return' | 'supply' | 'target' | 'base_target' | 'silent' | 'compressor_frequency' | 'electrical_power' | 'thermal_power' | 'cop' | 'pump_pwm', Metric> & Partial<Record<Exclude<OverviewField, 'spread'> | 'silent_request', Metric>>
  live_supported: boolean
}
export type Transport = { id: TransportId; name: string; configured: boolean; read_supported: boolean; reason: string }
export type Register = {
  register: number
  code: string
  group: string
  name: string
  description: string
  unit: string
  type: string
  mode: string
  read_transport?: TransportId | null
  write_available: boolean
  value_map: Record<string,string>
  bit_map?: Record<string,string>
  display_code?: string
  byte_fields?: Partial<Record<'low' | 'high', {
    code?: string; name?: string; description?: string; value_map?: Record<string, string>
  }>>
  last?: RegisterValue | null
  cloud?: {code:string;value:string|number;unit:string;timestamp:string;quality:string;display_value?:string|null}|null
}
export type RegisterValue = { register: number; raw: number | null; value: string | number; unit: string; transport: string; timestamp: string; quality: string;edit_value?:string|number;display_value?:string|null;code?:string;name?:string;group?:string }
export type LteScan = {status:'idle'|'running'|'complete'|'partial'|'error';completed:number;total:number;error:string|null}
export type LanAccess = { enabled: boolean; hosts: string[]; configured_hosts: string[]; proxy_ips: string[] }
export type ConnectionState = {connected:boolean;mode:string;error:string|null;last_rx:number|null;lease_seconds:number;pending_read?:{register:number;count:number;age_seconds:number;ambiguous:boolean}|null}
export type LteSnapshot = {values:Record<string,RegisterValue>;metrics:Partial<Dashboard['metrics']>;connection:ConnectionState;scan:LteScan;removed?:string[];reset?:boolean}

export type CloudConfigStatus = {
  configured: boolean
  username_configured: boolean
  password_configured: boolean
  device_configured: boolean
  storage: string
  admin_enabled: boolean
}
export type UpdateStatus = {
  version?:string;available_version?:string|null;channel?:string;update_mode?:string;notes_url?:string|null;build_consistent?:boolean
  check_status?: 'checked' | 'unavailable' | 'building' | 'paused'
  installed: boolean
  current: string | null
  deployed: string | null
  remote: string | null
  remote_build: string | null
  build_ready: boolean
  update_available: boolean
  pending: boolean
  running: boolean
  last_result: string | null
}
export type SpecialDialog = {
  registers?: number[]
  local_registers?: number[]
  curve_points?: {outdoor:number;register:number}[]
  id: string
  title: string
  description: string
  codes: string[]
  count: number
  read_only: boolean
}
export type CloudRow = {
  description?: string
  code: string
  name: string
  register: number | null
  group: string
  kind: string
  unit: string
  confidence: string
  value: string | number | null
  display_value: string | null
  timestamp: string | null
  quality: string
  supported: boolean
}
export type CloudValues = {
  items: CloudRow[]
  total: number
  supported: number
  status: string
  progress: number
  last_scan: number
  error: string | null
}
export type CloudWriteResult = {
  status: 'confirmed' | 'unchanged' | 'rejected' | 'unconfirmed'
  confirmed: boolean
  code: string
  value?: number
  message?: string
}
export type CloudLog = {time: string; kind: string; message: string; count?: number}
export type CloudAccount = {username: string; device_code: string}

export type CloudDevice = {
  deviceCode: string
  deviceNickName?: string
  deviceName?: string
  model?: string
  custModel?: string
  deviceStatus?: string | number
  isFault?: boolean
  dtuSoftwareVer?: string
  dtuSignalIntensity?: number | string
  isShared?: boolean
  houseName?: string
  houseRoleType?: string
}

export function errorMessage(body: unknown, status: number): string {
  function describe(value: unknown): string {
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.map(describe).filter(Boolean).join('; ')
    if (value && typeof value === 'object') {
      const item = value as Record<string, unknown>
      if (item.detail) return describe(item.detail)
      if (item.msg || item.message || item.error) {
        const location = Array.isArray(item.loc) ? item.loc.filter(x => x !== 'body').join('.') : ''
        return (location ? location + ': ' : '') + describe(item.msg || item.message || item.error)
      }
    }
    return ''
  }
  return describe(body) || 'Anfrage fehlgeschlagen (HTTP ' + status + ')'
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export function isTemporaryUpdateError(error: unknown): boolean {
  return error instanceof ApiError
    ? [502, 503, 504].includes(error.status)
    : error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError')
}

// Vue number inputs emit numbers even without an explicit .number modifier.
export function writeValueText(value: string | number): string {
  return String(value).trim()
}

async function post<T>(path: string, body: object): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Offline: Anfrage nicht gesendet. Bitte zuerst die Verbindung wiederherstellen.')
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-FoxAir-Admin': '1' },
    body: JSON.stringify(body), cache: 'no-store', credentials: 'same-origin'
  })
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { detail?: string }
    throw new ApiError(errorMessage(data, response.status), response.status)
  }
  return await response.json() as T
}

async function get<T>(path: string): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), path.startsWith('/api/dashboard') ? 55000 : 15000)
  try {
    const response = await fetch(path, { signal: controller.signal, headers: { Accept: 'application/json' }, cache: 'no-store' })
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { detail?: string }
      throw new ApiError(errorMessage(body, response.status), response.status)
    }
    return await response.json() as T
  } finally {
    clearTimeout(timer)
  }
}
export type WarmlinkConfig = {medium?:'tcp'|'serial';serial_device?:string;baudrate?:number;idle_timeout_seconds?:number;browser_timeout_seconds?:number;connection_mode:'on_demand'|'browser'|'permanent';host:string;port:number;enabled:boolean;slave:number}
export type TimerSource = {transport:TransportId;timestamp:string;stale:boolean}
export type TimerSnapshot = {values:Record<string,number>;transport:TransportId;kind:string
  sources?:Record<string,TimerSource>;read_only?:boolean}
export type CameraSettings = {
  enabled: boolean
  url: string
  mode: 'jpeg' | 'mjpeg'
  interval_ms: number
}
export const api = {
  cameraSettings: () => get<CameraSettings>('/api/camera/settings'),
  saveCamera: (settings: CameraSettings) => post<CameraSettings>('/api/camera/settings', settings),
  writeParameter:(register:number,transport:TransportId,value:string,expected:string,expected_transport?:string,curve_edit?:boolean)=>post<CloudWriteResult>('/api/parameters/'+register+'/write',{transport,value,expected,expected_transport,curve_edit}),
  refreshParameters:(transport:TransportId,registers:number[])=>post<{values:Record<string,RegisterValue>;updated:number;status:string}>('/api/parameters/refresh',{transport,registers}),
  lastValues:()=>get<{values:Record<string,RegisterValue>}>('/api/last-values'),
  lteSnapshot:()=>get<LteSnapshot>('/api/warmlink/state'),
  lteScan:()=>post<LteScan>('/api/warmlink/scan',{}),
  cloudEnum: (key:string)=>post<{items:Record<string,string>[]}>('/api/cloud/service-enum',{key}),
  cloudInsight: (kind:'ota'|'metadata'|'ai')=>post<{checked_at:string;cached:boolean;available?:boolean;count?:number;items?:Record<string,string>[];source?:string;frequency_supported?:boolean|null;ai_enabled?:boolean|null;sg_supported?:boolean|null;sg_mode?:number|null}>('/api/cloud/insights/'+kind,{}),
  cloudHistory: (address:string,start:string,end:string,frequency:string)=>post<{checked_at:string;cached:boolean;unit:string;points:{time:string;value:number;incomplete:boolean}[]}>('/api/cloud/history',{address,start,end,frequency,time_zone:1}),
  displaySnapshot: () => get<LteSnapshot>('/api/local/display_modbus/state'),
  standardLease: () => post<{ ok: boolean }>('/api/local/standard_modbus/lease', {}),
  displayLease: () => post<object>('/api/local/display_modbus/lease',{}),
  displayScan: () => post<LteScan>('/api/local/display_modbus/scan',{}),
  busLease: () => post<object>('/api/warmlink/lease',{}),
  passiveDashboard: () => get<Dashboard>('/api/dashboard?transport=warmlink_raw&passive=true'),
  busConnection: () => get<{connected:boolean;mode:string;error:string|null;last_rx:number|null;lease_seconds:number;observed:Record<string,{raw:number;age_seconds:number}>}>('/api/warmlink/connection'),
  timerM1: (transport: TransportId) => get<TimerM1>('/api/timers/m1/summary?transport=' + encodeURIComponent(transport)),
  timerRead: (kind:string,transport:TransportId) => get<TimerSnapshot>('/api/timers/'+kind+'?transport='+encodeURIComponent(transport)),
  timerWrite: (kind:string,transport:TransportId,values:Record<string,number>,expected:Record<string,number>) => post<{confirmed:boolean;status:string;values?:Record<string,number>;message?:string}>('/api/timers/'+kind,{transport,values,expected}),
  warmlinkConfig: () => post<WarmlinkConfig>('/api/warmlink/config', {}),
  saveWarmlinkConfig: (config: WarmlinkConfig) => post<WarmlinkConfig>('/api/warmlink/config/save', config),
  warmlinkWrite: (code:'Power'|'Mode'|'R02',value:string,expected:string) => post<CloudWriteResult>('/api/warmlink/write',{code,value,expected}),
  pauseTransport: (paused: boolean) => post<{transport:TransportId;revision:number;paused:boolean}>('/api/transport/pause', {paused}),
  activeTransport: () => get<{transport:TransportId;revision:number;paused?:boolean}>('/api/transport'),
  selectTransport: (transport:TransportId) => post<{transport:TransportId;revision:number}>('/api/transport',{transport}),
  health: () => get<{ ok: boolean; version: string }>('/api/health'),
  transports: () => get<{ items: Transport[]; live_supported: boolean }>('/api/transports'),
  dashboard: (transport: TransportId, live = false) => get<Dashboard>('/api/dashboard?transport=' + encodeURIComponent(transport) + (live ? '&live=true' : '')),
  registerGroups: (parametersOnly = false) => get<{ items: { group: string; count: number }[] }>('/api/register-groups' + (parametersOnly ? '?parameters_only=true' : '')),
  registers: (query: string, group = '', favorites?: number[], parametersOnly = false) => {
    const parameters = new URLSearchParams({query,group,limit:'200'})
    if(favorites!==undefined){parameters.set('favorites_only','true');for(const id of favorites)parameters.append('favorite',String(id))}
    if(parametersOnly)parameters.set('parameters_only','true')
    return get<{items:Register[];catalog_size:number}>('/api/registers?'+parameters)
  },
  adminSession: () => get<{ authenticated: boolean; role: string; username?: string; sso_available?: boolean; lan_http?: boolean }>('/api/admin/session'),
  overview: () => get<OverviewLayout>('/api/overview'),
  saveOverview: (layout: OverviewLayout) => post<OverviewLayout>('/api/overview', layout),
  giraOverviewOptions: () => post<{items: GiraOption[]}>('/api/expert/gira/overview-options', {}),
  historySettings: () => get<HistorySettings>('/api/history/local/settings'),
  saveHistorySettings: (enabled: boolean, retention_days: number) => post<HistorySettings>('/api/history/local/settings', { enabled, retention_days }),
  exportHistory: async (start: string, end: string) => {
    const query = new URLSearchParams({start,end})
    const response = await fetch('/api/history/local/export?' + query, {headers: {'X-FoxAir-Admin':'1'}, cache:'no-store'})
    if (!response.ok) throw new Error(errorMessage(await response.json().catch(() => ({})), response.status))
    return response.blob()
  },
  latestDefrost: () => get<{finished_at: string | null}>('/api/history/local/defrost/latest'),
  defrostHistory: (days: number) => get<{events: {start: string; duration_seconds: number}[]}>('/api/history/local/defrost?' + new URLSearchParams({days: String(days)})),
  localHistory: (register: number, days: number) => get<HistorySeries>('/api/history/local?' + new URLSearchParams({ register: String(register), days: String(days) })),
  lanAccess: () => post<LanAccess>('/api/admin/lan-access', {}),
  saveLanAccess: (hosts: string[], proxy_ips: string[]) => post<LanAccess>('/api/admin/lan-access/save', {hosts, proxy_ips}),
  adminSsoLogin: () => post<{ authenticated: boolean; role: string; username?: string; sso_available?: boolean }>('/api/admin/sso/login', {}),
  adminLogin: (admin_password: string, username = "admin") =>
    post<{ authenticated: boolean; role: string; username?: string }>('/api/admin/login', { admin_password, username }),
  adminLogout: () =>
    post<{ authenticated: boolean; role: string; username?: string }>('/api/admin/logout', {}),
  writeSilent: (transport: TransportId, enabled: boolean, expected: number) =>
    transport === 'cloud'
      ? post<CloudWriteResult>('/api/cloud/silent', { enabled, expected })
      : post<CloudWriteResult>('/api/local/silent', { transport, enabled, expected }),
  cloudWrite: (code: 'Power' | 'Mode' | 'R02', value: string, expected: string) =>
    post<CloudWriteResult>('/api/cloud/write', { code, value, expected }),
  cloudStatus: () => get<CloudConfigStatus>('/api/cloud/config'),
  cloudSave: (admin_password: string, username: string, password: string, device_code: string) =>
    post<CloudConfigStatus>('/api/cloud/config', { admin_password, username, password, device_code }),
  cloudDevices: (username: string, password: string) =>
    post<{ items: CloudDevice[]; count: number }>('/api/cloud/devices', { username, password }),
  cloudDeviceStatus: (admin_password: string) =>
    post<{ status: Record<string, string | number | boolean | null> }>('/api/cloud/device-status', { admin_password }),
  cloudAccount: (admin_password: string) =>
    post<CloudAccount>('/api/cloud/account', { admin_password }),
  cloudLogs: () => get<{ items: CloudLog[] }>('/api/cloud/logs'),
  cloudValues: () => get<CloudValues>('/api/cloud/values'),
  updateStatus: () => get<UpdateStatus>('/api/update/status'),
  requestUpdate: (admin_password: string) =>
    post<{requested:boolean}>('/api/update/request', {admin_password}),
  specialDialogs: () => get<{items: SpecialDialog[]}>('/api/cloud/dialogs'),
  refreshSpecialDialog: (id: string) =>
    post<{updated:boolean;reason?:string;count:number;unsupported?:number}>(
      '/api/cloud/dialogs/' + encodeURIComponent(id) + '/refresh', {}
    ),
  cloudScan: (admin_password: string) =>
    post<{ started: boolean; reason?: string; count?: number }>('/api/cloud/scan', { admin_password }),
  read: (register: number, transport: TransportId) =>
    get<RegisterValue>('/api/registers/' + register + '/read?transport=' + encodeURIComponent(transport)),
}
