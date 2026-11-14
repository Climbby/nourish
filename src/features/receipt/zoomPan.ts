/**
 * Zoom/pan math for the floating receipt photo. The image is laid out
 * fit-to-width at scale 1 and transformed from its top-left corner:
 *   screen = translate + scale * imagePoint
 * Pure functions so the gesture handling stays small and testable.
 */

export interface View {
  scale: number
  x: number
  y: number
}

/** Viewport (cw, ch) and the image's laid-out size at scale 1 (iw, ih). */
export interface Box {
  cw: number
  ch: number
  iw: number
  ih: number
}

export const MIN_SCALE = 1
export const MAX_SCALE = 8
export const IDENTITY: View = { scale: 1, x: 0, y: 0 }

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}

/** Keep the image covering the viewport; centre it on any axis where it is smaller. */
export function clampView(v: View, box: Box): View {
  const scale = clamp(v.scale, MIN_SCALE, MAX_SCALE)
  const w = box.iw * scale
  const h = box.ih * scale
  const x = w <= box.cw ? (box.cw - w) / 2 : clamp(v.x, box.cw - w, 0)
  const y = h <= box.ch ? (box.ch - h) / 2 : clamp(v.y, box.ch - h, 0)
  return { scale, x, y }
}

/** Zoom to nextScale keeping the image point under (px, py) — viewport coordinates — fixed. */
export function zoomAt(v: View, nextScale: number, px: number, py: number, box: Box): View {
  const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE)
  const ix = (px - v.x) / v.scale
  const iy = (py - v.y) / v.scale
  return clampView({ scale, x: px - ix * scale, y: py - iy * scale }, box)
}

export function panBy(v: View, dx: number, dy: number, box: Box): View {
  return clampView({ ...v, x: v.x + dx, y: v.y + dy }, box)
}

/** Double-tap target: back to fit-width when zoomed in, otherwise 2.5× at the tap point. */
export function toggleZoom(v: View, px: number, py: number, box: Box): View {
  return v.scale > 1.05 ? clampView(IDENTITY, box) : zoomAt(v, 2.5, px, py, box)
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function midpoint(a: { x: number; y: number }, b: { x: number; y: number }) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
