import { getTmdbKey } from './tmdb'

export const OMDB_KEY_STORAGE = 'movie-db-omdb-key'

export async function checkTmdb(key: string, signal: AbortSignal) {
  const res = await fetch('https://api.tmdb.org/3/configuration?api_key=' + encodeURIComponent(key), { signal })
  if (res.status === 401) throw new Error(key.startsWith('eyJ') ? '这里需要 32 位 v3 API Key，请勿使用 v4 读取令牌' : 'TMDB API Key 无效')
  if (!res.ok) throw new Error(`TMDB 请求失败（HTTP ${res.status}）`)
}

export async function omdbRatings(key: string, id: string, signal: AbortSignal): Promise<string[]> {
  const params = new URLSearchParams({ apikey: key, i: id })
  const res = await fetch('https://www.omdbapi.com/?' + params, { signal })
  const data = await res.json()
  if (/limit/i.test(data.Error)) throw new Error('OMDb 请求额度已用完')
  if (res.status === 401 || /invalid api key/i.test(data.Error)) throw new Error('OMDb Key 无效，新申请的 Key 请先通过邮件激活')
  if (!res.ok || data.Response === 'False') throw new Error('OMDb 暂时无法提供评分')
  const labels: Record<string, string> = { 'Internet Movie Database': 'IMDb', 'Rotten Tomatoes': '烂番茄', Metacritic: 'Metacritic' }
  return (data.Ratings ?? []).map((r: { Source: string; Value: string }) => `${labels[r.Source] ?? r.Source} ${r.Value}`)
}

export async function filmRatings(id: number, signal: AbortSignal): Promise<string[]> {
  const key = getTmdbKey()
  if (!key) return []
  const res = await fetch(`https://api.tmdb.org/3/movie/${id}?api_key=${encodeURIComponent(key)}`, { signal })
  if (!res.ok) return []
  const data = await res.json()
  const ratings = data.vote_count ? [`TMDB ${data.vote_average.toFixed(1)}/10`] : []
  const omdb = localStorage.getItem(OMDB_KEY_STORAGE)
  if (omdb && data.imdb_id) ratings.push(...await omdbRatings(omdb, data.imdb_id, signal).catch(() => []))
  return ratings
}
