import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  IDENTITY,
  MAX_SCALE,
  clampView,
  distance,
  midpoint,
  panBy,
  toggleZoom,
  zoomAt,
  type Box,
  type View,
} from './zoomPan'

type Mode = 'mini' | 'small' | 'large'

const MODE_KEY = 'nourish-receipt-peek-mode'
const MARGIN = 8
const TOP_DEFAULT = 60
const DOUBLE_TAP_MS = 300
const TAP_SLOP = 6

function loadMode(): Mode {
  try {
    const v = localStorage.getItem(MODE_KEY)
    return v === 'mini' || v === 'large' ? v : 'small'
  } catch {
    return 'small'
  }
}

function saveMode(mode: Mode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    /* private mode */
  }
}

function sizeFor(mode: Mode, vw: number, vh: number): { w: number; h: number } {
  if (mode === 'mini') return { w: 52, h: 52 }
  if (mode === 'small') {
    return {
      w: Math.round(Math.min(200, Math.max(140, vw * 0.42))),
      h: Math.round(Math.min(300, Math.max(200, vh * 0.42))),
    }
  }
  return { w: Math.min(vw - 2 * MARGIN, 460), h: Math.round(Math.min(vh * 0.74, 680)) }
}

/** Keep receiving this pointer's moves outside the element; a failed capture must never break the gesture. */
function capture(e: React.PointerEvent<HTMLElement>) {
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch {
    /* pointer already gone */
  }
}

function clampPos(p: { x: number; y: number }, size: { w: number; h: number }, vw: number, vh: number) {
  return {
    x: Math.min(Math.max(MARGIN, p.x), Math.max(MARGIN, vw - size.w - MARGIN)),
    y: Math.min(Math.max(MARGIN, p.y), Math.max(MARGIN, vh - size.h - MARGIN)),
  }
}

interface Props {
  /** Object URL of the receipt photo. */
  src: string
  /** Turn the photo a quarter turn clockwise and read it again. Asked to confirm with a second tap. */
  onRotate?: () => void
}

/**
 * The receipt photo, floating above the page so it can be compared with the
 * parsed lines while scrolling them. Drag by the title bar, pinch / wheel /
 * double-tap to zoom, one finger to pan, shrink to a small bubble when in the way.
 */
export function ReceiptImagePeek({ src, onRotate }: Props) {
  const [mode, setModeState] = useState<Mode>(loadMode)
  const [lastOpenMode, setLastOpenMode] = useState<Exclude<Mode, 'mini'>>(() => {
    const m = loadMode()
    return m === 'large' ? 'large' : 'small'
  })
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight })
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [view, setView] = useState<View>(IDENTITY)
  const viewRef = useRef<View>(IDENTITY)

  // Turning re-reads the receipt and replaces the lines, so it takes a second tap within 3 s.
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(t)
  }, [armed])

  const viewportRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)

  const size = sizeFor(mode, vp.w, vp.h)
  const place = clampPos(pos ?? { x: vp.w - size.w - MARGIN, y: TOP_DEFAULT }, size, vp.w, vp.h)

  const applyView = useCallback((v: View) => {
    viewRef.current = v
    setView(v)
  }, [])

  function setMode(next: Mode) {
    setModeState(next)
    if (next !== 'mini') setLastOpenMode(next)
    saveMode(next)
    applyView(IDENTITY)
  }

  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    applyView(IDENTITY)
  }, [src, applyView])

  const getBox = useCallback((): Box | null => {
    const c = viewportRef.current
    const img = imgRef.current
    if (!c || !img || !img.offsetWidth) return null
    return { cw: c.clientWidth, ch: c.clientHeight, iw: img.offsetWidth, ih: img.offsetHeight }
  }, [])

  // Wheel needs a non-passive listener to stop the page scrolling underneath.
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const box = getBox()
      if (!box) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const cur = viewRef.current
      applyView(zoomAt(cur, cur.scale * Math.exp(-e.deltaY * 0.002), e.clientX - r.left, e.clientY - r.top, box))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [mode, getBox, applyView])

  // ── Dragging the window ──
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null)

  function onDragDown(e: React.PointerEvent<HTMLElement>) {
    if (mode !== 'mini' && (e.target as HTMLElement).closest('button')) return
    capture(e)
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: place.x, oy: place.y, moved: false }
  }
  function onDragMove(e: React.PointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (Math.abs(dx) > TAP_SLOP || Math.abs(dy) > TAP_SLOP) d.moved = true
    if (d.moved) setPos(clampPos({ x: d.ox + dx, y: d.oy + dy }, size, vp.w, vp.h))
  }
  function onDragUp(e: React.PointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (mode === 'mini' && !d.moved) setMode(lastOpenMode)
  }

  // ── Zoom / pan inside the window ──
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; mid: { x: number; y: number } } | null>(null)
  const tap = useRef<{ x: number; y: number; t: number; moved: boolean } | null>(null)
  const lastTap = useRef<{ x: number; y: number; t: number } | null>(null)

  function local(e: React.PointerEvent<HTMLElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  function onViewDown(e: React.PointerEvent<HTMLDivElement>) {
    capture(e)
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { dist: distance(a, b), mid: midpoint(a, b) }
      tap.current = null
    } else {
      tap.current = { x: p.x, y: p.y, t: Date.now(), moved: false }
    }
  }

  function onViewMove(e: React.PointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    const box = getBox()
    if (!box) return

    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const dist = distance(a, b)
      const mid = midpoint(a, b)
      if (pinch.current.dist > 0) {
        const cur = viewRef.current
        let next = zoomAt(cur, cur.scale * (dist / pinch.current.dist), mid.x, mid.y, box)
        next = panBy(next, mid.x - pinch.current.mid.x, mid.y - pinch.current.mid.y, box)
        applyView(next)
      }
      pinch.current = { dist, mid }
      return
    }

    if (tap.current && Math.hypot(p.x - tap.current.x, p.y - tap.current.y) > TAP_SLOP) {
      tap.current.moved = true
    }
    applyView(panBy(viewRef.current, p.x - prev.x, p.y - prev.y, box))
  }

  function onViewUp(e: React.PointerEvent<HTMLDivElement>) {
    const wasPinch = pointers.current.size >= 2
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    const t = tap.current
    tap.current = null
    if (wasPinch || !t || t.moved) {
      lastTap.current = null
      return
    }
    const now = Date.now()
    const last = lastTap.current
    if (last && now - last.t < DOUBLE_TAP_MS && Math.hypot(t.x - last.x, t.y - last.y) < 30) {
      lastTap.current = null
      const box = getBox()
      if (box) applyView(toggleZoom(viewRef.current, t.x, t.y, box))
    } else {
      lastTap.current = { x: t.x, y: t.y, t: now }
    }
  }

  function zoomButton(factor: number) {
    const box = getBox()
    const c = viewportRef.current
    if (!box || !c) return
    const cur = viewRef.current
    applyView(zoomAt(cur, cur.scale * factor, c.clientWidth / 2, c.clientHeight / 2, box))
  }

  const btn =
    'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-nourish-text-dim active:bg-nourish-surface-highest focus:outline-none focus-visible:ring-2 focus-visible:ring-nourish-primary disabled:opacity-30'

  // Portalled to <body>: a parent's `space-y-*` margin or transform must not move a fixed window.
  if (mode === 'mini') {
    return createPortal(
      <div
        role="button"
        tabIndex={0}
        aria-label="Mostrar foto do talão"
        onPointerDown={onDragDown}
        onPointerMove={onDragMove}
        onPointerUp={onDragUp}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') setMode(lastOpenMode)
        }}
        className="fixed z-[45] h-[52px] w-[52px] touch-none select-none overflow-hidden rounded-full border-2 border-nourish-primary bg-nourish-surface shadow-lg shadow-black/50"
        style={{ left: place.x, top: place.y }}
      >
        <img src={src} alt="" draggable={false} className="h-full w-full object-cover object-top" />
      </div>,
      document.body
    )
  }

  return createPortal(
    <div
      className="fixed z-[45] flex flex-col overflow-hidden rounded-2xl border border-nourish-border bg-nourish-surface shadow-xl shadow-black/60"
      style={{ left: place.x, top: place.y, width: size.w, height: size.h }}
      role="group"
      aria-label="Foto do talão"
    >
      <div
        onPointerDown={onDragDown}
        onPointerMove={onDragMove}
        onPointerUp={onDragUp}
        onPointerCancel={() => (drag.current = null)}
        className="flex h-10 shrink-0 cursor-grab touch-none select-none items-center gap-0.5 border-b border-nourish-border bg-nourish-surface-high pl-3 pr-1 active:cursor-grabbing"
      >
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-nourish-text-dim">
          {armed ? 'Ler de novo?' : `Talão${view.scale > 1.02 ? ` · ${view.scale.toFixed(1)}×` : ''}`}
        </span>
        {/* Zoom buttons only fit the large window; the small one is pinch / wheel / double-tap. */}
        {mode === 'large' && (
          <>
        <button
          type="button"
          className={btn}
          aria-label="Afastar"
          onClick={() => zoomButton(1 / 1.6)}
          disabled={view.scale <= 1.001}
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M4 10h12" />
          </svg>
        </button>
        <button
          type="button"
          className={btn}
          aria-label="Aproximar"
          onClick={() => zoomButton(1.6)}
          disabled={view.scale >= MAX_SCALE - 0.001}
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M4 10h12M10 4v12" />
          </svg>
        </button>
          </>
        )}
        {onRotate && (
          <button
            type="button"
            className={`${btn} ${armed ? 'bg-nourish-primary/20 !text-nourish-primary' : ''}`}
            aria-label={armed ? 'Confirmar: rodar a foto 90° e ler outra vez' : 'Rodar a foto 90° e ler outra vez'}
            onClick={() => {
              if (!armed) return setArmed(true)
              setArmed(false)
              onRotate()
            }}
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 10a6 6 0 1 1-2-4.5M16 3v4h-4" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={btn}
          aria-label={mode === 'large' ? 'Reduzir janela' : 'Aumentar janela'}
          onClick={() => setMode(mode === 'large' ? 'small' : 'large')}
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {mode === 'large' ? (
              <path d="M8 3v5H3M12 17v-5h5" />
            ) : (
              <path d="M12 3h5v5M8 17H3v-5" />
            )}
          </svg>
        </button>
        <button type="button" className={btn} aria-label="Minimizar foto do talão" onClick={() => setMode('mini')}>
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M5 14h10" />
          </svg>
        </button>
      </div>

      <div
        ref={viewportRef}
        onPointerDown={onViewDown}
        onPointerMove={onViewMove}
        onPointerUp={onViewUp}
        onPointerCancel={onViewUp}
        className="relative min-h-0 flex-1 touch-none select-none overflow-hidden bg-black"
      >
        <img
          ref={imgRef}
          src={src}
          alt="Foto do talão"
          draggable={false}
          onLoad={() => {
            const box = getBox()
            if (box) applyView(clampView(viewRef.current, box))
          }}
          className="absolute left-0 top-0 block w-full max-w-none"
          style={{
            height: 'auto',
            transformOrigin: '0 0',
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            willChange: 'transform',
          }}
        />
      </div>
    </div>,
    document.body
  )
}
