import type { PantryLineMatch } from '../../api/ai'
import type { Product } from '../../types/grocy'
import {
  getBuyAmountFromDesc,
  getGenericoFromDesc,
  getNomeCurtoFromDesc,
} from '../../utils/despensaAnalytics'
import {
  canonicalizeGenerico,
  listActiveGenericos,
  suggestGenericoForName,
} from '../../utils/genericoSuggestions'
import { familyForListItem, type TripContext } from './marketyTrip'
import { normalizeReceiptName } from './parsers/utils'
import { getAliasProductId, getExactAliasProductId } from './receiptAliases'
import { isDepositReceiptLine, isReceiptNameIgnored, loadReceiptIgnoreList } from './receiptIgnore'
import { isActiveProduct } from './receiptProducts'
import type { ReviewLine, ReviewNameOrigin } from './types'

let lineIdCounter = 0

export function buildReviewLines(
  receiptLines: import('./types').ReceiptLine[],
  products: Product[],
  ignoredNames: string[] = loadReceiptIgnoreList(),
  trip?: TripContext,
  /** What the AI said about each line (index → product and family), see buildAiMatches. */
  aiMatches?: Record<number, PantryLineMatch>
): ReviewLine[] {
  const activeProducts = products.filter(isActiveProduct)
  const known = listActiveGenericos(activeProducts)
  const existing = new Set(activeProducts.map((p) => p.id))
  const byNormName = new Map<string, Product>()
  for (const p of activeProducts) {
    const norm = normalizeReceiptName(p.name)
    if (norm && !byNormName.has(norm)) byNormName.set(norm, p)
  }

  return receiptLines.map((receiptLine, index) => {
    // Only an exact pairing or name ties the line to a product.
    const aliasId = getExactAliasProductId(receiptLine.name, existing)
    const aliasProduct = aliasId != null ? activeProducts.find((p) => p.id === aliasId) : undefined
    const exactProduct = !aliasProduct
      ? byNormName.get(normalizeReceiptName(receiptLine.name))
      : undefined
    const skuProduct = aliasProduct ?? exactProduct
    const productId = skuProduct?.id ?? null
    const buyAmount = skuProduct
      ? getBuyAmountFromDesc(skuProduct.description, skuProduct.id)
      : Number.isInteger(receiptLine.qty) && receiptLine.qty >= 1
        ? receiptLine.qty
        : 1

    const tripItem = trip?.lineItems[index] ?? null
    const backed = tripItem ? trip?.backed.get(tripItem) : undefined
    const ai = aiMatches?.[index]

    // 1. Exact alias (or exact active SKU name) -> SKU product's [Generico]
    const fromAlias = aliasProduct ? getGenericoFromDesc(aliasProduct.description)?.trim() || '' : ''
    const fromExact =
      !fromAlias && exactProduct ? getGenericoFromDesc(exactProduct.description)?.trim() || '' : ''
    const fromSku = fromAlias || fromExact

    // 2. Markety shopping list item name
    const listFamily = !fromSku && tripItem ? familyForListItem(tripItem, backed, activeProducts).trim() : ''

    // 3. AI generico suggestion
    const aiMatchedProduct =
      ai?.productId != null ? activeProducts.find((p) => p.id === ai.productId) : undefined
    const aiProductGen = aiMatchedProduct
      ? getGenericoFromDesc(aiMatchedProduct.description)?.trim() || ''
      : ''
    const aiFamily = !fromSku && !listFamily ? (ai?.family?.trim() || aiProductGen) : ''

    // 4. A pairing saved for a lookalike name: borrow its [Generico], never its product
    const lookalikeId =
      !skuProduct && !listFamily && !aiFamily ? getAliasProductId(receiptLine.name, existing) : null
    const lookalike =
      lookalikeId != null ? activeProducts.find((p) => p.id === lookalikeId) : undefined
    const lookalikeGen = lookalike
      ? getGenericoFromDesc(lookalike.description)?.trim() || ''
      : ''

    // 5. Clean fallback (known [Generico] similarity, or existing SKU's short cooking name)
    const fallbackSuggested =
      !fromSku && !listFamily && !aiFamily && !lookalikeGen
        ? suggestGenericoForName(receiptLine.name, known)?.label ?? ''
        : ''
    const skuShort =
      !fromSku && !listFamily && !aiFamily && !fallbackSuggested && skuProduct
        ? getNomeCurtoFromDesc(skuProduct.description)?.trim() || ''
        : ''

    const suggested = listFamily || aiFamily || lookalikeGen || fallbackSuggested || skuShort
    const generico = canonicalizeGenerico(fromSku || suggested, known)

    // "Associado" only when a saved pairing exists; a same-name match is shown as a suggestion.
    const nameOrigin: ReviewNameOrigin = fromAlias ? 'alias' : fromExact || suggested ? 'fuzzy' : 'ocr'

    return {
      id: `line-${++lineIdCounter}`,
      receiptLine,
      productId,
      productName: receiptLine.name,
      generico,
      nameOrigin,
      genericoChoice: generico ? 'generic' : 'pending',
      stockAmount: buyAmount,
      price: receiptLine.lineTotal,
      included: !isReceiptNameIgnored(receiptLine.name, ignoredNames) && !isDepositReceiptLine(receiptLine.name),
      tripItem,
      listProductIds: backed ? [...backed] : undefined,
      suggestedProductId: null,
    }
  })
}
