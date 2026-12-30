import { useEffect, useState } from 'preact/hooks'
import { ArrowUpRight, PowerOff } from 'lucide-react'
import {
  fetchInterfaceStatusBatch,
  fetchOpenClashConnStatus,
  fetchOpenClashSettings,
  fetchOpenClashToolbarStatus,
  fetchStartupEntries,
  enableOpenClashConfig,
  setRouterAddress,
  setStartupEntryEnabled,
  setStartupEntryRunning
} from '../api/router'
import { Skeleton, SkeletonTextBlock } from '../components/Skeleton'
import { Switch } from '../components/Switch'
import { formatUptime } from '../utils/format'

const CHART_SERIES_LENGTH = 240

function createSeries(length, generator) {
  return Array.from({ length }, (_, index) => generator(index))
}

function pushAndTrim(previous, nextValue) {
  const merged = [...previous, nextValue]
  if (merged.length <= CHART_SERIES_LENGTH) {
    return merged
  }

  return merged.slice(merged.length - CHART_SERIES_LENGTH)
}

function getSeriesBounds(seriesGroup) {
  const values = seriesGroup.flat()
  const min = Math.min(...values)
  const max = Math.max(...values)
  const gap = Math.max(1, max - min)

  return {
    min: min - gap * 0.12,
    max: max + gap * 0.12
  }
}

function createLinePath(points, width, height, min, max, padding = 12) {
  if (!points.length) {
    return ''
  }

  const usableWidth = width - padding * 2
  const usableHeight = height - padding * 2
  const range = Math.max(1, max - min)
  const step = points.length > 1 ? usableWidth / (points.length - 1) : 0

  return points
    .map((point, index) => {
      const x = padding + step * index
      const y = height - padding - ((point - min) / range) * usableHeight
      return `${index === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`
    })
    .join(' ')
}

function createAreaPath(points, width, height, min, max, padding = 12) {
  if (!points.length) {
    return ''
  }

  const line = createLinePath(points, width, height, min, max, padding)
  const usableWidth = width - padding * 2
  const step = points.length > 1 ? usableWidth / (points.length - 1) : 0
  const firstX = padding
  const lastX = padding + step * (points.length - 1)
  const baseY = height - padding

  return `${line} L ${lastX.toFixed(2)} ${baseY.toFixed(2)} L ${firstX.toFixed(2)} ${baseY.toFixed(2)} Z`
}

function formatRate(value) {
  return `${(value || 0).toFixed(1)} Mbps`
}

function ChartCanvas({ children }) {
  return (
    <div className="relative h-44 rounded-lg border border-zinc-200 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950/60">
      <div className="absolute inset-x-3 top-2 z-10 flex justify-between text-[10px] uppercase tracking-wide text-zinc-400">
        <span>新</span>
        <span>旧</span>
      </div>
      <div className="absolute inset-0 p-2">{children}</div>
    </div>
  )
}

function getPointByClientX(event, series, width, points = series.length) {
  if (!series.length || points <= 0) {
    return null
  }

  const rect = event.currentTarget.getBoundingClientRect()
  const relativeX = event.clientX - rect.left
  const clampedX = Math.max(0, Math.min(rect.width, relativeX))
  const ratio = rect.width > 0 ? clampedX / rect.width : 0
  const rawIndex = Math.round(ratio * (points - 1))
  const index = Math.max(0, Math.min(points - 1, rawIndex))
  const x = (index / Math.max(1, points - 1)) * width

  return {
    index,
    x
  }
}
function VpnTrafficCard({ iface, downSeries, upSeries, serviceSwitch }) {
  const width = 480
  const height = 180
  const [hoverPoint, setHoverPoint] = useState(null)
  const currentDown = downSeries[downSeries.length - 1] ?? 0
  const currentUp = upSeries[upSeries.length - 1] ?? 0
  const bounds = getSeriesBounds([downSeries, upSeries])
  const downPath = createLinePath(downSeries, width, height, bounds.min, bounds.max)
  const upPath = createLinePath(upSeries, width, height, bounds.min, bounds.max)
  const downAreaPath = createAreaPath(downSeries, width, height, bounds.min, bounds.max)

  const handleMove = (event) => {
    const point = getPointByClientX(event, downSeries, width)
    if (!point) {
      setHoverPoint(null)
      return
    }

    setHoverPoint({
      ...point,
      down: Number(downSeries[point.index] || 0),
      up: Number(upSeries[point.index] || 0)
    })
  }

  const handleLeave = () => setHoverPoint(null)

  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{iface.label} 流量</h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            接口 {iface.ifname || iface.id} · 协议 {iface.proto || '-'} · 运行 {formatUptime(iface.uptime)}
          </p>
          <div className="mt-2 flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200">
              <span className="h-2 w-2 rounded-full bg-sky-500" />
              下行 {formatRate(currentDown)}
            </span>
            <span className="flex items-center gap-1.5 text-zinc-700 dark:text-zinc-200">
              <span className="h-2 w-2 rounded-full bg-violet-500" />
              上行 {formatRate(currentUp)}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {serviceSwitch ? (
            <Switch
              ariaLabel={`切换 ${iface.label} 服务`}
              enabled={serviceSwitch.enabled}
              onToggle={serviceSwitch.onToggle}
              working={serviceSwitch.working}
            />
          ) : null}
          <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">最近 {downSeries.length} 个采样点</span>
        </div>
      </div>

      <ChartCanvas>
        <svg className="h-full w-full" preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`}>
          <defs>
            <linearGradient id={`vpnTrafficFill-${iface.id}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={downAreaPath} fill={`url(#vpnTrafficFill-${iface.id})`} />
          <path d={downPath} fill="none" stroke="#0ea5e9" strokeWidth="2" />
          <path d={upPath} fill="none" stroke="#8b5cf6" strokeWidth="2" />

          {hoverPoint ? (
            <line
              x1={hoverPoint.x}
              x2={hoverPoint.x}
              y1={10}
              y2={height - 10}
              stroke="#64748b"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
          ) : null}
        </svg>

        <div
          className="absolute inset-0"
          onMouseLeave={handleLeave}
          onMouseMove={handleMove}
        />

        {hoverPoint ? (
          <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-zinc-900/90 px-2 py-1 text-xs text-white dark:bg-zinc-100/90 dark:text-zinc-900">
            采样 #{hoverPoint.index + 1} · 下行 {formatRate(hoverPoint.down)} · 上行 {formatRate(hoverPoint.up)}
          </div>
        ) : null}
      </ChartCanvas>

      <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-zinc-600 dark:text-zinc-300 sm:grid-cols-2">
        <span className="rounded-md bg-zinc-100 px-2 py-1 dark:bg-zinc-800">总接收 {iface.rxHuman}</span>
        <span className="rounded-md bg-zinc-100 px-2 py-1 dark:bg-zinc-800">总发送 {iface.txHuman}</span>
      </div>
    </section>
  )
}


function VpnCardSkeleton() {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900" aria-hidden="true">
      <div className="mb-4 flex items-center justify-between">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-20 rounded-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800" key={index}>
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-2 h-4 w-full" />
          </div>
        ))}
      </div>
    </section>
  )
}

function OpenClashStatusCard({ status, loading, error, enabled, working, onToggle, zashboardUrl, luciSettingsUrl }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">OpenClash 实时状态</h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">来源：/cgi-bin/luci/admin/services/openclash/toolbar_show</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <a
            className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
            href={zashboardUrl}
            rel="noreferrer"
            target="_blank"
            title={zashboardUrl === '#' ? '请先确认路由器地址、端口与密钥' : zashboardUrl}
          >
            OpenClash Zashboard 入口
            <ArrowUpRight className="h-3 w-3" />
          </a>
          <a
            className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
            href={luciSettingsUrl}
            rel="noreferrer"
            target="_blank"
            title={luciSettingsUrl === '#' ? '请先确认路由器地址' : luciSettingsUrl}
          >
            OpenClash 设置页
            <ArrowUpRight className="h-3 w-3" />
          </a>
          <Switch
            ariaLabel="切换 OpenClash 启用状态"
            enabled={enabled}
            onToggle={onToggle}
            working={working}
          />
          <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            {loading ? '刷新中' : '已刷新'}
          </span>
        </div>
      </div>

      {error ? (
        <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
      ) : enabled === false ? (
        <div className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-4 dark:border-zinc-700 dark:bg-zinc-800">
          <PowerOff size={18} className="shrink-0 text-zinc-400 dark:text-zinc-500" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">未开启</p>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              OpenClash 未启用，无运行数据。打开右上角开关即可启用并应用。
            </p>
          </div>
        </div>
      ) : status ? (
        <>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">下行速率</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{status.down || '-'}</p>
            </div>
            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">上行速率</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{status.up || '-'}</p>
            </div>
            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">连接数</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{status.connections ?? 0}</p>
            </div>
            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">CPU / 内存</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{status.cpu || '-'}% / {status.mem || '-'}</p>
            </div>
            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Dashboard 端口</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{status.dashboardPort || '-'}</p>
            </div>
            <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">登录密钥</p>
              <p className="mt-1 break-all font-semibold text-zinc-900 dark:text-zinc-100">{status.dashboardSecret || '(未设置)'}</p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 text-xs text-zinc-600 dark:text-zinc-300 sm:grid-cols-4">
            <span className="rounded-md bg-zinc-100 px-2 py-1 dark:bg-zinc-800">累计下载 {status.down_total || '-'}</span>
            <span className="rounded-md bg-zinc-100 px-2 py-1 dark:bg-zinc-800">累计上传 {status.up_total || '-'}</span>
            <span className="rounded-md bg-zinc-100 px-2 py-1 dark:bg-zinc-800">负载 {status.load_avg || '-'}</span>
            <span className="rounded-md bg-zinc-100 px-2 py-1 dark:bg-zinc-800">采样 {status.sampledAtText || '--:--:--'}</span>
          </div>
        </>
      ) : (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">暂无 OpenClash 数据。</p>
      )}
    </section>
  )
}

export function VpnPage({ credentials, authState, refreshTick = 0, refreshMode = '5000' }) {
  const [ifaceCards, setIfaceCards] = useState([])
  const [statusText, setStatusText] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [openClash, setOpenClash] = useState(null)
  const [openClashAvailable, setOpenClashAvailable] = useState(false)
  // null = unknown (endpoint unreachable), false = main switch off.
  const [openClashEnabled, setOpenClashEnabled] = useState(null)
  const [openClashLoading, setOpenClashLoading] = useState(false)
  const [openClashError, setOpenClashError] = useState('')
  const [openClashSettings, setOpenClashSettings] = useState({
    dashboardPort: '-',
    dashboardSecret: ''
  })
  // Boot (init.d) state per VPN service from the startup list:
  // { easytier, tailscale, openclash } → true | false | null (unknown).
  const [vpnBootStates, setVpnBootStates] = useState({
    easytier: null,
    tailscale: null,
    openclash: null
  })
  const [workingService, setWorkingService] = useState('')

  const loadVpnData = async () => {
    try {
      setRouterAddress(credentials.address)
    } catch {
      setStatusText('请先输入正确的路由器地址，再刷新 VPN 数据。')
      return
    }

    setLoading(true)
    setStatusText('')

    try {
      const rows = await fetchInterfaceStatusBatch(['EasyTier', 'tailscale'])
      const now = Date.now()

      setIfaceCards((previous) => {
        return rows.map((row) => {
          const prev = previous.find((item) => item.id === row.id)
          const prevSample = prev?.sample
          const elapsedSeconds = prevSample && now > prevSample.sampledAt
            ? Math.max(1, (now - prevSample.sampledAt) / 1000)
            : null

          const downMbps =
            prevSample && elapsedSeconds && row.rxBytes >= prevSample.rxBytes
              ? Math.max(0, ((row.rxBytes - prevSample.rxBytes) * 8) / elapsedSeconds / 1_000_000)
              : 0

          const upMbps =
            prevSample && elapsedSeconds && row.txBytes >= prevSample.txBytes
              ? Math.max(0, ((row.txBytes - prevSample.txBytes) * 8) / elapsedSeconds / 1_000_000)
              : 0

          return {
            id: row.id,
            label: String(row.id || '').toLowerCase() === 'easytier' ? 'EasyTier' : 'Tailscale',
            ifname: row.ifname,
            proto: row.proto,
            uptime: row.uptime,
            rxHuman: `${(row.rxBytes / 1024 / 1024).toFixed(1)} MB`,
            txHuman: `${(row.txBytes / 1024 / 1024).toFixed(1)} MB`,
            downSeries: pushAndTrim(prev?.downSeries || createSeries(CHART_SERIES_LENGTH, () => 0), downMbps),
            upSeries: pushAndTrim(prev?.upSeries || createSeries(CHART_SERIES_LENGTH, () => 0), upMbps),
            sample: {
              rxBytes: row.rxBytes,
              txBytes: row.txBytes,
              sampledAt: now
            }
          }
        })
      })

      if (!rows.length) {
        setStatusText('未检测到 EasyTier 或 Tailscale 接口，已隐藏对应 VPN 图表。')
      }
    } catch (error) {
      setStatusText(error?.message || '读取 VPN 接口状态失败。')
      setIfaceCards([])
    } finally {
      setLoadedOnce(true)
      setLoading(false)
    }
  }

  const loadOpenClashStatus = async () => {
    try {
      setRouterAddress(credentials.address)
    } catch {
      setOpenClashError('请先输入正确的路由器地址，再刷新 OpenClash 数据。')
      return
    }

    setOpenClashLoading(true)
    setOpenClashError('')

    try {
      const [data, settings, connStatus] = await Promise.all([
        fetchOpenClashToolbarStatus(),
        fetchOpenClashSettings().catch(() => ({
          dashboardPort: '-',
          dashboardSecret: ''
        })),
        // Best-effort: if conn_status is unavailable we keep showing data
        // rather than falsely claiming OpenClash is off.
        fetchOpenClashConnStatus().catch(() => null)
      ])

      setOpenClashEnabled(connStatus ? connStatus.enabled : null)

      setOpenClashSettings({
        dashboardPort: settings.dashboardPort || '-',
        dashboardSecret: settings.dashboardSecret || ''
      })

      setOpenClash({
        down: typeof data.downRaw === 'string' && data.downRaw ? data.downRaw : `${data.downRateMbps.toFixed(2)} Mbps`,
        up: typeof data.upRaw === 'string' && data.upRaw ? data.upRaw : `${data.upRateMbps.toFixed(2)} Mbps`,
        down_total: data.downTotal,
        up_total: data.upTotal,
        connections: data.connections,
        load_avg: data.loadAvg,
        mem: data.mem,
        cpu: data.cpu,
        dashboardPort: settings.dashboardPort || '-',
        dashboardSecret: settings.dashboardSecret || '',
        sampledAtText: new Date(data.sampledAt).toLocaleTimeString('zh-CN', { hour12: false })
      })
      setOpenClashAvailable(true)
    } catch (error) {
      setOpenClashError(error?.message || '读取 OpenClash 数据失败。')
      setOpenClashEnabled(null)
    } finally {
      setOpenClashLoading(false)
    }
  }

  // Reads the boot (init.d) state of the VPN services from the startup list.
  const loadVpnServiceStates = async () => {
    try {
      setRouterAddress(credentials.address)
      const payload = await fetchStartupEntries(300)
      const byName = {}
      for (const item of payload.items) byName[String(item.name).toLowerCase()] = Boolean(item.enabled)
      setVpnBootStates({
        easytier: byName.easytier ?? null,
        tailscale: byName.tailscale ?? null,
        openclash: byName.openclash ?? null
      })
    } catch {
      // Boot state stays unknown; switches fall back to optimistic display.
      setVpnBootStates({ easytier: null, tailscale: null, openclash: null })
    }
  }

  // Targeted toggles — each action is a single-field POST to LuCI, so no
  // other pending config changes get committed.
  //   on:  enable at boot + apply now (start / OpenClash switch_config)
  //   off: stop now + disable at boot
  const toggleVpnService = async (key, nextOn) => {
    setWorkingService(key)
    setStatusText('')
    setOpenClashError('')

    try {
      if (key === 'openclash') {
        if (nextOn) {
          // switch_config writes uci enable=1 and restarts with the CURRENT
          // config file — the only targeted way to flip the main switch.
          await enableOpenClashConfig()
          await setStartupEntryEnabled('openclash', true)
        } else {
          await setStartupEntryRunning('openclash', 'stop')
          await setStartupEntryEnabled('openclash', false)
        }
        await loadOpenClashStatus()
      } else {
        const service = key === 'easytier' ? 'easytier' : 'tailscale'
        if (nextOn) {
          await setStartupEntryEnabled(service, true)
          await setStartupEntryRunning(service, 'start')
        } else {
          await setStartupEntryRunning(service, 'stop')
          await setStartupEntryEnabled(service, false)
        }
      }
      await loadVpnServiceStates()
      setStatusText(nextOn ? `已开启 ${key === 'openclash' ? 'OpenClash' : key}` : `已关闭 ${key === 'openclash' ? 'OpenClash' : key}`)
    } catch (error) {
      const message = error?.message || `切换 ${key} 失败`
      if (key === 'openclash') setOpenClashError(message)
      else setStatusText(message)
    } finally {
      setWorkingService('')
    }
  }

  const normalizedAddress = String(credentials.address || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/$/, '')
  const effectiveDashboardPort = openClashSettings.dashboardPort && openClashSettings.dashboardPort !== '-'
    ? openClashSettings.dashboardPort
    : openClash?.dashboardPort && openClash.dashboardPort !== '-'
      ? openClash.dashboardPort
      : '9090'
  const effectiveDashboardSecret =
    openClashSettings.dashboardSecret || openClash?.dashboardSecret || ''
  const openClashZashboardUrl = normalizedAddress
    ? `http://${normalizedAddress}:${effectiveDashboardPort}/ui/zashboard/#/setup?hostname=${encodeURIComponent(normalizedAddress)}&port=${encodeURIComponent(effectiveDashboardPort)}&secret=${encodeURIComponent(effectiveDashboardSecret)}`
    : '#'
  const luciOpenClashSettingsUrl = normalizedAddress
    ? `http://${normalizedAddress}/cgi-bin/luci/admin/services/openclash/settings/`
    : '#'
  // OpenClash is "on" only when neither the boot state nor the uci main
  // switch says off (unknown counts as on, so a failed probe doesn't lie).
  const openClashSwitchOn = vpnBootStates.openclash !== false && openClashEnabled !== false

  useEffect(() => {
    if (!authState.authenticated || !authState.luciAuthenticated) {
      setIfaceCards([])
      setStatusText('未登录路由器，无法读取 VPN 数据。')
      setOpenClash(null)
      setOpenClashAvailable(false)
      setOpenClashEnabled(null)
      setOpenClashSettings({ dashboardPort: '-', dashboardSecret: '' })
      setVpnBootStates({ easytier: null, tailscale: null, openclash: null })
      return
    }

    if (refreshMode === 'off') {
      setStatusText('自动刷新已关闭，用顶栏刷新按钮手动加载。')
      return
    }

    loadVpnData()
    loadOpenClashStatus()
    loadVpnServiceStates()

    // Auto-refresh speed comes from the settings menu; 0 = read once / off.
    const refreshInterval = refreshMode === '1000' ? 1000 : refreshMode === '5000' ? 5000 : 0
    if (!refreshInterval) {
      return undefined
    }

    const timer = window.setInterval(() => {
      loadVpnData()
      loadOpenClashStatus()
    }, refreshInterval)

    return () => window.clearInterval(timer)
  }, [authState.authenticated, authState.luciAuthenticated, credentials.address, refreshMode])

  // Global manual refresh from the top bar.
  useEffect(() => {
    if (!refreshTick) {
      return
    }
    loadVpnData()
    loadOpenClashStatus()
    loadVpnServiceStates()
  }, [refreshTick])

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">VPN</h2>
          {loadedOnce ? (
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">自动检测 EasyTier / Tailscale，并展示实时流量走势</p>
          ) : (
            <div className="mt-2 max-w-md">
              <SkeletonTextBlock lines={1} />
            </div>
          )}
        </div>
      </div>

      {!loadedOnce && openClashLoading ? (
        <VpnCardSkeleton />
      ) : openClashAvailable ? (
        <OpenClashStatusCard
          enabled={openClashSwitchOn}
          error={openClashError}
          loading={openClashLoading}
          luciSettingsUrl={luciOpenClashSettingsUrl}
          onToggle={() => toggleVpnService('openclash', !openClashSwitchOn)}
          status={openClash}
          working={workingService === 'openclash'}
          zashboardUrl={openClashZashboardUrl}
        />
      ) : null}

      {!loadedOnce && loading ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {Array.from({ length: 2 }, (_, index) => (
            <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900" key={`vpn-traffic-skeleton-${index}`}>
              <Skeleton className="h-4 w-36" />
              <Skeleton className="mt-2 h-3 w-56" />
              <Skeleton className="mt-4 h-44 w-full" />
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
              </div>
            </section>
          ))}
        </div>
      ) : ifaceCards.length ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {ifaceCards.map((iface) => {
            const serviceKey = String(iface.id || '').toLowerCase() === 'easytier' ? 'easytier' : 'tailscale'
            const bootEnabled = vpnBootStates[serviceKey]
            return (
              <VpnTrafficCard
                key={iface.id}
                downSeries={iface.downSeries}
                iface={iface}
                serviceSwitch={{
                  enabled: bootEnabled !== false,
                  onToggle: () => toggleVpnService(serviceKey, !(bootEnabled !== false)),
                  working: workingService === serviceKey
                }}
                upSeries={iface.upSeries}
              />
            )
          })}
        </div>
      ) : (
        <section className="rounded-xl border border-zinc-200 bg-white p-6 text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400">
          未检测到可展示流量图的 VPN 接口（EasyTier / Tailscale）。
        </section>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {statusText ||
          (refreshMode === '1000'
            ? 'VPN 数据每 1 秒自动刷新一次。'
            : refreshMode === '5000'
              ? 'VPN 数据每 5 秒自动刷新一次。'
              : refreshMode === 'once'
                ? 'VPN 数据只读一次，用顶栏刷新按钮手动更新。'
                : '自动刷新已关闭，用顶栏刷新按钮手动加载。')}
      </p>
    </section>
  )
}

