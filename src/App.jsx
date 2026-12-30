import { useEffect, useMemo, useState } from 'preact/hooks'
import {
  Activity,
  CheckCircle2,
  XCircle,
  Gauge,
  KeyRound,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Puzzle,
  RefreshCw,
  ArrowUpRight,
  Server,
  Shield,
  HardDrive,
  Network,
  Sun,
  Terminal,
  Menu,
  Info,
  Settings,
  Wrench,
  X,
  Zap,
  ZapOff
} from 'lucide-react'
import {
  getRouterDefaults,
  setRouterAddress
} from './api/router'
import { useTheme } from './hooks/useTheme'
import { useRouterAuth } from './hooks/useRouterAuth'
import { ServicesPage } from './pages/ServicesPage'
import { PluginsPage } from './pages/PluginsPage'
import { VpnPage } from './pages/VpnPage'
import { InstalledPackagesPage } from './pages/PackagesPage'
import { TerminalPage } from './pages/TerminalPage'
import { DashboardPage } from './pages/DashboardPage'
import { NetworkSettingsPage } from './pages/NetworkSettingsPage'

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: Gauge },
  { id: 'network', label: '网络', icon: Network },
  { id: 'terminal', label: '终端', icon: Terminal },
  { id: 'packages', label: '软件包', icon: HardDrive },
  { id: 'services', label: '服务', icon: Wrench },
  { id: 'plugins', label: '插件', icon: Puzzle },
  { id: 'vpn', label: 'VPN', icon: Shield },
  { id: 'storage', label: '存储', icon: HardDrive }
]

const PAGE_CONTENT = {
  storage: {
    title: '存储管理',
    description: '此处是存储管理内容...'
  }
}

const ROUTER_DEFAULTS = getRouterDefaults()

const MODAL_TRANSITION_MS = 220

function useAnimatedVisibility(open, duration = MODAL_TRANSITION_MS) {
  const [shouldRender, setShouldRender] = useState(open)

  useEffect(() => {
    if (open) {
      setShouldRender(true)
      return undefined
    }

    const timer = window.setTimeout(() => {
      setShouldRender(false)
    }, duration)

    return () => window.clearTimeout(timer)
  }, [duration, open])

  return shouldRender
}

function LoginDiagnosticsCard({ diagnostics, loading, onRun, targetAddress }) {
  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">登录诊断</h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">目标：{targetAddress}（逐项检查连接链路）</p>
        </div>
        <button
          className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          disabled={loading}
          onClick={onRun}
          type="button"
        >
          {loading ? '诊断中...' : '运行诊断'}
        </button>
      </div>

      {diagnostics ? (
        <>
          <div className="rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            通过 {diagnostics.passed}/{diagnostics.total} · 时间 {new Date(diagnostics.sampledAt).toLocaleTimeString('zh-CN', { hour12: false })}
          </div>

          <div className="space-y-2">
            {diagnostics.checks.map((item) => {
              const ItemIcon = item.ok ? CheckCircle2 : XCircle
              return (
                <div
                  key={item.name}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs ${
                    item.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5 font-medium">
                    <ItemIcon size={13} className="shrink-0" />
                    <span className="truncate">{item.name}</span>
                  </span>
                  <span className="max-w-[55%] shrink-0 truncate text-right" title={item.message}>
                    {item.message}
                  </span>
                </div>
              )
            })}
          </div>
        </>
      ) : (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">点击“运行诊断”查看每一步是否可达。</p>
      )}
    </section>
  )
}

const THEME_OPTIONS = [
  { value: 'system', label: '系统', icon: Monitor },
  { value: 'light', label: '亮色', icon: Sun },
  { value: 'dark', label: '暗色', icon: Moon }
]

// Compact authentication status pill — the check/cross icon carries the state,
// the label stays short so the row never overflows.
function StatusChip({ ok, label }) {
  const Icon = ok ? CheckCircle2 : XCircle
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
        ok
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
          : 'border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
      }`}
      title={`${label} ${ok ? '已认证' : '未认证'}`}
    >
      <Icon size={12} className="shrink-0" />
      {label}
    </span>
  )
}

function SettingsModal({
  open,
  theme,
  onClose,
  onThemeChange,
  onToggleTheme,
  authState,
  autoLoginEnabled,
  credentials,
  authLoading,
  authMessage,
  diagnostics,
  diagnosticsLoading,
  diagnosticsOpen,
  onCredentialChange,
  onLogin,
  onLogout,
  onRunDiagnostics,
  onToggleAutoLogin,
  onToggleDiagnostics,
  refreshMode,
  onRefreshModeChange
}) {
  const shouldRender = useAnimatedVisibility(open)

  if (!shouldRender) {
    return null
  }

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 transition-opacity duration-200 ${
        open ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
      }`}
    >
      <button
        aria-label="关闭设置弹窗"
        className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
        type="button"
      />

      <section
        className={`relative z-10 max-h-[90vh] w-full max-w-3xl overflow-auto rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl transition-all duration-200 dark:border-zinc-700 dark:bg-zinc-900 ${
          open ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-2 scale-[0.98] opacity-0'
        }`}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">设置</h3>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">登录 API 与调用测试入口</p>
          </div>
          <button
            aria-label="关闭设置"
            className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            onClick={onClose}
            type="button"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-4">
          {/* 路由器连接 */}
          <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-800">
            <div className="mb-3 flex items-center gap-2">
              <Server size={15} className="shrink-0 text-zinc-500 dark:text-zinc-400" />
              <h4 className="text-sm font-medium text-zinc-900 dark:text-zinc-100">路由器连接</h4>
            </div>

            <form className="space-y-3" onSubmit={onLogin}>
              <div className="relative">
                <Server
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
                />
                <input
                  className="w-full rounded-lg border border-zinc-200 bg-white py-2 pl-9 pr-3 text-sm text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500"
                  onChange={onCredentialChange('address')}
                  placeholder="路由器地址（如 http://192.168.1.1）"
                  type="text"
                  value={credentials.address}
                />
              </div>

              <div className="relative">
                <KeyRound
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500"
                />
                <input
                  autoComplete="current-password"
                  className="w-full rounded-lg border border-zinc-200 bg-white py-2 pl-9 pr-3 text-sm text-zinc-900 outline-none transition focus:border-zinc-400 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-500"
                  onChange={onCredentialChange('password')}
                  placeholder="路由器密码"
                  type="password"
                  value={credentials.password}
                />
              </div>

              {/* 自动登录开关 */}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900/40">
                <div className="flex min-w-0 items-center gap-2">
                  {autoLoginEnabled ? (
                    <Zap size={14} className="shrink-0 text-amber-500" />
                  ) : (
                    <ZapOff size={14} className="shrink-0 text-zinc-400 dark:text-zinc-500" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">自动登录</p>
                    <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      启动时用本地环境变量自动连接，手动切换后自动失效
                    </p>
                  </div>
                </div>
                <button
                  aria-checked={autoLoginEnabled}
                  aria-label="切换自动登录"
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                    autoLoginEnabled ? 'bg-zinc-900 dark:bg-zinc-100' : 'bg-zinc-300 dark:bg-zinc-600'
                  }`}
                  onClick={onToggleAutoLogin}
                  role="switch"
                  type="button"
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform dark:bg-zinc-900 ${
                      autoLoginEnabled ? 'translate-x-[18px]' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              {/* 自动刷新速度 */}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-zinc-50/60 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900/40">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">自动刷新</p>
                  <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                    数据视图的刷新速度；彻底关闭后流量视图停止采样
                  </p>
                </div>
                <select
                  aria-label="自动刷新速度"
                  className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-700 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200"
                  onChange={(event) => onRefreshModeChange(event.target.value)}
                  value={refreshMode}
                >
                  <option value="once">只读一次</option>
                  <option value="1000">1 秒</option>
                  <option value="5000">5 秒</option>
                  <option value="off">彻底关闭</option>
                </select>
              </div>

              {/* 操作按钮 */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-zinc-700 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                  disabled={authLoading}
                  type="submit"
                >
                  <LogIn size={14} />
                  {authLoading ? '连接中…' : '连接'}
                </button>
                <button
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-4 py-2 text-sm text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-600"
                  onClick={onLogout}
                  type="button"
                >
                  <LogOut size={14} />
                  断开
                </button>
                <button
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-4 py-2 text-sm text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-600 dark:bg-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-600"
                  disabled={diagnosticsLoading}
                  onClick={onToggleDiagnostics}
                  type="button"
                >
                  <Activity size={14} />
                  诊断
                </button>
              </div>

              {/* 状态徽章：图标承载状态，地址超长截断 */}
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip ok={authState.authenticated} label="UBUS" />
                <StatusChip ok={authState.luciAuthenticated} label="LuCI" />
                <span
                  className="inline-flex min-w-0 items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                  title={authState.address || ''}
                >
                  <Server size={12} className="shrink-0" />
                  <span className="max-w-[12rem] truncate">{authState.address || '—'}</span>
                </span>
              </div>

              {authMessage ? (
                <p className="truncate text-xs text-zinc-500 dark:text-zinc-400" title={authMessage}>
                  {authMessage}
                </p>
              ) : null}

              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                本网站仅用于开发体验，请勿使用不认识的开发者搭建的页面，很有可能会盗用你的路由器信息注入恶意程序！
              </div>
            </form>
          </section>

          {/* 外观 */}
          <section className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-800">
            <div className="mb-3 flex items-center gap-2">
              <Sun size={15} className="shrink-0 text-zinc-500 dark:text-zinc-400" />
              <h4 className="text-sm font-medium text-zinc-900 dark:text-zinc-100">外观</h4>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="inline-flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-700 dark:bg-zinc-900/40"
                role="group"
              >
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon
                  const active = theme === opt.value
                  return (
                    <button
                      aria-pressed={active}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition ${
                        active
                          ? 'bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900'
                          : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-700'
                      }`}
                      key={opt.value}
                      onClick={() => onThemeChange(opt.value)}
                      type="button"
                    >
                      <Icon size={14} />
                      {opt.label}
                    </button>
                  )
                })}
              </div>
              <button
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-600"
                onClick={onToggleTheme}
                type="button"
              >
                <RefreshCw size={13} />
                快速切换
              </button>
            </div>
          </section>

          {diagnosticsOpen ? (
            <LoginDiagnosticsCard
              diagnostics={diagnostics}
              loading={diagnosticsLoading}
              onRun={onRunDiagnostics}
              targetAddress={credentials.address}
            />
          ) : null}
        </div>
      </section>
    </div>
  )
}

function AboutModal({ open, onClose }) {
  const shouldRender = useAnimatedVisibility(open)

  if (!shouldRender) {
    return null
  }

  return (
    <div
      className={`fixed inset-0 z-[55] flex items-center justify-center p-4 transition-opacity duration-200 ${
        open ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
      }`}
    >
      <button
        aria-label="关闭关于弹窗"
        className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
        type="button"
      />

      <section
        className={`relative z-10 w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl transition-all duration-200 dark:border-zinc-700 dark:bg-zinc-900 ${
          open ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-2 scale-[0.98] opacity-0'
        }`}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">关于 next-ui</h3>
          <button
            aria-label="关闭关于"
            className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            onClick={onClose}
            type="button"
          >
            <X size={16} />
          </button>
        </div>

        <p className="text-sm text-zinc-700 dark:text-zinc-300">
          Github：
          <a
            className="ml-1 text-blue-600 hover:underline dark:text-blue-400"
            href="https://github.com/miaoermua/next-ui"
            rel="noreferrer"
            target="_blank"
          >
            https://github.com/miaoermua/next-ui
          </a>
        </p>
      </section>
    </div>
  )
}


function PlaceholderPage({ title, description }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-8 dark:border-zinc-700 dark:bg-zinc-900">
      <div className="mx-auto max-w-xl text-center">
        <div className="mx-auto mb-5 flex h-28 w-28 items-center justify-center rounded-3xl bg-zinc-100 dark:bg-zinc-800/80">
          <svg
            aria-hidden="true"
            className="h-20 w-20 text-zinc-500 dark:text-zinc-300"
            fill="none"
            viewBox="0 0 96 96"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect x="14" y="12" width="68" height="72" rx="10" stroke="currentColor" strokeWidth="4" />
            <path d="M28 32h40M28 46h24" stroke="currentColor" strokeLinecap="round" strokeWidth="4" />
            <circle cx="66" cy="62" r="11" stroke="currentColor" strokeWidth="4" />
            <path d="M63 62l2.5 2.5L70 60" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" />
            <path d="M33 78l30-30" stroke="currentColor" strokeLinecap="round" strokeWidth="4" opacity="0.35" />
          </svg>
        </div>

        <h2 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
        <p className="mt-3 text-zinc-600 dark:text-zinc-300">{description}</p>

        <div className="mt-6 inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-700 dark:border-amber-800/70 dark:bg-amber-900/20 dark:text-amber-300">
          功能未实现，敬请期待
        </div>
      </div>
    </section>
  )
}

function App() {
  const [activePage, setActivePage] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [hasPromptedLogin, setHasPromptedLogin] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [refreshMode, setRefreshMode] = useState(() => {
    const saved = window.localStorage.getItem('router.refreshMode')
    return saved === 'once' || saved === 'off' || saved === '1000' || saved === '5000' ? saved : '5000'
  })

  const handleRefreshModeChange = (mode) => {
    setRefreshMode(mode)
    window.localStorage.setItem('router.refreshMode', mode)
  }
  const { theme, isDark, setTheme } = useTheme()
  const {
    authState,
    credentials,
    authLoading,
    authMessage,
    successToast,
    setSuccessToast,
    diagnostics,
    diagnosticsLoading,
    autoLoginTried,
    autoLoginEnabled,
    toggleAutoLogin,
    handleAuthInput,
    handleLogin,
    handleLogout,
    runDiagnostics
  } = useRouterAuth(ROUTER_DEFAULTS)
  const ttydUrl = useMemo(() => {
    const sourceAddress = String(
      credentials.address || authState.address || ROUTER_DEFAULTS.address || 'http://192.168.1.1'
    ).trim()

    try {
      const parsed = new URL(/^https?:\/\//i.test(sourceAddress) ? sourceAddress : `http://${sourceAddress}`)
      const scheme = parsed.protocol === 'https:' ? 'https' : 'http'
      const rawHost = parsed.hostname || '192.168.1.1'
      const host = rawHost.includes(':') && !rawHost.startsWith('[') ? `[${rawHost}]` : rawHost
      return `${scheme}://${host}:7681`
    } catch {
      return 'http://192.168.1.1:7681'
    }
  }, [authState.address, credentials.address])
  const luciQuickUrl = `http://${String(credentials.address || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/$/, '')}/cgi-bin/luci?luci_username=root&luci_password=${encodeURIComponent(credentials.password || '')}`

  // Diagnostics stay hidden until asked for; opening runs a fresh check.
  const handleToggleDiagnostics = () => {
    setDiagnosticsOpen(true)
    runDiagnostics()
  }

  useEffect(() => {
    if (autoLoginTried) {
      return undefined
    }

    let cancelled = false

    const runAutoLogin = async () => {
      // auto-login 逻辑已由 useRouterAuth 负责
    }

    runAutoLogin()

    return () => {
      cancelled = true
    }
  }, [autoLoginTried, credentials.address, credentials.password])

  useEffect(() => {
    if (!autoLoginTried) {
      return
    }

    if ((!authState.authenticated || !authState.luciAuthenticated) && !hasPromptedLogin) {
      setSettingsOpen(true)
      setHasPromptedLogin(true)
    }
  }, [authState.authenticated, authState.luciAuthenticated, hasPromptedLogin, autoLoginTried])

  const handleThemeChange = (value) => {
    if (value === 'system' || value === 'light' || value === 'dark') {
      setTheme(value)
    }
  }

  const toggleTheme = () => {
    setTheme((previous) => {
      if (previous === 'system') {
        return isDark ? 'light' : 'dark'
      }

      return previous === 'dark' ? 'light' : 'dark'
    })
  }

  const currentLabel = useMemo(() => {
    const found = NAV_ITEMS.find((item) => item.id === activePage)
    return found?.label ?? 'Dashboard'
  }, [activePage])

  const closeSidebar = () => setSidebarOpen(false)

  const renderContent = () => {
    if (activePage === 'dashboard') {
      return (
        <DashboardPage
          authState={authState}
          credentials={credentials}
          refreshMode={refreshMode}
          refreshTick={refreshTick}
        />
      )
    }

    if (activePage === 'network') {
      return <NetworkSettingsPage refreshMode={refreshMode} refreshTick={refreshTick} />
    }

    if (activePage === 'terminal') {
      return <TerminalPage ttydUrl={ttydUrl} />
    }

    if (activePage === 'packages') {
      return <InstalledPackagesPage refreshMode={refreshMode} refreshTick={refreshTick} />
    }

    if (activePage === 'services') {
      return <ServicesPage credentials={credentials} refreshMode={refreshMode} refreshTick={refreshTick} />
    }

    if (activePage === 'plugins') {
      return <PluginsPage authState={authState} credentials={credentials} refreshMode={refreshMode} refreshTick={refreshTick} />
    }

    if (activePage === 'vpn') {
      return <VpnPage authState={authState} credentials={credentials} refreshMode={refreshMode} refreshTick={refreshTick} />
    }

    const page = PAGE_CONTENT[activePage]
    return <PlaceholderPage title={page.title} description={page.description} />
  }

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {sidebarOpen ? (
        <button
          aria-label="关闭侧边栏遮罩"
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
          onClick={closeSidebar}
          type="button"
        />
      ) : null}

      <SettingsModal
        authLoading={authLoading}
        authMessage={authMessage}
        authState={authState}
        autoLoginEnabled={autoLoginEnabled}
        credentials={credentials}
        diagnostics={diagnostics}
        diagnosticsLoading={diagnosticsLoading}
        theme={theme}
        onClose={() => setSettingsOpen(false)}
        onCredentialChange={handleAuthInput}
        onLogin={handleLogin}
        onLogout={handleLogout}
        onRunDiagnostics={runDiagnostics}
        onToggleDiagnostics={handleToggleDiagnostics}
        onRefreshModeChange={handleRefreshModeChange}
        refreshMode={refreshMode}
        diagnosticsOpen={diagnosticsOpen}
        onThemeChange={handleThemeChange}
        onToggleAutoLogin={toggleAutoLogin}
        onToggleTheme={toggleTheme}
        open={settingsOpen}
      />

      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />

      {successToast ? (
        <div className="fixed right-4 top-4 z-[60] rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 shadow-lg dark:border-emerald-900/50 dark:bg-emerald-950/50 dark:text-emerald-300">
          {successToast}
        </div>
      ) : null}

      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 border-r border-zinc-200 bg-white transition-transform duration-200 dark:border-zinc-700 dark:bg-zinc-900 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-zinc-200 px-5 dark:border-zinc-700">
          <div className="flex items-center gap-2">
            <span className="text-lg">⚡</span>
            <span className="text-sm font-semibold tracking-wide">Next-ui </span>
          </div>
          <button
            aria-label="关闭侧边栏"
            className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 lg:hidden"
            onClick={closeSidebar}
            type="button"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const isActive = activePage === item.id

            return (
              <button
                key={item.id}
                className={`mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                  isActive
                    ? 'bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'
                }`}
                onClick={() => {
                  if (activePage !== item.id) {
                    setActivePage(item.id)
                  }
                  closeSidebar()
                }}
                type="button"
              >
                <Icon size={16} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-zinc-200 bg-white px-4 dark:border-zinc-700 dark:bg-zinc-900 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              aria-label="打开侧边栏"
              className="rounded-md p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800 lg:hidden"
              onClick={() => setSidebarOpen(true)}
              type="button"
            >
              <Menu size={18} />
            </button>
            <div>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">路由器名称</p>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">LEDE-Router · {currentLabel}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              className="hidden rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700 sm:inline-flex sm:items-center sm:gap-1"
              href={luciQuickUrl}
              rel="noreferrer"
              target="_blank"
              title={luciQuickUrl}
            >
              LuCI 入口
              <ArrowUpRight className="h-3 w-3" />
            </a>

            <button
              aria-label="刷新当前页面"
              className="rounded-lg border border-zinc-200 bg-white p-2 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              onClick={() => setRefreshTick((tick) => tick + 1)}
              title="手动刷新当前页面"
              type="button"
            >
              <RefreshCw size={18} />
            </button>

            <button
              aria-label="关于 next-ui"
              className="rounded-lg border border-zinc-200 bg-white p-2 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              onClick={() => setAboutOpen(true)}
              type="button"
            >
              <Info size={18} />
            </button>

            <button
              aria-label="用户设置"
              className="rounded-lg border border-zinc-200 bg-white p-2 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              onClick={() => setSettingsOpen(true)}
              type="button"
            >
              <Settings size={18} />
            </button>
          </div>
        </header>

        <div className="border-b border-zinc-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-800 dark:border-zinc-700 dark:bg-amber-500/10 dark:text-amber-300 sm:px-6">
          安全提醒：LuCI URL 传参仅建议在内网或 HTTPS 环境使用。
        </div>

        <main className="p-8">
          <div className="animate-content-fade" key={activePage}>
            {renderContent()}
          </div>
        </main>
      </div>
    </div>
  )
}

export default App
