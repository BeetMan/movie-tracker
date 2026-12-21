import { describe, it, expect, beforeEach, vi } from 'vitest'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
})

const match = (id: number) => ({ id, poster: `/p${id}.jpg`, title: `片${id}`, year: 2020 })

/** 缓存 store 是模块级状态：每个用例重新加载模块 */
async function load() {
  vi.resetModules()
  return import('@/lib/tmdb')
}

beforeEach(() => {
  store.clear()
  vi.unstubAllGlobals()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
  })
})

describe('海报缓存迁移', () => {
  it('旧版 v1 缓存迁移为 v2：全部视为自动匹配（updatedAt 0），负缓存保留，v1 不删', async () => {
    const v1 = JSON.stringify({ '甲|2020': match(1), '乙|2021': null, '坏|2022': 'x' })
    store.set('movie-db-posters-v1', v1)
    const t = await load()
    expect(t.getPosterEntries()).toEqual({
      '甲|2020': { match: match(1), updatedAt: 0 },
      '乙|2021': { match: null, updatedAt: 0 },
    })
    expect(t.getPosterCache()).toEqual({ '甲|2020': match(1), '乙|2021': null })
    expect(store.get('movie-db-posters-v1')).toBe(v1)
    expect(JSON.parse(store.get('movie-db-posters-v2')!)['甲|2020'].updatedAt).toBe(0)
  })

  it('已有 v2 时不再读 v1', async () => {
    store.set('movie-db-posters-v1', JSON.stringify({ '甲|2020': match(1) }))
    store.set('movie-db-posters-v2', JSON.stringify({ '乙|2020': { match: match(2), updatedAt: 5 } }))
    const t = await load()
    expect(Object.keys(t.getPosterEntries())).toEqual(['乙|2020'])
  })
})

describe('setPosterMatches', () => {
  it('自动匹配不覆盖已有条目；手动选择记当前时间并覆盖', async () => {
    store.set('movie-db-posters-v2', JSON.stringify({ '甲|2020': { match: match(1), updatedAt: 0 } }))
    const t = await load()
    t.setPosterMatches({ '甲|2020': match(9), '乙|2020': match(2) }, false)
    expect(t.getPosterCache()['甲|2020']?.id).toBe(1)
    expect(t.getPosterEntries()['乙|2020']).toEqual({ match: match(2), updatedAt: 0 })
    t.setPosterMatches({ '甲|2020': null }, true)
    expect(t.getPosterCache()['甲|2020']).toBeNull()
    expect(t.getPosterEntries()['甲|2020'].updatedAt).toBeGreaterThan(0)
  })
})

describe('mergePosterEntries', () => {
  it('时间新的胜；平局时第一个参数胜', async () => {
    const t = await load()
    const a = { x: { match: match(1), updatedAt: 0 }, y: { match: match(1), updatedAt: 0 } }
    const b = { x: { match: match(2), updatedAt: 0 }, y: { match: match(2), updatedAt: 9 }, z: { match: null, updatedAt: 0 } }
    const m = t.mergePosterEntries(a, b)
    expect(m.x.match?.id).toBe(1)
    expect(m.y.match?.id).toBe(2)
    expect(m.z.match).toBeNull()
  })
})

describe('ensurePosters 自动匹配队列', () => {
  it('同一部片只请求一次；跨年重看命中已有条目不请求；没填 Key 不请求', async () => {
    const t = await load()
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [{ id: 7, title: '甲', poster_path: '/a.jpg', release_date: '2020-01-01' }] })))
    vi.stubGlobal('fetch', fetchMock)

    t.ensurePosters([{ title: '甲', year: 2020 }])
    expect(fetchMock).not.toHaveBeenCalled()

    store.set('movie-db-tmdb-key', 'k')
    t.ensurePosters([{ title: '甲', year: 2020 }, { title: '甲', year: 2020 }])
    t.ensurePosters([{ title: '甲', year: 2020 }])
    await vi.waitFor(() => expect(t.isMatchingPosters()).toBe(false))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(t.getPosterEntries()['甲|2020']).toEqual({ match: { id: 7, poster: '/a.jpg', title: '甲', year: 2020 }, updatedAt: 0 })

    t.ensurePosters([{ title: '甲', year: 2023 }])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('旧 Key 返回 401 时用新 Key 重试，不清空匹配队列', async () => {
    const t = await load()
    const onInvalid = vi.fn()
    t.setKeyInvalidHandler(onInvalid)
    const fetchMock = vi.fn(async (url: URL) => url.searchParams.get('api_key') === 'old'
      ? new Response('', { status: 401 })
      : Response.json({ results: [] }))
    vi.stubGlobal('fetch', fetchMock)
    store.set(t.TMDB_KEY_STORAGE, 'old')
    t.ensurePosters(['甲', '乙', '丙', '丁'].map(title => ({ title, year: 2020 })))
    store.set(t.TMDB_KEY_STORAGE, 'new')
    await vi.waitFor(() => expect(t.isMatchingPosters()).toBe(false))
    expect(onInvalid).not.toHaveBeenCalled()
    expect(Object.keys(t.getPosterEntries())).toHaveLength(4)
  })

  it('网络错误不写缓存；Key 无效只提示一次', async () => {
    const t = await load()
    store.set('movie-db-tmdb-key', 'bad')
    const onInvalid = vi.fn()
    t.setKeyInvalidHandler(onInvalid)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })))
    t.ensurePosters([{ title: '甲', year: 2020 }, { title: '乙', year: 2020 }, { title: '丙', year: 2020 }, { title: '丁', year: 2020 }])
    await vi.waitFor(() => expect(t.isMatchingPosters()).toBe(false))
    expect(onInvalid).toHaveBeenCalledTimes(1)
    expect(t.getPosterEntries()).toEqual({})
  })
})
