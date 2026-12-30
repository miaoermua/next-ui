/* Router connection state: address / scheme and shared constants. */

export const UBUS_SESSION = '00000000000000000000000000000000'
export const DEFAULT_ROUTER_ADDRESS = '10.0.0.199'
export const DEFAULT_ROUTER_SCHEME = 'http'

let runtimeRouterAddress = DEFAULT_ROUTER_ADDRESS
let runtimeRouterScheme = DEFAULT_ROUTER_SCHEME

export function getRuntimeRouterAddress() {
  return runtimeRouterAddress
}

export function getRuntimeRouterScheme() {
  return runtimeRouterScheme
}

export function setRuntimeRouterAddressState(address, scheme) {
  runtimeRouterAddress = address
  runtimeRouterScheme = scheme
}

export function getDefaultRouterAddress() {
  return DEFAULT_ROUTER_ADDRESS
}

export function getDefaultRouterScheme() {
  return DEFAULT_ROUTER_SCHEME
}

/**
 * Normalise a router address string.
 *
 * Accepts an empty value (falls back to the default), a bare IP / host, an
 * address with a scheme and an address with a port. Returns
 * `{ valid, address, scheme }`.
 */
export function normalizeRouterAddress(address) {
  const text = String(address || '').trim().replace(/\/$/, '')

  if (!text) {
    return { valid: false, address: DEFAULT_ROUTER_ADDRESS, scheme: DEFAULT_ROUTER_SCHEME }
  }

  const withScheme = /^https?:\/\//i.test(text) ? text : `${DEFAULT_ROUTER_SCHEME}://${text}`

  try {
    const parsed = new URL(withScheme)
    if (!parsed.host) {
      return { valid: false, address: DEFAULT_ROUTER_ADDRESS, scheme: DEFAULT_ROUTER_SCHEME }
    }
    return {
      valid: true,
      address: parsed.host || DEFAULT_ROUTER_ADDRESS,
      scheme: (parsed.protocol || '').replace(':', '').toLowerCase() || DEFAULT_ROUTER_SCHEME
    }
  } catch {
    return { valid: false, address: DEFAULT_ROUTER_ADDRESS, scheme: DEFAULT_ROUTER_SCHEME }
  }
}

export function parseBooleanEnv(value, fallback = false) {
  const text = String(value ?? '').trim().toLowerCase()
  if (!text) return fallback
  if (['1', 'true', 'yes', 'on'].includes(text)) return true
  if (['0', 'false', 'no', 'off'].includes(text)) return false
  return fallback
}

export function getRouterDefaults() {
  const env = (import.meta.env || {}) as Record<string, string | undefined>
  const envAddress = String(env.VITE_ROUTER_ADDRESS || '').trim()
  const envUsername = String(env.VITE_ROUTER_USERNAME || '').trim() || 'root'
  const envPassword = String(env.VITE_ROUTER_PASSWORD || '')
  const normalizedAddress = normalizeRouterAddress(envAddress)
  const hasCredential = Boolean(envPassword)

  return {
    address: normalizedAddress.valid
      ? `${normalizedAddress.scheme}://${normalizedAddress.address}`
      : `${DEFAULT_ROUTER_SCHEME}://${DEFAULT_ROUTER_ADDRESS}`,
    username: envUsername,
    password: envPassword,
    autoLogin: parseBooleanEnv(env.VITE_ROUTER_AUTO_LOGIN, hasCredential)
  }
}
