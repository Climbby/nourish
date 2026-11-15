import { describe, expect, it } from 'vitest'
import { parseModelJson } from './ai'

const full = `{"rotation":0,"store":"continente","purchasedAt":"2026-11-13 18:40","total":9.5,"lines":[{"name":"LEITE 1L","qty":1,"unitPrice":0.69,"lineTotal":0.69},{"name":"PAO","qty":1,"unitPrice":1.2,"lineTotal":1.2}]}`

describe('parseModelJson', () => {
  it('parses a normal answer, with or without a code fence', () => {
    expect((parseModelJson(full) as { lines: unknown[] }).lines).toHaveLength(2)
    expect((parseModelJson('```json\n' + full + '\n```') as { lines: unknown[] }).lines).toHaveLength(2)
  })

  it('still throws on broken JSON that was not cut off', () => {
    expect(() => parseModelJson(full.slice(0, 120))).toThrow()
  })

  it('keeps every complete line when the answer was cut off', () => {
    const cut = full.slice(0, full.lastIndexOf('{"name":"PAO"') + 25) // ends mid-object
    const r = parseModelJson(cut, true) as {
      lines: { name: string }[]
      store: string
      rotation: number
      truncated: boolean
    }
    expect(r.lines.map((l) => l.name)).toEqual(['LEITE 1L'])
    expect(r.store).toBe('continente')
    expect(r.rotation).toBe(0)
    expect(r.truncated).toBe(true)
  })

  it('does not trip on braces and quotes inside names', () => {
    const tricky = `{"lines":[{"name":"MOLHO {X} \\"BIO\\"","qty":1,"unitPrice":2,"lineTotal":2},{"name":"CUT`
    const r = parseModelJson(tricky, true) as { lines: { name: string }[] }
    expect(r.lines).toHaveLength(1)
    expect(r.lines[0].name).toBe('MOLHO {X} "BIO"')
  })

  it('throws when nothing usable survives the cut', () => {
    expect(() => parseModelJson('{"rotation":0,"lines":[{"name":"LEI', true)).toThrow()
  })
})
