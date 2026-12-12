import { haversineM } from './supermarketSearch'

export interface Coords {
  latitude: number
  longitude: number
}

interface PhotonReverseFeature {
  properties?: {
    name?: string
    osm_key?: string
    osm_value?: string
    type?: string
    city?: string
    town?: string
    village?: string
    locality?: string
    municipality?: string
    county?: string
    state?: string
    district?: string
    street?: string
  }
  geometry?: { coordinates?: [number, number] }
}

const FOOD_PLACE_VALUES = new Set([
  'restaurant',
  'cafe',
  'fast_food',
  'bar',
  'pub',
  'food_court',
  'biergarten',
  'ice_cream',
  'canteen',
])

interface PhotonResponse {
  features?: PhotonReverseFeature[]
}

/** Build "Condeixa, Coimbra" from Photon reverse properties. */
export function localityLabelFromPhotonProps(
  p: NonNullable<PhotonReverseFeature['properties']>
): string | null {
  const place = (
    p.locality ||
    p.village ||
    p.town ||
    p.city ||
    p.municipality ||
    p.district ||
    ''
  ).trim()
  const region = (p.county || p.state || '').trim()
  if (place && region && !place.toLowerCase().includes(region.toLowerCase())) {
    return `${place}, ${region}`
  }
  if (place) return place
  if (region) return region
  return null
}

/** Properties of the closest Photon reverse-geocode feature, or null. */
export async function photonReverseProps(
  coords: Coords
): Promise<NonNullable<PhotonReverseFeature['properties']> | null> {
  const url = new URL('https://photon.komoot.io/reverse')
  url.searchParams.set('lon', String(coords.longitude))
  url.searchParams.set('lat', String(coords.latitude))
  url.searchParams.set('lang', 'default')
  try {
    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as PhotonResponse
    return data.features?.[0]?.properties ?? null
  } catch {
    return null
  }
}

const LOCALITY_CACHE_PREFIX = 'nourish.locality.'
const localityMemoryCache = new Map<string, string | null>()

function localityCacheKey(c: Coords): string {
  return `${c.latitude.toFixed(3)},${c.longitude.toFixed(3)}`
}

function readLocalityStorage(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(LOCALITY_CACHE_PREFIX + key)
  } catch {
    return null
  }
}

function writeLocalityStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(LOCALITY_CACHE_PREFIX + key, value)
  } catch {
    /* storage unavailable or full */
  }
}

/** Generic locality ("Penela, Coimbra") for a point; cached in memory + localStorage. */
export async function resolveLocalityLabel(coords: Coords): Promise<string | null> {
  if (!validCoords(coords)) return null
  const key = localityCacheKey(coords)
  const mem = localityMemoryCache.get(key)
  if (mem) return mem
  const stored = readLocalityStorage(key)
  if (stored) {
    localityMemoryCache.set(key, stored)
    return stored
  }
  const props = await photonReverseProps(coords)
  const label = props ? localityLabelFromPhotonProps(props) : null
  if (label) {
    localityMemoryCache.set(key, label)
    writeLocalityStorage(key, label)
  }
  return label
}

/** Test helper: clear the in-memory locality cache. */
export function clearLocalityMemoryCache(): void {
  localityMemoryCache.clear()
}

/** POI name when Photon reverse landed on a restaurant / cafe / similar. */
export function restaurantNameFromPhotonProps(
  p: NonNullable<PhotonReverseFeature['properties']>
): string | null {
  const name = (p.name ?? '').trim()
  if (!name) return null
  const value = (p.osm_value || p.type || '').toLowerCase()
  if (FOOD_PLACE_VALUES.has(value)) return name
  return null
}

/** Google Maps pin / place page (not turn-by-turn directions). */
export function mapsPlaceUrl(opts: {
  coords?: Coords | null
  label?: string | null
}): string | null {
  const { coords, label } = opts
  if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
    return `https://www.google.com/maps/search/?api=1&query=${coords.latitude},${coords.longitude}`
  }
  const text = label?.trim()
  if (text) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`
  }
  return null
}

export interface NearbyRestaurant {
  id: string
  name: string
  subtitle?: string
  coords: Coords
  distanceM?: number
}

interface OverpassElement {
  type?: string
  id?: number
  lat?: number
  lon?: number
  center?: { lat?: number; lon?: number }
  tags?: Record<string, string | undefined>
}

function validCoords(c: Coords | null | undefined): c is Coords {
  return !!c && Number.isFinite(c.latitude) && Number.isFinite(c.longitude)
}

async function overpassNearby(coords: Coords, radiusM: number): Promise<NearbyRestaurant[]> {
  const query =
    `[out:json][timeout:5];(nwr(around:${radiusM},${coords.latitude},${coords.longitude})` +
    `["amenity"~"^(restaurant|cafe|fast_food|bar|pub|food_court|biergarten|ice_cream|canteen)$"]["name"];);out center 15;`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    })
    if (!res.ok) return []
    const data = (await res.json()) as { elements?: OverpassElement[] }
    const out: NearbyRestaurant[] = []
    for (const el of data.elements ?? []) {
      const name = (el.tags?.name ?? '').trim()
      const lat = el.type === 'node' ? el.lat : el.center?.lat
      const lon = el.type === 'node' ? el.lon : el.center?.lon
      if (!name || typeof lat !== 'number' || typeof lon !== 'number') continue
      const c = { latitude: lat, longitude: lon }
      const distanceM = haversineM(coords, c)
      if (distanceM > radiusM) continue
      const street = (el.tags?.['addr:street'] ?? '').trim()
      out.push({
        id: `osm-${el.type ?? 'x'}-${el.id ?? `${lat},${lon}`}`,
        name,
        subtitle: street || undefined,
        coords: c,
        distanceM,
      })
    }
    return out
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

async function photonReverseNearby(coords: Coords, radiusM: number): Promise<NearbyRestaurant[]> {
  const url = new URL('https://photon.komoot.io/reverse')
  url.searchParams.set('lon', String(coords.longitude))
  url.searchParams.set('lat', String(coords.latitude))
  url.searchParams.set('lang', 'default')
  url.searchParams.set('limit', '5')
  try {
    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = (await res.json()) as PhotonResponse
    const out: NearbyRestaurant[] = []
    for (const f of data.features ?? []) {
      const name = restaurantNameFromPhotonProps(f.properties ?? {})
      if (!name) continue
      const pair = f.geometry?.coordinates
      let c = coords
      let distanceM: number | undefined
      if (pair && Number.isFinite(pair[0]) && Number.isFinite(pair[1])) {
        c = { latitude: pair[1], longitude: pair[0] }
        distanceM = haversineM(coords, c)
        if (distanceM > radiusM) continue
      }
      out.push({
        id: `photon-${name}-${c.latitude},${c.longitude}`,
        name,
        subtitle: photonSubtitle(f.properties ?? {}),
        coords: c,
        distanceM,
      })
    }
    return out
  } catch {
    return []
  }
}

function photonSubtitle(p: NonNullable<PhotonReverseFeature['properties']>): string | undefined {
  const street = (p.street ?? '').trim()
  const city = (p.city || p.town || p.village || p.locality || '').trim()
  if (street && city) return `${street}, ${city}`
  return street || city || localityLabelFromPhotonProps(p) || undefined
}

function dedupeByName(items: NearbyRestaurant[]): NearbyRestaurant[] {
  const best = new Map<string, NearbyRestaurant>()
  for (const item of items) {
    const key = item.name.trim().toLowerCase()
    const prev = best.get(key)
    if (!prev || (item.distanceM ?? Infinity) < (prev.distanceM ?? Infinity)) best.set(key, item)
  }
  return [...best.values()]
}

/** Restaurants / cafes near the given point, closest first. */
export async function findNearbyRestaurants(
  coords: Coords,
  radiusM = 150
): Promise<NearbyRestaurant[]> {
  const sortAndCut = (items: NearbyRestaurant[]) =>
    dedupeByName(items)
      .sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity))
      .slice(0, 6)
  const primary = sortAndCut(await overpassNearby(coords, radiusM))
  if (primary.length > 0) return primary
  return sortAndCut(await photonReverseNearby(coords, radiusM))
}

function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Closest nearby POI whose name looks like `typed` (accent/case-insensitive, one
 * contains the other). `items` is expected closest-first, as findNearbyRestaurants returns.
 */
export function matchNearbyByName(
  typed: string,
  items: NearbyRestaurant[]
): NearbyRestaurant | null {
  const a = normalizeName(typed)
  if (a.length < 3) return null
  for (const item of items) {
    const b = normalizeName(item.name)
    if (b.length < 3) continue
    if (a === b || a.includes(b) || b.includes(a)) return item
  }
  return null
}

export type HereDecision =
  /** Nothing typed: take the closest place. */
  | { kind: 'autoPick'; place: NearbyRestaurant }
  /** A name is typed and a nearby place looks like it: use that place's coords. */
  | { kind: 'useMatch'; coords: Coords }
  /** A name is typed but nothing matches: let the user pick from the nearby list. */
  | { kind: 'choose' }
  /** Nothing nearby to offer. */
  | { kind: 'none' }

/**
 * What "Estou aqui" should do. Raw GPS is never a result: coords only ever come
 * from a real nearby place, so a typed restaurant's destination is not overwritten.
 */
export function decideHereAction(typed: string, found: NearbyRestaurant[]): HereDecision {
  if (!typed.trim()) {
    return found.length > 0 ? { kind: 'autoPick', place: found[0] } : { kind: 'none' }
  }
  const match = matchNearbyByName(typed, found)
  if (match) return { kind: 'useMatch', coords: match.coords }
  return found.length > 0 ? { kind: 'choose' } : { kind: 'none' }
}

/** Nearby restaurant/cafe name for Estou aqui — never a city/locality label. */
export async function suggestRestaurantAt(coords: Coords): Promise<string | null> {
  const results = await findNearbyRestaurants(coords)
  return results[0]?.name ?? null
}

/** Search restaurants by name (Photon), optionally biased towards a point. */
export async function searchRestaurants(
  query: string,
  bias?: Coords | null
): Promise<NearbyRestaurant[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const url = new URL('https://photon.komoot.io/api/')
  url.searchParams.set('q', q)
  url.searchParams.set('limit', '8')
  url.searchParams.set('lang', 'default')
  if (validCoords(bias)) {
    url.searchParams.set('lat', String(bias.latitude))
    url.searchParams.set('lon', String(bias.longitude))
  }
  try {
    const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const data = (await res.json()) as PhotonResponse
    const seen = new Set<string>()
    const out: NearbyRestaurant[] = []
    for (const f of data.features ?? []) {
      const props = f.properties ?? {}
      const name = restaurantNameFromPhotonProps(props)
      const pair = f.geometry?.coordinates
      if (!name || !pair || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) continue
      const c = { latitude: pair[1], longitude: pair[0] }
      const subtitle = photonSubtitle(props)
      const key = `${name.toLowerCase()}|${(subtitle ?? '').toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        id: `photon-${name}-${c.latitude},${c.longitude}`,
        name,
        subtitle,
        coords: c,
        distanceM: validCoords(bias) ? haversineM(bias, c) : undefined,
      })
      if (out.length >= 5) break
    }
    return out
  } catch {
    return []
  }
}

export function formatDistanceKm(metres: number): string {
  if (metres < 1000) return `${Math.round(metres)} m`
  const km = metres / 1000
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`
}

/** Rough driving ETA from straight-line distance (~40 km/h average). */
export function estimateDriveMinutes(metres: number): number {
  const hours = metres / 1000 / 40
  return Math.max(1, Math.round(hours * 60))
}

export function distanceFromHome(
  home: Coords | null | undefined,
  meal: Coords | null | undefined
): number | null {
  if (!home || !meal) return null
  if (!Number.isFinite(home.latitude) || !Number.isFinite(home.longitude)) return null
  if (!Number.isFinite(meal.latitude) || !Number.isFinite(meal.longitude)) return null
  return haversineM(home, meal)
}

export function formatLocalityMeta(
  metres: number | null
): string | null {
  if (metres == null) return null
  return `${formatDistanceKm(metres)} · ~${estimateDriveMinutes(metres)} min`
}
