import { useState } from 'react'
import { BottomSheet } from './BottomSheet'
import { ProfilePicker } from './ProfilePicker'
import { useHouseholdProfiles } from '../hooks/useHouseholdProfiles'

/** Active profile name (top-right of page headers); tap opens a bottom sheet to switch. */
export function ProfileSwitcher() {
  const { activeProfile, activeId, loading } = useHouseholdProfiles()
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex-shrink-0 inline-flex items-center gap-1 min-h-11 px-3 -mr-3 rounded-xl text-sm font-semibold text-nourish-text active:bg-nourish-surface-high focus:outline-none focus:ring-2 focus:ring-nourish-primary"
        aria-label={
          activeProfile ? `Trocar perfil (activo: ${activeProfile.name})` : 'Escolher perfil'
        }
      >
        <span className="truncate max-w-[8rem]">
          {activeProfile?.name ?? (loading && activeId ? '…' : 'Escolher perfil')}
        </span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="w-4 h-4 text-nourish-text-dim"
          aria-hidden
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
        </svg>
      </button>

      <BottomSheet open={open} onClose={() => setOpen(false)} ariaLabel="Trocar perfil">
        <div className="px-4 pb-2">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-nourish-text">Trocar perfil</h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 -mr-1 text-nourish-text-dim focus:outline-none focus:ring-2 focus:ring-nourish-primary rounded-lg"
              aria-label="Fechar"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="w-5 h-5"
                aria-hidden
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <ProfilePicker embedded onPicked={() => setOpen(false)} />
        </div>
      </BottomSheet>
    </>
  )
}
