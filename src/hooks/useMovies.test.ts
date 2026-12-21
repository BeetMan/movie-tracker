import { describe, it, expect, beforeEach, vi } from 'vitest'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
})

const { loadSnapshot, readStoredRecords, updateApiKeySnapshot, userSnapshot, STORAGE_KEY, LEGACY_STORAGE_KEY } = await import('@/hooks/useMovies')

const { apiKeyChanges, importSettings, readApiKeySettings } = await import('@/lib/settings')
const { applyPreferences } = await import('@/lib/backup')
const { saveSyncConfig, SYNC_CONFIG_STORAGE } = await import('@/lib/webdav')
const { TMDB_KEY_STORAGE } = await import('@/lib/tmdb')
const { OMDB_KEY_STORAGE } = await import('@/lib/ratings')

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

describe('TMDB / OMDb 同步槽位', () => {
  const config = { url: 'https://a.example/dav/', username: 'user', password: 'pw', passphrase: 'pass', syncApiKeys: true, autoSync: false }
  const stored = {
    schema: 5, records: [], tombstones: [],
    apiKeys: { tmdb: { value: 'A', updatedAt: 10 }, omdb: { value: '', updatedAt: 20 } },
  }
  beforeEach(() => {
    saveSyncConfig(config)
    store.set(STORAGE_KEY, JSON.stringify(stored))
    store.set(TMDB_KEY_STORAGE, 'A')
  })

  it('演示模式仅同步 Key，清空演示数据后仍保留清除标记', () => {
    store.delete(STORAGE_KEY)
    const demo = loadSnapshot()
    const seeded = updateApiKeySnapshot(demo, { syncApiKeysEnabled: true })
    expect(seeded.records).toBe(demo.records)
    expect(userSnapshot(seeded).records).toEqual([])
    store.delete(TMDB_KEY_STORAGE)
    const cleared = updateApiKeySnapshot(seeded, { tmdb: '' })
    expect(cleared.records).toBe(demo.records)
    expect(userSnapshot(cleared).apiKeys?.tmdb).toEqual({ value: '', updatedAt: expect.any(Number) })
  })

  it('关闭时清掉旧槽位，再启用只用本机非空值做种子', () => {
    const before = readApiKeySettings()
    saveSyncConfig({ ...config, syncApiKeys: false })
    expect(updateApiKeySnapshot(stored, apiKeyChanges(before)).apiKeys).toBeUndefined()
    expect(loadSnapshot().apiKeys).toBeUndefined()
    const disabled = readApiKeySettings()
    store.delete(TMDB_KEY_STORAGE)
    store.set(OMDB_KEY_STORAGE, 'B')
    saveSyncConfig(config)
    expect(updateApiKeySnapshot(stored, apiKeyChanges(disabled)).apiKeys).toEqual({ omdb: { value: 'B', updatedAt: 0 } })
  })

  it.each([{ username: 'another' }, { url: 'https://b.example/dav/' }])('导入设置切换网盘 %o 不沿用原账号的时间戳和清除标记', patch => {
    let db = loadSnapshot()
    const data = { [SYNC_CONFIG_STORAGE]: JSON.stringify({ ...config, ...patch }) }
    importSettings(JSON.stringify({ _type: 'movie-db-settings', data }), changes => { db = updateApiKeySnapshot(db, changes) })
    expect(db.apiKeys).toEqual({ tmdb: { value: 'A', updatedAt: 0 } })
  })

  it('同账号导入设置更新旧槽位，手动清空保留清除时间', () => {
    let db = loadSnapshot()
    const data = { [TMDB_KEY_STORAGE]: ' B ' }
    importSettings(JSON.stringify({ _type: 'movie-db-settings', data }), changes => { db = updateApiKeySnapshot(db, changes) })
    expect(db.apiKeys?.tmdb?.value).toBe('B')
    expect(db.apiKeys?.tmdb?.updatedAt).toBeGreaterThan(10)
    const before = readApiKeySettings()
    store.set(TMDB_KEY_STORAGE, '')
    const cleared = updateApiKeySnapshot(db, apiKeyChanges(before))
    expect(cleared.apiKeys?.tmdb?.value).toBe('')
    expect(cleared.apiKeys?.tmdb?.updatedAt).toBeGreaterThan(10)
  })

  it('完整备份只给实际改变的 Key 更新时间', () => {
    const before = readApiKeySettings()
    applyPreferences({ tmdbKey: ' A ', omdbKey: 'B' })
    const db = updateApiKeySnapshot(stored, apiKeyChanges(before))
    expect(db.apiKeys?.tmdb).toEqual(stored.apiKeys.tmdb)
    expect(db.apiKeys?.omdb?.value).toBe('B')
    expect(db.apiKeys?.omdb?.updatedAt).toBeGreaterThan(20)
  })
})
