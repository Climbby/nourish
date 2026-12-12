import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Product, Recipe, RecipeIngredient, StockItem } from '../types/grocy'
import { grocy } from './grocy'
import { RECIPES_CACHE_KEY, invalidateRecipeIngredients, resetGrocyCache } from './grocyCache'

const recipe = (id: number, name = `R${id}`, type = 'normal'): Recipe => ({
  id,
  name,
  description: `[Categoria]\nCompleta`,
  base_servings: 1,
  desired_servings: 1,
  not_check_shoppinglist: 0,
  picture_file_name: null,
  type,
})

const product = (id: number): Product => ({
  id,
  name: `P${id}`,
  description: null,
  product_group_id: 6,
  qu_id_stock: 1,
  qu_id_purchase: 1,
  picture_file_name: null,
  calories: null,
  active: 1,
})

const ingredient = (id: number, recipeId: number): RecipeIngredient =>
  ({ id, recipe_id: recipeId, product_id: 1, amount: 1, qu_id: 1 }) as RecipeIngredient

/** A fake Grocy: serves JSON by path, records every request, and can hold responses back. */
function fakeGrocy(initial: { recipes?: Recipe[]; products?: Product[]; stock?: StockItem[] } = {}) {
  const db = {
    recipes: initial.recipes ?? [recipe(1), recipe(2), recipe(9, 'Ligeira', 'mealplan-day')],
    products: initial.products ?? [product(1), product(2)],
    stock: initial.stock ?? ([] as StockItem[]),
    ingredients: [ingredient(1, 1), ingredient(2, 2)],
  }
  const calls: string[] = []
  const gates: Promise<void>[] = []
  const fetchFn = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${input}`)
    const gate = gates.shift()
    if (gate) await gate
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => '' }) as Response
    if (method !== 'GET') return { ok: true, status: 204, json: async () => null, text: async () => '' } as Response
    if (input === '/api/objects/recipes') return ok(db.recipes)
    const one = input.match(/^\/api\/objects\/recipes\/(\d+)$/)
    if (one) return ok(db.recipes.find((r) => r.id === Number(one[1])))
    if (input.startsWith('/api/objects/recipes_pos')) {
      const rid = Number(new URLSearchParams(input.split('?')[1]).get('query[]')!.split('=')[1])
      return ok(db.ingredients.filter((i) => i.recipe_id === rid))
    }
    if (input === '/api/objects/products') return ok(db.products)
    if (input === '/api/stock') return ok(db.stock)
    if (input === '/api/objects/quantity_units') return ok([{ id: 1, name: 'un' }])
    throw new Error(`unexpected ${method} ${input}`)
  })
  vi.stubGlobal('fetch', fetchFn)
  const count = (needle: string) => calls.filter((c) => c.includes(needle)).length
  /** Requests for exactly this path (`GET /api/objects/recipes` must not also match `…/recipes_pos`). */
  const exact = (path: string) => calls.filter((c) => c === path || c === `GET ${path}`).length
  /** Hold the next request until `release()` is called. */
  const hold = () => {
    let release!: () => void
    gates.push(new Promise<void>((r) => (release = r)))
    return release
  }
  return { db, calls, count, exact, hold }
}

beforeEach(() => {
  localStorage.clear()
  resetGrocyCache()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('recipes cache', () => {
  it('serves a second getRecipes inside the TTL from memory, filtering to normal recipes', async () => {
    const g = fakeGrocy()
    const first = await grocy.getRecipes()
    const second = await grocy.getRecipes()
    expect(first.map((r) => r.id)).toEqual([1, 2])
    expect(second).toBe(first)
    expect(g.count('GET /api/objects/recipes')).toBe(1)
  })

  it('revalidates once the TTL has passed, and when forced', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'))
    const g = fakeGrocy()
    await grocy.getRecipes()
    vi.setSystemTime(Date.now() + 31_000)
    await grocy.getRecipes()
    expect(g.count('GET /api/objects/recipes')).toBe(2)
    await grocy.getRecipes({ force: true })
    expect(g.count('GET /api/objects/recipes')).toBe(3)
  })

  it('shares one request between concurrent callers (in-flight deduplication)', async () => {
    const g = fakeGrocy()
    const release = g.hold()
    const calls = [grocy.getRecipes(), grocy.getRecipes(), grocy.getRecipes()]
    release()
    const [a, b, c] = await Promise.all(calls)
    expect(b).toBe(a)
    expect(c).toBe(a)
    expect(g.count('GET /api/objects/recipes')).toBe(1)
  })

  it('keeps the same list reference when a revalidation brings identical data', async () => {
    fakeGrocy()
    const first = await grocy.getRecipes()
    const again = await grocy.getRecipes({ force: true })
    expect(again).toBe(first)
  })

  it('peekRecipes is synchronous: undefined when cold, the list once loaded', async () => {
    fakeGrocy()
    expect(grocy.peekRecipes()).toBeUndefined()
    const list = await grocy.getRecipes()
    expect(grocy.peekRecipes()).toBe(list)
  })

  it('persists a snapshot so a reload paints instantly, yet still revalidates', async () => {
    const g = fakeGrocy()
    await grocy.getRecipes()
    expect(JSON.parse(localStorage.getItem(RECIPES_CACHE_KEY)!).v).toHaveLength(2)

    resetGrocyCache() // memory gone…
    localStorage.setItem(RECIPES_CACHE_KEY, JSON.stringify({ t: 1, v: [recipe(1, 'Do disco')] })) // …snapshot survives
    expect(grocy.peekRecipes()?.[0].name).toBe('Do disco')
    expect(g.count('GET /api/objects/recipes')).toBe(1) // peek made no request
    const fresh = await grocy.getRecipes()
    expect(fresh.map((r) => r.name)).toEqual(['R1', 'R2'])
    expect(g.count('GET /api/objects/recipes')).toBe(2) // restored data is never treated as fresh
  })

  it('survives a broken localStorage (quota, private mode) and a corrupt snapshot', async () => {
    fakeGrocy()
    localStorage.setItem(RECIPES_CACHE_KEY, '{oops')
    expect(grocy.peekRecipes()).toBeUndefined()
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    await expect(grocy.getRecipes()).resolves.toHaveLength(2)
    expect(grocy.peekRecipes()).toHaveLength(2)
    setItem.mockRestore()
  })

  it('a failed revalidation rejects but leaves the cached list available', async () => {
    const g = fakeGrocy()
    await grocy.getRecipes()
    g.db.recipes = null as never // server answers garbage → .filter throws
    await expect(grocy.getRecipes({ force: true })).rejects.toBeDefined()
    expect(grocy.peekRecipes()).toHaveLength(2)
  })
})

describe('single recipe, ingredients and peekRecipe', () => {
  it('peekRecipe falls back to the cached recipes list (frame-0 render of a tapped card)', async () => {
    const g = fakeGrocy()
    expect(grocy.peekRecipe(2)).toBeUndefined()
    await grocy.getRecipes()
    expect(grocy.peekRecipe(2)?.name).toBe('R2')
    expect(grocy.peekRecipe(404)).toBeUndefined()
    expect(g.count('GET /api/objects/recipes/')).toBe(0)
  })

  it('peekRecipe also falls back to the localStorage snapshot of the list', () => {
    fakeGrocy()
    localStorage.setItem(RECIPES_CACHE_KEY, JSON.stringify({ t: 1, v: [recipe(7, 'Snapshot')] }))
    expect(grocy.peekRecipe(7)?.name).toBe('Snapshot')
  })

  it('getRecipe caches by id, deduplicates, and force bypasses the TTL', async () => {
    const g = fakeGrocy()
    const release = g.hold()
    const both = [grocy.getRecipe(1), grocy.getRecipe(1)]
    release()
    await Promise.all(both)
    await grocy.getRecipe(1)
    await grocy.getRecipe(2)
    expect(g.count('GET /api/objects/recipes/1')).toBe(1)
    expect(g.count('GET /api/objects/recipes/2')).toBe(1)
    await grocy.getRecipe(1, { force: true })
    expect(g.count('GET /api/objects/recipes/1')).toBe(2)
    expect(grocy.peekRecipe(1)?.id).toBe(1)
  })

  it('caches ingredients per recipe', async () => {
    const g = fakeGrocy()
    expect(grocy.peekRecipeIngredients(1)).toBeUndefined()
    const rows = await grocy.getRecipeIngredients(1)
    expect(rows).toHaveLength(1)
    await grocy.getRecipeIngredients(1)
    await grocy.getRecipeIngredients(2)
    expect(g.count('recipes_pos')).toBe(2)
    expect(grocy.peekRecipeIngredients(1)).toBe(rows)
  })
})

describe('products, stock and units', () => {
  it('serves getProducts / getStock / getQuantityUnits from cache and deduplicates', async () => {
    const g = fakeGrocy()
    const release = g.hold()
    // The duplicate fetch EditMeal used to make: two callers asking at once.
    const both = [grocy.getProducts(), grocy.getProducts(), grocy.getStock(), grocy.getStock()]
    release()
    await Promise.all(both)
    await Promise.all([grocy.getProducts(), grocy.getStock(), grocy.getQuantityUnits(), grocy.getQuantityUnits()])
    expect(g.count('GET /api/objects/products')).toBe(1)
    expect(g.count('GET /api/stock')).toBe(1)
    expect(g.count('quantity_units')).toBe(1)
    expect(grocy.peekProducts()).toHaveLength(2)
    expect(grocy.peekQuantityUnits()).toHaveLength(1)
  })

  it('products and stock go stale after 60 s, units after 5 min', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-12T10:00:00Z'))
    const g = fakeGrocy()
    await Promise.all([grocy.getProducts(), grocy.getStock(), grocy.getQuantityUnits()])
    vi.setSystemTime(Date.now() + 61_000)
    await Promise.all([grocy.getProducts(), grocy.getStock(), grocy.getQuantityUnits()])
    expect([g.count('GET /api/objects/products'), g.count('GET /api/stock'), g.count('quantity_units')]).toEqual([2, 2, 1])
    vi.setSystemTime(Date.now() + 5 * 60_000)
    await grocy.getQuantityUnits()
    expect(g.count('quantity_units')).toBe(2)
  })

  it('getProductStockAmount always asks Grocy (merging products acts on the answer)', async () => {
    const g = fakeGrocy({ stock: [{ product_id: 1, amount: 2, value: 4 } as StockItem] })
    await grocy.getStock()
    await grocy.getProductStockAmount(1)
    expect(g.count('GET /api/stock')).toBe(2)
  })
})

describe('invalidation on every mutation', () => {
  async function warm(g: ReturnType<typeof fakeGrocy>) {
    await Promise.all([
      grocy.getRecipes(),
      grocy.getRecipe(1),
      grocy.getRecipeIngredients(1),
      grocy.getProducts(),
      grocy.getStock(),
    ])
    g.calls.length = 0
  }

  it('createRecipe: the next getRecipes refetches', async () => {
    const g = fakeGrocy()
    await warm(g)
    await grocy.createRecipe({ name: 'Nova' })
    expect(grocy.peekRecipes()).toBeDefined() // still paintable…
    await grocy.getRecipes()
    expect(g.count('GET /api/objects/recipes')).toBe(1) // …but revalidated
  })

  it('updateRecipe: peeks show the edit immediately, and list / entry / ingredients refetch', async () => {
    const g = fakeGrocy()
    await warm(g)
    await grocy.updateRecipe(1, { name: 'Renomeada' })
    expect(grocy.peekRecipe(1)?.name).toBe('Renomeada')
    expect(grocy.peekRecipes()?.find((r) => r.id === 1)?.name).toBe('Renomeada')
    expect(JSON.parse(localStorage.getItem(RECIPES_CACHE_KEY)!).v[0].name).toBe('Renomeada')

    g.db.recipes[0] = recipe(1, 'Renomeada')
    await Promise.all([grocy.getRecipes(), grocy.getRecipe(1), grocy.getRecipeIngredients(1)])
    expect(g.exact('/api/objects/recipes')).toBe(1)
    expect(g.exact('/api/objects/recipes/1')).toBe(1)
    expect(g.count('recipes_pos')).toBe(1)
    // untouched recipes' ingredients stay cached
    await grocy.getRecipeIngredients(2)
    await grocy.getRecipeIngredients(2)
    expect(g.count('recipes_pos')).toBe(2)
  })

  it('deleteRecipe: gone from every peek at once, caches dropped', async () => {
    const g = fakeGrocy()
    await warm(g)
    await grocy.deleteRecipe(1)
    expect(grocy.peekRecipes()?.map((r) => r.id)).toEqual([2])
    expect(grocy.peekRecipe(1)).toBeUndefined()
    expect(grocy.peekRecipeIngredients(1)).toBeUndefined()
    expect(JSON.parse(localStorage.getItem(RECIPES_CACHE_KEY)!).v.map((r: Recipe) => r.id)).toEqual([2])
  })

  it('a failed write still invalidates (it may have been applied)', async () => {
    const g = fakeGrocy()
    await warm(g)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, text: async () => 'boom' }) as Response))
    await expect(grocy.updateRecipe(1, { name: 'x' })).rejects.toThrow(/500/)
    expect(grocy.peekRecipe(1)?.name).toBe('R1') // not merged: we do not know it landed
    vi.stubGlobal('fetch', vi.fn(async (input: string) => ({ ok: true, status: 200, json: async () => (input.includes('/1') ? recipe(1) : []), text: async () => '' }) as Response))
    await grocy.getRecipe(1)
    expect(fetch).toHaveBeenCalled() // went back to the network
  })

  it('a response that left before a write cannot overwrite the cache afterwards', async () => {
    const g = fakeGrocy()
    const release = g.hold()
    const staleRead = grocy.getRecipes() // request in flight (pre-write data)
    await Promise.resolve()
    g.db.recipes = [recipe(1, 'Depois'), recipe(2)]
    await grocy.createRecipe({ name: 'x' }) // invalidates → drops the in-flight request
    release()
    await staleRead
    expect(grocy.peekRecipes()).toBeUndefined() // the old response was not stored
    const fresh = await grocy.getRecipes()
    expect(fresh[0].name).toBe('Depois')
  })

  it('uploadPicture for a recipe invalidates the recipes list', async () => {
    const g = fakeGrocy()
    await warm(g)
    // Just enough browser for convertToWebP: an Image that loads, a canvas that yields a blob.
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} })
    vi.stubGlobal(
      'Image',
      class {
        naturalWidth = 1
        naturalHeight = 1
        onload: (() => void) | null = null
        set src(_v: string) {
          queueMicrotask(() => this.onload?.())
        }
      }
    )
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => ({ drawImage: () => {} }),
        toBlob: (cb: (b: Blob) => void) => cb(new Blob(['x'])),
      }),
    })
    await grocy.uploadPicture(new Blob(['x']) as File)
    await grocy.getRecipes()
    expect(g.exact('/api/objects/recipes')).toBe(1)
  })

  it.each([
    ['createProduct', () => grocy.createProduct({ name: 'n' })],
    ['updateProduct', () => grocy.updateProduct(1, { name: 'n' })],
    ['deleteProduct', () => grocy.deleteProduct(1)],
  ])('%s invalidates products (and the stock rows that embed them)', async (_name, write) => {
    const g = fakeGrocy()
    await warm(g)
    await write()
    await Promise.all([grocy.getProducts(), grocy.getStock()])
    expect(g.count('GET /api/objects/products')).toBe(1)
    expect(g.count('GET /api/stock')).toBe(1)
  })

  it.each([
    ['addStock', () => grocy.addStock(1, 1)],
    ['consumeStock', () => grocy.consumeStock(1, 1)],
    ['setStockAmount', () => grocy.setStockAmount(1, 3)],
    ['undoStockTransaction', () => grocy.undoStockTransaction('abc')],
  ])('%s invalidates stock only', async (_name, write) => {
    const g = fakeGrocy()
    await warm(g)
    await write()
    await Promise.all([grocy.getProducts(), grocy.getStock()])
    expect(g.count('GET /api/stock')).toBe(1)
    expect(g.count('GET /api/objects/products')).toBe(0)
  })

  it('direct writers (mergeProducts) can drop every recipe ingredient cache', async () => {
    const g = fakeGrocy()
    await warm(g)
    await grocy.getRecipeIngredients(2)
    g.calls.length = 0
    invalidateRecipeIngredients()
    await Promise.all([grocy.getRecipeIngredients(1), grocy.getRecipeIngredients(2)])
    expect(g.count('recipes_pos')).toBe(2)
  })
})
