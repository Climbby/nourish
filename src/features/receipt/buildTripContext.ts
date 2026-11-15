import { mapReceiptLinesToList } from '../../api/ai'
import type { Product } from '../../types/grocy'
import {
  buildBacked,
  guessLineItem,
  tripItemsFor,
  type MarketyBought,
  type TripContext,
} from './marketyTrip'
import type { ReceiptLine } from './types'

/**
 * Tie each receipt line to what was ticked as bought in Markety on the day of the shop.
 * Lines whose words are plainly on the list are tied offline; the rest go to the AI as one small
 * text-only question. Returns undefined when there is nothing to go on (no Markety history that
 * day), which leaves the matcher exactly as it was.
 */
export async function buildTripContext(
  lines: ReceiptLine[],
  products: Product[],
  history: MarketyBought[],
  receiptDay: string | null,
  signal?: AbortSignal
): Promise<TripContext | undefined> {
  const { bought } = tripItemsFor(history, receiptDay)
  if (bought.length === 0) return undefined

  const items = bought.map((b) => b.name)
  const backed = buildBacked(bought, products)
  const lineItems: (string | null)[] = lines.map((l) => guessLineItem(l.name, items))

  const unclear = lines
    .map((l, i) => ({ l, i }))
    .filter((x) => lineItems[x.i] == null)
  if (unclear.length > 0) {
    const mapping = await mapReceiptLinesToList(
      unclear.map((x) => ({
        id: String(x.i),
        name: x.l.name,
        qty: x.l.qty,
        lineTotal: x.l.lineTotal,
      })),
      items,
      signal
    )
    for (const x of unclear) {
      const n = mapping[String(x.i)]
      if (n) lineItems[x.i] = items[n - 1] ?? null
    }
  }

  return { items, lineItems, backed }
}
