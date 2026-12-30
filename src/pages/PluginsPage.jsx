import { useEffect, useState } from 'preact/hooks'
import { ArrowUpRight, CheckCircle2, XCircle } from 'lucide-react'
import {
  fetchAdGuardHomeConfig,
  fetchAdGuardHomeStatus,
  fetchAppFilterStatus,
  fetchDdnsGoConfig,
  fetchDdnsGoStatus,
  fetchSocatConfig,
  fetchTurboAccConfig,
  setRouterAddress,
  setSocatEnabled,
  setSocatRuleEnabled,
  setTurboAccOption
} from '../api/router'
import { Skeleton, SkeletonTextBlock } from '../components/Skeleton'
import { Switch } from '../components/Switch'

// Binary status pill — the check/cross icon carries the state at a glance.
function StatusPill({ ok, label, tone = 'neutral' }) {
  const Icon = ok ? CheckCircle2 : XCircle
  const toneClass =
    ok && tone === 'run'
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
      : !ok && tone === 'run'
        ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300'
        : ok
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
          : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${toneClass}`}>
      <Icon size={13} className="shrink-0" />
      {label}
    </span>
  )
}


function PluginCardSkeleton({ rows = 5 }) {
  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900" aria-hidden="true">
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-40" />
        <div className="flex gap-2">
          <Skeleton className="h-7 w-24 rounded-full" />
          <Skeleton className="h-7 w-20 rounded-full" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: rows }, (_, index) => (
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800" key={index}>
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-2 h-4 w-full" />
          </div>
        ))}
      </div>
    </section>
  )
}

export function PluginsPage({ credentials, authState, refreshTick = 0, refreshMode = '5000' }) {
  const [loading, setLoading] = useState(false)
  const [loadedOnce, setLoadedOnce] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [updatedAt, setUpdatedAt] = useState('')
  const [adgConfig, setAdgConfig] = useState({
    enabled: false,
    httpPort: '-',
    redirectMode: '-',
    coreVersion: '-',
    binPath: '-',
    configPath: '-',
    workDir: '-',
    logFile: '-',
    verbose: false,
    waitOnBoot: false,
    backupFiles: [],
    backupWorkDirPath: '-'
  })
  const [adgStatus, setAdgStatus] = useState({
    running: false,
    redirected: false
  })
  const [ddnsConfig, setDdnsConfig] = useState({
    enabled: false,
    port: '-',
    updateInterval: '-',
    compareTimes: '-',
    skipVerify: false,
    dnsServer: '-',
    noWeb: false,
    delay: '-',
    description: ''
  })
  const [ddnsStatus, setDdnsStatus] = useState({
    running: false
  })
  const [appFilter, setAppFilter] = useState({
    runningStatus: '-',
    workMode: '-',
    recordEnabled: '-'
  })
  const [socat, setSocat] = useState({ installed: false, enabled: false, rules: [] })
  const [socatWorking, setSocatWorking] = useState('')
  const [turboAcc, setTurboAcc] = useState({
    installed: false,
    swFlow: false,
    sfeFlow: false,
    bbrCca: false,
    dnsCaching: false,
    fullconeNat: false,
    dnsCachingMode: '-',
    dnsCachingDns: ''
  })
  const [turboWorking, setTurboWorking] = useState('')

  const normalizedAddress = String(credentials.address || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/$/, '')
  const adgLuciUrl = normalizedAddress
    ? `http://${normalizedAddress}/cgi-bin/luci/admin/services/AdGuardHome`
    : '#'
  const appFilterLuciUrl = normalizedAddress
    ? `http://${normalizedAddress}/cgi-bin/luci/admin/services/appfilter`
    : '#'
  const ddnsGoLuciUrl = normalizedAddress
    ? `http://${normalizedAddress}/cgi-bin/luci/admin/services/ddns-go`
    : '#'
  const socatLuciUrl = normalizedAddress
    ? `http://${normalizedAddress}/cgi-bin/luci/admin/network/socat`
    : '#'
  const turboAccLuciUrl = normalizedAddress
    ? `http://${normalizedAddress}/cgi-bin/luci/admin/network/turboacc`
    : '#'
  const adgWebUiUrl = normalizedAddress && adgConfig.httpPort !== '-'
    ? `http://${normalizedAddress}:${adgConfig.httpPort}`
    : '#'
  const ddnsGoWebUiUrl = normalizedAddress && ddnsConfig.port !== '-'
    ? `http://${normalizedAddress}:${ddnsConfig.port}`
    : '#'

  const loadPlugins = async () => {
    try {
      setRouterAddress(credentials.address)
    } catch {
      setStatusText('请先输入正确的路由器地址，再刷新插件信息。')
      return
    }

    setLoading(true)
    setStatusText('')

    try {
      const [config, status, ddns, ddnsStatus, appFilterStatus, socatConfig, turboAccConfig] =
        await Promise.all([
          fetchAdGuardHomeConfig(),
          fetchAdGuardHomeStatus().catch(() => ({ running: false, redirected: false })),
          fetchDdnsGoConfig().catch(() => null),
          fetchDdnsGoStatus().catch(() => ({ running: false })),
          fetchAppFilterStatus().catch(() => ({ runningStatus: '-', workMode: '-', recordEnabled: '-' })),
          fetchSocatConfig().catch(() => ({ installed: false, enabled: false, rules: [] })),
          fetchTurboAccConfig().catch(() => ({
            installed: false,
            swFlow: false,
            sfeFlow: false,
            bbrCca: false,
            dnsCaching: false,
            fullconeNat: false,
            dnsCachingMode: '-',
            dnsCachingDns: ''
          }))
        ])

      setSocat(socatConfig)
      setTurboAcc(turboAccConfig)

      setAdgConfig({
        enabled: Boolean(config.enabled),
        httpPort: config.httpPort || '-',
        redirectMode: config.redirectMode || '-',
        coreVersion: config.coreVersion || '-',
        binPath: config.binPath || '-',
        configPath: config.configPath || '-',
        workDir: config.workDir || '-',
        logFile: config.logFile || '-',
        verbose: Boolean(config.verbose),
        waitOnBoot: Boolean(config.waitOnBoot),
        backupFiles: Array.isArray(config.backupFiles) ? config.backupFiles : [],
        backupWorkDirPath: config.backupWorkDirPath || '-'
      })

      setAdgStatus({
        running: Boolean(status.running),
        redirected: Boolean(status.redirected)
      })

      setDdnsConfig({
        enabled: Boolean(ddns?.enabled),
        port: ddns?.port || '-',
        updateInterval: ddns?.updateInterval || '-',
        compareTimes: ddns?.compareTimes || '-',
        skipVerify: Boolean(ddns?.skipVerify),
        dnsServer: ddns?.dnsServer || '-',
        noWeb: Boolean(ddns?.noWeb),
        delay: ddns?.delay || '-',
        description: ddns?.description || ''
      })

      setDdnsStatus({
        running: Boolean(ddnsStatus?.running)
      })

      setAppFilter({
        runningStatus: appFilterStatus?.runningStatus || '-',
        workMode: appFilterStatus?.workMode || '-',
        recordEnabled: appFilterStatus?.recordEnabled || '-'
      })

      setUpdatedAt(
        new Date().toLocaleTimeString('zh-CN', {
          hour12: false
        })
      )
    } catch (error) {
      setStatusText(error?.message || '读取 AdGuardHome 配置失败，请确认 LuCI 登录态与插件安装状态。')
    } finally {
      setLoadedOnce(true)
      setLoading(false)
    }
  }

  // Targeted CBI writes: repack the form with only the target field flipped
  // (see docs/api-adapter.md "Write operations"), then refetch real state.
  const toggleSocatGlobal = async (nextOn) => {
    setSocatWorking('global')
    try {
      await setSocatEnabled(nextOn)
      setSocat(await fetchSocatConfig())
      setStatusText('')
    } catch (error) {
      setStatusText(error?.message || '切换 Socat 失败')
    } finally {
      setSocatWorking('')
    }
  }

  const toggleSocatRule = async (ruleId, nextOn) => {
    setSocatWorking(ruleId)
    try {
      await setSocatRuleEnabled(ruleId, nextOn)
      setSocat(await fetchSocatConfig())
      setStatusText('')
    } catch (error) {
      setStatusText(error?.message || '切换 Socat 规则失败')
    } finally {
      setSocatWorking('')
    }
  }

  const toggleTurboAcc = async (option, nextOn) => {
    setTurboWorking(option)
    try {
      await setTurboAccOption(option, nextOn)
      setTurboAcc(await fetchTurboAccConfig())
      setStatusText('')
    } catch (error) {
      setStatusText(error?.message || '切换 Turbo ACC 失败')
    } finally {
      setTurboWorking('')
    }
  }

  useEffect(() => {
    if (!authState.authenticated || !authState.luciAuthenticated) {
      setStatusText('未登录路由器，无法读取插件信息。')
      return
    }
    if (refreshMode === 'off') {
      setStatusText('自动刷新已关闭，用顶栏刷新按钮手动加载。')
      return
    }

    loadPlugins()
  }, [authState.authenticated, authState.luciAuthenticated, credentials.address, refreshMode])

  // Global manual refresh from the top bar.
  useEffect(() => {
    if (!refreshTick) {
      return
    }
    loadPlugins()
  }, [refreshTick])

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">插件</h2>
          {loadedOnce ? (
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">LuCI 服务页面</p>
          ) : (
            <div className="mt-2 max-w-48">
              <SkeletonTextBlock lines={1} />
            </div>
          )}
        </div>
      </div>

      {!loadedOnce && loading ? (
        <>
          <PluginCardSkeleton rows={5} />
          <PluginCardSkeleton rows={3} />
          <PluginCardSkeleton rows={6} />
        </>
      ) : (
        <>
      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">AdGuardHome 状态</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
              href={adgWebUiUrl}
              rel="noreferrer"
              target="_blank"
              title={adgWebUiUrl === '#' ? '请先确认地址和管理端口' : adgWebUiUrl}
            >
              AdH 管理入口 WebUI
              <ArrowUpRight className="h-3 w-3" />
            </a>
            <a
              className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
              href={adgLuciUrl}
              rel="noreferrer"
              target="_blank"
              title={adgLuciUrl === '#' ? '请先填写路由器地址' : adgLuciUrl}
            >
              插件路径入口
              <ArrowUpRight className="h-3 w-3" />
            </a>
            <StatusPill ok={adgConfig.enabled} label={adgConfig.enabled ? '已启用' : '未启用'} />
            <StatusPill ok={adgStatus.running} label={adgStatus.running ? '运行中' : '未运行'} tone="run" />
            <StatusPill ok={adgStatus.redirected} label={adgStatus.redirected ? '已重定向' : '未重定向'} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">核心版本</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.coreVersion}</p>
          </div>
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">网页管理端口</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.httpPort}</p>
          </div>
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">6060 重定向</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.redirectMode}</p>
          </div>
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">详细日志</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.verbose ? '已启用' : '未启用'}</p>
          </div>
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">开机后网络准备好时重启</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.waitOnBoot ? '已启用' : '未启用'}</p>
          </div>
        </div>

        <details className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-700 dark:bg-zinc-800">
          <summary className="cursor-pointer list-none text-sm font-semibold text-zinc-900 marker:hidden dark:text-zinc-100">
            <span className="inline-flex items-center gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">▸</span>
              路径与备份详情
            </span>
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">执行文件路径</p>
              <p className="mt-1 break-all font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.binPath}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">配置文件路径</p>
              <p className="mt-1 break-all font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.configPath}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">工作目录</p>
              <p className="mt-1 break-all font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.workDir}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">运行日志</p>
              <p className="mt-1 break-all font-semibold text-zinc-900 dark:text-zinc-100">{adgConfig.logFile}</p>
            </div>
          </div>

          <div className="mt-3 rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-700 dark:bg-zinc-900/60">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">关机备份文件</p>
            <p className="mt-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {adgConfig.backupFiles.length ? adgConfig.backupFiles.join(' / ') : '-'}
            </p>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">备份路径：{adgConfig.backupWorkDirPath}</p>
          </div>
        </details>
      </section>

      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">应用过滤</h3>
          <a
            className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
            href={appFilterLuciUrl}
            rel="noreferrer"
            target="_blank"
            title={appFilterLuciUrl === '#' ? '请先填写路由器地址' : appFilterLuciUrl}
          >
            应用过滤入口
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>

        <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">运行状态</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{appFilter.runningStatus}</p>
          </div>
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">工作模式</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{appFilter.workMode}</p>
          </div>
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">应用记录</p>
            <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{appFilter.recordEnabled}</p>
          </div>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">DDNS-GO 状态</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
              href={ddnsGoWebUiUrl}
              rel="noreferrer"
              target="_blank"
              title={ddnsGoWebUiUrl === '#' ? '请先确认地址和访问端口' : ddnsGoWebUiUrl}
            >
              DDNS-Go 管理入口 WebUI
              <ArrowUpRight className="h-3 w-3" />
            </a>
            <a
              className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
              href={ddnsGoLuciUrl}
              rel="noreferrer"
              target="_blank"
              title={ddnsGoLuciUrl === '#' ? '请先填写路由器地址' : ddnsGoLuciUrl}
            >
              DDNS-GO 入口
              <ArrowUpRight className="h-3 w-3" />
            </a>
            <span
              className={`rounded-full px-2.5 py-1 font-medium ${
                ddnsConfig.enabled
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
              }`}
            >
              {ddnsConfig.enabled ? '已启用' : '未启用'}
            </span>
            <span
              className={`rounded-full px-2.5 py-1 font-medium ${
                ddnsStatus.running
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                  : 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300'
              }`}
            >
              {ddnsStatus.running ? '服务已启动' : '服务未启动'}
            </span>
          </div>
        </div>

        {ddnsConfig.description ? (
          <p className="rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            {ddnsConfig.description}
          </p>
        ) : null}

        <details className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-700 dark:bg-zinc-800">
          <summary className="cursor-pointer list-none text-sm font-semibold text-zinc-900 marker:hidden dark:text-zinc-100">
            <span className="inline-flex items-center gap-2">
              <span className="text-zinc-500 dark:text-zinc-400">▸</span>
              DDNS-GO 参数详情
            </span>
          </summary>

          <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">访问端口</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{ddnsConfig.port}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">更新间隔</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{ddnsConfig.updateInterval}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">间隔 N 次与服务商比对</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{ddnsConfig.compareTimes}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">指定 DNS 服务器</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{ddnsConfig.dnsServer}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">跳过证书验证</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{ddnsConfig.skipVerify ? '是' : '否'}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">不启动 Web 服务</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{ddnsConfig.noWeb ? '是' : '否'}</p>
            </div>
            <div className="rounded-lg bg-white p-3 dark:bg-zinc-900/60">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">开机延时启动（秒）</p>
              <p className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">{ddnsConfig.delay}</p>
            </div>
          </div>
        </details>
      </section>

      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Socat 端口转发</h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
              href={socatLuciUrl}
              rel="noreferrer"
              target="_blank"
              title={socatLuciUrl === '#' ? '请先填写路由器地址' : socatLuciUrl}
            >
              LuCI Socat 页
              <ArrowUpRight className="h-3 w-3" />
            </a>
            {socat.installed && (
              <Switch
                ariaLabel="切换 Socat 全局启用"
                enabled={socat.enabled}
                working={socatWorking === 'global'}
                onToggle={() => toggleSocatGlobal(!socat.enabled)}
              />
            )}
          </div>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">来源：/cgi-bin/luci/admin/network/socat</p>

        {!socat.installed ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">未安装 Socat。</p>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <StatusPill ok={socat.enabled} label={socat.enabled ? '全局已启用' : '全局未启用'} />
            </div>
            {socat.rules.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">没有转发规则。</p>
            ) : (
              <ul className="space-y-2">
                {socat.rules.map((rule) => (
                  <li
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-700"
                  >
                    <div className="text-xs">
                      <span className="font-medium text-zinc-800 dark:text-zinc-100">{rule.remarks}</span>
                      <span className="ml-2 text-zinc-500 dark:text-zinc-400">
                        {rule.listenPort} → {rule.destIp}:{rule.destPort}（{rule.destProto}）
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill ok={rule.enabled} label={rule.enabled ? '启用' : '停用'} />
                      <Switch
                        ariaLabel={`切换 Socat 规则 ${rule.remarks}`}
                        enabled={rule.enabled}
                        working={socatWorking === rule.id}
                        onToggle={() => toggleSocatRule(rule.id, !rule.enabled)}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Turbo ACC 网络加速</h3>
          <a
            className="inline-flex items-center gap-1 rounded-full border border-zinc-300 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800 text-xs"
            href={turboAccLuciUrl}
            rel="noreferrer"
            target="_blank"
            title={turboAccLuciUrl === '#' ? '请先填写路由器地址' : turboAccLuciUrl}
          >
            LuCI Turbo ACC 页
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">来源：/cgi-bin/luci/admin/network/turboacc</p>

        {!turboAcc.installed ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">未安装 Turbo ACC。</p>
        ) : (
          <div className="space-y-2">
            {[
              { key: 'swFlow', label: '软件流加速（sw_flow）', on: turboAcc.swFlow },
              { key: 'sfeFlow', label: 'SFE 硬件流加速（sfe_flow）', on: turboAcc.sfeFlow },
              { key: 'bbrCca', label: 'BBR/CCA 拥塞控制（bbr_cca）', on: turboAcc.bbrCca },
              { key: 'dnsCaching', label: 'DNS 缓存（dns_caching）', on: turboAcc.dnsCaching },
              { key: 'fullconeNat', label: 'FullCone NAT（fullcone_nat）', on: turboAcc.fullconeNat }
            ].map((item) => (
              <div
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-700"
              >
                <span className="text-xs text-zinc-700 dark:text-zinc-200">{item.label}</span>
                <Switch
                  ariaLabel={`切换 Turbo ACC ${item.key}`}
                  enabled={item.on}
                  working={turboWorking === item.key}
                  onToggle={() => toggleTurboAcc(item.key, !item.on)}
                />
              </div>
            ))}
            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <p className="text-zinc-500 dark:text-zinc-400">缓存模式：{turboAcc.dnsCachingMode}</p>
              <p className="break-all text-zinc-500 dark:text-zinc-400">缓存 DNS：{turboAcc.dnsCachingDns || '-'}</p>
            </div>
          </div>
        )}
      </section>

        </>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">{statusText || `上次更新时间：${updatedAt || '--:--:--'}`}</p>
    </section>
  )
}
