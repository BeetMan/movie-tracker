// 静态资产部署在子路径下时，资产键是根相对的，
// 这个脚本把请求路径的子路径前缀剥掉再转交 ASSETS。
// 前缀通过 wrangler.toml 的 [vars] BASE_PATH 配置（如 "/movie"），不写死。
import { handleDavProxy } from './davProxy.js'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const base = env.BASE_PATH || '/movie'
    // /movie → 301 到 /movie/，规范 URL（相对路径资产、路由匹配都依赖它）
    if (url.pathname === base) {
      return Response.redirect(url.origin + base + '/' + url.search, 301)
    }
    if (url.pathname.startsWith(base + '/')) {
      url.pathname = url.pathname.slice(base.length)
    }
    // WebDAV 同步代理：只在 wrangler.toml [vars] 配了 WEBDAV_HOSTS 白名单时启用
    if (url.pathname === '/dav-proxy') {
      return handleDavProxy(request, env)
    }
    // 隐私政策静态页：构造不带 Sec-Fetch-Mode: navigate 的内部请求，避免被 SPA 回退拦成 index.html
    if (url.pathname === '/privacy' || url.pathname === '/privacy/' || url.pathname === '/privacy.html') {
      return env.ASSETS.fetch(new Request(new URL('/privacy', url.origin)))
    }
    const res = await env.ASSETS.fetch(new Request(url.toString(), request))
    // Assets 对 .html 等路径会返回根相对跳转（如 /privacy），补回子路径前缀避免跳出 /movie
    const loc = res.headers.get('Location')
    if (res.status >= 300 && res.status < 400 && loc && loc.startsWith('/') && !loc.startsWith(base + '/')) {
      const headers = new Headers(res.headers)
      headers.set('Location', base + loc)
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
    }
    return res
  },
}
