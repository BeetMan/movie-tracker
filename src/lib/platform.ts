/**
 * 平台能力检测：网页 / Capacitor 手机壳 / Tauri 桌面壳共享同一套前端，
 * 差异（相机、传输层、状态栏等）都按壳类型分流。
 */
import { Capacitor } from '@capacitor/core'

/** Capacitor 手机/平板原生壳（iOS、Android） */
export function isCapacitorShell(): boolean {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}

/** Tauri 桌面壳（macOS、Windows）：webview 里注入了 __TAURI_INTERNALS__ */
export function isTauriShell(): boolean {
  try {
    return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
  } catch {
    return false
  }
}

/** 任意原生壳（手机或桌面） */
export function isNativeShell(): boolean {
  return isCapacitorShell() || isTauriShell()
}

/** 能否不经过代理直连 WebDAV：手机/桌面的原生 HTTP 栈都没有浏览器 CORS 限制 */
export function canDirectDAV(): boolean {
  return isNativeShell()
}

/** 文案里「数据存在哪」的说法：原生 App 说「这台设备」，网页说「这个浏览器」 */
export function localPlace(): string {
  return isNativeShell() ? '这台设备' : '这个浏览器'
}
