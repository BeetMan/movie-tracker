import { beforeEach, expect, it, vi } from 'vitest'
import { applyPreferences, backupKeyNames, fullBackup, parseBackup } from './backup'
import { getModel, getProvider, CUSTOM_BASE_STORAGE } from './vision'
import { getOcrMode } from './ocr'
import { userSnapshot, loadSnapshot } from '@/hooks/useMovies'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  })
})

it('完整备份保留影见的附加数据、偏好与 TMDB / OMDb Key，排除云端 AI 密钥与同步配置', () => {
  const settings = {
    visionMode: 'cloud', visionProvider: 'qwen', visionModels: { qwen: 'test-vl' },
    homeLayout: 'tickets', ignoredCinemaMerges: ['A|B'],
    ticketAliases: { titles: { a: 'A' }, halls: {}, cinemas: {} },
    tmdbKey: 'tmdb-backup-key',
    omdbKey: 'omdb-backup-key',
  }
  const payload = {
    schema: 5, records: [], tombstones: [{ id: 'gone', deletedAt: 10 }],
    cinemaCorrections: { '杭州\n影院': { updatedAt: 50 } },
    posters: { 'A|2025': { match: null, updatedAt: 15 } },
    apiKeys: { tmdb: { value: 'top-level-key', updatedAt: 99 } },
  }
  const file = parseBackup({ ...payload, _type: 'yingjian-backup', version: 1, settings })
  store.set('movie-db-qwen-key', 'private-key')
  store.set('movie-db-sync-config', 'private-sync')
  applyPreferences(file.settings!)
  expect(getProvider().id).toBe('qwen')
  expect(getModel()).toBe('test-vl')
  expect(getOcrMode()).toBe('ai')
  expect(store.get('movie-db-tmdb-key')).toBe('tmdb-backup-key')
  expect(store.get('movie-db-omdb-key')).toBe('omdb-backup-key')
  const out = fullBackup(payload)
  expect(out.schema).toBe(4)
  expect('apiKeys' in out).toBe(false)
  expect(out).toMatchObject({
    tombstones: payload.tombstones,
    cinemaCorrections: payload.cinemaCorrections,
    posters: payload.posters,
    settings,
  })
  expect(JSON.stringify(out)).not.toContain('private-')
  expect(JSON.stringify(out)).not.toContain('top-level-key')
})

it('完整备份与导入提示只包含本机已填写的 Key，不会复用远端槽位', () => {
  const out = fullBackup({
    schema: 5, records: [], posters: {}, tombstones: [],
    apiKeys: { tmdb: { value: 'remote-only', updatedAt: 42 } },
  })
  expect(out.schema).toBe(3)
  expect(JSON.stringify(out)).not.toContain('remote-only')
  expect(backupKeyNames(out.settings)).toEqual([])

  store.set('movie-db-tmdb-key', 'local')
  const incoming = { tmdbKey: '   ', omdbKey: ' omdb ' }
  expect(backupKeyNames(incoming)).toEqual(['OMDb'])
  applyPreferences(incoming)
  expect(store.get('movie-db-tmdb-key')).toBe('local')
  expect(store.get('movie-db-omdb-key')).toBe('omdb')
})

it('导入偏好不会将原有自定义密钥转给另一个网关', () => {
  store.set('movie-db-custom-key', 'private')
  store.set(CUSTOM_BASE_STORAGE, 'https://old.example/v1')
  expect(applyPreferences({ visionCustomBaseURL: 'https://new.example/v1' }).keepGateway).toBe(true)
  expect(store.get(CUSTOM_BASE_STORAGE)).toBe('https://old.example/v1')
})

it('旧存档中的未改动演示场次和演示删除标记不进入同步，保留真实场次', () => {
  const demo = loadSnapshot()
  const own = { ...demo.records[0], id: 'mine' }
  const clean = userSnapshot({ ...demo, records: [...demo.records, own], tombstones: [{ id: 'demo-2', deletedAt: 10 }] })
  expect(clean.records).toEqual([own])
  expect(clean.tombstones).toEqual([])
})
