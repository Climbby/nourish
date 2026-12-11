/** Shared meal-logging types: which meal of the day, and what it was made of. */
import type { PartRole } from './mealRole'
import { isoDate } from './planDates'

export type MealSlot = 'almoco' | 'jantar'

/** One component of a meal — at most one per role in a slot. */
export interface SlotPart {
  role: PartRole
  recipeId: number
}

export function todayIsoDate(date = new Date()): string {
  return isoDate(date)
}
