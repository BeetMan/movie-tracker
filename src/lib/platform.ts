/**
 * 平台能力检测：是否在 Capacitor 原生壳（手机 App）里运行。
 * 网页版与原生壳共享前端代码，差异（相机、传输层等）都以此分流。
 */
import { Capacitor } from '@capacitor/core'

export function isNativeShell(): boolean {
  try {
    return Capacitor.isNativePlatform()
  } catch {
    return false
  }
}
