import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { LAST_SYNC_KEY, fmtSyncTime, probeSyncEnabled, type SyncConfig } from '@/lib/webdav'
import { canDirectDAV } from '@/lib/platform'
import { CloudUpload, Loader2 } from 'lucide-react'

export type SyncConfigDraft = SyncConfig

interface Props {
  config: SyncConfigDraft
  onChange: (patch: Partial<SyncConfigDraft>) => void
  /** 「立即同步」：父组件负责先落盘当前表单值再执行同步 */
  onSyncNow: () => void
  syncing: boolean
}

/**
 * WebDAV 同步设置区。只有部署启用了同步代理（wrangler.toml 配了 WEBDAV_HOSTS）
 * 或本机已存在配置时才显示——演示站 / 纯静态托管下整段不出现。
 */
export default function SyncSettings({ config, onChange, onSyncNow, syncing }: Props) {
  const [available, setAvailable] = useState<boolean | null>(null)
  const hasExistingConfig = !!(config.url || config.username || config.passphrase)
  useEffect(() => {
    let alive = true
    probeSyncEnabled().then(ok => { if (alive) setAvailable(ok) })
    return () => { alive = false }
  }, [])

  if (available === null) return null
  if (!available && !hasExistingConfig) return null

  const inputCls = 'border-input bg-muted/40 text-foreground placeholder:text-muted-foreground/60'
  const lastSync = Number(localStorage.getItem(LAST_SYNC_KEY)) || 0

  return (
    <div id="sync-settings" className="scroll-mt-4 border-t border-border pt-4">
      <Label className="mb-1.5 block text-xs text-muted-foreground">多设备同步（WebDAV）</Label>
      {!available && !canDirectDAV() && (
        <p className="mb-2 rounded border border-amber-500/40 bg-amber-400/10 px-2.5 py-1.5 text-xs leading-relaxed text-foreground">
          当前部署未启用同步代理（wrangler.toml 未配置 WEBDAV_HOSTS），保存配置也无法同步。
        </p>
      )}
      <div className="space-y-2.5">
        <Input
          className={inputCls}
          value={config.url}
          onChange={e => onChange({ url: e.target.value })}
          placeholder="WebDAV 地址，如 https://dav.jianguoyun.com/dav/"
          type="url"
        />
        <div className="flex gap-2">
          <Input
            className={inputCls}
            value={config.username}
            onChange={e => onChange({ username: e.target.value })}
            placeholder="用户名"
            autoComplete="off"
          />
          <Input
            className={inputCls}
            type="password"
            value={config.password}
            onChange={e => onChange({ password: e.target.value })}
            placeholder="应用密码"
            autoComplete="off"
          />
        </div>
        <Input
          className={inputCls}
          type="password"
          value={config.passphrase}
          onChange={e => onChange({ passphrase: e.target.value })}
          placeholder="加密口令（所有设备填同一个，务必记住）"
          autoComplete="off"
        />
        <p className="text-xs leading-relaxed text-muted-foreground">
          {canDirectDAV()
            ? '数据用加密口令在本机加密后才上传，网盘看不到内容；口令只存在这台设备上，丢失后远端数据无法找回。'
            : '数据用加密口令在本地加密后才上传，网盘与中转服务器都看不到内容；口令只存在浏览器里，丢失后远端数据无法找回。'}
          坚果云用户请在「账户信息 → 安全选项」生成应用密码。
        </p>
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={config.autoSync}
                onCheckedChange={v => onChange({ autoSync: v === true })}
                className="border-input data-[state=checked]:border-amber-500 data-[state=checked]:bg-amber-500 data-[state=checked]:text-stone-950"
              />
              编辑后自动同步
            </label>
            <Button
              variant="outline"
              size="sm"
              className="border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              disabled={syncing}
              onClick={onSyncNow}
            >
              {syncing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="mr-1.5 h-3.5 w-3.5" />}
              {syncing ? '同步中…' : '立即同步'}
            </Button>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
            <Checkbox
              checked={config.syncApiKeys === true}
              onCheckedChange={v => onChange({ syncApiKeys: v === true })}
              className="mt-0.5 border-input data-[state=checked]:border-amber-500 data-[state=checked]:bg-amber-500 data-[state=checked]:text-stone-950"
            />
            <span>
              <span className="block">同步 TMDB / OMDb Key</span>
              <span className="block text-xs leading-relaxed text-muted-foreground">
                默认关闭。开启后，修改和清空 Key 会通过加密快照同步到其他设备。关闭后保留网盘已有的 Key。云端识别 Key 不参与同步。
              </span>
            </span>
          </label>
        </div>
        {lastSync > 0 && (
          <p className="text-xs text-muted-foreground/80">上次同步成功：{fmtSyncTime(lastSync)}</p>
        )}
      </div>
    </div>
  )
}
