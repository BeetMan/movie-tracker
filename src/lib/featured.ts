import type { MovieRecord } from '@/types/movie'

function dayOfYear(date: string) {
  const [, month, day] = date.split('.').map(Number)
  return (Date.UTC(2024, month - 1, day) - Date.UTC(2024, 0, 1)) / 86400000
}

function shuffle(records: MovieRecord[]) {
  for (let i = records.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const item = records[i]
    records[i] = records[j]
    records[j] = item
  }
  return records
}

/** 输入按观影日期倒序，日期采用本地 YYYY.MM.DD。 */
export function featured(records: MovieRecord[], today: string) {
  const slides: { record: MovieRecord; label: string }[] = []
  const used = new Set<string>()
  function add(record: MovieRecord, label: string) {
    if (slides.length === 5 || used.has(record.id)) return
    used.add(record.id)
    slides.push({ record, label })
  }

  const upcoming = records.filter(r => /^\d{4}\.\d{2}\.\d{2}$/.test(r.date) && r.date >= today).reverse()
  let next = true
  for (const r of upcoming) {
    if (r.date === today) add(r, '今日场次')
    else {
      add(r, next ? '下一场' : '待看')
      next = false
    }
  }
  if (slides.length === 5) return slides

  const watched = records.filter(r => !used.has(r.id))
  const past = watched.filter(r => r.year < Number(today.slice(0, 4)))
  const sameDay = past.filter(r => r.date.slice(5) === today.slice(5))
  if (sameDay.length) {
    for (const r of sameDay.slice(0, 2)) add(r, '历史上的今天')
  } else {
    const todayIndex = dayOfYear(today)
    const nearby = past.map(record => {
      const delta = Math.abs(dayOfYear(record.date) - todayIndex)
      return { record, days: Math.min(delta, 366 - delta) }
    }).filter(r => r.days <= 3).sort((a, b) => a.days - b.days)
    if (nearby.length) add(nearby[0].record, '往年这周')
    else {
      const month = shuffle(past.filter(r => r.date.slice(5, 7) === today.slice(5, 7)))
      if (month.length) add(month[0], '往年本月')
    }
  }

  const notes = shuffle(watched.slice(5).filter(r => !used.has(r.id) && r.note?.trim()))
  if (notes.length) add(notes[0], '观影随笔')
  const pool = [...shuffle(watched.slice(6)), ...shuffle(watched.slice(0, 6))]
  const years = new Set<number>()
  for (const r of pool) {
    if (years.has(r.year) || used.has(r.id)) continue
    years.add(r.year)
    add(r, '随机回顾')
  }
  for (const r of pool) add(r, '随机回顾')
  return slides
}
