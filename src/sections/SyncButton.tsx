import { useEffect, useState } from 'react'
import { Cloud, CloudAlert, CloudOff, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { fmtSyncTime, loadSyncConfig } from '@/lib/webdav'

interface Props {
  sync: () => Promise<{ pulled: boolean }>
  syncing: boolean
  lastSync: number
  syncError: string | null
  /** 还没配置同步时点按钮：打开设置并定位到同步区 */
  onNeedSetup: () => void
  className?: string
}

/**
 * 顶栏同步按钮：一眼看到同步状态（同步中 / 上次同步时间 / 失败），点一下立即同步。
 * 窄屏只显示图标，状态放在 title 里。
 */
export default function SyncButton({ sync, syncing, lastSync, syncError, onNeedSetup, className }: Props) {
  // 每分钟刷新一次相对时间
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 60000)
    return () => clearInterval(t)
  }, [])

  const configured = !!loadSyncConfig()
  const Icon = syncing ? Loader2 : !configured ? CloudOff : syncError ? CloudAlert : Cloud
  const label = syncing ? '同步中…' : !configured ? '同步' : syncError ? '同步失败' : lastSync ? fmtSyncTime(lastSync) : '同步'
  const title = syncing
    ? '正在同步'
    : !configured
      ? '还没配置 WebDAV 同步，点击去设置'
      : syncError
        ? `上次同步失败：${syncError}（点击重试）`
        : lastSync
          ? `上次同步：${new Date(lastSync).toLocaleString()}（点击立即同步）`
          : '点击立即同步'

  const onClick = async () => {
    if (!configured) {
      onNeedSetup()
      return
    }
    try {
      const { pulled } = await sync()
      toast.success(pulled ? '同步完成，已合并远端的新变化' : '同步完成，本地已是最新')
    } catch (err) {
      toast.error(`同步失败：${err instanceof Error ? err.message : '未知错误'}`)
    }
  }

  return (
    <Button
      variant="outline"
      className={`${className ?? ''} ${syncError && !syncing ? 'border-rose-500/50 text-rose-600 dark:text-rose-400' : ''}`}
      title={title}
      aria-label={title}
      disabled={syncing}
      onClick={onClick}
    >
      <Icon className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
      <span className="ml-1.5 hidden sm:inline">{label}</span>
    </Button>
  )
}
