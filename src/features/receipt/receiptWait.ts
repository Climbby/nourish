/**
 * Pure helpers behind the "a ler o talão" waiting screen.
 *
 * The AI call can't report real progress, so the bar is an honest estimate: it
 * follows how long this device's last reads took, slows down as it nears the
 * end, and never reaches 100% until the reading is actually done.
 */

export type WaitStage = 'prepare' | 'read' | 'match'

export const WAIT_STAGES: { id: WaitStage; label: string }[] = [
  { id: 'prepare', label: 'A endireitar e recortar a foto' },
  { id: 'read', label: 'A ler as linhas do talão' },
  { id: 'match', label: 'A ligar aos produtos da Despensa' },
]

export const DEFAULT_READ_MS = 25_000
const MIN_READ_MS = 8_000
const MAX_READ_MS = 60_000
const HISTORY_KEY = 'nourish-receipt-read-ms'
const HISTORY_MAX = 5

/** Share of the bar each stage owns; "read" is the long one. */
const PREPARE_END = 0.08
const READ_END = 0.9
const MATCH_AT = 0.94

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Typical AI read time on this device, clamped so one odd run can't skew the bar. */
export function expectedReadMs(history: number[]): number {
  const m = median(history.filter((n) => Number.isFinite(n) && n > 0))
  if (m == null) return DEFAULT_READ_MS
  return Math.min(MAX_READ_MS, Math.max(MIN_READ_MS, m))
}

/**
 * Overall progress 0..1. During "read" it eases toward READ_END (≈90% of the
 * read stage by the expected time) and keeps creeping, but stays below 1.
 */
export function estimateProgress(
  stage: WaitStage,
  stageElapsedMs: number,
  expectedMs: number
): number {
  if (stage === 'prepare') return PREPARE_END / 2
  if (stage === 'match') return MATCH_AT
  const t = Math.max(0, stageElapsedMs)
  const frac = 1 - Math.exp((-2.3 * t) / Math.max(1, expectedMs))
  return PREPARE_END + (READ_END - PREPARE_END) * Math.min(frac, 0.995)
}

/** After this the screen admits it is slower than usual and offers a retry. */
export function slowAfterMs(expectedMs: number): number {
  return Math.max(40_000, expectedMs * 1.8)
}

export function isSlow(readElapsedMs: number, expectedMs: number): boolean {
  return readElapsedMs >= slowAfterMs(expectedMs)
}

/** "12 s" / "1 min 05 s" */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s} s`
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`
}

/** Rounded to 5 s so the estimate doesn't flicker. */
export function formatTypical(ms: number): string {
  const s = Math.max(5, Math.round(ms / 5000) * 5)
  return `${s} s`
}

export function loadReadHistory(): number[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'number') : []
  } catch {
    return []
  }
}

export function recordReadDuration(ms: number): void {
  if (!Number.isFinite(ms) || ms <= 0) return
  try {
    const next = [...loadReadHistory(), Math.round(ms)].slice(-HISTORY_MAX)
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next))
  } catch {
    /* quota / private mode: the default estimate is fine */
  }
}
