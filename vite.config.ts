import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'
// @ts-expect-error 纯 JS 模块，无类型声明
import { handleDavProxy } from './davProxy.js'

// 开发环境与 worker.js 生产路径同款的 WebDAV 代理中间件；
// 白名单从环境变量 WEBDAV_HOSTS 读（如 WEBDAV_HOSTS=localhost:8787 npm run dev）
function davProxyDev(): Plugin {
  return {
    name: 'dav-proxy-dev',
    configureServer(server) {
      server.middlewares.use('/dav-proxy', (req, res) => {
        void (async () => {
          const chunks: Buffer[] = []
          for await (const c of req) chunks.push(c as Buffer)
          const body = Buffer.concat(chunks)
          const request = new Request('http://localhost/dav-proxy', {
            method: req.method,
            body: body.length > 0 ? body : undefined,
          })
          const response = await handleDavProxy(request, { WEBDAV_HOSTS: process.env.WEBDAV_HOSTS || '' })
          res.statusCode = response.status
          response.headers.forEach((v: string, k: string) => res.setHeader(k, v))
          res.end(Buffer.from(await response.arrayBuffer()))
        })().catch(err => {
          res.statusCode = 500
          res.end(String(err))
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  base: './',
  // inspectAttr 给每个元素注入源码路径属性，仅开发调试用，不进生产包
  plugins: [command === 'serve' && inspectAttr(), command === 'serve' && davProxyDev(), react()],
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
