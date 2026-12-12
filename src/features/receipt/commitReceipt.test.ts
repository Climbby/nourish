import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Product } from '../../types/grocy'
import { grocyConfig } from '../../config/grocy'
import {
  getGenericoFromDesc,
  getNomeCurtoFromDesc,
  getStoreFromDesc,
  getUnitGramsFromDesc,
} from '../../utils/despensaAnalytics'
import { buildReviewLines } from './buildReviewLines'
import { hydrateDraftGenericos, loadReceiptDrafts, upsertReceiptDraft } from './receiptDrafts'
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
    product_group_id: grocyConfig.despensaGroupId,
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
    expect(getNomeCurtoFromDesc(updatedDesc)).toBe('Água') // the cooking name is not the receipt's to change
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

describe('commitReceiptLines never duplicates or overwrites the wrong product', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    mockCreateProduct.mockResolvedValue({ created_object_id: 99 })
    mockUpdateProduct.mockResolvedValue(undefined)
    mockAddStock.mockResolvedValue(undefined)
  })

  const water = sku(11, 'AGUA NASC AUCH 15L', 'Água')
  const commit = (lines: ReviewLine[], products: Product[]) =>
    commitReceiptLines(lines, '2026-12-11', true, { products })
  const updatedDescription = () =>
    (mockUpdateProduct.mock.calls[0][1] as { description: string }).description

  it('reloads from Grocy when the product list is empty', async () => {
    mockGetProducts.mockResolvedValue([water])
    mockGetProduct.mockResolvedValue(water)

    const res = await commit([makeLine({ receiptName: 'AGUA NASC AUCH 15L', generico: 'Água' })], [])

    expect(mockGetProducts).toHaveBeenCalledTimes(1)
    // Never matched against a cached list: a product added moments ago would be duplicated.
    expect(mockGetProducts).toHaveBeenCalledWith({ force: true })
    expect(mockCreateProduct).not.toHaveBeenCalled()
    expect(res.succeeded).toEqual([{ lineId: 'line-1', productId: 11, created: false }])
  })

  it('saves nothing when the product list is empty and Grocy cannot be reached', async () => {
    mockGetProducts.mockRejectedValue(new Error('offline'))

    await expect(
      commit([makeLine({ receiptName: 'AGUA NASC AUCH 15L', generico: 'Água' })], [])
    ).rejects.toThrow('Nada foi guardado')
    expect(mockCreateProduct).not.toHaveBeenCalled()
    expect(mockAddStock).not.toHaveBeenCalled()
  })

  it('restores an old draft with a productId, fills its generic and reuses that product', async () => {
    const bought = sku(11, 'Água de nascente', 'Água')
    upsertReceiptDraft({
      id: 'old',
      createdAt: '2026-12-01T10:00:00.000Z',
      store: 'auchan',
      purchasedDate: '2026-12-01',
      captureMode: 'full',
      reviewLines: [makeLine({ receiptName: 'AG NASC 6UN', generico: '', productId: 11, nameOrigin: 'manual' })],
    })
    mockGetProduct.mockResolvedValue(bought)

    const lines = hydrateDraftGenericos(loadReceiptDrafts()[0].reviewLines, [bought])
    expect(lines[0].generico).toBe('Água')
    const res = await commit(lines, [bought])

    expect(res.succeeded).toEqual([{ lineId: 'line-1', productId: 11, created: false }])
    expect(mockCreateProduct).not.toHaveBeenCalled()
    expect(getAliasProductId('AG NASC 6UN')).toBe(11)
  })

  it('leaves draft lines alone when there is nothing to fill', () => {
    const lines = [makeLine({ receiptName: 'X', generico: 'Bebidas', productId: 11 })]
    expect(hydrateDraftGenericos(lines, [water])).toBe(lines)
  })

  it('ignores a productId that is no longer active', async () => {
    const res = await commit(
      [makeLine({ receiptName: 'AG NASC 6UN', generico: 'Água', productId: 50 })],
      [water]
    )
    expect(res.succeeded).toEqual([{ lineId: 'line-1', productId: 99, created: true }])
  })

  it.each(['agua ', 'AGUA'])('writes %j as the existing "Água"', async (typed) => {
    await commit([makeLine({ receiptName: 'AGUA LUSO 6X1.5L', generico: typed })], [water])

    const { description } = mockCreateProduct.mock.calls[0][0] as { description: string }
    expect(getGenericoFromDesc(description)).toBe('Água')
  })

  it('creates one product for two lines of the same new SKU, with one spelling', async () => {
    mockGetProduct.mockImplementation(async () => ({
      ...sku(99, 'TALLOW 300G', null),
      description: (mockCreateProduct.mock.calls[0][0] as { description: string }).description,
    }))

    const res = await commit(
      [
        makeLine({ receiptName: 'TALLOW 300G', generico: 'Tallow' }),
        makeLine({ receiptName: 'TALLOW 300G', generico: 'tallow', id: 'line-2' }),
      ],
      [water]
    )

    expect(res.failed).toEqual([])
    expect(mockCreateProduct).toHaveBeenCalledTimes(1)
    expect(mockAddStock.mock.calls.map((c) => c[0])).toEqual([99, 99])
    expect(getGenericoFromDesc(updatedDescription())).toBe('Tallow')
  })

  const detailed = (nomeCurto: string | null): Product => ({
    ...sku(20, 'ATUM POSTA 120G', null),
    description: [
      '[BuyAmount]\n3',
      nomeCurto ? `[NomeCurto]\n${nomeCurto}` : null,
      '[Generico]\nAtum',
      '[UnitGrams]\n85',
      '[Nutricao100]\ncalories:190\nprotein:26\ncarbs:0\nfat:9\nsource:rotulo',
    ]
      .filter(Boolean)
      .join('\n\n'),
  })

  it.each([null, 'Atum em azeite'])(
    'keeps [UnitGrams] and [NomeCurto] (%j) on update and drops the legacy [Nutricao100] block',
    async (nomeCurto) => {
      const tuna = detailed(nomeCurto)
      mockGetProduct.mockResolvedValue(tuna)

      await commit(
        [makeLine({ receiptName: 'ATUM POSTA 120G', generico: 'Conservas', nameOrigin: 'manual' })],
        [tuna]
      )

      const desc = updatedDescription()
      expect(getGenericoFromDesc(desc)).toBe('Conservas')
      expect(getNomeCurtoFromDesc(desc)).toBe(nomeCurto)
      expect(getUnitGramsFromDesc(desc)).toBe(85)
      expect(desc).not.toContain('Nutricao100')
    }
  )

  it('keeps the product generic when the line only carries a suggestion', async () => {
    mockGetProduct.mockResolvedValue(water)

    await commit(
      [makeLine({ receiptName: 'AGUA NASC AUCH 15L', generico: 'Bebidas', nameOrigin: 'fuzzy' })],
      [water]
    )

    expect(getGenericoFromDesc(updatedDescription())).toBe('Água')
  })

  it('does not let IOG MORANGO 4X touch the 8X product', async () => {
    const eight = sku(8, 'IOG MORANGO 8X', 'Iogurte')
    setAlias('IOG MORANGO 8X', 8)
    const receipt = { raw: '', name: 'IOG MORANGO 4X', qty: 1, unitPrice: 1.49, lineTotal: 1.49 }

    const lines = buildReviewLines([receipt], [eight], [])
    expect(lines[0].productId).toBeNull()
    const res = await commit(lines, [eight])

    expect(res.succeeded).toEqual([{ lineId: lines[0].id, productId: 99, created: true }])
    expect(mockGetProduct).not.toHaveBeenCalled()
    expect(mockUpdateProduct).not.toHaveBeenCalled()
    expect(mockAddStock.mock.calls.map((c) => c[0])).toEqual([99])
    expect(getAliasProductId('IOG MORANGO 8X')).toBe(8)
  })

  it('never creates a product without a generic', async () => {
    const res = await commit([makeLine({ receiptName: 'COISA NOVA', generico: '  ' })], [water])

    expect(res.failed).toHaveLength(1)
    expect(res.failed[0].error).toContain('falta o nome genérico')
    expect(mockCreateProduct).not.toHaveBeenCalled()
    expect(mockAddStock).not.toHaveBeenCalled()
  })
})
