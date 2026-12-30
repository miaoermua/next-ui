// Shared formatting helpers used across pages.

// Seconds -> "3天 2小时 5分" / "2小时 5分" / "5分 30秒". Returns '-' when empty.
export function formatUptime(seconds) {
  const total = Math.max(0, Number(seconds) || 0)
  if (!total) {
    return '-'
  }

  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = Math.floor(total % 60)

  if (days > 0) {
    return `${days}天 ${hours}小时 ${minutes}分`
  }

  if (hours > 0) {
    return `${hours}小时 ${minutes}分`
  }

  if (minutes > 0) {
    return `${minutes}分 ${secs}秒`
  }

  return `${secs}秒`
}