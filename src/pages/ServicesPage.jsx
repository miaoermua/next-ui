import { useEffect, useState } from 'preact/hooks'
import {
  fetchStartupEntries,
  fetchTopProcesses,
  setRouterAddress,
  setStartupEntryEnabled,
  setStartupEntryRunning
} from '../api/router'
import { Skeleton, SkeletonTextBlock } from '../components/Skeleton'
import { Switch } from '../components/Switch'

function TableSkeletonRows({ columns, rows = 6 }) {
  return Array.from({ length: rows }, (_, rowIndex) => (
    <tr key={`skeleton-${rowIndex}`}>
      {Array.from({ length: columns }, (_, colIndex) => (
        <td className="px-3 py-2" key={`skeleton-${rowIndex}-${colIndex}`}>
          <Skeleton className="h-3.5 w-full" />
        </td>
      ))}
    </tr>
  ))
}

function ProcessTopCard({ processes, updatedAt, statusText, loading, initialLoading }) {
  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">系统进程</h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">来源：/cgi-bin/luci/admin/status/processes</p>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-700">
        <table className="min-w-full divide-y divide-zinc-200 text-left text-xs">
          <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2 font-medium">PID</th>
              <th className="px-3 py-2 font-medium">用户</th>
              <th className="px-3 py-2 font-medium">CPU%</th>
              <th className="px-3 py-2 font-medium">MEM%</th>
              <th className="px-3 py-2 font-medium">命令</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 bg-white text-zinc-700 dark:divide-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
            {initialLoading ? (
              <TableSkeletonRows columns={5} rows={8} />
            ) : processes.length ? (
              processes.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">{item.pid}</td>
                  <td className="px-3 py-2">{item.user}</td>
                  <td className="px-3 py-2">{item.cpu.toFixed(1)}</td>
                  <td className="px-3 py-2">{item.mem.toFixed(1)}</td>
                  <td className="max-w-[24rem] truncate px-3 py-2" title={item.command}>
                    {item.command}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td className="px-3 py-4 text-zinc-500 dark:text-zinc-400" colSpan={5}>
                  暂无进程数据，用顶栏刷新按钮尝试读取。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">{statusText || `上次更新时间：${updatedAt || '--:--:--'}`}</p>
    </section>
  )
}

function StartupItemsCard({ items, updatedAt, statusText, loading, initialLoading, onToggleItem, workingName }) {
  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">启动项</h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">来源：/cgi-bin/luci/admin/system/startup（静态抓取）</p>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-700">
        <table className="min-w-full divide-y divide-zinc-200 text-left text-xs">
          <thead className="bg-zinc-50 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2 font-medium">优先级</th>
              <th className="px-3 py-2 font-medium">服务</th>
              <th className="px-3 py-2 font-medium">状态</th>
              <th className="px-3 py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 bg-white text-zinc-700 dark:divide-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
            {initialLoading ? (
              <TableSkeletonRows columns={4} rows={8} />
            ) : items.length ? (
              items.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">{item.priority}</td>
                  <td className="px-3 py-2">{item.name}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <Switch
                        ariaLabel={`切换 ${item.name} 的启动状态`}
                        enabled={item.enabled}
                        onToggle={() => onToggleItem?.(item)}
                        working={workingName === item.name}
                      />
                      <span
                        className={
                          item.enabled
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }
                      >
                        {item.enabled ? '启用' : '禁用'}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2">{item.script || '-'}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td className="px-3 py-4 text-zinc-500 dark:text-zinc-400" colSpan={4}>
                  暂无启动项数据，用顶栏刷新按钮尝试读取。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">{statusText || `上次更新时间：${updatedAt || '--:--:--'}`}</p>
    </section>
  )
}

export function ServicesPage({ credentials, refreshTick = 0, refreshMode = '5000' }) {
  const [topProcesses, setTopProcesses] = useState([])
  const [processesUpdatedAt, setProcessesUpdatedAt] = useState('')
  const [processesLoading, setProcessesLoading] = useState(false)
  const [processesStatus, setProcessesStatus] = useState('')
  const [startupItems, setStartupItems] = useState([])
  const [startupUpdatedAt, setStartupUpdatedAt] = useState('')
  const [startupLoading, setStartupLoading] = useState(false)
  const [startupStatus, setStartupStatus] = useState('')
  const [processesLoaded, setProcessesLoaded] = useState(false)
  const [startupLoaded, setStartupLoaded] = useState(false)
  const [startupWorkingName, setStartupWorkingName] = useState('')

  const loadTopProcesses = async () => {
    try {
      setRouterAddress(credentials.address)
    } catch {
      setProcessesStatus('请先输入正确的路由器地址，再刷新进程列表。')
      return
    }

    setProcessesLoading(true)
    setProcessesStatus('')

    try {
      const payload = await fetchTopProcesses()
      setTopProcesses(payload.items)
      setProcessesUpdatedAt(
        new Date(payload.sampledAt).toLocaleTimeString('zh-CN', {
          hour12: false
        })
      )
    } catch {
      setProcessesStatus('读取进程列表失败，请确认 LuCI 登录态与页面访问权限。')
    } finally {
      setProcessesLoaded(true)
      setProcessesLoading(false)
    }
  }

  const loadStartupItems = async () => {
    try {
      setRouterAddress(credentials.address)
    } catch {
      setStartupStatus('请先输入正确的路由器地址，再刷新启动项。')
      return
    }

    setStartupLoading(true)
    setStartupStatus('')

    try {
      const payload = await fetchStartupEntries(300)
      setStartupItems(payload.items)
      setStartupUpdatedAt(
        new Date(payload.sampledAt).toLocaleTimeString('zh-CN', {
          hour12: false
        })
      )
    } catch {
      setStartupStatus('读取启动项失败，请确认 LuCI 登录态与访问权限。')
    } finally {
      setStartupLoaded(true)
      setStartupLoading(false)
    }
  }

  useEffect(() => {
    if (refreshMode === 'off') {
      setProcessesStatus('自动刷新已关闭，用顶栏刷新按钮手动加载。')
      setStartupStatus('自动刷新已关闭，用顶栏刷新按钮手动加载。')
      return
    }
    loadTopProcesses()
    loadStartupItems()
  }, [credentials.address, refreshMode])

  // Global manual refresh from the top bar.
  useEffect(() => {
    if (!refreshTick) {
      return
    }
    loadTopProcesses()
    loadStartupItems()
  }, [refreshTick])

  // Toggle one startup entry with targeted single-field POSTs: turning it on
  // enables it at boot and starts it now (保存并应用); turning it off stops it
  // and disables it at boot. Nothing else in the router config is touched.
  const handleToggleStartupItem = async (item) => {
    setStartupWorkingName(item.name)
    setStartupStatus('')

    try {
      if (item.enabled) {
        await setStartupEntryRunning(item.name, 'stop')
        await setStartupEntryEnabled(item.name, false)
        await loadStartupItems()
        setStartupStatus(`已停用 ${item.name}`)
      } else {
        await setStartupEntryEnabled(item.name, true)
        await setStartupEntryRunning(item.name, 'start')
        await loadStartupItems()
        setStartupStatus(`已启用 ${item.name}`)
      }
    } catch (error) {
      setStartupStatus(error?.message || `切换 ${item.name} 失败`)
    } finally {
      setStartupWorkingName('')
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">服务</h2>
        {processesLoaded || startupLoaded ? (
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">系统进程 top 与系统服务：启动项 init.d</p>
        ) : (
          <div className="mt-2 max-w-sm">
            <SkeletonTextBlock lines={1} />
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ProcessTopCard
          loading={processesLoading}
          processes={topProcesses}
          initialLoading={!processesLoaded && processesLoading}
          statusText={processesStatus}
          updatedAt={processesUpdatedAt}
        />

        <StartupItemsCard
          items={startupItems}
          loading={startupLoading}
          onToggleItem={handleToggleStartupItem}
          workingName={startupWorkingName}
          initialLoading={!startupLoaded && startupLoading}
          statusText={startupStatus}
          updatedAt={startupUpdatedAt}
        />
      </div>
    </section>
  )
}
