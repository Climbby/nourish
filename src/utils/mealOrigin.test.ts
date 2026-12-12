import { describe, expect, it } from 'vitest'
import {
  clusterByRestaurant,
  eatOutRestaurantName,
  isRestaurantMeal,
  mealMatchesSearch,
  resolveMealOrigin,
} from './mealOrigin'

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
