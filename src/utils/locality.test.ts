import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  localityLabelFromPhotonProps,
  formatDistanceKm,
  estimateDriveMinutes,
  restaurantNameFromPhotonProps,
  mapsPlaceUrl,
  matchNearbyByName,
  decideHereAction,
  findNearbyRestaurants,
  searchRestaurants,
  suggestRestaurantAt,
  resolveLocalityLabel,
  clearLocalityMemoryCache,
} from './locality'
import type { NearbyRestaurant } from './locality'

describe('localityLabelFromPhotonProps', () => {
  it('formats village + county as Condeixa, Coimbra', () => {
    expect(
      localityLabelFromPhotonProps({
        village: 'Condeixa-a-Nova',
        county: 'Coimbra',
      })
    ).toBe('Condeixa-a-Nova, Coimbra')
  })

  it('uses city when village missing', () => {
    expect(localityLabelFromPhotonProps({ city: 'Coimbra', state: 'Coimbra' })).toBe('Coimbra')
  })

  it('returns null when empty', () => {
    expect(localityLabelFromPhotonProps({})).toBeNull()
  })
})

describe('distance helpers', () => {
  it('formats metres and km', () => {
    expect(formatDistanceKm(450)).toBe('450 m')
    expect(formatDistanceKm(2500)).toBe('2.5 km')
    expect(formatDistanceKm(15000)).toBe('15 km')
  })

  it('estimates drive minutes', () => {
    expect(estimateDriveMinutes(20000)).toBe(30)
  })
})

describe('restaurantNameFromPhotonProps', () => {
  it('returns restaurant POI names', () => {
    expect(
      restaurantNameFromPhotonProps({ name: 'Cantina do ISCTE', osm_value: 'restaurant' })
    ).toBe('Cantina do ISCTE')
    expect(
      restaurantNameFromPhotonProps({ name: 'Café Central', osm_value: 'cafe' })
    ).toBe('Café Central')
  })

  it('ignores locality-only reverse results', () => {
    expect(
      restaurantNameFromPhotonProps({
        name: 'Condeixa-a-Nova',
        city: 'Condeixa-a-Nova',
        county: 'Coimbra',
      })
    ).toBeNull()
    expect(restaurantNameFromPhotonProps({ osm_value: 'restaurant' })).toBeNull()
  })
})

const here = { latitude: 40.0, longitude: -8.0 }
const json = (body: unknown, ok = true) => ({ ok, json: async () => body })

afterEach(() => vi.unstubAllGlobals())

describe('mapsPlaceUrl', () => {
  it('prefers coords', () => {
    expect(mapsPlaceUrl({ coords: { latitude: 1.5, longitude: -2 }, label: 'X' })).toBe(
      'https://www.google.com/maps/search/?api=1&query=1.5,-2'
    )
  })
  it('falls back to encoded label', () => {
    expect(mapsPlaceUrl({ label: ' Café A&B ' })).toBe(
      'https://www.google.com/maps/search/?api=1&query=Caf%C3%A9%20A%26B'
    )
    expect(mapsPlaceUrl({ coords: { latitude: NaN, longitude: 1 }, label: 'Z' })).toContain('Z')
  })
  it('returns null with nothing', () => {
    expect(mapsPlaceUrl({ coords: null, label: '  ' })).toBeNull()
  })
})

describe('findNearbyRestaurants', () => {
  it('parses nodes and ways, dedupes, sorts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json({
        elements: [
          { type: 'node', id: 1, lat: 40.0008, lon: -8.0, tags: { name: 'Far' } },
          { type: 'node', id: 2, lat: 40.0002, lon: -8.0, tags: { name: 'Near' } },
          { type: 'way', id: 3, center: { lat: 40.0004, lon: -8.0 }, tags: { name: ' near ' } },
          { type: 'node', id: 4, lat: 40.1, lon: -8.0, tags: { name: 'Outside' } },
        ],
      })
    )
    vi.stubGlobal('fetch', fetchMock)
    const res = await findNearbyRestaurants(here)
    expect(res.map((r) => r.name)).toEqual(['Near', 'Far'])
    expect(fetchMock.mock.calls[0][0]).toContain('overpass-api.de')
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
  })

  it('falls back to Photon reverse when Overpass is empty', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) =>
      url.includes('overpass')
        ? json({ elements: [] })
        : json({
            features: [
              {
                geometry: { coordinates: [-8.0, 40.0003] },
                properties: { name: 'Tasca', osm_value: 'restaurant' },
              },
              { properties: { name: 'Town', city: 'Town' } },
            ],
          })
    )
    vi.stubGlobal('fetch', fetchMock)
    expect((await findNearbyRestaurants(here)).map((r) => r.name)).toEqual(['Tasca'])
    expect(await suggestRestaurantAt(here)).toBe('Tasca')
  })

  it('returns [] when everything fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('x')))
    expect(await findNearbyRestaurants(here)).toEqual([])
    expect(await suggestRestaurantAt(here)).toBeNull()
  })
})

describe('searchRestaurants', () => {
  it('skips short queries', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await searchRestaurants('a')).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('filters food POIs, dedupes and adds distance', async () => {
    const feat = (name: string, v: string) => ({
      geometry: { coordinates: [-8.0, 40.001] },
      properties: { name, osm_value: v, street: 'Rua A', city: 'Coimbra' },
    })
    const fetchMock = vi.fn().mockResolvedValue(
      json({ features: [feat('Tasca', 'restaurant'), feat('Tasca', 'restaurant'), feat('Banco', 'bank')] })
    )
    vi.stubGlobal('fetch', fetchMock)
    const res = await searchRestaurants('tasca', here)
    expect(res).toHaveLength(1)
    expect(res[0].subtitle).toBe('Rua A, Coimbra')
    expect(res[0].distanceM).toBeGreaterThan(0)
    expect(fetchMock.mock.calls[0][0]).toContain('lat=40')
  })
})

describe('matchNearbyByName', () => {
  const item = (name: string, latitude: number): NearbyRestaurant => ({
    id: name,
    name,
    coords: { latitude, longitude: -8 },
  })
  const list = [item('Cantina do ISCTE', 1), item('Café Central', 2)]

  it('matches ignoring case, accents and punctuation', () => {
    expect(matchNearbyByName('cafe central!', list)?.name).toBe('Café Central')
  })
  it('matches when one name contains the other', () => {
    expect(matchNearbyByName('Cantina', list)?.name).toBe('Cantina do ISCTE')
    expect(matchNearbyByName('Cantina do ISCTE - Edifício 2', list)?.name).toBe('Cantina do ISCTE')
  })
  it('returns null for unrelated or too-short names', () => {
    expect(matchNearbyByName('Pizzaria Roma', list)).toBeNull()
    expect(matchNearbyByName('ab', list)).toBeNull()
  })
})

describe('decideHereAction', () => {
  const place = (name: string, latitude: number): NearbyRestaurant => ({
    id: name,
    name,
    coords: { latitude, longitude: -8 },
  })
  const found = [place('Cantina do ISCTE', 1), place('Café Central', 2)]

  it('auto-picks the closest place when nothing is typed', () => {
    expect(decideHereAction('  ', found)).toEqual({ kind: 'autoPick', place: found[0] })
    expect(decideHereAction('', [])).toEqual({ kind: 'none' })
  })

  it('uses the matching place coords for a typed name, never raw GPS', () => {
    expect(decideHereAction('Café Central', found)).toEqual({
      kind: 'useMatch',
      coords: found[1].coords,
    })
  })

  it('asks the user to choose when a typed name matches nothing nearby', () => {
    expect(decideHereAction('Pizzaria Roma', found)).toEqual({ kind: 'choose' })
    expect(decideHereAction('Pizzaria Roma', [])).toEqual({ kind: 'none' })
  })
})

describe('resolveLocalityLabel', () => {
  const penela = { latitude: 40.0271, longitude: -8.3895 }
  const reply = (props: object) => ({
    ok: true,
    json: async () => ({ features: [{ properties: props }] }),
  })

  afterEach(() => {
    clearLocalityMemoryCache()
    try {
      localStorage.clear()
    } catch {
      /* no storage */
    }
  })

  it('returns generic locality and caches nearby points', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ town: 'Penela', county: 'Coimbra' }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await resolveLocalityLabel(penela)).toBe('Penela, Coimbra')
    expect(await resolveLocalityLabel({ latitude: 40.02712, longitude: -8.38948 })).toBe(
      'Penela, Coimbra'
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reuses localStorage after the memory cache is cleared', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ town: 'Penela', county: 'Coimbra' }))
    vi.stubGlobal('fetch', fetchMock)
    await resolveLocalityLabel(penela)
    clearLocalityMemoryCache()
    expect(await resolveLocalityLabel(penela)).toBe('Penela, Coimbra')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns null when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await resolveLocalityLabel(penela)).toBeNull()
  })

  it('returns null on a non-ok response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }))
    expect(await resolveLocalityLabel(penela)).toBeNull()
  })
})
