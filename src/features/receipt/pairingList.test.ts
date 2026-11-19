import { describe, expect, it } from 'vitest'
import type { Product } from '../../types/grocy'
import { listPairings } from './pairingList'

function prod(id: number, name: string): Product {
  return {
    id,
    name,
    description: null,
    product_group_id: 6,
    qu_id_stock: 1,
    qu_id_purchase: 1,
    picture_file_name: null,
    calories: null,
  }
}

const products = [prod(1, 'Pão'), prod(2, 'Queijo'), prod(3, 'Maçã')]

describe('listPairings', () => {
  const map = { 'pao da avo': 1, 'qj light': 2, 'cacetinho rustico': 1, 'maca fuji': 3, 'velho': 99 }

  it('puts pairings to a missing product first, then groups by product A to Z', () => {
    const rows = listPairings(map, products)
    expect(rows[0]).toMatchObject({ name: 'velho', productName: null })
    expect(rows.slice(1).map((r) => r.productName)).toEqual(['Maçã', 'Pão', 'Pão', 'Queijo'])
    expect(rows.filter((r) => r.productName === 'Pão').map((r) => r.name)).toEqual(['cacetinho rustico', 'pao da avo'])
  })

  it('searches the receipt text and the product name, ignoring accents and case', () => {
    expect(listPairings(map, products, 'PAO').map((r) => r.name).sort()).toEqual(['cacetinho rustico', 'pao da avo'])
    expect(listPairings(map, products, 'maçã').map((r) => r.name)).toEqual(['maca fuji'])
    expect(listPairings(map, products, 'xyz')).toEqual([])
  })
})
