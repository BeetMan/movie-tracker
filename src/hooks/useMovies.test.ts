import { describe, it, expect, beforeEach, vi } from 'vitest'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
})

const { loadSnapshot, readStoredRecords, STORAGE_KEY, LEGACY_STORAGE_KEY } = await import('@/hooks/useMovies')

beforeEach(() => store.clear())

describe('loadSnapshot', () => {
  it('什么都没存：演示数据，id 为 demo-n，不写存储', () => {
    const s = loadSnapshot()
    expect(s.records.length).toBeGreaterThan(0)
    expect(s.records[0].id).toBe('demo-1')
    expect(store.has(STORAGE_KEY)).toBe(false)
  })
  it('只有 v1：迁移到 v2，换 UUID，v1 原样保留', () => {
    const v1 = JSON.stringify([{ id: 1, title: 'A', date: '2024.1.5' }, { id: 2, title: 'B' }])
    store.set(LEGACY_STORAGE_KEY, v1)
    const s = loadSnapshot()
    expect(s.records.map(r => r.title)).toEqual(['A', 'B'])
    expect(s.records[0].id).not.toBe('1')
    expect(s.records[0].date).toBe('2024.01.05')
    expect(store.get(LEGACY_STORAGE_KEY)).toBe(v1)
    const v2 = JSON.parse(store.get(STORAGE_KEY)!)
    expect(v2.schema).toBe(3)
    expect(v2.records.map((r: { id: string }) => r.id)).toEqual(s.records.map(r => r.id))
  })
  it('迁移只发生一次：再次加载 id 不变', () => {
    store.set(LEGACY_STORAGE_KEY, JSON.stringify([{ id: 1, title: 'A' }]))
    const first = loadSnapshot().records[0].id
    expect(loadSnapshot().records[0].id).toBe(first)
  })
  it('v2 已存在时忽略 v1（旧版页面后写的 v1 不会覆盖）', () => {
    store.set(STORAGE_KEY, JSON.stringify({ schema: 2, records: [{ id: 'x', title: '新' }], tombstones: [] }))
    store.set(LEGACY_STORAGE_KEY, JSON.stringify([{ id: 1, title: '旧' }]))
    expect(loadSnapshot().records.map(r => r.title)).toEqual(['新'])
  })
  it('v2 版本过新：不覆盖存储，回退演示数据', () => {
    const raw = JSON.stringify({ schema: 9, records: [] })
    store.set(STORAGE_KEY, raw)
    expect(loadSnapshot().records[0].id).toBe('demo-1')
    expect(store.get(STORAGE_KEY)).toBe(raw)
  })
})

describe('readStoredRecords（紧急导出）', () => {
  it('优先读 v2，没有再读 v1', () => {
    store.set(LEGACY_STORAGE_KEY, JSON.stringify([{ id: 1, title: '旧' }]))
    expect(readStoredRecords()!.map(r => r.title)).toEqual(['旧'])
    store.set(STORAGE_KEY, JSON.stringify({ schema: 2, records: [{ id: 'x', title: '新' }] }))
    expect(readStoredRecords()!.map(r => r.title)).toEqual(['新'])
  })
})
