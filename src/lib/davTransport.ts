/**
 * WebDAV 传输层：把「怎么把请求发到 WebDAV 服务器」从同步逻辑里剥出来，
 * 各平台一个实现（合并逻辑共用，见 webdav.ts）：
 * - 网页版：经同源 /dav-proxy 中转（浏览器直连不了 WebDAV，服务端不发 CORS 头）
 * - Capacitor 原生壳（手机/平板 App）：CapacitorHttp 用原生网络栈直连，没有 CORS 限制
 *
 * 传输内容只有同步用的加密信封（纯 ASCII JSON），所以按文本传递即可，无需二进制。
 */
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core'
import { isCapacitorShell, isTauriShell } from '@/lib/platform'
import { utf8ToB64, b64ToUtf8 } from '@/lib/syncCrypto'

export interface DavTransportRequest {
  method: string
  url: string
  auth: string
  bodyText?: string
  /** PUT 原样回传上次 GET 的 ETag（含坚果云裸版本号），首次创建用 * */
  condition?: string
}

export interface DavTransportResponse {
  status: number
  bodyText: string
  etag?: string
}

export interface DavTransport {
  request(req: DavTransportRequest): Promise<DavTransportResponse>
}


/** 代理入口：与本页同源同目录（/movie/ 部署时就是 /movie/dav-proxy） */
export function proxyUrl(): string {
  return new URL('dav-proxy', window.location.href).toString()
}

/** 网页版：/dav-proxy 中转。代理协议是 base64 JSON，文本在这里进出处做编解码 */
export const proxyTransport: DavTransport = {
  async request({ method, url, auth, bodyText, condition }) {
    let res: Response
    try {
      res = await fetch(proxyUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          url,
          method,
          auth,
          condition,
          body: bodyText === undefined ? undefined : utf8ToB64(bodyText),
        }),
      })
    } catch {
      throw new Error('无法连接同步代理，请检查网络')
    }
    let payload: { status?: number; body?: string; etag?: string }
    try {
      if (!res.headers.get('content-type')?.includes('application/json')) throw new Error()
      payload = await res.json()
    } catch {
      throw new Error('同步代理返回异常：当前部署可能未启用同步（需要在 wrangler.toml 配置 WEBDAV_HOSTS）')
    }
    if (typeof payload.status !== 'number' || typeof payload.body !== 'string') {
      throw new Error('同步代理返回异常')
    }
    return { status: payload.status, etag: payload.etag, bodyText: payload.body ? b64ToUtf8(payload.body) : '' }
  },
}

interface DavHttpPlugin {
  request(opts: { url: string; method: string; headers: Record<string, string>; data?: string }): Promise<{ status: number; data: string; etag?: string }>
}
/** 自定义 Android 原生插件（OkHttp）：iOS 上不存在但 registerPlugin 是惰性的，不调用就无副作用 */
const DavHttp = registerPlugin<DavHttpPlugin>('DavHttp')

/**
 * 原生壳直连 WebDAV，不经过任何中转。
 * Android 必须走自定义插件（OkHttp）：系统 HttpURLConnection（CapacitorHttp 底层）
 * 只放行标准方法，WebDAV 建目录的 MKCOL 会抛异常；iOS 的 URLSession 无此限制，继续用 CapacitorHttp。
 */
export const nativeTransport: DavTransport = {
  async request({ method, url, auth, bodyText, condition }) {
    const headers: Record<string, string> = { authorization: auth }
    if (condition) headers[condition === '*' ? 'if-none-match' : 'if-match'] = condition
    if (bodyText !== undefined) headers['content-type'] = 'application/octet-stream'
    if (Capacitor.getPlatform() === 'android') {
      try {
        const res = await DavHttp.request({ url, method, headers, data: bodyText })
        return { status: res.status, etag: res.etag, bodyText: typeof res.data === 'string' ? res.data : '' }
      } catch {
        throw new Error('无法连接 WebDAV 服务器，请检查地址与网络')
      }
    }
    let res
    try {
      res = await CapacitorHttp.request({
        method,
        url,
        headers,
        data: bodyText,
        responseType: 'text',
      })
    } catch (err) {
      // 原生层对非 2xx 也可能 reject（视版本），尽量从错误里取响应；取不到按网络错误
      const e = err as { status?: number; data?: unknown }
      if (typeof e?.status === 'number') {
        return { status: e.status, bodyText: typeof e.data === 'string' ? e.data : '' }
      }
      throw new Error('无法连接 WebDAV 服务器，请检查地址与网络')
    }
    const etag = Object.entries(res.headers).find(([k]) => k.toLowerCase() === 'etag')?.[1]
    return { status: res.status, etag, bodyText: typeof res.data === 'string' ? res.data : '' }
  },
}

/** Tauri 桌面壳：tauri-plugin-http 用 Rust 侧 reqwest 发请求，同样没有 CORS 限制 */
export const tauriTransport: DavTransport = {
  async request({ method, url, auth, bodyText, condition }) {
    const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http')
    const headers: Record<string, string> = { authorization: auth }
    if (condition) headers[condition === '*' ? 'if-none-match' : 'if-match'] = condition
    if (bodyText !== undefined) headers['content-type'] = 'application/octet-stream'
    let res: Response
    try {
      res = await tauriFetch(url, { method, headers, body: bodyText })
    } catch {
      throw new Error('无法连接 WebDAV 服务器，请检查地址与网络')
    }
    return { status: res.status, etag: res.headers.get('etag') ?? undefined, bodyText: await res.text() }
  },
}

/** 当前平台该用的传输实现 */
export function getDavTransport(): DavTransport {
  if (isTauriShell()) return tauriTransport
  if (isCapacitorShell()) return nativeTransport
  return proxyTransport
}
