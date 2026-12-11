import { beforeEach, describe, expect, it } from 'vitest'
import { parsePantryMatches } from '../../api/ai'
import type { Product } from '../../types/grocy'
import { buildReviewLines, chooseProduct } from './buildReviewLines'
import { cleanListItemName, familyForListItem, type TripContext } from './marketyTrip'
import { coverage, words } from './matchProduct'
import { buildPantryCatalog } from './pantryCatalog'
import { setAlias } from './receiptAliases'
import type { ReceiptLine } from './types'

function prod(id: number, name: string, generico?: string, active = 1): Product {
  return {
    id,
    name,
    description: generico ? `[Generico]\n${generico}` : null,
    product_group_id: 6,
    qu_id_stock: 1,
    qu_id_purchase: 1,
    picture_file_name: null,
    calories: null,
    active,
  }
}

function line(name: string): ReceiptLine {
  return { raw: name, name, qty: 1, unitPrice: 1, lineTotal: 1 }
}

describe('percentages on a line do not count as words', () => {
  it('drops "15%" and "1,5%" instead of keeping "15" as a word', () => {
    expect(words('LEITE UHT MG CNT 1L 15%')).toEqual(['leite', 'uht', 'mg'])
    expect(words('Queijo fresco 20 %')).toEqual(['queijo', 'fresco'])
    expect(words('Leite 1,5%')).toEqual(['leite'])
  })

  it('so a product with a percentage in its name still matches the line with another one', () => {
    expect(coverage('QUEIJO FRESCO CNT 10%', 'Queijo fresco 20%')).toBe(1)
  })
})

describe('parsePantryMatches', () => {
  const valid = new Set([12, 15])
  const known = ['Leite', 'Detergente roupa']

  it('keeps a pantry product id and a family, written like the pantry writes it', () => {
    const out = parsePantryMatches('{"0":{"p":12,"f":"leite"},"1":{"p":null,"f":"Detergente Roupa"}}', ['0', '1'], valid, known)
    expect(out['0']).toEqual({ productId: 12, family: 'Leite' })
    expect(out['1']).toEqual({ productId: null, family: 'Detergente roupa' })
  })

  it('turns a made-up product id into null but keeps the family', () => {
    const out = parsePantryMatches('{"0":{"p":999,"f":"Leite"}}', ['0'], valid, known)
    expect(out['0']).toEqual({ productId: null, family: 'Leite' })
  })

  it('names a new family with a capital letter and trims quotes', () => {
    const out = parsePantryMatches('{"0":{"p":null,"f":" \\"bolachas doces\\" "}}', ['0'], valid, known)
    expect(out['0']?.family).toBe('Bolachas doces')
  })

  it('leaves out lines with nothing usable, ignores ids it was not asked about, survives a code fence', () => {
    const out = parsePantryMatches('```json\n{"0":{"p":null,"f":null},"1":"x","9":{"p":12,"f":"Leite"},"2":{"p":15,"f":null}}\n```', ['0', '1', '2'], valid, known)
    expect(Object.keys(out)).toEqual(['2'])
    expect(out['2']).toEqual({ productId: 15, family: null })
  })

  it('gives {} for an answer that is not JSON', () => {
    expect(parsePantryMatches('não sei', ['0'], valid, known)).toEqual({})
  })
})

describe('buildPantryCatalog', () => {
  it('groups products by family, lists the loose ones after, skips inactive ones', () => {
    const text = buildPantryCatalog([
      prod(1, 'Leite UHT Meio Gordo Continente 1L', 'Leite'),
      prod(2, 'Leite Mimosa Gordo 1L', 'leite'),
      prod(3, 'Arroz Agulha Cigala 1kg'),
      prod(4, 'Leite antigo', 'Leite', 0),
    ])
    expect(text).toContain('Leite: 1 Leite UHT Meio Gordo Continente 1L; 2 Leite Mimosa Gordo 1L')
    expect(text).not.toContain('antigo')
    expect(text.indexOf('3 Arroz Agulha Cigala 1kg')).toBeGreaterThan(text.indexOf('Leite:'))
  })

  it('cuts the loose products first when the pantry is too big', () => {
    const text = buildPantryCatalog(
      [prod(1, 'Leite A', 'Leite'), prod(2, 'Arroz B'), prod(3, 'Massa C')],
      1
    )
    expect(text).toContain('1 Leite A')
    expect(text).not.toContain('Arroz B')
  })
})

describe('the AI answer in the review lines', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  const milk35 = prod(1, 'Leite Mimosa Gordo 3,5% 1L', 'Leite')
  const milk15 = prod(2, 'Leite UHT Meio Gordo Continente 1L', 'Leite')
  const rice = prod(3, 'Arroz Agulha Cigala 1kg')
  const pantry = [milk35, milk15, rice]

  it('picks the product the AI named', () => {
    const c = chooseProduct('LEITE UHT MG CNT 1L 1,5%', pantry, null, undefined, null, { productId: 2, family: 'Leite' })
    expect(c.productId).toBe(2)
  })

  it('ignores a product id that is not in the pantry', () => {
    const c = chooseProduct('XYZ', pantry, null, undefined, null, { productId: 99, family: null })
    expect(c.productId).toBeNull()
  })

  it('a saved pairing still wins over the AI', () => {
    const c = chooseProduct('LEITE UHT', pantry, 1, undefined, null, { productId: 2, family: 'Leite' })
    expect(c.productId).toBe(1)
    expect(c.origin).toBe('alias')
  })

  it('when the AI says "another variant", a family-word match does not silently pick one milk', () => {
    // No AI: "leite" is the family label of both milks, so one of them is picked without asking.
    const before = chooseProduct('LEITE MAGRO 0,5% 1L', pantry, null)
    expect(before.productId).not.toBeNull()
    // With the AI saying it is none of them: a new variant of the family, at most a suggestion.
    const after = chooseProduct('LEITE MAGRO 0,5% 1L', pantry, null, undefined, null, { productId: null, family: 'Leite' })
    expect(after.productId).toBeNull()
  })

  it('keeps old behaviour for a line the AI said nothing about', () => {
    const c = chooseProduct('ARROZ AGULHA CIGALA 1KG', pantry, null)
    expect(c.productId).toBe(3)
    const same = chooseProduct('ARROZ AGULHA CIGALA 1KG', pantry, null, undefined, null, undefined)
    expect(same.productId).toBe(3)
  })

  it('a near-identical product name still wins when the AI named no product', () => {
    const c = chooseProduct('ARROZ AGULHA CIGALA 1KG', pantry, null, undefined, null, { productId: null, family: 'Arroz' })
    expect(c.productId).toBe(3)
  })

  it('prefills the AI family on a new product, ready to save', () => {
    const [row] = buildReviewLines([line('LEITE MAGRO CNT 1L 0,5%')], pantry, [], undefined, {
      0: { productId: null, family: 'Leite' },
    })
    expect(row.productId).toBeNull()
    expect(row.generico).toBe('Leite')
    expect(row.genericoChoice).toBe('generic')
  })

  it('does not overwrite the family an aliased product already has', () => {
    setAlias('LEITE UHT MG CNT 1L 1,5%', 2)
    const [row] = buildReviewLines([line('LEITE UHT MG CNT 1L 1,5%')], pantry, [], undefined, {
      0: { productId: 2, family: 'Lacticínios' },
    })
    expect(row.productId).toBe(2)
    expect(row.generico).toBe('Leite')
    expect(row.genericoChoice).toBe('generic')
  })

  it('gives an unmatched line the AI family without binding to another SKU', () => {
    const [row] = buildReviewLines([line('ARROZ CIGALA')], pantry, [], undefined, {
      0: { productId: 3, family: 'Arroz' },
    })
    expect(row.productId).toBeNull()
    expect(row.generico).toBe('Arroz')
    expect(row.genericoChoice).toBe('generic')
  })

  it('behaves exactly as before with no AI answer at all', () => {
    const withAi = buildReviewLines([line('ARROZ AGULHA CIGALA 1KG')], pantry, [])
    const without = buildReviewLines([line('ARROZ AGULHA CIGALA 1KG')], pantry, [], undefined, {})
    expect(without[0].productId).toBe(withAi[0].productId)
    expect(without[0].genericoChoice).toBe('pending')
  })
})

describe('the Markety item decides the family', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  const cereals = prod(1, 'Cereais pétalas', 'Cereais')
  const cookies = prod(2, 'Bolachas Maria 200g', 'Bolachas')
  const cheese = prod(3, 'Queijo')
  const pantry = [cereals, cookies, cheese]

  it('cleans the amounts off a list item', () => {
    expect(cleanListItemName('Bifanas 500 ou 600gr +/-')).toBe('Bifanas')
    expect(cleanListItemName('Leite 1L')).toBe('Leite')
    expect(cleanListItemName('Pack 6 águas')).toBe('Pack 6 águas')
    expect(cleanListItemName('Bananas ou maçã')).toBe('Bananas ou maçã')
  })

  it('uses the family the list item already has in the pantry, else the item name itself', () => {
    expect(familyForListItem('Bolachas doces', new Set([2]), pantry)).toBe('Bolachas')
    expect(familyForListItem('Cereais', new Set([1]), pantry)).toBe('Cereais')
    expect(familyForListItem('Queijo flamengo', new Set([3]), pantry)).toBe('Queijo flamengo')
    expect(familyForListItem('Fiambre', undefined, pantry)).toBe('Fiambre')
  })

  it('a line tied to a list item gets that family, whatever the AI said', () => {
    const trip: TripContext = {
      items: ['Bolachas doces', 'Fiambre'],
      lineItems: ['Bolachas doces', 'Fiambre'],
      backed: new Map([
        ['Bolachas doces', new Set([2])],
        ['Fiambre', new Set<number>()],
      ]),
    }
    const rows = buildReviewLines([line('PAST ELITE CHOC 200G'), line('FIAMBRE DA PA FATIADO CNT')], pantry, [], trip, {
      0: { productId: null, family: 'Biscoitos' },
      1: { productId: null, family: 'Charcutaria' },
    })
    expect(rows[0].generico).toBe('Bolachas')
    expect(rows[0].genericoChoice).toBe('generic')
    expect(rows[1].generico).toBe('Fiambre')
    expect(rows[1].genericoChoice).toBe('generic')
  })

  it('a line that was not on the list still gets the AI family', () => {
    const trip: TripContext = { items: ['Fiambre'], lineItems: [null], backed: new Map([['Fiambre', new Set<number>()]]) }
    const [row] = buildReviewLines([line('NATAS CULINARIA CNT 20%')], pantry, [], trip, {
      0: { productId: null, family: 'Natas' },
    })
    expect(row.generico).toBe('Natas')
  })
})
