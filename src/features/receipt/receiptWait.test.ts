import { describe, expect, it } from 'vitest'
import {
  DEFAULT_READ_MS,
  estimateProgress,
  expectedReadMs,
  formatElapsed,
  formatTypical,
  isSlow,
  median,
} from './receiptWait'

describe('expectedReadMs', () => {
  it('uses the default with no history', () => {
    expect(expectedReadMs([])).toBe(DEFAULT_READ_MS)
  })
  it('uses the median so one outlier does not skew it', () => {
    expect(expectedReadMs([20_000, 22_000, 90_000])).toBe(22_000)
  })
  it('clamps absurd values', () => {
    expect(expectedReadMs([100])).toBe(8_000)
    expect(expectedReadMs([500_000])).toBe(60_000)
  })
  it('ignores junk entries', () => {
    expect(expectedReadMs([NaN, -5, 30_000])).toBe(30_000)
  })
})

describe('median', () => {
  it('handles even and odd lengths', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})

describe('estimateProgress', () => {
  const expected = 25_000

  it('never reaches 100% while reading, however long it takes', () => {
    expect(estimateProgress('read', 10 * 60_000, expected)).toBeLessThan(0.95)
  })
  it('only moves forward during the read', () => {
    let prev = -1
    for (let t = 0; t <= 120_000; t += 1000) {
      const p = estimateProgress('read', t, expected)
      expect(p).toBeGreaterThanOrEqual(prev)
      prev = p
    }
  })
  it('is mostly done by the expected time', () => {
    const p = estimateProgress('read', expected, expected)
    expect(p).toBeGreaterThan(0.7)
    expect(p).toBeLessThan(0.9)
  })
  it('keeps the stages in order', () => {
    const prepare = estimateProgress('prepare', 0, expected)
    const readStart = estimateProgress('read', 0, expected)
    const readLate = estimateProgress('read', 60_000, expected)
    const match = estimateProgress('match', 0, expected)
    expect(prepare).toBeLessThanOrEqual(readStart)
    expect(readLate).toBeLessThan(match)
    expect(match).toBeLessThan(1)
  })
})

describe('isSlow', () => {
  it('waits at least 40 s before calling it slow', () => {
    expect(isSlow(30_000, 10_000)).toBe(false)
    expect(isSlow(40_000, 10_000)).toBe(true)
  })
  it('scales with a long typical time', () => {
    expect(isSlow(50_000, 40_000)).toBe(false)
    expect(isSlow(72_000, 40_000)).toBe(true)
  })
})

describe('formatting', () => {
  it('formats elapsed time', () => {
    expect(formatElapsed(0)).toBe('0 s')
    expect(formatElapsed(12_400)).toBe('12 s')
    expect(formatElapsed(65_000)).toBe('1 min 05 s')
  })
  it('rounds the typical time to 5 s', () => {
    expect(formatTypical(22_000)).toBe('20 s')
    expect(formatTypical(23_000)).toBe('25 s')
    expect(formatTypical(1_000)).toBe('5 s')
  })
})
