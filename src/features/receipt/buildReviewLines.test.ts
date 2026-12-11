import { beforeEach, describe, expect, it } from 'vitest'
import type { Product } from '../../types/grocy'
import { buildReviewLines } from './buildReviewLines'
import { setAlias } from './receiptAliases'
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

describe('buildReviewLines with a trip', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('uses the line to item ties and resolves generico without binding to another SKU', () => {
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
    expect(rows[0].productId).toBeNull()
    expect(rows[0].generico).toBe('Bolachas')
    expect(rows[0].tripItem).toBe('Bolachas')
    expect(rows[0].listProductIds).toEqual([1])
    expect(rows[1].tripItem).toBeNull()
  })
})

describe('buildReviewLines generic-first resolution', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  const waterContinente = withFamily(10, 'AGUA S/GAS CONTINENTE 6L', 'Água')
  const waterAuchan = withFamily(11, 'AGUA NASC AUCH 15L', 'Água')
  const noGen = product(12, 'SUMO LARANJA')

  it('resolves generic via 1) alias SKU, 2) Markety list, 3) AI, 4) local fallback', () => {
    setAlias('AGUA NASC AUCH 15L', 11)
    const rows = buildReviewLines(
      [
        line('AGUA NASC AUCH 15L'),
        line('PAST ELITE CHOC'),
        line('NATAS CNT 200ML'),
        line('AGUA LUSO 6X1.5L'),
      ],
      [waterContinente, waterAuchan],
      [],
      {
        items: ['Água mineral', 'Bolachas'],
        lineItems: ['Água mineral', 'Bolachas', null, null],
        backed: new Map(),
      },
      {
        0: { productId: null, family: 'Bebidas' },
        1: { productId: null, family: 'Doces' },
        2: { productId: null, family: 'Natas' },
      }
    )

    // 1. Alias -> SKU [Generico] beats list & AI
    expect(rows[0].productId).toBe(11)
    expect(rows[0].generico).toBe('Água')
    expect(rows[0].nameOrigin).toBe('alias')

    // 2. Markety list beats AI
    expect(rows[1].productId).toBeNull()
    expect(rows[1].generico).toBe('Bolachas')
    expect(rows[1].nameOrigin).toBe('fuzzy')

    // 3. AI suggestion
    expect(rows[2].productId).toBeNull()
    expect(rows[2].generico).toBe('Natas')
    expect(rows[2].nameOrigin).toBe('fuzzy')

    // 4. Clean fallback matches known generic 'Água' without binding to Continente/Auchan SKU
    expect(rows[3].productId).toBeNull()
    expect(rows[3].generico).toBe('Água')
    expect(rows[3].nameOrigin).toBe('fuzzy')
    expect(rows[3].suggestedProductId).toBeNull()
  })

  it('falls through to Markety / AI when aliased SKU has no [Generico] tag yet', () => {
    setAlias('SUMO LARANJA', 12)
    const [row] = buildReviewLines([line('SUMO LARANJA')], [noGen], [], undefined, {
      0: { productId: null, family: 'Sumo' },
    })
    expect(row.productId).toBe(12)
    expect(row.generico).toBe('Sumo')
    expect(row.nameOrigin).toBe('fuzzy')
  })
})

describe('buildReviewLines only ties a line to a product on an exact match', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  const eight = withFamily(8, 'IOG MORANGO 8X', 'Iogurte')

  it('borrows the generic of a lookalike pairing without selecting its product', () => {
    setAlias('IOG MORANGO 8X', 8)
    const [row] = buildReviewLines([line('IOG MORANGO 4X')], [eight], [])
    expect(row.productId).toBeNull()
    expect(row.generico).toBe('Iogurte')
    expect(row.nameOrigin).toBe('fuzzy')
  })

  it('does not call a same-name match "alias" when no pairing was saved', () => {
    const [row] = buildReviewLines([line('IOG MORANGO 8X')], [eight], [])
    expect(row.productId).toBe(8)
    expect(row.generico).toBe('Iogurte')
    expect(row.nameOrigin).toBe('fuzzy')
  })

  it('writes an AI family the way the pantry already spells it', () => {
    const water = withFamily(10, 'AGUA S/GAS CONTINENTE 6L', 'Água')
    const [row] = buildReviewLines([line('LUSO 6X1.5L')], [water], [], undefined, {
      0: { productId: null, family: 'AGUA ' },
    })
    expect(row.generico).toBe('Água')
  })
})
