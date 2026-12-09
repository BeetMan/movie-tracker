import { describe, it, expect } from 'vitest'
import { encryptText, decryptText, utf8ToB64, b64ToUtf8, SyncDecryptError } from '@/lib/syncCrypto'

describe('encryptText / decryptText', () => {
  it('往返一致：中文与 emoji 不丢字符', async () => {
    const text = '{"records":[{"title":"流浪地球 2 🎬"}]}'
    const encrypted = await encryptText(text, '口令-test')
    expect(encrypted).not.toContain('流浪地球')
    expect(await decryptText(encrypted, '口令-test')).toBe(text)
  })

  it('信封自包含：v/salt/iv/data 齐全且每次随机', async () => {
    const a = JSON.parse(await encryptText('x', 'pw'))
    const b = JSON.parse(await encryptText('x', 'pw'))
    for (const k of ['v', 'iter', 'salt', 'iv', 'data']) expect(a).toHaveProperty(k)
    expect(a.salt).not.toBe(b.salt)
    expect(a.data).not.toBe(b.data)
  })

  it('口令错误抛 SyncDecryptError', async () => {
    const encrypted = await encryptText('secret', '正确口令')
    await expect(decryptText(encrypted, '错误口令')).rejects.toBeInstanceOf(SyncDecryptError)
  })

  it('密文被篡改抛 SyncDecryptError', async () => {
    const o = JSON.parse(await encryptText('secret', 'pw'))
    // 翻转 data 的第一个 base64 字符
    o.data = (o.data[0] === 'A' ? 'B' : 'A') + o.data.slice(1)
    await expect(decryptText(JSON.stringify(o), 'pw')).rejects.toBeInstanceOf(SyncDecryptError)
  })

  it('坏 JSON / 缺字段抛 SyncDecryptError', async () => {
    await expect(decryptText('not json', 'pw')).rejects.toBeInstanceOf(SyncDecryptError)
    await expect(decryptText('{"v":1}', 'pw')).rejects.toBeInstanceOf(SyncDecryptError)
  })
})

describe('utf8ToB64 / b64ToUtf8', () => {
  it('中文往返一致', () => {
    expect(b64ToUtf8(utf8ToB64('用户名:密码€'))).toBe('用户名:密码€')
  })
})
