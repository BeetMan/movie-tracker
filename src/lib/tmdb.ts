/**
 * TMDB 影片匹配：按片名+年份搜索海报，结果缓存进 localStorage 并随数据同步到其他设备。
 * Key 由用户自行申请（themoviedb.org 免费），仅存本地，浏览器直连 api.tmdb.org。
 */

export const TMDB_KEY_STORAGE = 'movie-db-tmdb-key'
/** 旧版缓存：片名|年份 → 匹配结果，无时间戳。只读不删，首次加载时迁移到 v2 */
export const LEGACY_POSTER_CACHE_STORAGE = 'movie-db-posters-v1'
/** 当前缓存：每条带修改时间，参与多设备同步 */
export const POSTER_CACHE_STORAGE = 'movie-db-posters-v2'

export interface PosterMatch {
  id: number
  /** TMDB poster_path（/ 开头），null 表示该片无海报 */
  poster: string | null
  /** TMDB 上的片名（可能与本地记录略有出入） */
  title: string
  /** 上映年份 */
  year: number | null
}

/** key → 匹配结果；值为 null 表示「搜过但没搜到 / 用户清除了匹配」 */
export type PosterCache = Record<string, PosterMatch | null>

/**
 * 同步用的带时间戳条目。updatedAt = 0 表示自动匹配（含旧缓存迁移来的），
 * > 0 表示用户手动换过或清除过——手动选择永远压过任何设备上的自动匹配。
 */
export interface PosterEntry {
  match: PosterMatch | null
  updatedAt: number
}
export type PosterEntries = Record<string, PosterEntry>

export function cacheKey(title: string, year: number): string {
  return `${title}|${year}`
}

export function getTmdbKey(): string {
  return localStorage.getItem(TMDB_KEY_STORAGE) ?? ''
}

function sanitizeMatch(v: unknown): PosterMatch | null | undefined {
  if (v === null) return null
  if (typeof v !== 'object' || v === undefined) return undefined
  const o = v as Record<string, unknown>
  if (typeof o.id !== 'number' || typeof o.title !== 'string') return undefined
  return {
    id: o.id,
    poster: typeof o.poster === 'string' ? o.poster : null,
    title: o.title,
    year: typeof o.year === 'number' ? o.year : null,
  }
}

/** 清洗条目表（本地存储 / 远端同步文件共用），丢弃格式不对的条目 */
export function sanitizePosterEntries(raw: unknown): PosterEntries {
  const out: PosterEntries = {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'object' || v === null) continue
    const e = v as Record<string, unknown>
    const match = sanitizeMatch(e.match)
    if (match === undefined) continue
    const t = typeof e.updatedAt === 'number' && Number.isFinite(e.updatedAt) && e.updatedAt > 0 ? e.updatedAt : 0
    out[k] = { match, updatedAt: t }
  }
  return out
}

/** 旧版无时间戳缓存 → 条目表（全部视为自动匹配，updatedAt = 0） */
export function migrateLegacyCache(raw: unknown): PosterEntries {
  const out: PosterEntries = {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const match = sanitizeMatch(v)
    if (match !== undefined) out[k] = { match, updatedAt: 0 }
  }
  return out
}

/**
 * 合并两份条目表：修改时间新的胜；时间相同时有匹配的优先，两者都有时 a 胜。
 * 调用方约定 a 是更权威的一方（同步时 a = 远端）：各设备的自动匹配都是 0，
 * 先同步上去的设备的结果就成为基准，后来的设备不会用自己的自动结果覆盖它。
 */
export function mergePosterEntries(a: PosterEntries, b: PosterEntries): PosterEntries {
  const out: PosterEntries = { ...b }
  for (const [k, e] of Object.entries(a)) {
    const cur = out[k]
    if (!cur || e.updatedAt > cur.updatedAt || (e.updatedAt === cur.updatedAt && (e.match !== null || cur.match === null))) out[k] = e
  }
  return out
}

/** 条目表指纹：判断有无未同步的改动。自动条目的空结果被补齐时，时间仍为 0 */
export function posterEntriesKey(e: PosterEntries): string {
  return Object.keys(e).sort().map(k => `${k}@${e[k].updatedAt}${e[k].match === null ? '?' : ''}`).join(',')
}

function loadPosterEntries(): PosterEntries {
  try {
    const raw = localStorage.getItem(POSTER_CACHE_STORAGE)
    if (raw !== null) return sanitizePosterEntries(JSON.parse(raw))
    const legacy = localStorage.getItem(LEGACY_POSTER_CACHE_STORAGE)
    if (legacy !== null) {
      const migrated = migrateLegacyCache(JSON.parse(legacy))
      try { localStorage.setItem(POSTER_CACHE_STORAGE, JSON.stringify(migrated)) } catch { /* 下次再迁移 */ }
      return migrated
    }
  } catch {
    /* ignore */
  }
  return {}
}

// —— 共享缓存 store：内存快照 + 订阅，供海报墙、记录表、统计、同步共同使用（useSyncExternalStore） ——
let entries: PosterEntries | null = null
let view: PosterCache | null = null
const listeners = new Set<() => void>()

function toView(e: PosterEntries): PosterCache {
  const out: PosterCache = {}
  for (const k in e) out[k] = e[k].match
  return out
}

/** 带时间戳的条目表（同步用） */
export function getPosterEntries(): PosterEntries {
  if (!entries) entries = loadPosterEntries()
  return entries
}

/** 当前缓存快照：key → 匹配结果（惰性从 localStorage 加载，之后以内存为准） */
export function getPosterCache(): PosterCache {
  if (!view) view = toView(getPosterEntries())
  return view
}

export function subscribePosters(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 整体替换条目表（同步应用合并结果、导入设置时用） */
export function replacePosterEntries(next: PosterEntries) {
  entries = next
  view = null
  try {
    localStorage.setItem(POSTER_CACHE_STORAGE, JSON.stringify(next))
  } catch {
    /* 超出容量时放弃持久化，内存中的结果仍可用 */
  }
  listeners.forEach(fn => fn())
}

/**
 * 写入匹配结果。manual = true 表示用户手动换海报 / 清除匹配，记当前时间；
 * 自动匹配记 0，且不覆盖已有条目（别的设备同步来的或用户手动选的）。
 */
export function setPosterMatches(patch: PosterCache, manual: boolean) {
  const cur = getPosterEntries()
  const next = { ...cur }
  const now = Date.now()
  let changed = false
  for (const [k, match] of Object.entries(patch)) {
    if (!manual && k in cur) continue
    next[k] = { match, updatedAt: manual ? now : 0 }
    changed = true
  }
  if (changed) replacePosterEntries(next)
}

/** 重新从 localStorage 读取（导入设置后刷新内存） */
export function reloadPosterEntries() {
  replacePosterEntries(loadPosterEntries())
}

/**
 * 查一条记录的海报：先按 片名|年份 精确查，跨年重看的片再退化为按片名找任意年份。
 * undefined = 尚未匹配过，null = 匹配过但没搜到。
 */
export function findPoster(cache: PosterCache, title: string, year: number): PosterMatch | null | undefined {
  const direct = cache[cacheKey(title, year)]
  if (direct !== undefined) return direct
  const prefix = `${title}|`
  for (const k in cache) {
    if (k.startsWith(prefix)) return cache[k]
  }
  return undefined
}

export function posterUrl(path: string | null, size: 'w92' | 'w154' | 'w185' | 'w342' | 'w500' = 'w342'): string | null {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null
}

interface TmdbResult {
  id: number
  title?: string
  poster_path?: string | null
  release_date?: string
}

/** 搜索候选（最多 8 条），用于自动匹配和手动换海报 */
export async function searchMovie(title: string, year: number | null, key: string): Promise<PosterMatch[]> {
  const url = new URL('https://api.tmdb.org/3/search/movie')
  url.searchParams.set('api_key', key)
  url.searchParams.set('query', title)
  if (year) url.searchParams.set('year', String(year))
  url.searchParams.set('language', 'zh-CN')
  const res = await fetch(url)
  if (res.status === 401) throw new Error('TMDB_KEY_INVALID')
  if (!res.ok) throw new Error(`TMDB 请求失败（HTTP ${res.status}）`)
  const data = (await res.json()) as { results?: TmdbResult[] }
  return (data.results ?? []).slice(0, 8).map(r => ({
    id: r.id,
    poster: r.poster_path ?? null,
    title: r.title ?? title,
    year: r.release_date ? parseInt(r.release_date.slice(0, 4), 10) : null,
  }))
}

/** 自动匹配策略：取第一条有海报的候选；都没有海报则取第一条 */
export function pickBest(candidates: PosterMatch[]): PosterMatch | null {
  if (candidates.length === 0) return null
  return candidates.find(c => c.poster) ?? candidates[0]
}

// —— 自动匹配队列：海报墙、全部记录页共用，同一部片不会重复请求 ——

const CONCURRENCY = 3
/** 已排队或请求中的 key */
const pending = new Set<string>()
const queue: { key: string; title: string; year: number }[] = []
let running = 0
let keyInvalidNotified = false
const fetchListeners = new Set<() => void>()
let onKeyInvalid: (() => void) | null = null

/** 有无正在进行的自动匹配（给界面显示进度） */
export function isMatchingPosters(): boolean {
  return pending.size > 0
}

export function subscribeMatching(fn: () => void): () => void {
  fetchListeners.add(fn)
  return () => fetchListeners.delete(fn)
}

/** Key 无效时的提示（每次填新 Key 之前只提示一次）；由界面层注入以免这里依赖 toast */
export function setKeyInvalidHandler(fn: () => void) {
  onKeyInvalid = fn
}

function notifyMatching() {
  fetchListeners.forEach(fn => fn())
}

function pump() {
  while (running < CONCURRENCY && queue.length > 0) {
    const job = queue.shift()!
    const apiKey = getTmdbKey()
    if (!apiKey) {
      pending.delete(job.key)
      continue
    }
    running += 1
    searchMovie(job.title, job.year, apiKey)
      .then(cands => {
        setPosterMatches({ [job.key]: pickBest(cands) }, false)
      })
      .catch(e => {
        // 网络等错误不写缓存，下次进页面重试；Key 无效时清空队列，免得每条都报一次
        if (e instanceof Error && e.message === 'TMDB_KEY_INVALID' && apiKey === getTmdbKey()) {
          for (const j of queue) pending.delete(j.key)
          queue.length = 0
          if (!keyInvalidNotified) {
            keyInvalidNotified = true
            onKeyInvalid?.()
          }
        }
      })
      .finally(() => {
        running -= 1
        pending.delete(job.key)
        if (apiKey !== getTmdbKey()) ensurePosters([job])
        pump()
        notifyMatching()
      })
  }
  notifyMatching()
}

/**
 * 为缺海报的影片排队自动匹配。已有条目（含按片名跨年命中的）、已在队列里的都跳过；
 * 没填 TMDB Key 时什么都不做。
 */
export function ensurePosters(films: { title: string; year: number }[]) {
  const apiKey = getTmdbKey()
  if (!apiKey) return
  if (apiKey !== lastKey) {
    lastKey = apiKey
    keyInvalidNotified = false
  }
  const cache = getPosterCache()
  let added = false
  for (const f of films) {
    const key = cacheKey(f.title, f.year)
    if (pending.has(key) || findPoster(cache, f.title, f.year) !== undefined) continue
    pending.add(key)
    queue.push({ key, title: f.title, year: f.year })
    added = true
  }
  if (added) pump()
}
let lastKey = ''
