import { beforeEach, describe, expect, it } from 'vitest'
import { editDistance, fuzzyNameEqual } from './editDistance'
import { getAliasProductId, setAlias } from './receiptAliases'
import { findBestProductMatch } from './matchProduct'
import type { Product } from '../../types/grocy'

describe('editDistance / fuzzyNameEqual', () => {
  it('matches small typos', () => {
    expect(editDistance('cerais', 'cereais')).toBe(1)
    expect(fuzzyNameEqual('cerais', 'cereais')).toBe(true)
    expect(fuzzyNameEqual('NGORDO', 'MGORDO')).toBe(true)
    expect(fuzzyNameEqual('leite', 'agua')).toBe(false)
  })
})

describe('receiptAliases fuzzy', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('resolves alias within edit distance 2', () => {
    setAlias('leite uht mgordo', 42)
    expect(getAliasProductId('leite uht ngordo')).toBe(42)
    expect(getAliasProductId('leite uht mgordo')).toBe(42)
  })
})

describe('findBestProductMatch edit distance', () => {
  const products: Product[] = [
    {
      id: 1,
      name: 'Cereais',
      description: null,
      product_group_id: 1,
      qu_id_stock: 1,
      qu_id_purchase: 1,
      picture_file_name: null,
      calories: null,
    },
    {
      id: 2,
      name: 'Leite',
      description: null,
      product_group_id: 1,
      qu_id_stock: 1,
      qu_id_purchase: 1,
      picture_file_name: null,
      calories: null,
    },
  ]

  it('matches cerais to Cereais', () => {
    const m = findBestProductMatch('cerais', products)
    expect(m?.productId).toBe(1)
    expect(m!.score).toBeGreaterThanOrEqual(0.45)
  })
})

function prod(id: number, name: string, description: string | null = null): Product {
  return {
    id,
    name,
    description,
    product_group_id: 1,
    qu_id_stock: 1,
    qu_id_purchase: 1,
    picture_file_name: null,
    calories: null,
  }
}

describe('findBestProductMatch on real receipt lines', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  const pantry = [
    prod(18, 'Queijo'),
    prod(22, 'Cereais pétalas'),
    prod(25, 'Pão'),
    prod(15, 'Molho de tomate'),
    prod(13, 'Esparguete'),
    prod(9, 'Ovos'),
    prod(41, 'OVOS SOLO L CNT 12UN'),
  ]
  const pick = (name: string, list = pantry) => findBestProductMatch(name, list)?.productId ?? null

  it('finds a short generic product inside a long brand-and-size receipt line', () => {
    expect(pick('CEREAIS ESP SILH CNT EQUILIBRIO')).toBe(22)
    expect(pick('PAO DA AVO')).toBe(25)
  })

  it('knows receipt shorthand and synonyms', () => {
    expect(pick('QJ LIGHT CNT EQUILIB FTS 2X')).toBe(18)
    expect(pick('CACETINHO RUSTICO 140G')).toBe(25)
    expect(pick('CER ESP SILH CNT EQ FR VER 375G')).toBe(22)
  })

  it('does not take a sauce for a tomato, or "esp" for spaghetti', () => {
    expect(pick('TOMATE CHUCHA CNT KG')).toBeNull()
    expect(pick('CER ESP SILH CNT EQ FR VER 375G')).not.toBe(13)
  })

  it('prefers the identical product name over a generic one', () => {
    expect(pick('OVOS SOLO L CNT 12UN')).toBe(41)
    expect(pick('OVOS CLASSE M 6UN')).toBe(9)
  })

  it('also matches the short cooking name and the family label', () => {
    const list = [
      prod(1, 'Atum Continente Posta 120g', '[BuyAmount]\n1\n\n[NomeCurto]\nAtum'),
      prod(2, 'Farinha de trigo', '[BuyAmount]\n1\n\n[Generico]\nÁgua'),
    ]
    expect(pick('ATUM POSTA AO NATURAL BOLINA 84', list)).toBe(1)
    expect(pick('AGUA NASCAUCH6X15', list)).toBe(2)
  })

  it('still resolves a typo from the camera (V for W)', () => {
    const list = [prod(30, 'WEETABIX 430G')]
    expect(pick('VEETABIX 430G', list)).toBe(30)
  })
})

describe('receipt aliases ignore products that no longer exist', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('skips a pairing to a deleted product and uses the next valid one', () => {
    setAlias('leite uht mgordo', 999)
    setAlias('leite uht ngordo', 32)
    expect(getAliasProductId('leite uht mgordo')).toBe(999)
    expect(getAliasProductId('leite uht mgordo', new Set([32]))).toBe(32)
    expect(getAliasProductId('leite uht mgordo', new Set([5]))).toBeNull()
  })

  it('a deleted-product pairing does not block the fuzzy product match', () => {
    setAlias('qj light', 999)
    const m = findBestProductMatch('QJ LIGHT CNT 2X', [prod(18, 'Queijo')])
    expect(m?.productId).toBe(18)
  })
})
