import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { ArrowLeft, ChevronRight, LocateFixed, MapPin, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { MovieRecord } from '@/types/movie'
import type { CinemaCorrections } from '@/lib/records'
import { searchPlaces, viewingCities, type Place, type Point, type Site } from '@/lib/viewingMap'

export interface MapProps {
  demo?: boolean
  records: MovieRecord[]
  corrections?: CinemaCorrections
  correctCinema: (key: string, location?: Place) => void
}

const stops = [12, 46, 74]
const cityCache = 'viewing-city-centers'
function readCenters(): Record<string, Point> {
  try { return JSON.parse(localStorage.getItem(cityCache) || '{}') }
  catch { return {} }
}

interface Pin { name: string; point: Point; count: number }
const coords = (p: Point): L.LatLngTuple => [p.latitude, p.longitude]

export default function ViewingMap({ records, corrections, correctCinema, demo }: MapProps) {
  const cities = useMemo(() => viewingCities(records), [records])
  const [centers, setCenters] = useState(readCenters)
  const [loading, setLoading] = useState(true)
  const [cityName, setCity] = useState('')
  const [siteName, setSite] = useState('')
  const [draft, setDraft] = useState<Place>()
  const [height, setHeight] = useState(stops[1])
  const drag = useRef({ y: 0, height: 0 })
  const [tilesFailed, setTilesFailed] = useState(false)
  const city = cities.find(c => c.name === cityName)
  const site = city?.cinemas.find(s => s.name === siteName)
  const location = (s: Site) => corrections?.[s.key]?.location
  const center = centers[cityName]
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const overview = useRef<{ center: L.LatLng; zoom: number; scroll: number } | null>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function locate() {
      const cache = readCenters()
      for (const { name } of cities) {
        if (signal.aborted) return
        if (cache[name]) continue
        try {
          const [point] = await searchPlaces(name, signal, undefined, true)
          if (point && !signal.aborted) {
            cache[name] = point
            setCenters({ ...cache })
            try { localStorage.setItem(cityCache, JSON.stringify(cache)) } catch { /* 本次仍可使用 */ }
          }
        } catch { /* 未定位的城市仍显示在列表中 */ }
      }
      if (!signal.aborted) setLoading(false)
    }
    void locate()
    return () => controller.abort()
  }, [cities])

  useEffect(() => {
    const el = container.current!
    const instance = L.map(el, { minZoom: 2, maxZoom: 19 }).setView([34, 108], 4)
    map.current = instance
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>',
    }).on('tileerror', () => setTilesFailed(true)).on('tileload', () => setTilesFailed(false)).addTo(instance)
    L.control.scale({ imperial: false }).addTo(instance)
    const observer = new ResizeObserver(() => instance.invalidateSize({ pan: true }))
    observer.observe(el)
    return () => { observer.disconnect(); instance.remove(); map.current = null }
  }, [])

  const pins: Pin[] = []
  if (city) {
    for (const s of city.cinemas) {
      const point = s === site && draft ? draft : location(s)
      if (point) pins.push({ name: s.name, point, count: s.records.length })
    }
  } else {
    for (const c of cities) {
      const point = centers[c.name] ?? c.cinemas.map(location).find(Boolean)
      if (point) pins.push({ name: c.name, point, count: c.visits })
    }
  }

  function openPin(name: string) {
    setDraft(undefined)
    if (city) setSite(name)
    else {
      const m = map.current!
      overview.current = { center: m.getCenter(), zoom: m.getZoom(), scroll: list.current!.scrollTop }
      setCity(name)
    }
  }

  function fit() {
    const m = map.current!
    const selected = site && (draft ?? location(site))
    if (selected) m.setView(coords(selected), 16, { animate: false })
    else if (pins.length) m.fitBounds(pins.map(p => coords(p.point)), { padding: [40, 40], maxZoom: city ? 15 : 10, animate: false })
    else if (center) m.setView(coords(center), 11)
    else m.setView([34, 108], 4)
  }

  useEffect(() => {
    const m = map.current!
    const group = L.layerGroup().addTo(m)
    for (const pin of pins) {
      const active = site?.name === pin.name
      const label = document.createElement('span')
      label.textContent = pin.name
      const icon = L.divIcon({
        className: 'viewing-pin', iconSize: [34, 34],
        html: `<div class="grid h-full place-items-center rounded-full border-2 border-white font-bold shadow-lg ${active ? 'bg-stone-900 text-white' : 'bg-amber-400 text-stone-950'}">${pin.count}</div>`,
      })
      L.marker(coords(pin.point), { icon, title: pin.name, zIndexOffset: active ? 1000 : 0 })
        .bindTooltip(label, { direction: 'top', offset: [0, -14], permanent: active })
        .on('click', () => openPin(pin.name)).addTo(group)
    }
    function pick({ latlng }: L.LeafletMouseEvent) {
      if (site) setDraft({ name: site.name, address: '', latitude: latlng.lat, longitude: latlng.wrap().lng })
    }
    m.on('click', pick)
    return () => { group.remove(); m.off('click', pick) }
  })

  const fitSelection = useEffectEvent(fit)
  const focus = city ? center : centers
  useEffect(() => {
    if (!city && overview.current) {
      const saved = overview.current
      map.current!.setView(saved.center, saved.zoom, { animate: false })
      list.current!.scrollTop = saved.scroll
      overview.current = null
    } else fitSelection()
  }, [city, site, corrections, focus])

  function back() {
    setDraft(undefined)
    if (site) setSite('')
    else setCity('')
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <div className="relative isolate min-h-0 flex-1">
        <div ref={container} className="h-full w-full" />
        <Button aria-label="重新取景" size="icon" variant="secondary" className="absolute right-3 top-3 z-[1000]" onClick={fit}><LocateFixed /></Button>
        {tilesFailed && <span className="absolute left-14 top-3 z-[1000] rounded bg-card px-2 py-1 text-xs">底图加载失败</span>}
      </div>
      <div style={{ height: `${height}dvh` }} className="flex flex-col border-t bg-card text-sm md:!h-full md:w-96 md:border-l md:border-t-0">
        <button aria-label="调整列表高度" className="grid h-6 shrink-0 touch-none cursor-ns-resize place-items-center md:hidden"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { y: e.clientY, height }
          }}
          onPointerMove={e => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const next = drag.current.height + (drag.current.y - e.clientY) * 100 / window.innerHeight
            setHeight(Math.min(stops[2], Math.max(stops[0], next)))
          }}
          onLostPointerCapture={() => setHeight(h => stops.reduce((a, b) => Math.abs(a - h) < Math.abs(b - h) ? a : b))}
          onClick={e => {
            if (!e.detail || Math.abs(e.clientY - drag.current.y) < 4)
              setHeight(h => stops[(stops.indexOf(h) + 1) % stops.length])
          }}>
          <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
        </button>
        <div className="flex items-center gap-2 border-b px-4 py-3 font-semibold">
          {city && <button aria-label="返回上一级" className="p-1" onClick={back}><ArrowLeft size={18} /></button>}
          <span className="truncate">{site?.name ?? (city ? `${city.name} · ${city.visits} 场` : `${cities.length} 座城市`)}</span>
          {loading && !city && <span className="text-xs text-muted-foreground">定位中…</span>}
        </div>
        <div key={site?.key ?? cityName} ref={list} className="min-h-0 flex-1 overflow-auto overscroll-contain">
          {demo && <p className="px-4 py-2 text-xs text-muted-foreground">演示位置仅供本次预览，不会保存或同步。</p>}
          {!cities.length && <p className="p-5 text-muted-foreground">在观影记录中填入地区和影院，即可在地图上查看。</p>}
          {!city && cities.map(c => <Row key={c.name} name={c.name} count={c.visits} onClick={() => openPin(c.name)}
            detail={`${c.cinemas.length} 家影院${!loading && !pins.some(p => p.name === c.name) ? ' · 未定位' : ''}`} />)}
          {city && !site && city.cinemas.map(s => <Row key={s.key} name={s.name} count={s.records.length} onClick={() => openPin(s.name)}
            detail={`最近 ${s.records[0].date} · ${location(s) ? '已校正' : '待定位'}`} />)}
          {site && city && <CinemaDetail site={site} city={city.name} center={center} saved={location(site)} draft={draft}
            preview={p => {
              setDraft(p)
              const point = p ?? location(site)
              if (point) map.current!.setView(coords(point), 16)
            }}
            save={p => { correctCinema(site.key, p); setDraft(undefined) }} />}
        </div>
      </div>
    </div>
  )
}

function Row({ name, count, detail, onClick }: { name: string; count: number; detail: string; onClick: () => void }) {
  return <button className="flex w-full items-center gap-3 border-b px-4 py-3 text-left hover:bg-accent" onClick={onClick}>
    <span className="flex-1">{name}<span className="mt-1 block text-xs text-muted-foreground">{detail}</span></span>
    <span className="tabular-nums">{count} 场</span><ChevronRight size={16} />
  </button>
}

function CinemaDetail({ site, city, center, saved, draft, preview, save }: {
  site: Site; city: string; center?: Point; saved?: Place; draft?: Place
  preview: (place?: Place) => void; save: (place?: Place) => void
}) {
  const [query, setQuery] = useState(city + ' ' + site.name)
  const [results, setResults] = useState<Place[]>([])
  const [message, setMessage] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  async function search() {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setResults([])
    setMessage('搜索中…')
    try {
      const places = await searchPlaces(query, controller.signal, center)
      setResults(places)
      setMessage(places.length ? '' : '没有匹配地点，可缩短关键词或直接在地图选点。')
    } catch {
      if (!controller.signal.aborted) setMessage('地点查询失败，请重试或直接在地图选点。')
    }
  }
  const point = draft ?? saved
  return <div className="space-y-3 p-4">
    <p className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin size={14} />{city} · 点击地图选点，或搜索地点后校正</p>
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void search() }}>
      <Input aria-label="地点关键词" value={query} onChange={e => setQuery(e.target.value)} />
      <Button size="icon" variant="outline" aria-label="搜索地点" disabled={!query.trim()}><Search /></Button>
    </form>
    {message && <p className="text-xs">{message}</p>}
    {results.map((p, i) => <button className="block w-full text-left hover:text-amber-500" key={i}
      onClick={() => { preview(p); setResults([]) }}>{p.name}<span className="block text-xs text-muted-foreground">{p.address}</span></button>)}
    {point && <div className="space-y-2 rounded-lg bg-muted p-3">
      <p>{draft ? '待确认' : '已校正'} · {point.name}</p>
      <p className="text-xs">{point.address} {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</p>
      {draft ? <><Button size="sm" onClick={() => save(draft)}>保存校正</Button>
        <Button size="sm" variant="ghost" onClick={() => preview()}>取消</Button></>
        : <Button size="sm" variant="outline" onClick={() => save()}>清除校正</Button>}
    </div>}
    <h3 className="font-semibold">观影记录 · {site.records.length} 场</h3>
    {site.records.map(r => <div key={r.id} className="border-t pt-2">{r.title}
      <p className="text-xs text-muted-foreground">{[r.date, r.format, r.hall, r.seat].filter(Boolean).join(' · ')}</p>
    </div>)}
  </div>
}
