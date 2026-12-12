/**
 * Stale-while-revalidate caches behind `grocy.get*` / `grocy.peek*`.
 *
 *   list / lookup        TTL     persisted
 *   recipes              30 s    localStorage snapshot (instant first paint after a reload)
 *   recipe(id)           30 s    memory
 *   recipeIngredients    60 s    memory
 *   products             60 s    memory
 *   stock                60 s    memory
 *   quantity units       5 min   memory
 *
 * Rules (the part that keeps this safe):
 *  - `peek*` is synchronous, never hits the network and may be stale. Pages paint from it, then
 *    call the matching `get*` to revalidate silently.
 *  - Every Grocy write invalidates what it can change (see the `invalidate*` helpers, called from
 *    `grocy.ts`). Anything that writes to Grocy outside `grocy.ts` must call them too.
 *  - Anything that decides something from a list (committing a receipt, merging products, editing a
 *    meal) should pass `{ force: true }` to skip the TTL.
 */
import type { Product, QuantityUnit, Recipe, RecipeIngredient, StockItem } from '../types/grocy'
import { KeyedSwr, SwrCell, jsonEqual } from '../utils/swrCell'

const SECOND = 1000
const MINUTE = 60 * SECOND

export const RECIPES_CACHE_KEY = 'nourish-grocy-recipes-cache'

function parseRecipes(raw: unknown): Recipe[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.every((r) => r && typeof r === 'object' && typeof (r as Recipe).id === 'number')
    ? (raw as Recipe[])
    : undefined
}

export const recipesCache = new SwrCell<Recipe[]>({
  ttlMs: 30 * SECOND,
  storageKey: RECIPES_CACHE_KEY,
  parse: parseRecipes,
  equals: jsonEqual,
})
export const recipeCache = new KeyedSwr<number, Recipe>({ ttlMs: 30 * SECOND, equals: jsonEqual })
export const recipeIngredientsCache = new KeyedSwr<number, RecipeIngredient[]>({
  ttlMs: MINUTE,
  equals: jsonEqual,
})
export const productsCache = new SwrCell<Product[]>({ ttlMs: MINUTE, equals: jsonEqual })
export const stockCache = new SwrCell<StockItem[]>({ ttlMs: MINUTE, equals: jsonEqual })
export const quantityUnitsCache = new SwrCell<QuantityUnit[]>({ ttlMs: 5 * MINUTE, equals: jsonEqual })

/**
 * Best known copy of one recipe without asking the server: the single-recipe entry or the recipes
 * list, whichever was confirmed more recently. Lets a tap on a meal card render on frame 0.
 */
export function peekRecipeAnywhere(id: number): Recipe | undefined {
  const single = recipeCache.peek(id)
  const fromList = recipesCache.peek()?.find((r) => r.id === id)
  if (!single) return fromList
  if (!fromList) return single
  return recipesCache.stamp > recipeCache.stamp(id) ? fromList : single
}

/** A recipe was created, edited or its photo changed: list and (optionally) one entry go stale. */
export function invalidateRecipes(id?: number): void {
  recipesCache.invalidate()
  if (id !== undefined) {
    recipeCache.invalidate(id)
    recipeIngredientsCache.invalidate(id)
  }
}

/** Edit succeeded: keep `peek` correct (merge what we sent), then mark everything stale. */
export function patchRecipe(id: number, data: Partial<Recipe>): void {
  const merge = (r: Recipe): Recipe => ({ ...r, ...data, id: r.id })
  recipesCache.patch((list) => list.map((r) => (r.id === id ? merge(r) : r)))
  recipeCache.patch(id, merge)
  invalidateRecipes(id)
}

/** Recipe deleted: drop it from every cache so no peek can resurrect it. */
export function forgetRecipe(id: number): void {
  recipesCache.patch((list) => list.filter((r) => r.id !== id))
  recipeCache.delete(id)
  recipeIngredientsCache.delete(id)
  recipesCache.invalidate()
}

/** Recipe ingredient rows changed (one recipe, or all when written from a product merge). */
export function invalidateRecipeIngredients(recipeId?: number): void {
  recipeIngredientsCache.invalidate(recipeId)
}

/** Product created / edited / deleted. Stock rows embed the product, so they go stale too. */
export function invalidateProducts(): void {
  productsCache.invalidate()
  stockCache.invalidate()
}

/** Stock added, consumed, inventoried or undone. (Stock log reads are never cached.) */
export function invalidateStock(): void {
  stockCache.invalidate()
}

/** Back to a cold start, memory and localStorage. Tests only. */
export function resetGrocyCache(): void {
  recipesCache.reset()
  recipeCache.reset()
  recipeIngredientsCache.reset()
  productsCache.reset()
  stockCache.reset()
  quantityUnitsCache.reset()
}
