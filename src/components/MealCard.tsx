import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Recipe } from '../types/grocy'
import { grocy } from '../api/grocy'
import { useShowPrices } from '../hooks/useDisplayPrefs'
import { useShowNutrition } from '../hooks/useShowNutrition'
import { parseDescription } from '../utils/parseDescription'
import { eatOutRestaurantName, resolveMealOrigin } from '../utils/mealOrigin'
import { VerifiedBadge } from './VerifiedBadge'

interface Props {
  recipe: Recipe
  showPortions?: boolean
}

export function MealCard({ recipe, showPortions }: Props) {
  const navigate = useNavigate()
  const showNutrition = useShowNutrition()
  const showPrices = useShowPrices()
  const [imgError, setImgError] = useState(false)
  const { nutrition, price, portions, verified, location, origin } = parseDescription(
    recipe.description ?? ''
  )
  const nutricaoOk = verified.includes('nutricao')
  const showMacros = showNutrition && nutrition
  const showPrice = showPrices && price !== null
  const restaurant = eatOutRestaurantName(resolveMealOrigin(origin), location)

  return (
    <div className="bg-nourish-surface rounded-2xl overflow-hidden border border-nourish-border text-left w-full h-full flex flex-col">
      <button
        type="button"
        onClick={() => navigate(`/meal/${recipe.id}`)}
        className="flex flex-col flex-1 min-h-0 text-left active:scale-[0.98] transition-transform duration-100 focus:outline-none focus:ring-2 focus:ring-nourish-primary focus:ring-inset"
      >
        {(recipe.picture_file_name || (showPortions && portions !== null && portions > 0)) && (
          <div className="relative flex-shrink-0">
            {recipe.picture_file_name && !imgError ? (
              <img
                src={grocy.pictureUrl(recipe.picture_file_name)}
                alt={recipe.name}
                className="w-full object-cover"
                style={{ aspectRatio: '4/3' }}
                loading="lazy"
                decoding="async"
                onError={() => setImgError(true)}
              />
            ) : recipe.picture_file_name ? (
              <div className="w-full bg-nourish-surface-high" style={{ aspectRatio: '4/3' }} />
            ) : null}
            {showPortions && portions !== null && portions > 0 && (
              <span className="absolute top-2 right-2 bg-nourish-primary text-nourish-on-primary text-xs font-bold px-2 py-0.5 rounded-full">
                {portions}×
              </span>
            )}
          </div>
        )}
        <div className="p-3 flex flex-col flex-1 gap-2">
          <h3 className="font-semibold text-nourish-text text-sm leading-snug line-clamp-2 min-h-[2.5rem]">
            {recipe.name}
          </h3>
          {restaurant && (
            <p className="text-[11px] text-nourish-text-dim leading-snug truncate">{restaurant}</p>
          )}

          {(showPrice || showMacros) && (
            <div className="mt-auto flex items-center justify-between gap-1 flex-wrap">
              {showPrice && (
                <span className="text-nourish-primary text-xs font-semibold">
                  €{price.toFixed(2)}
                </span>
              )}
              {showMacros && (
                <div className="flex gap-1 items-center">
                  {nutricaoOk && <VerifiedBadge verified className="mr-0.5" />}
                  <span className="px-1.5 py-0.5 bg-nourish-surface-high rounded-full text-nourish-text-dim text-xs tabular-nums">
                    {nutrition.protein}g P
                  </span>
                  <span className="px-1.5 py-0.5 bg-nourish-surface-high rounded-full text-nourish-text-dim text-xs tabular-nums">
                    {nutrition.carbs}g C
                  </span>
                  <span className="px-1.5 py-0.5 bg-nourish-surface-high rounded-full text-nourish-text-dim text-xs tabular-nums">
                    {nutrition.fat}g F
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </button>

    </div>
  )
}
