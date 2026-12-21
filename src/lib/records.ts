/**
 * 观影记录的纯数据逻辑：外部数据（导入文件 / localStorage）清洗、合并去重。
 * 不碰 React 与浏览器 API，便于单元测试。
 */
import { mergePosterEntries, posterEntriesKey, sanitizePosterEntries, type PosterEntries } from '@/lib/tmdb'
import type { MovieRecord } from '@/types/movie'
import { CURRENCIES, approxCny, dedupBase, learnRegionMap, normSeat, normalizeDate } from '@/types/movie'

export function deriveYear(date: string): number {
  const m = /^(\d{4})/.exec(date.trim())
  return m ? parseInt(m[1], 10) : new Date().getFullYear()
}

const str = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : ''

const strOrNull = (v: unknown): string | null => str(v) || null

function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim())
    return Number.isFinite(n) ? n : null
  }
  return null
}

/** 生成新记录 id（UUID v4）；非安全上下文（如局域网 http 调试）没有 randomUUID 时自己拼 */
export function newId(): string {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  const b = new Uint8Array(16)
  if (c?.getRandomValues) c.getRandomValues(b)
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/**
 * 外部数据里的 id：只认非空字符串（新格式的 UUID）。
 * 旧版的数字 id 只在单台设备内唯一，多设备同步会撞号，一律视为缺失、重新生成。
 */
function validId(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t && t.length <= 64 ? t : null
}

function timestamp(v: unknown): number {
  const n = num(v)
  return n !== null && n >= 0 ? Math.floor(n) : 0
}

/**
 * 把一条来路不明的数据清洗成合法 MovieRecord；片名为空的返回 null（丢弃）。
 * 缺失字段补默认值，类型不对的尽量转换（如字符串票价、数字座位），保证渲染层不会因脏数据崩溃。
 * 没有合法 id 的生成新 UUID；没有修改时间的记为 0（同步时让位于任何有时间的版本）。
 */
export function sanitizeRecord(raw: unknown): MovieRecord | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const title = str(r.title)
  if (!title) return null
  const date = normalizeDate(str(r.date))
  const currency = str(r.currency).toUpperCase()
  const year = num(r.year)
  return {
    id: validId(r.id) ?? newId(),
    title,
    date,
    format: str(r.format),
    cinema: str(r.cinema),
    hall: str(r.hall),
    seat: str(r.seat),
    price: num(r.price),
    currency: (CURRENCIES as readonly string[]).includes(currency) ? currency : 'CNY',
    note: strOrNull(r.note),
    special: strOrNull(r.special),
    region: str(r.region),
    year: year !== null && Number.isInteger(year) ? year : deriveYear(date),
    updatedAt: timestamp(r.updatedAt),
  }
}

/**
 * 清洗一整个数组：丢弃无效条目，重复的 id 重新生成。
 * 不是数组时抛错。
 */
export function sanitizeRecords(raw: unknown): { records: MovieRecord[]; dropped: number } {
  if (!Array.isArray(raw)) throw new Error('NOT_ARRAY')
  const records: MovieRecord[] = []
  const used = new Set<string>()
  let dropped = 0
  for (const item of raw) {
    const r = sanitizeRecord(item)
    if (!r) { dropped += 1; continue }
    if (used.has(r.id)) r.id = newId()
    used.add(r.id)
    records.push(r)
  }
  return { records, dropped }
}

/** 删除标记：记录被删除后保留 id 与删除时间，同步时用来把删除传播到其他设备 */
export interface Tombstone {
  id: string
  deletedAt: number
}

export interface CinemaCorrection {
  updatedAt: number
  location?: { name: string; address: string; latitude: number; longitude: number }
}
export type CinemaCorrections = Record<string, CinemaCorrection>

export interface SyncedApiKey {
  value: string
  updatedAt: number
}
export interface SyncedApiKeys {
  tmdb?: SyncedApiKey
  omdb?: SyncedApiKey
}

/**
 * 数据快照：本地存储（movie-db-v2）与同步文件共用的格式。
 * 手动导出的 JSON 备份仍是纯记录数组，保证旧版本也能导入。
 */
export interface Snapshot {
  cinemaCorrections?: CinemaCorrections
  apiKeys?: SyncedApiKeys
  schema: number
  records: MovieRecord[]
  tombstones: Tombstone[]
}

/** 不含影院校正与 API Key 时沿用 schema 3；含影院校正用 schema 4；含 API Key 用 schema 5 */
export const SCHEMA_VERSION = 3
const LOCATION_SCHEMA = 4
const API_KEYS_SCHEMA = 5

function normalizeApiKeys(apiKeys?: SyncedApiKeys): SyncedApiKeys | undefined {
  if (!apiKeys) return undefined
  const out: SyncedApiKeys = {}
  if (apiKeys.tmdb) out.tmdb = apiKeys.tmdb
  if (apiKeys.omdb) out.omdb = apiKeys.omdb
  return out.tmdb || out.omdb ? out : undefined
}

export function payloadSchema(entries?: CinemaCorrections, apiKeys?: SyncedApiKeys): number {
  if (normalizeApiKeys(apiKeys)) return API_KEYS_SCHEMA
  if (entries && Object.keys(entries).length) return LOCATION_SCHEMA
  return SCHEMA_VERSION
}

function metaFields(entries?: CinemaCorrections, apiKeys?: SyncedApiKeys) {
  const keys = normalizeApiKeys(apiKeys)
  const hasLocations = !!(entries && Object.keys(entries).length)
  return {
    schema: payloadSchema(entries, keys),
    ...(hasLocations ? { cinemaCorrections: entries } : {}),
    ...(keys ? { apiKeys: keys } : {}),
  }
}

export function withApiKeys(snapshot: Snapshot, apiKeys?: SyncedApiKeys): Snapshot {
  const { cinemaCorrections, ...rest } = snapshot
  delete rest.apiKeys
  return { ...rest, ...metaFields(cinemaCorrections, apiKeys) }
}

export function setCinemaCorrection(snapshot: Snapshot, key: string, location: CinemaCorrection['location'], updatedAt: number): Snapshot {
  const entry = location ? { location, updatedAt } : { updatedAt }
  const corrections = { ...snapshot.cinemaCorrections, [key]: entry }
  return { ...snapshot, ...metaFields(corrections, snapshot.apiKeys) }
}

function readApiKeys(raw: unknown): SyncedApiKeys | undefined {
  if (raw == null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('NOT_SNAPSHOT')
  const o = raw as Record<string, unknown>
  const out: SyncedApiKeys = {}
  for (const slot of ['tmdb', 'omdb'] as const) {
    const entry = o[slot]
    if (entry == null) continue
    if (typeof entry !== 'object' || Array.isArray(entry)) throw new Error('NOT_SNAPSHOT')
    const e = entry as Record<string, unknown>
    if (typeof e.value !== 'string' || !Number.isFinite(e.updatedAt)) throw new Error('NOT_SNAPSHOT')
    out[slot] = { value: e.value, updatedAt: e.updatedAt as number }
  }
  return normalizeApiKeys(out)
}

export function mergeSyncedApiKeys(a?: SyncedApiKeys, b?: SyncedApiKeys): SyncedApiKeys | undefined {
  const pick = (x?: SyncedApiKey, y?: SyncedApiKey): SyncedApiKey | undefined => {
    if (!x) return y
    if (!y) return x
    if (x.updatedAt !== y.updatedAt) return x.updatedAt > y.updatedAt ? x : y
    if (Boolean(x.value) !== Boolean(y.value)) return x.value ? x : y
    return x
  }
  return normalizeApiKeys({ tmdb: pick(a?.tmdb, b?.tmdb), omdb: pick(a?.omdb, b?.omdb) })
}

export function apiKeysKey(keys?: SyncedApiKeys): string {
  const parts: string[] = []
  if (keys?.tmdb) parts.push(`tmdb=${keys.tmdb.updatedAt}:${keys.tmdb.value}`)
  if (keys?.omdb) parts.push(`omdb=${keys.omdb.updatedAt}:${keys.omdb.value}`)
  return parts.join(',')
}

function readCorrections(raw: unknown): CinemaCorrections | undefined {
  if (raw == null) return
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('NOT_SNAPSHOT')
  for (const entry of Object.values(raw)) {
    if (!Number.isFinite(entry?.updatedAt)) throw new Error('NOT_SNAPSHOT')
    const p = entry.location
    if (p != null && (typeof p.name !== 'string' || typeof p.address !== 'string' ||
      !Number.isFinite(p.latitude) || !Number.isFinite(p.longitude))) throw new Error('NOT_SNAPSHOT')
  }
  return raw as CinemaCorrections
}

export class SchemaTooNewError extends Error {
  readonly schema: number
  constructor(schema: number) {
    super('SCHEMA_TOO_NEW')
    this.schema = schema
  }
}

function sanitizeTombstones(raw: unknown, liveIds: Set<string>): Tombstone[] {
  if (!Array.isArray(raw)) return []
  const byId = new Map<string, number>()
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const t = item as Record<string, unknown>
    const id = validId(t.id)
    if (!id || liveIds.has(id)) continue
    byId.set(id, Math.max(byId.get(id) ?? 0, timestamp(t.deletedAt)))
  }
  return [...byId].map(([id, deletedAt]) => ({ id, deletedAt }))
}

/**
 * 解析快照：接受 v2 格式 `{ schema, records, tombstones }`，也接受旧版的纯记录数组（迁移）。
 * 格式不对抛 NOT_SNAPSHOT；版本比本程序新抛 SchemaTooNewError。
 */
export function parseSnapshot(raw: unknown): Snapshot {
  if (Array.isArray(raw)) return { schema: SCHEMA_VERSION, records: sanitizeRecords(raw).records, tombstones: [] }
  const records = sanitizeRecords(snapshotRecords(raw)).records
  const obj = raw as Record<string, unknown>
  const tombstones = sanitizeTombstones(obj.tombstones, new Set(records.map(r => r.id)))
  const corrections = readCorrections(obj.cinemaCorrections)
  const apiKeys = readApiKeys(obj.apiKeys)
  return { ...metaFields(corrections, apiKeys), records, tombstones }
}

/** 从快照文件里取出原始记录数组（不清洗），版本过新抛 SchemaTooNewError，不是快照抛 NOT_SNAPSHOT */
export function snapshotRecords(raw: unknown): unknown[] {
  if (typeof raw !== 'object' || raw === null) throw new Error('NOT_SNAPSHOT')
  const o = raw as Record<string, unknown>
  const schema = num(o.schema)
  if (schema === null || !Array.isArray(o.records)) throw new Error('NOT_SNAPSHOT')
  if (schema > API_KEYS_SCHEMA) throw new SchemaTooNewError(schema)
  return o.records
}

/**
 * 解析 localStorage 里的快照（v2 对象，或旧版 v1 纯数组）。
 * 返回 null 表示「没有存过 / 已损坏 / 版本过新」，由调用方决定回退；空记录是合法状态（用户删光了）。
 */
export function parseStored(raw: string | null): Snapshot | null {
  if (raw === null) return null
  try {
    return parseSnapshot(JSON.parse(raw))
  } catch {
    return null
  }
}

/**
 * 记录一次修改：对比修改前后的记录列表，
 * - 新出现或内容对象变了的记录，修改时间记为 now；
 * - 消失的记录写入删除标记；
 * - 重新出现的记录（撤销删除）去掉它的删除标记。
 * 各个增删改操作只管产出新列表，时间戳与删除标记统一在这里维护。
 */
export function stampChanges(prev: Snapshot, next: MovieRecord[], now: number): Snapshot {
  const before = new Map(prev.records.map(r => [r.id, r]))
  const nextIds = new Set(next.map(r => r.id))
  const records = next.map(r => (before.get(r.id) === r ? r : { ...r, updatedAt: now }))
  const tombstones = prev.tombstones.filter(t => !nextIds.has(t.id))
  for (const r of prev.records) {
    if (!nextIds.has(r.id)) tombstones.push({ id: r.id, deletedAt: now })
  }
  return { ...metaFields(prev.cinemaCorrections, prev.apiKeys), records, tombstones }
}

/** 两个版本谁胜出：修改时间新的胜；时间相同时按内容比较，保证各设备合并结果一致 */
function newer(a: MovieRecord, b: MovieRecord): MovieRecord {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b
}

/**
 * 合并两份快照（同步用，满足交换律，各设备合并结果一致）：
 * 同一 id 取修改时间最新的版本；删除时间不早于修改时间的视为已删除。
 */
export function mergeSnapshots(a: Snapshot, b: Snapshot): Snapshot {
  const recs = new Map<string, MovieRecord>()
  for (const r of [...a.records, ...b.records]) {
    const cur = recs.get(r.id)
    recs.set(r.id, cur ? newer(cur, r) : r)
  }
  const dead = new Map<string, number>()
  for (const t of [...a.tombstones, ...b.tombstones]) {
    dead.set(t.id, Math.max(dead.get(t.id) ?? 0, t.deletedAt))
  }
  const records: MovieRecord[] = []
  for (const r of recs.values()) {
    const d = dead.get(r.id)
    if (d !== undefined && d >= r.updatedAt) continue
    dead.delete(r.id)
    records.push(r)
  }
  const tombstones = [...dead].map(([id, deletedAt]) => ({ id, deletedAt }))
  const corrections = { ...a.cinemaCorrections }
  for (const [key, entry] of Object.entries(b.cinemaCorrections ?? {})) {
    if (!corrections[key] || entry.updatedAt > corrections[key].updatedAt) corrections[key] = entry
  }
  const apiKeys = mergeSyncedApiKeys(a.apiKeys, b.apiKeys)
  return { ...metaFields(corrections, apiKeys), records, tombstones }
}

/**
 * 快照的内容指纹：按 id+时间戳排序拼接，不关心数组顺序。
 * 用于判断本地是否还有未同步出去的改动（时间戳相同则内容必然一致——合并的
 * 时间戳平局裁决是确定性的），不在乎顺序与对象身份。
 */
export function snapshotKey(s: Snapshot): string {
  const recs = s.records.map(r => `${r.id}=${r.updatedAt}`).sort()
  const tombs = s.tombstones.map(t => `${t.id}~${t.deletedAt}`).sort()
  const locations = Object.entries(s.cinemaCorrections ?? {}).map(([key, e]) => `${key}=${e.updatedAt}`).sort()
  return recs.join(',') + '|' + tombs.join(',') + '|' + locations.join(',') + '|' + apiKeysKey(s.apiKeys)
}

/**
 * 同步文件内容：记录快照 + 海报匹配（schema 3 起）。
 * 海报单独存在本地（movie-db-posters-v2），只在同步时拼进来；
 * 升级 schema 是为了让还不认识 posters 的旧客户端停手，而不是上传时把它丢掉。
 */
export interface SyncPayload extends Snapshot {
  posters: PosterEntries
}

export function parseSyncPayload(raw: unknown): SyncPayload {
  const snap = parseSnapshot(raw)
  const posters = Array.isArray(raw) ? {} : sanitizePosterEntries((raw as Record<string, unknown>).posters)
  return { ...snap, posters }
}

/** 合并两份同步内容。记录部分满足交换律；海报时间相同时优先有效结果，两端均有效时保留 a（远端） */
export function mergeSyncPayloads(a: SyncPayload, b: SyncPayload): SyncPayload {
  return { ...mergeSnapshots(a, b), posters: mergePosterEntries(a.posters, b.posters) }
}

export function syncPayloadKey(p: SyncPayload): string {
  return snapshotKey(p) + '#' + posterEntriesKey(p.posters)
}

/**
 * 合并导入：把 list 补充进 records，按「片名+日期+影院+座位」去重。
 * 座位一致或任一方座位为空（信息不全不敢放行）即视为重复；
 * 新增记录保留文件里的 id（与现有记录撞 id 时重新生成），地区沿用学习结果。
 */
export function mergeInto(records: MovieRecord[], list: MovieRecord[]) {
  const seen = records.map(r => ({ base: dedupBase(r), seat: normSeat(r.seat) }))
  const regionMap = learnRegionMap(records)
  const used = new Set(records.map(r => r.id))
  const merged = [...records]
  let added = 0
  let skipped = 0
  for (const r of list) {
    const base = dedupBase(r)
    const seat = normSeat(r.seat)
    if (seen.some(e => e.base === base && (e.seat === seat || e.seat === '' || seat === ''))) {
      skipped += 1
      continue
    }
    seen.push({ base, seat })
    const region = r.region || regionMap.get(r.cinema) || ''
    const id = used.has(r.id) ? newId() : r.id
    used.add(id)
    merged.push({ ...r, id, region })
    added += 1
  }
  return { merged, added, skipped }
}

/** 整体替换：保留文件里的 id（sanitizeRecords 已去重），缺地区的按文件内数据学习补全 */
export function replaceWith(list: MovieRecord[]): MovieRecord[] {
  const map = learnRegionMap(list)
  return list.map(r => ({ ...r, region: r.region || map.get(r.cinema) || '' }))
}

export type SortKey = 'date' | 'price' | 'title'

/**
 * 记录排序（返回新数组）。票价按近似人民币比较，跨币种也有意义；
 * 无票价的记录无论升序降序都排在最后。
 */
export function sortRecords(list: MovieRecord[], key: SortKey, desc: boolean): MovieRecord[] {
  return [...list].sort((a, b) => {
    if (key === 'price') {
      const pa = approxCny(a.price, a.currency)
      const pb = approxCny(b.price, b.currency)
      if (pa === null || pb === null) return pa === pb ? 0 : pa === null ? 1 : -1
      return desc ? pb - pa : pa - pb
    }
    const c = key === 'date' ? a.date.localeCompare(b.date) : a.title.localeCompare(b.title, 'zh')
    return desc ? -c : c
  })
}
