export interface MovieRecord {
  /** 全局唯一 id（UUID）；多设备同步按它对齐记录 */
  id: string
  title: string
  date: string // YYYY.MM.DD，未知日可用 ?
  format: string
  cinema: string
  hall: string
  seat: string
  price: number | null
  /** 票价币种代码（CNY/HKD/…），缺省视为 CNY */
  currency?: string
  note: string | null
  special: string | null
  region: string
  year: number
  /** 最后修改时间（毫秒时间戳），同步冲突时新的覆盖旧的；旧数据迁移来的为 0 */
  updatedAt: number
}

/** 把 YYYY.M.D 归一化成 YYYY.MM.DD（补零）；含 ? 或无法解析的原样返回 */
export function normalizeDate(s: string): string {
  const t = (s ?? '').trim()
  const full = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(t)
  if (full) return `${full[1]}.${full[2].padStart(2, '0')}.${full[3].padStart(2, '0')}`
  const unknownDay = /^(\d{4})\.(\d{1,2})\.(\?|？)$/.exec(t)
  if (unknownDay) return `${unknownDay[1]}.${unknownDay[2].padStart(2, '0')}.?`
  return t
}

/** 合并导入去重的基础键：片名+日期+影院（空白与全角空格归一，日期补零） */
export function dedupBase(r: { title: string; date: string; cinema: string }): string {
  const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/[\s\u3000]+/g, ' ')
  return [norm(r.title), normalizeDate(r.date), norm(r.cinema)].join('|')
}

/** 座位归一化（多张票空格分隔，不参与排序比较） */
export function normSeat(s: string | null | undefined): string {
  return (s ?? '').trim().replace(/\s+/g, ' ')
}

/** 支持的币种与显示符号 */
export const CURRENCIES = ['CNY', 'HKD', 'MOP', 'TWD', 'USD', 'EUR', 'JPY', 'KRW'] as const

export const CURRENCY_NAMES: Record<string, string> = {
  CNY: '人民币 ¥',
  HKD: '港币 HK$',
  MOP: '澳门币 MOP$',
  TWD: '新台币 NT$',
  USD: '美元 US$',
  EUR: '欧元 €',
  JPY: '日元 JP¥',
  KRW: '韩元 ₩',
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: '¥', HKD: 'HK$', MOP: 'MOP$', TWD: 'NT$', USD: 'US$', EUR: '€', JPY: 'JP¥', KRW: '₩',
}

export function currencySymbol(code: string | null | undefined): string {
  return CURRENCY_SYMBOLS[code || 'CNY'] ?? `${code} `
}

/** 票价显示：¥45 / HK$60 / US$12.5 */
export function formatPrice(price: number | null | undefined, currency?: string | null): string {
  if (price === null || price === undefined) return '—'
  const n = price.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  return `${currencySymbol(currency)}${n}`
}

/** 粗略汇率（1 单位约合多少人民币），只用于跨币种排序，不参与显示和统计 */
const APPROX_CNY_RATE: Record<string, number> = {
  CNY: 1, HKD: 0.92, MOP: 0.89, TWD: 0.22, USD: 7.1, EUR: 7.7, JPY: 0.047, KRW: 0.0052,
}

/** 票价折算为人民币的近似值；无票价返回 null，未知币种按人民币处理 */
export function approxCny(price: number | null | undefined, currency?: string | null): number | null {
  if (price === null || price === undefined) return null
  return price * (APPROX_CNY_RATE[currency || 'CNY'] ?? 1)
}

export type MovieDraft = Omit<MovieRecord, 'id' | 'year' | 'updatedAt'>

/**
 * 从现有数据学习「影院 → 地区」的对应关系（取每家影院最常见的地区），
 * 用于新增记录时预填地区，不含任何写死的城市列表。
 */
export function learnRegionMap(records: MovieRecord[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>()
  for (const r of records) {
    if (!r.cinema || !r.region) continue
    const m = counts.get(r.cinema) ?? new Map<string, number>()
    m.set(r.region, (m.get(r.region) ?? 0) + 1)
    counts.set(r.cinema, m)
  }
  const map = new Map<string, string>()
  for (const [cinema, m] of counts) {
    let best = ''
    let bestN = 0
    for (const [region, n] of m) {
      if (n > bestN) { best = region; bestN = n }
    }
    map.set(cinema, best)
  }
  return map
}

/** 数据中出现过的地区列表，按记录数降序 */
export function listRegions(records: MovieRecord[]): string[] {
  const count = new Map<string, number>()
  for (const r of records) {
    if (r.region) count.set(r.region, (count.get(r.region) ?? 0) + 1)
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

/** 格式（影片拷贝版本）可选列表，也可手动输入其他值 */
export const FORMAT_OPTIONS = [
  '2D', '3D',
  'IMAX 2D', 'IMAX 3D',
  '杜比视界 2D', '杜比视界 3D',
  'CINITY 2D', 'CINITY 3D',
  'CINITY LED 2D', 'CINITY LED 3D',
  '中国巨幕 CGS 2D', '中国巨幕 CGS 3D',
  '4DX 2D', '4DX 3D',
  'MX4D 2D', 'MX4D 3D',
  'ScreenX',
  'IMAX 70mm 胶片',
  '70mm 胶片', '35mm 胶片', '16mm 胶片',
  '球幕 2D', '球幕 3D',
]

/** 特效厅标注可选列表，也可手动输入其他值；普通场次留空 */
export const SPECIAL_HALL_OPTIONS = [
  'IMAX Xenon', 'IMAX COLA', 'IMAX XT', 'IMAX GT', 'IMAX GT 胶片', 'IMAX 球幕',
  '杜比影院', '杜比视界·全景声厅', '杜比全景声厅', 'CINITY', 'CINITY LED',
  '中国巨幕 CGS', 'LUXE 巨幕', 'Onyx LED', '4DX', 'MX4D', 'ScreenX',
  '球幕影院', '天象厅', '360° 环幕', '飞行影院', '4D 动感',
]

/** 「?」或空：影院没填 */
export function isUnknownCinema(name: string | null | undefined): boolean {
  const t = (name ?? '').trim()
  return !t || t === '?' || t === '？'
}

/** 观影年份：优先取 date 前 4 位，缺省回退 record.year */
export function viewingYear(r: Pick<MovieRecord, 'date' | 'year'>): number {
  const m = /^(\d{4})/.exec(r.date || '')
  return m ? Number(m[1]) : r.year
}

/** 根据格式与特效厅标注归类（IMAX 统一为「IMAX + 类型」语序，与 iOS 端一致） */
export function formatCategory(r: Pick<MovieRecord, 'format' | 'special'>): string {
  const f = r.format || ''
  const s = r.special || ''
  const either = (re: RegExp) => re.test(s) || re.test(f)
  // 「杜比影院」为旧标注，统一归入新标注「杜比视界」；「杜比全景声」混排版不算
  if (either(/杜比影院|杜比视界/)) return '杜比视界'
  if (either(/CINITY/)) return 'CINITY'
  if (either(/IMAX/)) {
    // 胶片（15/70mm）和球幕（OMNIMAX/Dome）先于激光/GT 判断，避免「IMAX GT 胶片」误归入 IMAX 激光
    if (either(/胶片|70mm|15\/70|film/i)) return 'IMAX 胶片'
    if (either(/球幕|dome|omnimax/i)) return 'IMAX 球幕'
    if (either(/激光|laser|cola|xt|gt/i)) return 'IMAX 激光'
    return 'IMAX 氙灯'
  }
  if (either(/中国巨幕|CGS/i)) return '中国巨幕'
  if (either(/MX4D/i)) return 'MX4D'
  if (either(/4DX/i)) return '4DX'
  if (either(/ScreenX/i)) return 'ScreenX'
  if (either(/LUXE/i)) return 'LUXE 巨幕'
  if (either(/Onyx/i)) return 'Onyx LED'
  if (either(/球幕|天象|dome|planetarium/i)) return '球幕'
  if (either(/飞行影院|flying|环幕|弧幕|穹幕/i)) return '环幕 / 飞行'
  if (either(/动感|4D/i)) return '4D 动感'
  if (either(/70mm|35mm|16mm|胶片|film/i)) return '胶片'
  if (f.includes('3D')) return '普通 3D'
  if (f.includes('2D')) return '普通 2D'
  return '其他'
}

/** 各制式的品牌色 */
export const BRAND_COLORS: Record<string, string> = {
  'IMAX 氙灯': '#2f80ed',
  'IMAX 激光': '#56ccf2',
  'IMAX 胶片': '#f59e0b',
  'IMAX 球幕': '#06b6d4',
  '杜比视界': '#8b5cf6',
  'CINITY': '#dc2626',
  '中国巨幕': '#ea580c',
  'LUXE 巨幕': '#eab308',
  'Onyx LED': '#14b8a6',
  '4DX': '#fb7185',
  'MX4D': '#4ade80',
  'ScreenX': '#38bdf8',
  '球幕': '#06b6d4',
  '环幕 / 飞行': '#0ea5e9',
  '4D 动感': '#f472b6',
  '胶片': '#d97706',
  '普通 2D': '#78716c',
  '普通 3D': '#a8a29e',
  '其他': '#57534e',
}

export function brandColor(category: string): string {
  return BRAND_COLORS[category] ?? '#94a3b8'
}
