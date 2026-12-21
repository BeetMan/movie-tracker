import { parseSyncPayload, payloadSchema, snapshotRecords, type SyncPayload } from './records'
import { getOcrMode, OCR_MODE_STORAGE } from './ocr'
import { OMDB_KEY_STORAGE } from './ratings'
import { TMDB_KEY_STORAGE } from './tmdb'
import { CUSTOM_BASE_STORAGE, getProvider, normalizeBaseUrl, PROVIDERS, PROVIDER_STORAGE } from './vision'
import { setThemePref, THEME_STORAGE } from '@/hooks/useTheme'
import { downloadFile, todayStamp } from './download'

const EXTRA_SETTINGS = 'movie-db-yingjian-preferences'
type Aliases = Record<'titles' | 'cinemas' | 'halls', Record<string, string>>
interface NativePreferences {
  homeLayout?: string
  ignoredCinemaMerges?: string[]
  ignoredTitleFixes?: string[]
  ignoredMatchReviews?: string[]
  ticketAliases?: Aliases
}

interface Preferences extends NativePreferences {
  appearance?: string
  visionMode?: string
  visionProvider?: string
  visionCustomBaseURL?: string
  visionModels?: Record<string, string>
  tmdbKey?: string
  omdbKey?: string
}

export interface Backup extends SyncPayload {
  settings?: Preferences
  dropped: number
  full: boolean
}

export function parseBackup(raw: unknown): Backup {
  const rows = Array.isArray(raw) ? raw : snapshotRecords(raw)
  const data = parseSyncPayload(raw)
  const obj = raw as { _type?: string; version?: number; settings?: Preferences }
  const full = obj._type === 'yingjian-backup'
  if (full && obj.version !== 1) throw new Error('不支持的备份版本')
  if (!data.records.length && (!full || rows.length)) throw new Error('没有可导入的记录')
  return { ...data, settings: full ? obj.settings : undefined, dropped: rows.length - data.records.length, full }
}

function nativePreferences(): NativePreferences {
  return JSON.parse(localStorage.getItem(EXTRA_SETTINGS) ?? '{}')
}

export function backupKeyNames(settings?: Preferences): string[] {
  const names: string[] = []
  if (typeof settings?.tmdbKey === 'string' && settings.tmdbKey.trim()) names.push('TMDB')
  if (typeof settings?.omdbKey === 'string' && settings.omdbKey.trim()) names.push('OMDb')
  return names
}

export function fullBackup(payload: SyncPayload) {
  const visionModels: Record<string, string> = {}
  for (const p of PROVIDERS) {
    const model = localStorage.getItem(p.modelStorage)
    if (model) visionModels[p.id] = model
  }
  const tmdbKey = (localStorage.getItem(TMDB_KEY_STORAGE) ?? '').trim()
  const omdbKey = (localStorage.getItem(OMDB_KEY_STORAGE) ?? '').trim()
  const settings: Preferences = {
    ...nativePreferences(),
    appearance: localStorage.getItem(THEME_STORAGE) ?? 'system',
    visionMode: getOcrMode() === 'ai' ? 'cloud' : 'local',
    visionProvider: getProvider().id,
    visionCustomBaseURL: normalizeBaseUrl(localStorage.getItem(CUSTOM_BASE_STORAGE) ?? ''),
    visionModels,
    ...(tmdbKey ? { tmdbKey } : {}),
    ...(omdbKey ? { omdbKey } : {}),
  }
  const { records, tombstones, posters, cinemaCorrections } = payload
  return {
    _type: 'yingjian-backup', version: 1, exportedAt: new Date().toISOString(),
    schema: payloadSchema(cinemaCorrections), records, tombstones, posters, cinemaCorrections, settings,
  }
}

export function downloadBackup(payload: SyncPayload) {
  const blob = new Blob([JSON.stringify(fullBackup(payload), null, 1)], { type: 'application/json' })
  downloadFile(blob, `影见_完整备份_${todayStamp()}.json`)
}

export function applyPreferences(s: Preferences) {
  if (s.appearance === 'dark' || s.appearance === 'light' || s.appearance === 'system') setThemePref(s.appearance)
  if (s.visionMode === 'cloud' || s.visionMode === 'local') {
    localStorage.setItem(OCR_MODE_STORAGE, s.visionMode === 'cloud' ? 'ai' : 'local')
  }
  for (const p of PROVIDERS) {
    if (s.visionProvider === p.id) localStorage.setItem(PROVIDER_STORAGE, p.id)
    const model = s.visionModels?.[p.id]
    if (typeof model === 'string') localStorage.setItem(p.modelStorage, model.trim())
  }
  const url = normalizeBaseUrl(s.visionCustomBaseURL ?? '')
  const customKey = PROVIDERS.find(p => p.id === 'custom')!.keyStorage
  // 已保存的网关密钥只发给原地址。
  const keepGateway = !!url && !!localStorage.getItem(customKey) && url !== normalizeBaseUrl(localStorage.getItem(CUSTOM_BASE_STORAGE) ?? '')
  if (url && !keepGateway) localStorage.setItem(CUSTOM_BASE_STORAGE, url)

  const extra = nativePreferences()
  if (s.homeLayout === 'wall' || s.homeLayout === 'tickets') extra.homeLayout = s.homeLayout
  for (const k of ['ignoredCinemaMerges', 'ignoredTitleFixes', 'ignoredMatchReviews'] as const) {
    if (Array.isArray(s[k])) extra[k] = [...new Set([...(extra[k] ?? []), ...s[k]])]
  }
  if (s.ticketAliases) {
    const aliases = extra.ticketAliases ?? { titles: {}, cinemas: {}, halls: {} }
    for (const k of ['titles', 'cinemas', 'halls'] as const) aliases[k] = { ...aliases[k], ...s.ticketAliases[k] }
    extra.ticketAliases = aliases
  }
  if (typeof s.tmdbKey === 'string' && s.tmdbKey.trim()) {
    localStorage.setItem(TMDB_KEY_STORAGE, s.tmdbKey.trim())
  }
  if (typeof s.omdbKey === 'string' && s.omdbKey.trim()) {
    localStorage.setItem(OMDB_KEY_STORAGE, s.omdbKey.trim())
  }
  localStorage.setItem(EXTRA_SETTINGS, JSON.stringify(extra))
  return { keepGateway }
}
