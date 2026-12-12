import type { ParsedRecipe } from './parseDescription'

export type VerificationFilterKey = 'preco' | 'unverified'

export function mealMatchesVerificationFilters(
  parsed: ParsedRecipe,
  active: Set<VerificationFilterKey>
): boolean {
  if (active.size === 0) return true

  const precoOk = parsed.verified.includes('preco')
  const hasPrice = parsed.price !== null
  const isUnverified = !hasPrice || !precoOk

  if (active.has('preco') && precoOk) return true
  if (active.has('unverified') && isUnverified) return true
  return false
}
