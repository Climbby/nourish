import type { Recipe } from '../types/grocy'
import { parseDescription } from './parseDescription'
import { haversineM } from './supermarketSearch'

export type MealOrigin = 'supermercado' | 'restaurante'

export const MEAL_ORIGINS: { key: MealOrigin; label: string }[] = [
  { key: 'supermercado', label: 'Cozinha' },
  { key: 'restaurante', label: 'Restaurante' },
]

export function isMealOrigin(value: string | null | undefined): value is MealOrigin {
  return value === 'supermercado' || value === 'restaurante'
}

/** Missing/legacy meals default to supermarket (home cooking). */
export function resolveMealOrigin(raw: string | null | undefined): MealOrigin {
  return isMealOrigin(raw) ? raw : 'supermercado'
}

export function mealOriginLabel(origin: MealOrigin): string {
  return MEAL_ORIGINS.find((o) => o.key === origin)?.label ?? origin
}

export function isRestaurantMeal(origin: string | null | undefined): boolean {
  return resolveMealOrigin(origin) === 'restaurante'
}

/** Restaurant name stored in `[Local]` — the display identity for eat-out meals. */
export function eatOutRestaurantName(
  origin: string | null | undefined,
  location: string | null | undefined
): string | null {
  if (!isRestaurantMeal(origin)) return null
  const name = location?.trim()
  return name || null
}

export function mealMatchesSearch(
  name: string,
  origin: string | null | undefined,
  location: string | null | undefined,
  query: string
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (name.toLowerCase().includes(q)) return true
  const restaurant = eatOutRestaurantName(origin, location)
  return restaurant != null && restaurant.toLowerCase().includes(q)
}

function normalizeLocation(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

type Coords = { latitude: number; longitude: number }

/**
 * Two eat-out meals whose pins are this close are treated as the same spot —
 * wide enough for a whole shopping centre / food court (e.g. Forum Coimbra),
 * tight enough to keep separate neighbourhoods apart.
 */
export const SAME_PLACE_RADIUS_M = 200

function usableCoords(c: Coords | null | undefined): c is Coords {
  return (
    c != null &&
    Number.isFinite(c.latitude) &&
    Number.isFinite(c.longitude) &&
    Math.abs(c.latitude) <= 90 &&
    Math.abs(c.longitude) <= 180 &&
    !(c.latitude === 0 && c.longitude === 0)
  )
}

function samePlace(a: Coords | null, b: Coords | null): boolean {
  return a != null && b != null && haversineM(a, b) <= SAME_PLACE_RADIUS_M
}

/**
 * Keeps the input order, but pulls every item from the same place together at
 * the first place it appears. A place is the same normalized restaurant name or,
 * when `getCoords` is given, pins within {@link SAME_PLACE_RADIUS_M} of each other
 * (transitively — every restaurant in one food court ends up together). Inside a
 * place, dishes of the same restaurant stay together. Items with neither a name
 * nor usable coordinates stay put.
 */
export function clusterByRestaurant<T>(
  items: T[],
  getLocation: (item: T) => string | null | undefined,
  getCoords?: (item: T) => Coords | null | undefined
): T[] {
  const names = items.map((item) => normalizeLocation(getLocation(item)))
  const coords = items.map((item) => {
    const c = getCoords?.(item)
    return usableCoords(c) ? c : null
  })

  // Union-find over item indexes.
  const parent = items.map((_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
  const firstByName = new Map<string, number>()
  names.forEach((name, i) => {
    if (!name) return
    const first = firstByName.get(name)
    if (first === undefined) firstByName.set(name, i)
    else union(first, i)
  })
  for (let i = 0; i < items.length; i++) {
    if (!coords[i]) continue
    for (let j = i + 1; j < items.length; j++) {
      if (samePlace(coords[i], coords[j])) union(i, j)
    }
  }

  // Per place: restaurants in order of first appearance, dishes in input order.
  const places = new Map<number, Map<string, T[]>>()
  items.forEach((item, i) => {
    const root = find(i)
    const sub = names[i] || `#${i}` // unnamed pins are their own sub-group
    let restaurants = places.get(root)
    if (!restaurants) places.set(root, (restaurants = new Map()))
    const group = restaurants.get(sub)
    if (group) group.push(item)
    else restaurants.set(sub, [item])
  })

  const emitted = new Set<number>()
  const out: T[] = []
  items.forEach((_, i) => {
    const root = find(i)
    if (emitted.has(root)) return
    emitted.add(root)
    for (const group of places.get(root)!.values()) out.push(...group)
  })
  return out
}

interface RestaurantKey {
  name: string
  coords: Coords | null
}

function keyFromParsed(parsed: ReturnType<typeof parseDescription>): RestaurantKey {
  return {
    name: normalizeLocation(eatOutRestaurantName(parsed.origin, parsed.location)),
    coords: usableCoords(parsed.locationCoords) ? parsed.locationCoords : null,
  }
}

function sameRestaurant(a: RestaurantKey, b: RestaurantKey): boolean {
  // Same normalized name (as clusterByRestaurant groups them on Refeições).
  if (a.name && a.name === b.name) return true
  if (!samePlace(a.coords, b.coords)) return false
  // Pins agree: accept when a name is missing or one spelling contains the other
  // ("Tasca do Zé" vs "Tasca do Zé Lisboa"); two distinct names next door are
  // different restaurants at the same spot.
  if (!a.name || !b.name) return true
  return a.name.includes(b.name) || b.name.includes(a.name)
}

export interface SiblingMeal {
  recipe: Recipe
  /** `true` for the same restaurant, `false` for another restaurant at the same spot. */
  sameRestaurant: boolean
  /** The sibling's restaurant name as typed, if any. */
  restaurantName: string | null
}

/**
 * Other visible (`Completa`) restaurant meals from the same place as `current`:
 * the same restaurant (by name or pin) or another restaurant whose pin is within
 * {@link SAME_PLACE_RADIUS_M} (same food court / street corner). Same-restaurant
 * dishes come first, then the neighbours, each in the order given. Empty when
 * `current` is not an eat-out meal or has neither a name nor usable coordinates.
 */
export function otherMealsAtSameRestaurant(current: Recipe, all: Recipe[]): SiblingMeal[] {
  const parsed = parseDescription(current.description ?? '')
  if (!isRestaurantMeal(parsed.origin)) return []
  const key = keyFromParsed(parsed)
  if (!key.name && !key.coords) return []
  const same: SiblingMeal[] = []
  const nearby: SiblingMeal[] = []
  for (const other of all) {
    if (other.id === current.id) continue
    const otherParsed = parseDescription(other.description ?? '')
    if (otherParsed.category !== 'Completa' || !isRestaurantMeal(otherParsed.origin)) continue
    const otherKey = keyFromParsed(otherParsed)
    const restaurantName = eatOutRestaurantName(otherParsed.origin, otherParsed.location)
    if (sameRestaurant(key, otherKey)) {
      same.push({ recipe: other, sameRestaurant: true, restaurantName })
    } else if (samePlace(key.coords, otherKey.coords)) {
      nearby.push({ recipe: other, sameRestaurant: false, restaurantName })
    }
  }
  return [...same, ...nearby]
}
