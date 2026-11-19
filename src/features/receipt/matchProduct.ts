import type { Product } from '../../types/grocy'
import { getGenericoFromDesc, getNomeCurtoFromDesc } from '../../utils/despensaAnalytics'
import { editDistance, fuzzyNameEqual } from './editDistance'
import { getAliasProductId } from './receiptAliases'
import { normalizeReceiptName } from './parsers/utils'

export const MATCH_THRESHOLD = 0.45

/**
 * Between MATCH_THRESHOLD and this, a match is a guess. Alone it is shown as a suggestion to
 * confirm instead of being picked silently; the Markety list (see marketyTrip.ts) or a saved
 * pairing is what makes such a guess safe to pick.
 */
export const SURE_THRESHOLD = 0.7

/**
 * A coverage match ("the product's words are all on the receipt line") is a
 * suggestion, never as sure as the identical name: an exact name must still win
 * over a generic product such as `Ovos` for `OVOS SOLO L CNT 12UN`.
 */
const COVERAGE_CAP = 0.9

/** Words that say nothing about which product a line is: brands, joiners, units. */
const NOISE = new Set([
  'cnt', 'continente', 'auchan', 'pingo', 'doce', 'intermarche', 'lidl', 'minipreco', 'aldi',
  'mercadona', 'kg', 'un', 'uni', 'fr', 'frs', 'de', 'da', 'do', 'das', 'dos', 'em', 'com',
  'sem', 'para', 'por',
])

/** Weights/volumes/counts such as 375g, 6x15, 1l, 12un, 2x. */
const SIZE_TOKEN = /^\d+([.,]\d+)?(x\d*)?(g|gr|kg|ml|cl|l|lt|un|uni)?$/

/** Receipt shorthand and everyday synonyms that no edit distance will find. */
const EXPAND: Record<string, string> = {
  qj: 'queijo',
  cer: 'cereais',
  cacetinho: 'pao',
  carcaca: 'pao',
}

/**
 * "1,5%", "15 %", "3.5%": a fat or sugar percentage says which variant it is, not which product.
 * Without this "15%" survived as the word "15" and a milk 1.5% never matched a milk 3.5%.
 */
const PERCENT = /\d+(?:[.,]\d+)?\s*%/g

function withoutPercent(s: string): string {
  return s.replace(PERCENT, ' ')
}

export function words(s: string): string[] {
  return normalizeReceiptName(withoutPercent(s))
    .split(' ')
    .filter((t) => t.length > 1 && !NOISE.has(t) && !SIZE_TOKEN.test(t))
    .map((t) => EXPAND[t] ?? t)
}

function tokenSet(s: string): Set<string> {
  return new Set(
    normalizeReceiptName(withoutPercent(s))
      .split(' ')
      .filter((t) => t.length > 1)
  )
}

/**
 * How well one word is found among the receipt words: 1 exact, 0.85 typo, 0.7
 * abbreviation. Abbreviations need 4 letters so that `esp` (especial) is not
 * taken for `esparguete`; shorter shorthand such as `cer` goes in EXPAND.
 */
function wordFit(word: string, among: string[]): number {
  let best = 0
  for (const u of among) {
    if (u === word) return 1
    if (word.length >= 4 && u.length >= 4 && Math.abs(word.length - u.length) <= 1 && editDistance(word, u) <= 1) {
      best = Math.max(best, 0.85)
    } else {
      const [short, long] = word.length <= u.length ? [word, u] : [u, word]
      if (short.length >= 4 && long.startsWith(short)) best = Math.max(best, 0.7)
    }
  }
  return best
}

/**
 * Fraction of the *product's* words found on the receipt line. Unlike Jaccard it
 * does not punish the long brand-and-size tail of a receipt line, which is why
 * `Cereais pétalas` was never found for `CEREAIS ESP SILH CNT EQUILIBRIO`.
 *
 * In a multi-word product name the first word is the thing itself (`Molho de
 * tomate` is a sauce, not a tomato), so when it is missing the fit is halved,
 * which keeps it below the match threshold.
 */
export function coverage(receiptName: string, productName: string): number {
  const mine = words(productName)
  if (mine.length === 0) return 0
  const theirs = words(receiptName)
  if (theirs.length === 0) return 0
  let sum = 0
  for (const w of mine) sum += wordFit(w, theirs)
  const fit = sum / mine.length
  return mine.length > 1 && wordFit(mine[0], theirs) < 0.7 ? fit * 0.5 : fit
}

function similarity(a: string, b: string): number {
  const ta = tokenSet(a)
  const tb = tokenSet(b)
  if (ta.size === 0 || tb.size === 0) {
    // Fall back to short edit distance on whole normalized names (e.g. cerais↔cereais)
    if (fuzzyNameEqual(a, b, 2)) return 0.85
    return 0
  }

  let overlap = 0
  for (const t of ta) {
    if (tb.has(t)) overlap++
  }
  // Soft token overlap: tokens within edit distance 1 count as half a match
  for (const t of ta) {
    if (tb.has(t)) continue
    for (const u of tb) {
      if (Math.abs(t.length - u.length) <= 1 && editDistance(t, u) <= 1) {
        overlap += 0.5
        break
      }
    }
  }

  const union = new Set([...ta, ...tb]).size
  const jaccard = overlap / union

  const na = normalizeReceiptName(a)
  const nb = normalizeReceiptName(b)
  const contains = na.includes(nb) || nb.includes(na) ? 0.25 : 0
  const editBoost = fuzzyNameEqual(a, b, 2) ? 0.35 : 0

  return Math.min(1, jaccard + contains + editBoost)
}

/** Name used in the pantry, then the short cooking name and the family label. */
function productNames(p: Product): string[] {
  const names = [p.name]
  const curto = getNomeCurtoFromDesc(p.description)
  const generico = getGenericoFromDesc(p.description)
  if (curto && curto.trim()) names.push(curto.trim())
  if (generico && generico.trim()) names.push(generico.trim())
  return names
}

export function productScore(receiptName: string, p: Product): number {
  let best = 0
  for (const name of productNames(p)) {
    const fit = Math.max(similarity(receiptName, name), Math.min(COVERAGE_CAP, coverage(receiptName, name)))
    if (fit > best) best = fit
  }
  // A hair of Jaccard so that, between equally covered products, the one whose
  // whole name is closest to the line comes first.
  return best > 0 ? Math.min(1, best + 0.001 * similarity(receiptName, p.name)) : 0
}

export interface ProductMatch {
  productId: number
  score: number
}

export function findBestProductMatch(
  receiptName: string,
  products: Product[],
  aliasProductId?: number | null
): ProductMatch | null {
  const alias =
    aliasProductId ?? getAliasProductId(receiptName, new Set(products.map((p) => p.id)))
  if (alias != null) {
    const p = products.find((x) => x.id === alias)
    if (p) return { productId: p.id, score: 1 }
  }

  let best: ProductMatch | null = null
  for (const p of products) {
    const score = productScore(receiptName, p)
    if (!best || score > best.score) {
      best = { productId: p.id, score }
    }
  }

  if (best && best.score >= MATCH_THRESHOLD) return best
  return null
}

export function rankProductMatches(receiptName: string, products: Product[]): ProductMatch[] {
  return products
    .map((p) => ({ productId: p.id, score: productScore(receiptName, p) }))
    .filter((m) => m.score > 0.1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
}
