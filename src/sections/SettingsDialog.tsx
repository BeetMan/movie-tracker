import { useRef, useState, useEffect } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PROVIDERS, PROVIDER_STORAGE } from '@/lib/vision'
import { OCR_MODE_STORAGE, type OcrMode } from '@/lib/ocr'
import { TMDB_KEY_STORAGE } from '@/lib/tmdb'
import { exportSettings, importSettings } from '@/lib/settings'
import { useTheme, type ThemePref } from '@/hooks/useTheme'
import { SYNC_CONFIG_STORAGE, saveSyncConfig } from '@/lib/webdav'
import SyncSettings, { type SyncConfigDraft } from '@/sections/SyncSettings'
import { Download, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { isNativeShell, localPlace } from '@/lib/platform'

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** useMovies 的同步入口（手动 / 自动共用） */
  sync: () => Promise<{ pulled: boolean }>
  syncing: boolean
  /** 打开时滚动到同步设置区（从顶栏同步按钮进来） */
  focusSync?: boolean
}

const EMPTY_SYNC_DRAFT: SyncConfigDraft = { url: '', username: '', password: '', passphrase: '', autoSync: false }

export default function SettingsDialog({ open, onOpenChange, sync, syncing, focusSync }: Props) {
  // 同步区要等平台探测完才渲染：轮询到它出现再滚动（最多约 2 秒）
  useEffect(() => {
    if (!open || !focusSync) return
    let tries = 0
    const t = setInterval(() => {
      const el = document.getElementById('sync-settings')
      if (el || ++tries > 20) {
        clearInterval(t)
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }, 100)
    return () => clearInterval(t)
  }, [open, focusSync])

  const [mode, setMode] = useState<OcrMode>('ai')
  const [providerId, setProviderId] = useState(PROVIDERS[0].id)
  /** 各服务方的 Key / 模型独立保存，切换不互相覆盖 */
  const [creds, setCreds] = useState<Record<string, { key: string; model: string }>>({})
  const [tmdbKey, setTmdbKey] = useState('')
  const [syncDraft, setSyncDraft] = useState<SyncConfigDraft>(EMPTY_SYNC_DRAFT)

  // 对话框每次打开时在渲染期间重新加载设置（React 推荐的 adjust-state-during-render 模式，避免在 effect 中同步 setState）
  const [prevOpen, setPrevOpen] = useState(false)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setMode((localStorage.getItem(OCR_MODE_STORAGE) as OcrMode) || 'ai')
      setProviderId(localStorage.getItem(PROVIDER_STORAGE) || PROVIDERS[0].id)
      setCreds(Object.fromEntries(
        PROVIDERS.map(p => [p.id, {
          key: localStorage.getItem(p.keyStorage) ?? '',
          model: localStorage.getItem(p.modelStorage) || p.defaultModel,
        }])
      ))
      setTmdbKey(localStorage.getItem(TMDB_KEY_STORAGE) ?? '')
      // 草稿直接读原始存储：填了一半的配置也要原样回显（完整性校验在同步时做）
      let draft = EMPTY_SYNC_DRAFT
      try {
        const raw = JSON.parse(localStorage.getItem(SYNC_CONFIG_STORAGE) ?? '{}') as Partial<SyncConfigDraft>
        draft = { ...EMPTY_SYNC_DRAFT, ...raw }
      } catch { /* 损坏按空配置 */ }
      setSyncDraft(draft)
    }
  }

  const provider = PROVIDERS.find(p => p.id === providerId) ?? PROVIDERS[0]
  const cred = creds[provider.id] ?? { key: '', model: provider.defaultModel }
  const setCred = (patch: Partial<{ key: string; model: string }>) =>
    setCreds(prev => ({ ...prev, [provider.id]: { ...cred, ...patch } }))

  const settingsFileRef = useRef<HTMLInputElement>(null)

  const handleImportSettings = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const n = importSettings(String(reader.result))
        toast.success(`已导入 ${n} 项设置，即将刷新页面生效`)
        setTimeout(() => window.location.reload(), 800)
      } catch {
        toast.error('导入失败：请使用本站导出的设置备份文件')
      }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  /** 同步配置落盘（保存按钮与「立即同步」共用） */
  const persistSyncDraft = () => {
    saveSyncConfig({
      url: syncDraft.url.trim(),
      username: syncDraft.username.trim(),
      password: syncDraft.password,
      passphrase: syncDraft.passphrase,
      autoSync: syncDraft.autoSync,
    })
  }

  const save = () => {
    localStorage.setItem(OCR_MODE_STORAGE, mode)
    localStorage.setItem(PROVIDER_STORAGE, providerId)
    for (const p of PROVIDERS) {
      const c = creds[p.id]
      if (!c) continue
      localStorage.setItem(p.keyStorage, c.key.trim())
      localStorage.setItem(p.modelStorage, c.model.trim() || p.defaultModel)
    }
    localStorage.setItem(TMDB_KEY_STORAGE, tmdbKey.trim())
    persistSyncDraft()
    toast.success('设置已保存')
    onOpenChange(false)
  }

  const handleSyncNow = async () => {
    if (!syncDraft.url.trim() || !syncDraft.username.trim() || !syncDraft.password || !syncDraft.passphrase) {
      toast.error('请先填完 WebDAV 地址、用户名、应用密码和加密口令')
      return
    }
    persistSyncDraft() // 同步逻辑从 localStorage 读配置，先落盘当前表单值
    try {
      const { pulled } = await sync()
      toast.success(pulled ? '同步完成，已合并远端的新变化' : '同步完成，本地已是最新')
    } catch (err) {
      toast.error(`同步失败：${err instanceof Error ? err.message : '未知错误'}`)
    }
  }

  const { preference, setPreference } = useTheme()
  const inputCls = 'border-input bg-muted/40 text-foreground placeholder:text-muted-foreground/60'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto border-border bg-background text-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>设置</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div>
            <Label className="mb-2 block text-xs text-muted-foreground">识别方式</Label>
            <RadioGroup value={mode} onValueChange={v => setMode(v as OcrMode)} className="space-y-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors has-[:checked]:border-amber-500/60 has-[:checked]:bg-amber-400/5">
                <RadioGroupItem value="ai" className="mt-0.5 border-input text-amber-500" />
                <span>
                  <span className="block text-sm text-foreground">AI 识别（推荐）</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    调用视觉大模型，准确率高、字段全，需要 API Key（按量计费，单次约几分钱）
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors has-[:checked]:border-amber-500/60 has-[:checked]:bg-amber-400/5">
                <RadioGroupItem value="local" className="mt-0.5 border-input text-amber-500" />
                <span>
                  <span className="block text-sm text-foreground">本地 OCR</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {isNativeShell() ? '在本机离线识别' : '浏览器内离线识别'}，免费、无需 Key；准确率一般，识别后请仔细核对。首次使用需加载约 10MB 识别模型
                  </span>
                </span>
              </label>
            </RadioGroup>
          </div>

          {mode === 'ai' && (
            <>
              <div>
                <Label className="mb-1.5 block text-xs text-muted-foreground">服务方</Label>
                <Select value={providerId} onValueChange={setProviderId}>
                  <SelectTrigger className={inputCls}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-input bg-popover text-popover-foreground">
                    {PROVIDERS.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="mb-1.5 block text-xs text-muted-foreground">{provider.name} API Key</Label>
                <Input
                  type="password"
                  className={inputCls}
                  value={cred.key}
                  onChange={e => setCred({ key: e.target.value })}
                  placeholder="sk-..."
                />
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  在 {provider.consoleUrl} 创建。Key 只保存在{localPlace()}里，识别请求直接发往 {provider.name}，不经过任何中间服务器。
                </p>
              </div>
              <div>
                <Label className="mb-1.5 block text-xs text-muted-foreground">模型（需支持视觉）</Label>
                <Input
                  className={inputCls}
                  value={cred.model}
                  onChange={e => setCred({ model: e.target.value })}
                  placeholder={provider.defaultModel}
                  list="model-options"
                />
                <datalist id="model-options">
                  {provider.models.map(m => <option key={m} value={m} />)}
                </datalist>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  默认 {provider.defaultModel}。若提示模型不存在 / 无权限（404），从这里换一个可用的视觉模型。
                </p>
              </div>
            </>
          )}
        </div>

        <div className="border-t border-border pt-4">
          <Label className="mb-1.5 block text-xs text-muted-foreground">TMDB API Key（海报墙，可选）</Label>
          <Input
            type="password"
            className={inputCls}
            value={tmdbKey}
            onChange={e => setTmdbKey(e.target.value)}
            placeholder="32 位 v3 API Key"
          />
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            用于「海报墙」匹配影片海报。在 themoviedb.org 免费注册 → 设置 → API → 申请 Developer Key。Key 只保存在{localPlace()}里。
          </p>
        </div>
        <SyncSettings
          config={syncDraft}
          onChange={patch => setSyncDraft(prev => ({ ...prev, ...patch }))}
          onSyncNow={handleSyncNow}
          syncing={syncing}
        />
        <div className="border-t border-border pt-4">
          <Label className="mb-2 block text-xs text-muted-foreground">外观</Label>
          <div className="grid grid-cols-3 gap-2">
            {([['dark', '深色'], ['light', '浅色'], ['system', '跟随系统']] as [ThemePref, string][]).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setPreference(v)}
                className={`rounded-lg border px-2 py-2 text-sm transition-colors ${
                  preference === v
                    ? 'border-amber-500/60 bg-amber-400/10 text-foreground'
                    : 'border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            跟随系统：浅色/深色随系统外观自动切换，立即生效。
          </p>
        </div>
        <div className="border-t border-border pt-4">
          <Label className="mb-1.5 block text-xs text-muted-foreground">设置备份</Label>
          <div className="flex gap-2">
            <Button variant="outline" size="sm"
              className="border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={exportSettings}>
              <Download className="mr-1.5 h-3.5 w-3.5" />导出设置
            </Button>
            <Button variant="outline" size="sm"
              className="border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => settingsFileRef.current?.click()}>
              <Upload className="mr-1.5 h-3.5 w-3.5" />导入设置
            </Button>
            <input ref={settingsFileRef} type="file" accept="application/json" className="hidden" onChange={handleImportSettings} />
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            包含识别方式、各服务方 Key / 模型、主题和海报匹配缓存（不含观影记录）。文件含 API Key 明文，请勿分享他人。
          </p>
        </div>
        <DialogFooter className="sticky bottom-0 -mx-6 -mb-6 border-t border-border bg-background px-6 pb-6 pt-3">
          <Button variant="outline" className="border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => onOpenChange(false)}>取消</Button>
          <Button className="bg-amber-500 text-stone-950 hover:bg-amber-400" onClick={save}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
