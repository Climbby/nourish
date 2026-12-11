import { matchReceiptLinesToPantry, type PantryLineMatch } from '../../api/ai'
import type { Product } from '../../types/grocy'
import { listActiveGenericos } from '../../utils/genericoSuggestions'
import type { TripContext } from './marketyTrip'
import { buildPantryCatalog } from './pantryCatalog'
import type { ReceiptLine } from './types'

/**
 * Ask the AI which pantry product and which generic family each receipt line is, using the
 * pantry grouped by family and the Markety item each line was tied to. Returns line index → match;
 * a line the model said nothing sure about is simply missing, and any failure gives {} (the
 * matcher then behaves exactly as it did before).
 */
export async function buildAiMatches(
  lines: ReceiptLine[],
  products: Product[],
  trip?: TripContext,
  signal?: AbortSignal
): Promise<Record<number, PantryLineMatch>> {
  if (lines.length === 0 || products.length === 0) return {}
  const catalog = buildPantryCatalog(products)
  const answer = await matchReceiptLinesToPantry(
    lines.map((l, i) => ({
      id: String(i),
      name: l.name,
      qty: l.qty,
      lineTotal: l.lineTotal,
      listItem: trip?.lineItems[i] ?? null,
    })),
    catalog,
    new Set(products.map((p) => p.id)),
    listActiveGenericos(products),
    signal
  )
  const out: Record<number, PantryLineMatch> = {}
  for (const [id, match] of Object.entries(answer)) out[Number(id)] = match
  return out
}
