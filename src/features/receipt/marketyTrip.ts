/**
 * The Markety list as a hint for reading a receipt.
 *
 * In Markety one tap = bought, and the tap is saved with a name and the time. The receipt is from
 * that same shop, so what was ticked that day is a short list of what the receipt should contain.
 * Matching an unclear receipt line against ~15 things you meant to buy is far safer than matching
 * it against the whole pantry, which is how cookies ended up on a detergent.
 */
import type { Product } from '../../types/grocy'
import { familyKey, getGenericoFromDesc, getNomeCurtoFromDesc } from '../../utils/despensaAnalytics'
import { coverage } from './matchProduct'
import { normalizeReceiptName } from './parsers/utils'

/** Same-origin read-only forward to markety-server's GET /history (see nginx.conf). */
const HISTORY_URL = '/markety/history'

export interface MarketyBought {
  name: string
  productId: number | null
  boughtAt: string
}

/** What the matcher needs about one trip. */
export interface TripContext {
  /** Things ticked as bought on that trip, one entry per name. */
  items: string[]
  /** For each receipt line (same order as the lines), the item it was tied to, or null. */
  lineItems: (string | null)[]
  /** Pantry products that belong to an item (name, short name or family word matches). */
  backed: Map<string, Set<number>>
}

/** Read the bought history. Fails soft: no history just means the old behaviour. */
export async function fetchMarketyBought(signal?: AbortSignal): Promise<MarketyBought[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(HISTORY_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return []
    const data: unknown = await res.json()
    const rows = Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown[] }).items : []
    const out: MarketyBought[] = []
    for (const r of rows) {
      const o = r as Record<string, unknown>
      if (typeof o?.name !== 'string' || typeof o?.bought_at !== 'string') continue
      const name = o.name.trim()
      if (!name) continue
      out.push({
        name,
        productId: typeof o.product_id === 'number' && o.product_id > 0 ? o.product_id : null,
        boughtAt: o.bought_at,
      })
    }
    return out
  } catch {
    return []
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** Local calendar day "YYYY-MM-DD" of an ISO timestamp. */
export function localDay(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function shiftDay(day: string, deltaDays: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const dt = new Date(y, m - 1, d + deltaDays)
  return localDay(dt.toISOString()) ?? day
}

const MAX_ITEMS = 60

/**
 * The names bought on the receipt's day. With no date on the receipt, today's, else yesterday's
 * (a receipt is usually scanned the day of the shop or the day after).
 * A whole day rather than a window around the receipt time: the tap can come before or after paying.
 */
export function tripItemsFor(
  history: MarketyBought[],
  receiptDay: string | null,
  now: Date = new Date()
): { day: string | null; bought: MarketyBought[] } {
  const byDay = new Map<string, MarketyBought[]>()
  for (const h of history) {
    const d = localDay(h.boughtAt)
    if (!d) continue
    const list = byDay.get(d)
    if (list) list.push(h)
    else byDay.set(d, [h])
  }
  const today = localDay(now.toISOString()) ?? ''
  const days = receiptDay ? [receiptDay] : [today, shiftDay(today, -1)]
  for (const d of days) {
    const list = byDay.get(d)
    if (list?.length) {
      const sorted = [...list].sort((a, b) => a.boughtAt.localeCompare(b.boughtAt))
      const seen = new Set<string>()
      const unique: MarketyBought[] = []
      for (const h of sorted) {
        const key = normalizeReceiptName(h.name)
        if (!key || seen.has(key)) continue
        seen.add(key)
        unique.push(h)
        if (unique.length >= MAX_ITEMS) break
      }
      return { day: d, bought: unique }
    }
  }
  return { day: null, bought: [] }
}

/** Every name a pantry product answers to: its name, short cooking name, family label. */
function namesOf(p: Product): string[] {
  const out = [p.name]
  const curto = getNomeCurtoFromDesc(p.description)
  const generico = getGenericoFromDesc(p.description)
  if (curto?.trim()) out.push(curto.trim())
  if (generico?.trim()) out.push(generico.trim())
  return out
}

/** All the item's words are among the words of the name (a typo or plural still counts). */
const BACKED_FIT = 0.85

/** Pantry products that a list item stands for. A list item with a product id backs that product. */
export function backedProducts(bought: MarketyBought, products: Product[]): Set<number> {
  const ids = new Set<number>()
  if (bought.productId != null && products.some((p) => p.id === bought.productId)) {
    ids.add(bought.productId)
  }
  for (const p of products) {
    for (const name of namesOf(p)) {
      // coverage(text, thing): how much of `thing`'s words are found in `text`
      if (coverage(name, bought.name) >= BACKED_FIT) {
        ids.add(p.id)
        break
      }
    }
  }
  return ids
}

export function buildBacked(bought: MarketyBought[], products: Product[]): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>()
  for (const b of bought) map.set(b.name, backedProducts(b, products))
  return map
}

/**
 * The cheap, offline way to tie a receipt line to a list item: all of the item's words are on the
 * line (`BOLACHAS MARIA CNT 200G` ← "Bolachas"). The AI does the unclear ones.
 */
export function guessLineItem(lineName: string, items: string[]): string | null {
  let best: { item: string; fit: number } | null = null
  for (const item of items) {
    const fit = coverage(lineName, item)
    if (fit >= BACKED_FIT && (!best || fit > best.fit)) best = { item, fit }
  }
  return best?.item ?? null
}

/** The trailing amounts of a list item: "Bifanas 500 ou 600gr +/-" → "Bifanas". */
const TRAILING_AMOUNT =
  /\s+\d[\d.,]*\s*(?:g|gr|kg|ml|cl|l|un)?(?:\s+(?:ou|e)\s+\d[\d.,]*\s*(?:g|gr|kg|ml|cl|l|un)?)*\s*(?:\+\/-)?\s*$/i

/** A list item as a family name: what you typed in Markety, without the amounts. */
export function cleanListItemName(item: string): string {
  return item.replace(TRAILING_AMOUNT, '').trim() || item.trim()
}

/**
 * The family a receipt line belongs to, given the Markety item it was tied to. In Markety you shop
 * by the generic name ("Leite", "Bolachas doces"), which is what a family is. If the pantry
 * products that item stands for already have a family, that family is used (so "Bolachas doces"
 * joins the existing "Bolachas" instead of starting a second one); otherwise the item's own name is.
 */
export function familyForListItem(
  item: string,
  backedIds: Set<number> | undefined,
  products: Product[]
): string {
  const itemKey = familyKey(item, null)
  const tally = new Map<string, { label: string; n: number }>()
  for (const id of backedIds ?? []) {
    const label = getGenericoFromDesc(products.find((p) => p.id === id)?.description ?? null)?.trim()
    if (!label) continue
    const key = familyKey(label, null)
    const t = tally.get(key)
    if (t) t.n++
    else tally.set(key, { label, n: 1 })
  }
  let best: { label: string; n: number } | null = null
  for (const [key, t] of tally) {
    if (key === itemKey) return t.label
    if (!best || t.n > best.n) best = t
  }
  return best?.label ?? cleanListItemName(item)
}
