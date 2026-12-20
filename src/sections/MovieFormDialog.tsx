import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Camera as CameraIcon, ImagePlus, Loader2, ScanLine, X } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Calendar } from '@/components/ui/calendar'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import { Camera } from '@capacitor/camera'
import { Capacitor } from '@capacitor/core'
import { isCapacitorShell } from '@/lib/platform'
import type { MovieRecord, MovieDraft } from '@/types/movie'
import { CURRENCIES, CURRENCY_NAMES, FORMAT_OPTIONS, SPECIAL_HALL_OPTIONS, normalizeDate } from '@/types/movie'
import { extractFromImage, fileToDataUrl, getModel, visionConfigured } from '@/lib/vision'
import { getOcrMode, ocrExtract } from '@/lib/ocr'

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  initial?: MovieRecord | null
  onSubmit: (draft: MovieDraft) => void
  onNeedSettings: () => void
  /** 根据影院名给出已知地区（从历史数据学习），未知返回空串 */
  suggestRegion: (cinema: string) => string
  /** 数据中出现过的地区列表，用于输入建议 */
  regions: string[]
  /** 历史记录中的影院列表（按频次降序），用于自动补全 */
  cinemas: string[]
  /** 给定影院，返回其历史影厅列表（按频次降序），用于影厅联想 */
  suggestHalls: (cinema: string) => string[]
  /** 新增时查找疑似重复的已有记录（同片名同日期），没有返回 undefined */
  findDuplicate: (draft: MovieDraft) => MovieRecord | undefined
}

const empty: MovieDraft = {
  title: '', date: '', format: '2D', cinema: '', hall: '', seat: '',
  price: null, currency: 'CNY', note: null, special: null, region: '',
}

/** YYYY.MM.DD（补零，与现有数据一致；byMonth / dayCounts 等统计按两位解析） */
function fmtDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`
}

/** 把 YYYY.M.D 解析成 Date；含 ? 或不合法返回 undefined */
function parseDate(s: string): Date | undefined {
  const m = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(s.trim())
  if (!m) return undefined
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? undefined : d
}

export default function MovieFormDialog({ open, onOpenChange, initial, onSubmit, onNeedSettings, suggestRegion, regions, cinemas, suggestHalls, findDuplicate }: Props) {
  const [form, setForm] = useState<MovieDraft>(empty)
  const [priceText, setPriceText] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [ocrPct, setOcrPct] = useState<number | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [calOpen, setCalOpen] = useState(false)
  const [pendingDup, setPendingDup] = useState<{ draft: MovieDraft; existing: MovieRecord; keepOpen: boolean } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setPreview(null)
      setExtracting(false)
      setPendingDup(null)
      if (initial) {
        const { title, date, format, cinema, hall, seat, price, note, special, region } = initial
        setForm({ title, date, format, cinema, hall, seat, price, currency: initial.currency ?? 'CNY', note, special, region })
        setPriceText(price === null ? '' : String(price))
      } else {
        // 新增默认填今天（看完当天记录是最高频场景）
        setForm({ ...empty, date: fmtDate(new Date()) })
        setPriceText('')
      }
    }
  }, [open, initial])

  const set = <K extends keyof MovieDraft>(k: K, v: MovieDraft[K]) =>
    setForm(f => ({ ...f, [k]: v }))

  const valid = form.title.trim() !== '' && /^\d{4}\.\d{1,2}\.\d{1,2}$|^\d{4}\.\d{1,2}\.\?$/.test(form.date.trim())

  const handleImage = async (file: File | Blob) => {
    const mode = getOcrMode()
    try {
      setExtracting(true)
      setOcrPct(null)
      if (mode === 'ai' && !visionConfigured()) throw new Error('NO_API_KEY')
      const dataUrl = await fileToDataUrl(file, mode === 'ai')
      setPreview(dataUrl)
      const result =
        mode === 'local'
          ? await ocrExtract(dataUrl, setOcrPct)
          : await extractFromImage(dataUrl)
      setForm(f => ({
        ...f,
        ...result,
        cinema: result.cinema ?? f.cinema,
        currency: result.currency ?? f.currency,
        region: result.region || (result.cinema ? suggestRegion(result.cinema) : f.region),
      }))
      if (result.price !== null && result.price !== undefined) setPriceText(String(result.price))
      const filled: string[] = []
      if (result.title) filled.push('片名')
      if (result.date) filled.push('日期')
      if (result.cinema) filled.push('影院')
      if (result.region) filled.push('地区')
      if (result.hall) filled.push('影厅')
      if (result.seat) filled.push('座位')
      if (result.price !== null && result.price !== undefined) filled.push('票价')
      if (result.special) filled.push('特效厅')
      if (result.note) filled.push('备注')
      toast.success(
        `${mode === 'local' ? '本地 OCR 完成' : '识别完成'}：已填 ${filled.join('、') || '（无）'}，请核对后保存`,
        { duration: 5000 }
      )
    } catch (e) {
      const msg = e instanceof Error ? e.message : '识别失败'
      if (msg === 'NO_API_KEY') {
        toast.error('云端 AI 配置不完整，请检查设置，或切换为「本地 OCR」', { duration: 5000 })
        onNeedSettings()
      } else {
        toast.error(msg)
      }
      setPreview(null)
    } finally {
      setExtracting(false)
      setOcrPct(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handlePaste = (e: React.ClipboardEvent) => {
    const item = [...e.clipboardData.items].find(i => i.type.startsWith('image/'))
    const file = item?.getAsFile()
    if (file) {
      e.preventDefault()
      handleImage(file)
    }
  }

  // 原生壳：走 Capacitor 相机/相册（原生选择器，体验和系统一致）；网页版用 <input type=file>
  const pickNative = async (kind: 'camera' | 'gallery') => {
    if (extracting) return
    try {
      const media = kind === 'camera'
        ? await Camera.takePhoto({ quality: 90, correctOrientation: true })
        : (await Camera.chooseFromGallery({ quality: 90 })).results?.[0]
      const src = media?.webPath ?? (media?.uri ? Capacitor.convertFileSrc(media.uri) : undefined)
      if (!src) return
      const blob = await (await fetch(src)).blob()
      handleImage(blob)
    } catch (err) {
      // 用户取消时插件会 reject，属正常操作，不提示
      const msg = err instanceof Error ? err.message : String(err)
      if (!/cancel/i.test(msg)) toast.error(`无法获取照片：${msg}`)
    }
  }

  const handleSubmit = (keepOpen = false) => {
    const price = priceText.trim() === '' ? null : Number(priceText)
    const draft: MovieDraft = {
      ...form,
      title: form.title.trim(),
      date: normalizeDate(form.date),
      region: form.region?.trim() || suggestRegion(form.cinema),
      price: price !== null && !Number.isNaN(price) ? price : null,
      note: form.note?.trim() || null,
      special: form.special?.trim() || null,
    }
    // 新增时先查重；确认弹窗期间表单内容原样保留，取消即可回到表单继续改
    const existing = initial ? undefined : findDuplicate(draft)
    if (existing) {
      setPendingDup({ draft, existing, keepOpen })
      return
    }
    commit(draft, keepOpen)
  }

  const commit = (draft: MovieDraft, keepOpen: boolean) => {
    onSubmit(draft)
    if (keepOpen && !initial) {
      // 连续录入：保留对话框，重置为下一张票的空白表单（日期仍默认今天）
      setForm({ ...empty, date: fmtDate(new Date()) })
      setPriceText('')
      setPreview(null)
    } else {
      onOpenChange(false)
    }
  }

  const field = (label: string, node: React.ReactNode, span = false) => (
    <div className={span ? 'sm:col-span-2' : ''}>
      <Label className="mb-1.5 block text-xs text-muted-foreground">{label}</Label>
      {node}
    </div>
  )

  const inputCls = 'border-input bg-muted/40 text-foreground placeholder:text-muted-foreground/60'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-background text-foreground sm:max-w-lg" onPaste={handlePaste}>
        <DialogHeader>
          <DialogTitle>{initial ? '编辑记录' : '新增观影记录'}</DialogTitle>
        </DialogHeader>

        <button type="button" disabled={extracting} onClick={onNeedSettings} className="max-w-full truncate text-left text-xs text-muted-foreground hover:text-foreground">
          票根识别 · {getOcrMode() === 'local' ? '本地 OCR' : visionConfigured() ? getModel() : '云端 AI 待配置'} ›
        </button>
        <div
          onClick={() => !extracting && !isCapacitorShell() && fileRef.current?.click()}
          className="group relative cursor-pointer overflow-hidden rounded-lg border border-dashed border-input transition-colors hover:border-amber-500/60"
        >
          {preview ? (
            <div className="relative">
              <img src={preview} alt="截图预览" className="max-h-40 w-full object-contain bg-muted/40" />
              {extracting && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/70">
                  <Loader2 className="h-6 w-6 animate-spin text-amber-500 dark:text-amber-400" />
                  <span className="text-xs text-muted-foreground">
                    {ocrPct !== null ? `本地 OCR 识别中… ${ocrPct}%` : '正在识别截图…'}
                  </span>
                </div>
              )}
              {!extracting && (
                <button
                  onClick={e => { e.stopPropagation(); setPreview(null) }}
                  className="absolute right-2 top-2 rounded-full bg-background/80 p-1 text-muted-foreground hover:text-foreground"
                  title="清除截图"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-center gap-3 px-4 py-5 text-muted-foreground group-hover:text-foreground">
              {extracting ? <Loader2 className="h-5 w-5 animate-spin text-amber-500 dark:text-amber-400" /> : <ScanLine className="h-5 w-5" />}
              <div className="text-xs leading-relaxed">
                <span className="font-medium text-foreground">从取票截图自动填写</span>
                <br />{isCapacitorShell() ? '拍取票截图，或从相册选择' : '点击选择图片，或直接 Ctrl+V 粘贴截图'}
              </div>
              <ImagePlus className="h-4 w-4 opacity-50" />
            </div>
          )}
          {!preview && !extracting && isCapacitorShell() && (
            <div className="flex justify-center gap-2 pb-4">
              <Button type="button" size="sm" variant="outline" className="border-input" onClick={() => pickNative('camera')}>
                <CameraIcon className="mr-1.5 h-3.5 w-3.5" />拍照
              </Button>
              <Button type="button" size="sm" variant="outline" className="border-input" onClick={() => pickNative('gallery')}>
                <ImagePlus className="mr-1.5 h-3.5 w-3.5" />相册
              </Button>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={e => { const f = e.target.files?.[0]; if (f) handleImage(f) }}
          />
        </div>

        <div className="grid gap-4 py-2 sm:grid-cols-2">
          {field('影片 *', <Input className={inputCls} value={form.title} onChange={e => set('title', e.target.value)} placeholder="片名" />, true)}
          {field('日期 *（YYYY.MM.DD）', (
            <div className="flex gap-2">
              <Input className={`${inputCls} flex-1`} value={form.date} onChange={e => set('date', e.target.value)} placeholder="2026.07.24" />
              <Popover open={calOpen} onOpenChange={setCalOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="icon" className={`${inputCls} shrink-0`} title="从日历选择">
                    <CalendarDays className="h-4 w-4" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto border-border bg-popover p-0" align="end">
                  <Calendar
                    mode="single"
                    selected={parseDate(form.date)}
                    defaultMonth={parseDate(form.date)}
                    onSelect={d => { if (d) { set('date', fmtDate(d)); setCalOpen(false) } }}
                  />
                </PopoverContent>
              </Popover>
            </div>
          ))}
          {field('格式', <>
            <Input className={inputCls} value={form.format} onChange={e => set('format', e.target.value)} placeholder="选择或手动输入" list="format-options" />
            <datalist id="format-options">
              {FORMAT_OPTIONS.map(o => <option key={o} value={o} />)}
            </datalist>
          </>)}
          {field('影院', <>
            <Input className={inputCls} value={form.cinema} onChange={e => {
              const v = e.target.value
              setForm(f => ({ ...f, cinema: v, region: suggestRegion(v) }))
            }} placeholder="输入时会自动补全历史影院" list="cinema-options" />
            <datalist id="cinema-options">
              {cinemas.map(c => <option key={c} value={c} />)}
            </datalist>
          </>, true)}
          {field('地区（去过的影院自动带出，可改）', <>
            <Input className={inputCls} value={form.region} onChange={e => set('region', e.target.value)} placeholder="城市 / 地区" list="region-options" />
            <datalist id="region-options">
              {regions.map(r => <option key={r} value={r} />)}
            </datalist>
          </>)}
          {field('影厅', <>
            <Input className={inputCls} value={form.hall} onChange={e => set('hall', e.target.value)} placeholder="杜比视界·全景声厅" list="hall-options" />
            <datalist id="hall-options">
              {suggestHalls(form.cinema).map(h => <option key={h} value={h} />)}
            </datalist>
          </>)}
          {field('座位', <Input className={inputCls} value={form.seat} onChange={e => set('seat', e.target.value)} placeholder="5排13座" />)}
          {field('票价（留空表示未知）', (
            <div className="flex gap-2">
              <Input className={`${inputCls} flex-1`} value={priceText} onChange={e => setPriceText(e.target.value)} placeholder="金额" inputMode="decimal" />
              <Select value={form.currency ?? 'CNY'} onValueChange={v => set('currency', v)}>
                <SelectTrigger className={`w-32 ${inputCls}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-input bg-popover text-popover-foreground">
                  {CURRENCIES.map(c => <SelectItem key={c} value={c}>{CURRENCY_NAMES[c]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ), true)}
          {field('特效厅标注（普通场留空）', <>
            <Input className={inputCls} value={form.special ?? ''} onChange={e => set('special', e.target.value)} placeholder="选择或手动输入" list="special-options" />
            <datalist id="special-options">
              {SPECIAL_HALL_OPTIONS.map(o => <option key={o} value={o} />)}
            </datalist>
          </>)}
          {field('备注', <Input className={inputCls} value={form.note ?? ''} onChange={e => set('note', e.target.value)} placeholder="点映 / 路演 / 配音版本…" />, true)}
        </div>
        <DialogFooter>
          <Button variant="outline" className="border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => onOpenChange(false)}>取消</Button>
          {!initial && (
            <Button variant="outline" className="border-amber-500/50 bg-transparent text-amber-600 hover:bg-amber-400/10 hover:text-amber-500 dark:text-amber-400"
              disabled={!valid || extracting} onClick={() => handleSubmit(true)} title="保存本条并立即开始录下一张">
              保存并继续下一张
            </Button>
          )}
          <Button className="bg-amber-500 text-stone-950 hover:bg-amber-400" disabled={!valid || extracting} onClick={() => handleSubmit(false)}>
            {initial ? '保存修改' : '添加记录'}
          </Button>
        </DialogFooter>
      </DialogContent>

      <AlertDialog open={!!pendingDup} onOpenChange={v => !v && setPendingDup(null)}>
        <AlertDialogContent className="border-border bg-background text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>疑似重复记录</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              已有《{pendingDup?.existing.title}》在 {pendingDup?.existing.date}（{pendingDup?.existing.cinema || '未知影院'}）的观影记录。
              如果是同一天又看了一场可以继续添加，否则取消后可继续修改。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground">返回修改</AlertDialogCancel>
            <AlertDialogAction className="bg-amber-500 text-stone-950 hover:bg-amber-400"
              onClick={() => {
                if (pendingDup) commit(pendingDup.draft, pendingDup.keepOpen)
                setPendingDup(null)
              }}>
              仍要添加
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
