import type { CapacitorConfig } from '@capacitor/cli'

// 手机版（iOS/Android）外壳：包的是 npm run build 的产物 dist/
// 数据仍在 WebView 的 localStorage，同步走 CapacitorHttp 原生直连 WebDAV（不经代理）
const config: CapacitorConfig = {
  appId: 'ng.beetya.movietracker',
  appName: '观影数据库',
  webDir: 'dist',
  // 原生壳里不需要统计脚本与外链，保持与网页一致即可，暂不覆写
}

export default config
