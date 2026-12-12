import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_HOUSEHOLD_PROFILES,
  PROFILES_CACHE_KEY,
  PROFILES_TTL_MS,
  fetchHouseholdProfiles,
  getActiveProfileId,
  getHouseholdProfilesSnapshot,
  refreshHouseholdProfiles,
  resetHouseholdProfilesCache,
  saveHouseholdProfiles,
  subscribeHouseholdProfiles,
  type HouseholdProfile,
} from './householdProfiles'

const MAE: HouseholdProfile = { id: 'mae', name: 'Mãe', color: '#f472b6' }
const SERVER_LIST: HouseholdProfile[] = [
  { id: 'francisco', name: 'Francisco', color: '#2dd4bf' },
  MAE,
]

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response
}

function stubProfilesFetch(handler: (init?: RequestInit) => Promise<Response>) {
  const fn = vi.fn(async (_url: string, init?: RequestInit) => handler(init))
  vi.stubGlobal('fetch', fn)
  return fn
}

beforeEach(() => {
  localStorage.clear()
  resetHouseholdProfilesCache()
  vi.stubGlobal('window', { dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('shared household profiles store: first frame', () => {
  it('is never empty on mount: defaults while nothing is cached', () => {
    const snap = getHouseholdProfilesSnapshot()
    expect(snap.profiles).toEqual(DEFAULT_HOUSEHOLD_PROFILES)
    expect(snap.profiles.length).toBeGreaterThan(0)
    expect(snap.resolved).toBe(false)
  })

  it('seeds synchronously from localStorage, already resolved, without any request', () => {
    localStorage.setItem(PROFILES_CACHE_KEY, JSON.stringify({ t: 1, v: SERVER_LIST }))
    const fetchSpy = stubProfilesFetch(async () => jsonResponse({}))
    const snap = getHouseholdProfilesSnapshot()
    expect(snap.profiles).toEqual(SERVER_LIST)
    expect(snap.resolved).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('ignores a corrupt snapshot', () => {
    localStorage.setItem(PROFILES_CACHE_KEY, '{not json')
    expect(getHouseholdProfilesSnapshot().profiles).toEqual(DEFAULT_HOUSEHOLD_PROFILES)
    localStorage.setItem(PROFILES_CACHE_KEY, JSON.stringify({ v: [{ id: 3 }] }))
    resetHouseholdProfilesCache()
    localStorage.setItem(PROFILES_CACHE_KEY, JSON.stringify({ v: [{ id: 3 }] }))
    expect(getHouseholdProfilesSnapshot().profiles).toEqual(DEFAULT_HOUSEHOLD_PROFILES)
  })

  it('returns the same snapshot object until something changes', () => {
    expect(getHouseholdProfilesSnapshot()).toBe(getHouseholdProfilesSnapshot())
  })
})

describe('refreshHouseholdProfiles', () => {
  it('stores the server list, persists it and revalidates a restored snapshot', async () => {
    localStorage.setItem(PROFILES_CACHE_KEY, JSON.stringify({ t: 1, v: [DEFAULT_HOUSEHOLD_PROFILES[0]] }))
    const fetchSpy = stubProfilesFetch(async () => jsonResponse({ profiles: SERVER_LIST }))
    expect(await refreshHouseholdProfiles()).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(getHouseholdProfilesSnapshot().profiles).toEqual(SERVER_LIST)
    expect(JSON.parse(localStorage.getItem(PROFILES_CACHE_KEY)!).v).toEqual(SERVER_LIST)
  })

  it('shares one request between concurrent callers', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const fetchSpy = stubProfilesFetch(async () => {
      await gate
      return jsonResponse({ profiles: SERVER_LIST })
    })
    const calls = [refreshHouseholdProfiles(), refreshHouseholdProfiles(), refreshHouseholdProfiles()]
    release()
    expect(await Promise.all(calls)).toEqual([true, true, true])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('does not ask again inside the TTL, does after it, and always when forced', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'))
    const fetchSpy = stubProfilesFetch(async () => jsonResponse({ profiles: SERVER_LIST }))
    await refreshHouseholdProfiles()
    await refreshHouseholdProfiles()
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    vi.setSystemTime(Date.now() + PROFILES_TTL_MS - 1)
    await refreshHouseholdProfiles()
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    vi.setSystemTime(Date.now() + 2)
    await refreshHouseholdProfiles()
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    await refreshHouseholdProfiles({ force: true })
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an HTTP 500', async () => jsonResponse({}, false, 500)],
    ['an HTTP 502 with a body', async () => jsonResponse({ profiles: SERVER_LIST }, false, 502)],
    ['a malformed body', async () => jsonResponse({ profiles: 'nope' })],
    ['an empty list', async () => jsonResponse({ profiles: [] })],
  ])('never signs the active profile out when the server gives %s', async (_label, handler) => {
    localStorage.setItem(PROFILES_CACHE_KEY, JSON.stringify({ t: 1, v: SERVER_LIST }))
    localStorage.setItem('nourish-active-profile', 'mae')
    stubProfilesFetch(handler)

    expect(await refreshHouseholdProfiles()).toBe(false)
    expect(getActiveProfileId()).toBe('mae')
    // The cached list stays in place, and the UI stops waiting.
    const snap = getHouseholdProfilesSnapshot()
    expect(snap.profiles).toEqual(SERVER_LIST)
    expect(snap.resolved).toBe(true)
  })

  it('first launch offline: resolves with the defaults instead of waiting forever', async () => {
    stubProfilesFetch(() => Promise.reject(new TypeError('Failed to fetch')))
    expect(getHouseholdProfilesSnapshot().resolved).toBe(false)
    await refreshHouseholdProfiles()
    expect(getHouseholdProfilesSnapshot()).toMatchObject({
      profiles: DEFAULT_HOUSEHOLD_PROFILES,
      resolved: true,
    })
  })

  it('signs the active profile out only when the server really answered without it', async () => {
    localStorage.setItem('nourish-active-profile', 'ex-member')
    stubProfilesFetch(async () => jsonResponse({ profiles: SERVER_LIST }))
    await refreshHouseholdProfiles()
    expect(getActiveProfileId()).toBeNull()
  })

  it('keeps the active profile when the server list contains it', async () => {
    localStorage.setItem('nourish-active-profile', 'mae')
    stubProfilesFetch(async () => jsonResponse({ profiles: SERVER_LIST }))
    await refreshHouseholdProfiles()
    expect(getActiveProfileId()).toBe('mae')
  })

  it('does not sign out over a list that a local edit replaced while the request was in flight', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    stubProfilesFetch(async () => {
      await gate
      return jsonResponse({ profiles: [SERVER_LIST[0]] }) // older list, without the new profile
    })
    localStorage.setItem('nourish-active-profile', 'mae')
    const pending = refreshHouseholdProfiles()
    await saveHouseholdProfilesOffline(SERVER_LIST)
    release()
    await pending
    expect(getActiveProfileId()).toBe('mae')
    expect(getHouseholdProfilesSnapshot().profiles).toEqual(SERVER_LIST)
  })
})

describe('fetchHouseholdProfiles', () => {
  it('returns null (not the defaults) when the server cannot answer', async () => {
    stubProfilesFetch(() => Promise.reject(new TypeError('offline')))
    expect(await fetchHouseholdProfiles()).toBeNull()
    stubProfilesFetch(async () => jsonResponse({}, false, 503))
    expect(await fetchHouseholdProfiles()).toBeNull()
  })

  it('drops malformed entries and returns the rest', async () => {
    stubProfilesFetch(async () =>
      jsonResponse({ profiles: [SERVER_LIST[0], { id: '', name: 'x', color: 'y' }, { name: 'z' }, null] })
    )
    expect(await fetchHouseholdProfiles()).toEqual([SERVER_LIST[0]])
  })
})

describe('cross-instance sync', () => {
  it('notifies every subscriber and updates the shared snapshot when profiles are saved', async () => {
    const fetchSpy = stubProfilesFetch(async () => jsonResponse({}))
    const a = vi.fn()
    const b = vi.fn()
    const offA = subscribeHouseholdProfiles(a)
    subscribeHouseholdProfiles(b)

    await saveHouseholdProfiles(SERVER_LIST)

    expect(a).toHaveBeenCalled()
    expect(b).toHaveBeenCalled()
    expect(getHouseholdProfilesSnapshot().profiles).toEqual(SERVER_LIST)
    expect(JSON.parse(localStorage.getItem(PROFILES_CACHE_KEY)!).v).toEqual(SERVER_LIST)
    expect(fetchSpy).toHaveBeenCalledWith('/nourish/profiles', expect.objectContaining({ method: 'PUT' }))

    offA()
    a.mockClear()
    b.mockClear()
    await saveHouseholdProfiles([MAE])
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalled()
  })

  it('notifies subscribers when a background refresh brings a different list, not when it is identical', async () => {
    localStorage.setItem(PROFILES_CACHE_KEY, JSON.stringify({ t: 1, v: SERVER_LIST }))
    const listener = vi.fn()
    subscribeHouseholdProfiles(listener)
    const before = getHouseholdProfilesSnapshot()

    stubProfilesFetch(async () => jsonResponse({ profiles: SERVER_LIST.map((p) => ({ ...p })) }))
    await refreshHouseholdProfiles()
    expect(getHouseholdProfilesSnapshot()).toBe(before)
    expect(listener).not.toHaveBeenCalled()

    stubProfilesFetch(async () => jsonResponse({ profiles: [MAE] }))
    await refreshHouseholdProfiles({ force: true })
    expect(listener).toHaveBeenCalled()
    expect(getHouseholdProfilesSnapshot().profiles).toEqual([MAE])
  })
})

/** A local edit without the network (the PUT is stubbed away). */
async function saveHouseholdProfilesOffline(list: HouseholdProfile[]) {
  const previous = globalThis.fetch
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({})))
  await saveHouseholdProfiles(list)
  vi.stubGlobal('fetch', previous)
}
