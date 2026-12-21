import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import baseData from '@/data/movies.json'
import type { MovieRecord, MovieDraft } from '@/types/movie'
import { learnRegionMap } from '@/types/movie'
import { SCHEMA_VERSION, setCinemaCorrection, withApiKeys, deriveYear, mergeInto, mergeSnapshots, mergeSyncedApiKeys, newId, parseStored, replaceWith, sanitizeRecords, snapshotKey, stampChanges, syncPayloadKey } from '@/lib/records'
import type { CinemaCorrection, Snapshot, SyncPayload, SyncedApiKeys } from '@/lib/records'
import { OMDB_KEY_STORAGE } from '@/lib/ratings'
import { TMDB_KEY_STORAGE, getPosterEntries, mergePosterEntries, replacePosterEntries, subscribePosters } from '@/lib/tmdb'
import { LAST_SYNC_KEY, loadSyncConfig, syncNow as davSyncNow } from '@/lib/webdav'
import { apiKeyChanges, readApiKeySettings, type ApiKeyChanges } from '@/lib/settings'
import { applyPreferences, downloadBackup, type Backup } from '@/lib/backup'
import { downloadFile, todayStamp } from '@/lib/download'

/**
 * 本地数据：v2 快照 `{ schema, records, tombstones }`。
 * 旧版 v1（纯记录数组，数字 id）只读不删：首次加载时迁移过来；
 * 仍开着的旧版页面继续写 v1 也不会破坏 v2。
 */
export const STORAGE_KEY = 'movie-db-v2'
export const LEGACY_STORAGE_KEY = 'movie-db-v1'
/** 演示期间只保存 Key 槽位，不把演示记录写进用户数据库。 */
const DEMO_KEYS_STORAGE = 'movie-db-demo-api-keys'
/** 最后一次导出备份的时间戳（毫秒），用于备份提醒 */
export const LAST_EXPORT_KEY = 'movie-db-last-export'

/** 内置演示数据：固定 id（demo-n），修改时间为 0 */
const base: MovieRecord[] = sanitizeRecords(
  (baseData as Array<Record<string, unknown>>).map(r => ({ ...r, id: `demo-${r.id}` }))
).records
const demoIds = new Set(base.map(r => r.id))
const BASE_SNAPSHOT: Snapshot = { schema: SCHEMA_VERSION, records: base, tombstones: [] }
/** 空快照：演示数据不参与同步（配合同步的设备上 demo 会被远端真实数据自然取代） */
const EMPTY_SNAPSHOT: Snapshot = { schema: SCHEMA_VERSION, records: [], tombstones: [] }

/** 旧浏览器存档可能把未改动的内置场次和真实记录保存在一起。 */
export function userSnapshot(snap: Snapshot): Snapshot {
  if (snap.records === base) return snap.apiKeys ? withApiKeys(EMPTY_SNAPSHOT, snap.apiKeys) : EMPTY_SNAPSHOT
  const records = snap.records.filter(r => !demoIds.has(r.id) || r.updatedAt !== 0)
  const tombstones = snap.tombstones.filter(t => !demoIds.has(t.id))
  return { ...snap, records, tombstones }
}

export function loadSnapshot(): Snapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw !== null) {
      // v2 损坏或版本过新时不回退 v1，也不覆盖：用演示数据顶着，原始内容留在存储里等人工处理
      const stored = parseStored(raw) ?? BASE_SNAPSHOT
      return stored.apiKeys && !loadSyncConfig()?.syncApiKeys ? withApiKeys(stored) : stored
    }
    const legacy = parseStored(localStorage.getItem(LEGACY_STORAGE_KEY))
    if (!legacy) {
      const keys = loadSyncConfig()?.syncApiKeys && parseStored(localStorage.getItem(DEMO_KEYS_STORAGE))?.apiKeys
      return keys ? withApiKeys(BASE_SNAPSHOT, keys) : BASE_SNAPSHOT
    }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy)) } catch { /* 写入失败下次再迁移 */ }
    return legacy
  } catch {
    return BASE_SNAPSHOT
  }
}

/** 从存储里读出可读的记录数组（给错误边界的紧急导出用，不依赖 React 状态） */
export function readStoredRecords(): MovieRecord[] | null {
  try {
    return (parseStored(localStorage.getItem(STORAGE_KEY)) ?? parseStored(localStorage.getItem(LEGACY_STORAGE_KEY)))?.records ?? null
  } catch {
    return null
  }
}

/** 换账号或重新启用时丢弃旧槽位，只用本机非空的值做种子。空字符串仅表示用户主动清除。 */
export function updateApiKeySnapshot(snapshot: Snapshot, changes: ApiKeyChanges = {}): Snapshot {
  const local = readApiKeySettings()
  if (!local.config?.syncApiKeys) return snapshot.apiKeys ? withApiKeys(snapshot) : snapshot
  const reset = changes.accountChanged || changes.syncApiKeysEnabled
  const keys: SyncedApiKeys = reset ? {} : { ...snapshot.apiKeys }
  let changed = !!reset && !!snapshot.apiKeys
  const now = Date.now()
  for (const name of ['tmdb', 'omdb'] as const) {
    const value = changes[name]
    if (!reset && value !== undefined) {
      keys[name] = { value, updatedAt: now }
      changed = true
    } else if (!keys[name] && local[name]) {
      keys[name] = { value: local[name], updatedAt: 0 }
      changed = true
    }
  }
  return changed ? withApiKeys(snapshot, keys) : snapshot
}

export function useMovies() {
  const [db, setDb] = useState<Snapshot>(loadSnapshot)
  const records = db.records
  const [demoLocations, setDemoLocations] = useState(EMPTY_SNAPSHOT)
  // Key 变更不影响演示记录数组的引用。
  const isCustomized = records !== base
  const warnedRef = useRef(false)

  /** 所有修改都走这里：操作只产出新记录列表，修改时间与删除标记由 stampChanges 统一维护 */
  const setRecords = useCallback((update: (prev: MovieRecord[]) => MovieRecord[]) => {
    setDb(prev => {
      const next = update(prev.records)
      return next === prev.records ? prev : stampChanges(prev, next, Date.now())
    })
  }, [])

  // ---- WebDAV 同步 ----
  // 脏状态判断靠 snapshotKey 内容指纹：同步应用的合并结果指纹与上传内容一致，
  // 不会因对象身份变化而反复触发同步；同步期间的并发编辑因指纹不同会再触发一轮
  const dbRef = useRef(db)
  dbRef.current = db
  const syncInFlight = useRef(false)
  const lastSyncedKey = useRef<string | null>(null)
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [syncing, setSyncing] = useState(false)
  /** 上次同步成功时间（顶栏同步按钮显示用） */
  const [lastSync, setLastSync] = useState(() => Number(localStorage.getItem(LAST_SYNC_KEY)) || 0)
  /** 最近一次同步失败的原因；成功后清空 */
  const [syncError, setSyncError] = useState<string | null>(null)

  // 海报匹配也参与同步：变化时同样触发自动同步
  const posterEntries = useSyncExternalStore(subscribePosters, getPosterEntries)

  const applySyncedApiKeys = useCallback((keys?: SyncedApiKeys): boolean => {
    if (!keys) return false
    let changed = false
    if (keys.tmdb) {
      const val = keys.tmdb.value.trim()
      const cur = (localStorage.getItem(TMDB_KEY_STORAGE) ?? '').trim()
      if (val !== cur) {
        if (val) localStorage.setItem(TMDB_KEY_STORAGE, val)
        else localStorage.removeItem(TMDB_KEY_STORAGE)
        changed = true
      }
    }
    if (keys.omdb) {
      const val = keys.omdb.value.trim()
      const cur = (localStorage.getItem(OMDB_KEY_STORAGE) ?? '').trim()
      if (val !== cur) {
        if (val) localStorage.setItem(OMDB_KEY_STORAGE, val)
        else localStorage.removeItem(OMDB_KEY_STORAGE)
        changed = true
      }
    }
    return changed
  }, [])

  /** 同步输入：演示数据视为空；关闭 Key 同步时剥离 apiKeys，避免误覆盖其他设备已同步的 Key */
  const syncInputOf = useCallback((snap: Snapshot): SyncPayload => {
    return { ...updateApiKeySnapshot(userSnapshot(snap)), posters: getPosterEntries() }
  }, [])

  /** 执行一次同步（手动 / 自动共用）；抛错由调用方展示 */
  const sync = useCallback(async (): Promise<{ pulled: boolean }> => {
    const config = loadSyncConfig()
    if (!config) throw new Error('请先在设置中完成 WebDAV 同步配置')
    if (syncInFlight.current) throw new Error('上一次同步还没结束')
    syncInFlight.current = true
    setSyncing(true)
    try {
      const includeKeys = config.syncApiKeys === true
      const input = syncInputOf(dbRef.current)
      // 下载或加密期间可能已换账号或关闭 Key 同步，上传前和写回本机前都要检查。
      const checkConfig = () => {
        const current = loadSyncConfig()
        if (current?.url !== config.url || current.username !== config.username || current.syncApiKeys !== config.syncApiKeys) {
          throw new Error('WebDAV 同步设置已更改，请重新同步')
        }
      }
      const merged = await davSyncNow(config, input, undefined, checkConfig)
      checkConfig()
      // 关闭 Key 同步时远端槽位只在 WebDAV 读改写中保留，不写入本机。
      const remote = includeKeys ? merged : withApiKeys(merged)
      let pulled = snapshotKey(remote) !== snapshotKey(input)
      if (pulled) {
        setDb(prev => {
          const local = userSnapshot(prev)
          const next = mergeSnapshots(remote, includeKeys ? local : withApiKeys(local))
          if (prev.records === base && !next.records.length && !next.tombstones.length && !next.cinemaCorrections) {
            return withApiKeys(BASE_SNAPSHOT, next.apiKeys)
          }
          return next
        })
      }
      if (includeKeys && applySyncedApiKeys(mergeSyncedApiKeys(remote.apiKeys, dbRef.current.apiKeys))) {
        pulled = true
      }
      // 海报：合并结果优先（含平局时的远端基准），再叠上同步期间本地新增的匹配
      const posters = mergePosterEntries(merged.posters, getPosterEntries())
      if (JSON.stringify(posters) !== JSON.stringify(getPosterEntries())) {
        replacePosterEntries(posters)
        pulled = true
      }
      // 基线只包含本轮服务端已有的内容，上传期间新换的海报留给下一轮。
      lastSyncedKey.current = syncPayloadKey({ ...remote, posters: merged.posters })
      // 加密同步本身就是一份异地备份，刷新备份提醒计时
      markExported()
      try { localStorage.setItem(LAST_SYNC_KEY, String(Date.now())) } catch { /* ignore */ }
      setLastSync(Date.now())
      setSyncError(null)
      return { pulled }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : '未知错误')
      throw err
    } finally {
      syncInFlight.current = false
      setSyncing(false)
    }
  }, [applySyncedApiKeys, syncInputOf])

  /** 编辑后防抖触发自动同步（仅当配置里开了 autoSync）；已干净或配置未开时不动作 */
  const scheduleAutoSync = useCallback((delay = 5000) => {
    if (!loadSyncConfig()?.autoSync) return
    if (syncTimer.current) clearTimeout(syncTimer.current)
    syncTimer.current = setTimeout(function attempt() {
      if (!loadSyncConfig()?.autoSync) return
      if (syncInFlight.current) {
        // 上一轮还没完，过会儿再看；结束后若仍有未同步改动会继续触发
        syncTimer.current = setTimeout(attempt, delay)
        return
      }
      if (syncPayloadKey(syncInputOf(dbRef.current)) === lastSyncedKey.current) return
      sync().catch(err => {
        toast.error(`自动同步失败：${err instanceof Error ? err.message : '未知错误'}`)
      })
    }, delay)
  }, [sync, syncInputOf])

  /** 「立即同步」在保存后紧接着读取 dbRef，不能等到下一次渲染才更新。 */
  const recordApiKeyChanges = useCallback((changes: ApiKeyChanges) => {
    const current = dbRef.current
    const next = updateApiKeySnapshot(current, changes)
    if (next !== current) {
      dbRef.current = next
      setDb(next)
    }
    if (changes.accountChanged) {
      localStorage.removeItem(LAST_SYNC_KEY)
      setLastSync(0)
      setSyncError(null)
    }
    if (changes.accountChanged || changes.syncApiKeysEnabled !== undefined) lastSyncedKey.current = null
    if (changes.accountChanged || changes.syncApiKeysEnabled !== undefined || changes.autoSyncEnabled) scheduleAutoSync()
  }, [scheduleAutoSync])

  // 数据或海报变化（含首次加载）后调度自动同步；指纹干净（同步应用的成果）时不调度
  useEffect(() => {
    if (syncPayloadKey(syncInputOf(db)) === lastSyncedKey.current) return
    scheduleAutoSync()
  }, [db, posterEntries, scheduleAutoSync, syncInputOf])

  useEffect(() => {
    try {
      if (db.records === base && db.apiKeys) {
        localStorage.setItem(DEMO_KEYS_STORAGE, JSON.stringify(userSnapshot(db)))
      } else {
        if (db.records !== base) localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
        localStorage.removeItem(DEMO_KEYS_STORAGE)
      }
      warnedRef.current = false
    } catch {
      // 存储空间满 / 隐私模式禁用：内存中的数据仍可用，提醒用户尽快导出
      if (!warnedRef.current) {
        warnedRef.current = true
        toast.error('本地存储写入失败，本次修改重启后会丢失，请立即导出 JSON 备份', { duration: 10000 })
      }
    }
  }, [db])

  /** 影院 → 地区，从现有数据学习，用于预填 */
  const regionMap = useMemo(() => learnRegionMap(records), [records])
  const suggestRegion = useCallback(
    (cinema: string) => regionMap.get(cinema.trim()) ?? '',
    [regionMap]
  )

  const addRecord = useCallback((draft: MovieDraft) => {
    setRecords(prev => {
      const id = newId()
      const region = draft.region?.trim() || learnRegionMap(prev).get(draft.cinema.trim()) || ''
      return [...prev, { ...draft, region, id, year: deriveYear(draft.date), updatedAt: 0 }]
    })
  }, [setRecords])

  const updateRecord = useCallback((id: string, draft: MovieDraft) => {
    setRecords(prev =>
      prev.map(r => {
        if (r.id !== id) return r
        const region =
          draft.region?.trim() || learnRegionMap(prev.filter(x => x.id !== id)).get(draft.cinema.trim()) || ''
        return { ...draft, region, id, year: deriveYear(draft.date), updatedAt: r.updatedAt }
      })
    )
  }, [setRecords])

  const deleteRecord = useCallback((id: string) => {
    setRecords(prev => prev.filter(r => r.id !== id))
  }, [setRecords])

  /** 把误删的记录按原 id 放回去（配合删除后的「撤销」） */
  const restoreRecords = useCallback((list: MovieRecord[]) => {
    setRecords(prev => {
      const existing = new Set(prev.map(r => r.id))
      const back = list.filter(r => !existing.has(r.id))
      return back.length ? [...prev, ...back] : prev
    })
  }, [setRecords])

  const deleteMany = useCallback((ids: string[]) => {
    const set = new Set(ids)
    setRecords(prev => prev.filter(r => !set.has(r.id)))
  }, [setRecords])

  /** 批量修改地区 */
  const setRegionFor = useCallback((ids: string[], region: string) => {
    const set = new Set(ids)
    setRecords(prev => prev.map(r => (set.has(r.id) ? { ...r, region } : r)))
  }, [setRecords])

  const importBackup = (data: Backup, replace: boolean) => {
    const prev = userSnapshot(db)
    const result = replace ? { merged: replaceWith(data.records), added: data.records.length, skipped: 0 }
      : mergeInto(prev.records, data.records)
    const next = stampChanges(prev, result.merged, Date.now())
    // 手动导入不删除本机保留的场次。其他删除标记仍可阻止旧设备将记录带回。
    const live = new Set(next.records.map(r => r.id))
    const tombstones = data.full ? data.tombstones.filter(t => !live.has(t.id)) : []
    let mergedDb = mergeSnapshots(next, { schema: data.schema, records: [], tombstones, cinemaCorrections: data.cinemaCorrections })
    if (Object.keys(data.posters).length) replacePosterEntries(mergePosterEntries(getPosterEntries(), data.posters))
    if (data.settings) {
      const before = readApiKeySettings()
      if (applyPreferences(data.settings).keepGateway) {
        toast.info('本机已配置自定义 Key，保留原网关地址。可在设置中切换。')
      }
      mergedDb = updateApiKeySnapshot(mergedDb, apiKeyChanges(before))
    }
    dbRef.current = mergedDb
    setDb(mergedDb)
    return result
  }

  const exportBackup = () => {
    downloadBackup(syncInputOf(db))
    markExported()
  }

  const clearDemoRecords = () => setDb(userSnapshot)

  const resetToBase = useCallback(() => {
    try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
    setDemoLocations(EMPTY_SNAPSHOT)
    setDb(prev => prev.apiKeys ? withApiKeys(BASE_SNAPSHOT, prev.apiKeys) : BASE_SNAPSHOT)
  }, [])

  /** 整体回滚到某个快照（用于撤销替换导入 / 恢复演示数据）；快照是内置数据时按重置处理，不写存储 */
  const restoreAll = useCallback((snapshot: MovieRecord[]) => {
    if (snapshot === base) resetToBase()
    else setRecords(() => snapshot)
  }, [resetToBase, setRecords])

  const correctCinema = useCallback((key: string, location?: CinemaCorrection['location']) => {
    const now = Date.now()
    const update = isCustomized ? setDb : setDemoLocations
    update(prev => setCinemaCorrection(prev, key, location, now))
  }, [isCustomized])

  return { corrections: (isCustomized ? db : demoLocations).cinemaCorrections, correctCinema, records, addRecord, updateRecord, deleteRecord, restoreRecords, restoreAll, deleteMany, setRegionFor, clearDemoRecords, importBackup, exportBackup, resetToBase, isCustomized, suggestRegion, baseCount: base.length, sync, syncing, lastSync, syncError, recordApiKeyChanges }
}

export function exportJson(records: MovieRecord[]) {
  markExported()
  const blob = new Blob([JSON.stringify(records, null, 1)], { type: 'application/json' })
  downloadFile(blob, `观影数据库_${todayStamp()}.json`)
}

export function exportCsv(records: MovieRecord[]) {
  markExported()
  const header = '影片,日期,地区,格式,影院,影厅,座位,票价,币种,备注,特效厅标注'
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = records.map(r =>
    [r.title, r.date, r.region, r.format, r.cinema, r.hall, r.seat, r.price, r.currency ?? 'CNY', r.note, r.special].map(esc).join(',')
  )
  const blob = new Blob(['﻿' + header + '\n' + lines.join('\n')], { type: 'text/csv' })
  downloadFile(blob, `观影数据库_${todayStamp()}.csv`)
}

export function markExported() {
  try { localStorage.setItem(LAST_EXPORT_KEY, String(Date.now())) } catch { /* ignore */ }
}
