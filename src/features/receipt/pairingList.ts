import type { Product } from '../../types/grocy'

export interface PairingRow {
  /** The receipt text as saved (trimmed, lower case). */
  name: string
  productId: number
  /** The pantry product it points at, or null when that product no longer exists. */
  productName: string | null
}

function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

/**
 * The saved receipt-name → product pairings as rows for the "Associações guardadas" list,
 * grouped by product (A to Z, pairings to a missing product first so they are easy to clear),
 * filtered by a search that looks at both the receipt text and the product name.
 */
export function listPairings(
  map: Record<string, number>,
  products: Product[],
  query = ''
): PairingRow[] {
  const byId = new Map(products.map((p) => [p.id, p.name]))
  const q = fold(query.trim())
  return Object.entries(map)
    .map(([name, productId]) => ({ name, productId, productName: byId.get(productId) ?? null }))
    .filter((r) => !q || fold(r.name).includes(q) || fold(r.productName ?? '').includes(q))
    .sort((a, b) => {
      if ((a.productName === null) !== (b.productName === null)) return a.productName === null ? -1 : 1
      return (
        (a.productName ?? '').localeCompare(b.productName ?? '', 'pt') ||
        a.name.localeCompare(b.name, 'pt')
      )
    })
}
