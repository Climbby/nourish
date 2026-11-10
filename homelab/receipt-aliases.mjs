/**
 * Receipt-name → pantry-product pairings, shared by every phone and browser.
 *
 * The app used to keep these in one browser's localStorage, so a pairing learned
 * in the Chrome tab was unknown to the installed app and to the other phone.
 * Stored as { aliases: { "<receipt name, trimmed, lower case>": <product id> } }.
 */

const MAX_KEY_LENGTH = 200
const MAX_ENTRIES = 5000

export function aliasKey(name) {
  return String(name ?? '').trim().toLowerCase()
}

function validProductId(v) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v
  return Number.isInteger(n) && n > 0 ? n : null
}

/**
 * First-time contents: what already happened. Every saved visit receipt has the
 * lines the user approved, each with the product it ended up on. The newest
 * receipt wins when the same name was paired twice.
 */
export function seedAliasesFromReceipts(receipts) {
  const list = Array.isArray(receipts) ? [...receipts] : []
  list.sort((a, b) => String(a?.linked_at ?? a?.purchased_date ?? '').localeCompare(String(b?.linked_at ?? b?.purchased_date ?? '')))
  const out = {}
  for (const r of list) {
    for (const line of Array.isArray(r?.lines) ? r.lines : []) {
      const key = aliasKey(line?.name)
      const id = validProductId(line?.product_id)
      if (key && key.length <= MAX_KEY_LENGTH && id != null) out[key] = id
    }
  }
  return out
}

/**
 * Apply { key: id } to set and { key: null } to forget. Anything malformed is
 * ignored, so a bad client cannot corrupt the file.
 */
export function applyAliasChanges(current, changes) {
  const next = { ...(current && typeof current === 'object' ? current : {}) }
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return next
  for (const [rawKey, value] of Object.entries(changes)) {
    const key = aliasKey(rawKey)
    if (!key || key.length > MAX_KEY_LENGTH) continue
    if (value === null) {
      delete next[key]
      continue
    }
    const id = validProductId(value)
    if (id == null) continue
    if (!(key in next) && Object.keys(next).length >= MAX_ENTRIES) continue
    next[key] = id
  }
  return next
}
