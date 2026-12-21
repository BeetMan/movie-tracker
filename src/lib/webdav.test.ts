import { describe, it, expect, beforeEach, vi } from 'vitest'
import { syncNow, probeSyncEnabled, loadSyncConfig, saveSyncConfig, checkSyncConfig, SyncError, type SyncConfig } from '@/lib/webdav'
import { decryptText, encryptText, utf8ToB64, b64ToUtf8, SyncDecryptError } from '@/lib/syncCrypto'
import type { Snapshot, SyncPayload } from '@/lib/records'
import type { PosterEntries } from '@/lib/tmdb'
import type { MovieRecord } from '@/types/movie'

vi.stubGlobal('window', { location: { href: 'http://localhost:3000/' } })
const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
})

const rec = (over: Partial<MovieRecord>): MovieRecord => ({
  id: 'r1', title: '片名', date: '2026.01.01', format: '2D', cinema: '', hall: '',
  seat: '', price: null, currency: 'CNY', note: null, special: null, region: '', year: 2026, updatedAt: 0, ...over,
})

const config: SyncConfig = {
  url: 'https://dav.example.com/dav/',
  username: 'user',
  password: 'pass',
  passphrase: '口令',
  autoSync: false,
}

/** 内存版「WebDAV 服务器 + 代理」：文件存 files，auth 不对返回 401 */
function fakeDavServer(opts: { failAuth?: boolean } = {}) {
  const files = new Map<string, string>()
  const calls: Array<{ method: string; url: string }> = []
  const fetchMock = vi.fn(async (_url: unknown, init?: { body?: string }) => {
    const req = JSON.parse(String(init?.body)) as { url: string; method: string; auth: string; body?: string }
    calls.push({ method: req.method, url: req.url })
    let status = 200
    let body = ''
    if (opts.failAuth || req.auth !== 'Basic ' + utf8ToB64('user:pass')) {
      status = 401
    } else if (req.method === 'MKCOL') {
      status = 201
    } else if (req.method === 'GET') {
      const f = files.get(req.url)
      if (f === undefined) status = 404
      else body = utf8ToB64(f)
    } else if (req.method === 'PUT') {
      files.set(req.url, b64ToUtf8(req.body!))
      status = 201
    }
    return new Response(JSON.stringify({ status, body, etag: '"v1"' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { files, calls, fetchMock }
}

const snap = (records: MovieRecord[], tombstones: Snapshot['tombstones'] = [], posters: PosterEntries = {}): SyncPayload =>
  ({ schema: 3, records, tombstones, posters })
const FILE_URL = 'https://dav.example.com/dav/movie-tracker/snapshot.json.enc'
const match = (id: number) => ({ id, poster: `/p${id}.jpg`, title: `片${id}`, year: 2020 })

beforeEach(() => store.clear())

describe('syncNow', () => {
  it('网页版上传新场次时保留移动端的手动位置和清除记录', async () => {
    const { files } = fakeDavServer()
    const cinemaCorrections = {
      '深圳\n万象影城': { updatedAt: 10, location: { name: '万象影城', address: '深圳市', latitude: 22.5, longitude: 114 } },
      '广州\n万达影城': { updatedAt: 20 },
    }
    const remote = { ...snap([]), schema: 4, cinemaCorrections }
    files.set(FILE_URL, await encryptText(JSON.stringify(remote), '口令'))
    await syncNow(config, snap([rec({ id: 'a', updatedAt: 30 })]))
    const uploaded = JSON.parse(await decryptText(files.get(FILE_URL)!, '口令')) as SyncPayload
    expect(uploaded.schema).toBe(4)
    expect(uploaded.cinemaCorrections).toEqual(cinemaCorrections)
    expect(uploaded.records[0].id).toBe('a')
  })


  it('首次同步（远端 404）：直接上传本地快照，文件已加密', async () => {
    const { files } = fakeDavServer()
    const local = snap([rec({ id: 'a', updatedAt: 100 })])
    const merged = await syncNow(config, local)
    expect(merged.records.map(r => r.id)).toEqual(['a'])
    const file = [...files.values()][0]
    expect(file).toBeDefined()
    expect(file).not.toContain('片名') // 密文
    const plain = JSON.parse(await decryptText(file, '口令')) as Snapshot
    expect(plain.records[0].id).toBe('a')
  })

  it.each([{ passphrase: '新口令' }, { username: 'another' }, { syncApiKeys: false }])('下载期间更改同步设置 %o，取消上传本机 Key', async patch => {
    const { calls, files } = fakeDavServer()
    const local = { ...snap([]), schema: 5, apiKeys: { tmdb: { value: 'local', updatedAt: 1 } } }
    const initial = { ...config, syncApiKeys: true }
    saveSyncConfig(initial)
    const pending = syncNow(initial, local, undefined, () => checkSyncConfig(initial))
    saveSyncConfig({ ...initial, ...patch })
    await expect(pending).rejects.toThrow('同步设置已更改')
    expect(calls.map(c => c.method)).toEqual(['MKCOL', 'GET'])
    expect(files.size).toBe(0)
  })

  it('远端有数据：合并后两端记录都在，合并结果上传', async () => {
    const { files } = fakeDavServer()
    // 预置远端：记录 b
    const remoteSnap = snap([rec({ id: 'b', title: '远端片', updatedAt: 200 })])
    const url = 'https://dav.example.com/dav/movie-tracker/snapshot.json.enc'
    files.set(url, await encryptText(JSON.stringify(remoteSnap), '口令'))
    const local = snap([rec({ id: 'a', title: '本地片', updatedAt: 100 })])
    const merged = await syncNow(config, local)
    expect(merged.records.map(r => r.id).sort()).toEqual(['a', 'b'])
    // 上传的也是合并结果
    const uploaded = JSON.parse(await decryptText(files.get(url)!, '口令')) as Snapshot
    expect(uploaded.records.map(r => r.id).sort()).toEqual(['a', 'b'])
  })

  it('删除传播：远端删了的记录合并后不复活', async () => {
    const { files } = fakeDavServer()
    const url = 'https://dav.example.com/dav/movie-tracker/snapshot.json.enc'
    const remoteSnap = snap([], [{ id: 'a', deletedAt: 300 }])
    files.set(url, await encryptText(JSON.stringify(remoteSnap), '口令'))
    const local = snap([rec({ id: 'a', updatedAt: 100 })])
    const merged = await syncNow(config, local)
    expect(merged.records).toEqual([])
    expect(merged.tombstones).toEqual([{ id: 'a', deletedAt: 300 }])
  })

  it('海报随同步上传与合并：两端的匹配都保留', async () => {
    const { files } = fakeDavServer()
    files.set(FILE_URL, await encryptText(JSON.stringify(snap([], [], { 'B|2020': { match: match(2), updatedAt: 0 } })), '口令'))
    const merged = await syncNow(config, snap([], [], { 'A|2020': { match: match(1), updatedAt: 0 } }))
    expect(Object.keys(merged.posters).sort()).toEqual(['A|2020', 'B|2020'])
    const uploaded = JSON.parse(await decryptText(files.get(FILE_URL)!, '口令')) as SyncPayload
    expect(Object.keys(uploaded.posters).sort()).toEqual(['A|2020', 'B|2020'])
  })

  it('自动匹配平局（都为 0）时以远端为基准，不被后同步的设备覆盖', async () => {
    const { files } = fakeDavServer()
    files.set(FILE_URL, await encryptText(JSON.stringify(snap([], [], { 'A|2020': { match: match(1), updatedAt: 0 } })), '口令'))
    const merged = await syncNow(config, snap([], [], { 'A|2020': { match: match(9), updatedAt: 0 } }))
    expect(merged.posters['A|2020'].match?.id).toBe(1)
  })

  it('手动换的海报压过远端的自动匹配；清除匹配（null）也能同步出去', async () => {
    const { files } = fakeDavServer()
    files.set(FILE_URL, await encryptText(JSON.stringify(snap([], [], {
      'A|2020': { match: match(1), updatedAt: 0 },
      'B|2020': { match: match(2), updatedAt: 0 },
    })), '口令'))
    const merged = await syncNow(config, snap([], [], {
      'A|2020': { match: match(9), updatedAt: 500 },
      'B|2020': { match: null, updatedAt: 600 },
    }))
    expect(merged.posters['A|2020'].match?.id).toBe(9)
    expect(merged.posters['B|2020'].match).toBeNull()
  })

  it('远端是 schema 2（无海报）：照常合并，上传结果带上本地海报', async () => {
    const { files } = fakeDavServer()
    files.set(FILE_URL, await encryptText(JSON.stringify({ schema: 2, records: [rec({ id: 'b', updatedAt: 1 })], tombstones: [] }), '口令'))
    const merged = await syncNow(config, snap([], [], { 'A|2020': { match: match(1), updatedAt: 0 } }))
    expect(merged.schema).toBe(3)
    expect(merged.records.map(r => r.id)).toEqual(['b'])
    expect(Object.keys(merged.posters)).toEqual(['A|2020'])
  })

  it('远端版本比本程序新：中止且不覆盖', async () => {
    const { files } = fakeDavServer()
    const original = await encryptText(JSON.stringify({ schema: 99, records: [], tombstones: [] }), '口令')
    files.set(FILE_URL, original)
    await expect(syncNow(config, snap([]))).rejects.toThrow(/更新版本/)
    expect(files.get(FILE_URL)).toBe(original)
  })

  it('口令错误：抛 SyncDecryptError，不覆盖远端文件', async () => {
    const { files } = fakeDavServer()
    const url = 'https://dav.example.com/dav/movie-tracker/snapshot.json.enc'
    const original = await encryptText(JSON.stringify(snap([rec({ id: 'b' })])), '正确口令')
    files.set(url, original)
    await expect(syncNow(config, snap([]))).rejects.toBeInstanceOf(SyncDecryptError)
    expect(files.get(url)).toBe(original)
  })

  it('认证失败：抛 SyncError 且提示账号密码', async () => {
    fakeDavServer({ failAuth: true })
    await expect(syncNow(config, snap([]))).rejects.toBeInstanceOf(SyncError)
    await expect(syncNow(config, snap([]))).rejects.toThrow(/账号或应用密码/)
  })

  it('用户名密码含中文时 Basic auth 编码正确', async () => {
    const { calls } = fakeDavServer()
    const cnConfig = { ...config, username: '用户', password: '密码€' }
    // 让服务器认中文凭证：伪造 fetch 直接校验
    vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init?: { body?: string }) => {
      const req = JSON.parse(String(init?.body)) as { method: string; auth: string; url: string; body?: string }
      calls.push({ method: req.method, url: req.url })
      expect(b64ToUtf8(req.auth.replace('Basic ', ''))).toBe('用户:密码€')
      return new Response(JSON.stringify({ status: req.method === 'GET' ? 404 : 201, body: '' }), {
        headers: { 'content-type': 'application/json' },
      })
    }))
    await syncNow(cnConfig, snap([]))
  })

  it('WebDAV 地址不带尾斜杠也能正确拼接', async () => {
    const { calls } = fakeDavServer()
    await syncNow({ ...config, url: 'https://dav.example.com/dav' }, snap([]))
    expect(calls.every(c => c.url.startsWith('https://dav.example.com/dav/movie-tracker'))).toBe(true)
  })
})

describe('probeSyncEnabled', () => {
  it('代理返回 enabled:true 才算可用', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"enabled":true}', { headers: { 'content-type': 'application/json' } })))
    expect(await probeSyncEnabled()).toBe(true)
  })
  it('SPA 回退的 HTML（静态托管无代理）不算可用', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })))
    expect(await probeSyncEnabled()).toBe(false)
  })
  it('404 / 网络异常不算可用', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 404 })))
    expect(await probeSyncEnabled()).toBe(false)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network') }))
    expect(await probeSyncEnabled()).toBe(false)
  })
})

describe('loadSyncConfig', () => {
  it('字段不齐返回 null', () => {
    expect(loadSyncConfig()).toBeNull()
    store.set('movie-db-sync-config', JSON.stringify({ url: 'https://x' }))
    expect(loadSyncConfig()).toBeNull()
  })
  it('字段齐全返回完整配置（syncApiKeys 默认关闭）', () => {
    store.set('movie-db-sync-config', JSON.stringify({
      url: 'https://x', username: 'u', password: 'p', passphrase: 'ph', autoSync: true,
    }))
    expect(loadSyncConfig()?.autoSync).toBe(true)
    expect(loadSyncConfig()?.syncApiKeys).toBe(false)
  })
})

it('关闭 Key 同步时不传 apiKeys，仍原样保留远端已同步的 Key', async () => {
  const { files } = fakeDavServer()
  const apiKeys = { tmdb: { value: 'remote-tmdb', updatedAt: 123 } }
  const remote = { ...snap([]), schema: 5, apiKeys }
  files.set(FILE_URL, await encryptText(JSON.stringify(remote), '口令'))
  const merged = await syncNow(config, snap([rec({ id: 'a', updatedAt: 30 })]))
  expect(merged.schema).toBe(5)
  expect(merged.apiKeys).toEqual(apiKeys)
  const uploaded = JSON.parse(await decryptText(files.get(FILE_URL)!, '口令')) as SyncPayload
  expect(uploaded.schema).toBe(5)
  expect(uploaded.apiKeys).toEqual(apiKeys)
})

const nutstoreUrl = 'https://dav.jianguoyun.com/dav/'

it.each([
  { url: config.url, syncApiKeys: false, tags: ['"v1"', '"v2"'] },
  { url: nutstoreUrl, syncApiKeys: false, tags: ['v1', 'v2'] },
  { url: nutstoreUrl, syncApiKeys: true, tags: ['V1._~+/=-', 'V2._~+/=-'] },
])('首次创建和更新遇到 412 后按新版本重新合并（$url，Key 同步 $syncApiKeys）', async ({ url, syncApiKeys, tags }) => {
  const versions = [snap([rec({ id: 'first' })]), snap([rec({ id: 'latest' })])]
  const conditions: (string | undefined)[] = []
  let uploaded: SyncPayload | undefined
  const local = snap([rec({ id: 'mine' })])
  const apiKeys = syncApiKeys ? { tmdb: { value: 'local-key', updatedAt: 0 } } : undefined
  await syncNow({ ...config, url, syncApiKeys }, apiKeys ? { ...local, schema: 5, apiKeys } : local, {
    async request({ method, condition, bodyText }) {
      if (method === 'GET') {
        const n = conditions.length
        if (!n) return { status: 404, bodyText: '' }
        return { status: 200, etag: ` \t${tags[n - 1]}\t `, bodyText: await encryptText(JSON.stringify(versions[n - 1]), '口令') }
      }
      if (method === 'PUT') {
        conditions.push(condition)
        if (conditions.length < 3) return { status: 412, bodyText: '' }
        uploaded = JSON.parse(await decryptText(bodyText!, '口令'))
      }
      return { status: 201, bodyText: '' }
    },
  })
  expect(conditions).toEqual(['*', ...tags])
  expect(uploaded?.apiKeys).toEqual(apiKeys)
  expect(uploaded?.records.map(r => r.id).sort()).toEqual(['latest', 'mine'])
})

it('网盘缺少可用 ETag 时允许只读，拒绝覆盖', async () => {
  const bodyText = await encryptText(JSON.stringify(snap([])), '口令')
  for (const [url, etag] of [
    [config.url, undefined], [config.url, 'W/"v1"'], [config.url, 'v1'],
    ['https://dav.jianguoyun.com.example.org/dav/', 'v1'],
    [config.url, '"v1", "v2"'], [nutstoreUrl, '"v1", "v2"'],
    [nutstoreUrl, undefined], [nutstoreUrl, '*'], [nutstoreUrl, 'W/"v1"'],
    [nutstoreUrl, 'W/v1'], [nutstoreUrl, 'w/v1'], [nutstoreUrl, 'v1,v2'], [nutstoreUrl, 'v 1'],
  ] as const) {
    const request = vi.fn(async () => ({ status: 200, etag, bodyText }))
    await syncNow({ ...config, url }, snap([]), { request })
    await expect(syncNow({ ...config, url }, snap([rec({})]), { request })).rejects.toThrow('ETag')
    expect(request).toHaveBeenCalledTimes(4)
  }
})

it('同为自动匹配时，用有效海报补齐远端空结果', async () => {
  const { files } = fakeDavServer()
  files.set(FILE_URL, await encryptText(JSON.stringify(snap([], [], { x: { match: null, updatedAt: 0 } })), '口令'))
  await syncNow(config, snap([], [], { x: { match: match(1), updatedAt: 0 } }))
  expect(JSON.parse(await decryptText(files.get(FILE_URL)!, '口令')).posters.x.match.id).toBe(1)
})

it('持续冲突三次后明确报错，不退回无条件写入', async () => {
  let puts = 0
  await expect(syncNow(config, snap([]), {
    async request({ method, condition }) {
      if (method === 'PUT') {
        expect(condition).toBe('*')
        puts++
        return { status: 412, bodyText: '' }
      }
      return { status: method === 'GET' ? 404 : 201, bodyText: '' }
    },
  })).rejects.toThrow('重新同步')
  expect(puts).toBe(3)
})
