import { grocy } from '../api/grocy'
import { parseDescription } from './parseDescription'
import type { Recipe } from '../types/grocy'

export interface AddMenuPreviews {
  meal: string[]
}

const EMPTY: AddMenuPreviews = { meal: [] }

function recipeThumbs(recipes: Recipe[], limit = 3): string[] {
  return [...recipes]
    .filter(
      (r) =>
        r.picture_file_name &&
        parseDescription(r.description ?? '').category === 'Completa'
    )
    .sort((a, b) => b.id - a.id)
    .slice(0, limit)
    .map((r) => grocy.pictureUrl(r.picture_file_name!))
}

/** Load recent photo URLs for the Adicionar meal tile (newest first). First URL is used as tile background. */
export async function loadAddMenuPreviews(): Promise<AddMenuPreviews> {
  try {
    const recipes = await grocy.getRecipes()
    return { meal: recipeThumbs(recipes) }
  } catch {
    return { ...EMPTY }
  }
}
