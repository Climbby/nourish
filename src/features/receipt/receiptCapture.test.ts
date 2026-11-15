import { describe, expect, it } from 'vitest'
import { findReceipt, otsuThreshold } from './receiptCapture'

/** Dark table with a bright strip (length × width) whose long axis points at `axisDeg` (screen coords, y down). */
function photo(opts: { w: number; h: number; length: number; width: number; axisDeg: number; texture?: boolean }) {
  const { w, h, length, width, axisDeg, texture = true } = opts
  const gray = new Uint8Array(w * h).fill(30)
  const a = (axisDeg * Math.PI) / 180
  const ax = Math.cos(a)
  const ay = Math.sin(a)
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - w / 2
      const dy = y - h / 2
      const along = dx * ax + dy * ay
      const across = -dx * ay + dy * ax
      if (Math.abs(along) <= length / 2 && Math.abs(across) <= width / 2) {
        gray[y * w + x] = texture && rnd() < 0.12 ? 60 : 210 // printed text is dark specks on the paper
      }
    }
  }
  return gray
}

describe('otsuThreshold', () => {
  it('separates a dark and a bright population', () => {
    const g = new Uint8Array(1000)
    for (let i = 0; i < 1000; i++) g[i] = i < 600 ? 30 : 210
    const t = otsuThreshold(g)
    expect(t).toBeGreaterThanOrEqual(30)
    expect(t).toBeLessThan(210)
  })
})

describe('findReceipt', () => {
  const W = 300
  const H = 400

  it('leaves an upright strip alone', () => {
    const box = findReceipt(photo({ w: W, h: H, length: 300, width: 100, axisDeg: 90 }), W, H)!
    expect(box).not.toBeNull()
    expect(Math.abs(box.angle)).toBeLessThan(2)
    expect(box.v1 - box.v0).toBeGreaterThan(290)
    expect(box.u1 - box.u0).toBeGreaterThan(90)
    expect(box.u1 - box.u0).toBeLessThan(110)
  })

  it('straightens a strip tilted a few degrees', () => {
    // top leans right: long axis at -83° → needs a 7° turn the other way
    const box = findReceipt(photo({ w: W, h: H, length: 300, width: 100, axisDeg: -83 }), W, H)!
    expect(box.angle).toBeCloseTo(-7, 0)
    expect(box.u1 - box.u0).toBeLessThan(110)
  })

  it('turns a sideways strip to vertical', () => {
    // lying along the x axis (a landscape photo): needs a quarter turn
    const wide = findReceipt(photo({ w: H, h: W, length: 300, width: 100, axisDeg: 0 }), H, W)!
    expect(Math.abs(wide.angle)).toBeCloseTo(90, 0)
    // after the turn the long side is the vertical extent
    expect(wide.v1 - wide.v0).toBeGreaterThan(290)
    expect(wide.u1 - wide.u0).toBeLessThan(110)
  })

  it('handles a diagonal strip', () => {
    const box = findReceipt(photo({ w: 400, h: 400, length: 320, width: 90, axisDeg: 20 }), 400, 400)!
    // long axis at 20°: turn by 90-20 = 70° clockwise
    expect(box.angle).toBeCloseTo(70, 0)
  })

  it('gives up on a photo with no clear bright strip', () => {
    expect(findReceipt(new Uint8Array(W * H).fill(120), W, H)).toBeNull()
  })

  it('gives up when the paper is darker than a bright table', () => {
    const g = photo({ w: W, h: H, length: 300, width: 100, axisDeg: 90, texture: false })
    for (let i = 0; i < g.length; i++) g[i] = 255 - g[i] // dark strip on a bright table
    expect(findReceipt(g, W, H)).toBeNull()
  })

  it('does not crop on a ragged mask', () => {
    const g = photo({ w: W, h: H, length: 300, width: 100, axisDeg: 90, texture: false })
    // shade half the paper so only a sliver survives the threshold alongside scattered bright specks
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x * 7 + y * 13) % 5 < 3) g[y * W + x] = 30
    expect(findReceipt(g, W, H)).toBeNull()
  })
})
