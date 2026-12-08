import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import baseData from '@/data/movies.json'
import type { MovieRecord, MovieDraft } from '@/types/movie'
import { learnRegionMap } from '@/types/movie'
import { SCHEMA_VERSION, deriveYear, mergeInto, newId, parseStored, replaceWith, sanitizeRecords, stampChanges } from '@/lib/records'
import type { Snapshot } from '@/lib/records'
import { downloadFile, todayStamp } from '@/lib/download'

/**
 * 本地数据：v2 快照 `{ schema, records, tombstones }`。
 * 旧版 v1（纯记录数组，数字 id）只读不删：首次加载时迁移过来；
 * 仍开着的旧版页面继续写 v1 也不会破坏 v2。
 */
export const STORAGE_KEY = 'movie-db-v2'
export const LEGACY_STORAGE_KEY = 'movie-db-v1'
/** 最后一次导出备份的时间戳（毫秒），用于备份提醒 */
export const LAST_EXPORT_KEY = 'movie-db-last-export'

/** 内置演示数据：固定 id（demo-n），修改时间为 0 */
const base: MovieRecord[] = sanitizeRecords(
  (baseData as Array<Record<string, unknown>>).map(r => ({ ...r, id: `demo-${r.id}` }))
).records
const BASE_SNAPSHOT: Snapshot = { schema: SCHEMA_VERSION, records: base, tombstones: [] }

export function loadSnapshot(): Snapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw !== null) {
      // v2 损坏或版本过新时不回退 v1，也不覆盖：用演示数据顶着，原始内容留在存储里等人工处理
      return parseStored(raw) ?? BASE_SNAPSHOT
    }
    const legacy = parseStored(localStorage.getItem(LEGACY_STORAGE_KEY))
    if (!legacy) return BASE_SNAPSHOT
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

export function useMovies() {
  const [db, setDb] = useState<Snapshot>(loadSnapshot)
  const records = db.records
  // 仍是内置演示数据（引用相等）时不写入 localStorage：
  // 只看演示的访客不会被标记为「有改动」，重置后也保持干净
  const isCustomized = db !== BASE_SNAPSHOT
  const warnedRef = useRef(false)

  /** 所有修改都走这里：操作只产出新记录列表，修改时间与删除标记由 stampChanges 统一维护 */
  const setRecords = useCallback((update: (prev: MovieRecord[]) => MovieRecord[]) => {
    setDb(prev => {
      const next = update(prev.records)
      return next === prev.records ? prev : stampChanges(prev, next, Date.now())
    })
  }, [])

  useEffect(() => {
    if (db === BASE_SNAPSHOT) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
      warnedRef.current = false
    } catch {
      // 存储空间满 / 隐私模式禁用：内存中的数据仍可用，提醒用户尽快导出
      if (!warnedRef.current) {
        warnedRef.current = true
        toast.error('浏览器存储写入失败，本次修改刷新后会丢失，请立即导出 JSON 备份', { duration: 10000 })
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

  /** 合并导入（list 须已经过 sanitizeRecords 清洗），返回新增 / 跳过条数 */
  const mergeRecords = useCallback((list: MovieRecord[]) => {
    const { merged, added, skipped } = mergeInto(records, list)
    setRecords(() => merged)
    return { added, skipped }
  }, [records, setRecords])

  /** 整体替换（list 须已经过 sanitizeRecords 清洗） */
  const importRecords = useCallback((list: MovieRecord[]) => {
    setRecords(() => replaceWith(list))
  }, [setRecords])

  const resetToBase = useCallback(() => {
    try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
    setDb(BASE_SNAPSHOT)
  }, [])

  /** 整体回滚到某个快照（用于撤销替换导入 / 恢复演示数据）；快照是内置数据时按重置处理，不写存储 */
  const restoreAll = useCallback((snapshot: MovieRecord[]) => {
    if (snapshot === base) resetToBase()
    else setRecords(() => snapshot)
  }, [resetToBase, setRecords])

  return { records, addRecord, updateRecord, deleteRecord, restoreRecords, restoreAll, deleteMany, setRegionFor, importRecords, mergeRecords, resetToBase, isCustomized, suggestRegion, baseCount: base.length }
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
