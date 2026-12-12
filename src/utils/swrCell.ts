/**
 * Tiny stale-while-revalidate cell, zero dependencies.
 *
 * One cell holds one value (a list, a profile set, a coordinate pair…):
 *  - `peek()`     last known value, synchronously: memory first, then the optional localStorage
 *                 snapshot. Never touches the network and may be stale: always follow with `get()`.
 *  - `get(load)`  value younger than `ttlMs` → returned as is; otherwise `load()` runs. Concurrent
 *                 callers share one request. A failed load leaves the previous value in place.
 *  - `invalidate()` marks the value stale (next `get` reloads) and drops any request already in
 *                 flight, so a response that left before a write can never overwrite fresher data.
 *
 * A value restored from localStorage is always treated as stale: it paints instantly, but the first
 * `get()` still revalidates it.
 */

export interface SwrCellOptions<T> {
  ttlMs: number
  /** Persist the value here (JSON). Reads and writes never throw: SSR, quota, private mode. */
  storageKey?: string
  /** Validate / normalise a value read from storage; return undefined to drop it. */
  parse?: (raw: unknown) => T | undefined
  /** When a fresh load equals the held value, keep the old reference (no pointless re-render). */
  equals?: (a: T, b: T) => boolean
}

export interface GetOptions {
  /** Skip the TTL (and any request already in flight) and ask the source again. */
  force?: boolean
}

export function jsonEqual<T>(a: T, b: T): boolean {
  if (a === b) return true
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

export class SwrCell<T> {
  private value: T | undefined
  private fetchedAt = 0
  private hydrated = false
  private inflight: Promise<T> | null = null
  private epoch = 0
  private readonly listeners = new Set<() => void>()

  constructor(private readonly opts: SwrCellOptions<T>) {}

  /** Last known value (memory → localStorage), or undefined when nothing is known yet. */
  peek(): T | undefined {
    this.hydrate()
    return this.value
  }

  /** When the held value was last confirmed by the source (0 = stale / restored from storage). */
  get stamp(): number {
    return this.fetchedAt
  }

  isFresh(): boolean {
    return this.peek() !== undefined && Date.now() - this.fetchedAt < this.opts.ttlMs
  }

  get(load: () => Promise<T>, { force = false }: GetOptions = {}): Promise<T> {
    const held = this.peek()
    if (!force && held !== undefined && this.isFresh()) return Promise.resolve(held)
    if (!force && this.inflight) return this.inflight

    const epoch = this.epoch
    const request: Promise<T> = load()
      .then((loaded) => {
        // Superseded by a write, an invalidation or a newer forced request: hand the data back to
        // this caller, but do not let it overwrite what is held.
        if (this.epoch !== epoch || this.inflight !== request) return loaded
        return this.store(loaded)
      })
      .finally(() => {
        if (this.inflight === request) this.inflight = null
      })
    this.inflight = request
    return request
  }

  /** Replace the value with one we know is current (e.g. what we just wrote to the server). */
  set(next: T): void {
    this.supersede()
    this.store(next)
  }

  /** Edit the held value in place after a write (keeps `peek()` right) and mark it stale. */
  patch(edit: (current: T) => T): void {
    const held = this.peek()
    this.supersede()
    if (held === undefined) return
    this.value = edit(held)
    this.fetchedAt = 0
    this.persist()
    this.emit()
  }

  /** Mark stale and forget any request in flight; the held value stays available to `peek()`. */
  invalidate(): void {
    this.supersede()
    this.fetchedAt = 0
  }

  /** Forget the value entirely (memory and storage). */
  clear(): void {
    this.invalidate()
    this.hydrated = true
    const had = this.value !== undefined
    this.value = undefined
    this.removeStored()
    if (had) this.emit()
  }

  /** Back to a never-loaded cell. Tests only. */
  reset(): void {
    this.supersede()
    this.value = undefined
    this.fetchedAt = 0
    this.hydrated = false
    this.removeStored()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private supersede(): void {
    this.epoch++
    this.inflight = null
  }

  private store(next: T): T {
    this.hydrate()
    const previous = this.value
    const unchanged = previous !== undefined && (this.opts.equals?.(previous, next) ?? previous === next)
    this.fetchedAt = Date.now()
    if (unchanged) return previous as T
    this.value = next
    this.persist()
    this.emit()
    return next
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener()
  }

  private hydrate(): void {
    if (this.hydrated) return
    this.hydrated = true
    const key = this.opts.storageKey
    if (!key) return
    try {
      const raw = localStorage.getItem(key)
      if (!raw) return
      const stored = (JSON.parse(raw) as { v?: unknown } | null)?.v
      const value = this.opts.parse ? this.opts.parse(stored) : (stored as T | undefined)
      if (value !== undefined && value !== null) this.value = value
    } catch {
      /* unreadable snapshot: behave as if there were none */
    }
  }

  private persist(): void {
    const key = this.opts.storageKey
    if (!key || this.value === undefined) return
    try {
      localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: this.value }))
    } catch {
      /* quota / SSR / private mode: memory cache still works */
    }
  }

  private removeStored(): void {
    const key = this.opts.storageKey
    if (!key) return
    try {
      localStorage.removeItem(key)
    } catch {
      /* ignore */
    }
  }
}

/** One `SwrCell` per key (recipe id, product id…), created on first use. */
export class KeyedSwr<K, T> {
  private readonly cells = new Map<K, SwrCell<T>>()

  constructor(private readonly opts: Pick<SwrCellOptions<T>, 'ttlMs' | 'equals'>) {}

  peek(key: K): T | undefined {
    return this.cells.get(key)?.peek()
  }

  stamp(key: K): number {
    return this.cells.get(key)?.stamp ?? 0
  }

  get(key: K, load: () => Promise<T>, options?: GetOptions): Promise<T> {
    let cell = this.cells.get(key)
    if (!cell) {
      cell = new SwrCell<T>(this.opts)
      this.cells.set(key, cell)
    }
    return cell.get(load, options)
  }

  patch(key: K, edit: (current: T) => T): void {
    this.cells.get(key)?.patch(edit)
  }

  /** One key, or every key when omitted. */
  invalidate(key?: K): void {
    if (key === undefined) {
      for (const cell of this.cells.values()) cell.invalidate()
    } else {
      this.cells.get(key)?.invalidate()
    }
  }

  delete(key: K): void {
    this.cells.get(key)?.invalidate()
    this.cells.delete(key)
  }

  reset(): void {
    for (const cell of this.cells.values()) cell.reset()
    this.cells.clear()
  }
}
