import { describe, it, expect } from 'vitest'
import {
  sanitizeRecord, sanitizeRecords, parseStored, parseSnapshot, snapshotRecords, stampChanges, mergeSnapshots,
  parseSyncPayload, setCinemaCorrection, mergeSyncPayloads, syncPayloadKey, mergeInto, replaceWith, deriveYear, sortRecords, newId, SchemaTooNewError, SCHEMA_VERSION,
} from '@/lib/records'
import type { Snapshot } from '@/lib/records'
import type { MovieRecord } from '@/types/movie'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const rec = (over: Partial<MovieRecord>): MovieRecord => ({
  id: 'r1', title: '片名', date: '2026.01.01', format: '2D', cinema: '', hall: '',
  seat: '', price: null, currency: 'CNY', note: null, special: null, region: '', year: 2026, updatedAt: 0, ...over,
})

describe('sanitizeRecord', () => {
  it('缺失字段补默认值，不留 undefined', () => {
    const r = sanitizeRecord({ title: '沙丘' })!
    expect(r.id).toMatch(UUID_RE)
    expect(r).toEqual({
      id: r.id, title: '沙丘', date: '', format: '', cinema: '', hall: '', seat: '',
      price: null, currency: 'CNY', note: null, special: null, region: '', year: new Date().getFullYear(), updatedAt: 0,
    })
  })
  it('片名缺失或为空白的丢弃', () => {
    expect(sanitizeRecord({ date: '2026.01.01' })).toBeNull()
    expect(sanitizeRecord({ title: '   ' })).toBeNull()
    expect(sanitizeRecord(null)).toBeNull()
    expect(sanitizeRecord('沙丘')).toBeNull()
  })
  it('类型转换：字符串票价、数字座位、日期补零、币种大小写', () => {
    const r = sanitizeRecord({ title: ' 沙丘 ', date: '2024.3.1', price: '45.5', seat: 12, currency: 'hkd' })!
    expect(r.title).toBe('沙丘')
    expect(r.date).toBe('2024.03.01')
    expect(r.price).toBe(45.5)
    expect(r.seat).toBe('12')
    expect(r.currency).toBe('HKD')
    expect(r.year).toBe(2024)
  })
  it('非法票价置空、未知币种回退 CNY', () => {
    const r = sanitizeRecord({ title: 'a', price: 'abc', currency: 'XYZ' })!
    expect(r.price).toBeNull()
    expect(r.currency).toBe('CNY')
  })
  it('空字符串备注 / 特效厅归一为 null', () => {
    const r = sanitizeRecord({ title: 'a', note: '  ', special: '' })!
    expect(r.note).toBeNull()
    expect(r.special).toBeNull()
  })
  it('保留文件里的字符串 id、年份与修改时间', () => {
    const r = sanitizeRecord({ id: 'abc', title: 'a', date: '2024.01.01', year: 2023, updatedAt: 1700000000000 })!
    expect(r.id).toBe('abc')
    expect(r.year).toBe(2023)
    expect(r.updatedAt).toBe(1700000000000)
  })
  it('旧版数字 id 不沿用（多设备会撞号），重新生成 UUID', () => {
    const r = sanitizeRecord({ id: 42, title: 'a' })!
    expect(r.id).toMatch(UUID_RE)
  })
  it('非法修改时间记为 0', () => {
    expect(sanitizeRecord({ title: 'a', updatedAt: -5 })!.updatedAt).toBe(0)
    expect(sanitizeRecord({ title: 'a', updatedAt: 'x' })!.updatedAt).toBe(0)
  })
})

describe('sanitizeRecords', () => {
  it('不是数组时抛错', () => {
    expect(() => sanitizeRecords({ title: 'a' })).toThrow()
  })
  it('统计丢弃条数', () => {
    const { records, dropped } = sanitizeRecords([{ title: 'a' }, {}, null, { title: 'b' }])
    expect(records.map(r => r.title)).toEqual(['a', 'b'])
    expect(dropped).toBe(2)
  })
  it('重复 / 缺失的 id 重新生成，不互相冲突', () => {
    const { records } = sanitizeRecords([{ id: 'x', title: 'a' }, { id: 'x', title: 'b' }, { title: 'c' }, { id: 3, title: 'd' }])
    const ids = records.map(r => r.id)
    expect(ids[0]).toBe('x')
    expect(new Set(ids).size).toBe(4)
  })
})

describe('parseStored', () => {
  it('没存过返回 null（回退内置数据）', () => {
    expect(parseStored(null)).toBeNull()
  })
  it('空记录是合法状态，不回退内置数据', () => {
    expect(parseStored('[]')!.records).toEqual([])
    expect(parseStored('{"schema":2,"records":[],"tombstones":[]}')!.records).toEqual([])
  })
  it('损坏的 JSON 返回 null', () => {
    expect(parseStored('{oops')).toBeNull()
    expect(parseStored('{"a":1}')).toBeNull()
  })
  it('版本过新返回 null（不让旧客户端误读后覆盖）', () => {
    expect(parseStored('{"schema":99,"records":[]}')).toBeNull()
  })
  it('顺带清洗脏数据', () => {
    expect(parseStored('[{"title":"a"},{"x":1}]')!.records.map(r => r.title)).toEqual(['a'])
  })
})

describe('parseSnapshot（v1 → v2 迁移）', () => {
  it('旧版纯数组：数字 id 换成 UUID，修改时间为 0，无删除标记', () => {
    const s = parseSnapshot([{ id: 1, title: 'a' }, { id: 2, title: 'b' }])
    expect(s.schema).toBe(SCHEMA_VERSION)
    expect(s.records.every(r => UUID_RE.test(r.id) && r.updatedAt === 0)).toBe(true)
    expect(s.tombstones).toEqual([])
  })
  it('v2 快照原样保留 id 与删除标记；删除标记与在世记录同 id 的丢弃', () => {
    const s = parseSnapshot({
      schema: 2,
      records: [{ id: 'a', title: 'A', updatedAt: 5 }],
      tombstones: [{ id: 'b', deletedAt: 9 }, { id: 'a', deletedAt: 3 }, { id: 'b', deletedAt: 7 }, { deletedAt: 1 }],
    })
    expect(s.records.map(r => r.id)).toEqual(['a'])
    expect(s.tombstones).toEqual([{ id: 'b', deletedAt: 9 }])
  })
  it('版本过新抛 SchemaTooNewError', () => {
    expect(() => parseSnapshot({ schema: 6, records: [] })).toThrow(SchemaTooNewError)
  })
  it('不是快照抛错', () => {
    expect(() => parseSnapshot({ records: [] })).toThrow()
    expect(() => parseSnapshot('x')).toThrow()
  })
})

describe('snapshotRecords', () => {
  it('取出快照里的原始记录', () => {
    expect(snapshotRecords({ schema: 2, records: [{ title: 'a' }] })).toEqual([{ title: 'a' }])
  })
  it('纯数组不是快照', () => {
    expect(() => snapshotRecords([])).toThrow()
  })
})

describe('newId', () => {
  it('生成不重复的 UUID v4', () => {
    const ids = Array.from({ length: 50 }, newId)
    expect(ids.every(id => UUID_RE.test(id))).toBe(true)
    expect(new Set(ids).size).toBe(50)
  })
})

const snap = (records: MovieRecord[], tombstones: Snapshot['tombstones'] = []): Snapshot =>
  ({ schema: SCHEMA_VERSION, records, tombstones })

describe('stampChanges', () => {
  const a = rec({ id: 'a', updatedAt: 1 })
  const b = rec({ id: 'b', updatedAt: 1 })
  const prev = snap([a, b])

  it('未变的记录保持原对象与时间', () => {
    const next = stampChanges(prev, [a, { ...b, title: '改' }], 100)
    expect(next.records[0]).toBe(a)
    expect(next.records[1]).toMatchObject({ id: 'b', title: '改', updatedAt: 100 })
  })
  it('新增记录打上时间', () => {
    expect(stampChanges(prev, [a, b, rec({ id: 'c' })], 100).records[2].updatedAt).toBe(100)
  })
  it('删除的记录写入删除标记', () => {
    const next = stampChanges(prev, [a], 100)
    expect(next.records).toEqual([a])
    expect(next.tombstones).toEqual([{ id: 'b', deletedAt: 100 }])
  })
  it('撤销删除：去掉删除标记，时间晚于删除时间', () => {
    const deleted = stampChanges(prev, [a], 100)
    const back = stampChanges(deleted, [a, b], 200)
    expect(back.tombstones).toEqual([])
    expect(back.records[1].updatedAt).toBe(200)
  })
})

describe('mergeSnapshots', () => {
  it('同一记录取修改时间新的版本', () => {
    const m = mergeSnapshots(snap([rec({ id: 'a', title: '旧', updatedAt: 1 })]), snap([rec({ id: 'a', title: '新', updatedAt: 2 })]))
    expect(m.records.map(r => r.title)).toEqual(['新'])
  })
  it('两边各自新增的都保留', () => {
    const m = mergeSnapshots(snap([rec({ id: 'a' })]), snap([rec({ id: 'b' })]))
    expect(m.records.map(r => r.id).sort()).toEqual(['a', 'b'])
  })
  it('删除传播：删除时间不早于修改时间则删除', () => {
    const m = mergeSnapshots(snap([rec({ id: 'a', updatedAt: 5 })]), snap([], [{ id: 'a', deletedAt: 5 }]))
    expect(m.records).toEqual([])
    expect(m.tombstones).toEqual([{ id: 'a', deletedAt: 5 }])
  })
  it('删除后另一端又改过（修改更晚）则保留，删除标记作废', () => {
    const m = mergeSnapshots(snap([rec({ id: 'a', updatedAt: 9 })]), snap([], [{ id: 'a', deletedAt: 5 }]))
    expect(m.records.map(r => r.id)).toEqual(['a'])
    expect(m.tombstones).toEqual([])
  })
  it('满足交换律：两端合并结果一致（时间相同也一致）', () => {
    const x = snap([rec({ id: 'a', title: '甲', updatedAt: 3 }), rec({ id: 'b', updatedAt: 1 })], [{ id: 'c', deletedAt: 4 }])
    const y = snap([rec({ id: 'a', title: '乙', updatedAt: 3 }), rec({ id: 'c', updatedAt: 2 })], [{ id: 'b', deletedAt: 1 }])
    const sortById = (s: Snapshot) => ({ ...s, records: [...s.records].sort((p, q) => p.id.localeCompare(q.id)), tombstones: [...s.tombstones].sort((p, q) => p.id.localeCompare(q.id)) })
    expect(sortById(mergeSnapshots(x, y))).toEqual(sortById(mergeSnapshots(y, x)))
  })
})

describe('mergeInto', () => {
  const existing = [rec({ id: 'e5', title: '沙丘', date: '2024.03.01', cinema: '万达', seat: '5排1座', region: '北京' })]

  it('片名+日期+影院+座位相同视为重复', () => {
    const { merged, added, skipped } = mergeInto(existing, [rec({ title: '沙丘', date: '2024.03.01', cinema: '万达', seat: '5排1座' })])
    expect([added, skipped]).toEqual([0, 1])
    expect(merged).toHaveLength(1)
  })
  it('任一方座位为空也视为重复', () => {
    expect(mergeInto(existing, [rec({ title: '沙丘', date: '2024.03.01', cinema: '万达', seat: '' })]).skipped).toBe(1)
  })
  it('座位不同（同场两张票分开录）视为新记录', () => {
    expect(mergeInto(existing, [rec({ title: '沙丘', date: '2024.03.01', cinema: '万达', seat: '5排2座' })]).added).toBe(1)
  })
  it('新记录保留文件里的 id，地区按影院学习补全', () => {
    const { merged } = mergeInto(existing, [rec({ id: 'n1', title: '奥本海默', cinema: '万达', region: '' })])
    expect(merged[1].id).toBe('n1')
    expect(merged[1].region).toBe('北京')
  })
  it('与现有记录撞 id 时重新生成', () => {
    const { merged } = mergeInto(existing, [rec({ id: 'e5', title: '奥本海默' })])
    expect(merged[1].id).not.toBe('e5')
    expect(merged[1].id).toMatch(UUID_RE)
  })
  it('文件内部的重复也只加一次', () => {
    const r = rec({ title: '新片', cinema: '万达', seat: '1排1座' })
    expect(mergeInto(existing, [r, { ...r }]).added).toBe(1)
  })
  it('不修改传入的原数组', () => {
    const copy = [...existing]
    mergeInto(existing, [rec({ title: '新片' })])
    expect(existing).toEqual(copy)
  })
})

describe('replaceWith', () => {
  it('保留文件里的 id，缺地区的按文件内数据学习', () => {
    const out = replaceWith([
      rec({ id: 'x', cinema: 'A', region: '上海' }),
      rec({ id: 'y', cinema: 'A', region: '' }),
    ])
    expect(out.map(r => r.id)).toEqual(['x', 'y'])
    expect(out[1].region).toBe('上海')
  })
})

describe('deriveYear', () => {
  it('取日期前四位', () => {
    expect(deriveYear('2019.05.?')).toBe(2019)
  })
})

describe('sortRecords', () => {
  const list = [
    rec({ id: '1', title: 'B', date: '2024.01.02', price: 100, currency: 'HKD' }), // ≈ ¥92
    rec({ id: '2', title: 'A', date: '2024.01.03', price: 50, currency: 'CNY' }),
    rec({ id: '3', title: 'C', date: '2024.01.01', price: null }),
    rec({ id: '4', title: 'D', date: '2024.01.04', price: 15, currency: 'USD' }), // ≈ ¥106
  ]
  const ids = (l: MovieRecord[]) => l.map(r => r.id)

  it('票价跨币种按近似人民币排序', () => {
    expect(ids(sortRecords(list, 'price', true))).toEqual(['4', '1', '2', '3'])
    expect(ids(sortRecords(list, 'price', false))).toEqual(['2', '1', '4', '3'])
  })
  it('无票价无论升降序都排最后', () => {
    expect(sortRecords(list, 'price', true).at(-1)!.id).toBe('3')
    expect(sortRecords(list, 'price', false).at(-1)!.id).toBe('3')
  })
  it('日期与片名排序', () => {
    expect(ids(sortRecords(list, 'date', true))).toEqual(['4', '2', '1', '3'])
    expect(ids(sortRecords(list, 'title', false))).toEqual(['2', '1', '3', '4'])
  })
  it('不修改原数组', () => {
    const before = ids(list)
    sortRecords(list, 'price', true)
    expect(ids(list)).toEqual(before)
  })
})

it('API Key 同步使用 schema 5，合并遵循时间戳优先、同时间非空与远端优先', () => {
  const remote = parseSyncPayload({
    schema: 5,
    records: [],
    tombstones: [],
    apiKeys: { tmdb: { value: 'remote-tmdb', updatedAt: 0 } },
  })
  expect(remote.schema).toBe(5)
  const local = parseSyncPayload({
    schema: 5,
    records: [],
    tombstones: [],
    apiKeys: { tmdb: { value: 'local-tmdb', updatedAt: 0 }, omdb: { value: 'local-omdb', updatedAt: 0 } },
  })
  const merged = mergeSyncPayloads(remote, local)
  expect(merged.schema).toBe(5)
  expect(merged.apiKeys).toEqual({
    tmdb: { value: 'remote-tmdb', updatedAt: 0 },
    omdb: { value: 'local-omdb', updatedAt: 0 },
  })
  expect(syncPayloadKey(merged)).not.toBe(syncPayloadKey(remote))

  // 同时间：非空胜空串
  const emptyTie = parseSyncPayload({ schema: 5, records: [], apiKeys: { tmdb: { value: '', updatedAt: 0 } } })
  expect(mergeSyncPayloads(emptyTie, local).apiKeys?.tmdb?.value).toBe('local-tmdb')

  // 更新时间戳更大的清空操作必须传播
  const cleared = parseSyncPayload({ schema: 5, records: [], apiKeys: { tmdb: { value: '', updatedAt: 500 } } })
  expect(mergeSyncPayloads(remote, cleared).apiKeys?.tmdb).toEqual({ value: '', updatedAt: 500 })
})

it('影院校正随本地编辑保存，清除后不会被旧快照恢复', () => {
  const key = '深圳\n万达影城'
  const location = { name: '万达影城', address: '深圳', latitude: 22.5, longitude: 114 }
  const original = parseSyncPayload(setCinemaCorrection({ schema: 3, records: [], tombstones: [] }, key, location, 10))
  expect(original.schema).toBe(4)
  const edited = stampChanges(original, [rec({})], 12)
  expect(parseStored(JSON.stringify(edited))?.cinemaCorrections?.[key].location).toEqual(location)
  const reset = parseSyncPayload(setCinemaCorrection(original, key, undefined, 20))
  expect(syncPayloadKey(reset)).not.toEqual(syncPayloadKey(original))
  for (const merged of [mergeSyncPayloads(reset, original), mergeSyncPayloads(original, reset)]) {
    expect(merged.schema).toBe(4)
    expect(merged.cinemaCorrections?.[key]).toEqual({ updatedAt: 20 })
  }
})
