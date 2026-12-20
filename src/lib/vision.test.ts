import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CUSTOM_BASE_STORAGE, PROVIDERS, PROVIDER_STORAGE, availableModels, extractFromImage,
  getModel, getProvider, modelChoices, normalizeBaseUrl, visionConfigured,
} from './vision'
import { getOcrMode, OCR_MODE_STORAGE } from './ocr'
import { importSettings } from './settings'

const storage = new Map<string, string>()
const request = vi.fn()
beforeEach(() => {
  storage.clear()
  request.mockReset()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  })
  vi.stubGlobal('fetch', request)
})

describe('票根识别设置', () => {
  it('新用户默认本地，已有 Kimi Key 和自选模型继续生效，显式本地模式优先', () => {
    expect(getOcrMode()).toBe('local')
    storage.set('movie-db-apikey', 'legacy')
    storage.set('movie-db-model', 'kimi-k3')
    expect(getOcrMode()).toBe('ai')
    expect(getProvider().id).toBe('moonshot')
    expect(getModel()).toBe('kimi-k3')
    storage.set(OCR_MODE_STORAGE, 'local')
    expect(getOcrMode()).toBe('local')
  })

  it('六家预设和自定义接口各自存取 Key 与模型', () => {
    expect(PROVIDERS.map(p => p.id)).toEqual(['deepseek', 'moonshot', 'qwen', 'ark', 'gemini', 'openai', 'custom'])
    for (const p of PROVIDERS) {
      storage.set(PROVIDER_STORAGE, p.id)
      expect(visionConfigured()).toBe(false)
      expect(getModel()).toBe(p.defaultModel)
      storage.set(p.keyStorage, 'example')
      storage.set(p.modelStorage, 'custom-model')
    }
    expect(visionConfigured()).toBe(false)
    storage.set(CUSTOM_BASE_STORAGE, 'http://localhost:8080/v1')
    expect(visionConfigured()).toBe(true)
  })

  it('兼容粘贴完整路径与末尾斜杠', () => {
    for (const suffix of ['/chat/completions/', '/models', '///']) {
      expect(normalizeBaseUrl(' https://example.com/api/v1' + suffix)).toBe('https://example.com/api/v1')
    }
    expect(normalizeBaseUrl('example.com')).toBe('')
  })

  it('使用编辑中的 Key 获取模型，优先视觉模型并过滤重复与非对话模型', async () => {
    request.mockResolvedValue(Response.json({ data: ['text', 'test-vl', 'test-vl', 'tts-1', 'suggested'].map(id => ({ id })) }))
    const ids = await availableModels('https://example.com/v1', ' draft ', new AbortController().signal)
    expect(request.mock.calls[0][0]).toBe('https://example.com/v1/models')
    expect(request.mock.calls[0][1].headers.Authorization).toBe('Bearer draft')
    expect(modelChoices(ids, ['suggested'])).toEqual(['test-vl', 'text'])
  })

  it('接口拒绝 Key 或只返回 HTML 时不显示检查成功', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response('<html>'))
    const check = () => availableModels('https://example.com', 'test', new AbortController().signal)
    await expect(check()).rejects.toThrow('Key 无效')
    await expect(check()).rejects.toThrow()
  })

  it('导入设置后使用自定义接口和模型，识别结果包含城市', async () => {
    importSettings(JSON.stringify({ _type: 'movie-db-settings', data: {
      [PROVIDER_STORAGE]: 'custom', [CUSTOM_BASE_STORAGE]: 'https://example.com/v1/models',
      'movie-db-custom-key': 'test', 'movie-db-custom-model': 'gpt-5-test',
    } }))
    request.mockResolvedValue(Response.json({ choices: [{ message: { content: '{"city":"杭州"}' } }] }))
    expect((await extractFromImage('data:image/jpeg;base64,')).region).toBe('杭州')
    const [url, options] = request.mock.calls[0]
    expect(url).toBe('https://example.com/v1/chat/completions')
    expect(JSON.parse(options.body)).toMatchObject({ model: 'gpt-5-test', temperature: 1 })
  })
})
