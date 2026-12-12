import { describe, expect, it } from 'vitest'
import {
  isVerified,
  parseVerifiedFields,
  upsertVerifiedSection,
} from './verification'
import { buildDespensaDescription } from './despensaAnalytics'

describe('verification', () => {
  it('parses and upserts verified fields', () => {
    const desc = upsertVerifiedSection(
      buildDespensaDescription(1, 2.5),
      new Set(['preco'])
    )
    expect(parseVerifiedFields(desc)).toEqual(new Set(['preco']))
    expect(isVerified(desc, 'preco')).toBe(true)
  })

  it('ignores legacy nutricao/calorias lines', () => {
    const legacy = ['[BuyAmount]', '1', '', '[Verificado]', 'calorias', 'nutricao', 'preco'].join('\n')
    expect(parseVerifiedFields(legacy)).toEqual(new Set(['preco']))
  })

  it('removes section when empty', () => {
    const withV = upsertVerifiedSection('[BuyAmount]\n1', new Set(['preco']))
    const cleared = upsertVerifiedSection(withV, new Set())
    expect(cleared).toBe('[BuyAmount]\n1')
    expect(parseVerifiedFields(cleared).size).toBe(0)
  })
})
