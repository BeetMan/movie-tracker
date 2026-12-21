import { lazy, Suspense, useRef, useState, useCallback, useEffect } from 'react'
import { Check, ChevronDown, Clapperboard, Database, Loader2, Download, FileSpreadsheet, Info, Monitor, Moon, Plus, RotateCcw, Settings, Sparkles, Sun, Upload, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Toaster, toast } from 'sonner'
import { useMovies, exportJson, exportCsv, LAST_EXPORT_KEY } from '@/hooks/useMovies'
import { useTheme, type ThemePref } from '@/hooks/useTheme'
import { isNativeShell } from '@/lib/platform'
import { loadSyncConfig } from '@/lib/webdav'
import { getTmdbKey, setKeyInvalidHandler } from '@/lib/tmdb'
import { OMDB_KEY_STORAGE } from '@/lib/ratings'
import SyncButton from '@/sections/SyncButton'

// 各区块按需加载：图表（recharts）、日历、识别等重依赖不进首屏主包
const StatsOverview = lazy(() => import('@/sections/StatsOverview'))
const RecordsTable = lazy(() => import('@/sections/RecordsTable'))
const PosterWall = lazy(() => import('@/sections/PosterWall'))
const MovieFormDialog = lazy(() => import('@/sections/MovieFormDialog'))
const SettingsDialog = lazy(() => import('@/sections/SettingsDialog'))

function SectionFallback() {
  return (
    <div className="flex h-64 items-center justify-center">
      <Loader2 className="h-5 w-5 animate-spin text-amber-500 dark:text-amber-400" />
    </div>
  )
}
import type { MovieRecord, MovieDraft } from '@/types/movie'
import { listRegions, normalizeDate } from '@/types/movie'
import { backupKeyNames, parseBackup, type Backup } from '@/lib/backup'
import { SchemaTooNewError } from '@/lib/records'
import { version } from '../../package.json'

export default function Home() {
  const { corrections, correctCinema, records, addRecord, updateRecord, deleteRecord, restoreRecords, restoreAll, deleteMany, setRegionFor, clearDemoRecords, importBackup, exportBackup, resetToBase, isCustomized, suggestRegion, baseCount, sync, syncing, lastSync, syncError, recordApiKeyChanges } = useMovies()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<MovieRecord | null>(null)
  const [deleting, setDeleting] = useState<MovieRecord | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsFocusSync, setSettingsFocusSync] = useState(false)
  const openSettings = (focusSync = false) => { setSettingsFocusSync(focusSync); setSettingsOpen(true) }
  const [backup, setBackup] = useState<Backup | null>(null)
  // 弹窗首次打开时才挂载（触发懒加载），之后保持挂载以保留关闭动画
  const [formMounted, setFormMounted] = useState(false)
  const [settingsMounted, setSettingsMounted] = useState(false)
  if (formOpen && !formMounted) setFormMounted(true)
  if (settingsOpen && !settingsMounted) setSettingsMounted(true)
  const [tab, setTab] = useState('overview')
  const { theme, preference, setPreference } = useTheme()
  const native = isNativeShell()
  // 原生 App 总能同步（直连 WebDAV），按钮常驻；网页版只有配置过同步（部署启用了代理）才显示
  const syncConfig = loadSyncConfig()
  const showSync = native || !!syncConfig
  const restoredKeys = backupKeyNames(backup?.settings)
  const exportsKeys = !!(getTmdbKey().trim() || localStorage.getItem(OMDB_KEY_STORAGE)?.trim())
  useEffect(() => {
    setKeyInvalidHandler(() => toast.error('TMDB API Key 无效，请在设置中检查', { duration: 5000 }))
  }, [])
  const [themeMenuOpen, setThemeMenuOpen] = useState(false)
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const [demoDismissed, setDemoDismissed] = useState(false)
  const [dataMenuOpen, setDataMenuOpen] = useState(false)
  const [lastExport, setLastExport] = useState<number>(() => Number(localStorage.getItem(LAST_EXPORT_KEY)) || 0)
  const [openedAt] = useState(Date.now)
  const backupOverdue = isCustomized && records.length > 0 && (!lastSync && lastExport === 0 || openedAt - Math.max(lastExport, lastSync) > 30 * 24 * 3600 * 1000)

  const handleExportBackup = () => { exportBackup(); setLastExport(Date.now()) }
  const handleExportJson = () => { exportJson(records); setLastExport(Date.now()) }
  const handleExportCsv = () => { exportCsv(records); setLastExport(Date.now()) }
  const fileRef = useRef<HTMLInputElement>(null)
  // 副标题摘要：场次 · 影片数 · 最早一场的年月
  const summary = (() => {
    if (records.length === 0) return '还没有记录，点「记一笔」添加第一场观影'
    const films = new Set(records.map(r => r.title)).size
    const first = records.map(r => normalizeDate(r.date)).filter(d => /^\d{4}\.\d{2}/.test(d)).sort()[0]
    return `${records.length} 场观影 · ${films} 部影片${first ? ` · 始于 ${first.slice(0, 7)}` : ''}`
  })()

  // 演示数据 → 清空开始自己的记录；撤销即恢复演示数据
  const clearDemo = () => withUndo('已清空演示数据，点「记一笔」添加你的第一场', clearDemoRecords)

  // 替换类操作都给撤销：先拍快照，撤销时整体回滚
  const undoToast = useRef<{ id: string | number; armed: boolean } | null>(null)
  const withUndo = (message: string, run: () => void) => {
    const snapshot = records
    run()
    const id = toast.success(message, {
      duration: 10000,
      action: { label: '撤销', onClick: () => { undoToast.current = null; restoreAll(snapshot) } },
    })
    undoToast.current = { id, armed: false }
  }
  // 操作之后数据又被改动（如紧接着记了一笔），快照已过期：收起撤销，避免回滚时误删新数据
  useEffect(() => {
    const u = undoToast.current
    if (!u) return
    if (!u.armed) u.armed = true // 第一次变化是操作本身
    else { toast.dismiss(u.id); undoToast.current = null }
  }, [records])
  const regionOptions = listRegions(records)
  const cinemaOptions = (() => {
    const count = new Map<string, number>()
    for (const r of records) {
      if (r.cinema && r.cinema !== '?' && r.cinema !== '？') count.set(r.cinema, (count.get(r.cinema) ?? 0) + 1)
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
  })()
  // 影院 → 影厅频次表，用于表单里的影厅联想
  const suggestHalls = useCallback((cinema: string) => {
    const count = new Map<string, number>()
    for (const r of records) {
      if (r.cinema === cinema.trim() && r.hall) count.set(r.hall, (count.get(r.hall) ?? 0) + 1)
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
  }, [records])

  // 重复检测：同片名 + 同日期，可能是误录（也可能是同天二刷，由用户在表单里确认）
  const findDuplicate = (draft: MovieDraft) =>
    records.find(r => r.title.trim() === draft.title && normalizeDate(r.date) === draft.date)

  const handleSubmit = (draft: MovieDraft) => {
    if (editing) {
      updateRecord(editing.id, draft)
      toast.success(`已更新《${draft.title}》`)
    } else {
      addRecord(draft)
      toast.success(`已添加《${draft.title}》`)
    }
    setEditing(null)
  }

  const handleDeleteMany = (list: MovieRecord[]) => {
    deleteMany(list.map(r => r.id))
    toast.success(`已删除 ${list.length} 条记录`, {
      action: { label: '撤销', onClick: () => restoreRecords(list) },
    })
  }

  const handleSetRegion = (ids: string[], region: string) => {
    setRegionFor(ids, region)
    toast.success(`已将 ${ids.length} 条记录的地区改为「${region}」`)
  }

  // 快捷键：N 记一笔，/ 聚焦搜索（输入框聚焦时或有弹窗时不生效）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (formOpen || settingsOpen || deleting || resetOpen || t.closest('[role="dialog"]')) return
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        setEditing(null)
        setFormOpen(true)
      } else if (e.key === '/') {
        e.preventDefault()
        setTab('records')
        requestAnimationFrame(() => document.getElementById('records-search')?.focus())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [formOpen, settingsOpen, deleting, resetOpen])

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result))
        const parsed = parseBackup(data)
        if (parsed.dropped > 0) toast.warning(`文件中有 ${parsed.dropped} 条记录缺少片名或格式不对，已忽略`)
        setBackup(parsed)
      } catch (err) {
        toast.error(err instanceof SchemaTooNewError
          ? '导入失败：这个文件来自更新版本的应用，请先刷新页面升级'
          : '导入失败：请选择影见或网页版导出的有效 JSON 文件')
      }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const doImport = (replace: boolean) => {
    if (!backup) return
    if (replace && !backup.full && !backup.cinemaCorrections && !Object.keys(backup.posters).length) {
      withUndo(`已整体替换为文件中的 ${backup.records.length} 条记录`, () => importBackup(backup, true))
      return
    }
    const { added, skipped } = importBackup(backup, replace)
    toast.success(`已导入 ${added} 条记录${skipped ? `，跳过重复 ${skipped} 条` : ''}${backup.full ? '，已恢复备份附加数据' : ''}`)
  }

  const btnCls = 'border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground'

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-4 py-8">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="rounded-xl bg-amber-400/10 p-2.5">
                <Clapperboard className="h-7 w-7 text-amber-500 dark:text-amber-400" />
              </div>
              <h1 className="text-3xl font-bold tracking-tight">观影数据库</h1>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              {summary}
              {!isCustomized && records.length > 0 && (
                <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">演示数据</span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="bg-amber-500 text-stone-950 hover:bg-amber-400" title="快捷键 N" onClick={() => { setEditing(null); setFormOpen(true) }}>
              <Plus className="mr-1.5 h-4 w-4" />记一笔
            </Button>
            <Popover open={dataMenuOpen} onOpenChange={setDataMenuOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className={btnCls} title="数据" aria-label="数据">
                  <Database className="h-4 w-4 sm:mr-1.5" /><span className="hidden sm:inline">数据</span><ChevronDown className="ml-1 h-3.5 w-3.5 opacity-60" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-52 border-border p-1">
                {isCustomized && <MenuItem icon={Download} label="导出完整备份" hint={exportsKeys ? '含明文 Key' : undefined} onClick={() => {
                  setDataMenuOpen(false)
                  handleExportBackup()
                }} />}
                <MenuItem icon={Download} label="导出 JSON" hint="仅记录" onClick={() => { setDataMenuOpen(false); handleExportJson() }} />
                <MenuItem icon={FileSpreadsheet} label="导出 CSV" hint="表格软件" onClick={() => { setDataMenuOpen(false); handleExportCsv() }} />
                <MenuItem icon={Upload} label="导入 JSON" onClick={() => { setDataMenuOpen(false); fileRef.current?.click() }} />
                {isCustomized && <>
                  <div className="my-1 h-px bg-border" />
                  <MenuItem icon={RotateCcw} label="恢复演示数据" danger onClick={() => { setDataMenuOpen(false); setResetOpen(true) }} />
                </>}
              </PopoverContent>
            </Popover>
            {showSync && (
              <SyncButton
                className={btnCls}
                sync={sync}
                syncing={syncing}
                lastSync={lastSync}
                syncError={syncError}
                onNeedSetup={() => openSettings(true)}
              />
            )}
            <Button variant="outline" size="icon" className={btnCls} title="设置" onClick={() => openSettings()}>
              <Settings className="h-4 w-4" />
            </Button>
            <Popover open={themeMenuOpen} onOpenChange={setThemeMenuOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="icon" className={btnCls} title="外观">
                  {preference === 'system' ? <Monitor className="h-4 w-4" /> : theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-40 border-border p-1">
                {THEME_OPTIONS.map(o => (
                  <MenuItem key={o.value} icon={o.icon} label={o.label} checked={preference === o.value}
                    onClick={() => { setThemeMenuOpen(false); setPreference(o.value) }} />
                ))}
              </PopoverContent>
            </Popover>
            <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={handleImport} />
          </div>
        </header>

        {!isCustomized && records.length > 0 && !demoDismissed && (
          <div className="mb-6 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
            <span className="min-w-[14rem] flex-1 text-muted-foreground">
              当前展示的是 <span className="text-foreground">{baseCount} 条演示数据</span>，可以先随便看看。准备好记录自己的观影时，清空它们或导入备份。
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" className="bg-amber-500 text-stone-950 hover:bg-amber-400" onClick={clearDemo}>清空，开始记录</Button>
              <Button size="sm" variant="outline" className={btnCls} onClick={() => fileRef.current?.click()}>导入备份</Button>
              <button className="text-muted-foreground hover:text-foreground" title="知道了" onClick={() => setDemoDismissed(true)}>
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {backupOverdue && !bannerDismissed && (
          <div className="mb-6 flex items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-400/10 px-4 py-3 text-sm">
            <Info className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
            <span className="flex-1 text-foreground">
              {!lastSync && lastExport === 0
                ? native
                  ? '你的观影数据只保存在这台设备上，还没有备份过。建议开启 WebDAV 同步，或导出一份 JSON 备份。'
                  : '你的观影数据只保存在这个浏览器里，还没有导出过备份。清除浏览器数据会导致记录丢失。'
                : `距上次备份已超过 30 天，建议导出一份最新备份。`}
              {exportsKeys && '完整备份含明文 TMDB / OMDb Key，请妥善保管。'}
            </span>
            <Button size="sm" className="bg-amber-500 text-stone-950 hover:bg-amber-400" onClick={handleExportBackup}>
              导出完整备份
            </Button>
            <button className="text-muted-foreground hover:text-foreground" title="知道了" onClick={() => setBannerDismissed(true)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {records.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-border px-6 py-20 text-center">
            <div className="rounded-2xl bg-amber-400/10 p-4">
              <Clapperboard className="h-8 w-8 text-amber-500 dark:text-amber-400" />
            </div>
            <div>
              <p className="font-medium text-foreground">还没有观影记录</p>
              <p className="mt-1 text-sm text-muted-foreground">记下看过的每一场，统计图表和海报墙会自动生成。支持上传票根截图识别填表。</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Button className="bg-amber-500 text-stone-950 hover:bg-amber-400" onClick={() => { setEditing(null); setFormOpen(true) }}>
                <Plus className="mr-1.5 h-4 w-4" />记第一笔
              </Button>
              <Button variant="outline" className={btnCls} onClick={() => fileRef.current?.click()}>
                <Upload className="mr-1.5 h-4 w-4" />导入备份
              </Button>
              <Button variant="ghost" className="text-muted-foreground hover:text-foreground" onClick={() => withUndo('已恢复演示数据', resetToBase)}>
                看看演示数据
              </Button>
            </div>
          </div>
        ) : (
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="mb-4 border border-border bg-card">
              <TabsTrigger value="overview" className="data-[state=active]:bg-amber-500 data-[state=active]:text-stone-950">统计概览</TabsTrigger>
              <TabsTrigger value="records" className="data-[state=active]:bg-amber-500 data-[state=active]:text-stone-950">全部记录</TabsTrigger>
              <TabsTrigger value="posters" className="data-[state=active]:bg-amber-500 data-[state=active]:text-stone-950">海报墙</TabsTrigger>
            </TabsList>
            <TabsContent value="overview">
              <Suspense fallback={<SectionFallback />}>
                <StatsOverview demo={!isCustomized} records={records} corrections={corrections} correctCinema={correctCinema} />
              </Suspense>
            </TabsContent>
            <TabsContent value="records">
              <Suspense fallback={<SectionFallback />}>
                <RecordsTable
                  records={records}
                  onEdit={r => { setEditing(r); setFormOpen(true) }}
                  onDelete={setDeleting}
                  onDeleteMany={handleDeleteMany}
                  onSetRegion={handleSetRegion}
                />
              </Suspense>
            </TabsContent>
            <TabsContent value="posters">
              <Suspense fallback={<SectionFallback />}>
                <PosterWall records={records} onNeedSettings={() => openSettings()} />
              </Suspense>
            </TabsContent>
          </Tabs>
        )}

        <footer className="mt-10 border-t border-border/60 pt-4 text-xs text-muted-foreground">
          {native
            ? '数据保存在这台设备上；开启 WebDAV 同步后会加密备份到你的网盘，也可在「数据」菜单导出完整备份。'
            : '数据只保存在当前浏览器，清除浏览器数据或换设备前，请先在「数据」菜单中导出完整备份。'}
          <span className="ml-2 text-muted-foreground/60">观影数据库 v{version}</span>
        </footer>
      </div>

      <Suspense fallback={null}>
      {formMounted && <MovieFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        initial={editing}
        onSubmit={handleSubmit}
        onNeedSettings={() => openSettings()}
        suggestRegion={suggestRegion}
        regions={regionOptions}
        cinemas={cinemaOptions}
        suggestHalls={suggestHalls}
        findDuplicate={findDuplicate}
      />}
      {settingsMounted && <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} sync={sync} syncing={syncing} focusSync={settingsFocusSync} onApiKeysSaved={recordApiKeyChanges} />}
      </Suspense>

      <AlertDialog open={!!deleting} onOpenChange={v => !v && setDeleting(null)}>
        <AlertDialogContent className="border-border bg-background text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条记录？</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              《{deleting?.title}》 · {deleting?.date} · {deleting?.cinema}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={btnCls}>取消</AlertDialogCancel>
            <AlertDialogAction className="bg-rose-600 text-white hover:bg-rose-500"
              onClick={() => {
                if (deleting) {
                  const snapshot = deleting
                  deleteRecord(snapshot.id)
                  toast.success(`已删除《${snapshot.title}》`, {
                    action: { label: '撤销', onClick: () => restoreRecords([snapshot]) },
                  })
                  setDeleting(null)
                }
              }}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogContent className="border-border bg-background text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>恢复演示数据？</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              当前的 {records.length} 条记录会被替换为内置的 {baseCount} 条演示数据。建议先导出备份。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={btnCls}>取消</AlertDialogCancel>
            <AlertDialogAction className="bg-rose-600 text-white hover:bg-rose-500"
              onClick={() => withUndo('已恢复演示数据', resetToBase)}>
              恢复
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!backup} onOpenChange={v => !v && setBackup(null)}>
        <AlertDialogContent className="border-border bg-background text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>如何导入这 {backup?.records.length ?? 0} 条记录？</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {isCustomized ? `当前已有 ${records.length} 条记录。` : '导入时会移除演示记录。'}<br />
              {backup && <>{Object.keys(backup.posters).length} 条海报匹配，{Object.keys(backup.cinemaCorrections ?? {}).length} 条影院校正，均按修改时间合并。<br /></>}
              {backup?.settings && <>同时恢复外观、识别方式和模型偏好，保留本机的云端识别 Key 和 WebDAV 凭据。<br /></>}
              {restoredKeys.length > 0 && <strong className="text-foreground">
                合并和替换都会用备份中的 {restoredKeys.join(' / ')} Key 覆盖本机对应的 Key。
                {syncConfig?.syncApiKeys && '更改会参与 WebDAV 同步。'}<br />
              </strong>}
              <strong className="text-foreground">合并</strong>：保留现有记录，重复的（片名+日期+影院+座位相同）自动跳过，适合汇总多处录入的数据。<br />
              <strong className="text-foreground">替换</strong>：清空现有数据，仅保留文件内容，恢复备份时用这个。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="sm:justify-between">
            <AlertDialogCancel className={btnCls}>取消</AlertDialogCancel>
            <div className="flex gap-2">
              <AlertDialogAction className="bg-amber-500 text-stone-950 hover:bg-amber-400" onClick={() => doImport(false)}>
                合并到现有数据
              </AlertDialogAction>
              <AlertDialogAction className="bg-rose-600 text-white hover:bg-rose-500" onClick={() => doImport(true)}>
                整体替换
              </AlertDialogAction>
            </div>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Toaster theme={theme} position="bottom-right" />
    </div>
  )
}

const THEME_OPTIONS: { value: ThemePref; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'system', label: '跟随系统', icon: Monitor },
]

function MenuItem({ icon: Icon, label, hint, danger, checked, onClick }: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  hint?: string
  danger?: boolean
  checked?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent ${danger ? 'text-rose-600 dark:text-rose-400' : 'text-foreground'}`}
    >
      <Icon className="h-4 w-4 opacity-70" />
      <span className="flex-1">{label}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      {checked && <Check className="h-4 w-4 text-amber-500 dark:text-amber-400" />}
    </button>
  )
}
