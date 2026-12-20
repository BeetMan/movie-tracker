import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Film, Pause, Play, RefreshCw } from 'lucide-react'
import type { MovieRecord } from '@/types/movie'
import { featured } from '@/lib/featured'
import { todayStamp } from '@/lib/download'
import { ensurePosters, findPoster, getPosterCache, posterUrl, subscribePosters } from '@/lib/tmdb'
import Screening from './Screening'

export default function Featured({ records, all }: { records: MovieRecord[]; all: MovieRecord[] }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [open, setOpen] = useState(false)
  const [batch, setBatch] = useState(0)
  const today = todayStamp().replaceAll('-', '.')
  const sorted = useMemo(() => [...records].sort((a, b) => b.date.localeCompare(a.date)), [records])
  const slides = useMemo(() => {
    // 换一批时保留今日和待看场次，重新抽取回顾。
    void batch
    return featured(sorted, today)
  }, [sorted, today, batch])
  const cache = useSyncExternalStore(subscribePosters, getPosterCache)
  const current = index % slides.length
  const { record, label } = slides[current]
  const firstYear = all.reduce((year, r) => r.title === record.title ? Math.min(year, r.year) : year, record.year)
  const image = posterUrl(findPoster(cache, record.title, firstYear)?.poster ?? null)
  useEffect(() => {
    ensurePosters([{ title: record.title, year: firstYear }])
  }, [record.title, firstYear])
  useEffect(() => {
    if (paused || open || slides.length < 2) return
    const timer = setTimeout(() => setIndex(i => i + 1), 6500)
    return () => clearTimeout(timer)
  }, [paused, open, slides, index])

  return <div className="relative isolate overflow-hidden rounded-xl bg-stone-900 text-white">
    {image && <img alt="" src={image} className="absolute inset-0 -z-10 h-full w-full object-cover opacity-25 blur-xl" />}
    <Screening all={all} records={sorted} initial={sorted.indexOf(record)} onOpenChange={setOpen}>
      <button className="flex w-full items-center gap-4 bg-gradient-to-r from-black/40 to-amber-600/10 p-4 text-left sm:gap-6">
        {image ? <img alt="" src={image} className="h-36 w-24 rounded-md object-cover shadow-xl" />
          : <span className="grid h-36 w-24 shrink-0 place-items-center rounded-md border border-amber-100/20 bg-gradient-to-br from-amber-600/60 to-black">
            <Film size={36} className="text-amber-200" />
          </span>}
        <span className="min-w-0 pb-7 sm:pb-0 sm:pr-44">
          <span className="text-xs font-medium tracking-wider text-amber-300">{label} · {record.date}</span>
          <strong className="my-1 block truncate text-xl sm:text-2xl">{record.title}</strong>
          <span className="block truncate text-sm text-stone-300">{[record.region, record.cinema, record.format].filter(Boolean).join(' · ')}</span>
          {record.note && <span className="mt-1 block truncate text-xs text-stone-300">{record.note}</span>}
        </span>
      </button>
    </Screening>
    {slides.length > 1 && <div className="absolute bottom-3 right-4 flex items-center rounded-full bg-black/40 px-2">
      {slides.map(({ record }, i) => <button key={record.id} aria-label={`第 ${i + 1} 张`} onClick={() => setIndex(i)} className="p-1.5">
        <span className={`block h-1.5 rounded-full ${i === current ? 'w-5 bg-amber-400' : 'w-1.5 bg-white/60'}`} />
      </button>)}
      <button className="p-2" aria-label={paused ? '继续轮播' : '暂停轮播'} onClick={() => setPaused(!paused)}>
        {paused ? <Play size={14} /> : <Pause size={14} />}
      </button>
      {slides.some(s => s.label === '随机回顾' || s.label === '观影随笔') &&
        <button className="p-2" aria-label="换一批回顾" onClick={() => { setBatch(b => b + 1); setIndex(0) }}><RefreshCw size={14} /></button>}
    </div>}
  </div>
}
