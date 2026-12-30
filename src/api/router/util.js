/* Shared helpers used by both the Lua (Lean) and LuCI2 (ImmortalWrt) adapters. */

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function formatBytes(value) {
  const safe = Math.max(0, Number(value) || 0)
  if (safe >= 1024 ** 3) return `${(safe / 1024 ** 3).toFixed(2)} GB`
  if (safe >= 1024 ** 2) return `${(safe / 1024 ** 2).toFixed(0)} MB`
  if (safe >= 1024) return `${(safe / 1024).toFixed(0)} KB`
  return `${safe.toFixed(0)} B`
}

export function bytesToMbps(value) {
  return (value * 8) / 1_000_000
}

export function rawToMbps(raw) {
  const safe = Math.max(0, Number(raw) || 0)
  if (safe > 1_000_000) return bytesToMbps(safe)
  if (safe > 20_000) return safe / 1000
  return safe
}

export function computeRateFromCounters(previous, current, seconds) {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || current < previous || seconds <= 0) {
    return null
  }
  return bytesToMbps((current - previous) / seconds)
}

export function parsePercent(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return clamp(raw, 0, 1000)
  if (typeof raw !== 'string') return 0
  const match = raw.match(/-?\d+(?:\.\d+)?/)
  if (!match) return 0
  return clamp(Number(match[0]), 0, 1000)
}

export function parseCpuUsagePercent(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return clamp(Math.round(value), 0, 100)
  if (typeof value !== 'string') return null
  const match = value.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  return clamp(Math.round(Number(match[0])), 0, 100)
}

// OpenWrt's system.info load values are 16.16 fixed point; Lua overview's
// loadavg is also scaled (65535 = 1.0).
export function parseLoadAverage(value) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  if (numeric > 1024) return numeric / 65535
  return numeric
}

export function parseCpuCoresFromText(text) {
  if (typeof text !== 'string') return null
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return null

  let match = normalized.match(/(?:^|\b)(\d+)\s*C\s*\d+\s*T(?:\b|$)/i)
  if (match?.[1]) return Number(match[1])

  match = normalized.match(/(?:^|\b)(\d+)\s*C(?:\b|$)/i)
  if (match?.[1]) return Number(match[1])

  match = normalized.match(/(?:^|\b)(\d+)\s*core(?:s)?(?:\b|$)/i)
  if (match?.[1]) return Number(match[1])

  return null
}

export function parseCpuCores(...candidates) {
  for (const item of candidates) {
    if (typeof item === 'number' && Number.isFinite(item) && item >= 1 && item <= 256) {
      return Math.round(item)
    }
    if (typeof item === 'string') {
      const parsed = parseCpuCoresFromText(item)
      if (typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 1 && parsed <= 256) {
        return Math.round(parsed)
      }
    }
  }
  return null
}

export function parseCpuModel(rawCpuInfo) {
  const text = String(rawCpuInfo || '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  if (/(AMD|Intel)/i.test(text)) return text
  if (/\d+(?:\.\d+)?\s*MHz/i.test(text)) return null
  return text
}

export function parseCpuModelFromCpuinfoText(text) {
  if (typeof text !== 'string') return null
  const lines = text.split(/\r?\n/)
  const patterns = [
    /^model\s+name\s*:\s*(.+)$/i,
    /^hardware\s*:\s*(.+)$/i,
    /^processor\s*:\s*(.+)$/i,
    /^cpu\s*:\s*(.+)$/i
  ]
  for (const line of lines) {
    for (const pattern of patterns) {
      const matched = line.match(pattern)
      if (matched?.[1]) {
        const parsed = parseCpuModel(matched[1])
        if (parsed) return parsed
      }
    }
  }
  const fallbackMatch = lines.join(' ').match(/\b(?:AMD|Intel)[^\n]{4,120}/i)
  return fallbackMatch?.[0] ? parseCpuModel(fallbackMatch[0]) : null
}

export function decodeMaybeBase64(text) {
  if (typeof text !== 'string') return ''
  const raw = text.trim()
  if (!raw) return ''
  try {
    const decoded = atob(raw)
    if (/model\s+name|vendor_id|processor|hardware/i.test(decoded)) return decoded
  } catch {
    /* ignore */
  }
  return raw
}

export function extractNumbers(input) {
  if (typeof input !== 'string') return []
  const matches = input.match(/-?\d+(?:\.\d+)?/g)
  if (!matches) return []
  return matches.map((item) => Number(item)).filter((item) => Number.isFinite(item))
}

export function getLatestTextLine(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1)
}

export function walkForNumber(value, preferredKeys) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (!value || typeof value !== 'object') return null
  for (const key of preferredKeys) {
    if (key in value && typeof value[key] === 'number' && Number.isFinite(value[key])) {
      return value[key]
    }
  }
  for (const key of Object.keys(value)) {
    const nested = walkForNumber(value[key], preferredKeys)
    if (nested !== null) return nested
  }
  return null
}

export function readPayloadNumbers(payload) {
  if (typeof payload === 'string') {
    return extractNumbers(getLatestTextLine(payload) ?? payload)
  }
  if (Array.isArray(payload)) {
    return payload
      .flatMap((item) => readPayloadNumbers(item))
      .map((item) => Number(item))
      .filter((item) => Number.isFinite(item))
  }
  if (payload && typeof payload === 'object') {
    return Object.values(payload)
      .flatMap((item) => readPayloadNumbers(item))
      .map((item) => Number(item))
      .filter((item) => Number.isFinite(item))
  }
  return []
}

export function extractIpList(rawList) {
  if (!Array.isArray(rawList)) return []
  const values = []
  for (const item of rawList) {
    if (!item) continue
    if (typeof item === 'string') {
      const value = item.trim()
      if (value && !values.includes(value)) values.push(value)
      continue
    }
    if (typeof item === 'object') {
      const candidate = item.address || item.addr || item.ipaddr || item.ip || item.masked || item.value || ''
      const mask = item.mask || item.netmask || item.prefix
      const value = String(candidate || '').trim()
      if (!value) continue
      const withMask =
        Number.isFinite(Number(mask)) && !value.includes('/') ? `${value}/${Number(mask)}` : value
      if (!values.includes(withMask)) values.push(withMask)
    }
  }
  return values
}

export function isLikelyPublicIpv6(value) {
  const text = String(value || '').trim().toLowerCase()
  if (!text) return false
  return !(text.startsWith('fe80') || text.startsWith('fd2d'))
}

export function pickPrimaryPublicIp(candidates, kind = 'ipv4') {
  const list = Array.isArray(candidates) ? candidates : []
  const filtered = list.map((item) => String(item || '').trim()).filter(Boolean)
  if (kind === 'ipv6') {
    return filtered.filter(isLikelyPublicIpv6)[0] || '-'
  }
  return filtered[0] || '-'
}

export function normalizeLeaseItem(item, index) {
  if (!item || typeof item !== 'object') return null
  return {
    id: `${item.ipaddr || item.ip6addr || item.macaddr || 'lease'}-${index}`,
    hostname: item.hostname ? String(item.hostname) : '-',
    ipaddr: item.ipaddr || item.ip6addr || '-',
    macaddr: item.macaddr || '-',
    expires: Number(item.expires) || 0
  }
}

export function normalizeLease6Item(item, index) {
  if (!item || typeof item !== 'object') return null
  const ip6addr = String(item.ip6addr || item.ipaddr || '-').replace(/\s+/g, ' ').trim()
  return {
    id: `${ip6addr || item.hostname || 'lease6'}-${index}`,
    hostname: item.hostname ? String(item.hostname) : '-',
    ip6addr: ip6addr || '-',
    expires: Number(item.expires) || 0
  }
}

export function normalizeProcessEntry(entry, index = 0) {
  if (!entry || typeof entry !== 'object') return null
  const pid = Number(entry.pid ?? entry.PID ?? entry.process ?? entry[0])
  if (!Number.isFinite(pid) || pid <= 0) return null

  const command =
    entry.command ?? entry.cmd ?? entry.COMMAND ?? entry.name ?? entry.exe ?? entry[4] ?? entry[3] ?? '-'
  const user = entry.user ?? entry.USER ?? entry.owner ?? entry[1] ?? 'root'
  const cpu = parsePercent(entry.cpu ?? entry['%CPU'] ?? entry.cpu_percent ?? entry[2])
  const mem = parsePercent(entry.mem ?? entry['%MEM'] ?? entry.mem_percent ?? entry[3])

  return {
    id: `${pid}-${index}`,
    pid,
    user: String(user),
    cpu,
    mem,
    command: String(command).trim() || '-'
  }
}

export function stripHtml(text) {
  return String(text).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

export function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}
