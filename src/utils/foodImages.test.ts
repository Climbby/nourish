import { describe, expect, it } from 'vitest'
import { foodImageFor } from './foodImages'
import { FOOD_IMAGES } from './foodImageData'

const slug = (name: string) => foodImageFor(name)?.replace(/^\/foods\//, '').replace(/\.webp$/, '') ?? null

describe('foodImageFor', () => {
  it('finds the photo by the generic name, ignoring case, accents and plurals', () => {
    expect(slug('Leite')).toBe('leite')
    expect(slug('PÃO')).toBe('pao')
    expect(slug('Águas')).toBe('agua')
    expect(slug('Bolachas doces')).toBe('bolachas')
    expect(slug('Cereais')).toBe('cereais')
    expect(slug('Ovos')).toBe('ovos')
  })

  it('also works on receipt-style names', () => {
    expect(slug('OVOS SOLO L CNT 12UN')).toBe('ovos')
    expect(slug('AGUA S/GAS CONTINENTE 6L')).toBe('agua')
    expect(slug('LEITE UHT NGORDO')).toBe('leite')
  })

  it('prefers the more specific name, then the first word typed', () => {
    expect(slug('Molho de tomate')).toBe('molho-tomate')
    expect(slug('Tomate')).toBe('tomate')
    expect(slug('Rolo de papel')).toBe('rolo-cozinha')
    expect(slug('Bananas ou maçã')).toBe('banana')
    expect(slug('Maçã ou banana')).toBe('maca')
    expect(slug('Queijo flamengo')).toBe('queijo')
  })

  it('gives nothing when no photo fits, so the tile keeps its letter', () => {
    expect(foodImageFor('')).toBeNull()
    expect(foodImageFor('Almoço')).toBeNull()
    expect(foodImageFor('Papel Air fryer')).toBeNull()
    expect(foodImageFor('Presente de anos')).toBeNull()
  })

  it('has a unique slug and at least one name per photo', () => {
    expect(new Set(FOOD_IMAGES.map((f) => f.slug)).size).toBe(FOOD_IMAGES.length)
    for (const f of FOOD_IMAGES) expect(f.names.length).toBeGreaterThan(0)
  })
})
