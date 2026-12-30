/* Low level HTTP transport. All requests go through the Vite dev proxy
 * prefix `/router-api`, which forwards them to the router currently selected
 * by the `x-router-host` / `x-router-scheme` headers. */

import { getRuntimeRouterAddress, getRuntimeRouterScheme } from './state'

export function resolveApiUrl(url) {
  const normalizedPath = url.startsWith('/') ? url : `/${url}`
  return `/router-api${normalizedPath}`
}

export function buildRouterHeaders(extraHeaders = {}) {
  return {
    'x-router-host': getRuntimeRouterAddress(),
    'x-router-scheme': getRuntimeRouterScheme(),
    ...extraHeaders
  }
}

export async function performRequest(url, init: RequestInit = {}) {
  const targetUrl = resolveApiUrl(url)
  const response = await fetch(targetUrl, {
    credentials: 'include',
    redirect: 'manual',
    ...init,
    headers: buildRouterHeaders(init.headers || {})
  })

  const contentType = response.headers.get('content-type') || ''
  let body

  if (contentType.includes('application/json')) {
    try {
      body = await response.json()
    } catch {
      body = null
    }
  } else {
    const text = await response.text()
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }

  return { response, body, targetUrl }
}

export async function fetchMaybeJson(url, init: RequestInit = {}) {
  const request = await performRequest(url, init)

  if (!request.response.ok) {
    throw new Error(`HTTP ${request.response.status} @ ${request.targetUrl}`)
  }

  return request.body
}
