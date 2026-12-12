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

/**
 * Keeps the input order, but pulls every item from the same restaurant together
 * at the first place that restaurant appears. Items without a location stay put.
 */
export function clusterByRestaurant<T>(
  items: T[],
  getLocation: (item: T) => string | null | undefined
): T[] {
  const keys = items.map((item) => normalizeLocation(getLocation(item)))
  const groups = new Map<string, T[]>()
  items.forEach((item, i) => {
    const key = keys[i]
    if (!key) return
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  })
  const emitted = new Set<string>()
  const out: T[] = []
  items.forEach((item, i) => {
    const key = keys[i]
    if (!key) {
      out.push(item)
      return
    }
    if (emitted.has(key)) return
    emitted.add(key)
    out.push(...groups.get(key)!)
  })
  return out
}

type Coords = { latitude: number; longitude: number }

/** Two eat-out meals whose pins are this close are treated as the same place. */
export const SAME_RESTAURANT_RADIUS_M = 120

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

interface RestaurantKey {
  name: string
  coords: Coords | null
}

function restaurantKey(recipe: Recipe): RestaurantKey | null {
  const parsed = parseDescription(recipe.description ?? '')
  if (parsed.category !== 'Completa' || !isRestaurantMeal(parsed.origin)) return null
  return {
    name: normalizeLocation(eatOutRestaurantName(parsed.origin, parsed.location)),
    coords: usableCoords(parsed.locationCoords) ? parsed.locationCoords : null,
  }
}

function sameRestaurant(a: RestaurantKey, b: RestaurantKey): boolean {
  // Same normalized name (as clusterByRestaurant groups them on Refeições).
  if (a.name && a.name === b.name) return true
  if (!a.coords || !b.coords) return false
  if (haversineM(a.coords, b.coords) > SAME_RESTAURANT_RADIUS_M) return false
  // Pins agree: accept when a name is missing or one spelling contains the other
  // ("Tasca do Zé" vs "Tasca do Zé Lisboa"); two distinct names next door stay apart.
  if (!a.name || !b.name) return true
  return a.name.includes(b.name) || b.name.includes(a.name)
}

/**
 * Other visible (`Completa`) restaurant meals from the same place as `current`,
 * in the order given. Empty when `current` is not an eat-out meal or has
 * neither a restaurant name nor usable coordinates.
 */
export function otherMealsAtSameRestaurant(current: Recipe, all: Recipe[]): Recipe[] {
  const parsed = parseDescription(current.description ?? '')
  if (!isRestaurantMeal(parsed.origin)) return []
  const key: RestaurantKey = {
    name: normalizeLocation(eatOutRestaurantName(parsed.origin, parsed.location)),
    coords: usableCoords(parsed.locationCoords) ? parsed.locationCoords : null,
  }
  if (!key.name && !key.coords) return []
  return all.filter((other) => {
    if (other.id === current.id) return false
    const otherKey = restaurantKey(other)
    return otherKey != null && sameRestaurant(key, otherKey)
  })
}
