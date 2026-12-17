'use client'

// Le lancement : un mur incliné des couvertures de la bibliothèque défile derrière le nom de l'application, pendant
// que les fichiers sont comparés à l'index. L'application se monte ensuite sous l'écran, qui ne se lève qu'une fois
// ses couvertures visibles chargées : rien n'apparaît vide.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { MangaItem, SyncStep, SyncSummary } from '../../shared/types'
import { useImagesSettled } from '@/components/loader'
import { call, useEvent } from '@/lib/api'
import { coverSrc, thumbSrc } from '@/lib/format'
import { t, tn } from '../../shared/i18n'

/** Durée minimale : le temps que le mur apparaisse et que le nom s'écrive. */
const SPLASH_MIN_MS = 2600
/** Après la vérification, attente maximale des couvertures de la première page. */
const IMAGES_MAX_MS = 4000
/** Durée de la sortie, en accord avec .splash-leave */
const LEAVE_MS = 700
const COLUMNS = 7
const PER_COLUMN = 6

type Phase = 'sync' | 'images' | 'leaving'

function useReducedMotion(): boolean {
  const [reduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  return reduced
}

/**
 * Les couvertures du mur : l'historique d'abord (ce que la page d'accueil montrera), puis la bibliothèque locale.
 * null tant que la liste n'est pas lue.
 */
function useWallCovers(ready: boolean): string[] | null {
  const [covers, setCovers] = useState<string[] | null>(null)
  useEffect(() => {
    if (!ready) return
    let alive = true
    Promise.all([call('history.list').catch(() => []), call('local.list').catch(() => [])]).then(([history, local]) => {
      if (!alive) return
      const seen = new Set<string>()
      const list: string[] = []
      for (const manga of [...history.map((h) => h.manga), ...local] as MangaItem[]) {
        const src = coverSrc(manga)
        if (!src || seen.has(manga.id)) continue
        seen.add(manga.id)
        list.push(src)
        if (list.length >= COLUMNS * PER_COLUMN) break
      }
      setCovers(list)
    })
    return () => {
      alive = false
    }
  }, [ready])
  return covers
}

/** Une planche dessinée : des cases et une bulle, pour une bibliothèque vide ou trop petite pour remplir le mur. */
const LAYOUTS = [
  ['1 / 1 / 2 / 3', '2 / 1 / 4 / 2', '2 / 2 / 3 / 3', '3 / 2 / 4 / 3'],
  ['1 / 1 / 3 / 2', '1 / 2 / 2 / 3', '2 / 2 / 3 / 3', '3 / 1 / 4 / 3'],
  ['1 / 1 / 2 / 2', '1 / 2 / 2 / 3', '2 / 1 / 4 / 3'],
  ['1 / 1 / 2 / 3', '2 / 1 / 3 / 3', '3 / 1 / 4 / 2', '3 / 2 / 4 / 3'],
]

function DrawnPage({ variant }: { variant: number }) {
  const layout = LAYOUTS[variant % LAYOUTS.length]
  return (
    <div className="splash-tile splash-drawn">
      {layout.map((area, i) => (
        <span key={i} className="splash-panel" style={{ gridArea: area, '--tone': `${14 + ((variant + i) % 4) * 9}%` } as React.CSSProperties}>
          {i === (variant % layout.length) && <span className="splash-bubble" />}
        </span>
      ))}
    </div>
  )
}

function WallCover({ src }: { src: string | null }) {
  const [loaded, setLoaded] = useState(false)
  return (
    <div className="splash-tile">
      {src && (
        <img
          src={thumbSrc(src, 120)}
          alt=""
          draggable={false}
          decoding="async"
          onLoad={() => setLoaded(true)}
          className={`size-full object-cover transition-opacity duration-700 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  )
}

/** Les colonnes défilent en sens contraires ; chacune est doublée pour boucler sans saut. */
function Wall({ covers, still }: { covers: string[] | null; still: boolean }) {
  // Peu de couvertures : elles s'espacent entre des planches dessinées plutôt que de se répéter côte à côte
  const columns = useMemo(() => {
    const list = covers ?? []
    const slots = COLUMNS * PER_COLUMN
    const shown = list.length >= slots / 3 ? slots : list.length
    const step = shown ? slots / shown : 0
    const at = new Map<number, string>()
    for (let n = 0; n < shown; n++) at.set(Math.floor(n * step + (n % 2) * (step / 2)) % slots, list[n % list.length])
    return Array.from({ length: COLUMNS }, (_, c) =>
      Array.from({ length: PER_COLUMN }, (_, i) => {
        const slot = i * COLUMNS + c
        return { src: list.length >= slots / 3 ? list[(c * PER_COLUMN + i) % list.length] : (at.get(slot) ?? null), slot }
      }),
    )
  }, [covers])
  return (
    <div aria-hidden className="splash-wall">
      <div className="splash-plane">
        {columns.map((column, c) => (
          <div key={c} className={`splash-column ${still ? '' : c % 2 ? 'down' : 'up'}`} style={{ '--speed': `${46 + (c % 3) * 9}s` } as React.CSSProperties}>
            {/* Avant la liste, rien : le mur n'apparaît pas d'abord dessiné puis recouvert */}
            {covers &&
              [...column, ...column].map(({ src, slot }, i) => (src ? <WallCover key={i} src={src} /> : <DrawnPage key={i} variant={slot * 7 + c} />))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function Splash({ ready, app, onSynced, onDone }: {
  /** Réglages et langue lus : la vérification peut commencer */
  ready: boolean
  /** L'application montée sous l'écran, dont on attend les images */
  app: RefObject<HTMLDivElement | null>
  onSynced: () => void
  onDone: () => void
}) {
  const reduced = useReducedMotion()
  const covers = useWallCovers(ready)
  const [phase, setPhase] = useState<Phase>('sync')
  const [minElapsed, setMinElapsed] = useState(false)
  const [imagesTimedOut, setImagesTimedOut] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [current, setCurrent] = useState<string | null>(null)
  const [summary, setSummary] = useState<SyncSummary | null>(null)
  const callbacks = useRef({ onSynced, onDone })
  callbacks.current = { onSynced, onDone }

  useEvent('sync', (step: SyncStep) => {
    setProgress({ done: step.done, total: step.total })
    if (step.title) setCurrent(step.title)
  })

  useEffect(() => {
    const timer = setTimeout(() => setMinElapsed(true), reduced ? 0 : SPLASH_MIN_MS)
    return () => clearTimeout(timer)
  }, [reduced])

  useEffect(() => {
    if (!ready) return
    let alive = true
    const synced = (result: SyncSummary | null) => {
      if (!alive) return
      setSummary(result)
      setPhase((p) => (p === 'sync' ? 'images' : p))
    }
    call('library.sync').then(synced, () => synced(null))
    return () => {
      alive = false
    }
  }, [ready])

  // Vérification faite : l'application se monte sous l'écran et charge ses couvertures
  useEffect(() => {
    if (phase !== 'images') return
    callbacks.current.onSynced()
    const timer = setTimeout(() => setImagesTimedOut(true), IMAGES_MAX_MS)
    return () => clearTimeout(timer)
  }, [phase])

  const settled = useImagesSettled(app, phase === 'images')
  // Des manga introuvables : le temps de lire le message
  const hold = summary?.missing.length ? 1600 : 0
  useEffect(() => {
    if (phase !== 'images' || !minElapsed || !(settled || imagesTimedOut)) return
    const timer = setTimeout(() => setPhase('leaving'), hold)
    return () => clearTimeout(timer)
  }, [phase, minElapsed, settled, imagesTimedOut, hold])

  useEffect(() => {
    if (phase !== 'leaving') return
    const timer = setTimeout(() => callbacks.current.onDone(), reduced ? 0 : LEAVE_MS)
    return () => clearTimeout(timer)
  }, [phase, reduced])

  const skip = () => {
    callbacks.current.onSynced()
    setPhase('leaving')
  }

  const syncPart = progress.total ? progress.done / progress.total : 0
  const percent = phase === 'sync' ? 6 + syncPart * 74 : phase === 'images' ? (settled ? 100 : 88) : 100
  const status =
    phase === 'sync'
      ? progress.total
        ? tn(progress.total, 'Checking {n} manga…', 'Checking {n} manga…|plural')
        : t('Loading the library…')
      : summary?.missing.length
        ? tn(summary.missing.length, '{n} manga not found', '{n} manga not found|plural')
        : summary?.changed
          ? tn(summary.changed, '{n} manga updated', '{n} manga updated|plural')
          : phase === 'images' && !settled
            ? t('Preparing your covers…')
            : t('Library up to date')
  // Premier lancement : rien à vérifier ni à montrer, on souhaite la bienvenue
  const welcome = covers?.length === 0 && phase !== 'sync' && !summary?.missing.length
  const name = 'Bunyomi'

  return (
    <div role="status" className={`splash fixed inset-0 z-[70] overflow-hidden bg-frame ${phase === 'leaving' ? 'splash-leave' : ''}`}>
      <Wall covers={covers} still={reduced} />
      <div aria-hidden className="splash-aurora" />
      <div aria-hidden className="splash-veil" />

      <div className="splash-center relative flex h-full flex-col items-center justify-center px-6 text-center">
        <div className="splash-icon relative">
          <span className="splash-ring" />
          <span className="splash-ring late" />
          <img src="/icon.svg" alt="" className="relative size-24 drop-shadow-2xl" draggable={false} />
        </div>
        <h1 className="mt-7 flex text-5xl font-extrabold tracking-tight" aria-label={name}>
          {[...name].map((letter, i) => (
            <span key={i} className="splash-letter" style={{ '--i': i } as React.CSSProperties}>
              {letter}
            </span>
          ))}
        </h1>
        <div className="splash-sub mt-10 flex w-64 flex-col items-center gap-3">
          <div className="h-1 w-full overflow-hidden rounded-full bg-ink/10">
            <div className="splash-bar h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} />
          </div>
          <p key={welcome ? 'welcome' : status} className="animate-fade text-sm font-semibold">
            {welcome ? t('Welcome! Your library starts here.') : status}
          </p>
          <p className="h-4 max-w-full truncate text-xs text-muted">
            {phase === 'sync' ? current : summary?.missing.length ? summary.missing.map((m) => m.title).join(' · ') : ''}
          </p>
        </div>
      </div>

      {phase !== 'leaving' && (
        <button
          type="button"
          onClick={skip}
          className="splash-skip absolute bottom-8 left-1/2 -translate-x-1/2 rounded-full px-4 py-2 text-xs font-bold text-muted transition hover:bg-ink/5 hover:text-ink"
        >
          {t('Continue without waiting')}
        </button>
      )}
    </div>
  )
}
