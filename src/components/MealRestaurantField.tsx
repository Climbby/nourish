import { useEffect, useRef, useState } from 'react'
import type { Coords, NearbyRestaurant } from '../utils/locality'
import {
  findNearbyRestaurants,
  formatDistanceKm,
  matchNearbyByName,
  searchRestaurants,
} from '../utils/locality'
import { getCurrentPosition } from '../utils/supermarketSearch'

interface Props {
  restaurant: string
  coords: Coords | null
  onChange: (restaurant: string, coords: Coords | null) => void
  labelClass: string
  inputClass: string
  biasCoords?: Coords | null
}

/** Eat-out identity: restaurant name + optional coords (map pin and distance). */
export function MealRestaurantField({
  restaurant,
  coords,
  onChange,
  labelClass,
  inputClass,
  biasCoords,
}: Props) {
  const [loading, setLoading] = useState(false)
  const [gpsError, setGpsError] = useState<string | null>(null)
  const [nearby, setNearby] = useState<NearbyRestaurant[]>([])
  const [matches, setMatches] = useState<NearbyRestaurant[]>([])
  const suppressSearch = useRef(false)

  async function handleHere() {
    setLoading(true)
    setGpsError(null)
    try {
      const here = await getCurrentPosition()
      const found = await findNearbyRestaurants(here)
      setMatches([])
      const typed = restaurant.trim()

      if (!typed) {
        // Nothing typed yet: the closest place is the best guess.
        if (found.length > 0) {
          setNearby([])
          suppressSearch.current = true
          onChange(found[0].name, found[0].coords)
        } else {
          setNearby([])
          setGpsError('Nenhum restaurante encontrado por perto. Escreve o nome para pesquisar.')
        }
        return
      }

      // A name is already typed: never replace its destination with raw GPS.
      // Use a nearby place with a similar name, otherwise let the user pick one.
      const match = matchNearbyByName(typed, found)
      if (match) {
        setNearby([])
        onChange(restaurant, match.coords)
      } else {
        setNearby(found)
        if (found.length === 0) {
          setGpsError('Nenhum restaurante encontrado por perto. Escreve o nome para pesquisar.')
        }
      }
    } catch {
      setGpsError('Não foi possível obter a localização.')
    } finally {
      setLoading(false)
    }
  }

  function pick(item: NearbyRestaurant) {
    suppressSearch.current = true
    onChange(item.name, item.coords)
    setNearby([])
    setMatches([])
  }

  useEffect(() => {
    if (suppressSearch.current) {
      suppressSearch.current = false
      return
    }
    const value = restaurant.trim()
    if (value.length < 2) {
      setMatches([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      searchRestaurants(value, coords ?? biasCoords).then((res) => {
        if (!cancelled) setMatches(res)
      })
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurant])

  return (
    <div className="space-y-2">
      <label className={labelClass}>Restaurante</label>
      <input
        type="text"
        value={restaurant}
        onChange={(e) => onChange(e.target.value, coords)}
        placeholder="ex: Cantina do ISCTE"
        autoComplete="off"
        enterKeyHint="done"
        className={inputClass}
      />
      {matches.length > 0 && (
        <ul className="border border-nourish-border bg-nourish-surface rounded-xl divide-y divide-nourish-border overflow-hidden">
          {matches.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => pick(m)}
                className="w-full text-left px-3 py-2 focus:outline-none focus:bg-nourish-surface-high hover:bg-nourish-surface-high"
              >
                <span className="block text-sm text-nourish-text font-medium">{m.name}</span>
                {m.subtitle && (
                  <span className="block text-[11px] text-nourish-text-dim">{m.subtitle}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleHere}
          disabled={loading}
          title="Encontrar restaurantes perto de ti"
          aria-label="Encontrar restaurantes perto de ti"
          className="shrink-0 px-3 py-2 rounded-xl bg-nourish-surface-high border border-nourish-border text-nourish-text text-sm font-semibold disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-nourish-primary"
        >
          {loading ? '…' : 'Estou aqui'}
        </button>
        {coords && (
          <p className="text-[11px] text-nourish-text-dim leading-snug">
            Localização guardada (mapa e distância)
          </p>
        )}
      </div>
      {nearby.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {nearby.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => pick(n)}
              className="px-3 py-1.5 rounded-full bg-nourish-surface-high border border-nourish-border text-nourish-text text-xs font-medium focus:outline-none focus:ring-2 focus:ring-nourish-primary"
            >
              {n.name}
              {n.distanceM != null ? ` · ${formatDistanceKm(n.distanceM)}` : ''}
            </button>
          ))}
        </div>
      )}
      {gpsError && <p className="text-xs text-red-400">{gpsError}</p>}
    </div>
  )
}
