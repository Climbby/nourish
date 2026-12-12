import { useEffect, useState } from 'react'
import { useHouseholdProfiles } from '../hooks/useHouseholdProfiles'

interface ProfilePickerProps {
  /** Compact mode for settings (no full-screen). */
  embedded?: boolean
  onPicked?: () => void
}

export function ProfilePicker({ embedded = false, onPicked }: ProfilePickerProps) {
  const { profiles, activeId, loading, selectProfile, addProfile } = useHouseholdProfiles()
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')

  useEffect(() => {
    if (!embedded && activeId) onPicked?.()
  }, [activeId, embedded, onPicked])

  async function handleAdd() {
    const created = await addProfile(newName)
    if (created) {
      setNewName('')
      setAdding(false)
      selectProfile(created.id)
      onPicked?.()
    }
  }

  const body = (
    <div className={`space-y-5 ${embedded ? '' : 'px-4 pt-16 pb-8'}`}>
      {!embedded && (
        <div className="text-center space-y-1">
          <h1 className="text-2xl font-bold text-nourish-text">Quem está a usar?</h1>
          <p className="text-sm text-nourish-text-dim">Escolhe o teu perfil — sem palavra-passe.</p>
          <p className="text-xs text-nourish-text-dim/90 leading-snug max-w-xs mx-auto pt-1">
            Receitas, despensa, idas e refeições são da casa. O perfil activo marca quem registou;
            se os dois participarem, aparece “Ambos”.
          </p>
        </div>
      )}

      {loading ? (
        <p className="text-sm text-nourish-text-dim text-center">A carregar…</p>
      ) : (
        <div className="flex flex-col gap-3" role="group" aria-label="Perfis">
          {profiles.map((p) => {
            const active = activeId === p.id
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  selectProfile(p.id)
                  onPicked?.()
                }}
                className={`min-h-12 rounded-xl px-4 text-base truncate border transition-colors focus:outline-none focus:ring-2 focus:ring-nourish-primary ${
                  active
                    ? 'bg-nourish-primary text-nourish-on-primary border-nourish-primary font-bold'
                    : 'bg-nourish-surface text-nourish-text border-nourish-border font-semibold active:border-nourish-primary'
                }`}
              >
                {p.name}
              </button>
            )
          })}
        </div>
      )}

      {!embedded &&
        (adding ? (
          <div className="flex gap-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nome"
              className="flex-1 px-3 py-2 rounded-xl bg-nourish-surface border border-nourish-border text-nourish-text text-sm focus:outline-none focus:ring-2 focus:ring-nourish-primary"
              autoFocus
            />
            <button
              type="button"
              onClick={() => void handleAdd()}
              className="px-3 py-2 rounded-xl bg-nourish-primary text-nourish-on-primary text-sm font-semibold"
            >
              Criar
            </button>
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="px-3 py-2 text-sm text-nourish-text-dim"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="w-full py-2.5 rounded-xl border border-dashed border-nourish-border text-nourish-text-dim text-sm font-semibold"
          >
            Adicionar perfil
          </button>
        ))}
    </div>
  )

  if (embedded) return body
  return <div className="min-h-screen bg-nourish-bg">{body}</div>
}
