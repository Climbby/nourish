import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { grocy } from '../api/grocy'
import type { Product, QuantityUnit, Recipe, RecipeIngredient } from '../types/grocy'
import { Spinner } from '../components/Spinner'
import { parseDescription, parseSteps } from '../utils/parseDescription'
import {
  eatOutRestaurantName,
  isRestaurantMeal,
  mealOriginLabel,
  otherMealsAtSameRestaurant,
  resolveMealOrigin,
} from '../utils/mealOrigin'
import { useFavourites } from '../hooks/useFavourites'
import { useShowPrices } from '../hooks/useDisplayPrefs'
import { getLastNavPath } from '../utils/navMemory'
import { ingredientDisplayName } from '../utils/despensaAnalytics'
import { displayNameForIngredient } from '../utils/ingredientMatch'
import { useGenericoFavorites } from '../hooks/useGenericoFavorites'
import { asCoords, fetchHomeCoords, peekHomeCoords } from '../utils/homeCoords'
import { distanceFromHome, formatDistanceKm, mapsPlaceUrl, resolveLocalityLabel } from '../utils/locality'
import { getCurrentPosition } from '../utils/supermarketSearch'

function indexById<T extends { id: number }>(rows: T[] | undefined): Record<number, T> {
  return Object.fromEntries((rows ?? []).map((row) => [row.id, row]))
}

function PencilIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
      <path d="M21.731 2.269a2.625 2.625 0 0 0-3.712 0l-1.157 1.157 3.712 3.712 1.157-1.157a2.625 2.625 0 0 0 0-3.712ZM19.513 8.199l-3.712-3.712-8.4 8.4a5.25 5.25 0 0 0-1.32 2.214l-.8 2.685a.75.75 0 0 0 .933.933l2.685-.8a5.25 5.25 0 0 0 2.214-1.32l8.4-8.4Z" />
    </svg>
  )
}

function BackIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6">
      <path
        fillRule="evenodd"
        d="M7.72 12.53a.75.75 0 0 1 0-1.06l7.5-7.5a.75.75 0 1 1 1.06 1.06L9.31 12l6.97 6.97a.75.75 0 1 1-1.06 1.06l-7.5-7.5Z"
        clipRule="evenodd"
      />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
      <path fillRule="evenodd" d="M16.5 4.478v.227a48.816 48.816 0 0 1 3.878.512.75.75 0 1 1-.256 1.478l-.209-.035-1.005 13.07a3 3 0 0 1-2.991 2.77H8.084a3 3 0 0 1-2.991-2.77L4.087 6.66l-.209.035a.75.75 0 0 1-.256-1.478A48.567 48.567 0 0 1 7.5 4.705v-.227c0-1.564 1.213-2.9 2.816-2.951a52.662 52.662 0 0 1 3.369 0c1.603.051 2.815 1.387 2.815 2.951Zm-6.136-1.452a51.196 51.196 0 0 1 3.273 0C14.39 3.05 15 3.684 15 4.478v.113a49.488 49.488 0 0 0-6 0v-.113c0-.794.609-1.428 1.364-1.452Zm-.355 5.945a.75.75 0 1 0-1.5.058l.347 9a.75.75 0 1 0 1.499-.058l-.346-9Zm5.48.058a.75.75 0 1 0-1.498-.058l-.347 9a.75.75 0 0 0 1.499.058l.346-9Z" clipRule="evenodd" />
    </svg>
  )
}

function HeartIcon({ filled }: { filled: boolean }) {
  return filled ? (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6 text-nourish-primary">
      <path d="m11.645 20.91-.007-.003-.022-.012a15.247 15.247 0 0 1-.383-.218 25.18 25.18 0 0 1-4.244-3.17C4.688 15.36 2.25 12.174 2.25 8.25 2.25 5.322 4.714 3 7.688 3A5.5 5.5 0 0 1 12 5.052 5.5 5.5 0 0 1 16.313 3c2.973 0 5.437 2.322 5.437 5.25 0 3.925-2.438 7.111-4.739 9.256a25.175 25.175 0 0 1-4.244 3.17 15.247 15.247 0 0 1-.383.219l-.022.012-.007.004-.003.001a.752.752 0 0 1-.704 0l-.003-.001Z" />
    </svg>
  ) : (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="w-6 h-6 text-nourish-text-dim">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z" />
    </svg>
  )
}

function ExternalIcon() {
  return (
    <svg
      className="w-4 h-4 shrink-0 text-nourish-text-dim"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 4h6v6" />
      <path d="M20 4l-9 9" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  )
}

function MapPinIcon() {
  return (
    <svg
      className="w-5 h-5 shrink-0 mt-0.5 text-nourish-text-dim"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 21s-7-6.1-7-11.5a7 7 0 1 1 14 0C19 14.9 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg
      className="w-4 h-4 shrink-0 text-nourish-text-dim"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

function PlateIcon() {
  return (
    <svg
      className="w-5 h-5 text-nourish-text-dim"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="3.5" />
    </svg>
  )
}

function SiblingMealRow({
  recipe,
  restaurantName,
  showPrices,
}: {
  recipe: Recipe
  /** Shown under the dish when it is from another restaurant at the same spot. */
  restaurantName: string | null
  showPrices: boolean
}) {
  const { price } = parseDescription(recipe.description ?? '')
  return (
    <li>
      <Link
        to={`/meal/${recipe.id}`}
        replace
        className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2 transition-opacity hover:opacity-90 active:opacity-75 focus:outline-none focus-visible:ring-2 focus-visible:ring-nourish-primary"
      >
        {recipe.picture_file_name ? (
          <img
            src={grocy.pictureUrl(recipe.picture_file_name)}
            alt=""
            className="w-12 h-12 shrink-0 rounded-lg object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="w-12 h-12 shrink-0 rounded-lg bg-nourish-surface flex items-center justify-center">
            <PlateIcon />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-snug text-nourish-text line-clamp-2 break-words">
            {recipe.name}
          </span>
          {restaurantName && (
            <span className="block text-xs text-nourish-text-dim truncate">{restaurantName}</span>
          )}
        </span>
        {showPrices && price !== null && (
          <span className="shrink-0 text-sm text-nourish-text-dim tabular-nums">€{price.toFixed(2)}</span>
        )}
        <ChevronIcon />
      </Link>
    </li>
  )
}

function PlaceInfo({ name, detail }: { name: string | null; detail: string }) {
  return (
    <div className="min-w-0 flex-1">
      {name && (
        <p className="text-base font-medium leading-snug text-nourish-primary break-words">{name}</p>
      )}
      {detail && (
        <p className={`text-sm text-nourish-text-dim tabular-nums ${name ? 'mt-0.5' : ''}`}>{detail}</p>
      )}
    </div>
  )
}

export function MealDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { isFavourite, toggle } = useFavourites()
  const { favorites } = useGenericoFavorites()
  const showPrices = useShowPrices()
  const numericId = id ? parseInt(id, 10) : NaN
  // Everything below starts from the cache (the meal card already carried most of it), so opening a
  // meal paints on frame 0; the effects revalidate silently and only swap in what changed.
  const [recipe, setRecipe] = useState<Recipe | null>(() => grocy.peekRecipe(numericId) ?? null)
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>(
    () => grocy.peekRecipeIngredients(numericId) ?? []
  )
  const [products, setProducts] = useState<Record<number, Product>>(() => indexById(grocy.peekProducts()))
  const [units, setUnits] = useState<Record<number, QuantityUnit>>(() => indexById(grocy.peekQuantityUnits()))
  const [lookupsReady, setLookupsReady] = useState(
    () => grocy.peekProducts() !== undefined && grocy.peekQuantityUnits() !== undefined
  )
  const [loading, setLoading] = useState(() => !grocy.peekRecipe(numericId))
  const [error, setError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [kitchenMode, setKitchenMode] = useState(false)
  const [kitchenStep, setKitchenStep] = useState(0)
  const [distanceLabel, setDistanceLabel] = useState<string | null>(null)
  const [localityLabel, setLocalityLabel] = useState<string | null>(null)
  const [allRecipes, setAllRecipes] = useState<Recipe[]>(() => grocy.peekRecipes() ?? [])

  // Moving between sibling meals reuses this component: swap in the new meal's cached data during
  // render, so the previous meal never shows for a frame and no spinner flashes.
  const [shownId, setShownId] = useState(id)
  if (shownId !== id) {
    const cached = grocy.peekRecipe(numericId)
    setShownId(id)
    setRecipe(cached ?? null)
    setIngredients(grocy.peekRecipeIngredients(numericId) ?? [])
    setLoading(!cached)
    setError(null)
  }

  useEffect(() => {
    let mounted = true
    grocy
      .getRecipes()
      .then((list) => { if (mounted) setAllRecipes(list) })
      .catch(() => { /* section simply stays hidden */ })
    return () => { mounted = false }
  }, [])

  // Moving between sibling meals reuses this component: start at the top, close overlays.
  useEffect(() => {
    window.scrollTo(0, 0)
    setKitchenMode(false)
    setKitchenStep(0)
    setConfirmDelete(false)
    setDeleteError(null)
  }, [id])

  const parsed = useMemo(
    () => (recipe ? parseDescription(recipe.description ?? '') : null),
    [recipe]
  )
  const mealLat = parsed?.locationCoords?.latitude
  const mealLon = parsed?.locationCoords?.longitude

  // Distance from the last known home zone, available on frame 0; GPS / a fresh home zone refine it.
  const cachedDistanceLabel = useMemo(() => {
    if (mealLat == null || mealLon == null) return null
    const meters = distanceFromHome(asCoords(peekHomeCoords()), { latitude: mealLat, longitude: mealLon })
    return meters != null ? formatDistanceKm(meters) : null
  }, [mealLat, mealLon])

  useEffect(() => {
    if (mealLat == null || mealLon == null) {
      setDistanceLabel(null)
      return
    }
    const meal = { latitude: mealLat, longitude: mealLon }
    let cancelled = false
    setDistanceLabel(null)
    void (async () => {
      try {
        const home = asCoords(await fetchHomeCoords())
        const homeM = distanceFromHome(home, meal)
        if (!cancelled && homeM != null) setDistanceLabel(formatDistanceKm(homeM))
      } catch {
        /* keep empty until GPS */
      }
      try {
        const user = await getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 4000,
          maximumAge: 120_000,
        })
        const userM = distanceFromHome(user, meal)
        if (!cancelled && userM != null) setDistanceLabel(formatDistanceKm(userM))
      } catch {
        /* home distance already set if available */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [mealLat, mealLon])

  const isRestaurant = !!parsed && isRestaurantMeal(parsed.origin)
  useEffect(() => {
    if (!isRestaurant || mealLat == null || mealLon == null) {
      setLocalityLabel(null)
      return
    }
    let cancelled = false
    setLocalityLabel(null)
    void resolveLocalityLabel({ latitude: mealLat, longitude: mealLon }).then((label) => {
      if (!cancelled) setLocalityLabel(label)
    })
    return () => {
      cancelled = true
    }
  }, [isRestaurant, mealLat, mealLon])

  const productList = useMemo(() => Object.values(products), [products])
  const siblings = useMemo(
    () => (recipe ? otherMealsAtSameRestaurant(recipe, allRecipes) : []),
    [recipe, allRecipes]
  )
  const siblingsMixed = siblings.some((s) => !s.sameRestaurant)

  useEffect(() => {
    const numId = id ? parseInt(id, 10) : NaN
    if (!id || isNaN(numId)) {
      setError('ID inválido')
      setLoading(false)
      return
    }

    let mounted = true
    // Already showing this meal from the cache: revalidate without a spinner, and keep what is on
    // screen if the refresh fails.
    const showing = grocy.peekRecipe(numId) !== undefined
    if (!showing) setLoading(true)
    setError(null)
    Promise.all([
      grocy.getRecipe(numId),
      grocy.getRecipeIngredients(numId),
      grocy.getProducts(),
      grocy.getQuantityUnits(),
    ])
      .then(([r, ingrs, prods, qus]) => {
        if (!mounted) return
        setRecipe(r)
        setIngredients(ingrs)
        setProducts(indexById(prods))
        setUnits(indexById(qus))
        setLookupsReady(true)
      })
      .catch((e: Error) => { if (mounted && !showing) setError(e.message) })
      .finally(() => {
        if (!mounted) return
        setLoading(false)
        // Whatever happened, stop showing placeholders for names: fall back to "Produto N".
        setLookupsReady(true)
      })
    return () => { mounted = false }
  }, [id])

  async function handleDelete(recipeId: number) {
    setDeleting(true)
    setDeleteError(null)
    try {
      await grocy.deleteRecipe(recipeId)
      navigate(getLastNavPath('meals'))
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Erro ao apagar')
      setConfirmDelete(false)
    } finally {
      setDeleting(false)
    }
  }

  const header = (recipeId?: number) => (
    <header className="flex items-center gap-1 px-4 pt-12 pb-3 border-b border-nourish-border">
      <button
        onClick={() => navigate(getLastNavPath('meals'))}
        aria-label="Voltar"
        className="p-2.5 -ml-2.5 text-nourish-text-dim rounded-lg focus:outline-none focus:ring-2 focus:ring-nourish-primary"
      >
        <BackIcon />
      </button>
      <div className="flex-1" />
      {recipeId !== undefined && (
        <>
          <button
            onClick={() => navigate(`/meal/${recipeId}/edit`)}
            aria-label="Editar"
            className="p-2.5 text-nourish-text-dim rounded-lg focus:outline-none focus:ring-2 focus:ring-nourish-primary"
          >
            <PencilIcon />
          </button>
          <button
            onClick={() => toggle(recipeId)}
            aria-label={isFavourite(recipeId) ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
            aria-pressed={isFavourite(recipeId)}
            className="p-2.5 rounded-lg focus:outline-none focus:ring-2 focus:ring-nourish-primary"
          >
            <HeartIcon filled={isFavourite(recipeId)} />
          </button>
          <button
            onClick={() => setConfirmDelete(true)}
            aria-label="Apagar"
            className="p-2.5 -mr-2.5 text-nourish-text-dim hover:text-red-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-nourish-primary"
          >
            <TrashIcon />
          </button>
        </>
      )}
    </header>
  )

  if (loading) return <div className="min-h-screen bg-nourish-bg">{header()}<Spinner /></div>

  if (error || !recipe || !parsed) {
    return (
      <div className="min-h-screen bg-nourish-bg">
        {header()}
        <div className="p-4">
          <div className="p-3 bg-red-900/30 border border-red-800 text-red-400 rounded-xl text-sm">
            {error ?? 'Receita não encontrada'}
          </div>
        </div>
      </div>
    )
  }

  const { ingredients: parsedIngr, steps, price } = parsed
  const origin = resolveMealOrigin(parsed.origin)
  const restaurant = isRestaurantMeal(parsed.origin)
  const restaurantName = eatOutRestaurantName(parsed.origin, parsed.location)
  const mapHref = mapsPlaceUrl({ coords: parsed.locationCoords, label: restaurantName })
  const shownLocality =
    restaurant &&
    localityLabel &&
    localityLabel.trim().toLowerCase() !== (restaurantName ?? '').trim().toLowerCase()
      ? localityLabel
      : null
  const stepLines = restaurant ? [] : parseSteps(steps)
  const showPrice = showPrices && price !== null
  const placeLine = [distanceLabel ?? cachedDistanceLabel, shownLocality].filter(Boolean).join(' · ')
  const hasPlace = restaurant && !!(restaurantName || parsed.locationCoords)
  const meta = [
    mealOriginLabel(origin),
    !restaurant && parsed.timeMinutes !== null ? `${parsed.timeMinutes} min` : null,
    !restaurant && parsed.portions !== null && parsed.portions > 0
      ? `${parsed.portions} ${parsed.portions === 1 ? 'porção' : 'porções'}`
      : null,
  ].filter(Boolean) as string[]

  return (
    <div
      className="min-h-screen bg-nourish-bg"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)' }}
    >
      {header(recipe.id)}

      {recipe.picture_file_name && (
        <img
          src={grocy.pictureUrl(recipe.picture_file_name)}
          alt={recipe.name}
          className="w-full object-cover"
          style={{ height: 260, maxHeight: 260 }}
        />
      )}

      <div className="px-4 pt-5 space-y-6">
        <div>
          <div className="flex items-baseline justify-between gap-4">
            <h1 className="min-w-0 text-[22px] font-semibold leading-snug text-nourish-text break-words">
              {recipe.name}
            </h1>
            {showPrice && (
              <span
                className="shrink-0 text-[22px] font-semibold leading-snug text-white tabular-nums"
                aria-label={`${restaurant ? 'Preço' : 'Custo'} €${price.toFixed(2)}`}
              >
                €{price.toFixed(2)}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-sm text-nourish-text-dim tabular-nums">
            {meta.join(' · ')}
          </p>

          {hasPlace && (
            mapHref ? (
              <a
                href={mapHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={restaurantName ? `Ver ${restaurantName} no Google Maps` : 'Ver no Google Maps'}
                className="-mx-2 mt-3 flex items-start gap-3 rounded-xl px-2 py-3 transition-opacity hover:opacity-90 active:opacity-75 focus:outline-none focus-visible:ring-2 focus-visible:ring-nourish-primary"
              >
                <MapPinIcon />
                <PlaceInfo name={restaurantName ?? 'Ver no Google Maps'} detail={placeLine} />
                <span className="mt-1"><ExternalIcon /></span>
              </a>
            ) : (
              <div className="mt-3 flex items-start gap-3 py-3">
                <MapPinIcon />
                <PlaceInfo name={restaurantName} detail={placeLine} />
              </div>
            )
          )}
        </div>

        {!restaurant && ingredients.length > 0 && (
          <section>
            <h3 className="font-semibold text-nourish-text mb-3">Ingredientes</h3>
            <ul className="space-y-2">
              {ingredients.map((ing) => {
                const product = products[ing.product_id]
                const unit = units[ing.qu_id]
                return (
                  <li key={ing.id} className="flex items-center gap-2 text-sm">
                    <span className="w-1.5 h-1.5 rounded-full bg-nourish-primary flex-shrink-0" />
                    <span className="text-nourish-text">
                      {product ? (
                        ingredientDisplayName(product.name, product.description)
                      ) : lookupsReady ? (
                        `Produto ${ing.product_id}`
                      ) : (
                        <span
                          className="inline-block h-3.5 w-28 rounded bg-nourish-surface-high animate-pulse align-middle"
                          aria-hidden
                        />
                      )}
                    </span>
                    {ing.amount > 0 && (
                      <span className="ml-auto text-nourish-text-dim text-xs tabular-nums">
                        {ing.amount} {unit?.name ?? ''}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {!restaurant && ingredients.length === 0 && parsedIngr && (
          <section>
            <h3 className="font-semibold text-nourish-text mb-3">Ingredientes</h3>
            <ul className="space-y-2">
              {parsed.ingredientItems.map((item, i) => (
                <li key={i} className="flex items-center gap-2 text-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-nourish-primary flex-shrink-0" />
                  <span className="text-nourish-text">
                    {displayNameForIngredient(item.name, productList, favorites)}
                  </span>
                  {item.grams !== null && (
                    <span className="text-nourish-text-dim text-xs tabular-nums">
                      {item.grams} g
                    </span>
                  )}
                  {showPrices && item.price !== null && (
                    <span className="ml-auto text-nourish-text-dim text-xs tabular-nums">
                      €{item.price.toFixed(2)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {!restaurant && stepLines.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-nourish-text">Como fazer</h3>
              {stepLines.length > 1 && (
                <button
                  type="button"
                  onClick={() => { setKitchenStep(0); setKitchenMode(true) }}
                  className="text-xs font-semibold text-nourish-primary focus:outline-none"
                >
                  Modo cozinha
                </button>
              )}
            </div>
            <ol className="space-y-3">
              {stepLines.map((step, i) => (
                <li key={i} className="flex gap-3 text-sm">
                  <span className="w-6 h-6 rounded-full bg-nourish-primary text-nourish-on-primary text-xs font-bold flex items-center justify-center flex-shrink-0">
                    {i + 1}
                  </span>
                  <span className="text-nourish-text-dim leading-relaxed pt-0.5">{step}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {!restaurant && parsed.notes && (
          <section>
            <h3 className="font-semibold text-nourish-text mb-3">Notas</h3>
            <div className="rounded-xl border border-nourish-border bg-nourish-surface p-4">
              <p className="text-sm text-nourish-text-dim leading-relaxed whitespace-pre-line">
                {parsed.notes}
              </p>
            </div>
          </section>
        )}

        {restaurant && siblings.length > 0 && (
          <section className="border-t border-nourish-border pt-5">
            <h3 className="font-semibold text-nourish-text mb-2">
              {siblingsMixed ? 'Mais neste local' : 'Mais deste restaurante'}
            </h3>
            <ul className="space-y-1">
              {siblings.map((other) => (
                <SiblingMealRow
                  key={other.recipe.id}
                  recipe={other.recipe}
                  restaurantName={
                    siblingsMixed && !other.sameRestaurant && other.restaurantName
                      ? other.restaurantName
                      : null
                  }
                  showPrices={showPrices}
                />
              ))}
            </ul>
          </section>
        )}

        {deleteError && (
          <p className="text-red-400 text-xs text-center">{deleteError}</p>
        )}
      </div>

      {kitchenMode && stepLines.length > 0 && (
        <div className="fixed inset-0 z-50 bg-nourish-bg flex flex-col">
          <header className="flex items-center gap-3 px-4 pt-12 pb-4 border-b border-nourish-border">
            <button
              type="button"
              onClick={() => setKitchenMode(false)}
              className="p-2 -ml-2 text-nourish-text-dim rounded-lg focus:outline-none focus:ring-2 focus:ring-nourish-primary"
            >
              <BackIcon />
            </button>
            <h2 className="font-semibold text-nourish-text text-lg truncate flex-1">{recipe.name}</h2>
          </header>
          <div className="flex-1 flex flex-col justify-center px-6 py-8">
            <p className="text-xs text-nourish-text-dim uppercase tracking-wider mb-3">
              Passo {kitchenStep + 1} de {stepLines.length}
            </p>
            <p className="text-nourish-text text-xl leading-relaxed font-medium">{stepLines[kitchenStep]}</p>
          </div>
          <div
            className="flex gap-2 p-4 border-t border-nourish-border"
            style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 16px)' }}
          >
            <button
              type="button"
              disabled={kitchenStep === 0}
              onClick={() => setKitchenStep((s) => s - 1)}
              className="flex-1 py-3.5 rounded-xl border border-nourish-border text-nourish-text-dim font-semibold text-sm disabled:opacity-30 focus:outline-none"
            >
              Anterior
            </button>
            {kitchenStep < stepLines.length - 1 ? (
              <button
                type="button"
                onClick={() => setKitchenStep((s) => s + 1)}
                className="flex-1 py-3.5 rounded-xl bg-nourish-primary text-nourish-on-primary font-semibold text-sm focus:outline-none"
              >
                Seguinte
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setKitchenMode(false)}
                className="flex-1 py-3.5 rounded-xl bg-nourish-primary text-nourish-on-primary font-semibold text-sm focus:outline-none"
              >
                Concluir
              </button>
            )}
          </div>
        </div>
      )}

      {confirmDelete && (
        <div
          className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-sm bg-nourish-surface border-t border-nourish-border p-4"
          style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 16px)' }}
        >
          <div className="flex gap-2">
            <button
              onClick={() => setConfirmDelete(false)}
              disabled={deleting}
              className="flex-1 py-3.5 rounded-xl border border-nourish-border text-nourish-text-dim font-semibold text-sm focus:outline-none"
            >
              Cancelar
            </button>
            <button
              onClick={() => handleDelete(recipe.id)}
              disabled={deleting}
              className="flex-1 py-3.5 rounded-xl bg-red-600 text-white font-semibold text-sm active:opacity-90 disabled:opacity-50 focus:outline-none"
            >
              {deleting ? 'A apagar...' : 'Apagar refeição'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
