import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HOME_COORDS_CACHE_KEY,
  HOME_COORDS_TTL_MS,
  asCoords,
  fetchHomeCoords,
  peekHomeCoords,
  resetHomeCoordsCache,
} from './homeCoords'

const HOME = { latitude: 38.7, longitude: -9.1, zone: 'Casa' }

function stubFetch(handler: () => Promise<Response>) {
  const fn = vi.fn(async () => handler())
  vi.stubGlobal('fetch', fn)
  return fn
}
const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response

beforeEach(() => {
  localStorage.clear()
  resetHomeCoordsCache()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('homeCoords cache', () => {
  it('peekHomeCoords is null when cold, then the last answer, synchronously', async () => {
    stubFetch(async () => okJson(HOME))
    expect(peekHomeCoords()).toBeNull()
    await fetchHomeCoords()
    expect(peekHomeCoords()).toEqual(HOME)
  })

  it('peeks the localStorage snapshot on a cold start, and still revalidates it', async () => {
    localStorage.setItem(HOME_COORDS_CACHE_KEY, JSON.stringify({ t: 1, v: { latitude: 1, longitude: 2 } }))
    const fetchSpy = stubFetch(async () => okJson(HOME))
    expect(peekHomeCoords()).toMatchObject({ latitude: 1, longitude: 2 })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(await fetchHomeCoords()).toEqual(HOME)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('ignores a snapshot without finite coordinates', () => {
    localStorage.setItem(HOME_COORDS_CACHE_KEY, JSON.stringify({ v: { latitude: 'x', longitude: null } }))
    expect(peekHomeCoords()).toBeNull()
  })

  it('serves repeat calls from cache inside the 5 min TTL and refreshes after it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'))
    const fetchSpy = stubFetch(async () => okJson(HOME))
    const first = await fetchHomeCoords()
    expect(await fetchHomeCoords()).toBe(first)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    vi.setSystemTime(Date.now() + HOME_COORDS_TTL_MS + 1)
    expect(await fetchHomeCoords()).toBe(first) // identical data keeps the same reference (no re-sort)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('shares one request between concurrent callers', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const fetchSpy = stubFetch(async () => {
      await gate
      return okJson(HOME)
    })
    const calls = [fetchHomeCoords(), fetchHomeCoords(), fetchHomeCoords()]
    release()
    const results = await Promise.all(calls)
    expect(results.every((r) => r === results[0])).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('falls back to the last known value when the server cannot be reached, null when there is none', async () => {
    stubFetch(() => Promise.reject(new TypeError('offline')))
    expect(await fetchHomeCoords()).toBeNull()

    stubFetch(async () => okJson(HOME))
    await fetchHomeCoords()
    stubFetch(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response)
    expect(await fetchHomeCoords({ force: true })).toEqual(HOME)
  })

  it('does not cache a malformed answer', async () => {
    stubFetch(async () => okJson({ latitude: 'x' }))
    expect(await fetchHomeCoords()).toBeNull()
    expect(peekHomeCoords()).toBeNull()
  })

  it('asCoords drops the zone', () => {
    expect(asCoords(HOME)).toEqual({ latitude: 38.7, longitude: -9.1 })
    expect(asCoords(null)).toBeNull()
  })
})
