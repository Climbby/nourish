import { useState } from 'react'
import { useProfileScopedKey } from './useProfileScopedKey'

const LEGACY_KEY = 'nourish-favourites'

function load(key: string): Set<number> {
  try {
    const raw = localStorage.getItem(key)
    return raw ? new Set(JSON.parse(raw) as number[]) : new Set()
  } catch {
    return new Set()
  }
}

export function useFavourites() {
  const storageKey = useProfileScopedKey(LEGACY_KEY)
  // Held together with the key it was read from, so a profile switch swaps in the new profile's
  // set during the same render (no frame showing the previous profile's favourites).
  const [state, setState] = useState(() => ({ key: storageKey, value: load(storageKey) }))
  let favourites = state.value
  if (state.key !== storageKey) {
    favourites = load(storageKey)
    setState({ key: storageKey, value: favourites })
  }

  const toggle = (id: number) => {
    setState((prev) => {
      const base = prev.key === storageKey ? prev.value : load(storageKey)
      const next = new Set(base)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      try {
        localStorage.setItem(storageKey, JSON.stringify([...next]))
      } catch {
        /* quota / private mode: still toggles for this session */
      }
      return { key: storageKey, value: next }
    })
  }

  return {
    favourites,
    toggle,
    isFavourite: (id: number) => favourites.has(id),
  }
}
