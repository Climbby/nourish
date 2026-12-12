import { useCallback, useState } from 'react'
import type { MealSortMode } from '../utils/mealSort'
import { DEFAULT_MEAL_SORT } from '../utils/mealSort'
import { useProfileScopedKey } from './useProfileScopedKey'

const LEGACY_KEY = 'nourish-display-prefs'

export type MealListView = 'cards' | 'list'

export interface DisplayPrefs {
  showMealPortions: boolean
  mealSort: MealSortMode
  mealListView: MealListView
  /** When true, hide € on browsing UI and the eat-out meal form price field. */
  hidePrices: boolean
  /** When true, hide meals with no photo. */
  hideProductsWithoutImage: boolean
}

export const DEFAULT_DISPLAY_PREFS: DisplayPrefs = {
  showMealPortions: true,
  mealSort: DEFAULT_MEAL_SORT,
  mealListView: 'cards',
  hidePrices: false,
  hideProductsWithoutImage: false,
}

function load(key: string): DisplayPrefs {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return { ...DEFAULT_DISPLAY_PREFS }
    const merged = { ...DEFAULT_DISPLAY_PREFS, ...JSON.parse(raw) } as DisplayPrefs
    if (merged.mealListView !== 'cards' && merged.mealListView !== 'list') {
      merged.mealListView = DEFAULT_DISPLAY_PREFS.mealListView
    }
    merged.hidePrices = Boolean(merged.hidePrices)
    merged.hideProductsWithoutImage = Boolean(merged.hideProductsWithoutImage)
    return merged
  } catch {
    return { ...DEFAULT_DISPLAY_PREFS }
  }
}

export function useDisplayPrefs() {
  const storageKey = useProfileScopedKey(LEGACY_KEY)
  // Held together with the key it was read from: a profile switch swaps in the new profile's
  // prefs during the same render instead of one frame later.
  const [state, setState] = useState(() => ({ key: storageKey, value: load(storageKey) }))
  let prefs = state.value
  if (state.key !== storageKey) {
    prefs = load(storageKey)
    setState({ key: storageKey, value: prefs })
  }

  const updatePref = useCallback(
    <K extends keyof DisplayPrefs>(key: K, value: DisplayPrefs[K]) => {
      setState((prev) => {
        const base = prev.key === storageKey ? prev.value : load(storageKey)
        const next = { ...base, [key]: value }
        try {
          localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
          /* quota / private mode: pref still applies for this session */
        }
        return { key: storageKey, value: next }
      })
    },
    [storageKey]
  )

  return { prefs, updatePref }
}

/** True when browsing UI should show € amounts. */
export function useShowPrices(): boolean {
  const { prefs } = useDisplayPrefs()
  return !prefs.hidePrices
}
