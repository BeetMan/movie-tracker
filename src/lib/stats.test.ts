import { featured } from './featured'
import { viewingCities } from './viewingMap'
import { describe, it, expect } from 'vitest'
import { byMonth, byYear, byFormat, overallStats, spendByCurrency, yoyCompare, dayCounts, activitySummary, topRewatched, topCinemas } from '@/lib/stats'
import type { MovieRecord } from '@/types/movie'

const rec = (over: Partial<MovieRecord>): MovieRecord => ({
  id: '1', title: '片名', date: '2026.01.01', format: '2D', cinema: '万达影城',
  hall: '', seat: '', price: null, note: null, special: null, region: '', year: 2026, updatedAt: 0, ...over,
})

describe('byMonth', () => {
  it('按月计数，花费只计人民币', () => {
    const list = [
      rec({ date: '2026.03.05', price: 40 }),
      rec({ id: '2', date: '2026.03.20', price: 50 }),
      rec({ id: '3', date: '2026.08.01', price: 60, currency: 'HKD' }), // 港币不进花费
    ]
    const m = byMonth(list)
    expect(m[2]).toEqual({ month: '3月', 场次: 2, 花费: 90 })
    expect(m[7]).toEqual({ month: '8月', 场次: 1, 花费: 0 })
  })
})

describe('byYear', () => {
  it('按年计数并升序排列', () => {
    const list = [rec({ year: 2025, date: '2025.01.01' }), rec({ id: '2', year: 2024, date: '2024.06.01' })]
    expect(byYear(list).map(y => y.year)).toEqual(['2024', '2025'])
  })
})

describe('spendByCurrency', () => {
  it('分币种汇总与均价', () => {
    const list = [
      rec({ price: 40 }), rec({ id: '2', price: 60 }),
      rec({ id: '3', price: 90, currency: 'HKD' }),
      rec({ id: '4', price: null }), // 无票价不参与
    ]
    const s = spendByCurrency(list)
    expect(s).toHaveLength(2)
    expect(s[0]).toMatchObject({ currency: 'CNY', spend: 100, count: 2, avg: 50 })
    expect(s[1]).toMatchObject({ currency: 'HKD', spend: 90, count: 1 })
  })
  it('全部无票价返回空', () => {
    expect(spendByCurrency([rec({})])).toEqual([])
  })
  it('按折算人民币金额降序排列', () => {
    const list = [
      rec({ price: 500, currency: 'CNY' }),
      rec({ id: '2', price: 1000, currency: 'JPY' }), // ~¥47
      rec({ id: '3', price: 100, currency: 'USD' }),  // ~¥710
    ]
    expect(spendByCurrency(list).map(s => s.currency)).toEqual(['USD', 'CNY', 'JPY'])
  })
})

describe('overallStats / byFormat / activitySummary', () => {
  it('排除未知影院和空白片名并统计城市数', () => {
    const list = [
      rec({ id: '1', title: '沙丘2', cinema: '万达影城', region: '北京' }),
      rec({ id: '2', title: ' ', cinema: '?', region: '北京' }),
      rec({ id: '3', title: '沙丘2', cinema: '？', region: '上海' }),
    ]
    expect(overallStats(list)).toEqual({ total: 3, films: 1, cinemas: 1, regions: 1 })
  })
  it('制式占比之和为 1，活跃天数与最忙一日准确', () => {
    const list = [
      rec({ id: '1', date: '2026.03.05', format: 'IMAX 2D', special: 'IMAX GT' }),
      rec({ id: '2', date: '2026.03.05', format: '2D' }),
    ]
    const fmts = byFormat(list)
    expect(fmts.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1)
    expect(activitySummary(dayCounts(list, 2026))).toEqual({
      activeDays: 1,
      busiestDay: { month: 3, day: 5, count: 2 },
    })
  })
})

describe('yoyCompare（年度同比）', () => {
  const list = [
    // 2025 全年 12 条（每月一条，每条 ¥30）
    ...Array.from({ length: 12 }, (_, i) =>
      rec({ id: String(i + 1), year: 2025, date: `2025.${String(i + 1).padStart(2, '0')}.10`, price: 30 })),
    // 2026 前 3 个月共 5 条
    ...Array.from({ length: 5 }, (_, i) =>
      rec({ id: '100' + i, year: 2026, date: `2026.0${(i % 3) + 1}.10`, price: 50 })),
  ]
  it('按当年最大月份对齐去年同期', () => {
    const yoy = yoyCompare(list, 2026)
    expect(yoy).not.toBeNull()
    expect(yoy!.maxMonth).toBe(3)
    expect(yoy!.count).toBe(5)
    expect(yoy!.prevCount).toBe(3) // 2025 年 1–3 月各一条
    expect(yoy!.spend).toBe(250)
    expect(yoy!.prevSpend).toBe(90)
    expect(yoy!.countDelta).toBe(2)
    expect(yoy!.countPercent).toBe(67)
    expect(yoy!.spendDelta).toBe(160)
    expect(yoy!.spendPercent).toBe(178)
  })
  it('上一年没有记录时返回 null', () => {
    expect(yoyCompare([rec({ year: 2026, date: '2026.01.05' })], 2026)).toBeNull()
  })
})

describe('dayCounts（日历热力图）', () => {
  it('按月-日计数，跳过不完整日期与其他年份', () => {
    const list = [
      rec({ date: '2026.03.05' }),
      rec({ id: '2', date: '2026.03.05' }),
      rec({ id: '3', date: '2026.03.?' }),   // 未知日，跳过
      rec({ id: '4', date: '2025.03.05', year: 2025 }), // 其他年份，跳过
    ]
    const map = dayCounts(list, 2026)
    expect(map.get('3-5')).toBe(2)
    expect(map.size).toBe(1)
  })
})

describe('topRewatched / topCinemas', () => {
  it('只保留二刷以上的影片，按次数降序', () => {
    const list = [
      rec({ title: 'A' }), rec({ id: '2', title: 'A' }), rec({ id: '3', title: 'A' }),
      rec({ id: '4', title: 'B' }), rec({ id: '5', title: 'B' }),
      rec({ id: '6', title: 'C' }),
    ]
    expect(topRewatched(list)).toEqual([{ name: 'A', value: 3 }, { name: 'B', value: 2 }])
  })
  it('影院按场次降序取前 N', () => {
    const list = [
      rec({ cinema: '甲影院' }), rec({ id: '2', cinema: '甲影院' }), rec({ id: '3', cinema: '乙影院' }),
    ]
    expect(topCinemas(list, 1)).toHaveLength(1)
    expect(topCinemas(list, 1)[0]).toMatchObject({ full: '甲影院', value: 2 })
  })
})

it('观影地图按城市区分同名影院，场次按最近日期排列', () => {
  const records = [
    rec({ region: '北京', date: '2024.12.10' }), rec({ region: '广州' }),
    rec({ region: ' 北京 ', date: '2026.01.10' }), rec({ region: '北京', cinema: '百丽宫' }),
    rec({ region: '上海', cinema: '？' }), rec({ region: '' }),
  ]
  const cities = viewingCities(records)
  expect(cities.length).toBe(overallStats(records).regions)
  expect(cities.map(c => [c.name, c.visits])).toEqual([['北京', 3], ['广州', 1]])
  expect(cities[0].cinemas[0].key).toBe('北京\n万达影城')
  expect(cities[0].cinemas[0].records.map(r => r.date)).toEqual(['2026.01.10', '2024.12.10'])
})

describe('首页精选', () => {
  it('优先今日与最近的待看，往年同日的场次只出现一次', () => {
    const list = ['2027.01.01', '2026.12.31', '2026.12.30', '2025.12.30', '2024.12.?']
      .map(date => rec({ date, id: date, year: Number(date.slice(0, 4)) }))
    const items = featured(list, '2026.12.30')
    expect(items.map(s => s.label)).toEqual(['今日场次', '下一场', '待看', '历史上的今天', '随机回顾'])
    expect(items.map(s => s.record.id)).toEqual(['2026.12.30', '2026.12.31', '2027.01.01', '2025.12.30', '2024.12.?'])
  })

  it('跨年取相邻日期，未知日不当作确定的待看场次', () => {
    const list = [rec({ id: 'a', date: '2026.01.?' }), rec({ id: 'b', date: '2025.12.31', year: 2025 })]
    expect(featured(list, '2026.01.01').map(s => s.label)).toEqual(['往年这周', '随机回顾'])
  })
})
