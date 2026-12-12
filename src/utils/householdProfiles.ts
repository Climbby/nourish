import { SwrCell, jsonEqual } from './swrCell'

export interface HouseholdProfile {
  id: string
  name: string
  color: string
}

export const DEFAULT_HOUSEHOLD_PROFILES: HouseholdProfile[] = [
  { id: 'francisco', name: 'Francisco', color: '#2dd4bf' },
  { id: 'pai', name: 'Pai', color: '#f59e0b' },
]

const ACTIVE_KEY = 'nourish-active-profile'
const PROFILE_CHANGE_EVENT = 'nourish-active-profile-change'

const LEGACY_PREF_KEYS = [
  'nourish-display-prefs',
  'nourish-favourites',
  'nourish-planned-slots',
  'nourish-suggestion-preference',
  'nourish-suggestion-salt',
  'nourish-plan-origins',
  'nourish-meal-access-order',
] as const

export function getActiveProfileId(): string | null {
  try {
    const raw = localStorage.getItem(ACTIVE_KEY)
    return raw && raw.trim() ? raw.trim() : null
  } catch {
    return null
  }
}

export function profileScopedKey(legacyKey: string, profileId?: string | null): string {
  const id = profileId ?? getActiveProfileId()
  if (!id) return legacyKey
  const suffix = legacyKey.startsWith('nourish-') ? legacyKey.slice('nourish-'.length) : legacyKey
  return `nourish:${id}:${suffix}`
}

/** Copy unprefixed legacy prefs into a profile namespace once. */
export function migrateLegacyPrefsIntoProfile(profileId: string): void {
  try {
    for (const legacy of LEGACY_PREF_KEYS) {
      const scoped = profileScopedKey(legacy, profileId)
      if (localStorage.getItem(scoped) != null) continue
      const raw = localStorage.getItem(legacy)
      if (raw != null) localStorage.setItem(scoped, raw)
    }
  } catch {
    /* ignore */
  }
}

export function setActiveProfileId(profileId: string): void {
  migrateLegacyPrefsIntoProfile(profileId)
  localStorage.setItem(ACTIVE_KEY, profileId)
  window.dispatchEvent(new CustomEvent(PROFILE_CHANGE_EVENT, { detail: profileId }))
}

export function clearActiveProfileId(): void {
  localStorage.removeItem(ACTIVE_KEY)
  window.dispatchEvent(new CustomEvent(PROFILE_CHANGE_EVENT, { detail: null }))
}

export function onActiveProfileChange(cb: (profileId: string | null) => void): () => void {
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<string | null>).detail
    cb(detail ?? getActiveProfileId())
  }
  window.addEventListener(PROFILE_CHANGE_EVENT, handler)
  return () => window.removeEventListener(PROFILE_CHANGE_EVENT, handler)
}

/** Keep the entries that look like profiles; undefined when none do (so "no list", never "empty"). */
export function parseHouseholdProfiles(raw: unknown): HouseholdProfile[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const list = raw.filter(
    (p): p is HouseholdProfile =>
      !!p &&
      typeof p === 'object' &&
      typeof (p as HouseholdProfile).id === 'string' &&
      (p as HouseholdProfile).id.trim() !== '' &&
      typeof (p as HouseholdProfile).name === 'string' &&
      typeof (p as HouseholdProfile).color === 'string'
  )
  return list.length > 0 ? list : undefined
}

/**
 * Ask the server for the household profiles. Resolves to null on any network / HTTP / malformed /
 * empty answer: "could not find out" is not the same as "the list is X", and callers must not act
 * on it (in particular, never sign the active profile out).
 */
export async function fetchHouseholdProfiles(): Promise<HouseholdProfile[] | null> {
  try {
    const res = await fetch('/nourish/profiles', { cache: 'no-store' })
    if (!res.ok) return null
    const data = (await res.json()) as { profiles?: unknown } | null
    return parseHouseholdProfiles(data?.profiles) ?? null
  } catch {
    return null
  }
}

export async function persistHouseholdProfiles(profiles: HouseholdProfile[]): Promise<void> {
  try {
    await fetch('/nourish/profiles', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profiles }),
    })
  } catch {
    /* offline — profiles still usable from last GET / defaults */
  }
}

// ── Shared profile store ────────────────────────────────────────────────────────────────────────
// One list for the whole app, seeded synchronously (memory → localStorage → defaults) so every
// page's ProfileSwitcher paints the active profile's name on its first frame. Mounting a page
// revalidates it in the background (at most once per TTL, concurrent calls share one request).

export const PROFILES_CACHE_KEY = 'nourish-household-profiles-cache'
export const PROFILES_TTL_MS = 60_000

const profilesCell = new SwrCell<HouseholdProfile[]>({
  ttlMs: PROFILES_TTL_MS,
  storageKey: PROFILES_CACHE_KEY,
  parse: parseHouseholdProfiles,
  equals: jsonEqual,
})

export interface HouseholdProfilesSnapshot {
  /** Never empty: defaults until the real list is known. */
  profiles: HouseholdProfile[]
  /** False only while nothing is known at all (no cache, first request still running). */
  resolved: boolean
}

let attempted = false
let snapshot: HouseholdProfilesSnapshot | null = null
const profileListeners = new Set<() => void>()

function notifyProfiles(): void {
  for (const listener of [...profileListeners]) listener()
}
profilesCell.subscribe(notifyProfiles)

/** Stable between changes (safe for useSyncExternalStore). */
export function getHouseholdProfilesSnapshot(): HouseholdProfilesSnapshot {
  const known = profilesCell.peek()
  const profiles = known ?? DEFAULT_HOUSEHOLD_PROFILES
  const resolved = known !== undefined || attempted
  if (!snapshot || snapshot.profiles !== profiles || snapshot.resolved !== resolved) {
    snapshot = { profiles, resolved }
  }
  return snapshot
}

export function subscribeHouseholdProfiles(listener: () => void): () => void {
  profileListeners.add(listener)
  return () => {
    profileListeners.delete(listener)
  }
}

/** Replace the shared list (local edit): every mounted `useHouseholdProfiles()` updates at once. */
export function setHouseholdProfiles(next: HouseholdProfile[]): void {
  profilesCell.set(next)
}

/** Save the list to the server and share it locally straight away. */
export async function saveHouseholdProfiles(next: HouseholdProfile[]): Promise<void> {
  setHouseholdProfiles(next)
  await persistHouseholdProfiles(next)
}

/**
 * Revalidate the shared list. Resolves true when the list is known to be current (cache hit or
 * server answer), false when the server could not be reached; the cached list stays in place.
 * The active profile is cleared only when the server really answered with a list that lacks it.
 */
export async function refreshHouseholdProfiles(opts: { force?: boolean } = {}): Promise<boolean> {
  let answered = false
  try {
    const list = await profilesCell.get(async () => {
      const fetched = await fetchHouseholdProfiles()
      if (!fetched) throw new Error('profiles unavailable')
      answered = true
      return fetched
    }, opts)
    const current = getActiveProfileId()
    // `peek() === list` ⇒ nothing (e.g. a rename) replaced it while the request was in flight.
    if (answered && current && profilesCell.peek() === list && !list.some((p) => p.id === current)) {
      clearActiveProfileId()
    }
    return true
  } catch {
    return false
  } finally {
    if (!attempted) {
      attempted = true
      // Only matters to anyone still waiting on a first answer (no cached list).
      if (profilesCell.peek() === undefined) notifyProfiles()
    }
  }
}

/** Forget everything (memory + localStorage). Tests only. */
export function resetHouseholdProfilesCache(): void {
  profilesCell.reset()
  attempted = false
  snapshot = null
}

export function createProfileId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return slug || `perfil-${Date.now().toString(36)}`
}

const PROFILE_COLORS = ['#2dd4bf', '#f59e0b', '#60a5fa', '#f472b6', '#a78bfa', '#34d399']

export function nextProfileColor(existing: HouseholdProfile[]): string {
  const used = new Set(existing.map((p) => p.color))
  return PROFILE_COLORS.find((c) => !used.has(c)) ?? PROFILE_COLORS[existing.length % PROFILE_COLORS.length]
}
