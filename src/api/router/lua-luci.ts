/* Lean / LEDE Lua LuCI adapter.
 *
 * Auth: cookie session (`sysauth_http`) from a POST to /cgi-bin/luci.
 * Data: /cgi-bin/luci/admin/... JSON (XHR endpoints) plus HTML pages that are
 * scraped with the CBI field ids (cbid.*). */

import { buildRouterHeaders, fetchMaybeJson, performRequest, resolveApiUrl } from './transport'
import {
  clamp,
  formatBytes,
  rawToMbps,
  computeRateFromCounters,
  parseCpuUsagePercent,
  parseLoadAverage,
  parseCpuCores,
  parseCpuModel,
  parseCpuModelFromCpuinfoText,
  decodeMaybeBase64,
  normalizeLeaseItem,
  normalizeLease6Item,
  normalizeProcessEntry,
  extractIpList,
  pickPrimaryPublicIp,
  stripHtml,
  decodeHtmlEntities
} from './util'

const P = {
  overview: '/admin/status/overview?status=1',
  overviewPage: '/admin/status/overview',
  processes: '/admin/status/processes',
  startup: '/admin/system/startup',
  packages: '/admin/system/packages?display=installed',
  networkLan: '/admin/network/network/lan',
  // LuCI dispatch is case-sensitive: lowercase /wan redirects to the network
  // index (302), the section page is /Wan.
  networkWan: '/admin/network/network/Wan',
  dhcp: '/admin/network/dhcp',
  openclashToolbar: '/admin/services/openclash/toolbar_show',
  openclashConnStatus: '/admin/services/openclash/conn_status',
  openclashConfigName: '/admin/services/openclash/config_name',
  openclashSwitchConfig: '/admin/services/openclash/switch_config',
  openclashSettings: '/admin/services/openclash/settings/',
  adguardHome: '/admin/services/AdGuardHome',
  adguardHomeStatus: '/admin/services/AdGuardHome/status',
  ddnsGo: '/admin/services/ddns-go',
  ddnsGoStatus: '/admin/services/ddnsgo_status',
  appfilterStatus: '/admin/network/get_oaf_status',
  appfilterBase: '/admin/network/get_app_filter_base',
  socat: '/admin/network/socat',
  turboAcc: '/admin/network/turboacc',
  upnpStatus: '/admin/services/upnp/status'
}

let overviewMetaCache = null
let previousIfaceTrafficSample = null
let runtimeCpuModelCache = null

export function resetLuaLuciSession() {
  overviewMetaCache = null
  previousIfaceTrafficSample = null
  runtimeCpuModelCache = null
}

// Lean's Lua LuCI (verified on CatWrt) authenticates purely via the
// `sysauth` cookie — `;stok=` in the URL is NOT required and actually breaks
// routing ("No page is registered at '/;stok=...'"), so we never append it.
export function resolveLuciPath(path) {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `/cgi-bin/luci${normalized}`
}

/* ── login ───────────────────────────────────────────────────────────── */

export async function luciLogin(username, password) {
  const body = new URLSearchParams({
    luci_username: username,
    luci_password: password
  })

  // POST to the exact URL the login form posts to (trailing slash matters:
  // Lean's dispatcher serves the auth handler at /cgi-bin/luci/).
  //
  // `redirect: 'manual'` keeps the 302 target (outside `/router-api`) from
  // landing on the Vite SPA fallback, which would fake success. Note that
  // Chrome reports such a 302 as an opaque response (status 0, no readable
  // headers) — the Set-Cookie is still stored, and the probe below is the
  // real success criterion, so we never need to read the Location here.
  const response = await fetch(resolveApiUrl('/cgi-bin/luci/'), {
    method: 'POST',
    credentials: 'include',
    redirect: 'manual',
    headers: buildRouterHeaders({
      'Content-Type': 'application/x-www-form-urlencoded'
    }),
    body: body.toString()
  })

  // Hard auth failures are the only trustworthy "wrong credentials" signal.
  // (A 200 body check for the login form misfires when an existing session
  // makes the router answer 200 + admin markup containing cbi-input-* ids.)
  if (response.status === 403 || response.status === 401) {
    throw new Error('LuCI 登录失败：用户名或密码错误')
  }

  if (response.status >= 400) {
    throw new Error(`LuCI 登录请求失败（HTTP ${response.status}）`)
  }

  // Verify the session really works — cheap authenticated endpoint (must sit
  // under /cgi-bin/luci like every other Lua LuCI page). This turns every
  // cookie-handling failure into an honest error instead of a silent
  // "logged in" state where all data calls 403 afterwards.
  const probe = await fetch(resolveApiUrl(resolveLuciPath('/admin/status/overview?status=1')), {
    credentials: 'include',
    redirect: 'manual',
    headers: buildRouterHeaders()
  })

  if (probe.status >= 400 || !(probe.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('LuCI 登录失败：会话未建立')
  }

  return true
}

/* ── small parsing helpers (Lua LuCI HTML pages) ─────────────────────── */

function decodeHtml(text) {
  return decodeHtmlEntities(text)
}

function extractInputValueByName(html, name) {
  if (typeof html !== 'string') return ''
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`<input[^>]*name="${escaped}"[^>]*value="([^"]*)"`, 'i'),
    new RegExp(`<input[^>]*value="([^"]*)"[^>]*name="${escaped}"`, 'i')
  ]
  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (match?.[1] != null) return decodeHtml(String(match[1]).trim())
  }
  return ''
}

function extractSelectedOptionValue(html, selectName) {
  if (typeof html !== 'string') return ''
  const escaped = selectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const selectMatch = html.match(
    new RegExp(`<select[^>]*name="${escaped}"[^>]*>([\\s\\S]*?)<\\/select>`, 'i')
  )
  if (!selectMatch) return ''
  const body = selectMatch[1]
  const selectedMatch =
    body.match(/<option[^>]*selected[^>]*value=["']([^"']*)["']/i) ||
    body.match(/<option[^>]*value=["']([^"']*)["'][^>]*selected/i)
  if (selectedMatch?.[1] != null) return decodeHtml(String(selectedMatch[1]).trim())
  const firstMatch = body.match(/<option[^>]*value=["']([^"']*)["']/i)
  return firstMatch?.[1] ? decodeHtml(String(firstMatch[1]).trim()) : ''
}

function extractDynListValues(html, prefixName) {
  if (typeof html !== 'string') return []
  const escaped = prefixName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`<input[^>]*name=["']${escaped}["'][^>]*value=["']([^"']*)["']`, 'gi'),
    new RegExp(`<input[^>]*value=["']([^"']*)["'][^>]*name=["']${escaped}["']`, 'gi')
  ]
  const values = []
  for (const pattern of patterns) {
    let match = null
    while ((match = pattern.exec(html)) != null) {
      const value = decodeHtml(String(match[1] || '').trim())
      if (value && !values.includes(value)) values.push(value)
    }
  }
  return values
}

/* ── overview ────────────────────────────────────────────────────────── */

function parseOverviewMetaFromHtml(html) {
  if (typeof html !== 'string') {
    return { hostName: null, hostModel: null, firmwareVersion: null, kernelVersion: null }
  }
  const rows = Array.from(
    html.matchAll(/<tr[^>]*>\s*<td[^>]*>\s*([^<]+?)\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi)
  )
  const valueByLabel = {}
  rows.forEach((match) => {
    const label = stripHtml(match[1]).trim()
    const value = decodeHtml(stripHtml(match[2])).trim()
    if (label) valueByLabel[label] = value
  })
  return {
    hostName: valueByLabel['主机名'] || null,
    hostModel: valueByLabel['主机型号'] || null,
    firmwareVersion: valueByLabel['固件版本'] || null,
    kernelVersion: valueByLabel['内核版本'] || null
  }
}

async function readOverviewMeta() {
  if (overviewMetaCache) return overviewMetaCache
  try {
    const html = await fetchMaybeJson(resolveLuciPath(P.overviewPage))
    overviewMetaCache = parseOverviewMetaFromHtml(html)
    return overviewMetaCache
  } catch {
    return null
  }
}

function parseEthInfo(rawEthInfo) {
  if (Array.isArray(rawEthInfo)) return rawEthInfo
  if (typeof rawEthInfo !== 'string') return []
  try {
    const parsed = JSON.parse(rawEthInfo)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Pull a CPU model name out of the overview page's 主机型号 string, e.g.
 *  "QEMU Standard PC (Q35 + ICH9 - AMD Ryzen 5 1600 Six-Core Processor : 12C12T ...)" */
function extractCpuFromText(text) {
  if (!text) return null
  const match = String(text).match(/(?:AMD|Intel)[^():]*/i)
  return match ? match[0].trim() : null
}

function parsePortSpeed(speedText) {
  if (typeof speedText !== 'string') return 0
  const match = speedText.match(/(\d+(?:\.\d+)?)\s*Mb/i)
  if (!match) return 0
  return Number(match[1])
}

function normalizeOverviewRates(payload) {
  const wan = payload?.wan || {}
  const rootDown = Number(payload?.wanrx)
  const rootUp = Number(payload?.wantx)
  const wanDown = Number(wan?.rx_rate || wan?.download_rate || wan?.down_rate)
  const wanUp = Number(wan?.tx_rate || wan?.upload_rate || wan?.up_rate)

  const downCandidate = [wanDown, rootDown].find((v) => Number.isFinite(v) && v >= 0)
  const upCandidate = [wanUp, rootUp].find((v) => Number.isFinite(v) && v >= 0)

  if (!Number.isFinite(downCandidate) || !Number.isFinite(upCandidate)) {
    return { wanDownMbps: null, wanUpMbps: null }
  }

  return {
    wanDownMbps: clamp(rawToMbps(downCandidate), 0, 5000),
    wanUpMbps: clamp(rawToMbps(upCandidate), 0, 5000)
  }
}

export async function fetchOverviewStatus() {
  const payload = await fetchMaybeJson(resolveLuciPath(P.overview))
  if (!payload || typeof payload !== 'object') throw new Error('overview 数据格式无效')

  const memory = payload.memory || {}
  const memoryTotal = Number(memory.total) || 0
  const memoryAvailable = Number(memory.available) || Number(memory.free) || 0
  const memoryUsed = Math.max(0, memoryTotal - memoryAvailable)
  const memoryPercent = memoryTotal > 0 ? clamp(Math.round((memoryUsed / memoryTotal) * 100), 0, 100) : null

  const cpuPercent = parseCpuUsagePercent(payload.cpuusage)
  const loadArray = Array.isArray(payload.loadavg) ? payload.loadavg : []
  const loadOne = parseLoadAverage(loadArray[0])
  const loadFive = parseLoadAverage(loadArray[1])
  const loadFifteen = parseLoadAverage(loadArray[2])

  const leases = Array.isArray(payload.leases)
    ? payload.leases.map((item, i) => normalizeLeaseItem(item, i)).filter(Boolean)
    : []
  const leases6 = Array.isArray(payload.leases6)
    ? payload.leases6.map((item, i) => normalizeLease6Item(item, i)).filter(Boolean)
    : []

  const ethInfo = parseEthInfo(payload.ethinfo)
  const lanPort =
    ethInfo.find((item) => String(item.name || '').toLowerCase().includes('eth1')) || ethInfo[0] || null

  const meta = await readOverviewMeta()
  const hostModel = patchHostModel(payload) || meta?.hostModel || meta?.hostName || null
  const cpuModel =
    parseCpuModel(payload.cpuinfo) || extractCpuFromText(hostModel) || runtimeCpuModelCache
  const wan = payload.wan || {}
  const wan6 = payload.wan6 || {}

  return {
    sampledAt: Date.now(),
    conncount: Number(payload.conncount) || 0,
    connmax: Number(payload.connmax) || 0,
    cpuModel,
    openwrtVersion: meta?.firmwareVersion || null,
    hostModel,
    hostName: meta?.hostName || null,
    firmwareVersion: meta?.firmwareVersion || null,
    kernelVersion: meta?.kernelVersion || null,
    cpuCores: parseCpuCores(payload?.cpucores, payload?.cpu_cores, hostModel, cpuModel),
    cpuPercent,
    loadOne,
    loadFive,
    loadFifteen,
    memoryPercent,
    memoryText: memoryTotal > 0 ? `${formatBytes(memoryUsed)} / ${formatBytes(memoryTotal)}` : null,
    wan: {
      proto: wan.proto || '-',
      ipaddr: wan.ipaddr || '-',
      gateway: wan.gwaddr || '-',
      uptime: Number(wan.uptime) || 0,
      dns: Array.isArray(wan.dns) ? wan.dns : [],
      ifname: wan.ifname || '',
      link: wan.link || ''
    },
    wan6: {
      proto: wan6.proto || '-',
      ipaddr: String(wan6.ip6addr || '').split('/')[0] || '-',
      uptime: Number(wan6.uptime) || 0,
      ifname: wan6.ifname || '',
      link: wan6.link || ''
    },
    leaseCount: leases.length,
    leases,
    lease6Count: leases6.length,
    leases6,
    lan: {
      name: lanPort?.name || '-',
      speedMbps: parsePortSpeed(String(lanPort?.speed || '')),
      duplex: Number(lanPort?.duplex) || 0,
      status: Number(lanPort?.status) || 0
    },
    wanDownMbps: normalizeOverviewRates(payload).wanDownMbps,
    wanUpMbps: normalizeOverviewRates(payload).wanUpMbps,
    localtime: payload.localtime || '',
    uptime: Number(payload.uptime) || 0
  }
}

function patchHostModel(payload) {
  return (
    payload?.hostname ||
    payload?.model ||
    payload?.system ||
    payload?.board_name ||
    payload?.target ||
    null
  )
}

/* ── interface traffic rates ─────────────────────────────────────────── */

function findInterfaceById(payload, id) {
  if (!Array.isArray(payload)) return null
  const needle = String(id || '').toLowerCase()
  const byId = payload.filter((item) => String(item?.id || '').toLowerCase() === needle)
  const byIfname = payload.filter((item) => String(item?.ifname || '').toLowerCase() === needle)
  const matches = byId.length ? byId : byIfname
  if (!matches.length) return null

  // iface_status returns stub entries ({id, name}) for interfaces that exist
  // in uci but are not up; prefer the entry that carries real status data.
  return (
    matches.find((item) => item && (item.rx_bytes !== undefined || item.is_up !== undefined || item.proto !== undefined)) ||
    matches[0]
  )
}

function normalizeInterfaceStatusFromIfaceStatus(target, iface) {
  return {
    id: target?.id || iface,
    name: target?.name || iface,
    ifname: target?.ifname || '-',
    isUp: Boolean(target?.is_up),
    rxBytes: Number(target?.rx_bytes) || 0,
    txBytes: Number(target?.tx_bytes) || 0,
    rxPackets: Number(target?.rx_packets) || 0,
    txPackets: Number(target?.tx_packets) || 0,
    uptime: Number(target?.uptime) || 0,
    proto: target?.proto || '',
    ip4addrs: extractIpList(target?.ipaddrs || target?.ipv4_addresses),
    ip6addrs: extractIpList(target?.ip6addrs || target?.ipv6_addresses),
    ip6prefix: target?.ip6prefix ? String(target.ip6prefix) : '',
    sampledAt: Date.now()
  }
}

/**
 * Lua LuCI interface names differ between builds (`wan` / `Wan` / `wan6` /
 * `Wan_6`). Derive them from the overview's wan.link when possible.
 */
function wanIfaceNames() {
  // default names used by older Lean builds
  return ['wan', 'wan6', 'Wan', 'Wan_6', 'lan']
}

export async function fetchIfaceTrafficRates() {
  const payload = await fetchMaybeJson(resolveLuciPath(`/admin/network/iface_status/${wanIfaceNames().join(',')}`))
  if (!Array.isArray(payload)) throw new Error('iface_status 返回格式无效')

  const pick = (names) => names.map((n) => findInterfaceById(payload, n)).find(Boolean) || null

  const wan = pick(['wan', 'Wan'])
  const wan6 = pick(['wan6', 'Wan_6'])

  const now = Date.now()
  const sample = {
    ts: now,
    wanRx: Number(wan?.rx_bytes) || 0,
    wanTx: Number(wan?.tx_bytes) || 0,
    wan6Rx: Number(wan6?.rx_bytes) || 0,
    wan6Tx: Number(wan6?.tx_bytes) || 0
  }

  if (!previousIfaceTrafficSample) {
    previousIfaceTrafficSample = sample
    return { wanDownMbps: 0, wanUpMbps: 0, wan6DownMbps: 0, wan6UpMbps: 0, sampledAt: now }
  }

  const seconds = Math.max(1, (now - previousIfaceTrafficSample.ts) / 1000)
  const prev = previousIfaceTrafficSample
  previousIfaceTrafficSample = sample

  return {
    wanDownMbps: clamp(computeRateFromCounters(prev.wanRx, sample.wanRx, seconds) || 0, 0, 5000),
    wanUpMbps: clamp(computeRateFromCounters(prev.wanTx, sample.wanTx, seconds) || 0, 0, 5000),
    wan6DownMbps: clamp(computeRateFromCounters(prev.wan6Rx, sample.wan6Rx, seconds) || 0, 0, 5000),
    wan6UpMbps: clamp(computeRateFromCounters(prev.wan6Tx, sample.wan6Tx, seconds) || 0, 0, 5000),
    sampledAt: now
  }
}

/* ── realtime (diagnostics) ──────────────────────────────────────────── */

export async function fetchRealtimeConnections() {
  // The endpoint replies with a JS object literal (`{ connections: [...] }`),
  // which is not strict JSON — read it as text and count the entries.
  const response = await fetch(resolveApiUrl(resolveLuciPath('/admin/status/realtime/connections_status')), {
    credentials: 'include',
    headers: buildRouterHeaders()
  })

  if (!response.ok) throw new Error(`HTTP ${response.status} @ connections_status`)

  const source = await response.text()
  const count = (source.match(/"layer3"\s*:/g) || []).length
  return { value: count, sampledAt: Date.now() }
}

export async function fetchRealtimeBandwidth() {
  const rates = await fetchIfaceTrafficRates()
  return {
    downMbps: rates.wanDownMbps,
    upMbps: rates.wanUpMbps,
    sampledAt: rates.sampledAt
  }
}

export async function fetchSystemSnapshot(cpuCoresGuess = 4) {
  const overview = await fetchOverviewStatus()
  const cores = Math.max(1, overview.cpuCores || cpuCoresGuess)
  return {
    cpuModel: overview.cpuModel,
    cpuLoadPercent:
      typeof overview.loadOne === 'number' ? clamp(Math.round((overview.loadOne / cores) * 100), 0, 100) : null,
    memoryPercent: overview.memoryPercent,
    memoryText: overview.memoryText
  }
}

/* ── processes / startup ─────────────────────────────────────────────── */

function parseProcessRowsFromHtml(html) {
  if (typeof html !== 'string') return []
  const rows = []

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const trList = Array.from(doc.querySelectorAll('tr[id^="cbi-table-"]'))

    trList.forEach((tr, rowIndex) => {
      const cells = Array.from(tr.querySelectorAll('td')).map((cell) => {
        const hidden = (cell.querySelector('input[type="hidden"]') as HTMLInputElement | null)?.value
        if (typeof hidden === 'string' && hidden.trim()) return hidden.trim()
        return cell.textContent?.replace(/\s+/g, ' ').trim() || ''
      })
      if (cells.length < 5) return
      const normalized = normalizeProcessEntry(
        { pid: cells[0], user: cells[1], command: cells[2], cpu: cells[3], mem: cells[4] },
        rowIndex
      )
      if (normalized) rows.push(normalized)
    })

    if (rows.length) return rows
  }

  const trMatches = html.match(/<tr[^>]*id="cbi-table-[^"]+"[\s\S]*?<\/tr>/gi) || []
  trMatches.forEach((tr, rowIndex) => {
    const valueByField: Record<string, string> = {}
    Array.from(tr.matchAll(/id="cbid\.table\.[^"]+\.([^"]+)"\s+value="([^"]*)"/gi)).forEach((match) => {
      const field = String(match[1] || '').toLowerCase()
      if (field) valueByField[field] = String(match[2] || '').trim()
    })
    const mapped = {
      pid: valueByField.pid || '',
      user: valueByField.user || '',
      command: valueByField.command || '',
      cpu: valueByField['%cpu'] || valueByField.cpu || '',
      mem: valueByField['%mem'] || valueByField.mem || ''
    }
    if (!mapped.pid || !mapped.command) return
    const normalized = normalizeProcessEntry(mapped, rowIndex)
    if (normalized) rows.push(normalized)
  })

  return rows
}

export async function fetchTopProcesses() {
  const html = await fetchMaybeJson(resolveLuciPath(P.processes))
  const parsed = parseProcessRowsFromHtml(html)
  if (!parsed.length) throw new Error('无法解析进程列表')

  const sorted = [...parsed].sort((a, b) => {
    if (b.cpu !== a.cpu) return b.cpu - a.cpu
    if (b.mem !== a.mem) return b.mem - a.mem
    return a.pid - b.pid
  })

  return { items: sorted, sampledAt: Date.now() }
}

function parseStartupEntriesFromHtml(html) {
  if (typeof html !== 'string') return []
  const rows = []

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const trList = Array.from(doc.querySelectorAll('tr[id^="cbi-table-"]'))

    trList.forEach((tr, index) => {
      const valueMap: Record<string, string> = {}
      Array.from(tr.querySelectorAll('input[id^="cbid.table."]')).forEach((node) => {
        const matched = String(node.id || '').match(/\.([^.]+)$/)
        if (matched) valueMap[matched[1]] = (node as HTMLInputElement).value
      })
      const name = valueMap.name
      if (!name) return
      const priority = Number(valueMap.index)
      const buttons = Array.from(tr.querySelectorAll('input[type="submit"]')).map((input) =>
        String((input as HTMLInputElement).value || '').trim()
      )
      rows.push({
        id: `${name}-${index}`,
        name,
        priority: Number.isFinite(priority) ? priority : 0,
        enabled: buttons.includes('启用'),
        script: `/etc/init.d/${name}`
      })
    })

    if (rows.length) return rows
  }

  const trMatches = html.match(/<tr[^>]*id="cbi-table-[^"]+"[\s\S]*?<\/tr>/gi) || []
  trMatches.forEach((tr, index) => {
    const nameMatch = tr.match(/id="cbid\.table\.[^"]+\.name"\s+value="([^"]+)"/i)
    if (!nameMatch) return
    const indexMatch = tr.match(/id="cbid\.table\.[^"]+\.index"\s+value="([^"]+)"/i)
    const priority = Number(indexMatch?.[1] || 0)
    const buttons = Array.from(tr.matchAll(/type="submit"[^>]*value="([^"]+)"/gi)).map((m) =>
      String(m[1] || '').trim()
    )
    rows.push({
      id: `${nameMatch[1]}-${index}`,
      name: nameMatch[1],
      priority: Number.isFinite(priority) ? priority : 0,
      enabled: buttons.includes('启用'),
      script: `/etc/init.d/${nameMatch[1]}`
    })
  })

  return rows
}

export async function fetchStartupEntries(limit = 30) {
  const html = await fetchMaybeJson(resolveLuciPath(P.startup))
  const entries = parseStartupEntriesFromHtml(html)
  if (!entries.length) throw new Error('无法解析启动项列表')

  const sorted = [...entries]
    .sort((a, b) => (a.priority !== b.priority ? a.priority - b.priority : a.name.localeCompare(b.name)))
    .slice(0, limit)

  return { items: sorted, sampledAt: Date.now() }
}

/* ── packages ────────────────────────────────────────────────────────── */

function parseInstalledPackageRowsFromHtml(html) {
  if (typeof html !== 'string') return []
  const rows = []

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const trList = Array.from(doc.querySelectorAll('table.cbi-section-table tr.cbi-section-table-row'))
    trList.forEach((tr, index) => {
      const cells = Array.from(tr.querySelectorAll('td')).map((cell) =>
        cell.textContent?.replace(/\s+/g, ' ').trim()
      )
      if (cells.length < 3) return
      const name = cells[1]
      const version = cells[2]
      if (!name) return
      rows.push({ id: `${name}-${index}`, name, version: version || '-' })
    })
    if (rows.length) return rows
  }

  const trMatches = html.match(/<tr[^>]*class="[^"]*cbi-section-table-row[^"]*"[\s\S]*?<\/tr>/gi) || []
  trMatches.forEach((tr, index) => {
    const tdMatches = tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) || []
    if (tdMatches.length < 3) return
    const name = stripHtml(tdMatches[1])
    const version = stripHtml(tdMatches[2])
    if (!name) return
    rows.push({ id: `${name}-${index}`, name, version: version || '-' })
  })

  return rows
}

function parsePackagePageMetaFromHtml(html) {
  if (typeof html !== 'string') {
    return { listHint: '', freeSpacePercent: '', freeSpacePercentValue: 0, freeSpaceText: '' }
  }
  const hintMatch = html.match(/<div class="cbi-value">\s*([\s\S]*?)<input[^>]*name="update"/i)
  const freeSpaceMatch = html.match(/空闲空间:\s*<strong>([^<]+)<\/strong>\s*\(<strong>([^<]+)<\/strong>\)/i)
  const freePercentValue = Number((freeSpaceMatch?.[1] || '').replace(/[^\d.]/g, ''))

  return {
    listHint: hintMatch ? stripHtml(hintMatch[1]) : '',
    freeSpacePercent: freeSpaceMatch?.[1]?.trim() || '',
    freeSpacePercentValue: Number.isFinite(freePercentValue) ? clamp(freePercentValue, 0, 100) : 0,
    freeSpaceText: freeSpaceMatch?.[2]?.trim() || ''
  }
}

export async function fetchInstalledPackages(limit = 2000) {
  const html = await fetchMaybeJson(resolveLuciPath(P.packages))
  const items = parseInstalledPackageRowsFromHtml(html)
  if (!items.length) throw new Error('无法解析已安装软件包列表')

  const sorted = [...items]
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }))
    .slice(0, limit)

  const meta = parsePackagePageMetaFromHtml(html)

  return {
    ...meta,
    total: items.length,
    truncated: items.length > limit,
    items: sorted,
    sampledAt: Date.now()
  }
}

export async function fetchPackagesStorageMeta() {
  const html = await fetchMaybeJson(resolveLuciPath(P.packages))
  const meta = parsePackagePageMetaFromHtml(html)
  return { ...meta, sampledAt: Date.now() }
}

/* ── network config ──────────────────────────────────────────────────── */

function parseNetworkInterfaceMetaFromHtml(html, iface) {
  const prefix = `cbid.network.${iface}`
  return {
    protocol: extractSelectedOptionValue(html, `${prefix}.proto`) || '-',
    ipv4: extractInputValueByName(html, `${prefix}.ipaddr`) || '-',
    netmask: extractInputValueByName(html, `${prefix}.netmask`) || '-',
    gateway: extractInputValueByName(html, `${prefix}.gateway`) || '-',
    dns: extractDynListValues(html, `${prefix}.dns`),
    ipv6assign: extractInputValueByName(html, `${prefix}.ip6assign`) || '-',
    pppoeUsername: extractInputValueByName(html, `${prefix}.username`) || '-',
    pppoePasswordMasked: extractInputValueByName(html, `${prefix}.password`) ? '******' : '-',
    mtu: extractInputValueByName(html, `${prefix}.mtu`) || '-'
  }
}

export async function fetchNetworkLanConfig() {
  const html = await fetchMaybeJson(resolveLuciPath(P.networkLan))
  return { ...parseNetworkInterfaceMetaFromHtml(html, 'lan'), sampledAt: Date.now() }
}

export async function fetchNetworkWanConfig() {
  const html = await fetchMaybeJson(resolveLuciPath(P.networkWan))
  let parsed = parseNetworkInterfaceMetaFromHtml(html, 'wan')

  // Lean builds name the interface "Wan" (capital W) — retry with that page
  if (!String(html).includes('cbid.network.wan.')) {
    const wanHtml = await fetchMaybeJson(resolveLuciPath('/admin/network/network/Wan')).catch(() => null)
    if (typeof wanHtml === 'string' && wanHtml.includes('cbid.network.Wan.')) {
      parsed = parseNetworkInterfaceMetaFromHtml(wanHtml, 'Wan')
    }
  }

  return { ...parsed, sampledAt: Date.now() }
}

function parseDhcpLanIpv6MetaFromHtml(html) {
  const prefix = 'cbid.dhcp.lan'
  const isRelay = (v) => String(v || '').trim().toLowerCase() === 'relay'
  const isServer = (v) => String(v || '').trim().toLowerCase() === 'server'

  const ra = extractSelectedOptionValue(html, `${prefix}.ra`) || '-'
  const dhcpv6 = extractSelectedOptionValue(html, `${prefix}.dhcpv6`) || '-'
  const ndp = extractSelectedOptionValue(html, `${prefix}.ndp`) || '-'
  const raFlags = extractDynListValues(html, `${prefix}.ra_flags`)
  const masterValue = extractInputValueByName(html, `${prefix}.master`) || ''
  const defaultRouteValue = extractInputValueByName(html, `${prefix}.ra_default`) || ''

  return {
    designatedMaster: masterValue === '1' ? '已启用' : '未启用',
    raServiceMode: isRelay(ra) ? '中继模式' : isServer(ra) ? '服务器模式' : '已禁用',
    dhcpv6ServiceMode: isRelay(dhcpv6) ? '中继模式' : isServer(dhcpv6) ? '服务器模式' : '已禁用',
    ndpProxyMode: isRelay(ndp) ? '中继模式' : isServer(ndp) ? '服务器模式' : '已禁用',
    dhcpv6Mode: raFlags.length ? raFlags.join(' + ') : '-',
    alwaysAdvertiseDefaultRoute: defaultRouteValue === '1' ? '已启用' : '未启用',
    advertisedDnsServers: extractDynListValues(html, `${prefix}.dns`),
    advertisedDnsDomains: extractDynListValues(html, `${prefix}.domain`)
  }
}

export async function fetchDhcpLanIpv6Config() {
  const html = await fetchMaybeJson(resolveLuciPath(P.dhcp))
  return { ...parseDhcpLanIpv6MetaFromHtml(html), sampledAt: Date.now() }
}

/* ── interface status ────────────────────────────────────────────────── */

export async function fetchInterfaceStatusByName(ifaceName) {
  const iface = String(ifaceName || '').trim()
  if (!iface) throw new Error('接口名称不能为空')

  const payload = await fetchMaybeJson(resolveLuciPath(`/admin/network/iface_status/${encodeURIComponent(iface)}`))
  if (!Array.isArray(payload) || !payload.length) throw new Error(`未找到接口状态：${iface}`)

  const target = findInterfaceById(payload, iface) || payload[0]
  return normalizeInterfaceStatusFromIfaceStatus(target, iface)
}

export async function fetchInterfaceStatusBatch(ifaceNames = []) {
  const names = Array.from(
    new Set((Array.isArray(ifaceNames) ? ifaceNames : []).map((n) => String(n || '').trim()).filter(Boolean))
  )
  if (!names.length) return []

  const payload = await fetchMaybeJson(resolveLuciPath(`/admin/network/iface_status/${names.join(',')}`))
  if (!Array.isArray(payload)) throw new Error('iface_status 返回格式无效')

  return names
    .map((iface) => {
      const target = findInterfaceById(payload, iface)
      return target ? normalizeInterfaceStatusFromIfaceStatus(target, iface) : null
    })
    .filter(Boolean)
}

export async function fetchPublicNetworkAddresses() {
  const payload = await fetchMaybeJson(resolveLuciPath('/admin/network/iface_status/lan,wan,wan6,Wan,Wan_6'))

  const lan = findInterfaceById(payload, 'lan')
  const wan = findInterfaceById(payload, 'wan') || findInterfaceById(payload, 'Wan')
  const wan6 = findInterfaceById(payload, 'wan6') || findInterfaceById(payload, 'Wan_6')

  const ipv4Candidates = [
    ...extractIpList(wan?.ipaddrs || wan?.ipv4_addresses),
    ...extractIpList(lan?.ipaddrs || lan?.ipv4_addresses)
  ]
  const ipv6Candidates = [
    ...extractIpList(wan6?.ip6addrs || wan6?.ipv6_addresses),
    ...extractIpList(wan?.ip6addrs || wan?.ipv6_addresses),
    ...extractIpList(lan?.ip6addrs || lan?.ipv6_addresses)
  ]

  return {
    ipv4: pickPrimaryPublicIp(ipv4Candidates, 'ipv4'),
    ipv6: pickPrimaryPublicIp(ipv6Candidates, 'ipv6'),
    sampledAt: Date.now()
  }
}

/* ── plugins (Lean LuCI apps) ────────────────────────────────────────── */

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
  const payload = await fetchMaybeJson(resolveLuciPath(`${P.openclashToolbar}?_=${Math.random()}`))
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

function parseOpenClashSettingsFromHtml(html) {
  const prefix = 'cbid.openclash.config'
  return {
    dashboardPort: extractInputValueByName(html, `${prefix}.cn_port`) || '-',
    dashboardSecret: extractInputValueByName(html, `${prefix}.dashboard_password`) || '',
    dashboardForwardDomain: extractInputValueByName(html, `${prefix}.dashboard_forward_domain`) || '',
    dashboardForwardPort: extractInputValueByName(html, `${prefix}.dashboard_forward_port`) || '',
    dashboardForwardSsl: extractInputValueByName(html, `${prefix}.dashboard_forward_ssl`) === '1'
  }
}

export async function fetchOpenClashSettings() {
  const html = await fetchMaybeJson(resolveLuciPath(P.openclashSettings))
  return { ...parseOpenClashSettingsFromHtml(html), sampledAt: Date.now() }
}

// conn_status exposes OpenClash's main switch: `clash` is true only when
// uci openclash.config.enable == "1". toolbar_show cannot tell "stopped" from
// "running but idle" (it returns all zeros in both cases), so this is the
// authoritative "is OpenClash enabled" signal.
export async function fetchOpenClashConnStatus() {
  const payload = await fetchMaybeJson(resolveLuciPath(`${P.openclashConnStatus}?_=${Math.random()}`))
  if (!payload || typeof payload !== 'object') throw new Error('OpenClash conn_status 返回格式无效')

  return {
    enabled: payload.clash === true,
    cnPort: String(payload.cn_port || '-')
  }
}

/* ── write operations (targeted actions, never full-form saves) ─────── */

// Submits exactly ONE CBI form field, so LuCI dispatches only that button's
// action. Nothing else in the config gets committed — pending changes made
// elsewhere stay untouched.
//
// Newer LuCI (git-25.x) requires the page's hidden CSRF `token` plus
// `cbi.submit=1`; without them the dispatch is rejected (still HTTP 200 with
// the re-rendered page, so callers MUST verify by refetching real state).
// Controller actions (e.g. openclash switch_config) are exempt — they answer
// with JSON directly.
async function postLuciForm(path, fields, token) {
  const body = new URLSearchParams()
  if (token) body.set('token', token)
  body.set('cbi.submit', '1')
  for (const [key, value] of Object.entries(fields)) body.set(key, String(value))

  const { response } = await performRequest(resolveLuciPath(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    redirect: 'manual'
  })

  if (response.status >= 400) {
    throw new Error(`HTTP ${response.status} @ ${path}`)
  }
  return true
}

function findLuciFormToken(html) {
  const match = String(html || '').match(/name="token" value="([a-f0-9]+)"/i)
  return match ? match[1] : ''
}

// Locates one startup-table button by service name + field.
// The button label is the CURRENT state (启用 = enabled, 停用 = disabled);
// the endisable write handler toggles based on that state, ignoring the
// submitted value.
function findStartupButton(html, name, field) {
  const safeName = String(name).replace(/[^\w-]/g, '')
  const re = new RegExp(`name="cbid\\.table\\.[^"]+\\.${safeName}\\.${field}"[^>]*?value="([^"]*)"`, 'i')
  const match = String(html || '').match(re)
  if (!match) return null

  const nameMatch = match[0].match(/name="([^"]+)"/)
  return nameMatch ? { fieldName: nameMatch[1], value: match[1] } : null
}

// Boot-enable toggle. `enabled` is the desired state; when the service is
// already in that state this is a no-op (changed: false).
export async function setStartupEntryEnabled(name, enabled) {
  const html = await fetchMaybeJson(resolveLuciPath(P.startup))
  const button = findStartupButton(html, name, 'endisable')
  if (!button) throw new Error(`未找到启动项：${name}`)

  const currentlyEnabled = button.value.includes('启用')
  if (currentlyEnabled === Boolean(enabled)) return { ok: true, changed: false }

  await postLuciForm(P.startup, { [button.fieldName]: button.value }, findLuciFormToken(html))
  return { ok: true, changed: true }
}

// Immediate run control: action is 'start' | 'stop' | 'restart'.
export async function setStartupEntryRunning(name, action) {
  const html = await fetchMaybeJson(resolveLuciPath(P.startup))
  const button = findStartupButton(html, name, action)
  if (!button) throw new Error(`未找到启动项 ${name} 的 ${action} 操作`)

  await postLuciForm(P.startup, { [button.fieldName]: button.value }, findLuciFormToken(html))
  return { ok: true }
}

// OpenClash main switch. `start_service` refuses to run while
// uci openclash.config.enable != 1, and no action writes enable=0 cleanly —
// so turning OpenClash ON goes through switch_config with the CURRENT config
// file (writes enable=1, commits, restarts in the background); turning it
// OFF uses the startup stop/disable buttons. See docs/api-adapter.md.
export async function fetchOpenClashConfigName() {
  const payload = await fetchMaybeJson(resolveLuciPath(`${P.openclashConfigName}?_=${Math.random()}`))
  if (!payload || typeof payload !== 'object') throw new Error('OpenClash config_name 返回格式无效')

  // config_name is the list of files under /etc/openclash/config/
  // ([{name}, ...]); config_path is the ACTIVE config basename (uci).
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
  const { response, body: parsed } = await performRequest(resolveLuciPath(P.openclashSwitchConfig), {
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

// ---------------------------------------------------------------------------
// Socat / Turbo ACC — Lean Lua LuCI CBI pages.
//
// These pages have no dedicated action endpoints, so control means
// submitting the CBI form. A partial POST is destructive on CBI pages
// (options missing from the POST get written as empty), so we repack a
// faithful save: checked checkboxes keep their value, unchecked ones stay
// out (same as the browser form), text values and selected options are
// echoed back unchanged, and only the target field is overridden. Hidden
// mirrors (`id="cbid.…"` without `name`, e.g. socat rule ports) carry the
// current text values — we submit them under their id so nothing is wiped.
// ---------------------------------------------------------------------------

function cbiAttr(tag, name) {
  const match = tag.match(new RegExp(`${name}="([^"]*)"`, 'i'))
  return match ? match[1] : ''
}

function parseCbiFormState(html) {
  const text = String(html || '')
  const token = findLuciFormToken(text)
  const fields = new Map()
  // LuCI renders a hidden `cbi.cbe.<name>` companion for every checkbox and
  // the dispatcher relies on them: submitting checked checkboxes WITHOUT the
  // companions zeroes the whole checkbox set (verified on CatWrt).
  const cbe = new Map()

  const inputRe = /<input[^>]*>/gi
  let match = null
  while ((match = inputRe.exec(text)) != null) {
    const tag = match[0]
    const type = cbiAttr(tag, 'type').toLowerCase()
    const value = decodeHtml(cbiAttr(tag, 'value'))
    if (type === 'checkbox') {
      const name = cbiAttr(tag, 'name')
      if (!name.startsWith('cbid.')) continue
      fields.set(name, { kind: 'checkbox', value: cbiAttr(tag, 'value') || '1', checked: /\bchecked\b/i.test(tag) })
    } else if (type === 'text') {
      const name = cbiAttr(tag, 'name')
      if (!name.startsWith('cbid.')) continue
      fields.set(name, { kind: 'text', value, checked: false })
    } else if (type === 'hidden') {
      const name = cbiAttr(tag, 'name')
      if (name.startsWith('cbi.cbe.')) {
        cbe.set(name, value)
        continue
      }
      const id = cbiAttr(tag, 'id')
      if (!id.startsWith('cbid.') || fields.has(id)) continue
      fields.set(id, { kind: 'text', value, checked: false })
    }
  }

  const selectRe = /<select[^>]*name="(cbid\.[^"]*)"[^>]*>([\s\S]*?)<\/select>/gi
  while ((match = selectRe.exec(text)) != null) {
    const body = match[2]
    const selected =
      body.match(/<option[^>]*selected[^>]*value="([^"]*)"/i) ||
      body.match(/<option[^>]*value="([^"]*)"[^>]*selected/i)
    const value = selected ? selected[1] : (body.match(/<option[^>]*value="([^"]*)"/i)?.[1] ?? '')
    fields.set(match[1], { kind: 'select', value: decodeHtml(value), checked: false })
  }

  return { token, fields, cbe }
}

function repackCbiSubmission(state, overrides = {}) {
  const body = new URLSearchParams()
  if (state.token) body.set('token', state.token)
  body.set('cbi.submit', '1')
  for (const [name, value] of state.cbe) body.set(name, value)
  for (const [name, field] of state.fields) {
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, name)
    if (field.kind === 'checkbox') {
      const checked = hasOverride ? Boolean(overrides[name]) : field.checked
      if (checked) body.set(name, field.value || '1')
      continue
    }
    body.set(name, hasOverride ? String(overrides[name]) : field.value)
  }
  return body.toString()
}

async function postCbiBody(path, bodyString) {
  const { response } = await performRequest(resolveLuciPath(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: bodyString,
    redirect: 'manual'
  })
  if (response.status >= 400) throw new Error(`HTTP ${response.status} @ ${path}`)
  return true
}

// Returns the page HTML, or null when the app is not installed on this
// firmware (404 / non-CBI body) so callers can show 未安装.
async function fetchCbiPage(path) {
  try {
    const html = await fetchMaybeJson(resolveLuciPath(path))
    return typeof html === 'string' && html.includes('cbid.') ? html : null
  } catch {
    return null
  }
}

const SOCAT_RULE_TEXT_KEYS = {
  remarks: 'remarks',
  listen_port: 'listenPort',
  dest_ip: 'destIp',
  dest_port: 'destPort',
  dest_proto: 'destProto',
  family: 'family'
}

export async function fetchSocatConfig() {
  const html = await fetchCbiPage(P.socat)
  if (!html) return { installed: false, enabled: false, rules: [] }

  const { fields } = parseCbiFormState(html)
  const globalEnabled = Boolean(fields.get('cbid.socat.global.enable')?.checked)

  const rules = new Map()
  for (const [name, field] of fields) {
    const matched = name.match(/^cbid\.socat\.([a-f0-9]+)\.([a-z_]+)$/)
    if (!matched || matched[1] === 'global') continue
    const [, id, option] = matched
    if (!rules.has(id)) {
      rules.set(id, {
        id,
        remarks: '-',
        enabled: false,
        firewallAccept: false,
        listenPort: '-',
        destIp: '-',
        destPort: '-',
        destProto: '-',
        family: '-'
      })
    }
    const rule = rules.get(id)
    if (field.kind === 'checkbox') {
      if (option === 'enable') rule.enabled = field.checked
      if (option === 'firewall_accept') rule.firewallAccept = field.checked
      if (option in SOCAT_RULE_TEXT_KEYS) rule[SOCAT_RULE_TEXT_KEYS[option]] = field.checked ? '1' : '0'
      continue
    }
    const key = SOCAT_RULE_TEXT_KEYS[option]
    if (key) rule[key] = field.value || '-'
  }

  return { installed: true, enabled: globalEnabled, rules: [...rules.values()] }
}

export async function setSocatEnabled(on) {
  const html = await fetchCbiPage(P.socat)
  if (!html) throw new Error('Socat 未安装')
  const state = parseCbiFormState(html)
  const name = 'cbid.socat.global.enable'
  if (!state.fields.has(name)) throw new Error('Socat 页面没有全局开关')
  await postCbiBody(P.socat, repackCbiSubmission(state, { [name]: Boolean(on) }))
  return { ok: true, changed: true }
}

export async function setSocatRuleEnabled(ruleId, on) {
  const html = await fetchCbiPage(P.socat)
  if (!html) throw new Error('Socat 未安装')
  const state = parseCbiFormState(html)
  const name = `cbid.socat.${ruleId}.enable`
  if (!state.fields.has(name)) throw new Error('Socat 页面没有该规则')
  await postCbiBody(P.socat, repackCbiSubmission(state, { [name]: Boolean(on) }))
  return { ok: true, changed: true }
}

export async function fetchTurboAccConfig() {
  const html = await fetchCbiPage(P.turboAcc)
  if (!html) {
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

  const { fields } = parseCbiFormState(html)
  const bool = (key) => Boolean(fields.get(`cbid.turboacc.config.${key}`)?.checked)
  const select = (key) => String(fields.get(`cbid.turboacc.config.${key}`)?.value || '')

  return {
    installed: true,
    swFlow: bool('sw_flow'),
    sfeFlow: bool('sfe_flow'),
    bbrCca: bool('bbr_cca'),
    dnsCaching: bool('dns_caching'),
    fullconeNat: select('fullcone_nat') === '1',
    dnsCachingMode: select('dns_caching_mode') || '-',
    dnsCachingDns: String(fields.get('cbid.turboacc.config.dns_caching_dns')?.value || '')
  }
}

const TURBO_ACC_CHECKBOXES = {
  swFlow: 'sw_flow',
  sfeFlow: 'sfe_flow',
  bbrCca: 'bbr_cca',
  dnsCaching: 'dns_caching'
}

export async function setTurboAccOption(option, on) {
  const html = await fetchCbiPage(P.turboAcc)
  if (!html) throw new Error('Turbo ACC 未安装')
  const state = parseCbiFormState(html)

  let name
  let overrides
  if (option === 'fullconeNat') {
    name = 'cbid.turboacc.config.fullcone_nat'
    overrides = { [name]: on ? '1' : '0' }
  } else {
    const key = TURBO_ACC_CHECKBOXES[option]
    if (!key) throw new Error(`未知的 Turbo ACC 选项：${option}`)
    name = `cbid.turboacc.config.${key}`
    overrides = { [name]: Boolean(on) }
  }
  if (!state.fields.has(name)) throw new Error('Turbo ACC 页面没有该选项')

  await postCbiBody(P.turboAcc, repackCbiSubmission(state, overrides))
  return { ok: true, changed: true }
}

// Active UPnP port mappings (miniupnpd leases). The LuCI upnp page fills its
// "active redirects" table from this JSON endpoint; anything non-array (404,
// login page, JS builds without the page) reads as 未安装.
export async function fetchUpnpMappings() {
  try {
    const data = await fetchMaybeJson(resolveLuciPath(P.upnpStatus))
    if (!Array.isArray(data)) return { installed: false, mappings: [] }
    return {
      installed: true,
      mappings: data.map((item) => ({
        proto: String(item?.proto || '-').toUpperCase(),
        extPort: String(item?.extport ?? '-'),
        intAddr: String(item?.intaddr || '-'),
        descr: String(item?.descr || '')
      }))
    }
  } catch {
    return { installed: false, mappings: [] }
  }
}

function parseAdGuardHomeMetaFromHtml(html) {
  const prefix = 'cbid.AdGuardHome.AdGuardHome'
  return {
    enabled: extractInputValueByName(html, `${prefix}.enabled`) === '1',
    httpPort: extractInputValueByName(html, `${prefix}.httpport`) || '-',
    redirectMode: extractSelectedOptionValue(html, `${prefix}.redirect`) || '-',
    binPath: extractInputValueByName(html, `${prefix}.binpath`) || '-',
    configPath: extractInputValueByName(html, `${prefix}.configpath`) || '-',
    workDir: extractInputValueByName(html, `${prefix}.workdir`) || '-',
    logFile: extractInputValueByName(html, `${prefix}.logfile`) || '-',
    verbose: extractInputValueByName(html, `${prefix}.verbose`) === '1',
    waitOnBoot: extractInputValueByName(html, `${prefix}.waitonboot`) === '1',
    backupFiles: extractDynListValues(html, `${prefix}.backupfile`),
    backupWorkDirPath: extractInputValueByName(html, `${prefix}.backupwdpath`) || '-',
    coreVersion: (() => {
      const match =
        typeof html === 'string'
          ? html.match(/核心版本:\s*<strong><font[^>]*>([^<]+)<\/font><\/strong>/i)
          : null
      return match?.[1] ? decodeHtml(String(match[1]).trim()) : '-'
    })()
  }
}

export async function fetchAdGuardHomeConfig() {
  const html = await fetchMaybeJson(resolveLuciPath(P.adguardHome))
  return { ...parseAdGuardHomeMetaFromHtml(html), sampledAt: Date.now() }
}

export async function fetchAdGuardHomeStatus() {
  const payload = await fetchMaybeJson(resolveLuciPath(P.adguardHomeStatus))
  if (!payload || typeof payload !== 'object') throw new Error('AdGuardHome 状态返回格式无效')
  return {
    running: Boolean(payload.running),
    redirected: Boolean(payload.redirect),
    sampledAt: Date.now()
  }
}

function findFirstDdnsGoSectionName(html) {
  if (typeof html !== 'string') return 'cfg018967'
  const match = html.match(/name=["']cbid\.ddns-go\.([^.]+)\.enabled["']/i)
  return match?.[1] ? String(match[1]).trim() : 'cfg018967'
}

function parseDdnsGoMetaFromHtml(html) {
  const section = findFirstDdnsGoSectionName(html)
  const prefix = `cbid.ddns-go.${section}`
  return {
    section,
    enabled: extractInputValueByName(html, `${prefix}.enabled`) === '1',
    port: extractInputValueByName(html, `${prefix}.port`) || '-',
    updateInterval: extractInputValueByName(html, `${prefix}.time`) || '-',
    compareTimes: extractInputValueByName(html, `${prefix}.ctimes`) || '-',
    skipVerify: extractInputValueByName(html, `${prefix}.skipverify`) === '1',
    dnsServer: extractInputValueByName(html, `${prefix}.dns`) || '-',
    noWeb: extractInputValueByName(html, `${prefix}.noweb`) === '1',
    delay: extractInputValueByName(html, `${prefix}.delay`) || '-',
    description: (() => {
      const match =
        typeof html === 'string' ? html.match(/<div class=["']cbi-map-descr["']>([\s\S]*?)<\/div>/i) : null
      return match?.[1] ? stripHtml(match[1]).trim() : ''
    })()
  }
}

export async function fetchDdnsGoConfig() {
  const html = await fetchMaybeJson(resolveLuciPath(P.ddnsGo))
  return { ...parseDdnsGoMetaFromHtml(html), sampledAt: Date.now() }
}

export async function fetchDdnsGoStatus() {
  const payload = await fetchMaybeJson(resolveLuciPath(P.ddnsGoStatus))
  if (!payload || typeof payload !== 'object') throw new Error('DDNS-GO 状态返回格式无效')
  return { running: Boolean(payload.running), sampledAt: Date.now() }
}

export async function fetchAppFilterStatus() {
  const [runPayload, basePayload] = await Promise.all([
    fetchMaybeJson(resolveLuciPath(P.appfilterStatus)).catch(() => null),
    fetchMaybeJson(resolveLuciPath(P.appfilterBase)).catch(() => null)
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
