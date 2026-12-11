import { describe, expect, it, vi } from 'vitest'

vi.mock('../api/grocy', () => ({
  grocy: {
    pictureUrl: (name: string) => `/recipe/${name}`,
    getRecipes: vi.fn(),
  },
}))

import { grocy } from '../api/grocy'
import { loadAddMenuPreviews } from './addMenuPreviews'
import type { Recipe } from '../types/grocy'

const recipe = (id: number, category: string, pic: string | null): Recipe => ({
  id,
  name: `R${id}`,
  description: `[Categoria]\n${category}`,
  base_servings: 1,
  desired_servings: 1,
  not_check_shoppinglist: 0,
  picture_file_name: pic,
  type: 'normal',
})

describe('loadAddMenuPreviews', () => {
  it('returns up to 3 recent thumbs per category', async () => {
    vi.mocked(grocy.getRecipes).mockResolvedValue([
      recipe(1, 'Completa', 'a.jpg'),
      recipe(2, 'Completa', 'b.jpg'),
      recipe(3, 'Completa', 'c.jpg'),
      recipe(4, 'Completa', 'd.jpg'),
      recipe(5, 'Ligeira', 'e.jpg'),
      recipe(6, 'Ligeira', null),
    ])
    const previews = await loadAddMenuPreviews()
    expect(previews.completa).toEqual(['/recipe/d.jpg', '/recipe/c.jpg', '/recipe/b.jpg'])
    expect(previews.ligeira).toEqual(['/recipe/e.jpg'])
  })
})
