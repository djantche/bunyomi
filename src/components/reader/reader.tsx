'use client'

// Le lecteur est une vue posée par-dessus l'application, hors de l'historique : une fois fermé,
// seul un nouveau « Lire » le rouvre.
import { kindOf } from '../../../shared/space'
import { NovelReader } from './novel-reader'
import { useEffect, useRef, useState } from 'react'
import type { AppError, ColorFilter, Details, ReaderMode, ReaderPage, TapAction } from '../../../shared/types'
import { Icon } from '@/components/icons'
import { Loupe, type Lens } from '@/components/reader/loupe'
import { PageImage, preload, releaseCropped } from '@/components/reader/page-image'
import { TranslationLayer } from '@/components/reader/translation'
import { usePageTranslations } from '@/components/reader/use-translation'
import { GlossaryDialog, KeyDialog, languageLabel } from '@/components/translator'
import { ChapterList, Drawer, GoToPage, MODES, ReaderOptions, SCALES, ShortcutsHelp, Thumb, Thumbnails } from '@/components/reader/panels'
import { useAction, useSettings, useToast } from '@/components/shell'
import { Button, ErrorView, IconButton, Menu, Select, Slider, Spinner } from '@/components/ui'
import { call, toAppError, useEvent, useQuery } from '@/lib/api'
import { chapterTitle, localize } from '@/lib/format'
import { isWide, measure } from '@/lib/page-shape'
import { spreadsOf } from '@/lib/spreads'
import { getLocale, t, tx } from '../../../shared/i18n'

export interface ReaderTarget {
  manga: string
  chapter: string
  page?: number
  incognito?: boolean
}

type Start = Required<ReaderTarget> & { onClose: () => void }

export function ReaderView({ target, onClose }: { target: ReaderTarget; onClose: () => void }) {
  return <ReaderLoader key={target.manga} page={0} incognito={false} {...target} onClose={onClose} />
}

function ReaderLoader(props: Start) {
  const details = useQuery(() => call('manga.details', props.manga), [props.manga])
  if (details.error) {
    return (
      <div className="h-full overflow-auto bg-frame">
        <ErrorView error={details.error} onRetry={details.reload} />
        <Button className="mx-auto flex" onClick={props.onClose}>
          {t('Close')}
        </Button>
      </div>
    )
  }
  if (!details.data) {
    return (
      <div className="flex h-full items-center justify-center bg-frame">
        <Spinner />
      </div>
    )
  }
  // Un roman se lit dans son propre lecteur : du texte, pas des pages d'images
  if (kindOf(details.data.manga, NO_SOURCES) === 'novel') return <NovelReader {...props} details={details.data} />
  return <Reader {...props} details={details.data} />
}

const NO_SOURCES: ReadonlySet<string> = new Set()

const NO_FILTER: ColorFilter = { brightness: 0, contrast: 0, inverted: false, grayscale: false, book: false }

const BACKGROUNDS = {
  default: 'bg-frame text-ink',
  white: 'bg-white text-black',
  gray: 'bg-neutral-700 text-white',
  black: 'bg-black text-white',
}

const cssFilter = (f: ColorFilter) =>
  `brightness(${1 + f.brightness}) contrast(${1 + f.contrast}) invert(${f.inverted ? 1 : 0}) grayscale(${f.grayscale ? 1 : 0}) sepia(${f.book ? 0.45 : 0})`

const cycle = <T,>(list: readonly T[], current: T, delta = 1) => list[(list.indexOf(current) + delta + list.length) % list.length]

function Reader({ manga: id, chapter: firstChapter, page: firstPage, incognito, onClose, details }: Start & { details: Details }) {
  const run = useAction()
  const toast = useToast()
  const { settings, update } = useSettings()
  const { manga } = details

  const [chapterId, setChapterId] = useState(firstChapter)
  const chapter = manga.chapters?.find((c) => c.id === chapterId)
  const branch = (manga.chapters ?? []).filter((c) => (c.branch ?? null) === (chapter?.branch ?? null))
  const chapterIndex = branch.findIndex((c) => c.id === chapterId)

  const [pages, setPages] = useState<ReaderPage[] | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState(firstPage)
  /** Page à rejoindre à l'ouverture d'un chapitre ; -1 pour la dernière */
  const target = useRef(firstPage)

  const [mode, setModeState] = useState<ReaderMode | null>(details.prefs.readerMode ?? null)
  const effectiveMode = mode ?? settings.readerMode
  const webtoon = effectiveMode === 'webtoon'
  const reversed = effectiveMode === 'reversed'

  const [filterForManga, setFilterForManga] = useState(!!details.prefs.colorFilter)
  const [mangaFilter, setMangaFilter] = useState(details.prefs.colorFilter ?? NO_FILTER)
  const filter = filterForManga ? mangaFilter : settings.colorFilter

  const [controls, setControls] = useState(true)
  const [panel, setPanel] = useState<'chapters' | 'options' | null>(null)
  const [overlay, setOverlay] = useState<'thumbs' | 'goto' | 'help' | null>(null)
  const [rotation, setRotation] = useState(0)
  const [loupe, setLoupe] = useState(false)
  const [lens, setLens] = useState<Lens | null>(null)
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(1)
  const [direction, setDirection] = useState(1)
  const [fullscreen, setFullscreen] = useState(settings.fullscreen)
  const [autoScroll, setAutoScroll] = useState(false)
  const [speed, setSpeed] = useState(4)
  const [bookmarks, setBookmarks] = useState(() => new Set(details.bookmarks.map((b) => `${b.chapterId}:${b.page}`)))
  const [announce, setAnnounce] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const [seen, setSeen] = useState<Set<number>>(new Set())
  const [clock, setClock] = useState('')

  const viewport = useRef<HTMLDivElement>(null)
  const images = useRef<(HTMLDivElement | null)[]>([])
  const restoring = useRef(false)

  const double = settings.doublePage && !webtoon && effectiveMode !== 'vertical'
  const smart = double && settings.wideAlone
  const wide = new Set(smart ? pages?.flatMap((p, i) => (isWide(p.src) ? [i] : [])) : [])
  const spreads = spreadsOf(pages?.length ?? 0, double, settings.singleCover, wide)
  const spreadIndex = Math.max(0, spreads.findIndex((s) => s.includes(page)))
  const spread = spreads[spreadIndex] ?? []
  // Tant que la forme des pages voisines est inconnue, rien ne dit lesquelles vont ensemble
  const settled = !smart || !pages || pages.slice(Math.max(0, page - 1), page + 2).every((p) => isWide(p.src) !== undefined)
  const lastVisible = webtoon || !settled ? page : (spread.at(-1) ?? page)

  // ---- Traduction ----
  const [translating, setTranslating] = useState(!!details.prefs.translate)
  const [showOriginal, setShowOriginal] = useState(false)
  const [translateDialog, setTranslateDialog] = useState<'key' | 'glossary' | null>(null)
  const shown = webtoon ? [page] : settled ? spread : [page]
  const wanted = pages
    ? [...shown, ...Array.from({ length: settings.translateAhead }, (_, i) => lastVisible + 1 + i)].filter((i) => i < pages.length)
    : []
  const translated = usePageTranslations({ mangaId: id, chapterId, pages, enabled: translating, wanted })
  const setTranslation = async (on: boolean) => {
    if (on && !(await call('translate.state')).configured) return setTranslateDialog('key')
    setTranslating(on)
    setShowOriginal(false)
    run(() => call('manga.setPrefs', id, { translate: on }))
  }
  const translationLayer = (index: number) =>
    translating && translated.translations[index]
      ? (image: HTMLImageElement, src: string) => (
          <TranslationLayer image={image} src={src} translation={translated.translations[index]} original={showOriginal} />
        )
      : undefined
  const translateError = shown.map((i) => translated.errors[i]).find(Boolean)
  const translateBusy = translated.busy !== null && shown.includes(translated.busy)
  const [, setMeasured] = useState(0)

  useEffect(() => {
    if (!smart || !pages) return
    for (const p of pages.slice(Math.max(0, page - 4), page + 1 + Math.max(settings.preloadPages, 3))) {
      if (isWide(p.src) === undefined) void measure(p.src).then(() => setMeasured((n) => n + 1))
    }
  }, [pages, page, smart, settings.preloadPages])

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(() => setFrame({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => setLens(null), [page, chapterId, rotation, zoom])

  // ---- Chargement du chapitre ----

  useEffect(() => {
    let alive = true
    setPages(null)
    setError(null)
    setSeen(new Set())
    releaseCropped()
    call('reader.pages', id, chapterId).then(
      (result) => {
        if (!alive) return
        const wanted = target.current < 0 ? result.length - 1 : Math.min(target.current, result.length - 1)
        restoring.current = true
        setPage(Math.max(0, wanted))
        setPages(result)
      },
      (e) => alive && setError(toAppError(e)),
    )
    return () => {
      alive = false
    }
  }, [chapterId, attempt])

  useEffect(() => {
    if (!settings.chapterToast || !chapter) return
    setAnnounce(chapterTitle(chapter))
    const timer = setTimeout(() => setAnnounce(null), 1800)
    return () => clearTimeout(timer)
  }, [chapterId])

  // Détection d'un webtoon à la forme de ses pages, tant que rien n'a été choisi pour ce manga
  useEffect(() => {
    if (!pages?.length || mode || !settings.autoDetectWebtoon) return
    const image = new Image()
    image.onload = () => {
      if (image.naturalHeight / image.naturalWidth > 2.2) setModeState('webtoon')
    }
    image.src = pages[Math.min(2, pages.length - 1)].src
    return () => {
      image.onload = null
    }
  }, [pages])

  useEffect(() => {
    if (!pages) return
    const ahead = pages.slice(lastVisible + 1, lastVisible + 1 + settings.preloadPages)
    if (!webtoon) ahead.forEach((p) => preload(p.src, settings.cropPages))
    else {
      // En défilement, seules les pages proches sont demandées ; les autres gardent une place vide
      setSeen((current) => {
        const next = new Set(current)
        for (let i = Math.max(0, page - 2); i <= Math.min(pages.length - 1, page + settings.preloadPages); i++) next.add(i)
        return next.size === current.size ? current : next
      })
    }
  }, [pages, page, webtoon])

  // ---- Navigation ----

  const openChapter = (next: string, at = 0) => {
    target.current = at
    setChapterId(next)
    setPage(0)
    setPanel(null)
    setOverlay(null)
  }

  const stepChapter = (delta: number, at = 0) => {
    const next = branch[chapterIndex + delta]
    if (next) openChapter(next.id, at)
    else toast(delta > 0 ? t('That was the last chapter.') : t('This is the first chapter.'))
  }

  const goTo = (index: number) => {
    if (!pages) return
    const clamped = Math.min(Math.max(index, 0), pages.length - 1)
    setPage(clamped)
    if (webtoon) images.current[clamped]?.scrollIntoView()
  }

  const turn = (delta: number) => {
    if (!pages) return
    setDirection(delta)
    if (webtoon) {
      const el = viewport.current!
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 4
      if (delta > 0 && atEnd) return stepChapter(1)
      if (delta < 0 && el.scrollTop <= 0) return stepChapter(-1, -1)
      restoring.current = false
      return el.scrollBy({ top: delta * el.clientHeight * 0.85, behavior: 'smooth' })
    }
    const next = spreads[spreadIndex + delta]
    if (!next) return stepChapter(delta, delta > 0 ? 0 : -1)
    setPage(next[0])
    // Ce retour en haut n'est pas un geste du lecteur : la barre ne doit pas réapparaître
    lastTop.current = 0
    viewport.current?.scrollTo(0, 0)
  }

  const tap = (action: TapAction) => {
    if (action === 'menu') {
      setControls((v) => !v)
      return setPanel(null)
    }
    if (action === 'none') return
    // En lecture de droite à gauche, les zones sont en miroir ; le réglage d'inversion s'ajoute
    const flip = reversed !== settings.invertControls
    const forward = (action === 'next') !== flip
    setControls(false)
    turn(forward ? 1 : -1)
  }

  const setMode = (next: ReaderMode) => {
    restoring.current = true
    setModeState(next)
    run(() => call('manga.setPrefs', id, { readerMode: next }))
  }

  const setFilter = (next: ColorFilter) => {
    if (!filterForManga) return update({ colorFilter: next })
    setMangaFilter(next)
    run(() => call('manga.setPrefs', id, { colorFilter: next }))
  }

  const toggleFilterScope = (value: boolean) => {
    setFilterForManga(value)
    if (value) setMangaFilter(settings.colorFilter)
    run(() => call('manga.setPrefs', id, { colorFilter: value ? settings.colorFilter : null }))
  }

  const toggleBookmark = () => {
    const current = pages?.[page]
    if (!current) return
    run(async () => {
      const added = await call('bookmarks.toggle', {
        mangaId: id,
        chapterId,
        page,
        pageId: current.id,
        scroll: 0,
        imageUrl: current.url,
        percent: percent(),
      })
      setBookmarks((set) => {
        const next = new Set(set)
        if (added) next.add(`${chapterId}:${page}`)
        else next.delete(`${chapterId}:${page}`)
        return next
      })
      toast(added ? t('Page bookmarked') : t('Bookmark removed'))
    })
  }

  const savePage = () => {
    const current = pages?.[page]
    if (!current) return
    run(async () => {
      const file = await call('reader.savePage', current.src, `${manga.title} - ${chapter ? chapterTitle(chapter) : ''} - ${page + 1}`)
      if (file) toast(t('Saved: {file}', { file }))
    })
  }

  const toggleFullscreen = () => run(() => call('app.fullscreen', !fullscreen))

  const percent = () =>
    pages?.length && branch.length ? (Math.max(chapterIndex, 0) + (lastVisible + 1) / pages.length) / branch.length : 0

  // ---- Progression et temps de lecture ----

  const progress = useRef<Parameters<typeof call<'reader.progress'>>[1] | null>(null)
  const done = useRef(false)
  useEffect(() => {
    if (!pages) return
    progress.current = {
      mangaId: id,
      chapterId,
      page: lastVisible,
      scroll: 0,
      percent: Math.min(percent(), 1),
      chapters: branch.length,
    }
    // La dernière page atteinte termine le chapitre : les suivis en ligne avancent
    const finished = lastVisible >= pages.length - 1
    done.current = finished
    const timer = setTimeout(() => {
      call('reader.progress', progress.current!, incognito, finished).catch(() => {})
    }, 500)
    return () => clearTimeout(timer)
  }, [pages, lastVisible])

  const activity = useRef({ last: Date.now(), ms: 0, pages: new Set<string>() })
  useEffect(() => {
    activity.current.last = Date.now()
    if (pages) activity.current.pages.add(`${chapterId}:${page}`)
  }, [page, pages])

  useEffect(() => {
    const flush = () => {
      const a = activity.current
      if (!incognito && a.ms > 0) call('reader.time', id, a.ms, a.pages.size).catch(() => {})
      a.ms = 0
      a.pages.clear()
    }
    const timer = setInterval(() => {
      // Une fenêtre cachée ou laissée à l'abandon ne compte pas
      if (document.visibilityState === 'visible' && Date.now() - activity.current.last < 120_000) activity.current.ms += 5000
      if (activity.current.ms >= 30_000) flush()
      setClock(new Date().toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }))
    }, 5000)
    setClock(new Date().toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' }))
    return () => {
      clearInterval(timer)
      flush()
      if (progress.current) call('reader.progress', progress.current, incognito, done.current).catch(() => {})
    }
  }, [])

  // ---- Écran ----

  useEffect(() => {
    if (settings.fullscreen) call('app.fullscreen', true).catch(() => {})
    if (settings.keepScreenOn) call('app.keepAwake', true).catch(() => {})
    return () => {
      call('app.fullscreen', false).catch(() => {})
      call('app.keepAwake', false).catch(() => {})
      releaseCropped()
    }
  }, [])
  useEvent('fullscreen', setFullscreen)

  const turns = useRef(0)
  useEffect(() => {
    if (!settings.einkFlash || !pages || webtoon) return
    if (++turns.current % settings.einkFlashEvery !== 0) return
    setFlash(true)
    const timer = setTimeout(() => setFlash(false), settings.einkFlashMs)
    return () => clearTimeout(timer)
  }, [spread[0], chapterId])

  const latestTurn = useRef(turn)
  latestTurn.current = turn
  useEffect(() => {
    if (!autoScroll || !pages || panel) return
    if (!webtoon) {
      const timer = setTimeout(() => latestTurn.current(1), (13 - speed) * 1000)
      return () => clearTimeout(timer)
    }
    let frame = 0
    let previous = performance.now()
    let rest = 0
    const step = (now: number) => {
      rest += ((now - previous) / 1000) * speed * 28
      previous = now
      const whole = Math.floor(rest)
      rest -= whole
      viewport.current?.scrollBy(0, whole)
      activity.current.last = Date.now()
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [autoScroll, speed, pages, spreadIndex, webtoon, panel])

  // ---- Défilement continu ----

  useEffect(() => {
    if (!webtoon || !pages) return
    requestAnimationFrame(() => images.current[page]?.scrollIntoView())
  }, [webtoon, pages])

  const lastTop = useRef(0)
  const onScroll = () => {
    activity.current.last = Date.now()
    const el = viewport.current
    // La barre du haut disparaît quand on descend et revient dès qu'on remonte
    if (el && !restoring.current) {
      const delta = el.scrollTop - lastTop.current
      if (delta < -4) setControls(true)
      else if (delta > 12 && !panel) setControls(false)
    }
    lastTop.current = el?.scrollTop ?? 0
    if (!webtoon || !el || !pages || restoring.current) return
    const middle = el.scrollTop + el.clientHeight / 2
    let current = 0
    for (let i = 0; i < pages.length; i++) {
      if ((images.current[i]?.offsetTop ?? Infinity) <= middle) current = i
      else break
    }
    // Tout en bas, c'est la dernière page même si elle est trop courte pour atteindre le milieu
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) current = pages.length - 1
    if (current !== page) setPage(current)
  }

  const overscroll = useRef(0)
  const lastWheel = useRef(0)
  const onWheel = (e: React.WheelEvent) => {
    activity.current.last = Date.now()
    restoring.current = false
    if (e.ctrlKey) return setZoom((z) => Math.min(4, Math.max(0.5, z * (e.deltaY < 0 ? 1.1 : 1 / 1.1))))
    if (loupe && lens) {
      // La molette règle la loupe : son grossissement, ou sa taille avec Maj
      const delta = e.deltaY || e.deltaX
      if (e.shiftKey) update({ loupeSize: Math.min(900, Math.max(240, settings.loupeSize - Math.sign(delta) * 60)) })
      else update({ loupeZoom: Math.min(6, Math.max(1.5, settings.loupeZoom - Math.sign(delta) * 0.5)) })
      return
    }
    if (e.deltaY < 0) setControls(true)
    const el = viewport.current
    if (!el || !pages) return
    const down = e.deltaY > 0
    const atEdge = down ? el.scrollTop + el.clientHeight >= el.scrollHeight - 2 : el.scrollTop <= 0
    if (!atEdge || !e.deltaY) return void (overscroll.current = 0)
    const now = Date.now()
    if (webtoon) {
      // Insister au bout du chapitre passe au suivant
      if (now - lastWheel.current > 400) overscroll.current = 0
      lastWheel.current = now
      overscroll.current += e.deltaY
      if (Math.abs(overscroll.current) > 700) {
        overscroll.current = 0
        stepChapter(down ? 1 : -1, down ? 0 : -1)
      }
    } else if (now - lastWheel.current > 220) {
      lastWheel.current = now
      turn(down ? 1 : -1)
    } else {
      lastWheel.current = now
    }
  }

  // ---- Souris et clavier ----

  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    restoring.current = false
    const el = viewport.current!
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (e.clientY < 56) setControls(true)
    if (loupe) setLens(e.target instanceof HTMLImageElement ? { x: e.clientX, y: e.clientY, image: e.target } : null)
    const d = drag.current
    if (!d || !(e.buttons & 1)) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (Math.hypot(dx, dy) > 6) d.moved = true
    if (d.moved) viewport.current!.scrollTo(d.left - dx, d.top - dy)
  }
  const onClick = (e: React.MouseEvent) => {
    if (drag.current?.moved || !pages) return
    if (panel) return setPanel(null)
    const box = viewport.current!.getBoundingClientRect()
    const column = Math.min(2, Math.floor(((e.clientX - box.left) / box.width) * 3))
    const row = Math.min(2, Math.floor(((e.clientY - box.top) / box.height) * 3))
    tap(settings.tapGrid[row * 3 + column])
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  const togglePanel = (name: 'chapters' | 'options') => {
    setOverlay(null)
    setControls(true)
    setPanel((current) => (current === name ? null : name))
  }
  const toggleOverlay = (name: 'thumbs' | 'goto' | 'help') => {
    setPanel(null)
    setOverlay((current) => (current === name ? null : name))
  }
  const toggleLoupe = () => {
    setLoupe((v) => !v)
    setLens(null)
  }
  const rotate = (delta: number) => setRotation((r) => (r + delta + 360) % 360)

  keys.current = (e) => {
    const target = e.target instanceof HTMLElement ? e.target : null
    if (target?.matches('input, textarea') || target?.closest('[data-popover], [role=dialog]')) return
    if (e.altKey) return
    activity.current.last = Date.now()
    restoring.current = false
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() !== 's') return
      e.preventDefault()
      return savePage()
    }
    // Les fenêtres par-dessus le lecteur se ferment avant tout
    if (overlay) {
      if (e.key === 'Escape' || (overlay === 'help' && e.key === '?') || (overlay === 'thumbs' && e.key.toLowerCase() === 't')) {
        e.preventDefault()
        setOverlay(null)
      }
      return
    }
    const horizontal = reversed ? -1 : 1
    const handlers: Record<string, () => void> = {
      ArrowRight: () => turn(webtoon ? 1 : horizontal),
      ArrowLeft: () => turn(webtoon ? -1 : -horizontal),
      ArrowDown: () => (webtoon ? viewport.current?.scrollBy({ top: 120 }) : turn(1)),
      ArrowUp: () => (webtoon ? viewport.current?.scrollBy({ top: -120 }) : turn(-1)),
      PageDown: () => turn(1),
      PageUp: () => turn(-1),
      ' ': () => turn(e.shiftKey ? -1 : 1),
      Home: () => goTo(0),
      End: () => goTo((pages?.length ?? 1) - 1),
      n: () => stepChapter(1),
      p: () => stepChapter(-1),
      ']': () => stepChapter(1),
      '[': () => stepChapter(-1),
      g: () => toggleOverlay('goto'),
      m: () => {
        const next = cycle(MODES.map((m) => m.value), effectiveMode)
        setMode(next)
        toast(`${t('Reading mode')}: ${tx(MODES.find((m) => m.value === next)!.label as string)}`)
      },
      d: () => update({ doublePage: !settings.doublePage }),
      x: () => update({ singleCover: !settings.singleCover }),
      a: () => {
        const next = cycle(SCALES.map((s) => s.value), settings.scaleMode)
        update({ scaleMode: next })
        toast(`${t('Fit')}: ${tx(SCALES.find((s) => s.value === next)!.label as string)}`)
      },
      r: () => rotate(e.shiftKey ? -90 : 90),
      l: toggleLoupe,
      f: toggleFullscreen,
      F11: toggleFullscreen,
      c: () => togglePanel('chapters'),
      o: () => togglePanel('options'),
      t: () => toggleOverlay('thumbs'),
      h: () => setControls((v) => !v),
      '?': () => toggleOverlay('help'),
      F1: () => toggleOverlay('help'),
      b: toggleBookmark,
      y: () => void setTranslation(!translating),
      u: () => translating && setShowOriginal((v) => !v),
      s: () => setAutoScroll((v) => !v),
      i: () => update({ infoBar: !settings.infoBar }),
      '+': () => setZoom((z) => Math.min(4, z * 1.2)),
      '=': () => setZoom((z) => Math.min(4, z * 1.2)),
      '-': () => setZoom((z) => Math.max(0.5, z / 1.2)),
      '0': () => setZoom(1),
      Escape: () => {
        if (loupe) toggleLoupe()
        else if (panel) setPanel(null)
        else if (fullscreen) toggleFullscreen()
        else onClose()
      },
    }
    const handler = handlers[e.key.length === 1 ? e.key.toLowerCase() : e.key]
    if (!handler) return
    e.preventDefault()
    handler()
  }
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  // ---- Affichage ----

  const bookmarked = bookmarks.has(`${chapterId}:${page}`)
  const scale = settings.scaleMode
  const sideways = !webtoon && (rotation === 90 || rotation === 270)
  // Pivotée d'un quart de tour, la page occupe un cadre aux dimensions échangées
  const turned: React.CSSProperties = sideways
    ? { position: 'absolute', left: '50%', top: '50%', width: frame.height, height: frame.width, translate: '-50% -50%', rotate: `${rotation}deg` }
    : { height: '100%', position: 'relative', rotate: rotation ? `${rotation}deg` : undefined }
  const sized: React.CSSProperties =
    scale === 'fit-width'
      ? { width: `${zoom * 100}%`, minHeight: '100%' }
      : scale === 'original'
        ? { zoom, minWidth: '100%', minHeight: '100%' }
        : { width: scale === 'fit-height' ? 'max-content' : `${zoom * 100}%`, height: `${zoom * 100}%`, minWidth: '100%' }
  const imageClass =
    scale === 'fit-width'
      ? 'h-auto w-full min-w-0'
      : scale === 'original'
        ? 'max-w-none'
        : scale === 'fit-height'
          ? 'h-full w-auto max-w-none'
          : 'h-full min-w-0 object-contain w-full'
  const glass = 'pointer-events-auto rounded-2xl border border-white/10 bg-neutral-900/80 text-white shadow-float backdrop-blur-xl'
  const bar = 'text-white/75 hover:bg-white/10 hover:text-white'
  const barActive = '!bg-white/15 !text-white'
  const readUntil = chapterIndex

  return (
    <div className={`relative h-full overflow-hidden ${BACKGROUNDS[settings.readerBackground]}`}>
      <div
        ref={viewport}
        onScroll={onScroll}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setLens(null)}
        onClick={onClick}
        className={`relative w-full overflow-auto ${settings.pinReaderBar ? 'mt-[74px] h-[calc(100%-74px)]' : 'h-full'} ${loupe ? 'cursor-none' : ''}`}
        style={{ filter: cssFilter(filter) }}
      >
        {error ? (
          <div className="flex min-h-full items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <ErrorView error={error} onRetry={() => setAttempt((n) => n + 1)} />
          </div>
        ) : !pages || !settled ? (
          <div className="flex h-full items-center justify-center">
            <Spinner />
          </div>
        ) : pages.length === 0 ? (
          <p className="flex h-full items-center justify-center font-semibold">{t('This chapter has no pages.')}</p>
        ) : webtoon ? (
          <div
            className={`mx-auto flex flex-col items-center ${settings.webtoonGaps ? 'gap-4' : ''}`}
            style={{ width: `${settings.webtoonZoom * zoom}%`, minWidth: `${Math.min(zoom, 1) * 360}px` }}
          >
            {pages.map((p, i) => (
              <div key={`${chapterId}-${i}`} ref={(el) => void (images.current[i] = el)} className="relative w-full">
                {seen.has(i) ? (
                  <PageImage
                    src={p.src}
                    cropping={settings.cropPages && !translating}
                    className="block h-auto w-full"
                    placeholder="min-h-[80vh] w-full"
                    overlay={translationLayer(i)}
                    onLoad={() => {
                      // Les pages au-dessus grandissent en arrivant : on reste sur la page voulue
                      if (restoring.current && i <= page) images.current[page]?.scrollIntoView()
                    }}
                  />
                ) : (
                  <div className="min-h-[80vh]" />
                )}
                {settings.pageNumbers && <span className="absolute right-2 bottom-2 rounded-full bg-black/60 px-2 text-xs font-bold text-white">{i + 1}</span>}
              </div>
            ))}
            <div className="flex w-full flex-col items-center gap-3 py-16" onClick={(e) => e.stopPropagation()}>
              <p className="font-bold">{t('End of chapter')}</p>
              {branch[chapterIndex + 1] && (
                <Button variant="primary" icon="skipForward" onClick={() => stepChapter(1)}>
                  {t('Next chapter')}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div style={turned}>
            <div
              key={settings.pageAnimation ? `${chapterId}-${spread[0]}` : 'static'}
              className={`relative mx-auto flex items-center justify-center ${reversed ? 'flex-row-reverse' : ''}`}
              style={{
                ...(sideways ? { width: '100%', height: '100%' } : sized),
                animation: settings.pageAnimation ? `${effectiveMode === 'vertical' ? 'slide-y' : 'slide-x'} 0.2s ease-out` : undefined,
                ['--from' as string]: `${direction * (reversed ? -28 : 28)}px`,
              }}
            >
              {spread.map((i, position) => {
                const pair = spread.length > 1
                // En page entière, chaque page d'une paire a d'emblée sa moitié : celle qui charge encore
                // ne pousse pas l'autre sur le côté
                const halves = pair && (sideways || scale === 'fit-center')
                const page = (
                  <PageImage
                    key={`${chapterId}-${i}`}
                    src={pages[i].src}
                    cropping={settings.cropPages && !translating}
                    className={halves ? 'h-full max-w-full min-w-0 object-contain' : sideways ? 'h-full w-full min-w-0 object-contain' : imageClass}
                    placeholder={pair && !halves ? 'h-full min-h-[60vh] w-1/2 shrink-0' : 'h-full min-h-[60vh] w-full'}
                    overlay={translationLayer(i)}
                  />
                )
                if (!halves) return page
                // Les deux pages se rejoignent à la reliure
                const left = (position === 0) !== reversed
                return (
                  <div key={`${chapterId}-${i}`} className={`relative flex h-full min-w-0 flex-1 basis-0 items-center ${left ? 'justify-end' : 'justify-start'}`}>
                    {page}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {loupe && lens && (
        <Loupe lens={lens} size={settings.loupeSize} zoom={settings.loupeZoom} rotation={webtoon ? 0 : rotation} filter={cssFilter(filter)} />
      )}

      {flash && <div className="pointer-events-none absolute inset-0 z-20" style={{ background: settings.einkFlashColor }} />}

      {translating && pages && pages.length > 0 && (controls || translateBusy || translateError) && (
        <div className={`animate-fade pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 justify-center ${controls || settings.pinReaderBar ? 'top-[84px]' : 'top-3'}`}>
          <div className={`${glass} flex max-w-[min(92vw,640px)] items-center gap-1 py-1 pr-1 pl-3 text-xs font-bold`}>
            {translateBusy ? (
              <span className="flex items-center gap-2 py-1.5">
                <span className="size-3.5 animate-spin rounded-full border-2 border-white/20 border-t-white" />
                {t('Translating the page…')}
              </span>
            ) : translateError ? (
              <span className="flex min-w-0 items-center gap-2 py-1.5 text-amber-300">
                <Icon name="warning" size={14} className="shrink-0" />
                <span className="min-w-0 truncate" title={translateError}>
                  {translateError}
                </span>
              </span>
            ) : (
              <span className="flex items-center gap-2 py-1.5">
                <Icon name="translate" size={14} />
                {showOriginal ? t('Original') : languageLabel(translated.translations[page]?.language ?? (settings.translateLanguage || getLocale()))}
              </span>
            )}
            {translateError && (
              <button type="button" className="rounded-lg px-2 py-1.5 hover:bg-white/10" onClick={translated.retry}>
                {t('Try again')}
              </button>
            )}
            {controls && !translateError && (
              <button type="button" className={`rounded-lg px-2 py-1.5 hover:bg-white/10 ${showOriginal ? 'bg-white/15' : ''}`} onClick={() => setShowOriginal((v) => !v)}>
                {t('Original (U)')}
              </button>
            )}
            {controls && (
              <Menu
                dark
                icon="more"
                label={t('Translation')}
                items={[
                  { label: t('Translate this page again'), icon: 'refresh', onSelect: () => shown.forEach((i) => translated.again(i)) },
                  { label: t('Glossary…'), icon: 'book', onSelect: () => setTranslateDialog('glossary') },
                  { label: t('Stop translating'), icon: 'close', onSelect: () => void setTranslation(false) },
                ]}
              />
            )}
          </div>
        </div>
      )}
      {translateDialog === 'key' && (
        <KeyDialog
          onClose={() => setTranslateDialog(null)}
          onReady={() => {
            setTranslateDialog(null)
            void setTranslation(true)
          }}
        />
      )}
      {translateDialog === 'glossary' && <GlossaryDialog mangaId={id} onClose={() => setTranslateDialog(null)} />}

      {announce && (
        <div className="animate-fade pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-sm font-bold text-white backdrop-blur">
          {announce}
        </div>
      )}

      {(controls || settings.pinReaderBar) && (
        <>
          <header className="animate-fade pointer-events-none absolute inset-x-3 top-3 z-20 flex">
            <div className={`${glass} flex w-full items-center gap-0.5 p-1.5`}>
              <IconButton icon="close" label={t('Close the reader (Esc)')} className={bar} onClick={onClose} />
              <div className="min-w-0 flex-1 px-2 py-0.5">
                <p className="truncate text-sm font-bold">{manga.title}</p>
                <p className="truncate text-xs text-white/60">
                  {chapter && chapterTitle(chapter)}
                  {branch.length > 1 && ` · ${chapterIndex + 1}/${branch.length}`}
                  {incognito && t(' · incognito')}
                </p>
              </div>
              <div className="hidden items-center gap-1 pr-1 md:flex">
                <Select
                  small
                  align="end"
                  label={t('Reading mode (M)')}
                  className="!border-white/10 !bg-white/5 !text-white hover:!bg-white/10"
                  value={effectiveMode}
                  options={localize(MODES)}
                  onChange={setMode}
                />
                {!webtoon && (
                  <Select
                    small
                    align="end"
                    label={t('Fit (A)')}
                    className="!border-white/10 !bg-white/5 !text-white hover:!bg-white/10"
                    value={settings.scaleMode}
                    options={localize(SCALES)}
                    onChange={(scaleMode) => update({ scaleMode })}
                  />
                )}
              </div>
              {!webtoon && effectiveMode !== 'vertical' && (
                <IconButton icon="book" label={t('Double page (D)')} className={`${bar} ${settings.doublePage ? barActive : ''}`} onClick={() => update({ doublePage: !settings.doublePage })} />
              )}
              <span className="mx-1 hidden h-6 w-px bg-white/15 sm:block" />
              <IconButton icon="list" label={t('Chapters (C)')} className={`${bar} ${panel === 'chapters' ? barActive : ''}`} onClick={() => togglePanel('chapters')} />
              <IconButton icon="grid" label={t('Thumbnails (T)')} className={`${bar} hidden sm:inline-flex`} onClick={() => toggleOverlay('thumbs')} />
              <IconButton icon="bookmark" label={t('Bookmark (B)')} filled={bookmarked} className={`${bar} ${bookmarked ? barActive : ''}`} onClick={toggleBookmark} />
              <IconButton
                icon="translate"
                label={translating ? t('Stop translating (Y)') : t('Translate the pages (Y)')}
                className={`${bar} ${translating ? barActive : ''}`}
                onClick={() => void setTranslation(!translating)}
              />
              <IconButton icon="loupe" label={t('Magnifier (L)')} className={`${bar} hidden sm:inline-flex ${loupe ? barActive : ''}`} onClick={toggleLoupe} />
              <IconButton icon={autoScroll ? 'pause' : 'play'} label={t('Auto-scroll (S)')} className={`${bar} hidden sm:inline-flex ${autoScroll ? barActive : ''}`} onClick={() => setAutoScroll(!autoScroll)} />
              <IconButton icon="image" label={t('Save the page (Ctrl+S)')} className={`${bar} hidden lg:inline-flex`} onClick={savePage} />
              <IconButton icon={fullscreen ? 'shrink' : 'expand'} label={t('Full screen (F)')} className={bar} onClick={toggleFullscreen} />
              <IconButton icon="keyboard" label={t('Shortcuts (?)')} className={`${bar} hidden md:inline-flex`} onClick={() => toggleOverlay('help')} />
              <IconButton icon="settings" label={t('Reader settings (O)')} className={`${bar} ${panel === 'options' ? barActive : ''}`} onClick={() => togglePanel('options')} />
            </div>
          </header>
          {pages && pages.length > 0 && !panel && (
            <footer className="animate-fade pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
              <div className={`${glass} flex w-full max-w-3xl items-center gap-1 p-1.5`}>
                <IconButton
                  icon={reversed ? 'skipForward' : 'skipBack'}
                  label={t('Previous chapter (P)')}
                  className={`${bar} ${reversed ? 'order-last' : ''}`}
                  disabled={chapterIndex <= 0}
                  onClick={() => stepChapter(-1)}
                />
                <button
                  type="button"
                  title={t('Go to page (G)')}
                  onClick={() => toggleOverlay('goto')}
                  className="h-8 min-w-14 rounded-lg px-2 text-xs font-bold tabular-nums hover:bg-white/10"
                >
                  {spread.length > 1 ? `${spread[0] + 1}-${spread[1] + 1}` : page + 1}
                  <span className="text-white/50"> / {pages.length}</span>
                </button>
                <Slider
                  label={t('Page')}
                  className="mx-2 min-w-0 flex-1 [&>div:first-child]:bg-white/15"
                  reversed={reversed}
                  min={0}
                  max={pages.length - 1}
                  value={page}
                  format={(v) => `${t('Page')} ${v + 1}`}
                  preview={(v) => (
                    <Thumb key={v} src={pages[v].src} width={90} className="mb-1 h-32 w-[90px] rounded-md bg-black/30 object-cover" />
                  )}
                  onChange={(v) => {
                    restoring.current = false
                    goTo(v)
                  }}
                />
                <IconButton
                  icon={reversed ? 'skipBack' : 'skipForward'}
                  label={t('Next chapter (N)')}
                  className={`${bar} ${reversed ? '-order-1' : ''}`}
                  disabled={chapterIndex >= branch.length - 1}
                  onClick={() => stepChapter(1)}
                />
                {settings.zoomButtons && (
                  <span className="order-last flex items-center border-l border-white/15 pl-1">
                    <IconButton icon="minus" label={t('Zoom out (−)')} className={bar} onClick={() => setZoom((z) => Math.max(0.5, z / 1.2))} />
                    <button type="button" title={t('Normal size (0)')} onClick={() => setZoom(1)} className="w-11 text-center text-xs font-bold tabular-nums hover:text-white">
                      {Math.round(zoom * 100)}%
                    </button>
                    <IconButton icon="plus" label={t('Zoom in (+)')} className={bar} onClick={() => setZoom((z) => Math.min(4, z * 1.2))} />
                  </span>
                )}
              </div>
            </footer>
          )}
        </>
      )}

      {!controls && pages && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center">
          {settings.infoBar ? (
            <p className={`rounded-full px-3 py-1 text-xs font-bold text-white tabular-nums ${settings.infoBarTransparent ? 'bg-black/45' : 'bg-black'}`}>
              {t('Ch.')} {chapterIndex + 1}/{branch.length} · {page + 1}/{pages.length} · {Math.round(percent() * 100)} % · {clock}
            </p>
          ) : (
            settings.pageNumbers && !webtoon && <p className="rounded-full bg-black/45 px-3 py-1 text-xs font-bold text-white">{page + 1}</p>
          )}
        </div>
      )}

      {panel === 'chapters' && (
        <div className="absolute inset-y-0 left-0 z-30 w-full max-w-[384px] pt-16">
          <Drawer title={t('Chapters')} icon="list" side="left" onClose={() => setPanel(null)}>
            <ChapterList chapters={branch} current={chapterId} downloaded={details.downloaded} readUntil={readUntil} onSelect={(next) => openChapter(next)} />
          </Drawer>
        </div>
      )}
      {panel === 'options' && (
        <div className="absolute inset-y-0 right-0 z-30 w-full max-w-[384px] pt-16">
          <Drawer title={t('Reader settings')} icon="settings" side="right" onClose={() => setPanel(null)}>
            <ReaderOptions
              settings={settings}
              update={update}
              mode={effectiveMode}
              setMode={setMode}
              filter={filter}
              setFilter={setFilter}
              filterForManga={filterForManga}
              setFilterForManga={toggleFilterScope}
              autoScroll={autoScroll}
              setAutoScroll={setAutoScroll}
              speed={speed}
              setSpeed={setSpeed}
              rotation={rotation}
              setRotation={setRotation}
              loupe={loupe}
              setLoupe={(value) => {
                setLoupe(value)
                setLens(null)
              }}
            />
          </Drawer>
        </div>
      )}

      {overlay === 'thumbs' && pages && (
        <Thumbnails pages={pages} current={page} reversed={reversed} onSelect={(i) => {
          restoring.current = false
          goTo(i)
          setOverlay(null)
        }} onClose={() => setOverlay(null)} />
      )}
      {overlay === 'goto' && pages && <GoToPage count={pages.length} current={page} onGo={(i) => {
        restoring.current = false
        goTo(i)
      }} onClose={() => setOverlay(null)} />}
      {overlay === 'help' && <ShortcutsHelp onClose={() => setOverlay(null)} />}
      {loupe && !lens && controls && (
        <p className="pointer-events-none absolute top-20 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-xs font-bold text-white">
          <Icon name="loupe" size={14} />{' '}{t('Hover the page · wheel: magnification · Shift + wheel: size · L to close')}
        </p>
      )}
    </div>
  )
}
