import { beforeEach, describe, expect, it } from 'vitest'
import {
  getAliasProductId,
  getAllAliases,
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
