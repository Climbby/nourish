import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Product } from '../../types/grocy'
import { listActiveGenericos } from '../../utils/genericoSuggestions'
import { ReviewLineCard } from './ReviewLineCard'
import type { ReviewLine } from './types'

function sku(id: number, name: string, generico: string): Product {
  return {
    id,
    name,
    description: `[Generico]\n${generico}`,
    product_group_id: 6,
    qu_id_stock: 1,
    qu_id_purchase: 1,
    picture_file_name: null,
    calories: null,
    active: 1,
  }
}

function makeLine(overrides: Partial<ReviewLine> = {}): ReviewLine {
  return {
    id: 'line-1',
    receiptLine: {
      raw: 'AGUA LUSO 6X1.5L 2,99',
      name: 'AGUA LUSO 6X1.5L',
      qty: 1,
      unitPrice: 2.99,
      lineTotal: 2.99,
    },
    productId: null,
    productName: 'AGUA LUSO 6X1.5L',
    generico: 'Água',
    nameOrigin: 'fuzzy',
    genericoChoice: 'generic',
    stockAmount: 1,
    price: 2.99,
    included: true,
    ...overrides,
  }
}

describe('ReviewLineCard', () => {
  it('renders only deduplicated generic names in the selector and never SKU names', () => {
    const products = [
      sku(1, 'AGUA S/GAS CONTINENTE 6L', 'Água'),
      sku(2, 'AGUA NASC AUCH 15L', 'Água'),
      sku(3, 'COGUMELOS LAMINADOS 250G', 'Cogumelos'),
    ]
    const knownGenericos = listActiveGenericos(products)
    expect(knownGenericos).toEqual(['Água', 'Cogumelos'])

    const html = renderToString(
      <ReviewLineCard
        line={makeLine()}
        knownGenericos={knownGenericos}
        onUpdate={() => {}}
      />
    )

    expect(html).toContain('AGUA LUSO 6X1.5L')
    expect(html).toContain('<option value="Água" selected="">Água</option>')
    expect(html.match(/<option value="Água"/g)?.length).toBe(1)
    expect(html).toContain('<option value="Cogumelos">Cogumelos</option>')
    expect(html).toContain('+ Novo genérico…')
    expect(html).not.toContain('AGUA S/GAS CONTINENTE 6L')
    expect(html).not.toContain('AGUA NASC AUCH 15L')
    expect(html).not.toContain('COGUMELOS LAMINADOS 250G')
    expect(html).not.toContain('Nome da variante (SKU)')
    expect(html).not.toContain('Manter como está')
  })

  it('includes a new suggested generic option when not yet in knownGenericos', () => {
    const html = renderToString(
      <ReviewLineCard
        line={makeLine({
          receiptLine: {
            raw: 'TALLOW BOVINO 300G 4,50',
            name: 'TALLOW BOVINO 300G',
            qty: 1,
            unitPrice: 4.5,
            lineTotal: 4.5,
          },
          productName: 'TALLOW BOVINO 300G',
          generico: 'Tallow',
        })}
        knownGenericos={['Água', 'Cogumelos']}
        onUpdate={() => {}}
      />
    )

    const text = html.replace(/<!-- -->/g, '')
    expect(text).toContain('<option value="Tallow" selected="">Tallow (novo)</option>')
    expect(text).toContain('Confirmar')
  })
})
