/* ImmortalWrt / OpenWrt JS LuCI2 adapter.
 *
 * Everything goes through the ubus JSON-RPC endpoint (/ubus):
 *   system.board / system.info / luci.getCPUUsage / luci.getCPUInfo
 *   luci.getConntrackList / luci.getProcessList / luci.getRealtimeStats
 *   luci-rpc.getDHCPLeases / luci-rpc.getNetworkDevices
 *   network.interface dump, rc.list, rpc-sys.packagelist, uci.get, file.read
 */

import { fetchMaybeJson, performRequest } from './transport'
import { ubusCall, ubusReadFile } from './ubus'
import {
  clamp,
  formatBytes,
  computeRateFromCounters,
  parseCpuUsagePercent,
  parseLoadAverage,
  parseCpuCores,
  parseCpuModel,
  extractIpList,
  pickPrimaryPublicIp,
  normalizeLeaseItem,
  normalizeLease6Item,
  normalizeProcessEntry
} from './util'

const safe = (promise) => promise.catch(() => null)

function getInterfaces(dump) {
  return Array.isArray(dump?.interface) ? dump.interface : []
}

function hasDefaultRoute(iface) {
  return (
    Array.isArray(iface?.route) &&
    iface.route.some((route) => String(route.target) === '0.0.0.0' && Number(route.mask) === 0)
  )
}

/**
 * Pick the "wan-ish" interfaces. Real routers have `wan` / `wan6`; on a LAN
 * only device (like the ImmortalWrt VM) fall back to the interface carrying
 * the default route.
 */
function resolveUplinkInterfaces(list) {
  const wan = list.find((item) => item.interface === 'wan') || null
  const wan6 = list.find((item) => item.interface === 'wan6') || null

  if (wan || wan6) return { wan, wan6 }

  const fallback = list.find(hasDefaultRoute) || list.find((item) => item.interface === 'lan') || null
  return { wan: fallback, wan6: null }
}

function ifaceDevice(iface) {
  if (!iface) return ''
  return iface.l3_device || iface.device || iface.interface || ''
}

function statsForIface(iface, devices) {
  const dev = ifaceDevice(iface)
  if (!dev || !devices) return null
  return devices[dev]?.stats || null
}

function normalizeInterfaceFromDump(iface, devices) {
  const devName = ifaceDevice(iface) || iface.interface
  const stats = statsForIface(iface, devices) || {}
  const prefix = Array.isArray(iface['ipv6-prefix']) ? iface['ipv6-prefix'][0] : null

  return {
    id: iface.interface,
    name: iface.interface,
    ifname: devName,
    isUp: Boolean(iface.up),
    rxBytes: Number(stats.rx_bytes) || 0,
    txBytes: Number(stats.tx_bytes) || 0,
    rxPackets: Number(stats.rx_packets) || 0,
    txPackets: Number(stats.tx_packets) || 0,
    uptime: Number(iface.uptime) || 0,
    proto: String(iface.proto || ''),
    ip4addrs: extractIpList(iface['ipv4-address']),
    ip6addrs: extractIpList(iface['ipv6-address']),
    ip6prefix: prefix?.address ? String(prefix.address) : '',
    sampledAt: Date.now()
  }
}

function formatUnixTime(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return ''
  const date = new Date(value * 1000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/* ── overview ────────────────────────────────────────────────────────── */

export async function fetchOverviewStatus() {
  const [board, info, cpuUsage, cpuInfo, conntrack, conntrackMaxText, leases, dump] = await Promise.all([
    safe(ubusCall('system', 'board')),
    ubusCall('system', 'info'),
    safe(ubusCall('luci', 'getCPUUsage')),
    safe(ubusCall('luci', 'getCPUInfo')),
    safe(ubusCall('luci', 'getConntrackList')),
    safe(ubusReadFile('/proc/sys/net/netfilter/nf_conntrack_max')),
    safe(ubusCall('luci-rpc', 'getDHCPLeases')),
    safe(ubusCall('network.interface', 'dump'))
  ])

  const memory = info?.memory || {}
  const memoryTotal = Number(memory.total) || 0
  const memoryAvailable = Number(memory.available) || Number(memory.free) || 0
  const memoryUsed = Math.max(0, memoryTotal - memoryAvailable)
  const memoryPercent = memoryTotal > 0 ? clamp(Math.round((memoryUsed / memoryTotal) * 100), 0, 100) : null

  const loadArray = Array.isArray(info?.load) ? info.load : []
  const loadOne = parseLoadAverage(loadArray[0])
  const loadFive = parseLoadAverage(loadArray[1])
  const loadFifteen = parseLoadAverage(loadArray[2])

  const cpuInfoText = String(cpuInfo?.cpuinfo || '')
  const cpuModel =
    parseCpuModel(board?.system) ||
    parseCpuModel(String(cpuInfoText.split(' x ')[0] || '')) ||
    null

  const connList = Array.isArray(conntrack?.result) ? conntrack.result : []
  const connMax = Number(String(conntrackMaxText || '').trim()) || 0

  const leaseList = Array.isArray(leases?.dhcp_leases) ? leases.dhcp_leases : []
  const lease6List = Array.isArray(leases?.dhcp6_leases) ? leases.dhcp6_leases : []

  const normalizedLeases = leaseList.map((item, i) => normalizeLeaseItem(item, i)).filter(Boolean)
  const normalizedLeases6 = lease6List.map((item, i) => normalizeLease6Item(item, i)).filter(Boolean)

  const list = getInterfaces(dump)
  const { wan } = resolveUplinkInterfaces(list)
  const lan = list.find((item) => item.interface === 'lan') || null

  const wanIp4 = Array.isArray(wan?.['ipv4-address']) ? wan['ipv4-address'][0]?.address : ''
  const wanRoute = Array.isArray(wan?.route)
    ? wan.route.find((route) => String(route.target) === '0.0.0.0' && Number(route.mask) === 0)
    : null
  const wanDns = Array.isArray(wan?.['dns-server']) ? wan['dns-server'] : []

  const release = board?.release || {}
  const releaseDescription =
    String(release.description || '').trim() ||
    [release.distribution, release.version, release.revision].filter(Boolean).join(' ')

  return {
    sampledAt: Date.now(),
    conncount: connList.length,
    connmax: connMax,
    cpuModel,
    openwrtVersion: releaseDescription || null,
    hostModel: board?.model || null,
    hostName: board?.hostname || null,
    firmwareVersion: releaseDescription || null,
    kernelVersion: board?.kernel || null,
    cpuCores: parseCpuCores(cpuInfoText, board?.system),
    cpuPercent: parseCpuUsagePercent(cpuUsage?.cpuusage),
    loadOne,
    loadFive,
    loadFifteen,
    memoryPercent,
    memoryText: memoryTotal > 0 ? `${formatBytes(memoryUsed)} / ${formatBytes(memoryTotal)}` : null,
    wan: {
      proto: wan?.proto || '-',
      ipaddr: wanIp4 || '-',
      gateway: wanRoute?.nexthop || '-',
      uptime: Number(wan?.uptime) || 0,
      dns: wanDns,
      ifname: ifaceDevice(wan),
      link: ''
    },
    wan6: {
      proto: '-',
      ipaddr: '-',
      uptime: 0,
      ifname: '',
      link: ''
    },
    leaseCount: normalizedLeases.length,
    leases: normalizedLeases,
    lease6Count: normalizedLeases6.length,
    leases6: normalizedLeases6,
    lan: {
      name: ifaceDevice(lan) || '-',
      speedMbps: 0,
      duplex: 0,
      status: lan?.up ? 1 : 0
    },
    wanDownMbps: null,
    wanUpMbps: null,
    localtime: formatUnixTime(info?.localtime),
    uptime: Number(info?.uptime) || 0
  }
}

/* ── interface traffic rates ─────────────────────────────────────────── */

let previousIfaceTrafficSample = null

export function resetJsLuci2Session() {
  previousIfaceTrafficSample = null
}

export async function fetchIfaceTrafficRates() {
  const [dump, devices] = await Promise.all([
    ubusCall('network.interface', 'dump').catch(() => null),
    ubusCall('luci-rpc', 'getNetworkDevices').catch(() => null)
  ])

  const list = getInterfaces(dump)
  const { wan, wan6 } = resolveUplinkInterfaces(list)

  const wanStats = statsForIface(wan, devices) || {}
  const wan6Stats = statsForIface(wan6, devices) || {}

  const now = Date.now()
  const sample = {
    ts: now,
    wanRx: Number(wanStats.rx_bytes) || 0,
    wanTx: Number(wanStats.tx_bytes) || 0,
    wan6Rx: Number(wan6Stats.rx_bytes) || 0,
    wan6Tx: Number(wan6Stats.tx_bytes) || 0
  }

  if (!previousIfaceTrafficSample) {
    previousIfaceTrafficSample = sample
    return { wanDownMbps: 0, wanUpMbps: 0, wan6DownMbps: 0, wan6UpMbps: 0, sampledAt: now }
  }

  const prev = previousIfaceTrafficSample
  const seconds = Math.max(1, (now - prev.ts) / 1000)
  previousIfaceTrafficSample = sample

  return {
    wanDownMbps: clamp(computeRateFromCounters(prev.wanRx, sample.wanRx, seconds) || 0, 0, 5000),
    wanUpMbps: clamp(computeRateFromCounters(prev.wanTx, sample.wanTx, seconds) || 0, 0, 5000),
    wan6DownMbps: clamp(computeRateFromCounters(prev.wan6Rx, sample.wan6Rx, seconds) || 0, 0, 5000),
    wan6UpMbps: clamp(computeRateFromCounters(prev.wan6Tx, sample.wan6Tx, seconds) || 0, 0, 5000),
    sampledAt: now
  }
}

/* ── realtime ────────────────────────────────────────────────────────── */

export async function fetchRealtimeConnections() {
  const payload = await ubusCall('luci', 'getConntrackList')
  const list = Array.isArray(payload?.result) ? payload.result : []
  return { value: list.length, sampledAt: Date.now() }
}

export async function fetchRealtimeBandwidth() {
  const dump = await ubusCall('network.interface', 'dump').catch(() => null)
  const { wan } = resolveUplinkInterfaces(getInterfaces(dump))
  const device = ifaceDevice(wan) || 'eth0'

  const payload = await ubusCall('luci', 'getRealtimeStats', { mode: 'interface', device })
  const rows = Array.isArray(payload?.result) ? payload.result : []

  // [ts, rx_bytes, rx_packets, tx_bytes, tx_packets]
  const last = rows.length >= 1 ? rows[rows.length - 1] : null
  const prev = rows.length >= 2 ? rows[rows.length - 2] : null

  if (!last || !prev) return { downMbps: 0, upMbps: 0, sampledAt: Date.now() }

  const dt = Math.max(1, Number(last[0]) - Number(prev[0]))
  const down = (Number(last[1]) - Number(prev[1])) * 8 / dt / 1_000_000
  const up = (Number(last[3]) - Number(prev[3])) * 8 / dt / 1_000_000

  return {
    downMbps: clamp(Math.max(0, down), 0, 5000),
    upMbps: clamp(Math.max(0, up), 0, 5000),
    sampledAt: Date.now()
  }
}

export async function fetchSystemSnapshot(cpuCoresGuess = 4) {
  const [board, info, usage] = await Promise.all([
    safe(ubusCall('system', 'board')),
    ubusCall('system', 'info'),
    safe(ubusCall('luci', 'getCPUUsage'))
  ])

  const memory = info?.memory || {}
  const memoryTotal = Number(memory.total) || 0
  const memoryUsed = Math.max(0, memoryTotal - (Number(memory.available) || Number(memory.free) || 0))

  let cpuLoadPercent = null
  if (Array.isArray(info?.load) && info.load.length) {
    const oneMinute = parseLoadAverage(info.load[0])
    if (oneMinute !== null) {
      cpuLoadPercent = clamp(Math.round((oneMinute / Math.max(1, cpuCoresGuess)) * 100), 0, 100)
    }
  }
  const usagePercent = parseCpuUsagePercent(usage?.cpuusage)
  if (usagePercent !== null) cpuLoadPercent = usagePercent

  return {
    cpuModel: parseCpuModel(board?.system) || null,
    cpuLoadPercent,
    memoryPercent: memoryTotal > 0 ? clamp(Math.round((memoryUsed / memoryTotal) * 100), 0, 100) : null,
    memoryText: memoryTotal > 0 ? `${formatBytes(memoryUsed)} / ${formatBytes(memoryTotal)}` : null
  }
}

/* ── processes / startup ─────────────────────────────────────────────── */

export async function fetchTopProcesses() {
  const payload = await ubusCall('luci', 'getProcessList')
  const rows = Array.isArray(payload?.result) ? payload.result : []
  const items = rows.map((entry, index) => normalizeProcessEntry(entry, index)).filter(Boolean)

  if (!items.length) throw new Error('无法解析进程列表')

  const sorted = [...items].sort((a, b) => {
    if (b.cpu !== a.cpu) return b.cpu - a.cpu
    if (b.mem !== a.mem) return b.mem - a.mem
    return a.pid - b.pid
  })

  return { items: sorted, sampledAt: Date.now() }
}

export async function fetchStartupEntries(limit = 30) {
  const payload = await ubusCall('rc', 'list', {})
  const inits = payload?.inits && typeof payload.inits === 'object' ? payload.inits : payload || {}

  const entries = Object.keys(inits).map((name, index) => {
    const item = inits[name] || {}
    return {
      id: `${name}-${index}`,
      name,
      priority: Number(item.start ?? 0) || 0,
      enabled: Boolean(item.enabled),
      script: `/etc/init.d/${name}`
    }
  })

  const sorted = entries
    .sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : a.name.localeCompare(b.name)))
    .slice(0, limit)

  return { items: sorted, sampledAt: Date.now() }
}

/* ── packages / storage ──────────────────────────────────────────────── */

function storageMetaFromRoot(root) {
  const total = Number(root?.total) || 0
  const free = Number(root?.free) || 0
  const pct = total > 0 ? clamp(Math.round((free / total) * 100), 0, 100) : 0

  return {
    listHint: '来自 system.info.root',
    freeSpacePercent: `${pct}%`,
    freeSpacePercentValue: pct,
    freeSpaceText: `${formatBytes(free * 1024)} / ${formatBytes(total * 1024)}`
  }
}

export async function fetchPackagesStorageMeta() {
  const info = await ubusCall('system', 'info')
  return { ...storageMetaFromRoot(info?.root), sampledAt: Date.now() }
}

export async function fetchInstalledPackages(limit = 2000) {
  const [payload, info] = await Promise.all([
    ubusCall('rpc-sys', 'packagelist'),
    ubusCall('system', 'info').catch(() => null)
  ])

  const packages = payload?.packages && typeof payload.packages === 'object' ? payload.packages : {}
  const items = Object.keys(packages).map((name, index) => ({
    id: `${name}-${index}`,
    name,
    version: String(packages[name] || '-')
  }))

  if (!items.length) throw new Error('无法解析已安装软件包列表')

  const sorted = [...items]
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }))
    .slice(0, limit)

  return {
    ...storageMetaFromRoot(info?.root),
    total: items.length,
    truncated: items.length > limit,
    items: sorted,
    sampledAt: Date.now()
  }
}

/* ── network config (uci) ────────────────────────────────────────────── */

function toList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean)
  const text = String(value ?? '').trim()
  return text ? text.split(/[\s,]+/).filter(Boolean) : []
}

async function uciGet(config, section?) {
  try {
    const payload = await ubusCall('uci', 'get', section ? { config, section } : { config })
    const values = payload?.values
    return values && typeof values === 'object' ? values : null
  } catch {
    return null
  }
}

function splitCidr(value) {
  const text = String(value || '').trim()
  const slash = text.indexOf('/')
  if (slash < 0) return { ip: text, prefix: null }
  return { ip: text.slice(0, slash), prefix: Number(text.slice(slash + 1)) }
}

function prefixToNetmask(prefix) {
  if (!Number.isFinite(prefix) || prefix < 0 || prefix > 32) return '-'
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
  return [24, 16, 8, 0].map((shift) => (mask >>> shift) & 255).join('.')
}

function normalizeNetworkConfig(values) {
  const ipaddrList = toList(values.ipaddr)
  const cidr = splitCidr(ipaddrList[0] || '')
  const explicitNetmask = String(values.netmask || '').trim()
  const netmask = explicitNetmask || (cidr.prefix !== null ? prefixToNetmask(cidr.prefix) : '-')

  return {
    protocol: String(values.proto || '-'),
    ipv4: cidr.ip || '-',
    netmask,
    gateway: String(values.gateway || '-'),
    dns: toList(values.dns),
    ipv6assign: String(values.ip6assign || '-'),
    pppoeUsername: String(values.username || '-'),
    pppoePasswordMasked: values.password ? '******' : '-',
    mtu: String(values.mtu || '-')
  }
}

export async function fetchNetworkLanConfig() {
  const values = (await uciGet('network', 'lan')) || {}
  return { ...normalizeNetworkConfig(values), sampledAt: Date.now() }
}

export async function fetchNetworkWanConfig() {
  const values = (await uciGet('network', 'wan')) || {}
  return { ...normalizeNetworkConfig(values), sampledAt: Date.now() }
}

export async function fetchDhcpLanIpv6Config() {
  const values = (await uciGet('dhcp', 'lan')) || {}

  const ra = String(values.ra || '-').toLowerCase()
  const dhcpv6 = String(values.dhcpv6 || '-').toLowerCase()
  const ndp = String(values.ndp || '-').toLowerCase()

  const toMode = (value) =>
    value === 'relay' ? '中继模式' : value === 'server' ? '服务器模式' : '已禁用'
  const toBoolText = (value) => {
    const v = String(value ?? '').trim().toLowerCase()
    return v === '1' || v === 'true' || v === 'yes' || v === 'on' ? '已启用' : '未启用'
  }

  return {
    designatedMaster: toBoolText(values.master),
    raServiceMode: toMode(ra),
    dhcpv6ServiceMode: toMode(dhcpv6),
    ndpProxyMode: toMode(ndp),
    dhcpv6Mode: toList(values.ra_flags).length ? toList(values.ra_flags).join(' + ') : '-',
    alwaysAdvertiseDefaultRoute: toBoolText(values.ra_default),
    advertisedDnsServers: toList(values.dns),
    advertisedDnsDomains: toList(values.domain),
    sampledAt: Date.now()
  }
}

/* ── interface status ────────────────────────────────────────────────── */

export async function fetchInterfaceStatusByName(ifaceName) {
  const iface = String(ifaceName || '').trim()
  if (!iface) throw new Error('接口名称不能为空')

  const [dump, devices] = await Promise.all([
    ubusCall('network.interface', 'dump'),
    ubusCall('luci-rpc', 'getNetworkDevices').catch(() => null)
  ])

  const list = getInterfaces(dump)
  const target = list.find((item) => String(item.interface || '').toLowerCase() === iface.toLowerCase())
  if (!target) throw new Error(`未找到接口：${iface}`)

  return normalizeInterfaceFromDump(target, devices)
}

export async function fetchInterfaceStatusBatch(ifaceNames = []) {
  const names = Array.from(
    new Set((Array.isArray(ifaceNames) ? ifaceNames : []).map((n) => String(n || '').trim()).filter(Boolean))
  )
  if (!names.length) return []

  const [dump, devices] = await Promise.all([
    ubusCall('network.interface', 'dump'),
    ubusCall('luci-rpc', 'getNetworkDevices').catch(() => null)
  ])

  const list = getInterfaces(dump)

  return names
    .map((name) => list.find((item) => String(item.interface || '').toLowerCase() === name.toLowerCase()))
    .filter(Boolean)
    .map((item) => normalizeInterfaceFromDump(item, devices))
}

export async function fetchPublicNetworkAddresses() {
  const dump = await ubusCall('network.interface', 'dump').catch(() => null)
  const list = getInterfaces(dump)
  const { wan, wan6 } = resolveUplinkInterfaces(list)
  const lan = list.find((item) => item.interface === 'lan') || null

  const ipv4Candidates = [
    ...extractIpList(wan?.['ipv4-address']),
    ...extractIpList(lan?.['ipv4-address'])
  ]
  const ipv6Candidates = [
    ...extractIpList(wan6?.['ipv6-address']),
    ...extractIpList(wan?.['ipv6-address']),
    ...extractIpList(lan?.['ipv6-address'])
  ]

  return {
    ipv4: pickPrimaryPublicIp(ipv4Candidates, 'ipv4'),
    ipv6: pickPrimaryPublicIp(ipv6Candidates, 'ipv6'),
    sampledAt: Date.now()
  }
}

/* ── plugins ─────────────────────────────────────────────────────────── */

function parseOpenClashRateText(rawText) {
  const text = String(rawText || '').trim().toUpperCase()
  if (!text) return 0
  const match = text.match(/([\d.]+)\s*([KMGTP]?)(?:B)?\s*\/\s*S/)
  if (!match) return 0
  const value = Number(match[1])
  if (!Number.isFinite(value) || value < 0) return 0
  const unit = match[2] || ''
  const factorByUnit = {
    '': 1,
    K: 1_000,
    M: 1_000_000,
    G: 1_000_000_000,
    T: 1_000_000_000_000,
    P: 1_000_000_000_000_000
  }
  return (value * (factorByUnit[unit] || 1) * 8) / 1_000_000
}

export async function fetchOpenClashToolbarStatus() {
  // luci-app-openclash exposes a Lua-compat controller endpoint that still
  // works on the JS LuCI (cookie session).
  const payload = await fetchMaybeJson(
    `/cgi-bin/luci/admin/services/openclash/toolbar_show?_=${Math.random()}`
  )

  if (!payload || typeof payload !== 'object') throw new Error('OpenClash toolbar 返回格式无效')

  return {
    downRateMbps: clamp(parseOpenClashRateText(payload.down), 0, 100000),
    upRateMbps: clamp(parseOpenClashRateText(payload.up), 0, 100000),
    downRaw: String(payload.down || ''),
    upRaw: String(payload.up || ''),
    downTotal: String(payload.down_total || '-'),
    upTotal: String(payload.up_total || '-'),
    connections: Number(payload.connections) || 0,
    loadAvg: String(payload.load_avg || '-'),
    mem: String(payload.mem || '-'),
    cpu: String(payload.cpu || '-'),
    sampledAt: Date.now()
  }
}

export async function fetchOpenClashSettings() {
  const values = await uciGet('openclash', 'config')
  if (!values) throw new Error('未找到 OpenClash 配置（openclash.config）')

  const ssl = String(values.dashboard_forward_ssl ?? '').trim().toLowerCase()

  return {
    dashboardPort: String(values.cn_port || '-'),
    dashboardSecret: String(values.dashboard_password || ''),
    dashboardForwardDomain: String(values.dashboard_forward_domain || ''),
    dashboardForwardPort: String(values.dashboard_forward_port || ''),
    dashboardForwardSsl: ssl === '1' || ssl === 'true' || ssl === 'yes' || ssl === 'on',
    sampledAt: Date.now()
  }
}

// Same Lua-compat controller endpoint as lua-luci: `clash` reflects
// uci openclash.config.enable == "1" (the main switch). toolbar_show returns
// all zeros both when stopped and when running idle, so this is the
// authoritative "is OpenClash enabled" signal.
export async function fetchOpenClashConnStatus() {
  const payload = await fetchMaybeJson(
    `/cgi-bin/luci/admin/services/openclash/conn_status?_=${Math.random()}`
  )
  if (!payload || typeof payload !== 'object') throw new Error('OpenClash conn_status 返回格式无效')

  return {
    enabled: payload.clash === true,
    cnPort: String(payload.cn_port || '-')
  }
}

// Same Lua-compat endpoints as lua-luci (openclash ships a Lua controller
// even on JS LuCI builds). See docs/api-adapter.md for the semantics.
export async function fetchOpenClashConfigName() {
  const payload = await fetchMaybeJson(
    `/cgi-bin/luci/admin/services/openclash/config_name?_=${Math.random()}`
  )
  if (!payload || typeof payload !== 'object') throw new Error('OpenClash config_name 返回格式无效')

  const configFiles = Array.isArray(payload.config_name)
    ? payload.config_name.map((entry) => String(entry?.name || entry || '')).filter(Boolean)
    : []

  return {
    activeConfig: String(payload.config_path || ''),
    configFiles
  }
}

export async function enableOpenClashConfig() {
  const { activeConfig } = await fetchOpenClashConfigName()
  if (!activeConfig) throw new Error('OpenClash 尚未选择配置文件，无法启用')

  const body = new URLSearchParams({ config_name: activeConfig })
  const { response, body: parsed } = await performRequest('/cgi-bin/luci/admin/services/openclash/switch_config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  })

  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  if (parsed && typeof parsed === 'object' && parsed.status === 'error') {
    throw new Error(String(parsed.message || 'OpenClash 启用失败'))
  }
  return { ok: true, configName: activeConfig }
}

// The JS LuCI startup page is RPC/token based and the default ubus ACL has no
// method for init.d enable/disable, so remote startup toggling is not
// supported here (read-only list still works via rc.list).
export async function setStartupEntryEnabled() {
  throw new Error('当前固件（JS LuCI）暂不支持在网页中切换启动项')
}

export async function setStartupEntryRunning() {
  throw new Error('当前固件（JS LuCI）暂不支持在网页中切换启动项')
}

async function isServiceRunning(name) {
  try {
    const payload = await ubusCall('service', 'list', { name })
    const entry = payload?.[name]
    const instances = entry?.instances && typeof entry.instances === 'object' ? entry.instances : {}
    return Object.values(instances).some((instance) => instance && (instance as { running?: boolean }).running)
  } catch {
    return false
  }
}

const EMPTY_ADGUARD_CONFIG = {
  enabled: false,
  httpPort: '-',
  redirectMode: '-',
  binPath: '-',
  configPath: '-',
  workDir: '-',
  logFile: '-',
  verbose: false,
  waitOnBoot: false,
  backupFiles: [],
  backupWorkDirPath: '-',
  coreVersion: '-'
}

export async function fetchAdGuardHomeConfig() {
  const values = await uciGet('AdGuardHome', 'AdGuardHome')
  if (!values) return { ...EMPTY_ADGUARD_CONFIG, sampledAt: Date.now() }

  const enabledValue = String(values.enabled ?? values.enable ?? '').trim()
  const verboseValue = String(values.verbose ?? '').trim()
  const waitOnBootValue = String(values.waitonboot ?? values.restartonboot ?? '').trim()

  return {
    enabled: enabledValue === '1' || enabledValue.toLowerCase() === 'true',
    httpPort: String(values.httpport || values.port || '-'),
    redirectMode: String(values.redirect || '-'),
    binPath: String(values.binpath || '/usr/bin/AdGuardHome/AdGuardHome'),
    configPath: String(values.configpath || '/etc/AdGuardHome.yaml'),
    workDir: String(values.workdir || '/usr/bin/AdGuardHome'),
    logFile: String(values.logfile || '/tmp/AdGuardHome.log'),
    verbose: verboseValue === '1' || verboseValue.toLowerCase() === 'true',
    waitOnBoot: waitOnBootValue === '1' || waitOnBootValue.toLowerCase() === 'true',
    backupFiles: Array.isArray(values.backupfile)
      ? values.backupfile
      : typeof values.backupfile === 'string' && values.backupfile.trim()
        ? values.backupfile.split(/[\s,/]+/).filter(Boolean)
        : [],
    backupWorkDirPath: String(values.backupwdpath || values.workdir || '/usr/bin/AdGuardHome'),
    coreVersion: '-',
    sampledAt: Date.now()
  }
}

export async function fetchAdGuardHomeStatus() {
  const running = await isServiceRunning('adguardhome')
  return { running, redirected: false, sampledAt: Date.now() }
}

const EMPTY_DDNS_GO_CONFIG = {
  section: '',
  enabled: false,
  port: '-',
  updateInterval: '-',
  compareTimes: '-',
  skipVerify: false,
  dnsServer: '-',
  noWeb: false,
  delay: '-',
  description: ''
}

export async function fetchDdnsGoConfig() {
  const all = await uciGet('ddns-go')
  if (!all) return { ...EMPTY_DDNS_GO_CONFIG, sampledAt: Date.now() }

  const sectionName =
    Object.keys(all).find((key) => all[key] && typeof all[key] === 'object' && all[key]['.type'] === 'ddns-go') ||
    Object.keys(all)[0] ||
    null

  const values = sectionName ? all[sectionName] || {} : {}
  const enabledValue = String(values.enabled ?? values.enable ?? '').trim()
  const skipVerifyValue = String(values.skip_verify ?? values.skipverify ?? '').trim()
  const noWebValue = String(values.noweb ?? values.no_web ?? '').trim()

  return {
    section: sectionName || '',
    enabled: enabledValue === '1' || enabledValue.toLowerCase() === 'true',
    port: String(values.port || '-'),
    updateInterval: String(values.time || values.interval || '-'),
    compareTimes: String(values.ctimes || '-'),
    skipVerify: skipVerifyValue === '1' || skipVerifyValue.toLowerCase() === 'true',
    dnsServer: String(values.dns || '-'),
    noWeb: noWebValue === '1' || noWebValue.toLowerCase() === 'true',
    delay: String(values.delay || '0'),
    description: '',
    sampledAt: Date.now()
  }
}

export async function fetchDdnsGoStatus() {
  const running = await isServiceRunning('ddns-go')
  return { running, sampledAt: Date.now() }
}

export async function fetchAppFilterStatus() {
  const [runPayload, basePayload] = await Promise.all([
    safe(ubusCall('appfilter', 'get_oaf_status')),
    safe(ubusCall('appfilter', 'get_app_filter_base'))
  ])

  const runData = runPayload && typeof runPayload === 'object' ? runPayload.data || runPayload : {}
  const baseData = basePayload && typeof basePayload === 'object' ? basePayload.data || basePayload : {}

  const engineStatus = Number(runData.engine_status)
  const configEnable = Number(runData.config_enable)
  const runtimeEnable = Number(runData.enable)
  const workModeRaw = Number(baseData.work_mode)

  return {
    runningStatus:
      engineStatus === 1
        ? configEnable === 0
          ? '未配置'
          : runtimeEnable === 1
            ? '运行中'
            : '未运行'
        : '未运行',
    workMode: workModeRaw === 1 ? '旁路模式' : workModeRaw === 0 ? '网关模式' : '-',
    recordEnabled:
      Number(baseData.record_enable) === 1 ? '已启用' : Number(baseData.record_enable) === 0 ? '未启用' : '-',
    sampledAt: Date.now()
  }
}

// Socat / Turbo ACC are Lean Lua LuCI CBI pages with no JS LuCI2 equivalent
// (the dispatcher pages do not exist on JS builds). Reads return 未安装
// defaults; writes throw a clear message instead of failing silently.
export async function fetchSocatConfig() {
  return { installed: false, enabled: false, rules: [] }
}

// The upnp status endpoint is a Lua-LuCI-only page on these firmwares.
export async function fetchUpnpMappings() {
  return { installed: false, mappings: [] }
}

export async function fetchTurboAccConfig() {
  return {
    installed: false,
    swFlow: false,
    sfeFlow: false,
    bbrCca: false,
    dnsCaching: false,
    fullconeNat: false,
    dnsCachingMode: '-',
    dnsCachingDns: ''
  }
}

export async function setSocatEnabled() {
  throw new Error('当前固件（JS LuCI）暂不支持在网页中控制 Socat')
}

export async function setSocatRuleEnabled() {
  throw new Error('当前固件（JS LuCI）暂不支持在网页中控制 Socat 规则')
}

export async function setTurboAccOption() {
  throw new Error('当前固件（JS LuCI）暂不支持在网页中控制 Turbo ACC')
}
