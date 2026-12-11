import { grocy } from '../api/grocy'
import { parseDescription } from './parseDescription'
import type { Recipe } from '../types/grocy'

export interface AddMenuPreviews {
  completa: string[]
  ligeira: string[]
}

const EMPTY: AddMenuPreviews = { completa: [], ligeira: [] }

function recipeThumbs(
  recipes: Recipe[],
  category: 'Completa' | 'Ligeira',
  limit = 3
): string[] {
  return [...recipes]
    .filter(
      (r) =>
        r.picture_file_name &&
        parseDescription(r.description ?? '').category === category
    )
    .sort((a, b) => b.id - a.id)
    .slice(0, limit)
    .map((r) => grocy.pictureUrl(r.picture_file_name!))
}

/** Load recent photo URLs per Adicionar category (newest first). First URL is used as tile background. */
export async function loadAddMenuPreviews(): Promise<AddMenuPreviews> {
  try {
    const recipes = await grocy.getRecipes()
    return {
      completa: recipeThumbs(recipes, 'Completa'),
      ligeira: recipeThumbs(recipes, 'Ligeira'),
    }
  } catch {
    return { ...EMPTY }
  }
}
