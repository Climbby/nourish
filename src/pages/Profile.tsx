import { useEffect, useLayoutEffect, useMemo, useState, useCallback, useRef } from 'react'
import { rememberNavPath } from '../utils/navMemory'
import { BottomNav } from '../components/BottomNav'
import { BottomSheet } from '../components/BottomSheet'
import { HelpInfo } from '../components/HelpInfo'
import { IosToggle } from '../components/IosToggle'
import { NumericInput } from '../components/NumericInput'
import { ProfilePicker } from '../components/ProfilePicker'
import { useHouseholdProfiles } from '../hooks/useHouseholdProfiles'
import { useDisplayPrefs } from '../hooks/useDisplayPrefs'
import { useNutritionTargets, DEFAULT_TARGETS } from '../hooks/useNutritionTargets'
import { useUserProfile, DEFAULT_USER_PROFILE } from '../hooks/useUserProfile'
import { clearPwaCachesAndReload, nudgeServiceWorkerUpdate } from '../utils/pwaRecovery'
import {
  ACTIVITY_LABELS,
  GOAL_LABELS,
  HEALTH_CONDITIONS,
  HEALTH_CONDITION_LABELS,
  dietaryFlags,
  profileAge,
  profileSummary,
  recommendedDailyTargets,
  type UserBodyProfile,
} from '../utils/nutritionRecommendations'


function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: readonly { key: T; label: string }[]
  value: T
  onChange: (next: T) => void
  ariaLabel: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([])
  /** Skip CSS transition until after the first measured layout (avoids mount slide). */
  const hasMeasuredRef = useRef(false)
  const [pill, setPill] = useState({ left: 2, width: 0, animate: false })

  const measurePill = useCallback(
    (animate: boolean) => {
      const container = containerRef.current
      const index = options.findIndex((o) => o.key === value)
      const btn = btnRefs.current[index < 0 ? 0 : index]
      if (!container || !btn) return false
      setPill({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        animate,
      })
      return true
    },
    [options, value]
  )

  useLayoutEffect(() => {
    // First successful layout: snap. Later value changes: animate.
    const animate = hasMeasuredRef.current
    if (measurePill(animate)) hasMeasuredRef.current = true
  }, [measurePill])

  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measurePill(false))
    ro.observe(container)
    return () => ro.disconnect()
  }, [measurePill])

  return (
    <div
      ref={containerRef}
      className="relative grid grid-cols-2 p-0.5 rounded-lg bg-nourish-bg border border-nourish-border flex-shrink-0"
      role="tablist"
      aria-label={ariaLabel}
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute top-0.5 bottom-0.5 rounded-md bg-nourish-primary shadow-sm ${
          pill.animate ? 'transition-[left,width] duration-200 ease-out' : ''
        }`}
        style={{
          left: pill.left,
          width: pill.width || undefined,
          opacity: pill.width > 0 ? 1 : 0,
        }}
      />
      {options.map(({ key, label }, i) => {
        const selected = value === key
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={selected}
            ref={(el) => {
              btnRefs.current[i] = el
            }}
            onClick={() => {
              if (selected) {
                const next = options[(i + 1) % options.length]
                if (next) onChange(next.key)
                return
              }
              onChange(key)
            }}
            className={`relative z-10 min-w-0 px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-nourish-primary ${
              selected ? 'text-nourish-on-primary' : 'text-nourish-text-dim'
            }`}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

const inputClass =
  'w-full px-3 py-2 bg-nourish-surface border border-nourish-border rounded-xl text-nourish-text text-sm focus:outline-none focus:ring-2 focus:ring-nourish-primary'

export function Profile() {
  const { targets, setTargets, enabled: targetsEnabled, setEnabled: setTargetsEnabled } =
    useNutritionTargets()
  const {
    profile,
    updateField,
    enabled: profileEnabled,
    setEnabled: setProfileEnabled,
  } = useUserProfile()
  const { prefs, updatePref } = useDisplayPrefs()
  const { activeProfile } = useHouseholdProfiles()
  const [profilePickerOpen, setProfilePickerOpen] = useState(false)
  const [showTargets, setShowTargets] = useState(false)
  const [bodyOpen, setBodyOpen] = useState(false)
  const [goalsOpen, setGoalsOpen] = useState(false)

  useEffect(() => {
    rememberNavPath('profile', '/profile')
  }, [])

  const recommended = useMemo(() => recommendedDailyTargets(profile), [profile])
  const ageYears = useMemo(() => profileAge(profile), [profile])
  const todayIso = useMemo(() => {
    const n = new Date()
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
  }, [])

  function updateBodyField<K extends keyof UserBodyProfile>(key: K, value: UserBodyProfile[K]) {
    const next = { ...profile, [key]: value }
    updateField(key, value)
    setTargets(recommendedDailyTargets(next))
  }

  function toggleProfileEnabled(next: boolean) {
    setProfileEnabled(next)
    if (next) {
      setTargetsEnabled(true)
      setTargets(recommendedDailyTargets(profile))
      setBodyOpen(true)
      setGoalsOpen(true)
    }
  }

  function toggleTargetsEnabled(next: boolean) {
    setTargetsEnabled(next)
    if (next) {
      setGoalsOpen(true)
      setShowTargets(true)
    }
  }

  return (
    <div className="min-h-screen bg-nourish-bg">
      <header
        className="sticky top-0 z-20 px-4 pb-3 border-b border-nourish-border bg-nourish-bg"
        style={{
          paddingTop: 'max(3rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-nourish-text">Perfil</h1>
          <button
            type="button"
            onClick={() => setProfilePickerOpen(true)}
            className="flex-shrink-0 inline-flex items-center gap-1 min-h-11 px-3 -mr-3 rounded-xl text-sm font-semibold text-nourish-text active:bg-nourish-surface-high focus:outline-none focus:ring-2 focus:ring-nourish-primary"
            aria-label={
              activeProfile
                ? `Trocar perfil (activo: ${activeProfile.name})`
                : 'Escolher perfil'
            }
          >
            <span className="truncate max-w-[10rem]">{activeProfile?.name ?? 'Escolher perfil'}</span>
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
        </div>
      </header>

      <BottomSheet
        open={profilePickerOpen}
        onClose={() => setProfilePickerOpen(false)}
        ariaLabel="Trocar perfil"
      >
        <div className="px-4 pb-2">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-nourish-text">Trocar perfil</h2>
            <button
              type="button"
              onClick={() => setProfilePickerOpen(false)}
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
          <ProfilePicker embedded onPicked={() => setProfilePickerOpen(false)} />
        </div>
      </BottomSheet>

      <main className="p-4 space-y-5" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 88px)' }}>
        <>
            <section className="space-y-3">
              <h2 className="text-xs font-semibold text-nourish-primary uppercase tracking-wider">
                Aparência
              </h2>
              <div className="rounded-2xl border border-nourish-border bg-nourish-surface divide-y divide-nourish-border">
                <div className="flex items-center justify-between gap-3 p-4">
                  <p className="text-sm font-medium text-nourish-text min-w-0">
                    Mostrar porções nas Refeições
                  </p>
                  <IosToggle
                    checked={prefs.showMealPortions}
                    onChange={(next) => updatePref('showMealPortions', next)}
                    label="Mostrar porções nas Refeições"
                  />
                </div>
                <div className="flex items-center justify-between gap-3 p-4">
                  <button
                    type="button"
                    onClick={() => updatePref('hidePrices', !prefs.hidePrices)}
                    className="flex-1 min-w-0 text-left focus:outline-none"
                  >
                    <p className="text-sm font-medium text-nourish-text">
                      Ocultar Preços
                    </p>
                  </button>
                  <IosToggle
                    checked={prefs.hidePrices}
                    onChange={(next) => updatePref('hidePrices', next)}
                    label="Ocultar Preços"
                  />
                </div>
                <div className="flex items-center justify-between gap-3 p-4">
                  <button
                    type="button"
                    onClick={() => updatePref('hideNutrition', !prefs.hideNutrition)}
                    className="flex-1 min-w-0 text-left focus:outline-none"
                  >
                    <p className="text-sm font-medium text-nourish-text">
                      Ocultar Nutrição
                    </p>
                  </button>
                  <IosToggle
                    checked={prefs.hideNutrition}
                    onChange={(next) => updatePref('hideNutrition', next)}
                    label="Ocultar Nutrição"
                  />
                </div>
                <div className="flex items-center justify-between gap-3 p-4">
                  <button
                    type="button"
                    onClick={() => updatePref('hideProductsWithoutImage', !prefs.hideProductsWithoutImage)}
                    className="flex-1 min-w-0 text-left focus:outline-none"
                  >
                    <p className="text-sm font-medium text-nourish-text">
                      Ocultar Refeições sem Imagem
                    </p>
                  </button>
                  <IosToggle
                    checked={prefs.hideProductsWithoutImage}
                    onChange={(next) => updatePref('hideProductsWithoutImage', next)}
                    label="Ocultar Refeições sem Imagem"
                  />
                </div>
                <div className="flex items-center justify-between gap-3 p-4">
                  <p className="text-sm font-medium text-nourish-text flex-shrink-0">
                    Vista das refeições
                  </p>
                  <SegmentedControl
                    ariaLabel="Vista das refeições"
                    value={prefs.mealListView}
                    onChange={(next) => updatePref('mealListView', next)}
                    options={[
                      { key: 'cards', label: 'Grelha' },
                      { key: 'list', label: 'Compacta' },
                    ]}
                  />
                </div>
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-xs font-semibold text-nourish-primary uppercase tracking-wider">
                Objectivos
              </h2>
              <div className="bg-nourish-surface border border-nourish-border rounded-2xl overflow-hidden">
                <div className="flex items-center gap-3 p-4">
                  <button
                    type="button"
                    onClick={() => setBodyOpen((v) => !v)}
                    className="flex-1 min-w-0 text-left focus:outline-none"
                    aria-expanded={bodyOpen}
                  >
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-nourish-text">Dados pessoais</p>
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wide ${
                          profileEnabled ? 'text-nourish-primary' : 'text-nourish-text-dim'
                        }`}
                      >
                        {profileEnabled ? 'Activo' : 'Desactivado'}
                      </span>
                    </div>
                    <p className="text-xs text-nourish-text-dim leading-snug mt-0.5">
                      Opcional · melhora as recomendações
                    </p>
                  </button>
                  <IosToggle
                    checked={profileEnabled}
                    onChange={toggleProfileEnabled}
                    label="Activar dados pessoais"
                  />
                </div>
                {bodyOpen && profileEnabled && (
                  <div className="border-t border-nourish-border p-4 space-y-3 animate-soft-fade">
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs text-nourish-text-dim col-span-1">
                        Data de nascimento
                        <input
                          type="date"
                          className={`${inputClass} mt-1`}
                          value={profile.birthDate}
                          max={todayIso}
                          onChange={(e) => {
                            const v = e.target.value
                            if (v) updateBodyField('birthDate', v)
                          }}
                        />
                        <span className="mt-1 block text-[11px] text-nourish-text-dim tabular-nums">
                          {ageYears} anos
                        </span>
                      </label>
                      <label className="text-xs text-nourish-text-dim col-span-1">
                        Sexo
                        <select
                          className={`${inputClass} mt-1`}
                          value={profile.sex}
                          onChange={(e) => updateBodyField('sex', e.target.value as 'male' | 'female')}
                        >
                          <option value="male">Masculino</option>
                          <option value="female">Feminino</option>
                        </select>
                      </label>
                      <label className="text-xs text-nourish-text-dim">
                        Peso (kg)
                        <NumericInput
                          integer
                          min={1}
                          fallback={DEFAULT_USER_PROFILE.weightKg}
                          className={`${inputClass} mt-1`}
                          value={profile.weightKg}
                          onChange={(n) => updateBodyField('weightKg', n)}
                        />
                      </label>
                      <label className="text-xs text-nourish-text-dim">
                        Altura (cm)
                        <NumericInput
                          integer
                          min={1}
                          fallback={DEFAULT_USER_PROFILE.heightCm}
                          className={`${inputClass} mt-1`}
                          value={profile.heightCm}
                          onChange={(n) => updateBodyField('heightCm', n)}
                        />
                      </label>
                      <label className="text-xs text-nourish-text-dim col-span-2">
                        Actividade
                        <select
                          className={`${inputClass} mt-1`}
                          value={profile.activity}
                          onChange={(e) =>
                            updateBodyField('activity', e.target.value as typeof profile.activity)
                          }
                        >
                          {(Object.keys(ACTIVITY_LABELS) as (keyof typeof ACTIVITY_LABELS)[]).map((k) => (
                            <option key={k} value={k}>{ACTIVITY_LABELS[k]}</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs text-nourish-text-dim col-span-2">
                        Meta
                        <select
                          className={`${inputClass} mt-1`}
                          value={profile.goal}
                          onChange={(e) =>
                            updateBodyField('goal', e.target.value as typeof profile.goal)
                          }
                        >
                          {(Object.keys(GOAL_LABELS) as (keyof typeof GOAL_LABELS)[]).map((k) => (
                            <option key={k} value={k}>{GOAL_LABELS[k]}</option>
                          ))}
                        </select>
                      </label>

                      <fieldset className="col-span-2">
                        <legend className="text-xs text-nourish-text-dim mb-1.5">
                          Condições de saúde
                        </legend>
                        <div className="flex flex-wrap gap-2">
                          {HEALTH_CONDITIONS.map((c) => {
                            const active = profile.conditions.includes(c)
                            return (
                              <button
                                key={c}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  updateBodyField(
                                    'conditions',
                                    active
                                      ? profile.conditions.filter((x) => x !== c)
                                      : [...profile.conditions, c]
                                  )
                                }
                                className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors focus:outline-none focus:ring-2 focus:ring-nourish-primary ${
                                  active
                                    ? 'bg-nourish-primary text-nourish-on-primary border-nourish-primary'
                                    : 'bg-nourish-surface text-nourish-text-dim border-nourish-border'
                                }`}
                              >
                                {HEALTH_CONDITION_LABELS[c]}
                              </button>
                            )
                          })}
                        </div>
                      </fieldset>

                      <label className="text-xs text-nourish-text-dim col-span-2">
                        Alergias e o que não come
                        <textarea
                          className={`${inputClass} mt-1 resize-none`}
                          rows={2}
                          value={profile.dislikes}
                          onChange={(e) => updateBodyField('dislikes', e.target.value)}
                          placeholder="Ex: marisco, coentros, lactose..."
                        />
                      </label>

                      {dietaryFlags(profile).length > 0 && (
                        <ul className="col-span-2 space-y-2">
                          {dietaryFlags(profile).map((flag, i) => (
                            <li
                              key={i}
                              className="text-xs text-nourish-text-dim leading-relaxed rounded-xl border border-nourish-border bg-nourish-surface-high px-3 py-2"
                            >
                              {flag}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
                {bodyOpen && !profileEnabled && (
                  <p className="border-t border-nourish-border px-4 py-3 text-xs text-nourish-text-dim animate-soft-fade">
                    Activa para configurar os teus dados.
                  </p>
                )}
              </div>
            </section>

            <section className="space-y-3">
              <div className="bg-nourish-surface border border-nourish-border rounded-2xl overflow-hidden">
                <div className="flex items-center gap-3 p-4">
                  <button
                    type="button"
                    onClick={() => setGoalsOpen((v) => !v)}
                    className="flex-1 min-w-0 text-left focus:outline-none"
                    aria-expanded={goalsOpen}
                  >
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-nourish-text">Objectivos</p>
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wide ${
                          targetsEnabled ? 'text-nourish-primary' : 'text-nourish-text-dim'
                        }`}
                      >
                        {targetsEnabled ? 'Activo' : 'Desactivado'}
                      </span>
                    </div>
                    <p className="text-xs text-nourish-text-dim leading-snug mt-0.5">
                      Opcional · metas diárias e progresso
                    </p>
                  </button>
                  <IosToggle
                    checked={targetsEnabled}
                    onChange={toggleTargetsEnabled}
                    label="Activar objectivos"
                  />
                </div>
                {goalsOpen && targetsEnabled && (
                  <div className="border-t border-nourish-border p-4 space-y-3 animate-soft-fade">
                    {profileEnabled && (
                      <div>
                        <p className="text-xs font-semibold text-nourish-text mb-1">
                          Com base nos teus dados
                        </p>
                        <p className="text-xs text-nourish-text-dim leading-snug">
                          {profileSummary(profile, recommended)}
                        </p>
                      </div>
                    )}

                    <div
                      key={showTargets ? 'edit' : 'view'}
                      className="grid grid-cols-2 gap-2 text-center text-xs animate-soft-fade"
                    >
                      {showTargets ? (
                        <>
                          <label className="bg-nourish-surface-high rounded-lg py-2 px-2 block">
                            <span className="text-nourish-text-dim">kcal/dia</span>
                            <NumericInput
                              integer
                              min={0}
                              fallback={DEFAULT_TARGETS.caloriesPerDay}
                              className="mt-1 w-full bg-transparent text-center font-bold text-nourish-text tabular-nums text-sm focus:outline-none focus:ring-1 focus:ring-nourish-primary rounded-md"
                              value={targets.caloriesPerDay}
                              onChange={(n) => setTargets({ ...targets, caloriesPerDay: n })}
                            />
                          </label>
                          <label className="bg-nourish-surface-high rounded-lg py-2 px-2 block">
                            <span className="text-nourish-text-dim">Proteína (g)</span>
                            <NumericInput
                              integer
                              min={0}
                              fallback={DEFAULT_TARGETS.proteinPerDay}
                              className="mt-1 w-full bg-transparent text-center font-bold text-nourish-text tabular-nums text-sm focus:outline-none focus:ring-1 focus:ring-nourish-primary rounded-md"
                              value={targets.proteinPerDay}
                              onChange={(n) => setTargets({ ...targets, proteinPerDay: n })}
                            />
                          </label>
                          <label className="bg-nourish-surface-high rounded-lg py-2 px-2 block">
                            <span className="text-nourish-text-dim">Hidratos (g)</span>
                            <NumericInput
                              integer
                              min={0}
                              fallback={DEFAULT_TARGETS.carbsPerDay}
                              className="mt-1 w-full bg-transparent text-center font-bold text-nourish-text tabular-nums text-sm focus:outline-none focus:ring-1 focus:ring-nourish-primary rounded-md"
                              value={targets.carbsPerDay}
                              onChange={(n) => setTargets({ ...targets, carbsPerDay: n })}
                            />
                          </label>
                          <label className="bg-nourish-surface-high rounded-lg py-2 px-2 block">
                            <span className="text-nourish-text-dim">Gordura (g)</span>
                            <NumericInput
                              integer
                              min={0}
                              fallback={DEFAULT_TARGETS.fatPerDay}
                              className="mt-1 w-full bg-transparent text-center font-bold text-nourish-text tabular-nums text-sm focus:outline-none focus:ring-1 focus:ring-nourish-primary rounded-md"
                              value={targets.fatPerDay}
                              onChange={(n) => setTargets({ ...targets, fatPerDay: n })}
                            />
                          </label>
                        </>
                      ) : (
                        <>
                          <div className="bg-nourish-surface-high rounded-lg py-2">
                            <p className="text-nourish-text-dim">kcal/dia</p>
                            <p className="font-bold text-nourish-text tabular-nums">{targets.caloriesPerDay}</p>
                          </div>
                          <div className="bg-nourish-surface-high rounded-lg py-2">
                            <p className="text-nourish-text-dim">Proteína</p>
                            <p className="font-bold text-nourish-text tabular-nums">{targets.proteinPerDay} g</p>
                          </div>
                          <div className="bg-nourish-surface-high rounded-lg py-2">
                            <p className="text-nourish-text-dim">Hidratos</p>
                            <p className="font-bold text-nourish-text tabular-nums">{targets.carbsPerDay} g</p>
                          </div>
                          <div className="bg-nourish-surface-high rounded-lg py-2">
                            <p className="text-nourish-text-dim">Gordura</p>
                            <p className="font-bold text-nourish-text tabular-nums">{targets.fatPerDay} g</p>
                          </div>
                        </>
                      )}
                    </div>

                    {showTargets && profileEnabled && (
                      <button
                        type="button"
                        onClick={() => setTargets(recommended)}
                        className="w-full text-xs text-nourish-text-dim underline focus:outline-none animate-soft-fade"
                      >
                        Recalcular a partir dos dados pessoais
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowTargets((v) => !v)}
                      className="w-full text-xs text-nourish-text-dim underline focus:outline-none"
                    >
                      {showTargets ? 'Concluir ajuste' : 'Ajustar objectivos manualmente'}
                    </button>
                  </div>
                )}
                {goalsOpen && !targetsEnabled && (
                  <p className="border-t border-nourish-border px-4 py-3 text-xs text-nourish-text-dim animate-soft-fade">
                    Activa para definir as metas diárias.
                  </p>
                )}
              </div>
            </section>

            <section className="space-y-3">
              <div className="flex items-center gap-1.5">
                <h2 className="text-xs font-semibold text-nourish-primary uppercase tracking-wider">
                  App
                </h2>
                <HelpInfo
                  title="Actualizar ou reparar"
                  label="Ajuda sobre actualizar e reparar a app"
                  sections={[
                    {
                      title: 'Verificar atualização',
                      body: 'Procura uma versão nova da app (PWA). Usa quando a interface parece desatualizada ou falta uma funcionalidade recente.',
                    },
                    {
                      title: 'Reparar app',
                      body: 'Limpa a cache e o service worker e recarrega. Usa quando vês “Failed to fetch” ou a app não liga ao servidor.',
                    },
                  ]}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void nudgeServiceWorkerUpdate()}
                  className="w-full py-2.5 rounded-xl text-xs font-semibold border border-nourish-border text-nourish-text active:bg-nourish-surface-high focus:outline-none focus:ring-2 focus:ring-nourish-primary"
                >
                  Verificar atualização
                </button>
                <button
                  type="button"
                  onClick={() => void clearPwaCachesAndReload()}
                  className="w-full py-2.5 rounded-xl text-xs font-semibold bg-nourish-primary text-nourish-on-primary active:opacity-90 focus:outline-none focus:ring-2 focus:ring-nourish-primary"
                >
                  Reparar app
                </button>
              </div>
            </section>
        </>
      </main>

      <BottomNav />
    </div>
  )
}
