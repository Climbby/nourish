import { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react'
import { rememberNavPath } from '../utils/navMemory'
import { BottomNav } from '../components/BottomNav'
import { HelpInfo } from '../components/HelpInfo'
import { IosToggle } from '../components/IosToggle'
import { ProfileSwitcher } from '../components/ProfileSwitcher'
import { useDisplayPrefs } from '../hooks/useDisplayPrefs'
import { clearPwaCachesAndReload, nudgeServiceWorkerUpdate } from '../utils/pwaRecovery'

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

export function Profile() {
  const { prefs, updatePref } = useDisplayPrefs()

  useEffect(() => {
    rememberNavPath('profile', '/profile')
  }, [])

  return (
    <div className="min-h-screen bg-nourish-bg flex flex-col">
      <header
        className="sticky top-0 z-20 px-4 pb-3 border-b border-nourish-border bg-nourish-bg"
        style={{
          paddingTop: 'max(3rem, calc(env(safe-area-inset-top, 0px) + 0.75rem))',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-nourish-text">Perfil</h1>
          <ProfileSwitcher />
        </div>
      </header>

      <main className="flex-1 flex flex-col gap-5 p-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 88px)' }}>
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

        <section className="mt-auto space-y-3 pt-4">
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
      </main>

      <BottomNav />
    </div>
  )
}
