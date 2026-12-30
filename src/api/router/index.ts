/* Public router API layer.
 *
 * Two adapters are supported and selected automatically after login:
 *   - `lua-luci`  Lean / LEDE Lua LuCI  (cookie session + /cgi-bin/luci/admin/... endpoints)
 *   - `js-luci2`  ImmortalWrt JS LuCI2  (ubus JSON-RPC at /ubus)
 *
 * Pages import the fetch / login helpers from `../api/router` and never care
 * which adapter is active. */

import {
  UBUS_SESSION,
  getDefaultRouterAddress,
  getDefaultRouterScheme,
  getRouterDefaults,
  getRuntimeRouterAddress,
  getRuntimeRouterScheme,
  normalizeRouterAddress,
  setRuntimeRouterAddressState
} from './state'
import { performRequest } from './transport'
import { getUbusSessionToken, resetUbusSession, ubusLogin } from './ubus'
import * as luaLuci from './lua-luci'
import * as jsLuci2 from './js-luci2'
import type { RouterApi } from './types'

// Adapter contract: assigning the module namespaces to RouterApi makes a
// missing or signature-drifting adapter function a typecheck error.
const luaLuciAdapter: RouterApi = luaLuci
const jsLuci2Adapter: RouterApi = jsLuci2

export { getRouterDefaults }

let adapterMode = null // 'lua-luci' | 'js-luci2' | null
let luciSessionActive = false

function resetSessions() {
  resetUbusSession()
  luaLuci.resetLuaLuciSession()
  jsLuci2.resetJsLuci2Session()
  adapterMode = null
  luciSessionActive = false
}

export function getAdapterMode() {
  return adapterMode
}

/**
 * Determine which LuCI implementation is answering.
 *
 * 1. Fingerprint the login page (`GET /cgi-bin/luci/`), which works
 *    unauthenticated on both implementations:
 *    - Lua LuCI (Lean) serves a classic form login (`form-login`, xhr.js)
 *    - JS LuCI2 serves a small JS app shell (`data-page`, luci.js)
 * 2. Fallback: probe `/admin/status/overview?status=1` — with a web session
 *    present Lean answers JSON, LuCI2 returns the app shell.
 */
async function detectAdapter() {
  try {
    const probe = await performRequest('/cgi-bin/luci/')
    const text = typeof probe.body === 'string' ? probe.body : ''

    if (text.includes('form-login') || text.includes('resources/xhr.js')) {
      adapterMode = 'lua-luci'
      return adapterMode
    }

    if (text.includes('data-page') || text.includes('resources/luci.js')) {
      adapterMode = 'js-luci2'
      return adapterMode
    }
  } catch {
    /* fall through to the JSON probe */
  }

  try {
    const probe = await performRequest(luaLuci.resolveLuciPath('/admin/status/overview?status=1'))
    const body = probe.body
    if (probe.response.ok && body && typeof body === 'object' && !Array.isArray(body)) {
      adapterMode = 'lua-luci'
      return adapterMode
    }
  } catch {
    /* ignore, assume js-luci2 */
  }

  adapterMode = 'js-luci2'
  return adapterMode
}

let detectPromise = null

/**
 * Resolve the active adapter for a dispatch. When no login has run yet
 * (adapterMode still null — e.g. cookie-only sessions reused from a
 * previous browser login) fingerprint the router first; otherwise every
 * fetch would silently fall back to the ubus adapter and read empty data.
 */
function ensureAdapter() {
  if (adapterMode) {
    return Promise.resolve(adapterMode === 'lua-luci' ? luaLuciAdapter : jsLuci2Adapter)
  }
  if (!detectPromise) {
    detectPromise = detectAdapter().finally(() => {
      detectPromise = null
    })
  }
  return detectPromise.then(() => (adapterMode === 'lua-luci' ? luaLuciAdapter : jsLuci2Adapter))
}

export function getRouterAuthState() {
  const ubusReady = getUbusSessionToken() !== UBUS_SESSION
  return {
    authenticated: ubusReady || (adapterMode === 'lua-luci' && luciSessionActive),
    luciAuthenticated: luciSessionActive,
    adapter: adapterMode,
    token: getUbusSessionToken(),
    address: `${getRuntimeRouterScheme()}://${getRuntimeRouterAddress()}`
  }
}

export function resetRouterAuth() {
  resetSessions()
  return getRouterAuthState()
}

export function setRouterAddress(address) {
  const normalized = normalizeRouterAddress(address)

  if (!normalized.valid) {
    throw new Error('路由器地址格式无效，请输入 10.0.0.199 或 http://10.0.0.199')
  }

  const changed =
    normalized.address !== getRuntimeRouterAddress() || normalized.scheme !== getRuntimeRouterScheme()

  setRuntimeRouterAddressState(normalized.address, normalized.scheme)

  if (changed) resetSessions()

  return getRouterAuthState()
}

/**
 * Log in to the router:
 *   1. detect the adapter from the login page fingerprint (works
 *      unauthenticated on both LuCI implementations)
 *   2. ubus session (required by js-luci2, best-effort on lua-luci)
 *   3. LuCI form login — only for lua-luci (sets the `sysauth` cookie the
 *      Lua endpoints need). js-luci2 rejects form logins by design, so we
 *      never attempt one there.
 */
export async function loginRouter(username, password) {
  if (!username || !password) {
    throw new Error('用户名和密码不能为空')
  }

  resetSessions()

  // Identify the adapter from the login page first — this works
  // unauthenticated on both LuCI implementations.
  await detectAdapter()

  if (adapterMode === 'js-luci2') {
    // Pure ubus. LuCI2 rejects form logins by design (403 +
    // `x-luci-login-required`), so never attempt one — it would only produce
    // a bogus "用户名或密码错误" warning.
    await ubusLogin(username, password)

    return {
      ...getRouterAuthState(),
      warning: ''
    }
  }

  // lua-luci: the cookie session is what the endpoints need. Lean builds
  // often refuse ubus `session.login` even with valid credentials (the same
  // password works for the form but ubus answers code 6), so ubus is
  // best-effort here and its failure is not a warning.
  try {
    await ubusLogin(username, password)
  } catch {
    /* best-effort */
  }

  await luaLuci.luciLogin(username, password) // throws on wrong credentials
  luciSessionActive = true

  return {
    ...getRouterAuthState(),
    warning: ''
  }
}

export function resolveLuciPath(path) {
  return luaLuci.resolveLuciPath(path)
}

/* ── data fetchers (dispatched to the active adapter) ────────────────── */

export function fetchOverviewStatus() {
  return ensureAdapter().then((a) => a.fetchOverviewStatus())
}

export function fetchIfaceTrafficRates() {
  return ensureAdapter().then((a) => a.fetchIfaceTrafficRates())
}

export function fetchRealtimeConnections() {
  return ensureAdapter().then((a) => a.fetchRealtimeConnections())
}

export function fetchRealtimeBandwidth() {
  return ensureAdapter().then((a) => a.fetchRealtimeBandwidth())
}

export function fetchSystemSnapshot(cpuCoresGuess = 4) {
  return ensureAdapter().then((a) => a.fetchSystemSnapshot(cpuCoresGuess))
}

export function fetchTopProcesses() {
  return ensureAdapter().then((a) => a.fetchTopProcesses())
}

export function fetchStartupEntries(limit = 30) {
  return ensureAdapter().then((a) => a.fetchStartupEntries(limit))
}

export function fetchInstalledPackages(limit = 2000) {
  return ensureAdapter().then((a) => a.fetchInstalledPackages(limit))
}

export function fetchPackagesStorageMeta() {
  return ensureAdapter().then((a) => a.fetchPackagesStorageMeta())
}

export function fetchNetworkLanConfig() {
  return ensureAdapter().then((a) => a.fetchNetworkLanConfig())
}

export function fetchNetworkWanConfig() {
  return ensureAdapter().then((a) => a.fetchNetworkWanConfig())
}

export function fetchDhcpLanIpv6Config() {
  return ensureAdapter().then((a) => a.fetchDhcpLanIpv6Config())
}

export function fetchInterfaceStatusByName(ifaceName) {
  return ensureAdapter().then((a) => a.fetchInterfaceStatusByName(ifaceName))
}

export function fetchInterfaceStatusBatch(ifaceNames = []) {
  return ensureAdapter().then((a) => a.fetchInterfaceStatusBatch(ifaceNames))
}

export function fetchPublicNetworkAddresses() {
  return ensureAdapter().then((a) => a.fetchPublicNetworkAddresses())
}

export function fetchOpenClashToolbarStatus() {
  return ensureAdapter().then((a) => a.fetchOpenClashToolbarStatus())
}

export function fetchOpenClashSettings() {
  return ensureAdapter().then((a) => a.fetchOpenClashSettings())
}

export function fetchOpenClashConnStatus() {
  return ensureAdapter().then((a) => a.fetchOpenClashConnStatus())
}

export function fetchOpenClashConfigName() {
  return ensureAdapter().then((a) => a.fetchOpenClashConfigName())
}

export function enableOpenClashConfig() {
  return ensureAdapter().then((a) => a.enableOpenClashConfig())
}

export function setStartupEntryEnabled(name, enabled) {
  return ensureAdapter().then((a) => a.setStartupEntryEnabled(name, enabled))
}

export function setStartupEntryRunning(name, action) {
  return ensureAdapter().then((a) => a.setStartupEntryRunning(name, action))
}

export function fetchAdGuardHomeConfig() {
  return ensureAdapter().then((a) => a.fetchAdGuardHomeConfig())
}

export function fetchAdGuardHomeStatus() {
  return ensureAdapter().then((a) => a.fetchAdGuardHomeStatus())
}

export function fetchDdnsGoConfig() {
  return ensureAdapter().then((a) => a.fetchDdnsGoConfig())
}

export function fetchDdnsGoStatus() {
  return ensureAdapter().then((a) => a.fetchDdnsGoStatus())
}

export function fetchAppFilterStatus() {
  return ensureAdapter().then((a) => a.fetchAppFilterStatus())
}

export function fetchSocatConfig() {
  return ensureAdapter().then((a) => a.fetchSocatConfig())
}

export function setSocatEnabled(on) {
  return ensureAdapter().then((a) => a.setSocatEnabled(on))
}

export function setSocatRuleEnabled(ruleId, on) {
  return ensureAdapter().then((a) => a.setSocatRuleEnabled(ruleId, on))
}

export function fetchTurboAccConfig() {
  return ensureAdapter().then((a) => a.fetchTurboAccConfig())
}

export function fetchUpnpMappings() {
  return ensureAdapter().then((a) => a.fetchUpnpMappings())
}

export function setTurboAccOption(option, on) {
  return ensureAdapter().then((a) => a.setTurboAccOption(option, on))
}

/* ── diagnostics ─────────────────────────────────────────────────────── */

export async function diagnoseRouterConnection(options: { username?: string; password?: string } = {}) {
  const username = String(options.username || '').trim() || 'root'
  const password = String(options.password || '').trim()
  const checks = []
  const pushCheck = (name, ok, message) => checks.push({ name, ok, message })

  try {
    const res = await performRequest('/ubus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'call',
        params: [UBUS_SESSION, 'session', 'login', { username, password }]
      })
    })

    if (!res.response.ok) {
      pushCheck('ubus 接口可达性', false, `HTTP ${res.response.status}`)
    } else if (res.body?.error) {
      pushCheck('ubus 接口可达性', false, `RPC error ${res.body.error.code}`)
    } else {
      pushCheck('ubus 接口可达性', true, '可访问（返回正常）')
    }
  } catch (error) {
    pushCheck('ubus 接口可达性', false, error?.message || '请求失败')
  }

  try {
    const res = await performRequest('/cgi-bin/luci/')
    const status = res.response.status
    if (status >= 500) {
      pushCheck('LuCI 页面可达性', false, `HTTP ${status}`)
    } else {
      pushCheck('LuCI 页面可达性', true, status === 403 ? 'HTTP 403（需要登录）' : '页面可访问')
    }
  } catch (error) {
    pushCheck('LuCI 页面可达性', false, error?.message || '请求失败')
  }

  let loginOk = false
  if (username && password) {
    try {
      const state = await loginRouter(username, password)
      const ok = Boolean(state.luciAuthenticated || state.authenticated)
      loginOk = ok
      pushCheck(
        'LuCI 登录状态',
        ok,
        ok
          ? `已登录（适配器：${state.adapter || '-'}）${state.warning ? `（${state.warning}）` : ''}`
          : state.warning || '已登录 ubus，但 LuCI 会话未建立'
      )
    } catch (error) {
      pushCheck('LuCI 登录状态', false, error?.message || '登录失败')
    }
  } else {
    pushCheck('LuCI 登录状态', false, '未提供用户名/密码，未执行登录测试')
  }

  if (!loginOk) {
    // Without a session every data endpoint would fail with misleading
    // adapter errors (e.g. ubus Access denied on a Lua box) — skip them.
    pushCheck('概览数据', false, '未登录，跳过')
    pushCheck('Realtime 连接数', false, '未登录，跳过')
    pushCheck('Realtime 流量', false, '未登录，跳过')
    pushCheck('Processes 页面', false, '未登录，跳过')

    return {
      checks,
      passed: checks.filter((item) => item.ok).length,
      total: checks.length,
      sampledAt: Date.now()
    }
  }

  try {
    await fetchOverviewStatus()
    pushCheck('概览数据', true, '可读取')
  } catch (error) {
    pushCheck('概览数据', false, error?.message || '读取失败')
  }

  try {
    await fetchRealtimeConnections()
    pushCheck('Realtime 连接数', true, '可读取')
  } catch (error) {
    pushCheck('Realtime 连接数', false, error?.message || '读取失败')
  }

  try {
    await fetchRealtimeBandwidth()
    pushCheck('Realtime 流量', true, '可读取')
  } catch (error) {
    pushCheck('Realtime 流量', false, error?.message || '读取失败')
  }

  try {
    await fetchTopProcesses()
    pushCheck('Processes 页面', true, '可读取')
  } catch (error) {
    pushCheck('Processes 页面', false, error?.message || '读取失败')
  }

  return {
    checks,
    passed: checks.filter((item) => item.ok).length,
    total: checks.length,
    sampledAt: Date.now()
  }
}
