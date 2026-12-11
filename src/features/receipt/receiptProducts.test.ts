import { beforeEach, describe, expect, it } from 'vitest'
import type { Product } from '../../types/grocy'
import { buildReviewLines } from './buildReviewLines'
import { setAlias } from './receiptAliases'
import { dropUnavailableProducts, receiptProducts } from './receiptProducts'

const product = (id: number, name: string, active?: unknown, group = 6) =>
  ({ id, name, description: '', product_group_id: group, active }) as unknown as Product

const all = [
  product(24, 'Pack água Auchan', 0),
  product(25, 'Pão', 1),
  product(26, 'Água velha', '0'),
  product(27, 'Sem campo'),
  product(28, 'Texto', '1'),
  product(29, 'Outro grupo', 1, 1),
]

describe('receiptProducts', () => {
  beforeEach(() => localStorage.clear())

  it('leaves out inactive products (0 or "0") and other groups', () => {
    expect(receiptProducts(all, 6).map((p) => p.id)).toEqual([25, 27, 28])
  })

  it('a saved pairing to an inactive product is not selected', () => {
    setAlias('AGUA PACK TESTE', 24)
    const [line] = buildReviewLines(
      [{ name: 'AGUA PACK TESTE', qty: 1, unitPrice: 1.92, lineTotal: 1.92, raw: '' }],
      receiptProducts(all, 6),
      []
    )
    expect(line.productId).not.toBe(24)
    expect(line.suggestedProductId).not.toBe(24)
  })

  it('unselects an inactive product kept in a saved draft', () => {
    const lines = buildReviewLines(
      [{ name: 'Pão', qty: 1, unitPrice: 1, lineTotal: 1, raw: '' }],
      receiptProducts(all, 6),
      []
    )
    expect(dropUnavailableProducts(lines, receiptProducts(all, 6))).toBe(lines)
    const stale = [{ ...lines[0], productId: 24 }]
    expect(dropUnavailableProducts(stale, receiptProducts(all, 6))[0].productId).toBeNull()
  })
})
