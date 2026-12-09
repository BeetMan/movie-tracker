/**
 * WebDAV 同步：远端只存一个加密文件 movie-tracker/snapshot.json.enc。
 * 同步 = 下载远端快照 → mergeSnapshots 三方合并（交换律，两端收敛）→ 上传合并结果。
 *
 * 浏览器无法直连 WebDAV（服务器基本都不发 CORS 头），所有请求走
 * 同源 Worker 代理 dav-proxy（见 worker.js / davProxy.js）。
 */
import { mergeSnapshots, parseSnapshot, SchemaTooNewError, type Snapshot } from '@/lib/records'
import { encryptText, decryptText, utf8ToB64, b64ToUtf8, SyncDecryptError } from '@/lib/syncCrypto'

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
    }
  } catch {
    return null
  }
}

export function saveSyncConfig(config: SyncConfig) {
  localStorage.setItem(SYNC_CONFIG_STORAGE, JSON.stringify(config))
}

export function clearSyncConfig() {
  localStorage.removeItem(SYNC_CONFIG_STORAGE)
}

/** 代理入口：与本页同源同目录（/movie/ 部署时就是 /movie/dav-proxy） */
function proxyUrl(): string {
  return new URL('dav-proxy', window.location.href).toString()
}

/** 探测部署是否启用了同步代理（自部署在 wrangler.toml 配了 WEBDAV_HOSTS 才可用） */
export async function probeSyncEnabled(): Promise<boolean> {
  try {
    const res = await fetch(proxyUrl(), { method: 'GET' })
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return false
    const o = await res.json() as { enabled?: boolean }
    return o.enabled === true
  } catch {
    return false
  }
}

export class SyncError extends Error {}

interface DavResponse {
  status: number
  body: string // base64
}

/** 经代理发一个 WebDAV 请求；path 相对于 config.url，body 为 UTF-8 文本 */
async function davRequest(config: SyncConfig, method: string, path: string, bodyText?: string): Promise<DavResponse> {
  const base = config.url.endsWith('/') ? config.url : config.url + '/'
  let target: string
  try {
    target = new URL(path, base).toString()
  } catch {
    throw new SyncError('WebDAV 地址格式不对')
  }
  let res: Response
  try {
    res = await fetch(proxyUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url: target,
        method,
        auth: 'Basic ' + utf8ToB64(`${config.username}:${config.password}`),
        body: bodyText === undefined ? undefined : utf8ToB64(bodyText),
      }),
    })
  } catch {
    throw new SyncError('无法连接同步代理，请检查网络')
  }
  let payload: { status?: number; body?: string }
  try {
    if (!res.headers.get('content-type')?.includes('application/json')) throw new Error()
    payload = await res.json()
  } catch {
    throw new SyncError('同步代理返回异常：当前部署可能未启用同步（需要在 wrangler.toml 配置 WEBDAV_HOSTS）')
  }
  if (payload.status === 502) throw new SyncError('无法连接 WebDAV 服务器，请检查地址是否正确')
  if (typeof payload.status !== 'number' || typeof payload.body !== 'string') {
    throw new SyncError('同步代理返回异常')
  }
  return { status: payload.status, body: payload.body }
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
export async function syncNow(config: SyncConfig, local: Snapshot): Promise<Snapshot> {
  // 目录可能已存在（405/409）或创建成功，都不影响后续
  const mkcol = await davRequest(config, 'MKCOL', REMOTE_DIR + '/')
  if (mkcol.status === 401 || mkcol.status === 403) checkStatus(mkcol.status, '同步失败')

  const get = await davRequest(config, 'GET', REMOTE_FILE)
  let remote: Snapshot | null = null
  if (get.status === 404) {
    remote = null
  } else {
    checkStatus(get.status, '下载远端数据失败')
    const plaintext = await decryptText(b64ToUtf8(get.body), config.passphrase)
    try {
      remote = parseSnapshot(JSON.parse(plaintext))
    } catch (err) {
      if (err instanceof SchemaTooNewError) {
        throw new SyncError('远端数据来自更新版本的应用，请先升级')
      }
      throw new SyncError('远端数据格式无法识别，已中止以防覆盖')
    }
  }

  const merged = remote ? mergeSnapshots(local, remote) : local
  const envelope = await encryptText(JSON.stringify(merged), config.passphrase)
  const put = await davRequest(config, 'PUT', REMOTE_FILE, envelope)
  checkStatus(put.status, '上传失败')
  return merged
}

export { SyncDecryptError }
