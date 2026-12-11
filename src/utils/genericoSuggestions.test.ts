import { describe, expect, it } from 'vitest'
import {
  filterGenericoSuggestions,
  listKnownGenericos,
  suggestGenericoForName,
} from './genericoSuggestions'
import {
  buildDespensaDescription,
  despensaDisplayName,
  familyKey,
  getGenericoFromDesc,
} from './despensaAnalytics'

describe('Generico description', () => {
  it('stores and reads [Generico]', () => {
    const desc = buildDespensaDescription(1, 1.5, { generico: 'Cogumelos' })
    expect(getGenericoFromDesc(desc)).toBe('Cogumelos')
    expect(despensaDisplayName('Cogumelos Continente 250g', desc)).toBe('Cogumelos')
    expect(familyKey('Cogumelos Continente 250g', desc)).toBe(
      familyKey('other', buildDespensaDescription(1, null, { generico: 'cogumelos' }))
    )
  })

  it('preserves Generico when rebuilding', () => {
    const existing = buildDespensaDescription(1, 2, { generico: 'Atum' })
    const next = buildDespensaDescription(6, 2.5, { existingDescription: existing })
    expect(getGenericoFromDesc(next)).toBe('Atum')
  })
})

describe('genericoSuggestions', () => {
  const products = [
    {
      name: 'Cogumelos laminados Continente 250g',
      description: buildDespensaDescription(1, 1.2, { generico: 'Cogumelos' }),
    },
    {
      name: 'Atum em óleo Continente',
      description: buildDespensaDescription(6, 1.5, { nomeCurto: 'Atum' }),
    },
  ]

  it('lists known Generico and cooking names', () => {
    const known = listKnownGenericos(products)
    expect(known).toContain('Cogumelos')
    expect(known).toContain('Atum')
  })

  it('suggests existing family for receipt SKU', () => {
    const known = listKnownGenericos(products)
    const hit = suggestGenericoForName('COGUMELOS LAM CONTINENTE', known)
    expect(hit?.label).toBe('Cogumelos')
  })

  it('filters autocomplete', () => {
    expect(filterGenericoSuggestions('cog', ['Cogumelos', 'Atum', 'Leite'])).toEqual(['Cogumelos'])
  })
})
