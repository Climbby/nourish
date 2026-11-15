import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Product } from '../../types/grocy'
import {
  backedProducts,
  fetchMarketyBought,
  guessLineItem,
  localDay,
  tripItemsFor,
  type MarketyBought,
} from './marketyTrip'

function product(id: number, name: string, description: string | null = null): Product {
  return {
    id,
    name,
    description,
    product_group_id: 6,
    qu_id_stock: 1,
    qu_id_purchase: 1,
    picture_file_name: null,
    calories: null,
  }
}

const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 15).toISOString()
const bought = (name: string, iso: string, productId: number | null = null): MarketyBought => ({
  name,
  productId,
  boughtAt: iso,
})

describe('tripItemsFor', () => {
  const history = [
    bought('Leite', at(14, 18)),
    bought('Bolachas', at(14, 17)),
    bought('bolachas', at(14, 19)), // same thing tapped twice
    bought('Pão', at(13, 10)),
  ]

  it('takes the names bought on the receipt day, oldest first, one per name', () => {
    const t = tripItemsFor(history, '2026-11-14')
    expect(t.bought.map((b) => b.name)).toEqual(['Bolachas', 'Leite'])
  })

  it('finds nothing for a day with no ticks', () => {
    expect(tripItemsFor(history, '2026-11-12').bought).toEqual([])
  })

  it('without a receipt date uses today, else yesterday', () => {
    expect(tripItemsFor(history, null, new Date(2026, 10, 14, 21)).day).toBe('2026-11-14')
    expect(tripItemsFor(history, null, new Date(2026, 10, 15, 9)).day).toBe('2026-11-14')
    expect(tripItemsFor(history, null, new Date(2026, 10, 20, 9)).bought).toEqual([])
  })

  it('localDay reads the local calendar day', () => {
    expect(localDay(new Date(2026, 10, 14, 23, 59).toISOString())).toBe('2026-11-14')
    expect(localDay('not a date')).toBeNull()
  })
})

describe('backedProducts', () => {
  const products = [
    product(1, 'Bolachas Maria Dinosaur 200g', '[Generico]\nBolachas'),
    product(2, 'Detergente Roupa Skip 2L', '[Generico]\nDetergente roupa'),
    product(3, 'Leite UHT meio gordo'),
  ]

  it('finds the products a plain list name stands for, by name or family', () => {
    expect([...backedProducts(bought('Bolachas', at(14, 17)), products)]).toEqual([1])
    expect([...backedProducts(bought('bolacha', at(14, 17)), products)]).toEqual([1])
    expect([...backedProducts(bought('Leite', at(14, 17)), products)]).toEqual([3])
  })

  it('does not back a different product that only shares a joiner word', () => {
    expect(backedProducts(bought('Detergente roupa', at(14, 17)), products).has(1)).toBe(false)
  })

  it('a list entry with a product id backs that product', () => {
    expect([...backedProducts(bought('Qualquer coisa', at(14, 17), 2), products)]).toEqual([2])
  })
})

describe('guessLineItem', () => {
  it('ties a line whose words contain the whole item', () => {
    expect(guessLineItem('BOLACHAS MARIA CNT 200G', ['Leite', 'Bolachas'])).toBe('Bolachas')
  })
  it('leaves an unclear line for the AI', () => {
    expect(guessLineItem('PAST ELITE CHOC', ['Leite', 'Bolachas'])).toBeNull()
  })
})

describe('fetchMarketyBought', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads the history rows and drops broken ones', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          items: [
            { id: 'h1', name: ' Bolachas ', product_id: null, bought_at: at(14, 17) },
            { id: 'h2', name: '', product_id: null, bought_at: at(14, 17) },
            { id: 'h3', name: 'Leite', product_id: 7, bought_at: at(14, 18) },
            { id: 'h4', bought_at: at(14, 18) },
          ],
        }),
      }))
    )
    const rows = await fetchMarketyBought()
    expect(rows.map((r) => [r.name, r.productId])).toEqual([
      ['Bolachas', null],
      ['Leite', 7],
    ])
  })

  it('fails soft', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    expect(await fetchMarketyBought()).toEqual([])
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      })
    )
    expect(await fetchMarketyBought()).toEqual([])
  })
})
