/* ubus JSON-RPC client (used by the LuCI2 / ImmortalWrt adapter).
 *
 * Endpoint: POST /ubus  { jsonrpc: "2.0", id, method: "call", params: [...] }
 * Reply:    { result: [status, data] }   status 0 = success
 * Errors:   { error: { code, message } }  -32002 = access denied, -32000 = not found
 */

import { fetchMaybeJson } from './transport'
import { UBUS_SESSION } from './state'

let session = UBUS_SESSION

export class UbusError extends Error {
  code

  constructor(code, message) {
    super(message || `ubus error ${code}`)
    this.name = 'UbusError'
    this.code = code
  }
}

export function getUbusSessionToken() {
  return session
}

export function resetUbusSession() {
  session = UBUS_SESSION
}

async function rpcCall(params) {
  return fetchMaybeJson('/ubus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method: 'call', params })
  })
}

function throwRpcError(payload) {
  const error = payload?.error
  const code = Number(error?.code) || -1
  throw new UbusError(code, error?.message || `ubus error (${code})`)
}

/**
 * Log into ubus with username / password. Stores the resulting session token.
 */
export async function ubusLogin(username, password) {
  const payload = await rpcCall([
    UBUS_SESSION,
    'session',
    'login',
    { username, password, timeout: 3600 }
  ])

  if (payload?.error) {
    const code = Number(payload.error.code) || -1
    if (code === 6) throw new UbusError(6, '登录失败：用户名或密码错误（ubus code 6）')
    throw new UbusError(code, payload.error.message || `登录失败（ubus error ${code}）`)
  }

  const tuple = payload?.result
  if (!Array.isArray(tuple)) throw new Error('登录失败（ubus 返回格式异常）')

  const status = Number(tuple[0])
  if (status !== 0) {
    if (status === 6) throw new UbusError(6, '登录失败：用户名或密码错误（ubus code 6）')
    throw new UbusError(status, `登录失败（ubus code ${status}）`)
  }

  const token = tuple[1]?.ubus_rpc_session
  if (!token) throw new Error('登录失败（ubus 未返回会话）')

  session = token
  return token
}

/**
 * Call an ubus object method. Returns the result payload (tuple[1]) or `{}`.
 */
export async function ubusCall(object, method, data = {}) {
  const payload = await rpcCall([session, object, method, data])

  if (payload?.error) throwRpcError(payload)

  const tuple = payload?.result
  if (!Array.isArray(tuple)) throw new UbusError(-1, 'ubus 返回格式异常')

  const status = Number(tuple[0])
  if (status !== 0) {
    if (status === 6) throw new UbusError(6, 'ubus access denied')
    if (status === 4) throw new UbusError(4, `ubus 未找到：${object}`)
    throw new UbusError(status, `ubus ${object}.${method} 失败（code ${status}）`)
  }

  return tuple[1] ?? {}
}

/** Read a text file through ubus `file.read` (luci-base acl). */
export async function ubusReadFile(path) {
  const data = await ubusCall('file', 'read', { path })
  const raw = typeof data?.data === 'string' ? data.data : ''
  if (!raw) return ''
  // rpcd returns base64 for binary payloads; plain text passes through as-is
  try {
    const decoded = atob(raw.replace(/\s+/g, ''))
    if (/^[\x09\x0a\x0d\x20-\x7e]*$/.test(decoded)) return decoded
  } catch {
    /* not base64 */
  }
  return raw
}
