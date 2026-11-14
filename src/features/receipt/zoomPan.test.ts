import { describe, expect, it } from 'vitest'
import {
  IDENTITY,
  MAX_SCALE,
  clampView,
  distance,
  midpoint,
  panBy,
  toggleZoom,
  zoomAt,
  type Box,
} from './zoomPan'

// A tall receipt in a small window: 200 wide, image laid out 200 × 600, window 200 × 300.
const box: Box = { cw: 200, ch: 300, iw: 200, ih: 600 }

describe('clampView', () => {
  it('keeps a tall image top-aligned at scale 1 and lets it scroll down only', () => {
    expect(clampView({ scale: 1, x: 0, y: 50 }, box).y).toBe(0)
    expect(clampView({ scale: 1, x: 0, y: -1000 }, box).y).toBe(-300)
  })
  it('centres an image smaller than the window', () => {
    const small: Box = { cw: 200, ch: 300, iw: 200, ih: 100 }
    expect(clampView(IDENTITY, small).y).toBe(100)
  })
  it('never scales below fit-width or above the max', () => {
    expect(clampView({ scale: 0.2, x: 0, y: 0 }, box).scale).toBe(1)
    expect(clampView({ scale: 99, x: 0, y: 0 }, box).scale).toBe(MAX_SCALE)
  })
  it('keeps zoomed content covering the window sideways', () => {
    const v = clampView({ scale: 2, x: 500, y: 0 }, box)
    expect(v.x).toBe(0)
    expect(clampView({ scale: 2, x: -999, y: 0 }, box).x).toBe(-200)
  })
})

describe('zoomAt', () => {
  it('keeps the point under the finger fixed', () => {
    const start = { scale: 1, x: 0, y: -100 }
    const px = 120
    const py = 150
    const before = { x: (px - start.x) / start.scale, y: (py - start.y) / start.scale }
    const next = zoomAt(start, 3, px, py, box)
    const after = { x: (px - next.x) / next.scale, y: (py - next.y) / next.scale }
    expect(after.x).toBeCloseTo(before.x, 5)
    expect(after.y).toBeCloseTo(before.y, 5)
    expect(next.scale).toBe(3)
  })
})

describe('panBy', () => {
  it('stops at the edges', () => {
    const zoomed = { scale: 2, x: 0, y: 0 }
    expect(panBy(zoomed, 50, 50, box)).toEqual({ scale: 2, x: 0, y: 0 })
    expect(panBy(zoomed, -10_000, -10_000, box)).toEqual({ scale: 2, x: -200, y: -900 })
  })
})

describe('toggleZoom', () => {
  it('zooms in at the tap, then back out', () => {
    const zoomedIn = toggleZoom(IDENTITY, 100, 100, box)
    expect(zoomedIn.scale).toBe(2.5)
    expect(toggleZoom(zoomedIn, 100, 100, box)).toEqual({ scale: 1, x: 0, y: 0 })
  })
})

describe('geometry helpers', () => {
  it('measures distance and midpoint', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 })).toEqual({ x: 5, y: 10 })
  })
})
