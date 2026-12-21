/**
 * 设置备份：把识别方式、服务方、API Key、模型、主题、海报匹配缓存等
 * localStorage 设置项打包导出为 JSON，换设备/清浏览器后一键恢复。
 * 注意：导出文件包含 API Key 明文，请妥善保管。
 */
import { OMDB_KEY_STORAGE } from './ratings'
import { CUSTOM_BASE_STORAGE, PROVIDERS, PROVIDER_STORAGE } from '@/lib/vision'
import { OCR_MODE_STORAGE } from '@/lib/ocr'
import {
  TMDB_KEY_STORAGE, POSTER_CACHE_STORAGE, LEGACY_POSTER_CACHE_STORAGE,
  getPosterEntries, mergePosterEntries, migrateLegacyCache, reloadPosterEntries, replacePosterEntries,
} from '@/lib/tmdb'
import { THEME_STORAGE } from '@/hooks/useTheme'
import { loadSyncConfig, SYNC_CONFIG_STORAGE } from '@/lib/webdav'
import { downloadFile, todayStamp } from '@/lib/download'

const SETTINGS_TYPE = 'movie-db-settings'

/** 允许导出/导入的白名单 key（观影记录本身走「导出 JSON」，不在这里） */
const SETTINGS_KEYS = [
  OCR_MODE_STORAGE,
  PROVIDER_STORAGE,
  CUSTOM_BASE_STORAGE,
  OMDB_KEY_STORAGE,
  TMDB_KEY_STORAGE,
  THEME_STORAGE,
  POSTER_CACHE_STORAGE,
  LEGACY_POSTER_CACHE_STORAGE,
  SYNC_CONFIG_STORAGE,
  ...PROVIDERS.flatMap(p => [p.keyStorage, p.modelStorage]),
]

export interface ApiKeyChanges {
  tmdb?: string
  omdb?: string
  syncApiKeysEnabled?: boolean
  accountChanged?: boolean
  autoSyncEnabled?: boolean
}

export function readApiKeySettings() {
  return {
    tmdb: (localStorage.getItem(TMDB_KEY_STORAGE) ?? '').trim(),
    omdb: (localStorage.getItem(OMDB_KEY_STORAGE) ?? '').trim(),
    config: loadSyncConfig(),
  }
}

/** 保存设置和两种备份导入都按实际写入前后的本机值判断变更。 */
export function apiKeyChanges(before: ReturnType<typeof readApiKeySettings>): ApiKeyChanges {
  const { tmdb, omdb, config } = readApiKeySettings()
  const prev = before.config
  return {
    tmdb: tmdb === before.tmdb ? undefined : tmdb,
    omdb: omdb === before.omdb ? undefined : omdb,
    syncApiKeysEnabled: !!prev?.syncApiKeys === !!config?.syncApiKeys ? undefined : !!config?.syncApiKeys,
    accountChanged: prev?.url !== config?.url || prev?.username !== config?.username,
    autoSyncEnabled: !prev?.autoSync && !!config?.autoSync,
  }
}

export function exportSettings() {
  const data: Record<string, string> = {}
  for (const k of SETTINGS_KEYS) {
    if (k === LEGACY_POSTER_CACHE_STORAGE) continue // 只导出当前格式；旧 key 只为兼容导入老备份
    const v = localStorage.getItem(k)
    if (v !== null) data[k] = v
  }
  const payload = {
    _type: SETTINGS_TYPE,
    version: 1,
    exportedAt: new Date().toISOString(),
    data,
  }
  const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' })
  downloadFile(blob, `观影数据库_设置_${todayStamp()}.json`)
}

/** 导入设置备份，返回写入的设置项数量；格式不合法时抛错 */
export function importSettings(raw: string, onApiKeysSaved?: (changes: ApiKeyChanges) => void): number {
  const parsed = JSON.parse(raw) as { _type?: string; data?: unknown }
  if (parsed._type !== SETTINGS_TYPE || typeof parsed.data !== 'object' || parsed.data === null) {
    throw new Error('格式不正确')
  }
  const before = readApiKeySettings()
  let count = 0
  const data = parsed.data as Record<string, unknown>
  for (const [k, v] of Object.entries(data)) {
    // 旧版海报缓存不直接覆盖存储：下面合并进当前缓存
    if (!SETTINGS_KEYS.includes(k) || typeof v !== 'string' || k === LEGACY_POSTER_CACHE_STORAGE) continue
    localStorage.setItem(k, v)
    count += 1
  }
  // 海报缓存有内存快照，需刷新让当前页面立刻生效
  if (typeof data[POSTER_CACHE_STORAGE] === 'string') {
    reloadPosterEntries()
  } else if (typeof data[LEGACY_POSTER_CACHE_STORAGE] === 'string') {
    // 旧版设置备份：条目视为自动匹配，已有的（含手动选择）优先
    try {
      replacePosterEntries(mergePosterEntries(getPosterEntries(), migrateLegacyCache(JSON.parse(data[LEGACY_POSTER_CACHE_STORAGE] as string))))
      count += 1
    } catch { /* ignore */ }
  }
  if (count === 0) throw new Error('文件里没有可导入的设置项')
  onApiKeysSaved?.(apiKeyChanges(before))
  return count
}
