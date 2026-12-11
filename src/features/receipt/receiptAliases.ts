import { fuzzyNameEqual } from './editDistance'
import { normalizeReceiptName } from './parsers/utils'

const STORAGE_KEY = 'nourish-receipt-aliases'

/** The same pairings, kept on the homelab so every phone and browser shares them. */
const SERVER_URL = '/nourish/receipt-aliases'

const memoryFallback: Record<string, number> = {}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined'
  } catch {
    return false
  }
}

function loadMap(): Record<string, number> {
  if (!hasLocalStorage()) return { ...memoryFallback }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, number>
    return typeof parsed === 'object' && parsed !== null ? withoutRetired(parsed) : {}
  } catch {
    return {}
  }
}

function saveMap(map: Record<string, number>) {
  if (!hasLocalStorage()) {
    Object.keys(memoryFallback).forEach((k) => delete memoryFallback[k])
    Object.assign(memoryFallback, map)
    return
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
}

function aliasKey(receiptName: string): string {
  return receiptName.trim().toLowerCase()
}

/** Only real browsers talk to the server; unit tests (node) and SSR stay local. */
function canReachServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function'
}

/** Resolves true when there was nothing to send or the server took it, false when it did not. */
function pushToServer(changes: Record<string, number | null>, fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (Object.keys(changes).length === 0) return Promise.resolve(true)
  return fetchFn(SERVER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aliases: changes }),
  }).then(
    (res) => res.ok !== false,
    () => false
  )
}

function pushInBackground(changes: Record<string, number | null>) {
  if (canReachServer()) void pushToServer(changes)
}

/**
 * The pairing saved for this very receipt name (ignoring case, accents and punctuation), never a
 * lookalike. Use this to decide which Grocy product gets written to: `IOG MORANGO 4X` is within two
 * edits of `IOG MORANGO 8X` but is a different product.
 */
export function getExactAliasProductId(
  receiptName: string,
  valid?: ReadonlySet<number>
): number | null {
  const map = loadMap()
  const usable = (id: unknown): id is number =>
    typeof id === 'number' && (!valid || valid.has(id))

  const exact = map[aliasKey(receiptName)]
  if (usable(exact)) return exact

  const norm = normalizeReceiptName(receiptName)
  if (!norm) return null
  for (const [alias, productId] of Object.entries(map)) {
    if (usable(productId) && normalizeReceiptName(alias) === norm) return productId
  }
  return null
}

/**
 * Like getExactAliasProductId but also accepts a name within two edits, so only good for
 * suggestions.
 *
 * `valid` is the set of product ids that still exist in Grocy. A pairing that
 * points at a deleted product is skipped instead of hiding a good one.
 */
export function getAliasProductId(
  receiptName: string,
  valid?: ReadonlySet<number>
): number | null {
  const key = aliasKey(receiptName)
  const map = loadMap()
  const usable = (id: unknown): id is number =>
    typeof id === 'number' && (!valid || valid.has(id))

  const exact = map[key]
  if (usable(exact)) return exact

  for (const [alias, productId] of Object.entries(map)) {
    if (!usable(productId)) continue
    if (fuzzyNameEqual(key, alias, 2)) return productId
  }
  return null
}

/**
 * Two small lists of names kept next to the pairings, so a deletion sticks across devices:
 *  - SYNCED: the names the server had at this device's last good sync. A name this device has but
 *    the server no longer has, and that was in SYNCED, was deleted on another device: drop it here
 *    instead of sending it back up.
 *  - REMOVED: names deleted here that the server has not been told about yet (offline), so the
 *    server's copy does not bring them back.
 */
const SYNCED_KEY = 'nourish-receipt-aliases-synced'
const REMOVED_KEY = 'nourish-receipt-aliases-removed'

function loadKeySet(storageKey: string): Set<string> | null {
  if (!hasLocalStorage()) return null
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.filter((k): k is string => typeof k === 'string')) : null
  } catch {
    return null
  }
}

function saveKeySet(storageKey: string, keys: Set<string>) {
  if (!hasLocalStorage()) return
  try {
    localStorage.setItem(storageKey, JSON.stringify([...keys]))
  } catch {
    /* storage blocked or full: the sync just behaves as before */
  }
}

export function setAlias(receiptName: string, productId: number) {
  const map = loadMap()
  const key = aliasKey(receiptName)
  map[key] = productId
  saveMap(map)
  const removed = loadKeySet(REMOVED_KEY)
  if (removed?.delete(key)) saveKeySet(REMOVED_KEY, removed)
  pushInBackground({ [key]: productId })
}

export function removeAlias(receiptName: string) {
  const map = loadMap()
  const key = aliasKey(receiptName)
  delete map[key]
  saveMap(map)
  const removed = loadKeySet(REMOVED_KEY) ?? new Set<string>()
  removed.add(key)
  saveKeySet(REMOVED_KEY, removed)
  if (!canReachServer()) return
  void pushToServer({ [key]: null }).then((ok) => {
    if (!ok) return
    const left = loadKeySet(REMOVED_KEY)
    if (left?.delete(key)) saveKeySet(REMOVED_KEY, left)
  })
}

/** Repoint every alias that pointed at `fromId` onto `toId`. */
export function repointAliases(fromId: number, toId: number) {
  const map = loadMap()
  const changes: Record<string, number | null> = {}
  for (const [key, id] of Object.entries(map)) {
    if (id === fromId) {
      map[key] = toId
      changes[key] = toId
    }
  }
  if (Object.keys(changes).length > 0) {
    saveMap(map)
    pushInBackground(changes)
  }
}

export function getAllAliases(): Record<string, number> {
  return loadMap()
}

function cleanMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (typeof raw !== 'object' || raw === null) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isInteger(v) && v > 0) out[k] = v
  }
  return out
}

/**
 * Pairings removed on 19 Nov 2026 because they made no sense (a chocolate cereal on diet cereal,
 * Weetabix on petal cereal, a ham pizza on a tuna pizza, a water pack on an inactive product), as
 * receipt name → the wrong product id. A device still running an old copy of the app can send them
 * back to the server, so they are ignored wherever they come from, every time. The same name paired
 * with a different product is a new, good pairing and is kept.
 */
const RETIRED_ALIASES: Record<string, number> = {
  'veetabix 430g': 22,
  'i2 cere fla aucha choc': 33,
  '12 cere fla aucha choco': 33,
  '12 pizza fiambre e quei': 52,
  'agua nascauch6x15': 24,
  'cer esp silh cnt eq fr ver 375g': 22, // the exact line of its own product sent to Cereais pétalas
}

function isRetired(key: string, id: unknown): boolean {
  return Object.prototype.hasOwnProperty.call(RETIRED_ALIASES, key) && RETIRED_ALIASES[key] === id
}

function withoutRetired(map: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(map).filter(([key, id]) => !isRetired(key, id)))
}

/**
 * Share the pairings between devices. The server's answer wins (every device
 * writes to it), pairings only this browser knows are sent up, and any pairing
 * that points at a product that no longer exists, or is retired, is dropped on both sides.
 * `existingProductIds` must cover every active Grocy product, not just the pantry group.
 * Best effort: offline or a server error leaves the local pairings untouched.
 */
export async function syncAliasesWithServer(
  existingProductIds: ReadonlySet<number>,
  fetchFn: typeof fetch = fetch
): Promise<void> {
  try {
    const res = await fetchFn(SERVER_URL, { cache: 'no-store' })
    if (!res.ok) return
    const body = (await res.json()) as { aliases?: unknown }
    const fetched = cleanMap(body.aliases)
    const server = withoutRetired(fetched)
    const local = cleanMap(loadMap())
    const removed = loadKeySet(REMOVED_KEY) ?? new Set<string>()
    const synced = loadKeySet(SYNCED_KEY) // null = this device never synced this way before

    const changes: Record<string, number | null> = {}
    const merged: Record<string, number> = {}
    for (const [key, id] of Object.entries(fetched)) {
      if (isRetired(key, id)) changes[key] = null
    }
    for (const [key, id] of Object.entries(server)) {
      if (removed.has(key)) changes[key] = null // forgotten here, tell the server
      else if (existingProductIds.has(id)) merged[key] = id
      else changes[key] = null // forget a pairing to a deleted product
    }
    for (const [key, id] of Object.entries(local)) {
      if (key in merged || removed.has(key) || !existingProductIds.has(id)) continue
      // Deleted on another device: drop it here too. (An empty server is more likely wiped than
      // emptied one by one, so then this device's pairings are sent back up instead.)
      if (synced?.has(key) && !(key in server) && Object.keys(server).length > 0) continue
      merged[key] = id
      changes[key] = id // the server had nothing usable for it: share this browser's
    }
    saveMap(merged)
    const ok = await pushToServer(changes, fetchFn)
    // What the server now has: its own names that were kept, plus what was just sent if that worked.
    saveKeySet(
      SYNCED_KEY,
      new Set(Object.keys(merged).filter((key) => key in server || (ok && changes[key] === merged[key])))
    )
    if (ok) saveKeySet(REMOVED_KEY, new Set())
  } catch {
    /* offline: keep what this browser has */
  }
}
