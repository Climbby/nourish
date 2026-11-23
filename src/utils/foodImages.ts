// Generic photos for pantry products and families that have no Grocy product photo: "Leite", "Bolachas", "Pão"… (same library and matcher as Markety)
// The files live in public/foods/<slug>.webp (see public/foods/CREDITS.md); foodImageData.ts says which names use which.
import { FOOD_IMAGES } from './foodImageData'

/** Case- and accent-insensitive key: "Pão " → "pao". */
function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()
}

const STOPWORDS = new Set(['de', 'do', 'da', 'dos', 'das', 'para', 'com', 'sem', 'e', 'ou', 'em', 'a', 'o', 'os', 'as', 'um', 'uma'])

/** Words of a name without accents, case, stop words or a plural "s" ("Bolachas doces" → bolacha, doce). */
function words(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOPWORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
}

const index = FOOD_IMAGES.map((f) => ({ slug: f.slug, aliases: f.names.map(words).filter((a) => a.length > 0) }))

/**
 * Picture URL for a generic item name, or null when nothing fits.
 * The most specific name wins ("Queijo flamengo" or "Molho de tomate" over plain "tomate"); on a tie, the one
 * that comes first in what was typed ("Bananas ou maçã" → banana).
 */
export function foodImageFor(name: string): string | null {
  const have = words(name)
  if (have.length === 0) return null
  let best: { slug: string; score: number; pos: number } | null = null
  for (const entry of index) {
    for (const alias of entry.aliases) {
      if (!alias.every((w) => have.includes(w))) continue
      const pos = Math.min(...alias.map((w) => have.indexOf(w)))
      if (!best || alias.length > best.score || (alias.length === best.score && pos < best.pos)) best = { slug: entry.slug, score: alias.length, pos }
    }
  }
  return best ? `/foods/${best.slug}.webp` : null
}
