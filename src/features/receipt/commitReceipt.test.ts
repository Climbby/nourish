import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Product } from '../../types/grocy'
import { getGenericoFromDesc, getNomeCurtoFromDesc, getStoreFromDesc } from '../../utils/despensaAnalytics'
import { getAliasProductId, setAlias } from './receiptAliases'
import type { ReviewLine } from './types'

const mockCreateProduct = vi.fn()
const mockGetProduct = vi.fn()
const mockUpdateProduct = vi.fn()
const mockAddStock = vi.fn()
const mockGetProducts = vi.fn()

vi.mock('../../api/grocy', () => ({
  grocy: {
    createProduct: (...args: unknown[]) => mockCreateProduct(...args),
    getProduct: (...args: unknown[]) => mockGetProduct(...args),
    updateProduct: (...args: unknown[]) => mockUpdateProduct(...args),
    addStock: (...args: unknown[]) => mockAddStock(...args),
    getProducts: (...args: unknown[]) => mockGetProducts(...args),
  },
}))

import { commitReceiptLines } from './commitReceipt'

function sku(id: number, name: string, generico: string | null, active = 1): Product {
  return {
    id,
    name,
    description: generico ? `[BuyAmount]\n1\n\n[Generico]\n${generico}\n\n[NomeCurto]\n${generico}` : null,
    product_group_id: 6,
    qu_id_stock: 1,
    qu_id_purchase: 1,
    picture_file_name: null,
    calories: null,
    active,
  }
}

function makeLine(overrides: Partial<ReviewLine> & { receiptName: string; generico: string }): ReviewLine {
  const { receiptName, generico, ...rest } = overrides
  return {
    id: 'line-1',
    receiptLine: {
      raw: `${receiptName} 1,49`,
      name: receiptName,
      qty: 1,
      unitPrice: 1.49,
      lineTotal: 1.49,
    },
    productId: null,
    productName: receiptName,
    generico,
    nameOrigin: 'fuzzy',
    genericoChoice: generico ? 'generic' : 'pending',
    stockAmount: 1,
    price: 1.49,
    included: true,
    ...rest,
  }
}

describe('commitReceiptLines generic-first SKU resolution', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    mockCreateProduct.mockResolvedValue({ created_object_id: 99 })
    mockUpdateProduct.mockResolvedValue(undefined)
    mockAddStock.mockResolvedValue(undefined)
  })

  it('creates a NEW SKU product tagged [Generico] Água for AGUA LUSO 6X1.5L instead of merging into Continente SKU', async () => {
    const continenteWater = sku(10, 'AGUA S/GAS CONTINENTE 6L', 'Água')
    const auchanWater = sku(11, 'AGUA NASC AUCH 15L', 'Água')

    const res = await commitReceiptLines(
      [makeLine({ receiptName: 'AGUA LUSO 6X1.5L', generico: 'Água' })],
      '2026-12-11',
      true,
      { storeLabel: 'Continente', products: [continenteWater, auchanWater] }
    )

    expect(res.failed).toEqual([])
    expect(res.succeeded).toEqual([{ lineId: 'line-1', productId: 99, created: true }])
    expect(res.productIds).toEqual([
      { lineId: 'line-1', productId: 99, productName: 'AGUA LUSO 6X1.5L' },
    ])

    expect(mockCreateProduct).toHaveBeenCalledTimes(1)
    const createdPayload = mockCreateProduct.mock.calls[0][0] as {
      name: string
      description: string
    }
    expect(createdPayload.name).toBe('AGUA LUSO 6X1.5L')
    expect(getGenericoFromDesc(createdPayload.description)).toBe('Água')
    expect(getStoreFromDesc(createdPayload.description)).toBe('Continente')

    // Existing water SKUs were NOT modified or given stock
    expect(mockUpdateProduct).not.toHaveBeenCalled()
    expect(mockAddStock).toHaveBeenCalledTimes(1)
    expect(mockAddStock).toHaveBeenCalledWith(
      99,
      1,
      expect.objectContaining({
        price: 1.49,
        purchased_date: '2026-12-11',
        note: 'Talão: AGUA LUSO 6X1.5L',
      })
    )
    expect(getAliasProductId('AGUA LUSO 6X1.5L')).toBe(99)
  })

  it('reuses a known SKU via alias and updates its [Generico] when reclassified', async () => {
    const auchanWater = sku(11, 'AGUA NASC AUCH 15L', 'Água')
    setAlias('AGUA NASC AUCH 15L', 11)
    mockGetProduct.mockResolvedValue(auchanWater)

    const res = await commitReceiptLines(
      [
        makeLine({
          receiptName: 'AGUA NASC AUCH 15L',
          generico: 'Bebidas',
          nameOrigin: 'manual',
        }),
      ],
      '2026-12-11',
      true,
      { storeLabel: 'Auchan', products: [auchanWater] }
    )

    expect(res.succeeded).toEqual([{ lineId: 'line-1', productId: 11, created: false }])
    expect(mockCreateProduct).not.toHaveBeenCalled()
    expect(mockUpdateProduct).toHaveBeenCalledTimes(1)
    const updatedDesc = (mockUpdateProduct.mock.calls[0][1] as { description: string }).description
    expect(getGenericoFromDesc(updatedDesc)).toBe('Bebidas')
    expect(getNomeCurtoFromDesc(updatedDesc)).toBe('Bebidas')
    expect(mockAddStock).toHaveBeenCalledWith(11, 1, expect.anything())
  })

  it('reuses an active SKU by normalized exact name when no local alias exists', async () => {
    const auchanWater = sku(11, 'Água Nasc Auch 15L', 'Água')
    mockGetProduct.mockResolvedValue(auchanWater)

    const res = await commitReceiptLines(
      [makeLine({ receiptName: 'AGUA NASC AUCH 15L', generico: 'Água' })],
      '2026-12-11',
      true,
      { storeLabel: 'Auchan', products: [auchanWater] }
    )

    expect(res.succeeded).toEqual([{ lineId: 'line-1', productId: 11, created: false }])
    expect(mockCreateProduct).not.toHaveBeenCalled()
    expect(mockUpdateProduct).toHaveBeenCalledTimes(1)
    expect(mockAddStock).toHaveBeenCalledWith(11, 1, expect.anything())
    expect(getAliasProductId('AGUA NASC AUCH 15L')).toBe(11)
  })

  it('ignores inactive SKUs and creates a new active SKU product instead', async () => {
    const inactiveWater = sku(11, 'AGUA NASC AUCH 15L', 'Água', 0)
    setAlias('AGUA NASC AUCH 15L', 11)

    const res = await commitReceiptLines(
      [makeLine({ receiptName: 'AGUA NASC AUCH 15L', generico: 'Água' })],
      '2026-12-11',
      true,
      { storeLabel: 'Auchan', products: [inactiveWater] }
    )

    expect(res.succeeded).toEqual([{ lineId: 'line-1', productId: 99, created: true }])
    expect(mockCreateProduct).toHaveBeenCalledTimes(1)
    expect(mockAddStock).toHaveBeenCalledWith(99, 1, expect.anything())
  })
})
