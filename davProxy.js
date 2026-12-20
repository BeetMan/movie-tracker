// WebDAV 同源代理：浏览器直连不了 WebDAV 服务器（对方不发 CORS 头），
// 由部署者自己的 Worker 中转。worker.js（生产）与 vite.config.ts（开发）共用本模块。
//
// 防滥用（谁都能用的代理就是公开跳板）：
// - 目标 host 必须在 WEBDAV_HOSTS 白名单里（wrangler.toml [vars]，逗号分隔）
// - 只允许 https（localhost/127.0.0.1 允许 http，供开发调试）
// - 只允许 WebDAV 用的几个方法；不跟随重定向（防止借跳转绕过白名单）
// - 请求 / 响应体限 15MB（同步文件实际只有几十到几百 KB）

const ALLOWED_METHODS = new Set(['GET', 'PUT', 'MKCOL', 'DELETE', 'HEAD'])
const MAX_BODY = 15 * 1024 * 1024

function parseHosts(env) {
  return String(env.WEBDAV_HOSTS || '')
    .split(',')
    .map(h => h.trim().toLowerCase())
    .filter(Boolean)
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function isLoopback(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

export async function handleDavProxy(request, env) {
  const hosts = parseHosts(env)

  // 可用性探测：前端用它决定要不要显示同步功能
  if (request.method === 'GET') {
    return hosts.length > 0 ? json({ enabled: true }) : new Response('not found', { status: 404 })
  }
  if (request.method !== 'POST') {
    return new Response('method not allowed', { status: 405 })
  }
  if (hosts.length === 0) return new Response('not found', { status: 404 })

  let payload
  try {
    payload = await request.json()
  } catch {
    return json({ error: 'bad request' }, 400)
  }
  const { url, method, auth, body, condition } = payload ?? {}

  // 方法白名单
  if (!ALLOWED_METHODS.has(method)) return json({ error: 'method not allowed' }, 405)

  // 目标校验：https（或 loopback 的 http）+ host 白名单（host 含非默认端口）
  let target
  try {
    target = new URL(url)
  } catch {
    return json({ error: 'bad url' }, 400)
  }
  const protoOk = target.protocol === 'https:' || (target.protocol === 'http:' && isLoopback(target.hostname))
  if (!protoOk || !hosts.includes(target.host.toLowerCase())) {
    return json({ error: 'host not allowed' }, 403)
  }

  // 组装转发请求：只带认证与内容，浏览器来的其他头一律不转发
  let bodyBytes
  if (typeof body === 'string' && body) {
    const bin = atob(body)
    if (bin.length > MAX_BODY) return json({ error: 'body too large' }, 413)
    bodyBytes = Uint8Array.from(bin, c => c.charCodeAt(0))
  }
  const headers = {}
  if (condition) headers[condition === '*' ? 'if-none-match' : 'if-match'] = condition
  if (auth) headers.authorization = auth
  if (bodyBytes) headers['content-type'] = 'application/octet-stream'

  let upstream
  try {
    upstream = await fetch(target.toString(), {
      method,
      headers,
      body: bodyBytes,
      redirect: 'manual', // 不跟随跳转，否则白名单形同虚设
    })
  } catch {
    return json({ error: 'upstream unreachable', status: 502 }, 200)
  }

  const buf = await upstream.arrayBuffer()
  if (buf.byteLength > MAX_BODY) return json({ error: 'response too large', status: 502 }, 200)
  let out = ''
  const bytes = new Uint8Array(buf)
  for (const b of bytes) out += String.fromCharCode(b)
  return json({ status: upstream.status, etag: upstream.headers.get('etag') ?? undefined, body: btoa(out) })
}
