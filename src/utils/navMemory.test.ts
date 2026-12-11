import { describe, expect, it, beforeEach, vi } from 'vitest'
import { getLastNavPath, rememberNavPath } from './navMemory'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
  })
})

describe('navMemory', () => {
  it('returns fallbacks when empty', () => {
    expect(getLastNavPath('profile')).toBe('/profile')
    expect(getLastNavPath('meals')).toBe('/meals')
  })

  it('remembers profile and meals paths with query', () => {
    rememberNavPath('profile', '/profile?tab=resumo')
    rememberNavPath('meals', '/meals?origem=restaurante')
    expect(getLastNavPath('profile')).toBe('/profile?tab=resumo')
    expect(getLastNavPath('meals')).toBe('/meals?origem=restaurante')
  })

  it('ignores paths outside the section', () => {
    rememberNavPath('profile', '/meals')
    expect(getLastNavPath('profile')).toBe('/profile')
  })
})
