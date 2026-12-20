import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { availableModels, modelChoices, type VisionProvider } from '@/lib/vision'
import { checkTmdb, omdbRatings } from '@/lib/ratings'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface VisionOptions {
  provider: VisionProvider
  model: string
  onModel: (model: string) => void
}

type Props = { apiKey: string } & (
  | { service: 'vision'; base: string; options: VisionOptions }
  | { service: 'TMDB' | 'OMDb' }
)

export default function KeyCheck(props: Props) {
  const { service } = props
  const key = props.apiKey.trim()
  const base = props.service === 'vision' ? props.base : ''
  const [result, setResult] = useState<{ models?: string[]; error?: string; loading?: boolean }>({})
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [key, base, service])
  const [previous, setPrevious] = useState({ key, base })
  if (previous.key !== key || previous.base !== base) {
    setPrevious({ key, base })
    setResult({})
  }

  async function check() {
    const controller = new AbortController()
    request.current = controller
    const timer = setTimeout(() => controller.abort('timeout'), 20000)
    setResult({ loading: true })
    try {
      const { signal } = controller
      let models: string[] = []
      if (service === 'vision') models = await availableModels(base, key, signal)
      else if (service === 'TMDB') await checkTmdb(key, signal)
      else await omdbRatings(key, 'tt0111161', signal)
      if (!signal.aborted) setResult({ models })
    } catch (e) {
      if (controller.signal.reason === 'timeout') setResult({ error: '检查超时，请稍后再试' })
      else if (!controller.signal.aborted) setResult({ error: e instanceof TypeError
        ? '连接失败，请检查网络、接口地址和浏览器跨域权限'
        : e instanceof SyntaxError ? '接口未返回 JSON，请检查地址' : (e as Error).message })
    } finally { clearTimeout(timer) }
  }

  const { models, error, loading } = result
  return <div className="mt-2 space-y-3">
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={!key || (service === 'vision' && !base) || loading}
        onClick={check}>{loading ? '检查中…' : '检查 Key'}</Button>
      <span role="status" className={`break-all text-xs ${error ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-400'}`}>
        {error ?? (models && (service === 'vision' ? `已获取 ${models.length} 个模型` : 'Key 可用'))}
      </span>
    </div>
    {props.service === 'vision' && <Models {...props.options} ids={models} />}
  </div>
}

function Models({ provider, model, onModel, ids }: VisionOptions & { ids?: string[] }) {
  const [expanded, setExpanded] = useState(false)
  const selected = model.trim() || provider.defaultModel
  const choices = modelChoices(ids ?? [], provider.models)
  function chips(items: string[]) {
    return <div className="mt-1.5 flex flex-wrap gap-1.5">
      {items.map(id => <button key={id} type="button" aria-pressed={id === selected} onClick={() => onModel(id)}
        className="max-w-full break-all rounded-xl bg-muted px-2.5 py-1 font-mono text-xs hover:bg-accent aria-pressed:bg-amber-400/20 aria-pressed:text-amber-700 dark:aria-pressed:text-amber-300">{id}</button>)}
    </div>
  }
  return <>
    <div>
      <Label htmlFor="vision-model" className="mb-1.5 block text-xs text-muted-foreground">视觉模型 ID</Label>
      <Input id="vision-model" value={model} onChange={e => onModel(e.target.value)} autoCapitalize="none" spellCheck={false}
        placeholder={provider.defaultModel || '选择或填写支持图片输入的模型 ID'} />
      {ids && selected && ids.length > 0 && !ids.includes(selected) &&
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">账号列表中没有此模型，请确认模型 ID 或选择其他模型。</p>}
    </div>
    {!!provider.models.length && <div className="text-xs text-muted-foreground">推荐视觉模型 · 留空使用 {provider.defaultModel}{chips(provider.models)}</div>}
    {!!choices.length && <div className="text-xs text-muted-foreground">
      账号可用模型（{choices.length}）· 请选择支持图片的模型
      {choices.length > 12 && <button className="ml-2 underline" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '展开全部'}</button>}
      {chips(expanded ? choices : choices.slice(0, 12))}
    </div>}
  </>
}
