import type { PantryLineMatch } from '../../api/ai'
import type { Product } from '../../types/grocy'
import { getBuyAmountFromDesc, getGenericoFromDesc } from '../../utils/despensaAnalytics'
import {
  listKnownGenericos,
  suggestGenericoForName,
} from '../../utils/genericoSuggestions'
import { familyForListItem, type TripContext } from './marketyTrip'
import { MATCH_THRESHOLD, SURE_THRESHOLD, productScore } from './matchProduct'
import { getAliasProductId } from './receiptAliases'
import { isDepositReceiptLine, isReceiptNameIgnored, loadReceiptIgnoreList } from './receiptIgnore'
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
  const known = listKnownGenericos(products)
  const existing = new Set(products.map((p) => p.id))

  return receiptLines.map((receiptLine, index) => {
    const aliasId = getAliasProductId(receiptLine.name, existing)
    const tripItem = trip?.lineItems[index] ?? null
    const backed = tripItem ? trip?.backed.get(tripItem) : undefined
    const ai = aiMatches?.[index]
    const choice = chooseProduct(receiptLine.name, products, aliasId, backed, tripItem, ai)
    const productId = choice.productId
    const matched = productId != null ? products.find((p) => p.id === productId) : undefined
    const buyAmount =
      productId != null
        ? getBuyAmountFromDesc(matched?.description ?? null, productId)
        : Number.isInteger(receiptLine.qty) && receiptLine.qty >= 1
          ? receiptLine.qty
          : 1

    const nameOrigin: ReviewNameOrigin = choice.origin

    const fromProduct = matched ? getGenericoFromDesc(matched.description) : null
    const suggested = suggestGenericoForName(receiptLine.name, known)
    // A new product's family comes from what you said in Markety ("Leite"), because that is the
    // generic name you shop by; the AI's family is for lines that were not on the list. It is only
    // prefilled: the review screen shows it as "Genérico: …" and it can be changed or dropped.
    const listFamily = tripItem ? familyForListItem(tripItem, backed, products) : ''
    const aiFamily = !fromProduct ? (listFamily || ai?.family || '').trim() : ''
    const generico = (fromProduct || aiFamily || suggested?.label || '').trim()

    return {
      id: `line-${++lineIdCounter}`,
      receiptLine,
      productId,
      productName: receiptLine.name,
      generico,
      nameOrigin,
      genericoChoice: aiFamily ? 'generic' : 'pending',
      stockAmount: buyAmount,
      price: receiptLine.lineTotal,
      included: !isReceiptNameIgnored(receiptLine.name, ignoredNames) && !isDepositReceiptLine(receiptLine.name),
      tripItem,
      listProductIds: backed ? [...backed] : undefined,
      suggestedProductId: choice.suggestedProductId,
    }
  })
}
