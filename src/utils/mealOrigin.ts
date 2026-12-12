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
