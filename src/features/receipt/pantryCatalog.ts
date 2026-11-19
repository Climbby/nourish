/**
 * The pantry as a short text for the AI that ties receipt lines to products and families.
 *
 * String similarity cannot tell that `LEITE UHT MG CNT 1L 1,5%` and `Leite Mimosa Gordo 3,5%`
 * are both milk; a model reading the pantry grouped by family can.
 */
import type { Product } from '../../types/grocy'
import { familyKey, getGenericoFromDesc } from '../../utils/despensaAnalytics'

/** A model has plenty of room, but a pantry of thousands would be slow and costly to send. */
const MAX_PRODUCTS = 900

/** One line of text per name: no separators or line breaks that would break the layout. */
function clean(s: string): string {
  return s.replace(/[;\n\r]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Products grouped by their [Generico] family, then the ones with no family.
 *
 *   Leite: 12 Leite UHT Meio Gordo Continente 1L; 15 Leite Mimosa Gordo 1L
 *   7 Arroz Agulha Cigala 1kg
 *
 * Products in a family come first so that, if the pantry is too big, it is the loose ones that go.
 */
export function buildPantryCatalog(products: Product[], maxProducts = MAX_PRODUCTS): string {
  const families = new Map<string, { label: string; items: Product[] }>()
  const loose: Product[] = []

  for (const p of products) {
    if ((p.active ?? 1) !== 1) continue
    const label = getGenericoFromDesc(p.description)?.trim()
    if (!label) {
      loose.push(p)
      continue
    }
    const key = familyKey(p.name, p.description)
    const group = families.get(key)
    if (group) group.items.push(p)
    else families.set(key, { label, items: [p] })
  }

  let budget = maxProducts
  const familyLines: string[] = []
  for (const { label, items } of [...families.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt'))) {
    if (budget <= 0) break
    const taken = items.slice(0, budget)
    budget -= taken.length
    familyLines.push(`${clean(label)}: ${taken.map((p) => `${p.id} ${clean(p.name)}`).join('; ')}`)
  }

  const looseLines = loose
    .slice(0, Math.max(0, budget))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt'))
    .map((p) => `${p.id} ${clean(p.name)}`)

  const parts: string[] = []
  if (familyLines.length) parts.push(`PRODUTOS POR FAMÍLIA (família: id nome):\n${familyLines.join('\n')}`)
  if (looseLines.length) parts.push(`PRODUTOS SEM FAMÍLIA (id nome):\n${looseLines.join('\n')}`)
  return parts.join('\n\n')
}
