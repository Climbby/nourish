import type { ReactNode } from 'react'
import { grocy } from '../api/grocy'
import type { Recipe } from '../types/grocy'
import { useShowPrices } from '../hooks/useDisplayPrefs'
import { useShowNutrition } from '../hooks/useShowNutrition'
import { parseDescription } from '../utils/parseDescription'
import { eatOutRestaurantName, resolveMealOrigin } from '../utils/mealOrigin'

interface Props {
  recipe: Recipe
  onClick: () => void
  /** Extra trailing control */
  trailing?: ReactNode
}

/** Compact meal row — same layout as Escolher / list view on Refeições. */
export function MealListRow({ recipe, onClick, trailing }: Props) {
  const showNutrition = useShowNutrition()
  const showPrices = useShowPrices()
  const { price, nutrition, location, origin } = parseDescription(recipe.description ?? '')
  const showMacros = showNutrition && nutrition
  const showPrice = showPrices && price != null
  const restaurant = eatOutRestaurantName(resolveMealOrigin(origin), location)

  return (
    <div className="flex items-center gap-1 pr-2">
      <button
        type="button"
        onClick={onClick}
        className="flex-1 min-w-0 flex items-center gap-3 p-2 rounded-lg text-left active:bg-nourish-surface-high focus:outline-none focus:ring-2 focus:ring-inset focus:ring-nourish-primary"
      >
        {recipe.picture_file_name ? (
          <img
            src={grocy.pictureUrl(recipe.picture_file_name)}
            alt=""
            className="w-12 h-12 rounded-lg object-cover flex-shrink-0"
            loading="lazy"
            decoding="async"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-nourish-text truncate">{recipe.name}</p>
          {restaurant && (
            <p className="text-[11px] text-nourish-text-dim truncate mt-0.5">{restaurant}</p>
          )}
          {(showPrice || showMacros) && (
            <p className="text-xs text-nourish-text-dim tabular-nums mt-0.5">
              {showPrice && (
                <span className="text-nourish-primary font-semibold">€{price.toFixed(2)}</span>
              )}
              {showPrice && showMacros && ' · '}
              {showMacros && `${nutrition.calories} kcal`}
            </p>
          )}
        </div>
      </button>
      {trailing}
    </div>
  )
}
