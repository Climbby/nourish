import type { PantryLineMatch } from '../../api/ai'
import type { Product } from '../../types/grocy'
import {
  getBuyAmountFromDesc,
  getGenericoFromDesc,
  getNomeCurtoFromDesc,
} from '../../utils/despensaAnalytics'
import {
  listActiveGenericos,
  normalizeGenericoKey,
  suggestGenericoForName,
} from '../../utils/genericoSuggestions'
import { familyForListItem, type TripContext } from './marketyTrip'
import { MATCH_THRESHOLD, SURE_THRESHOLD, productScore } from './matchProduct'
import { normalizeReceiptName } from './parsers/utils'
import { getAliasProductId } from './receiptAliases'
import { isDepositReceiptLine, isReceiptNameIgnored, loadReceiptIgnoreList } from './receiptIgnore'
import { isActiveProduct } from './receiptProducts'
import type { ReviewLine, ReviewNameOrigin } from './types'

let lineIdCounter = 0

/** A name this close to a product's own name wins even against what the shopping list says. */
const EXACT_THRESHOLD = 0.85

/** Among products of one list item, the best must at least resemble the line a little. */
const BACKED_MIN = 0.2

export interface ProductChoice {
  /** The product to select, or null = create a new entry. */
  productId: number | null
  origin: ReviewNameOrigin
  /** A guess worth one tap to confirm, left unselected on purpose. */
  suggestedProductId: number | null
  score: number
}

/**
 * A coverage match ("the family label is on the line") is capped at 0.9 (see matchProduct.ts), so
 * above this the product's own name is what matched, not just the family it belongs to.
 */
const OWN_NAME_THRESHOLD = 0.92

/**
 * Pick the product for one receipt line.
 *  - a saved pairing always wins;
 *  - the product the AI named wins (it read the whole pantry; see buildAiMatches);
 *  - when the AI answered but named no product, the line is a new variant of its family: only a
 *    near-identical product name still wins, anything else is at most a suggestion to confirm.
 *    (Otherwise the word "leite" matched the family label of every milk and silently picked one,
 *    whatever its percentage or brand);
 *  - without an AI answer: a near-identical name wins, then the products the Markety list says
 *    were bought (`backedIds`), and a weak guess (between MATCH_THRESHOLD and SURE_THRESHOLD) is
 *    only suggested, never picked.
 */
export function chooseProduct(
  lineName: string,
  products: Product[],
  aliasId: number | null,
  backedIds?: Set<number>,
  tripItem?: string | null,
  /** What the AI said about this line (see buildAiMatches); undefined = it said nothing. */
  ai?: PantryLineMatch | null
): ProductChoice {
  if (aliasId != null && products.some((p) => p.id === aliasId)) {
    return { productId: aliasId, origin: 'alias', suggestedProductId: null, score: 1 }
  }

  const aiProduct = ai?.productId != null ? products.find((p) => p.id === ai.productId) : undefined
  if (aiProduct) {
    return {
      productId: aiProduct.id,
      origin: 'fuzzy',
      suggestedProductId: null,
      score: productScore(lineName, aiProduct),
    }
  }

  let best: { id: number; score: number } | null = null
  let bestBacked: { id: number; score: number } | null = null
  for (const p of products) {
    const score = productScore(lineName, p)
    if (!best || score > best.score) best = { id: p.id, score }
    if (backedIds?.has(p.id) && (!bestBacked || score > bestBacked.score)) {
      bestBacked = { id: p.id, score }
    }
  }

  if (ai) {
    if (best && best.score >= OWN_NAME_THRESHOLD) {
      return { productId: best.id, origin: 'fuzzy', suggestedProductId: null, score: best.score }
    }
    if (best && best.score >= MATCH_THRESHOLD) {
      return { productId: null, origin: 'ocr', suggestedProductId: best.id, score: best.score }
    }
    return { productId: null, origin: 'ocr', suggestedProductId: null, score: best?.score ?? 0 }
  }

  if (best && best.score >= EXACT_THRESHOLD) {
    return { productId: best.id, origin: 'fuzzy', suggestedProductId: null, score: best.score }
  }
  if (bestBacked && (backedIds!.size === 1 || bestBacked.score >= BACKED_MIN)) {
    return { productId: bestBacked.id, origin: 'fuzzy', suggestedProductId: null, score: bestBacked.score }
  }
  // The list says what this line is but nothing in the pantry is that yet: do not pin it on a lookalike.
  const listSaysOther = Boolean(tripItem)
  if (best && best.score >= SURE_THRESHOLD && !listSaysOther) {
    return { productId: best.id, origin: 'fuzzy', suggestedProductId: null, score: best.score }
  }
  if (best && best.score >= MATCH_THRESHOLD && !listSaysOther) {
    return { productId: null, origin: 'ocr', suggestedProductId: best.id, score: best.score }
  }
  return { productId: null, origin: 'ocr', suggestedProductId: null, score: best?.score ?? 0 }
}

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
  const knownByKey = new Map(known.map((g) => [normalizeGenericoKey(g), g]))
  const existing = new Set(activeProducts.map((p) => p.id))
  const byNormName = new Map<string, Product>()
  for (const p of activeProducts) {
    const norm = normalizeReceiptName(p.name)
    if (norm && !byNormName.has(norm)) byNormName.set(norm, p)
  }

  return receiptLines.map((receiptLine, index) => {
    const aliasId = getAliasProductId(receiptLine.name, existing)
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

    // 1. Existing alias (or exact active SKU match) -> SKU product's [Generico]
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

    // 4. Clean fallback (known [Generico] similarity, or existing SKU's short cooking name)
    const fallbackSuggested =
      !fromSku && !listFamily && !aiFamily
        ? suggestGenericoForName(receiptLine.name, known)?.label ?? ''
        : ''
    const skuShort =
      !fromSku && !listFamily && !aiFamily && !fallbackSuggested && skuProduct
        ? getNomeCurtoFromDesc(skuProduct.description)?.trim() || ''
        : ''

    const rawGenerico = (fromSku || listFamily || aiFamily || fallbackSuggested || skuShort).trim()
    const generico = rawGenerico
      ? knownByKey.get(normalizeGenericoKey(rawGenerico)) ?? rawGenerico
      : ''

    const nameOrigin: ReviewNameOrigin = fromSku
      ? 'alias'
      : listFamily || aiFamily || fallbackSuggested || skuShort
        ? 'fuzzy'
        : 'ocr'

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
