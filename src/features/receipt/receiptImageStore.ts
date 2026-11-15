/**
 * Receipt photos kept on this device only (IndexedDB), keyed by draft id, so a
 * resumed "Incompleto" talão can still show the photo next to the parsed lines.
 * The server never sees or stores the photo. Every call fails soft: private
 * mode / blocked storage just means "no photo to show", never an error.
 */

const DB_NAME = 'nourish-receipt-images'
const STORE = 'images'
const DB_VERSION = 1
/** Photos older than this are dropped on the next visit (drafts are capped at 10 anyway). */
export const RECEIPT_IMAGE_MAX_AGE_DAYS = 45

interface StoredImage {
  id: string
  blob: Blob
  savedAt: number
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE, { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore, done: (v: T) => void) => void,
  fallback: T
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve) => {
        if (!db) return resolve(fallback)
        try {
          const tx = db.transaction(STORE, mode)
          let result = fallback
          work(tx.objectStore(STORE), (v) => {
            result = v
          })
          tx.oncomplete = () => {
            db.close()
            resolve(result)
          }
          tx.onerror = tx.onabort = () => {
            db.close()
            resolve(fallback)
          }
        } catch {
          db.close()
          resolve(fallback)
        }
      })
  )
}

/** "data:image/jpeg;base64,..." → Blob, without fetch() (so no CSP connect-src surprises). */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl)
  if (!m) return null
  try {
    const mime = m[1] || 'application/octet-stream'
    if (!m[2]) return new Blob([decodeURIComponent(m[3])], { type: mime })
    const bin = atob(m[3])
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Blob([bytes], { type: mime })
  } catch {
    return null
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Falha ao ler a imagem'))
    reader.readAsDataURL(blob)
  })
}

export function saveReceiptImage(id: string, blob: Blob): Promise<boolean> {
  return run<boolean>(
    'readwrite',
    (store, done) => {
      store.put({ id, blob, savedAt: Date.now() } satisfies StoredImage)
      done(true)
    },
    false
  )
}

export function loadReceiptImage(id: string): Promise<Blob | null> {
  return run<Blob | null>(
    'readonly',
    (store, done) => {
      const req = store.get(id)
      req.onsuccess = () => done((req.result as StoredImage | undefined)?.blob ?? null)
    },
    null
  )
}

export function deleteReceiptImage(id: string): Promise<void> {
  return run<void>(
    'readwrite',
    (store) => {
      store.delete(id)
    },
    undefined
  )
}

/** Drop photos older than maxAgeDays. Age-based on purpose: drafts are profile-scoped, ids are not. */
export function pruneReceiptImages(maxAgeDays = RECEIPT_IMAGE_MAX_AGE_DAYS): Promise<void> {
  const cutoff = Date.now() - maxAgeDays * 86_400_000
  return run<void>(
    'readwrite',
    (store) => {
      const cursorReq = store.openCursor()
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (!cursor) return
        if ((cursor.value as StoredImage).savedAt < cutoff) cursor.delete()
        cursor.continue()
      }
    },
    undefined
  )
}
