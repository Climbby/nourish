/**
 * Get the receipt photo ready for reading: find the paper strip, turn it so its
 * long side is vertical (text then runs left-to-right), straighten any tilt, and
 * crop to it at full resolution. A phone photo of a receipt is mostly table, and
 * downscaling the whole frame leaves the thin print only ~500 px wide.
 *
 * Pure analysis (findReceipt) is separate from the canvas work so it can be tested.
 * Anything doubtful falls back to the plain photo: never crop away content on a guess.
 */

export interface ReceiptBox {
  /** Degrees to turn the photo clockwise so the strip's long side is vertical. */
  angle: number
  /** Strip centre in the analysed image (pixels). */
  cx: number
  cy: number
  /** Extent of the strip in the turned frame, relative to the centre (pixels). */
  u0: number
  u1: number
  v0: number
  v1: number
  /** sqrt(major/minor variance): how strip-like the shape is. */
  elongation: number
  /** Share of the frame the strip covers. */
  areaFrac: number
}

export interface CaptureInfo {
  cropped: boolean
  /** Clockwise degrees applied (0 when not cropped). */
  rotation: number
  reason?: string
  srcW: number
  srcH: number
  outW: number
  outH: number
}

export interface PreparedImage {
  dataUrl: string
  info: CaptureInfo
}

const ANALYSIS_EDGE = 480
const OUT_MAX_EDGE = 3000
const JPEG_QUALITY = 0.9
const MIN_AREA_FRAC = 0.03
const MAX_BRIGHT_FRAC = 0.7
const MIN_FILL = 0.6
const MIN_ELONGATION = 1.3

/** Otsu's threshold over a 0..255 grayscale image. */
export function otsuThreshold(gray: ArrayLike<number>): number {
  const hist = new Array<number>(256).fill(0)
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++
  const total = gray.length
  let sumAll = 0
  for (let t = 0; t < 256; t++) sumAll += t * hist[t]
  let wB = 0
  let sumB = 0
  let best = 0
  let bestVar = -1
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sumAll - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > bestVar) {
      bestVar = between
      best = t
    }
  }
  return best
}

/** Largest 4-connected component of `mask` (1 = foreground). Returns its pixel indexes. */
function largestComponent(mask: Uint8Array, w: number, h: number): Int32Array | null {
  const seen = new Uint8Array(mask.length)
  const stack = new Int32Array(mask.length)
  let best: number[] | null = null
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue
    const comp: number[] = []
    let sp = 0
    stack[sp++] = start
    seen[start] = 1
    while (sp > 0) {
      const p = stack[--sp]
      comp.push(p)
      const x = p % w
      const y = (p - x) / w
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1 }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1 }
      if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w }
      if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w }
    }
    if (!best || comp.length > best.length) best = comp
  }
  return best ? Int32Array.from(best) : null
}

/** Wrap degrees into (-90, 90]. */
function wrapQuarter(deg: number): number {
  let d = ((deg % 180) + 180) % 180 // 0..180
  if (d > 90) d -= 180
  return d
}

/**
 * Find the receipt in a grayscale photo. Assumes the paper is brighter than what is
 * under it (the app tells people to shoot on a dark table). Returns null when the
 * photo does not look like a bright strip on a darker background.
 */
export function findReceipt(gray: ArrayLike<number>, w: number, h: number): ReceiptBox | null {
  if (gray.length !== w * h || w < 8 || h < 8) return null
  const t = otsuThreshold(gray)
  const mask = new Uint8Array(w * h)
  let bright = 0
  for (let i = 0; i < mask.length; i++) {
    if (gray[i] > t) {
      mask[i] = 1
      bright++
    }
  }
  const brightFrac = bright / mask.length
  if (brightFrac < MIN_AREA_FRAC || brightFrac > MAX_BRIGHT_FRAC) return null

  const comp = largestComponent(mask, w, h)
  if (!comp) return null
  const areaFrac = comp.length / mask.length
  if (areaFrac < MIN_AREA_FRAC) return null

  let sx = 0
  let sy = 0
  for (let i = 0; i < comp.length; i++) {
    const p = comp[i]
    const x = p % w
    sx += x
    sy += (p - x) / w
  }
  const cx = sx / comp.length
  const cy = sy / comp.length
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < comp.length; i++) {
    const p = comp[i]
    const x = (p % w) - cx
    const y = Math.floor(p / w) - cy
    sxx += x * x
    syy += y * y
    sxy += x * y
  }
  sxx /= comp.length
  syy /= comp.length
  sxy /= comp.length
  const tr = sxx + syy
  const det = sxx * syy - sxy * sxy
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det))
  const l1 = tr / 2 + disc
  const l2 = Math.max(1e-6, tr / 2 - disc)
  const elongation = Math.sqrt(l1 / l2)

  // Major axis direction (screen coords, y down), then the clockwise turn that makes it vertical.
  const phi = (0.5 * Math.atan2(2 * sxy, sxx - syy) * 180) / Math.PI
  const angle = elongation >= MIN_ELONGATION ? wrapQuarter(90 - phi) : 0
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)

  let u0 = Infinity
  let u1 = -Infinity
  let v0 = Infinity
  let v1 = -Infinity
  for (let i = 0; i < comp.length; i++) {
    const p = comp[i]
    const x = (p % w) - cx
    const y = Math.floor(p / w) - cy
    const u = x * cos - y * sin
    const v = x * sin + y * cos
    if (u < u0) u0 = u
    if (u > u1) u1 = u
    if (v < v0) v0 = v
    if (v > v1) v1 = v
  }
  // Rectangular enough? A ragged mask means the threshold split the paper: don't crop on that.
  const boxArea = (u1 - u0 + 1) * (v1 - v0 + 1)
  if (comp.length / boxArea < MIN_FILL) return null

  return { angle, cx, cy, u0, u1, v0, v1, elongation, areaFrac }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao processar a imagem'))
    img.src = src
  })
}

async function sourceToImage(source: Blob | string): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  if (typeof source === 'string') return { img: await loadImage(source), revoke: () => {} }
  const url = URL.createObjectURL(source)
  try {
    return { img: await loadImage(url), revoke: () => URL.revokeObjectURL(url) }
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
}

function plainResize(img: HTMLImageElement, maxEdge: number): { dataUrl: string; w: number; h: number } {
  const longest = Math.max(img.naturalWidth, img.naturalHeight)
  const k = Math.min(1, maxEdge / longest)
  const w = Math.round(img.naturalWidth * k)
  const h = Math.round(img.naturalHeight * k)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(img, 0, 0, w, h)
  return { dataUrl: canvas.toDataURL('image/jpeg', JPEG_QUALITY), w, h }
}

/**
 * Photo (File, Blob or data URL) → upright, cropped receipt as a JPEG data URL.
 * Never throws for "couldn't find the receipt": it returns the resized photo and says why.
 */
export async function prepareReceiptImage(source: Blob | string): Promise<PreparedImage> {
  const { img, revoke } = await sourceToImage(source)
  try {
    const srcW = img.naturalWidth
    const srcH = img.naturalHeight
    const fallback = (reason: string): PreparedImage => {
      const r = plainResize(img, OUT_MAX_EDGE)
      return {
        dataUrl: r.dataUrl,
        info: { cropped: false, rotation: 0, reason, srcW, srcH, outW: r.w, outH: r.h },
      }
    }

    // Look at a small copy to find the strip.
    const a = Math.min(1, ANALYSIS_EDGE / Math.max(srcW, srcH))
    const aw = Math.max(8, Math.round(srcW * a))
    const ah = Math.max(8, Math.round(srcH * a))
    const small = document.createElement('canvas')
    small.width = aw
    small.height = ah
    const sctx = small.getContext('2d', { willReadFrequently: true })
    if (!sctx) return fallback('no canvas')
    sctx.drawImage(img, 0, 0, aw, ah)
    const px = sctx.getImageData(0, 0, aw, ah).data
    const gray = new Uint8Array(aw * ah)
    for (let i = 0; i < gray.length; i++) {
      gray[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000
    }

    const box = findReceipt(gray, aw, ah)
    if (!box) return fallback('receipt not found')

    // Back to full-resolution pixels, with a margin so a slightly dark edge isn't cut.
    const s = srcW / aw
    // Generous on the sides: the price column hugs the right edge, and an unevenly lit edge can fall under the threshold.
    const padU = Math.max(8, (box.u1 - box.u0) * 0.08)
    const padV = Math.max(8, (box.v1 - box.v0) * 0.03)
    const cropW = (box.u1 - box.u0 + 2 * padU) * s
    const cropH = (box.v1 - box.v0 + 2 * padV) * s
    const k = Math.min(1, OUT_MAX_EDGE / Math.max(cropW, cropH))
    const outW = Math.max(1, Math.round(cropW * k))
    const outH = Math.max(1, Math.round(cropH * k))
    const out = document.createElement('canvas')
    out.width = outW
    out.height = outH
    const ctx = out.getContext('2d')
    if (!ctx) return fallback('no canvas')
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, outW, outH)
    ctx.imageSmoothingQuality = 'high'
    // Output pixel = (turned frame − crop centre) · k + half size; turned frame = R(angle)·(p − strip centre).
    const uc = ((box.u0 + box.u1) / 2) * s
    const vc = ((box.v0 + box.v1) / 2) * s
    ctx.translate(outW / 2, outH / 2)
    ctx.scale(k, k)
    ctx.translate(-uc, -vc)
    ctx.rotate((box.angle * Math.PI) / 180)
    ctx.translate(-box.cx * s, -box.cy * s)
    ctx.drawImage(img, 0, 0)
    return {
      dataUrl: out.toDataURL('image/jpeg', JPEG_QUALITY),
      info: { cropped: true, rotation: box.angle, srcW, srcH, outW, outH },
    }
  } finally {
    revoke()
  }
}

/** Turn a data-URL image by a multiple of 90° clockwise (the model's "turn it by N°" answer, or a manual turn). */
export async function rotateDataUrl(dataUrl: string, degrees: number): Promise<string> {
  const d = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360
  if (d === 0) return dataUrl
  const img = await loadImage(dataUrl)
  const swap = d === 90 || d === 270
  const canvas = document.createElement('canvas')
  canvas.width = swap ? img.naturalHeight : img.naturalWidth
  canvas.height = swap ? img.naturalWidth : img.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((d * Math.PI) / 180)
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)
  return canvas.toDataURL('image/jpeg', JPEG_QUALITY)
}
