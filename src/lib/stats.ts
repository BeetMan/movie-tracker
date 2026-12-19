import type { MovieRecord } from '@/types/movie'
import { approxCny, formatCategory, isUnknownCinema, viewingYear } from '@/types/movie'

export function overallStats(records: MovieRecord[]) {
  const total = records.length
  const films = new Set(records.map(r => r.title.trim()).filter(Boolean)).size
  const known = records.filter(r => !isUnknownCinema(r.cinema))
  const cinemas = new Set(known.map(r => r.cinema)).size
  const regions = new Set(known.map(r => (r.region ?? '').trim()).filter(Boolean)).size
  return { total, films, cinemas, regions }
}

/** 按币种分组的花费与均价（缺省币种视为 CNY；按折算人民币金额降序排列） */
export function spendByCurrency(records: MovieRecord[]) {
  const map = new Map<string, { spend: number; count: number }>()
  for (const r of records) {
    if (r.price === null || r.price === undefined) continue
    const cur = (r.currency || 'CNY').trim().toUpperCase() || 'CNY'
    const e = map.get(cur) ?? { spend: 0, count: 0 }
    e.spend += r.price
    e.count += 1
    map.set(cur, e)
  }
  return [...map.entries()]
    .sort((a, b) => {
      const ca = approxCny(a[1].spend, a[0]) ?? 0
      const cb = approxCny(b[1].spend, b[0]) ?? 0
      if (ca !== cb) return cb - ca
      if ((a[0] === 'CNY') !== (b[0] === 'CNY')) return a[0] === 'CNY' ? -1 : 1
      return a[0].localeCompare(b[0])
    })
    .map(([currency, v]) => ({ currency, spend: v.spend, count: v.count, avg: v.spend / v.count }))
}

/** 花费趋势只统计人民币票价，避免不同币种直接相加 */
const cnySpend = (r: MovieRecord) => {
  const cur = (r.currency || 'CNY').trim().toUpperCase() || 'CNY'
  return cur === 'CNY' ? r.price ?? 0 : 0
}

export function byYear(records: MovieRecord[]) {
  const map = new Map<number, { count: number; spend: number }>()
  for (const r of records) {
    const y = viewingYear(r)
    const e = map.get(y) ?? { count: 0, spend: 0 }
    e.count += 1
    e.spend += cnySpend(r)
    map.set(y, e)
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, v]) => ({ year: String(year), 场次: v.count, 花费: Math.round(v.spend) }))
}

export function byFormat(records: MovieRecord[]) {
  const map = new Map<string, number>()
  for (const r of records) {
    const c = formatCategory(r)
    map.set(c, (map.get(c) ?? 0) + 1)
  }
  const total = records.length
  return [...map.entries()]
    .map(([name, value]) => ({ name, value, share: total > 0 ? value / total : 0 }))
    .sort((a, b) => (b.value !== a.value ? b.value - a.value : a.name.localeCompare(b.name, 'zh-CN')))
}

export function topCinemas(records: MovieRecord[], n = 10) {
  const map = new Map<string, number>()
  for (const r of records) {
    if (isUnknownCinema(r.cinema)) continue
    map.set(r.cinema, (map.get(r.cinema) ?? 0) + 1)
  }
  return [...map.entries()]
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0], 'zh-CN')))
    .slice(0, n)
    .map(([name, value]) => ({ name: shortCinema(name), full: name, value }))
}

function shortCinema(name: string) {
  const m = /^(.+?影城|.+?戲院|.+?戏院)/.exec(name)
  let s = m ? m[1] : name
  const inner = /（(.+?)）/.exec(name)
  if (inner) s += `（${inner[1].replace(/IMAX|杜比巨幕|激光/g, '').slice(0, 6)}）`
  return s.length > 16 ? s.slice(0, 15) + '…' : s
}

export function byMonth(records: MovieRecord[]) {
  const counts = Array(12).fill(0) as number[]
  const spends = Array(12).fill(0) as number[]
  for (const r of records) {
    const m = /^\d{4}\.(\d{2})/.exec(r.date)
    if (m) {
      counts[parseInt(m[1], 10) - 1] += 1
      spends[parseInt(m[1], 10) - 1] += cnySpend(r)
    }
  }
  return counts.map((v, i) => ({ month: `${i + 1}月`, 场次: v, 花费: Math.round(spends[i]) }))
}

/**
 * 同比：选中年份 vs 上一年的「同期」对比。
 * 同期 = 当年已有记录的最大月份，上一年只统计到同一月份，避免年中对比全年不公平。
 * 上一年没有任何记录时返回 null（不显示）。
 */
export function yoyCompare(records: MovieRecord[], year: number) {
  const monthOf = (date: string) => {
    const m = /^\d{4}\.(\d{2})/.exec(date)
    return m ? parseInt(m[1], 10) : null // 月份未知的记录视为落在范围内
  }
  const cur = records.filter(r => viewingYear(r) === year)
  if (cur.length === 0) return null
  let maxMonth = 0
  for (const r of cur) maxMonth = Math.max(maxMonth, monthOf(r.date) ?? 0)
  if (maxMonth === 0) maxMonth = 12 // 月份全部未知时按全年比
  const prevAll = records.filter(r => viewingYear(r) === year - 1)
  if (prevAll.length === 0) return null
  const inRange = (r: MovieRecord) => {
    const m = monthOf(r.date)
    return m === null || m <= maxMonth
  }
  const prev = prevAll.filter(inRange)
  const curR = cur.filter(inRange)
  const sumCny = (list: MovieRecord[]) => list.reduce((s, r) => s + cnySpend(r), 0)
  const spend = Math.round(sumCny(curR))
  const prevSpend = Math.round(sumCny(prev))
  const countDelta = curR.length - prev.length
  const spendDelta = spend - prevSpend
  return {
    maxMonth,
    count: curR.length,
    prevCount: prev.length,
    countDelta,
    countPercent: prev.length > 0 ? Math.round((countDelta / prev.length) * 100) : null,
    spend,
    prevSpend,
    spendDelta,
    spendPercent: prevSpend > 0 ? Math.round((spendDelta / prevSpend) * 100) : null,
  }
}

/** 某一年每天（月-日）的观影场次，用于日历热力图；日期不完整的记录（如 2024.05.?）跳过 */
export function dayCounts(records: MovieRecord[], year: number): Map<string, number> {
  const map = new Map<string, number>()
  for (const r of records) {
    const m = /^(\d{4})\.(\d{2})\.(\d{2})/.exec(r.date)
    if (!m || Number(m[1]) !== year) continue
    const key = `${Number(m[2])}-${Number(m[3])}`
    map.set(key, (map.get(key) ?? 0) + 1)
  }
  return map
}

/** 观影天数与单日最多场次（与 iOS 端 activeDays / busiestDay 口径一致） */
export function activitySummary(counts: Map<string, number>) {
  let busiestDay: { month: number; day: number; count: number } | null = null
  for (const [key, count] of counts.entries()) {
    const [m, d] = key.split('-').map(Number)
    if (
      !busiestDay ||
      count > busiestDay.count ||
      (count === busiestDay.count && (m > busiestDay.month || (m === busiestDay.month && d > busiestDay.day)))
    ) {
      busiestDay = { month: m, day: d, count }
    }
  }
  return { activeDays: counts.size, busiestDay }
}

export function topRewatched(records: MovieRecord[], n = 8) {
  const map = new Map<string, { count: number; latestDate: string }>()
  for (const r of records) {
    const title = r.title.trim()
    if (!title) continue
    const cur = map.get(title)
    if (!cur) {
      map.set(title, { count: 1, latestDate: r.date })
    } else {
      cur.count += 1
      if (r.date > cur.latestDate) cur.latestDate = r.date
    }
  }
  return [...map.entries()]
    .filter(([, v]) => v.count > 1)
    .sort((a, b) => {
      if (b[1].count !== a[1].count) return b[1].count - a[1].count
      if (b[1].latestDate !== a[1].latestDate) return b[1].latestDate.localeCompare(a[1].latestDate)
      return a[0].localeCompare(b[0], 'zh-CN')
    })
    .slice(0, n)
    .map(([name, v]) => ({ name, value: v.count }))
}
