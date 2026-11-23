import { describe, expect, it } from 'vitest'
import type { Product } from '../../types/grocy'
import { buildReviewLines, chooseProduct } from './buildReviewLines'
import type { ReceiptLine } from './types'

function product(id: number, name: string): Product {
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

function line(name: string): ReceiptLine {
  return { raw: name, name, qty: 1, unitPrice: 1, lineTotal: 1 }
}

function withFamily(id: number, name: string, generico: string): Product {
  return { ...product(id, name), description: `[Generico]\n${generico}` }
}

describe('buildReviewLines ignore list', () => {
  it('starts blacklisted names unchecked', () => {
    const rows = buildReviewLines(
      [line('SACO LIXO 30L'), line('LEITE UHT')],
      [product(1, 'Leite UHT')],
      ['saco lixo 30l']
    )
    expect(rows.find((r) => r.receiptLine.name === 'SACO LIXO 30L')?.included).toBe(false)
    expect(rows.find((r) => r.receiptLine.name === 'LEITE UHT')?.included).toBe(true)
  })

  it('always starts the bottle deposit line (Valor depósito / Volta) unchecked, with an empty ignore list', () => {
    const rows = buildReviewLines(
      [line('VALOR DEPOSITO'), line('13 VALOR DEPOSITO'), line('Valor Depósito'), line('DEPOSITO VOLTA'), line('AGUA S/GAS 6X1,5L')],
      [product(1, 'Pack água')],
      []
    )
    expect(rows.map((r) => r.included)).toEqual([false, false, false, false, true])
  })
})

describe('chooseProduct', () => {
  const cookies = withFamily(1, 'Bolachas Maria Dinosaur 200g', 'Bolachas')
  const detergent = withFamily(2, 'Detergente Roupa Skip 2L', 'Detergente roupa')
  const all = [cookies, detergent]

  it('takes the products the Markety list backs when the name says nothing', () => {
    const c = chooseProduct('PAST ELITE CHOC', all, null, new Set([1]), 'Bolachas')
    expect(c.productId).toBe(1)
    expect(c.origin).toBe('fuzzy')
  })

  it('leaves an unclear line alone when nothing backs it (no silent guess)', () => {
    const c = chooseProduct('DETERGENTE LOUCA', all, null)
    expect(c.productId).toBeNull()
    expect(c.suggestedProductId).toBe(2) // offered for one tap, not picked
  })

  it('does not pin a line the list explains onto a lookalike', () => {
    const c = chooseProduct('DETERGENTE LOUCA', [detergent], null, new Set(), 'Bolachas')
    expect(c.productId).toBeNull()
    expect(c.suggestedProductId).toBeNull()
  })

  it('lets a near-identical product name win over the list', () => {
    const c = chooseProduct('DETERGENTE ROUPA SKIP 2L', all, null, new Set([1]), 'Bolachas')
    expect(c.productId).toBe(2)
  })

  it('always prefers a saved pairing', () => {
    const c = chooseProduct('PAST ELITE CHOC', all, 2, new Set([1]), 'Bolachas')
    expect(c.productId).toBe(2)
    expect(c.origin).toBe('alias')
  })

  it('picks the best of several backed products, and none when none resembles the line', () => {
    const a = withFamily(3, 'Bolachas de aveia', 'Bolachas')
    const b = withFamily(4, 'Bolachas Maria', 'Bolachas')
    const picked = chooseProduct('BOLACHAS MARIA CNT', [a, b], null, new Set([3, 4]), 'Bolachas')
    expect(picked.productId).toBe(4)
    const unclear = chooseProduct('XYZ QWE', [a, b], null, new Set([3, 4]), 'Bolachas')
    expect(unclear.productId).toBeNull()
  })
})

describe('buildReviewLines with a trip', () => {
  it('uses the line to item ties and exposes them for the review screen', () => {
    const cookies = withFamily(1, 'Bolachas Maria Dinosaur 200g', 'Bolachas')
    const detergent = withFamily(2, 'Detergente Roupa Skip 2L', 'Detergente roupa')
    const rows = buildReviewLines(
      [line('PAST ELITE CHOC'), line('SKIP LIQ 2L')],
      [cookies, detergent],
      [],
      {
        items: ['Bolachas', 'Detergente roupa'],
        lineItems: ['Bolachas', null],
        backed: new Map([
          ['Bolachas', new Set([1])],
          ['Detergente roupa', new Set([2])],
        ]),
      }
    )
    expect(rows[0].productId).toBe(1)
    expect(rows[0].tripItem).toBe('Bolachas')
    expect(rows[0].listProductIds).toEqual([1])
    expect(rows[1].tripItem).toBeNull()
  })
})
