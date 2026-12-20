import { describe, it, expect, vi, afterEach } from 'vitest'
// @ts-expect-error 仓库根部的纯 JS 模块，无类型声明
import { handleDavProxy } from '../../davProxy.js'
import { utf8ToB64, b64ToUtf8 } from '@/lib/syncCrypto'

const env = { WEBDAV_HOSTS: 'dav.jianguoyun.com, nas.example.com:5006' }

function post(payload: unknown) {
  return new Request('http://localhost/dav-proxy', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('dav-proxy 可用性探测', () => {
  it('配了白名单 GET 返回 enabled:true', async () => {
    const res = await handleDavProxy(new Request('http://localhost/dav-proxy'), env)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ enabled: true })
  })
  it('没配白名单返回 404（同步功能不出现）', async () => {
    const res = await handleDavProxy(new Request('http://localhost/dav-proxy'), { WEBDAV_HOSTS: '' })
    expect(res.status).toBe(404)
  })
})

describe('dav-proxy 安全边界', () => {
  it('白名单外的 host 拒绝（防公开跳板）', async () => {
    const res = await handleDavProxy(post({ url: 'https://evil.com/x', method: 'GET' }), env)
    expect(res.status).toBe(403)
  })
  it('非 https 拒绝（loopback 除外）', async () => {
    expect((await handleDavProxy(post({ url: 'http://dav.jianguoyun.com/x', method: 'GET' }), env)).status).toBe(403)
    expect((await handleDavProxy(post({ url: 'http://192.168.1.1/x', method: 'GET' }), env)).status).toBe(403)
  })
  it('非 WebDAV 方法拒绝', async () => {
    expect((await handleDavProxy(post({ url: 'https://dav.jianguoyun.com/x', method: 'POST' }), env)).status).toBe(405)
  })
  it('带端口的白名单条目精确匹配', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('')))
    expect((await handleDavProxy(post({ url: 'https://nas.example.com:5006/x', method: 'GET' }), env)).status).toBe(200)
    expect((await handleDavProxy(post({ url: 'https://nas.example.com/x', method: 'GET' }), env)).status).toBe(403)
  })
})

describe('dav-proxy 转发行为', () => {
  it('转发方法与认证头，回传上游状态码与 base64 响应体', async () => {
    const upstream = vi.fn(async () => new Response(new TextEncoder().encode('响应体'), { headers: { etag: '"v2"' } }))
    vi.stubGlobal('fetch', upstream)
    const res = await handleDavProxy(post({
      url: 'https://dav.jianguoyun.com/dav/f', method: 'PUT', condition: '"v1"', auth: 'Basic abc', body: utf8ToB64('内容'),
    }), env)
    expect(res.status).toBe(200)
    const out = await res.json() as { status: number; body: string }
    expect(out.status).toBe(200)
    expect(b64ToUtf8(out.body)).toBe('响应体')
    const [target, init] = upstream.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; redirect: string }]
    expect(target).toBe('https://dav.jianguoyun.com/dav/f')
    expect(init.method).toBe('PUT')
    expect(init.headers['if-match']).toBe('"v1"')
    expect(out).toMatchObject({ etag: '"v2"' })
    expect(init.headers.authorization).toBe('Basic abc')
    expect(init.redirect).toBe('manual') // 不跟随重定向，防绕过白名单
  })
  it('上游不可达：200 包装 status:502，由客户端报错', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connect refused') }))
    const res = await handleDavProxy(post({ url: 'https://dav.jianguoyun.com/x', method: 'GET' }), env)
    const out = await res.json() as { status: number }
    expect(res.status).toBe(200)
    expect(out.status).toBe(502)
  })
})
