import { isUnknownCinema, type MovieRecord } from '@/types/movie'
import type { CinemaCorrection } from './records'

export type Place = NonNullable<CinemaCorrection['location']>
export type Point = Pick<Place, 'latitude' | 'longitude'>
export interface Site { key: string; name: string; records: MovieRecord[] }

export function viewingCities(records: MovieRecord[]) {
  const cities = new Map<string, Map<string, Site>>()
  for (const record of records) {
    const city = record.region.trim()
    const name = record.cinema.trim()
    if (!city || isUnknownCinema(name)) continue
    const sites = cities.get(city) ?? new Map<string, Site>()
    cities.set(city, sites)
    const site = sites.get(name) ?? { key: city + '\n' + name, name, records: [] as MovieRecord[] }
    site.records.push(record)
    sites.set(name, site)
  }
  return [...cities].map(([name, sites]) => {
    const cinemas = [...sites.values()].sort((a, b) =>
      b.records.length - a.records.length || a.name.localeCompare(b.name, 'zh'))
    for (const site of cinemas) site.records.sort((a, b) => b.date.localeCompare(a.date))
    return { name, cinemas, visits: cinemas.reduce((n, site) => n + site.records.length, 0) }
  }).sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, 'zh'))
}

interface Feature {
  properties: { name?: string; country?: string; state?: string; city?: string; street?: string; housenumber?: string; type?: string }
  geometry: { coordinates: [number, number] }
}

export async function searchPlaces(query: string, signal: AbortSignal, center?: Point, citiesOnly = false): Promise<Place[]> {
  const params = new URLSearchParams({ q: query, limit: '8' })
  if (center) {
    params.set('lat', String(center.latitude))
    params.set('lon', String(center.longitude))
  }
  const response = await fetch('https://photon.komoot.io/api/?' + params, { signal })
  if (!response.ok) throw new Error('地点查询失败')
  const { features }: { features: Feature[] } = await response.json()
  return features.flatMap(({ properties: p, geometry }) => {
    if (!p.name || (citiesOnly && !['city', 'district', 'county', 'state', 'locality'].includes(p.type ?? ''))) return []
    const [longitude, latitude] = geometry.coordinates
    const address = [...new Set([p.country, p.state, p.city, p.street, p.housenumber].filter(Boolean))].join(' ')
    return [{ name: p.name, address, latitude, longitude }]
  })
}
