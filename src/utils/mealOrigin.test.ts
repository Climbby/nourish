import { describe, expect, it } from 'vitest'
import {
  clusterByRestaurant,
  eatOutRestaurantName,
  isRestaurantMeal,
  mealMatchesSearch,
  otherMealsAtSameRestaurant,
  resolveMealOrigin,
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

describe('otherMealsAtSameRestaurant', () => {
  it('matches by normalized restaurant name and excludes the current meal', () => {
    const current = meal(1, { local: 'Tasca do Zé' })
    const all = [
      current,
      meal(2, { local: '  tasca  do ZE ' }),
      meal(3, { local: 'Outro Sítio' }),
      meal(4, { local: 'Tasca do Zé' }),
    ]
    expect(ids(otherMealsAtSameRestaurant(current, all))).toEqual([2, 4])
  })

  it('skips home-cooked and non-Completa meals', () => {
    const current = meal(1, { local: 'Cantina' })
    const all = [
      current,
      meal(2, { local: 'Cantina', origin: 'supermercado' }),
      meal(3, { local: 'Cantina', category: 'Ligeira' }),
      meal(4, { local: 'Cantina' }),
    ]
    expect(ids(otherMealsAtSameRestaurant(current, all))).toEqual([4])
  })

  it('matches by coords within 120 m when a name is missing or contained', () => {
    const current = meal(1, { local: 'Tasca do Zé', coords: '38.7223,-9.1393' })
    const all = [
      current,
      meal(2, { coords: '38.7226,-9.1395' }), // unnamed, ~40 m
      meal(3, { local: 'Tasca do Zé Lisboa', coords: '38.7224,-9.1394' }), // longer spelling
      meal(4, { local: 'Pizzaria Vizinha', coords: '38.7224,-9.1394' }), // different place next door
      meal(5, { coords: '38.7300,-9.1393' }), // unnamed, ~850 m away
    ]
    expect(ids(otherMealsAtSameRestaurant(current, all))).toEqual([2, 3])
  })

  it('returns [] for a meal with neither name nor coords, or a home meal', () => {
    const all = [meal(1), meal(2), meal(3, { local: 'Cantina', origin: 'supermercado' }), meal(4, { local: 'Cantina' })]
    expect(otherMealsAtSameRestaurant(all[0], all)).toEqual([])
    expect(otherMealsAtSameRestaurant(all[2], all)).toEqual([])
  })

  it('ignores 0,0 placeholder coords', () => {
    const current = meal(1, { coords: '0,0' })
    expect(otherMealsAtSameRestaurant(current, [current, meal(2, { coords: '0,0' })])).toEqual([])
  })
})
