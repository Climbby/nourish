import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Product } from '../../types/grocy'
import { setAlias } from './receiptAliases'
import { SavedPairings } from './SavedPairings'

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

describe('SavedPairings', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('lists each pairing with its product and a delete button', () => {
    setAlias('pao da avo', 1)
    setAlias('velho nome', 99)
    const html = renderToString(<SavedPairings products={[prod(1, 'Pão')]} />)
    expect(html).toContain('pao da avo')
    expect(html).toContain('Pão')
    expect(html).toContain('Produto já não existe na Despensa')
    expect(html.match(/Apagar associação/g)?.length).toBe(2)
  })

  it('says so when there are none', () => {
    expect(renderToString(<SavedPairings products={[]} />)).toContain('Ainda não há associações guardadas')
  })
})
