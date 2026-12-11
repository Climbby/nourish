import { beforeEach, describe, expect, it } from 'vitest'
import {
  getAliasProductId,
  getAllAliases,
  removeAlias,
  setAlias,
  syncAliasesWithServer,
} from './receiptAliases'

type Call = { url: string; init?: RequestInit }

function fakeFetch(server: Record<string, number>, calls: Call[], ok = true): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (!ok) throw new Error('offline')
    if (init?.method === 'POST') return { ok: true, json: async () => ({ ok: true }) }
    return { ok: true, json: async () => ({ aliases: server }) }
  }) as unknown as typeof fetch
}

const posted = (calls: Call[]) =>
  calls.filter((c) => c.init?.method === 'POST').map((c) => JSON.parse(String(c.init?.body)).aliases)

describe('syncAliasesWithServer', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('brings the other devices’ pairings in and sends this browser’s own up', async () => {
    setAlias('so este browser', 7)
    const calls: Call[] = []
    await syncAliasesWithServer(new Set([7, 18, 25]), fakeFetch({ 'qj light': 18, 'pao da avo': 25 }, calls))

    expect(getAliasProductId('qj light')).toBe(18)
    expect(getAliasProductId('so este browser')).toBe(7)
    expect(posted(calls)).toEqual([{ 'so este browser': 7 }])
  })

  it('lets the server win when the same name is paired differently', async () => {
    setAlias('pao da avo', 7)
    await syncAliasesWithServer(new Set([7, 25]), fakeFetch({ 'pao da avo': 25 }, []))
    expect(getAliasProductId('pao da avo')).toBe(25)
  })

  it('drops pairings to deleted products here and tells the server to forget them', async () => {
    setAlias('velho local', 99)
    const calls: Call[] = []
    await syncAliasesWithServer(new Set([18]), fakeFetch({ 'velho servidor': 98, 'qj light': 18 }, calls))

    expect(getAllAliases()).toEqual({ 'qj light': 18 })
    expect(posted(calls)).toEqual([{ 'velho servidor': null }])
  })

  it('keeps a valid local pairing when the server’s one for that name is dead', async () => {
    setAlias('pao da avo', 25)
    const calls: Call[] = []
    await syncAliasesWithServer(new Set([25]), fakeFetch({ 'pao da avo': 98 }, calls))
    expect(getAliasProductId('pao da avo')).toBe(25)
    expect(posted(calls)).toEqual([{ 'pao da avo': 25 }])
  })

  it('leaves everything alone when the server cannot be reached', async () => {
    setAlias('qj light', 18)
    await syncAliasesWithServer(new Set([18]), fakeFetch({}, [], false))
    expect(getAllAliases()).toEqual({ 'qj light': 18 })
  })

  it('forgets the retired bad pairings once, and does not send them back up', async () => {
    setAlias('veetabix 430g', 22)
    setAlias('so este browser', 7)
    const calls: Call[] = []
    await syncAliasesWithServer(new Set([7, 22, 25]), fakeFetch({ 'pao da avo': 25 }, calls))

    expect(getAliasProductId('veetabix 430g')).toBeNull()
    expect(getAliasProductId('so este browser')).toBe(7)
    expect(posted(calls)).toEqual([{ 'so este browser': 7 }])

    // once per device: a pairing made after that is kept
    setAlias('veetabix 430g', 30)
    await syncAliasesWithServer(new Set([7, 22, 25, 30]), fakeFetch({ 'pao da avo': 25 }, []))
    expect(getAliasProductId('veetabix 430g')).toBe(30)
  })
})

describe('retired pairings coming back from the server', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('nourish-alias-purge-2026-11-19b', '1') // phones that ran the old one-off purge
  })

  it('are never merged in, and the server is told to forget them every time', async () => {
    localStorage.setItem('nourish-receipt-aliases', JSON.stringify({ 'agua nascauch6x15': 24 }))
    localStorage.setItem('nourish-receipt-aliases-synced', JSON.stringify(['agua nascauch6x15']))
    const s = statefulServer({ 'agua nascauch6x15': 24, 'veetabix 430g': 22, 'pao da avo': 25 })
    const ids = new Set([22, 24, 25])

    await syncAliasesWithServer(ids, s.fetchFn)
    expect(getAllAliases()).toEqual({ 'pao da avo': 25 })
    expect(s.server).toEqual({ 'pao da avo': 25 })

    s.server['agua nascauch6x15'] = 24 // an old copy of the app sends it back
    await syncAliasesWithServer(ids, s.fetchFn)
    expect(getAliasProductId('agua nascauch6x15')).toBeNull()
    expect(s.server).toEqual({ 'pao da avo': 25 })
  })

  it('the same name paired with another product is kept', async () => {
    const s = statefulServer({ 'agua nascauch6x15': 40 })
    await syncAliasesWithServer(new Set([40]), s.fetchFn)
    expect(getAliasProductId('agua nascauch6x15')).toBe(40)
    expect(s.server).toEqual({ 'agua nascauch6x15': 40 })
  })

  it('a good local pairing replaces a retired one on the server', async () => {
    setAlias('agua nascauch6x15', 40)
    const s = statefulServer({ 'agua nascauch6x15': 24 })
    await syncAliasesWithServer(new Set([24, 40]), s.fetchFn)
    expect(s.server).toEqual({ 'agua nascauch6x15': 40 })
  })
})

/** A server that remembers what is POSTed to it, like the real one. */
function statefulServer(initial: Record<string, number>) {
  const server: Record<string, number> = { ...initial }
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const changes = JSON.parse(String(init.body)).aliases as Record<string, number | null>
      for (const [k, v] of Object.entries(changes)) {
        if (v === null) delete server[k]
        else server[k] = v
      }
      return { ok: true, json: async () => ({ ok: true }) }
    }
    return { ok: true, json: async () => ({ aliases: { ...server } }) }
  }) as unknown as typeof fetch
  return { server, fetchFn }
}

describe('deleting a pairing sticks across devices', () => {
  beforeEach(() => {
    localStorage.clear()
  })
  const all = new Set([1, 2, 5, 7])

  it('a pairing deleted on another device is dropped here, not sent back to the server', async () => {
    const s = statefulServer({ 'pao da avo': 1, 'queijo flamengo': 2 })
    await syncAliasesWithServer(all, s.fetchFn) // this device learns a and b
    expect(getAliasProductId('pao da avo')).toBe(1)

    delete s.server['pao da avo'] // another device deleted it
    await syncAliasesWithServer(all, s.fetchFn)

    expect(getAliasProductId('pao da avo')).toBeNull()
    expect(getAliasProductId('queijo flamengo')).toBe(2)
    expect(s.server).toEqual({ 'queijo flamengo': 2 })
  })

  it('a pairing deleted here stays deleted even if the server could not be told at the time', async () => {
    const s = statefulServer({ 'cereais pretos': 5 })
    await syncAliasesWithServer(all, s.fetchFn)

    removeAlias('CEREAIS PRETOS')
    expect(getAliasProductId('cereais pretos')).toBeNull()
    await Promise.resolve()

    await syncAliasesWithServer(all, s.fetchFn)
    expect(getAliasProductId('cereais pretos')).toBeNull() // not brought back from the server
    expect(s.server).toEqual({}) // and the server was told
  })

  it('pairing the same name again after deleting it works', async () => {
    const s = statefulServer({ 'cereais pretos': 5 })
    await syncAliasesWithServer(all, s.fetchFn)
    removeAlias('cereais pretos')
    setAlias('cereais pretos', 7)
    // In a real browser the two background pushes reach the server; unit tests never push.
    s.server['cereais pretos'] = 7
    await syncAliasesWithServer(all, s.fetchFn)
    expect(getAliasProductId('cereais pretos')).toBe(7)
    expect(s.server['cereais pretos']).toBe(7)
  })

  it('a pairing made on this device after a sync is still sent up', async () => {
    const s = statefulServer({ 'pao da avo': 1 })
    await syncAliasesWithServer(all, s.fetchFn)
    setAlias('sumo de laranja', 2)
    await syncAliasesWithServer(all, s.fetchFn)
    expect(s.server).toEqual({ 'pao da avo': 1, 'sumo de laranja': 2 })
  })

  it('an emptied server is taken for a wiped one: this device sends its pairings back', async () => {
    const s = statefulServer({ 'pao da avo': 1, 'queijo flamengo': 2 })
    await syncAliasesWithServer(all, s.fetchFn)
    for (const k of Object.keys(s.server)) delete s.server[k]
    await syncAliasesWithServer(all, s.fetchFn)
    expect(s.server).toEqual({ 'pao da avo': 1, 'queijo flamengo': 2 })
  })
})
