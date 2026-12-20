import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight, Film, FlipHorizontal2, Pause, Play, Projector, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { filmRatings } from '@/lib/ratings'
import { ensurePosters, findPoster, getPosterCache, posterUrl, subscribePosters } from '@/lib/tmdb'
import { formatPrice, type MovieRecord } from '@/types/movie'

interface Props {
  records: MovieRecord[]
  all: MovieRecord[]
  initial?: number
  onOpenChange?: (open: boolean) => void
  children?: React.ReactElement
}

export default function Screening(props: Props) {
  return <Dialog onOpenChange={props.onOpenChange}>
    <DialogTrigger asChild>
      {props.children ?? <Button size="sm" variant="outline" disabled={!props.records.length}><Projector />放映</Button>}
    </DialogTrigger>
    <DialogContent aria-describedby={undefined} className="flex h-[100dvh] max-w-full flex-col items-center justify-center overflow-hidden rounded-none border-0 bg-stone-950 p-0 text-white sm:max-w-full">
      <DialogTitle className="sr-only">放映模式</DialogTitle>
      {!!props.records.length && <Flow {...props} />}
    </DialogContent>
  </Dialog>
}

function Flow({ records, all, initial = 0 }: Props) {
  const [index, setIndex] = useState(initial)
  const [flipped, setFlipped] = useState(false)
  const [playing, setPlaying] = useState(false)
  const start = useRef(0)
  const swiped = useRef(false)
  const cache = useSyncExternalStore(subscribePosters, getPosterCache)
  const years = useMemo(() => {
    const first = new Map<string, number>()
    for (const r of all) first.set(r.title, Math.min(first.get(r.title) ?? r.year, r.year))
    return first
  }, [all])
  const count = records.length
  const current = index % count
  const record = records[current]
  const from = Math.max(0, current - 2)
  const visible = useMemo(() => records.slice(from, current + 3), [records, from, current])

  useEffect(() => {
    ensurePosters(visible.map(r => ({ title: r.title, year: years.get(r.title) ?? r.year })))
  }, [visible, years])

  const move = useCallback((delta: number) => {
    setFlipped(false)
    setIndex(i => (i + delta + count) % count)
  }, [count])
  function flip() {
    setPlaying(false)
    setFlipped(f => !f)
  }
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => setIndex(i => (i + 1) % count), 4500)
    return () => clearInterval(timer)
  }, [playing, count])

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        move(e.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [move])

  return <>
    <div className="mt-10 text-xs tabular-nums tracking-widest text-stone-400">{current + 1} / {count}</div>
    <div className="relative grid w-full touch-pan-y select-none place-items-center [perspective:1200px]"
      style={{ height: 'min(90vw, 61dvh)' }}
      onPointerDown={e => { start.current = e.clientX; swiped.current = false }}
      onPointerUp={e => {
        const delta = e.clientX - start.current
        if (Math.abs(delta) > 40) { swiped.current = true; move(delta < 0 ? 1 : -1) }
      }}>
      {visible.map((r, i) => {
        const offset = i + from - current
        const match = findPoster(cache, r.title, years.get(r.title) ?? r.year)
        const url = posterUrl(match?.poster ?? null, 'w500')
        const back = flipped && !offset
        return <button key={r.id} aria-label={offset ? r.title : back ? '查看海报' : '查看票根'}
          tabIndex={offset ? -1 : 0}
          onClick={e => { if (!e.detail || !swiped.current) { if (offset) move(offset); else flip() } }}
          className="absolute aspect-[2/3] h-full rounded-xl transition-all duration-500 [transform-style:preserve-3d] motion-reduce:transition-none"
          style={{
            zIndex: 3 - Math.abs(offset),
            transform: offset
              ? `translateX(${Math.sign(offset) * (65 + Math.abs(offset) * 32)}%) translateZ(-160px) rotateY(${-Math.sign(offset) * 48}deg)`
              : `rotateY(${back ? 180 : 0}deg)`,
          }}>
          <span style={{ filter: `brightness(${1 - Math.abs(offset) * 0.3})` }} className="absolute inset-0 flex flex-col items-center justify-center gap-4 overflow-hidden rounded-xl border border-white/15 bg-gradient-to-br from-amber-900 via-stone-800 to-stone-950 shadow-xl [backface-visibility:hidden]">
            <Film className="text-amber-400" /><span className="px-4 text-xl font-semibold">{r.title}</span>
            <span className="text-xs tracking-widest text-amber-200">{r.format}</span>
            {url && <img src={url} alt="" draggable={false} key={url} className="absolute inset-0 h-full w-full object-cover" onError={e => { e.currentTarget.hidden = true }} />}
          </span>
          <span className="absolute inset-0 overflow-auto rounded-xl bg-amber-50 p-5 text-left text-sm text-stone-900 [backface-visibility:hidden] [transform:rotateY(180deg)]">
            <span className="block text-xs tracking-widest text-amber-800">{r.date} · {r.region}</span>
            <strong className="my-4 block text-xl">{r.title}</strong>
            <span className="block border-y border-dashed border-stone-400 py-3 leading-7">
              {r.cinema}<br />{[r.hall, r.seat].filter(Boolean).join(' · ')}<br />
              {[r.format, r.special, formatPrice(r.price, r.currency)].filter(Boolean).join(' · ')}
            </span>
            {back && match?.id && <Ratings key={match.id} id={match.id} />}
            <span className="mt-3 block whitespace-pre-wrap break-words">{r.note}</span>
          </span>
        </button>
      })}
    </div>
    <div className="w-full px-5 text-center" aria-live="polite">
      <p className="truncate font-semibold">{record.title}</p>
      <p className="truncate text-xs text-stone-400">{record.date} · {record.cinema}</p>
    </div>
    <div className="mb-5 flex shrink-0 gap-1 rounded-full border border-white/10 bg-white/10 p-1.5 [&_button]:rounded-full [&_button]:p-2.5 [&_button:hover]:bg-white/15 [&_button:disabled]:opacity-30 [&_svg]:size-5">
      <button disabled={count < 2} aria-label="上一场" onClick={() => move(-1)}><ChevronLeft /></button>
      <button disabled={count < 2} aria-label="随机回顾" onClick={() => move(1 + Math.floor(Math.random() * (count - 1)))}><Shuffle /></button>
      <button disabled={count < 2} className="bg-amber-500 text-stone-950" aria-label={playing ? '暂停' : '自动放映'}
        onClick={() => { setFlipped(false); setPlaying(!playing) }}>{playing ? <Pause /> : <Play />}</button>
      <button aria-label="翻面" onClick={flip}><FlipHorizontal2 /></button>
      <button disabled={count < 2} aria-label="下一场" onClick={() => move(1)}><ChevronRight /></button>
    </div>
  </>
}

function Ratings({ id }: { id: number }) {
  const [ratings, setRatings] = useState<string[]>([])
  useEffect(() => {
    const controller = new AbortController()
    filmRatings(id, controller.signal).then(setRatings).catch(() => {})
    return () => controller.abort()
  }, [id])
  return ratings.length ? <span className="mt-3 block text-xs leading-5 text-amber-900">{ratings.join(' · ')}</span> : null
}
