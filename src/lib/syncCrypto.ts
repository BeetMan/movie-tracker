/**
 * 同步加密：口令经 PBKDF2 派生 AES-GCM 密钥，快照加密后才上传 WebDAV。
 * 网盘与中转服务器只能看到密文；口令不离开设备，丢失后密文无法找回。
 *
 * 文件格式（JSON 文本）：每次加密都用新的随机 salt 与 iv，自包含可独立解密：
 * { v: 1, iter, salt, iv, data }（后三项为 base64）
 */

const ITERATIONS = 210_000
const KEY_LENGTH = 256

/** 口令错误或文件损坏（AES-GCM 认证失败 / 信封格式不对） */
export class SyncDecryptError extends Error {
  constructor() {
    super('解密失败：加密口令不对，或同步文件已损坏')
  }
}

export function b64encode(buf: Uint8Array): string {
  let s = ''
  for (const b of buf) s += String.fromCharCode(b)
  return btoa(s)
}

export function b64decode(s: string): Uint8Array {
  const bin = atob(s)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  return buf
}

/** 文本的 UTF-8 base64（btoa 不能直接处理非 latin1 字符） */
export function utf8ToB64(text: string): string {
  return b64encode(new TextEncoder().encode(text))
}

export function b64ToUtf8(b64: string): string {
  return new TextDecoder().decode(b64decode(b64))
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: KEY_LENGTH },
    false,
    ['encrypt', 'decrypt']
  )
}

/** 加密文本，输出口自包含的 JSON 信封 */
export async function encryptText(plaintext: string, passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, ITERATIONS)
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext)
  )
  return JSON.stringify({ v: 1, iter: ITERATIONS, salt: b64encode(salt), iv: b64encode(iv), data: b64encode(new Uint8Array(data)) })
}

/** 解密 JSON 信封；口令错误或内容被篡改/损坏时抛 SyncDecryptError */
export async function decryptText(envelope: string, passphrase: string): Promise<string> {
  try {
    const o = JSON.parse(envelope) as Record<string, unknown>
    if (typeof o.salt !== 'string' || typeof o.iv !== 'string' || typeof o.data !== 'string') throw new Error()
    const iter = typeof o.iter === 'number' && o.iter > 0 ? o.iter : ITERATIONS
    const key = await deriveKey(passphrase, b64decode(o.salt), iter)
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64decode(o.iv) as BufferSource },
      key,
      b64decode(o.data) as BufferSource
    )
    return new TextDecoder().decode(plain)
  } catch {
    throw new SyncDecryptError()
  }
}
