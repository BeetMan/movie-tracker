import { lazy, Suspense, useMemo, useState, useSyncExternalStore } from 'react'
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, PieChart, Pie, Cell, BarChart, LabelList,
} from 'recharts'
import { Clapperboard, Film, MapPin, Wallet, Ticket, ImageDown, Loader2 } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { brandColor, formatPrice } from '@/types/movie'
import { overallStats, spendByCurrency, byYear, byFormat, topCinemas, byMonth, topRewatched, dayCounts, yoyCompare } from '@/lib/stats'
import { chartPalette, useTheme } from '@/hooks/useTheme'
import { getPosterCache, subscribePosters } from '@/lib/tmdb'
import { downloadFile } from '@/lib/download'
import { toast } from 'sonner'
import Featured from './Featured'
import type { MapProps } from './ViewingMap'

const ViewingMap = lazy(() => import('./ViewingMap'))
const NARROW_QUERY = '(max-width: 639px)'
function subscribeNarrow(fn: () => void) {
  const mq = window.matchMedia(NARROW_QUERY)
  mq.addEventListener('change', fn)
  return () => mq.removeEventListener('change', fn)
}
const isNarrow = () => window.matchMedia(NARROW_QUERY).matches

export default function StatsOverview({ records, ...locations }: MapProps) {
  const [mapOpen, setMapOpen] = useState(false)
  // 手机宽度：横向条形图的名称列收窄并截断，避免把柱条挤没、撑出横向滚动
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow)
  const clipLabel = (v: string) => (narrow && v.length > 8 ? v.slice(0, 7) + '…' : v)
  const [year, setYear] = useState('all')
  const isAll = year === 'all'
  const { isDark } = useTheme()
  const pal = chartPalette(isDark)

  const TT = {
    contentStyle: {
      backgroundColor: pal.tooltipBg,
      border: `1px solid ${pal.tooltipBorder}`,
      borderRadius: 8,
      fontSize: 12,
      color: pal.tooltipText,
    },
    itemStyle: { color: pal.tooltipText },
    labelStyle: { color: pal.tooltipText, marginBottom: 2 },
  } as const

  const years = useMemo(() => [...new Set(records.map(r => r.year))].sort((a, b) => b - a), [records])
  const filtered = useMemo(
    () => (isAll ? records : records.filter(r => r.year === Number(year))),
    [records, year, isAll]
  )

  const s = useMemo(() => overallStats(filtered), [filtered])
  const spending = useMemo(() => spendByCurrency(filtered), [filtered])
  const yearly = useMemo(() => byYear(records), [records])
  const monthly = useMemo(() => byMonth(filtered), [filtered])
  const formats = useMemo(() => byFormat(filtered), [filtered])
  const cinemas = useMemo(() => topCinemas(filtered), [filtered])
  const rewatched = useMemo(() => topRewatched(filtered), [filtered])
  const heat = useMemo(() => (isAll ? null : dayCounts(records, Number(year))), [records, year, isAll])
  const yoy = useMemo(() => (isAll ? null : yoyCompare(records, Number(year))), [records, year, isAll])

  // 年度报告分享图
  const posters = useSyncExternalStore(subscribePosters, getPosterCache)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [reviewUrl, setReviewUrl] = useState('')
  const [reviewYear, setReviewYear] = useState(0)
  const [generating, setGenerating] = useState(false)

  const genReview = async () => {
    const y = isAll ? Math.max(...records.map(r => r.year)) : Number(year)
    setReviewYear(y)
    setReviewOpen(true)
    setReviewUrl('')
    setGenerating(true)
    try {
      const { renderReviewCard } = await import('@/lib/reviewCard')
      setReviewUrl(await renderReviewCard(records, y, posters))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '生成失败')
      setReviewOpen(false)
    } finally {
      setGenerating(false)
    }
  }
  const hasForeign = spending.some(c => c.currency !== 'CNY')

  const trendData = isAll ? yearly : monthly
  const trendKey = isAll ? 'year' : 'month'

  const multiLine = (lines: string[]) => (
    <span className="leading-tight">
      {lines.map((l, i) => (
        <span key={i} className={i > 0 ? 'block text-sm font-medium' : 'block'}>{l}</span>
      ))}
    </span>
  )

  const cards = [
    { icon: Ticket, label: '观影场次', value: String(s.total) },
    { icon: Film, label: '不同影片', value: String(s.films) },
    { icon: MapPin, label: '打卡影院', value: String(s.cinemas) },
    {
      icon: Wallet,
      label: '累计花费',
      value: spending.length
        ? multiLine(spending.map(c => formatPrice(c.spend, c.currency)))
        : '—',
    },
    {
      icon: Clapperboard,
      label: '平均票价',
      value: spending.length
        ? multiLine(spending.map(c => formatPrice(Math.round(c.avg * 10) / 10, c.currency)))
        : '—',
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="whitespace-nowrap text-sm font-medium text-muted-foreground">
          {isAll ? '全部年份的观影统计' : `${year} 年的观影统计`}
        </h2>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm"
            className="border-input bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
            disabled={records.length === 0}
            onClick={genReview}>
            <ImageDown className="mr-1.5 h-3.5 w-3.5" />年度报告
          </Button>
          <Select value={year} onValueChange={setYear}>
            <SelectTrigger className="w-32 border-input bg-card text-foreground">
              <SelectValue placeholder="年份" />
            </SelectTrigger>
            <SelectContent className="border-input bg-popover text-popover-foreground">
              <SelectItem value="all">全部年份</SelectItem>
              {years.map(y => <SelectItem key={y} value={String(y)}>{y} 年</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {!!filtered.length && <Featured key={year} records={filtered} all={records} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {cards.map((c) => (
          <Card key={c.label} className="border-border bg-card py-0">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="rounded-lg bg-amber-400/10 p-2">
                <c.icon className="h-5 w-5 text-amber-500 dark:text-amber-400" />
              </div>
              <div>
                <div className="text-xs text-muted-foreground">{c.label}</div>
                <div className="text-xl font-semibold text-foreground">{c.value}</div>
              </div>
            </CardContent>
          </Card>
        ))}
        <button onClick={() => setMapOpen(true)} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-sm hover:border-amber-500">
          <MapPin className="h-9 w-9 shrink-0 rounded-lg bg-amber-400/10 p-2 text-amber-500" />
          <span><span className="block text-xs text-muted-foreground">观影地图 ›</span>
            <span className="text-xl font-semibold">{s.regions}</span> <span className="text-xs">座城市</span>
          </span>
        </button>
      </div>
      <Dialog open={mapOpen} onOpenChange={setMapOpen}>
        <DialogContent aria-describedby={undefined} className="flex h-[100dvh] max-w-full flex-col gap-0 rounded-none border-0 p-0 sm:max-w-full">
          <DialogTitle className="px-5 py-4 text-base">观影地图 · {isAll ? '全部年份' : year}</DialogTitle>
          {mapOpen && <Suspense fallback={<Loader2 className="m-auto animate-spin" />}>
            <ViewingMap records={filtered} {...locations} />
          </Suspense>}
        </DialogContent>
      </Dialog>

      {yoy && (yoy.prevCount > 0 || yoy.prevSpend > 0) && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg border border-border bg-card px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            较 {Number(year) - 1} 年同期（1–{yoy.maxMonth}月）
          </span>
          <Delta label="场次" cur={yoy.count} prev={yoy.prevCount} />
          {yoy.prevSpend > 0 && <Delta label="花费" cur={yoy.spend} prev={yoy.prevSpend} prefix="¥" />}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="border-border bg-card lg:col-span-3">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-foreground">
              {isAll ? '每年场次与花费' : `${year} 年各月场次与花费`}
              {hasForeign && <span className="ml-2 text-xs font-normal text-muted-foreground">（花费曲线仅计人民币票价）</span>}
            </CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trendData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={pal.grid} vertical={false} />
                <XAxis dataKey={trendKey} tick={{ fill: pal.tick, fontSize: 12 }} axisLine={{ stroke: pal.axis }} tickLine={false} />
                <YAxis yAxisId="l" tick={{ fill: pal.tick, fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="r" orientation="right" tick={{ fill: pal.tick, fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip {...TT} cursor={{ fill: pal.cursor }} />
                <Bar yAxisId="l" dataKey="场次" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Line yAxisId="r" type="monotone" dataKey="花费" stroke="#38bdf8" strokeWidth={2} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="border-border bg-card lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-foreground">制式分布</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={formats} dataKey="value" nameKey="name" innerRadius={50} outerRadius={82} paddingAngle={2} strokeWidth={0}>
                    {formats.map(f => (
                      <Cell key={f.name} fill={brandColor(f.name)} />
                    ))}
                  </Pie>
                  <Tooltip {...TT} formatter={(v: number, name: string) => [`${v} 场`, name]} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap justify-center gap-x-4 gap-y-1.5 pb-2 pt-1">
              {formats.map(f => (
                <span key={f.name} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="h-2 w-2 rounded-full" style={{ background: brandColor(f.name) }} />
                  {f.name} {f.value}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="border-border bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-foreground">常去影院 TOP 10</CardTitle>
          </CardHeader>
          <CardContent className="h-72 px-3 sm:px-6">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cinemas} layout="vertical" margin={{ top: 0, right: 28, left: narrow ? 0 : 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={pal.grid} horizontal={false} />
                <XAxis type="number" tick={{ fill: pal.tick, fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={narrow ? 104 : 170} tick={{ fill: pal.tickStrong, fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={clipLabel} />
                <Tooltip {...TT} cursor={{ fill: pal.cursor }} formatter={(v: number, _n, item) => [`${v} 场`, (item as { payload?: { full?: string } })?.payload?.full ?? '']} />
                <Bar dataKey="value" fill="#38bdf8" radius={[0, 4, 4, 0]} maxBarSize={18}>
                  <LabelList dataKey="value" position="right" fill={pal.tick} fontSize={11} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {isAll ? (
          <Card className="border-border bg-card">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-foreground">月份分布（历年合计）</CardTitle>
            </CardHeader>
            <CardContent className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthly} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={pal.grid} vertical={false} />
                  <XAxis dataKey="month" tick={{ fill: pal.tick, fontSize: 12 }} axisLine={{ stroke: pal.axis }} tickLine={false} />
                  <YAxis tick={{ fill: pal.tick, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip {...TT} cursor={{ fill: pal.cursor }} />
                  <Bar dataKey="场次" fill="#a78bfa" radius={[4, 4, 0, 0]} maxBarSize={30} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        ) : (
          <Card className="border-border bg-card">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-foreground">{year} 年二刷的影片</CardTitle>
            </CardHeader>
            <CardContent className="h-72 px-3 sm:px-6">
              {rewatched.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={rewatched} layout="vertical" margin={{ top: 0, right: 28, left: narrow ? 0 : 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={pal.grid} horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fill: pal.tick, fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis type="category" dataKey="name" width={narrow ? 104 : 170} tick={{ fill: pal.tickStrong, fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={clipLabel} />
                    <Tooltip {...TT} cursor={{ fill: pal.cursor }} formatter={(v: number) => [`${v} 次`, '观看']} />
                    <Bar dataKey="value" fill="#f59e0b" radius={[0, 4, 4, 0]} maxBarSize={18}>
                      <LabelList dataKey="value" position="right" fill={pal.tick} fontSize={11} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  这一年没有二刷的影片
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {heat && (
        <Card className="border-border bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-foreground">{year} 年观影日历</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1 overflow-x-auto pb-1">
              {Array.from({ length: 12 }, (_, mi) => {
                const month = mi + 1
                const dim = new Date(Number(year), month, 0).getDate()
                return (
                  <div key={month} className="flex items-center gap-1">
                    <span className="w-8 shrink-0 text-right text-[10px] text-muted-foreground">{month}月</span>
                    {Array.from({ length: 31 }, (_, di) => {
                      const day = di + 1
                      if (day > dim) return <span key={day} className="h-3 w-3 shrink-0" />
                      const c = heat.get(`${month}-${day}`) ?? 0
                      return (
                        <span
                          key={day}
                          title={`${month}月${day}日${c ? ` · ${c} 场` : ''}`}
                          className={`h-3 w-3 shrink-0 rounded-[2px] ${c ? '' : 'bg-muted/60'}`}
                          style={c ? { backgroundColor: `rgba(245,158,11,${c >= 3 ? 1 : c === 2 ? 0.7 : 0.4})` } : undefined}
                        />
                      )
                    })}
                  </div>
                )
              })}
            </div>
            <div className="mt-3 flex items-center justify-end gap-1.5 text-[10px] text-muted-foreground">
              少
              {[0.15, 0.4, 0.7, 1].map(a => (
                <span key={a} className="h-3 w-3 rounded-[2px]" style={{ backgroundColor: `rgba(245,158,11,${a})` }} />
              ))}
              多
            </div>
          </CardContent>
        </Card>
      )}
      {/* 年度报告预览 */}
      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-background text-foreground sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{reviewYear} 观影报告</DialogTitle>
          </DialogHeader>
          <div className="flex items-center justify-center rounded-lg border border-border bg-muted/40 p-3">
            {reviewUrl ? (
              <img src={reviewUrl} alt={`${reviewYear} 观影报告`} className="max-h-[60vh] w-auto rounded-md" />
            ) : (
              <div className="flex h-40 items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-amber-500 dark:text-amber-400" />
                {generating ? '正在生成…' : ''}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" className="border-input bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => setReviewOpen(false)}>关闭</Button>
            <Button className="bg-amber-500 text-stone-950 hover:bg-amber-400" disabled={!reviewUrl}
              onClick={() => downloadFile(reviewUrl, `${reviewYear}观影报告.png`)}>
              <ImageDown className="mr-1.5 h-4 w-4" />下载 PNG
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** 同比数字：当前值 vs 去年同期，带涨跌箭头和百分比 */
function Delta({ label, cur, prev, prefix = '' }: { label: string; cur: number; prev: number; prefix?: string }) {
  const diff = cur - prev
  const pct = prev > 0 ? Math.round((diff / prev) * 100) : null
  const up = diff > 0
  return (
    <span className="flex items-baseline gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold tabular-nums text-foreground">{prefix}{cur}</span>
      <span className="text-xs text-muted-foreground">vs {prefix}{prev}</span>
      {diff !== 0 && (
        <span className={`text-xs font-medium tabular-nums ${up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
          {up ? '↑' : '↓'}{prefix}{Math.abs(diff)}{pct !== null ? `（${up ? '+' : ''}${pct}%）` : ''}
        </span>
      )}
    </span>
  )
}
