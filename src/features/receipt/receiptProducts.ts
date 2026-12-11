import type { Product } from '../../types/grocy'
import type { ReviewLine } from './types'

/** Grocy refuses stock for an inactive product ("Product does not exist or is inactive"). */
export function isActiveProduct(p: Pick<Product, 'active'>): boolean {
  return Number(p.active ?? 1) === 1
}

/** The products a receipt line may be matched or added to. */
export function receiptProducts(all: Product[], groupId: number): Product[] {
  return all.filter((p) => p.product_group_id === groupId && isActiveProduct(p))
}

/**
 * A saved draft may still point at a product that has been deactivated or deleted since: the
 * dropdown would show "Criar entrada nova" while saving still used the old id. Unselect it.
 * Returns the same array when nothing needed changing.
 */
export function dropUnavailableProducts(lines: ReviewLine[], products: Product[]): ReviewLine[] {
  const ids = new Set(products.map((p) => p.id))
  if (!lines.some((l) => l.productId != null && !ids.has(l.productId))) return lines
  return lines.map((l) =>
    l.productId != null && !ids.has(l.productId) ? { ...l, productId: null } : l
  )
}
