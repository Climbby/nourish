import { describe, expect, it } from 'vitest'
import {
  clusterByRestaurant,
  eatOutRestaurantName,
  isRestaurantMeal,
  mealMatchesSearch,
  otherMealsAtSameRestaurant,
  resolveMealOrigin,
  type SiblingMeal,
} from './mealOrigin'
import type { Recipe } from '../types/grocy'

describe('mealOrigin', () => {
  it('defaults missing origin to supermercado', () => {
    expect(resolveMealOrigin(null)).toBe('supermercado')
    expect(resolveMealOrigin(undefined)).toBe('supermercado')
    expect(resolveMealOrigin('')).toBe('supermercado')
  })

  it('recognises restaurante', () => {
    expect(resolveMealOrigin('restaurante')).toBe('restaurante')
    expect(isRestaurantMeal('restaurante')).toBe(true)
    expect(isRestaurantMeal(null)).toBe(false)
  })

  it('returns restaurant name only for eat-out meals', () => {
    expect(eatOutRestaurantName('restaurante', 'Cantina do ISCTE')).toBe('Cantina do ISCTE')
    expect(eatOutRestaurantName('restaurante', '  ')).toBeNull()
    expect(eatOutRestaurantName('supermercado', 'Cantina do ISCTE')).toBeNull()
    expect(eatOutRestaurantName(null, 'Condeixa, Coimbra')).toBeNull()
  })

  it('matches search on meal name or restaurant', () => {
    expect(mealMatchesSearch('Bitoque', 'restaurante', 'Cantina do ISCTE', 'iscte')).toBe(true)
    expect(mealMatchesSearch('Bitoque', 'restaurante', 'Cantina do ISCTE', 'bito')).toBe(true)
    expect(mealMatchesSearch('Bitoque', 'restaurante', 'Cantina do ISCTE', 'condeixa')).toBe(false)
    expect(mealMatchesSearch('Esparguete', 'supermercado', null, 'espar')).toBe(true)
  })
})

describe('mealOrigin', () => {
  it('defaults missing origin to supermercado', () => {
    expect(resolveMealOrigin(null)).toBe('supermercado')
    expect(resolveMealOrigin(undefined)).toBe('supermercado')
    expect(resolveMealOrigin('')).toBe('supermercado')
  })

  it('recognises restaurante', () => {
    expect(resolveMealOrigin('restaurante')).toBe('restaurante')
    expect(isRestaurantMeal('restaurante')).toBe(true)
    expect(isRestaurantMeal(null)).toBe(false)
  })
})

describe('clusterByRestaurant', () => {
  const loc = (x: { l?: string | null }) => x.l
  const ids = (xs: { id: number }[]) => xs.map((x) => x.id)

  it('groups same-restaurant meals at the first occurrence, keeping internal order', () => {
    const items = [
      { id: 1, l: 'A' },
      { id: 2, l: 'B' },
      { id: 3, l: 'A' },
      { id: 4, l: 'C' },
      { id: 5, l: 'B' },
      { id: 6, l: 'A' },
    ]
    expect(ids(clusterByRestaurant(items, loc))).toEqual([1, 3, 6, 2, 5, 4])
  })

  it('normalizes case, accents and whitespace', () => {
    const items = [
      { id: 1, l: 'Café  Central' },
      { id: 2, l: 'Outro' },
      { id: 3, l: '  cafe central ' },
      { id: 4, l: 'CAFÉ CENTRAL' },
    ]
    expect(ids(clusterByRestaurant(items, loc))).toEqual([1, 3, 4, 2])
  })

  it('leaves location-less meals ungrouped in place', () => {
    const items = [
      { id: 1, l: null },
      { id: 2, l: 'A' },
      { id: 3, l: '  ' },
      { id: 4, l: 'A' },
      { id: 5, l: undefined },
    ]
    expect(ids(clusterByRestaurant(items, loc))).toEqual([1, 2, 4, 3, 5])
  })

  it('handles empty and singleton inputs without mutating', () => {
    expect(clusterByRestaurant([], loc)).toEqual([])
    const one = [{ id: 1, l: 'A' }]
    expect(clusterByRestaurant(one, loc)).toEqual(one)
    const input = [{ id: 1, l: 'A' }, { id: 2, l: 'B' }, { id: 3, l: 'A' }]
    const copy = [...input]
    clusterByRestaurant(input, loc)
    expect(input).toEqual(copy)
  })

  type Pin = { id: number; l?: string | null; c?: { latitude: number; longitude: number } | null }
  const pin = (x: Pin) => x.c

  it('clusters different restaurants within 200 m (food court), restaurants grouped inside', () => {
    const forum = (dLat: number) => ({ latitude: 40.2096 + dLat, longitude: -8.4446 })
    const items: Pin[] = [
      { id: 1, l: 'Vitaminas', c: forum(0) },
      { id: 2, l: 'Baixa', c: { latitude: 40.2085, longitude: -8.429 } },
      { id: 3, l: 'Burger King', c: forum(0.0005) },
      { id: 4, l: 'Vitaminas', c: null },
      { id: 5, l: 'Burger King', c: forum(0.001) },
      { id: 6, l: null, c: forum(0.0003) },
      { id: 7, l: 'Baixa', c: null },
    ]
    expect(ids(clusterByRestaurant(items, loc, pin))).toEqual([1, 4, 3, 5, 6, 2, 7])
  })

  it('clusters transitively along a chain of nearby pins', () => {
    const at = (dLat: number) => ({ latitude: 40 + dLat, longitude: -8 })
    const items: Pin[] = [
      { id: 1, l: 'A', c: at(0) },
      { id: 2, l: 'Far', c: at(0.05) },
      { id: 3, l: 'C', c: at(0.003) }, // ~330 m from A, ~165 m from B
      { id: 4, l: 'B', c: at(0.0015) }, // ~165 m from A
    ]
    expect(ids(clusterByRestaurant(items, loc, pin))).toEqual([1, 3, 4, 2])
  })

  it('keeps differently named restaurants > 200 m apart and 0,0 pins separate', () => {
    const items: Pin[] = [
      { id: 1, l: 'A', c: { latitude: 40.2096, longitude: -8.4446 } },
      { id: 2, l: 'X', c: { latitude: 0, longitude: 0 } },
      { id: 3, l: 'B', c: { latitude: 40.212, longitude: -8.4446 } },
      { id: 4, l: 'Y', c: { latitude: 0, longitude: 0 } },
      { id: 5, l: null, c: null },
      { id: 6, l: 'A', c: null },
    ]
    expect(ids(clusterByRestaurant(items, loc, pin))).toEqual([1, 6, 2, 3, 4, 5])
  })
})

function meal(
  id: number,
  opts: { local?: string; coords?: string; origin?: string; category?: string } = {}
): Recipe {
  const parts = [`[Categoria]\n${opts.category ?? 'Completa'}`, `[Origem]\n${opts.origin ?? 'restaurante'}`]
  if (opts.local) parts.push(`[Local]\n${opts.local}`)
  if (opts.coords) parts.push(`[Coords]\n${opts.coords}`)
  return {
    id,
    name: `Meal ${id}`,
    description: parts.join('\n'),
    base_servings: 1,
    desired_servings: 1,
    not_check_shoppinglist: 0,
    picture_file_name: null,
    type: 'normal',
  }
}

const ids = (list: Recipe[]) => list.map((r) => r.id)
const sibIds = (list: SiblingMeal[]) => list.map((s) => s.recipe.id)

describe('otherMealsAtSameRestaurant', () => {
  it('matches by normalized restaurant name and excludes the current meal', () => {
    const current = meal(1, { local: 'Tasca do Zé' })
    const all = [
      current,
      meal(2, { local: '  tasca  do ZE ' }),
      meal(3, { local: 'Outro Sítio' }),
      meal(4, { local: 'Tasca do Zé' }),
    ]
    expect(sibIds(otherMealsAtSameRestaurant(current, all))).toEqual([2, 4])
  })

  it('skips home-cooked and non-Completa meals', () => {
    const current = meal(1, { local: 'Cantina' })
    const all = [
      current,
      meal(2, { local: 'Cantina', origin: 'supermercado' }),
      meal(3, { local: 'Cantina', category: 'Ligeira' }),
      meal(4, { local: 'Cantina' }),
    ]
    expect(sibIds(otherMealsAtSameRestaurant(current, all))).toEqual([4])
  })

  it('matches by coords within 200 m: same restaurant first, then neighbours', () => {
    const current = meal(1, { local: 'Tasca do Zé', coords: '38.7223,-9.1393' })
    const all = [
      current,
      meal(4, { local: 'Pizzaria Vizinha', coords: '38.7224,-9.1394' }), // different place next door
      meal(2, { coords: '38.7226,-9.1395' }), // unnamed, ~40 m
      meal(3, { local: 'Tasca do Zé Lisboa', coords: '38.7224,-9.1394' }), // longer spelling
      meal(5, { coords: '38.7300,-9.1393' }), // unnamed, ~850 m away
    ]
    const result = otherMealsAtSameRestaurant(current, all)
    expect(sibIds(result)).toEqual([2, 3, 4])
    expect(result.map((s) => s.sameRestaurant)).toEqual([true, true, false])
    expect(result[2].restaurantName).toBe('Pizzaria Vizinha')
  })

  it('groups different restaurants in the same food court (Forum Coimbra)', () => {
    // Forum Coimbra food court: pins ~60–150 m apart.
    const current = meal(1, { local: 'Vitaminas', coords: '40.2096,-8.4446' })
    const all = [
      current,
      meal(2, { local: 'Burger King', coords: '40.2101,-8.4440' }),
      meal(3, { local: 'Vitaminas', coords: '40.2097,-8.4447' }),
      meal(4, { local: 'Pans & Company', coords: '40.2090,-8.4460' }),
      meal(5, { local: 'Vitaminas' }), // same name, no pin
      meal(6, { local: 'Restaurante na Baixa', coords: '40.2085,-8.4290' }), // ~1.3 km
    ]
    const result = otherMealsAtSameRestaurant(current, all)
    expect(sibIds(result)).toEqual([3, 5, 2, 4])
    expect(result.map((s) => s.sameRestaurant)).toEqual([true, true, false, false])
  })

  it('keeps differently named restaurants more than 200 m apart separate', () => {
    const current = meal(1, { local: 'A', coords: '40.2096,-8.4446' })
    const far = meal(2, { local: 'B', coords: '40.2120,-8.4446' }) // ~265 m north
    expect(otherMealsAtSameRestaurant(current, [current, far])).toEqual([])
  })

  it('returns [] for a meal with neither name nor coords, or a home meal', () => {
    const all = [meal(1), meal(2), meal(3, { local: 'Cantina', origin: 'supermercado' }), meal(4, { local: 'Cantina' })]
    expect(otherMealsAtSameRestaurant(all[0], all)).toEqual([])
    expect(otherMealsAtSameRestaurant(all[2], all)).toEqual([])
  })

  it('ignores 0,0 placeholder coords', () => {
    const current = meal(1, { coords: '0,0' })
    expect(otherMealsAtSameRestaurant(current, [current, meal(2, { coords: '0,0' })])).toEqual([])
    const named = meal(3, { local: 'A', coords: '0,0' })
    expect(otherMealsAtSameRestaurant(named, [named, meal(4, { local: 'B', coords: '0,0' })])).toEqual([])
  })
})
