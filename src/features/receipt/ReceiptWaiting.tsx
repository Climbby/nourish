import { useEffect, useState } from 'react'
import {
  WAIT_STAGES,
  estimateProgress,
  formatElapsed,
  formatTypical,
  isSlow,
  type WaitStage,
} from './receiptWait'

interface Props {
  /** The photo being read, shown so the wait has something to look at. */
  imageUrl: string | null
  stage: WaitStage
  /** When the current stage began (ms epoch); drives the estimate. */
  stageStartedAt: number
  /** When the whole wait began (ms epoch); drives the elapsed counter. */
  startedAt: number
  /** Typical AI read time on this device. */
  expectedMs: number
  /** Real progress 0..100 (local OCR). When set, the bar is exact instead of estimated. */
  percent?: number | null
  onCancel: () => void
  onRetry?: () => void
  error?: string | null
}

/**
 * Waiting screen for the slow receipt read. Long waits (>10 s) get what the
 * usual guidance asks for: a bar that moves forward, a plain-words stage,
 * an honest time expectation, the user's own photo for context, and a way out.
 */
export function ReceiptWaiting({
  imageUrl,
  stage,
  stageStartedAt,
  startedAt,
  expectedMs,
  percent = null,
  onCancel,
  onRetry,
  error,
}: Props) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])

  const exact = percent != null
  const fraction = exact
    ? Math.min(1, Math.max(0, percent / 100))
    : estimateProgress(stage, now - stageStartedAt, expectedMs)
  const pct = Math.round(fraction * 100)
  const elapsed = now - startedAt
  const slow = !exact && stage === 'read' && isSlow(now - stageStartedAt, expectedMs)
  const stageIndex = WAIT_STAGES.findIndex((s) => s.id === stage)
  const stageLabel = exact ? `A ler o talão no telemóvel… ${pct}%` : WAIT_STAGES[stageIndex]?.label

  return (
    <div className="flex flex-col items-center gap-5 pt-2" aria-busy="true">
      {imageUrl && (
        <div className="relative w-[58%] max-w-[220px] overflow-hidden rounded-xl border border-nourish-border bg-nourish-surface">
          <img
            src={imageUrl}
            alt="Foto do talão a ser lida"
            className="block w-full max-h-[38vh] object-cover object-top opacity-80"
          />
          <div className="receipt-scan-line pointer-events-none absolute inset-x-0 h-10 bg-gradient-to-b from-transparent via-nourish-primary/30 to-transparent" />
        </div>
      )}

      <div className="w-full space-y-3">
        <p className="sr-only" aria-live="polite">
          {WAIT_STAGES[stageIndex]?.label}
        </p>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-sm font-semibold text-nourish-text">{stageLabel}</p>
          <p className="text-xs text-nourish-text-dim tabular-nums">{formatElapsed(elapsed)}</p>
        </div>

        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="Progresso da leitura do talão"
          className="h-2 w-full overflow-hidden rounded-full bg-nourish-surface-highest"
        >
          <div
            className="h-full rounded-full bg-nourish-primary transition-[width] duration-500 ease-out"
            style={{ width: `${pct}%` }}
          />
        </div>

        {!exact && (
          <ol className="space-y-1.5 pt-1">
            {WAIT_STAGES.map((s, i) => {
              const done = i < stageIndex
              const active = i === stageIndex
              return (
                <li
                  key={s.id}
                  className={`flex items-center gap-2 text-xs ${
                    active
                      ? 'text-nourish-text'
                      : done
                        ? 'text-nourish-text-dim'
                        : 'text-nourish-text-dim/50'
                  }`}
                  aria-current={active ? 'step' : undefined}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] ${
                      done
                        ? 'border-nourish-primary bg-nourish-primary text-nourish-on-primary'
                        : active
                          ? 'border-nourish-primary'
                          : 'border-nourish-border'
                    }`}
                  >
                    {done ? '✓' : active ? <span className="h-1.5 w-1.5 rounded-full bg-nourish-primary" /> : null}
                  </span>
                  {s.label}
                </li>
              )
            })}
          </ol>
        )}

        {!exact && stage === 'read' && !slow && (
          <p className="text-xs text-nourish-text-dim">
            Normalmente demora cerca de {formatTypical(expectedMs)}. Podes cancelar a qualquer momento.
          </p>
        )}
      </div>

      {slow && (
        <div
          role="status"
          className="w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs leading-snug text-amber-200"
        >
          Está a demorar mais do que o normal. A ligação pode estar lenta — podes esperar mais um
          pouco ou tentar de novo com a mesma foto.
        </div>
      )}

      {error && (
        <p role="alert" className="w-full text-sm text-red-400">
          {error}
        </p>
      )}

      <div className="flex w-full gap-2">
        {onRetry && slow && (
          <button
            type="button"
            onClick={onRetry}
            className="flex-1 min-w-0 rounded-xl border border-nourish-primary/50 bg-nourish-primary/10 py-3 text-sm font-semibold text-nourish-primary active:opacity-80"
          >
            Tentar de novo
          </button>
        )}
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 min-w-0 rounded-xl border border-nourish-border bg-nourish-surface-high py-3 text-sm font-semibold text-nourish-text active:opacity-80"
        >
          Cancelar
        </button>
      </div>
    </div>
  )
}
