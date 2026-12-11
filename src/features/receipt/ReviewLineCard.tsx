import { useEffect, useRef, useState } from 'react'
import { canonicalizeGenerico } from '../../utils/genericoSuggestions'
import type { ReviewLine } from './types'

const NEW_GENERICO_OPTION = '__NEW_GENERICO__'

const inputClass =
  'w-full px-3 py-2 bg-nourish-surface-high border border-nourish-border rounded-lg text-nourish-text text-sm focus:outline-none focus:ring-2 focus:ring-nourish-primary'

/** Controlled number field that keeps an empty string while clearing (avoids `|| 0` snap-back). */
export function DraftNumberInput({
  value,
  onValueChange,
  min,
  step,
  className,
}: {
  value: number
  onValueChange: (n: number) => void
  min?: string
  step?: string
  className?: string
}) {
  const [text, setText] = useState(() => String(value))
  const focusedRef = useRef(false)

  useEffect(() => {
    if (!focusedRef.current) setText(String(value))
  }, [value])

  return (
    <input
      type="number"
      min={min}
      step={step}
      value={text}
      className={className}
      onFocus={() => {
        focusedRef.current = true
      }}
      onChange={(e) => {
        const raw = e.target.value
        setText(raw)
        if (raw === '' || raw === '-' || raw === '.') {
          onValueChange(0)
          return
        }
        const n = parseFloat(raw)
        if (Number.isFinite(n)) onValueChange(n)
      }}
      onBlur={() => {
        focusedRef.current = false
        const n = parseFloat(text)
        const next = Number.isFinite(n) ? n : 0
        onValueChange(next)
        setText(String(next))
      }}
    />
  )
}

/** What "+ Novo genérico" replaces, kept so Cancelar / Escape can put all of it back. */
export type GenericoSnapshot = Pick<ReviewLine, 'generico' | 'nameOrigin' | 'genericoChoice'>

export function snapshotGenerico({ generico, nameOrigin, genericoChoice }: ReviewLine): GenericoSnapshot {
  return { generico, nameOrigin, genericoChoice }
}

/** A generic the user typed or picked, in the pantry's spelling. */
export function chosenGenericoPatch(raw: string, knownGenericos: readonly string[]): GenericoSnapshot {
  const generico = canonicalizeGenerico(raw, knownGenericos)
  return { generico, genericoChoice: generico ? 'generic' : 'pending', nameOrigin: 'manual' }
}

export interface ReviewLineCardProps {
  line: ReviewLine
  knownGenericos: string[]
  onUpdate: (id: string, patch: Partial<ReviewLine>) => void
}

/**
 * Single receipt line card in the review screen.
 * Generic-first: only displays and edits the generic name (never individual shop SKU names).
 */
export function ReviewLineCard({ line, knownGenericos, onUpdate }: ReviewLineCardProps) {
  const [creatingNew, setCreatingNew] = useState(false)
  const [previous, setPrevious] = useState<GenericoSnapshot | null>(null)

  const trimmedGenerico = line.generico.trim()
  const selectedValue = canonicalizeGenerico(line.generico, knownGenericos)
  const isCustomNewValue = Boolean(selectedValue && !knownGenericos.includes(selectedValue))

  function confirmNew() {
    onUpdate(line.id, chosenGenericoPatch(line.generico, knownGenericos))
    setCreatingNew(false)
  }

  function cancelNew() {
    if (previous) onUpdate(line.id, previous)
    setCreatingNew(false)
  }

  const showAliasBadge = line.nameOrigin === 'alias' && Boolean(trimmedGenerico)
  const showSuggestionBadge = !showAliasBadge && line.nameOrigin === 'fuzzy' && Boolean(trimmedGenerico)

  return (
    <div
      className={`rounded-2xl border p-3 space-y-2.5 ${
        line.included
          ? 'border-nourish-primary/40 bg-nourish-surface'
          : 'border-nourish-border bg-nourish-surface opacity-70'
      }`}
    >
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={line.included}
          onChange={(e) => onUpdate(line.id, { included: e.target.checked })}
          className="mt-1 rounded border-nourish-border"
        />
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-sm font-medium text-nourish-text truncate min-w-0">
              {line.receiptLine.name}
            </p>
            {showAliasBadge && (
              <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-nourish-primary/15 text-nourish-primary border border-nourish-primary/30">
                Associado
              </span>
            )}
            {line.tripItem && (
              <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-nourish-primary/15 text-nourish-primary border border-nourish-primary/30">
                Lista: {line.tripItem}
              </span>
            )}
            {showSuggestionBadge && !line.tripItem && (
              <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30">
                Sugestão
              </span>
            )}
          </div>
          <p className="text-xs text-nourish-text-dim tabular-nums">
            €{line.receiptLine.lineTotal.toFixed(2)}
            {line.receiptLine.qty !== 1 &&
              ` · ${line.receiptLine.qty} × €${line.receiptLine.unitPrice.toFixed(2)}`}
          </p>
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs text-nourish-text-dim">Genérico</label>
          {!creatingNew && showSuggestionBadge && (
            <button
              type="button"
              onClick={() => onUpdate(line.id, chosenGenericoPatch(selectedValue, knownGenericos))}
              className="text-[11px] font-semibold text-nourish-primary hover:underline focus:outline-none"
            >
              Confirmar
            </button>
          )}
        </div>

        {creatingNew ? (
          <div className="flex items-center gap-2">
            <input
              type="text"
              autoFocus
              value={line.generico}
              placeholder="Novo genérico (ex: Tallow)"
              aria-label={`Novo genérico para ${line.receiptLine.name}`}
              onChange={(e) => {
                const val = e.target.value
                onUpdate(line.id, {
                  generico: val,
                  genericoChoice: val.trim() ? 'generic' : 'pending',
                  nameOrigin: 'manual',
                })
              }}
              onBlur={() => {
                // Not on every keystroke: trimming while typing would eat the space in "Água com gás".
                onUpdate(line.id, { generico: canonicalizeGenerico(line.generico, knownGenericos) })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  confirmNew()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  cancelNew()
                }
              }}
              className={inputClass}
            />
            <button
              type="button"
              onClick={confirmNew}
              className="shrink-0 px-3 py-2 rounded-lg text-xs font-semibold bg-nourish-primary text-nourish-on-primary"
            >
              OK
            </button>
            <button
              type="button"
              onClick={cancelNew}
              className="shrink-0 px-2.5 py-2 rounded-lg text-xs font-medium border border-nourish-border text-nourish-text-dim"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <select
            aria-label={`Genérico para ${line.receiptLine.name}`}
            value={selectedValue}
            onChange={(e) => {
              const val = e.target.value
              if (val === NEW_GENERICO_OPTION) {
                setPrevious(snapshotGenerico(line))
                setCreatingNew(true)
                onUpdate(line.id, {
                  generico: '',
                  genericoChoice: 'pending',
                  nameOrigin: 'manual',
                })
                return
              }
              onUpdate(line.id, chosenGenericoPatch(val, knownGenericos))
            }}
            className={inputClass}
          >
            <option value="">Escolher genérico…</option>
            {isCustomNewValue && (
              <option value={selectedValue}>{selectedValue} (novo)</option>
            )}
            {knownGenericos.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
            <option value={NEW_GENERICO_OPTION}>+ Novo genérico…</option>
          </select>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs text-nourish-text-dim">Stock (+)</label>
          <DraftNumberInput
            min="0.01"
            step="0.01"
            value={line.stockAmount}
            onValueChange={(n) => onUpdate(line.id, { stockAmount: n })}
            className={inputClass}
          />
        </div>
        <div>
          <label className="text-xs text-nourish-text-dim">Preço (€)</label>
          <DraftNumberInput
            min="0"
            step="0.01"
            value={line.price}
            onValueChange={(n) => onUpdate(line.id, { price: n })}
            className={inputClass}
          />
        </div>
      </div>
    </div>
  )
}
