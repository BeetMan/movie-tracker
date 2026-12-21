/**
 * WebDAV 同步：远端只存一个加密文件 movie-tracker/snapshot.json.enc。
 * 同步 = 下载远端快照 → mergeSnapshots 三方合并（交换律，两端收敛）→ 上传合并结果。
 *
 * 传输层与平台相关（网页走 /dav-proxy 代理，原生 App 直连），见 davTransport.ts。
 */
import { mergeSyncPayloads, parseSyncPayload, syncPayloadKey, SchemaTooNewError, type SyncPayload } from '@/lib/records'
import { encryptText, decryptText, utf8ToB64 } from '@/lib/syncCrypto'
import { getDavTransport, proxyUrl, type DavTransport } from '@/lib/davTransport'
import { canDirectDAV } from '@/lib/platform'

export const SYNC_CONFIG_STORAGE = 'movie-db-sync-config'
/** 最后一次同步成功的时间戳（毫秒），设置页展示用 */
export const LAST_SYNC_KEY = 'movie-db-last-sync'

/** 远端目录与文件名（相对于用户填的 WebDAV 地址） */
const REMOTE_DIR = 'movie-tracker'
const REMOTE_FILE = `${REMOTE_DIR}/snapshot.json.enc`

export interface SyncConfig {
  /** WebDAV 服务器根地址，如 https://dav.jianguoyun.com/dav/ */
  url: string
  username: string
  /** 应用密码（坚果云等用单独的应用密码，不是登录密码） */
  password: string
  /** 加密口令，只存在于本地，所有设备要填同一个 */
  passphrase: string
  autoSync: boolean
  /** 是否随 WebDAV 加密同步 TMDB / OMDb API Key（默认关闭，需手动开启） */
  syncApiKeys?: boolean
}

export function loadSyncConfig(): SyncConfig | null {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_STORAGE)
    if (!raw) return null
    const o = JSON.parse(raw) as Partial<SyncConfig>
    if (!o.url || !o.username || !o.password || !o.passphrase) return null
    return {
      url: String(o.url),
      username: String(o.username),
      password: String(o.password),
      passphrase: String(o.passphrase),
      autoSync: o.autoSync === true,
      syncApiKeys: o.syncApiKeys === true,
    }
  } catch {
    return null
  }
}

/** 下载或加密期间可能已换账号、口令或同步范围。 */
export function checkSyncConfig(config: SyncConfig) {
  const current = loadSyncConfig()
  if (current?.url !== config.url || current.username !== config.username ||
      current.passphrase !== config.passphrase || current.syncApiKeys !== config.syncApiKeys) {
    throw new Error('WebDAV 同步设置已更改，请重新同步')
  }
}

export function saveSyncConfig(config: SyncConfig) {
  localStorage.setItem(SYNC_CONFIG_STORAGE, JSON.stringify(config))
}

export function clearSyncConfig() {
  localStorage.removeItem(SYNC_CONFIG_STORAGE)
}

/**
 * 探测当前平台能不能同步：原生壳永远可以（直连）；
 * 网页版看部署有没有启用代理（自部署在 wrangler.toml 配了 WEBDAV_HOSTS 才可用）。
 */
export async function probeSyncEnabled(): Promise<boolean> {
  if (canDirectDAV()) return true
  try {
    const res = await fetch(proxyUrl(), { method: 'GET' })
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return false
    const o = await res.json() as { enabled?: boolean }
    return o.enabled === true
  } catch {
    return false
  }
}

/** 相对时间：刚刚 / n 分钟前 / n 小时前 / 日期 */
export function fmtSyncTime(ts: number): string {
  if (!ts) return ''
  const min = Math.round((Date.now() - ts) / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  if (min < 60 * 24) return `${Math.round(min / 60)} 小时前`
  return new Date(ts).toLocaleDateString()
}

export class SyncError extends Error {}

/** 经传输层发一个 WebDAV 请求；path 相对于 config.url，body 为 UTF-8 文本 */
async function davRequest(config: SyncConfig, transport: DavTransport, method: string, path: string, bodyText?: string, condition?: string) {
  const base = config.url.endsWith('/') ? config.url : config.url + '/'
  let target: string
  try {
    target = new URL(path, base).toString()
  } catch {
    throw new SyncError('WebDAV 地址格式不对')
  }
  const auth = 'Basic ' + utf8ToB64(`${config.username}:${config.password}`)
  let res
  try {
    res = await transport.request({ method, url: target, auth, bodyText, condition })
  } catch (err) {
    throw new SyncError(err instanceof Error ? err.message : '网络错误')
  }
  if (res.status === 502) throw new SyncError('无法连接 WebDAV 服务器，请检查地址是否正确')
  return res
}

function checkStatus(status: number, what: string) {
  if (status === 401 || status === 403) throw new SyncError(`${what}：账号或应用密码不对（${status}）`)
  if (status < 200 || status >= 300) throw new SyncError(`${what}：服务器返回 ${status}`)
}

/**
 * 执行一次同步：本地快照与远端合并，上传合并结果，返回应应用的合并快照。
 * 远端是首次同步（404）时直接以本地为准上传。
 * 远端文件解密失败 / 版本过新时不覆盖，抛错交给用户处理。
 */
export async function syncNow(
  config: SyncConfig,
  local: SyncPayload,
  transport: DavTransport = getDavTransport(),
  beforeUpload?: () => void,
): Promise<SyncPayload> {
  // 目录可能已存在（405/409）或创建成功，都不影响后续
  const mkcol = await davRequest(config, transport, 'MKCOL', REMOTE_DIR + '/')
  if (mkcol.status === 401 || mkcol.status === 403) checkStatus(mkcol.status, '同步失败')

  for (let attempt = 0; attempt < 3; attempt++) {
    const get = await davRequest(config, transport, 'GET', REMOTE_FILE)
    let merged = local
    let condition = '*'
    if (get.status !== 404) {
      checkStatus(get.status, '下载远端数据失败')
      const plaintext = await decryptText(get.bodyText, config.passphrase)
      let remote: SyncPayload
      try {
        remote = parseSyncPayload(JSON.parse(plaintext))
      } catch (err) {
        if (err instanceof SchemaTooNewError) throw new SyncError('远端数据来自更新版本的应用，请先升级')
        throw new SyncError('远端数据格式无法识别，已中止以防覆盖')
      }
      merged = mergeSyncPayloads(remote, local)
      if (syncPayloadKey(merged) === syncPayloadKey(remote)) return merged
      const etag = get.etag?.replace(/^[ \t]+|[ \t]+$/g, '') ?? ''
      const strong = /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag)
      // 坚果云的裸版本号按原值发回 If-Match，补引号会改变条件。
      const nutstore = new URL(config.url).hostname === 'dav.jianguoyun.com' &&
        !/^W\//i.test(etag) && /^[A-Za-z0-9._~+/=-]+$/.test(etag)
      if (!strong && !nutstore) {
        throw new SyncError('网盘或代理未返回可用的文件版本号（ETag），为避免覆盖其他设备的更改，已停止上传')
      }
      condition = etag
    }
    const envelope = await encryptText(JSON.stringify(merged), config.passphrase)
    beforeUpload?.()
    const put = await davRequest(config, transport, 'PUT', REMOTE_FILE, envelope, condition)
    if (put.status === 412) continue
    checkStatus(put.status, '上传失败')
    return merged
  }
  throw new SyncError('其他设备正在更新观影记录，请稍后重新同步')
}

export { SyncDecryptError } from '@/lib/syncCrypto'
