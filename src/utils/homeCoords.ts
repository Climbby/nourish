import type { Coords } from './locality'
import { SwrCell } from './swrCell'

export interface HomeCoords {
  latitude: number
  longitude: number
  zone?: string
}

export const HOME_COORDS_CACHE_KEY = 'nourish-home-coords-cache'
export const HOME_COORDS_TTL_MS = 5 * 60_000

function parseHomeCoords(raw: unknown): HomeCoords | undefined {
  const data = raw as Partial<HomeCoords> | null
  if (!data || !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) return undefined
  return {
    latitude: data.latitude as number,
    longitude: data.longitude as number,
    zone: typeof data.zone === 'string' ? data.zone : undefined,
  }
}

const homeCoordsCell = new SwrCell<HomeCoords>({
  ttlMs: HOME_COORDS_TTL_MS,
  storageKey: HOME_COORDS_CACHE_KEY,
  parse: parseHomeCoords,
  equals: (a, b) => a.latitude === b.latitude && a.longitude === b.longitude && a.zone === b.zone,
})

async function loadHomeCoords(): Promise<HomeCoords> {
  const res = await fetch('/nourish/home-coords', { cache: 'no-store' })
  if (!res.ok) throw new Error(`home-coords ${res.status}`)
  const coords = parseHomeCoords(await res.json())
  if (!coords) throw new Error('home-coords: no coordinates')
  return coords
}

/** Last known home zone (memory → localStorage), synchronously, for the first frame. May be stale. */
export function peekHomeCoords(): HomeCoords | null {
  return homeCoordsCell.peek() ?? null
}

/**
 * Home zone lat/lon from homelab zone-coords (for Fora distance sort). Cached for 5 min, concurrent
 * calls share one request; when the server can't be reached the last known value is still returned.
 */
export async function fetchHomeCoords(opts: { force?: boolean } = {}): Promise<HomeCoords | null> {
  try {
    return await homeCoordsCell.get(loadHomeCoords, opts)
  } catch {
    return peekHomeCoords()
  }
}

/** Forget the cached value (memory + localStorage). Tests only. */
export function resetHomeCoordsCache(): void {
  homeCoordsCell.reset()
}

export function asCoords(home: HomeCoords | null): Coords | null {
  if (!home) return null
  return { latitude: home.latitude, longitude: home.longitude }
}
