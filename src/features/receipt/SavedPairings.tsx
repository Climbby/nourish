import { useMemo, useState } from 'react'
import type { Product } from '../../types/grocy'
import { getAllAliases, removeAlias } from './receiptAliases'
import { listPairings } from './pairingList'

/**
 * Every receipt name already paired with a product, so a wrong pairing can be deleted from the
 * phone. A pairing is what makes the same receipt text go to the same product every time; deleting
 * one only means the line is matched fresh next time (nothing in the pantry changes).
 */
export function SavedPairings({ products }: { products: Product[] }) {
  const [map, setMap] = useState(() => getAllAliases())
  const [query, setQuery] = useState('')
  const rows = useMemo(() => listPairings(map, products, query), [map, products, query])
  const total = Object.keys(map).length

  function remove(name: string) {
    removeAlias(name)
    setMap(getAllAliases())
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-nourish-text-dim leading-snug">
        Cada nome de talão que já associaste a um produto. Apaga uma associação errada: da próxima
        vez a linha é associada de novo. Os produtos não mudam.
      </p>
      {total > 6 && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Procurar nome ou produto"
          className="w-full rounded-xl border border-nourish-border bg-nourish-surface px-3 py-2 text-sm text-nourish-text"
        />
      )}
      {rows.length === 0 ? (
        <p className="text-xs text-nourish-text-dim">
          {total === 0 ? 'Ainda não há associações guardadas.' : 'Nada encontrado.'}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li
              key={r.name}
              className="flex items-center gap-2 rounded-xl border border-nourish-border bg-nourish-surface px-3 py-2"
            >
              <div className="flex-1 min-w-0">
                <p className="text-xs text-nourish-text-dim truncate uppercase">{r.name}</p>
                <p className={`text-sm truncate ${r.productName ? 'text-nourish-text' : 'text-amber-400'}`}>
                  {r.productName ?? 'Produto já não existe na Despensa'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => remove(r.name)}
                className="shrink-0 px-2 py-1 text-xs text-nourish-text-dim hover:text-red-400 focus:outline-none focus:ring-2 focus:ring-nourish-primary rounded"
                aria-label={`Apagar associação ${r.name}`}
              >
                Apagar
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
