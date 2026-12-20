import type { MovieDraft } from '@/types/movie'
import { CURRENCIES, FORMAT_OPTIONS, SPECIAL_HALL_OPTIONS } from '@/types/movie'

export interface VisionProvider {
  id: string
  name: string
  /** OpenAI 兼容接口的 base（不含 /chat/completions） */
  baseUrl: string
  /** 控制台地址（设置页提示用） */
  consoleUrl: string
  keyStorage: string
  modelStorage: string
  defaultModel: string
  /** 设置页模型联想（需支持视觉） */
  models: string[]
}

export const PROVIDER_STORAGE = 'movie-db-vision-provider'

export const CUSTOM_BASE_STORAGE = 'movie-db-custom-base-url'

export const PROVIDERS: VisionProvider[] = [
  {
    id: 'deepseek', name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1', consoleUrl: 'platform.deepseek.com',
    defaultModel: 'deepseek-flash', models: ['deepseek-flash'],
  },
  {
    id: 'moonshot', name: 'Moonshot（Kimi）',
    baseUrl: 'https://api.moonshot.cn/v1', consoleUrl: 'platform.moonshot.cn',
    defaultModel: 'kimi-k2.5', models: ['kimi-k2.5', 'kimi-k3', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'],
  },
  {
    id: 'qwen', name: '通义千问（百炼）',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', consoleUrl: 'bailian.console.aliyun.com',
    defaultModel: 'qwen3.6-flash', models: ['qwen3.6-flash', 'qwen3.6-plus', 'qwen4-max', 'qwen-vl-max'],
  },
  {
    id: 'ark', name: '火山方舟（豆包）',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', consoleUrl: 'console.volcengine.com/ark',
    defaultModel: 'doubao-seed-1-6-vision-250815', models: ['doubao-seed-1-6-vision-250815', 'doubao-1-5-vision-pro-32k-250115'],
  },
  {
    id: 'gemini', name: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', consoleUrl: 'aistudio.google.com',
    defaultModel: 'gemini-2.5-flash', models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'],
  },
  {
    id: 'openai', name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1', consoleUrl: 'platform.openai.com',
    defaultModel: 'gpt-4.1-mini', models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'],
  },
  {
    id: 'custom', name: '自定义（OpenAI 兼容）',
    baseUrl: '', consoleUrl: '任意支持 /chat/completions 的服务',
    defaultModel: '', models: [],
  },
].map(p => ({
  ...p,
  keyStorage: p.id === 'moonshot' ? 'movie-db-apikey' : `movie-db-${p.id}-key`,
  modelStorage: p.id === 'moonshot' ? 'movie-db-model' : `movie-db-${p.id}-model`,
}))

export function normalizeBaseUrl(raw: string): string {
  try {
    const url = new URL(raw.trim())
    if (!['https:', 'http:'].includes(url.protocol) || url.search || url.hash) return ''
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/i, '')
  } catch { return '' }
}

export function getProvider(): VisionProvider {
  const id = localStorage.getItem(PROVIDER_STORAGE) || (localStorage.getItem('movie-db-apikey') ? 'moonshot' : 'deepseek')
  const provider = PROVIDERS.find(p => p.id === id) ?? PROVIDERS[0]
  return provider.id === 'custom'
    ? { ...provider, baseUrl: normalizeBaseUrl(localStorage.getItem(CUSTOM_BASE_STORAGE) ?? '') }
    : provider
}

export function getApiKey(p: VisionProvider = getProvider()): string {
  return localStorage.getItem(p.keyStorage)?.trim() ?? ''
}

export function getModel(p: VisionProvider = getProvider()): string {
  return localStorage.getItem(p.modelStorage)?.trim() || p.defaultModel
}

export function visionConfigured(p = getProvider()) {
  return !!(p.baseUrl && getApiKey(p) && getModel(p))
}

export async function availableModels(base: string, key: string, signal: AbortSignal): Promise<string[]> {
  const response = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${key.trim()}` }, signal, cache: 'no-store',
  })
  if (response.status === 401) throw new Error('API Key 无效，请检查后重试')
  if (response.status === 403) throw new Error('该 Key 无权读取模型列表，可手动输入模型 ID')
  if (!response.ok) throw new Error(`无法获取模型列表（HTTP ${response.status}），可手动输入模型 ID`)
  const json = await response.json()
  if (!Array.isArray(json?.data)) throw new Error('接口未返回标准模型列表，可手动输入模型 ID')
  const ids: string[] = json.data.map((m: { id?: string }) => m?.id).filter((id: unknown) => typeof id === 'string' && id.trim())
  return [...new Set(ids)]
}

export function modelChoices(ids: string[], recommended: string[]) {
  const priority = (id: string) => /vision|-vl|flash|k2\.5|k3/i.test(id) ? 0
    : /gemini|gpt-[456]|qwen[34]|doubao|claude/i.test(id) ? 1 : 2
  return ids.filter(id => !recommended.includes(id) && !/embedding|tts|whisper|rerank|moderation/i.test(id))
    .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b, 'en', { numeric: true }))
}

/** 读取图片文件并压缩为 JPEG dataURL（最长边 1600px） */
export function fileToDataUrl(file: File | Blob, maskCodes = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) return reject(new Error('canvas 不可用'))
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const encode = () => canvas.toDataURL('image/jpeg', 0.92)
      if (!maskCodes) return resolve(encode())
      import('./maskCodes').then(({ maskTicketCodes }) => maskTicketCodes(ctx))
        .then(() => resolve(encode()))
        .catch(() => reject(new Error('票码遮挡失败，未上传截图，请重试或使用本地 OCR')))
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')) }
    img.src = url
  })
}

const PROMPT = `这是一张电影取票/购票页面的截图（可能来自淘票票、猫眼、影院小程序或取票机照片）。请提取观影信息，严格只输出 JSON，不要输出任何其他文字：

{
  "title": "影片名（字符串）",
  "date": "放映日期，格式 YYYY.MM.DD（月日不足两位补零），如 2026.03.15（字符串）",
  "format": "影片拷贝版本，优先从这些值中选：${FORMAT_OPTIONS.join('、')}（字符串）",
  "city": "影院所在城市，无法确定填空字符串",
  "cinema": "影院全称，含分店名（字符串）",
  "hall": "影厅名称（字符串）",
  "seat": "座位，如 5排13座；多张票用空格分隔（字符串）",
  "price": "实际支付总价的数字，不含货币符号；截图中只有积分/通兑/兑换码而无金额时填 null",
  "currency": "price 的币种代码，从 ${CURRENCIES.join('、')} 中选；人民币填 CNY，港币填 HKD，以此类推；无法确定填 CNY",
  "note": "有价值的信息：点映、路演、观影团、国语配音等，没有则填 null",
  "special": "特效厅标注，仅当影厅为特效厅时填写，优先从这些值中选：${SPECIAL_HALL_OPTIONS.join('、')}；普通厅填 null"
}

注意：
- date 是放映日期，不是购票日期；只有月日没有年份时，结合截图中的购票时间或当前年份推断
- format 注意区分新旧标注：票面写「杜比影院」也按新标注填「杜比视界 2D / 杜比视界 3D」
- 无法确定的字段：字符串填 ""，price/note/special 填 null`

/** 调用所选视觉模型，从截图提取观影信息 */
export async function extractFromImage(dataUrl: string): Promise<Partial<MovieDraft>> {
  const provider = getProvider()
  const apiKey = getApiKey(provider)
  if (!apiKey) throw new Error('NO_API_KEY')

  if (!provider.baseUrl) throw new Error('请在设置中填写有效的 Base URL')
  const model = getModel(provider)
  if (!model) throw new Error('请在设置中填写视觉模型 ID')
  const locked = /thinking|reasoner|k2\.\d|k3|\bo[134](-|$)|gpt-[56]/i.test(model)
  const request = (temperature: number) => send(provider, apiKey, model, dataUrl, temperature)
  let res = await request(locked ? 1 : 0.1)
  if (res.status === 400 && !locked) {
    const text = await res.clone().text().catch(() => '')
    if (/temperature/i.test(text)) res = await request(1)
    else return throwHttpError(res.status, text)
  }

  if (res.status === 401) throw new Error(`${provider.name} API Key 无效，请检查设置`)
  if (res.status === 404) {
    throw new Error(`模型「${model}」不存在或无权限，请检查接口地址和模型 ID`, { cause: 'MODEL_NOT_FOUND' })
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`识别请求失败（${res.status}）${text.slice(0, 120)}`)
  }

  const data = await res.json()
  const content: string = data?.choices?.[0]?.message?.content ?? ''
  return parseExtraction(content)
}

function throwHttpError(status: number, text: string): never {
  throw new Error(`识别请求失败（${status}）${text.slice(0, 120)}`)
}

function send(provider: VisionProvider, apiKey: string, model: string, dataUrl: string, temperature: number) {
  return fetch(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: dataUrl } },
            { type: 'text', text: `今天是 ${new Date().toLocaleDateString('zh-CN')}。\n${PROMPT}` },
          ],
        },
      ],
    }),
  })
}

function parseExtraction(content: string): Partial<MovieDraft> {
  const cleaned = content.replace(/```(?:json)?/gi, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('模型未返回有效结果，请换一张更清晰的截图')
  let obj: Record<string, unknown>
  try {
    obj = JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    throw new Error('结果解析失败，请重试')
  }
  const str = (k: string) => (typeof obj[k] === 'string' ? (obj[k] as string).trim() : '')
  const price = typeof obj.price === 'number' && Number.isFinite(obj.price) ? obj.price : null
  const cur = str('currency').toUpperCase()
  return {
    title: str('title'),
    date: str('date'),
    format: str('format') || '2D',
    region: str('city'),
    cinema: str('cinema'),
    hall: str('hall'),
    seat: str('seat'),
    price,
    currency: (CURRENCIES as readonly string[]).includes(cur) ? cur : 'CNY',
    note: str('note') || null,
    special: str('special') || null,
  }
}
