import { beforeEach, expect, it, vi } from 'vitest'
import { applyPreferences, fullBackup, parseBackup } from './backup'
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

it('完整备份保留影见的附加数据和偏好，排除本机密钥与同步配置', () => {
  const settings = {
    visionMode: 'cloud', visionProvider: 'qwen', visionModels: { qwen: 'test-vl' },
    homeLayout: 'tickets', ignoredCinemaMerges: ['A|B'],
    ticketAliases: { titles: { a: 'A' }, halls: {}, cinemas: {} },
  }
  const payload = {
    schema: 4, records: [], tombstones: [{ id: 'gone', deletedAt: 10 }],
    cinemaCorrections: { '杭州\n影院': { updatedAt: 50 } },
    posters: { 'A|2025': { match: null, updatedAt: 15 } },
  }
  const file = parseBackup({ ...payload, _type: 'yingjian-backup', version: 1, settings })
  store.set('movie-db-qwen-key', 'private-key')
  store.set('movie-db-sync-config', 'private-sync')
  applyPreferences(file.settings!)
  expect(getProvider().id).toBe('qwen')
  expect(getModel()).toBe('test-vl')
  expect(getOcrMode()).toBe('ai')
  const out = fullBackup(payload)
  expect(out).toMatchObject({ ...payload, settings })
  expect(JSON.stringify(out)).not.toContain('private-')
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
