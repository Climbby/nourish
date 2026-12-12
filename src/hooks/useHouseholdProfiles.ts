import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  createProfileId,
  getActiveProfileId,
  getHouseholdProfilesSnapshot,
  nextProfileColor,
  onActiveProfileChange,
  refreshHouseholdProfiles,
  saveHouseholdProfiles,
  setActiveProfileId,
  subscribeHouseholdProfiles,
  type HouseholdProfile,
} from '../utils/householdProfiles'

/**
 * Household profiles from the app-wide store (memory → localStorage → defaults): `profiles` is never
 * empty on the first render, so the active profile's name shows immediately on every page. Mounting
 * revalidates in the background (at most once per TTL); every mounted instance stays in sync.
 */
export function useHouseholdProfiles() {
  const { profiles, resolved } = useSyncExternalStore(
    subscribeHouseholdProfiles,
    getHouseholdProfilesSnapshot,
    getHouseholdProfilesSnapshot
  )
  const [activeId, setActiveId] = useState<string | null>(() => getActiveProfileId())

  useEffect(() => {
    void refreshHouseholdProfiles()
  }, [])

  useEffect(() => onActiveProfileChange(setActiveId), [])

  const refresh = useCallback(async () => {
    await refreshHouseholdProfiles({ force: true })
  }, [])

  const loading = !resolved
  const activeProfile = profiles.find((p) => p.id === activeId) ?? null

  const selectProfile = useCallback((id: string) => {
    setActiveProfileId(id)
    setActiveId(id)
  }, [])

  const saveProfiles = useCallback((next: HouseholdProfile[]) => saveHouseholdProfiles(next), [])

  const renameProfile = useCallback(
    async (id: string, name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      await refreshHouseholdProfiles() // never write back a list older than the server's
      const current = getHouseholdProfilesSnapshot().profiles
      await saveProfiles(current.map((p) => (p.id === id ? { ...p, name: trimmed } : p)))
    },
    [saveProfiles]
  )

  const addProfile = useCallback(
    async (name: string) => {
      const trimmed = name.trim()
      if (!trimmed) return null
      await refreshHouseholdProfiles() // never write back a list older than the server's
      const current = getHouseholdProfilesSnapshot().profiles
      let id = createProfileId(trimmed)
      if (current.some((p) => p.id === id)) id = `${id}-${Date.now().toString(36).slice(-4)}`
      const profile: HouseholdProfile = {
        id,
        name: trimmed,
        color: nextProfileColor(current),
      }
      await saveProfiles([...current, profile])
      return profile
    },
    [saveProfiles]
  )

  return {
    profiles,
    activeId,
    activeProfile,
    loading,
    needsPicker: !loading && !activeId,
    selectProfile,
    renameProfile,
    addProfile,
    refresh,
  }
}
