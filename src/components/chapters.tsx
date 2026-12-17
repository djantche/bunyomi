'use client'

// Les chapitres d'une fiche : en liste détaillée ou en grille de premières pages, avec les tomes reconnus
// comme tels.
import { kindOf } from '../../shared/space'
import { useEffect, useMemo, useRef, useState } from 'react'
import { chapterFacts, chapterName, countKinds, isBundle, novelTitle, simplifies, simplifiesNames, volumesIn, type ChapterFacts } from '../../shared/chapters'
import type { Chapter, ChapterInfo, ChapterPreview, Details } from '../../shared/types'
import { call, useQuery } from '@/lib/api'
import { formatBytes, formatDate } from '@/lib/format'
import { Icon } from './icons'
import { RemoveDialog } from './library'
import { Cover } from './manga'
import { useAction, useReader, useSettings } from './shell'
import { Button, Empty, Input } from './ui'
import { Segmented } from './controls'
import { GROUP_FROM, GROUP_SIZE, NovelGroup, NovelItem, type NovelRow } from './novel-chapters'
import { t, tn } from '../../shared/i18n'

// Gardées pour la session : revenir sur une fiche ne redemande rien à la source
const previews = new Map<string, ChapterPreview | null>()
const previewKey = (mangaId: string, chapterId: string) => `${mangaId}\n${chapterId}`

/** La première page d'un chapitre en ligne, demandée seulement quand la case reste un instant à l'écran. */
function usePreview(mangaId: string, chapterId: string, enabled: boolean, onPages: (pages: number) => void) {
  const key = previewKey(mangaId, chapterId)
  const [preview, setPreview] = useState(previews.get(key))
  const box = useRef<HTMLDivElement>(null)
  const report = useRef(onPages)
  report.current = onPages
  useEffect(() => {
    const element = box.current
    if (!enabled || !element || previews.has(key)) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let alive = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer)
        if (!entry.isIntersecting) return
        // Un défilement rapide ne déclenche pas une demande par chapitre traversé
        timer = setTimeout(() => {
          observer.disconnect()
          call('chapter.preview', mangaId, chapterId).then(
            (found) => {
              previews.set(key, found)
              if (!alive) return
              setPreview(found)
              if (found) report.current(found.pages)
            },
            () => previews.set(key, null),
          )
        }, 300)
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => {
      alive = false
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [enabled, key, mangaId, chapterId])
  return { box, preview }
}

const clean = (n: number) => Number(n.toFixed(2))

/** « 12 », ou « 1-10 » pour un recueil */
const numberOf = (facts: ChapterFacts, index: number) =>
  facts.number === null ? String(index + 1) : facts.end !== null ? `${clean(facts.number)}-${clean(facts.end)}` : String(clean(facts.number))

/** « 10 tomes », « 3 tomes », « ≈ 8 tomes » (estimé d'après les pages) : rien pour un tome seul */
function bundleLabel(facts: ChapterFacts): string | null {
  if (!isBundle(facts)) return null
  if (facts.end === null && facts.bundleFrom === 'pages') return `≈ ${tn(facts.bundle!, '{n} volume|bundle', '{n} volumes|bundle')}`
  return tn(volumesIn(facts), '{n} volume|bundle', '{n} volumes|bundle')
}

/** Une case à la place de l'image : le numéro, et « Tome » ou « Ch. » au-dessus. */
function NumberTile({ facts, index, className = '' }: { facts: ChapterFacts; index: number; className?: string }) {
  const kind = facts.kind === 'volume' ? t('Vol.|short') : t('Ch.')
  return (
    <span className={`flex flex-col items-center justify-center rounded-lg bg-softer leading-none ${className}`}>
      <span className="text-[9px] font-bold tracking-wide text-muted uppercase">{kind}</span>
      <span className={`mt-0.5 font-extrabold ${facts.end !== null ? 'text-[11px]' : 'text-sm'}`}>{numberOf(facts, index)}</span>
    </span>
  )
}

type DownloadState = { status: 'queued' } | { status: 'running'; percent: number; pagesDone: number; pagesTotal: number }

function DownloadMark({ state }: { state: DownloadState }) {
  if (state.status === 'queued') {
    return (
      <span title={t('Waiting to download')} className="shrink-0 rounded-lg bg-softer p-1.5 text-muted">
        <Icon name="clock" size={16} />
      </span>
    )
  }
  return (
    <span
      title={state.pagesTotal ? t('Page {done} of {total}', { done: state.pagesDone, total: state.pagesTotal }) : t('Getting the list of pages…')}
      className="flex shrink-0 items-center gap-1.5 rounded-lg bg-accent/10 px-2 py-1 text-xs font-bold text-accent tabular-nums"
    >
      <Icon name="download" size={14} />
      {state.percent} %
    </span>
  )
}

const NO_SOURCES: ReadonlySet<string> = new Set()

export function ChapterList({ details, branch, facts, info, onPages, reload }: {
  details: Details
  branch: string | null
  /** Faits des chapitres de la branche, dans le même ordre */
  facts: ChapterFacts[]
  info: Record<string, ChapterInfo>
  onPages: (chapterId: string, pages: number) => void
  reload: () => void
}) {
  const run = useAction()
  const read = useReader()
  const { settings, update } = useSettings()
  const jobs = useQuery(() => call('downloads.jobs'), [], ['downloads'])
  // Un livre se parcourt dans l'ordre de lecture ; une série en ligne, par ses derniers chapitres
  const [newestFirst, setNewestFirst] = useState(() => !(details.manga.source === 'LOCAL' && kindOf(details.manga, NO_SOURCES) === 'novel'))
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<'all' | 'volume' | 'chapter'>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [removing, setRemoving] = useState<string[] | null>(null)
  const [anchor, setAnchor] = useState<string | null>(null)
  // Tranches ouvertes d'un long roman ; tant que rien n'est choisi, seule celle de la lecture en cours l'est
  const [opened, setOpened] = useState<Set<number> | null>(null)
  const { manga, history, downloaded, bookmarks, newChapters } = details
  const novel = kindOf(manga, NO_SOURCES) === 'novel'
  // Pas de couvertures de chapitres pour du texte ; un roman d'un site se télécharge comme un manga
  const remote = manga.source !== 'LOCAL' && !novel
  const downloadable = manga.source !== 'LOCAL'
  const grid = settings.chapterView === 'grid' && !novel

  const all = useMemo(() => (manga.chapters ?? []).filter((c) => (c.branch ?? null) === branch), [manga.chapters, branch])
  const factsOf = new Map(all.map((c, i) => [c.id, facts[i]]))
  const nameOf = (c: Chapter) => chapterName(c, factsOf.get(c.id) ?? chapterFacts(c), settings.chapterNames)
  const counts = countKinds(facts)
  const mixed = counts.volumes > 0 && counts.chapters > 0
  const readIndex = all.findIndex((c) => c.id === history?.chapterId)
  const query = search.trim().toLowerCase()
  const shown = all.filter((c) => {
    if (mixed && kind !== 'all' && (factsOf.get(c.id)?.kind === 'volume') !== (kind === 'volume')) return false
    return !query || nameOf(c).toLowerCase().includes(query) || (c.title ?? '').toLowerCase().includes(query)
  })
  if (newestFirst) shown.reverse()

  // Ce que la file de téléchargement fait pour cette fiche
  const downloading = new Map<string, DownloadState>()
  for (const job of jobs.data ?? []) {
    if (job.mangaId !== manga.id || job.status === 'done' || job.status === 'error') continue
    job.chapterIds.slice(job.done).forEach((id) => downloading.set(id, { status: 'queued' }))
    if (job.status === 'running' && job.chapterId) {
      downloading.set(job.chapterId, {
        status: 'running',
        percent: Math.round(job.current * 100),
        pagesDone: job.pagesDone,
        pagesTotal: job.pagesTotal,
      })
    }
  }

  // La simplification des noms est proposée une fois, sur la première fiche où elle change quelque chose
  const propose = !novel && !settings.chapterNamesAsked && settings.chapterNames === 'original' && simplifiesNames(all, facts)
  const example = propose ? all.find((c, i) => simplifies(c, facts[i])) : undefined

  const select = (chapter: Chapter, range: boolean) => {
    const next = new Set(selected)
    if (range && anchor) {
      const from = shown.findIndex((c) => c.id === anchor)
      const to = shown.findIndex((c) => c.id === chapter.id)
      for (const c of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(c.id)
    } else if (next.has(chapter.id)) next.delete(chapter.id)
    else next.add(chapter.id)
    setAnchor(chapter.id)
    setSelected(next)
  }

  const act = (action: () => Promise<unknown>, message: string) =>
    run(async () => {
      await action()
      setSelected(new Set())
      reload()
    }, message)

  const ids = [...selected]
  const propsFor = (chapter: Chapter): RowProps => {
    const index = all.indexOf(chapter)
    const current = index === readIndex
    // Dans un roman, la part lue du chapitre en cours est le défilement ; pour un manga, c'est la progression de toute la fiche
    const finished = novel ? (history?.scroll ?? 0) >= 0.97 : (history?.percent ?? 0) >= 1
    const done = readIndex >= 0 && (index < readIndex || (current && finished))
    return {
      chapter,
      facts: factsOf.get(chapter.id)!,
      index,
      name: nameOf(chapter),
      info: info[chapter.id],
      current,
      done,
      isNew: newChapters > 0 && index >= all.length - newChapters,
      selected: selected.has(chapter.id),
      bookmarked: bookmarks.some((b) => b.chapterId === chapter.id),
      offline: downloaded.includes(chapter.id),
      downloading: downloading.get(chapter.id),
      showKind: mixed,
      page: current ? history!.page : null,
      mangaId: manga.id,
      onPages: (pages) => onPages(chapter.id, pages),
      open: (e) => {
        if (selected.size || e.ctrlKey || e.metaKey || e.shiftKey) return select(chapter, e.shiftKey)
        read({ manga: manga.id, chapter: chapter.id, page: current ? history!.page : 0 })
      },
      menu: (e) => {
        e.preventDefault()
        select(chapter, false)
      },
    }
  }

  // ---- Romans : lignes simples, rangées par tranches quand la série est longue ----
  const rowOf = (chapter: Chapter): NovelRow => {
    const props = propsFor(chapter)
    return {
      chapter,
      label: numberOf(props.facts, props.index),
      // Le numéro a sa propre colonne : le titre n'a pas à le répéter
      name: novelTitle(props.name, numberOf(props.facts, props.index)),
      meta: [formatDate(chapter.uploadDate), chapter.scanlator].filter(Boolean).join(' · '),
      current: props.current,
      done: props.done,
      isNew: props.isNew,
      selected: props.selected,
      bookmarked: props.bookmarked,
      progress: props.current ? history!.scroll : 0,
      offline: props.offline,
      downloading: props.downloading?.status === 'running' ? props.downloading.percent : props.downloading ? 'queued' : null,
      open: props.open,
      menu: props.menu,
    }
  }
  const grouped = novel && !query && shown.length > GROUP_FROM
  const slices: Chapter[][] = []
  for (let i = 0; i < shown.length; i += grouped ? GROUP_SIZE : shown.length || 1) slices.push(shown.slice(i, i + (grouped ? GROUP_SIZE : shown.length)))
  const currentId = readIndex >= 0 ? all[readIndex].id : null
  const currentSlice = slices.findIndex((slice) => slice.some((c) => c.id === currentId))
  const openSlices = opened ?? new Set([Math.max(currentSlice, 0)])
  const readCount = readIndex < 0 ? 0 : readIndex + (propsFor(all[readIndex]).done ? 1 : 0)
  const jumpToCurrent = () => {
    if (!currentId) return
    if (grouped && currentSlice >= 0 && !openSlices.has(currentSlice)) setOpened(new Set([...openSlices, currentSlice]))
    setTimeout(() => document.getElementById(`chapter-${currentId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60)
  }
  const novelRows = slices.flatMap((slice, n) => {
    const open = !grouped || openSlices.has(n)
    const rows = open ? slice.map((chapter) => <NovelItem key={chapter.id} row={rowOf(chapter)} />) : []
    if (!grouped) return rows
    const labels = slice.map((c) => numberOf(factsOf.get(c.id)!, all.indexOf(c)))
    const [from, to] = newestFirst ? [labels[labels.length - 1], labels[0]] : [labels[0], labels[labels.length - 1]]
    const read = slice.filter((c) => {
      const i = all.indexOf(c)
      return readIndex >= 0 && (i < readIndex || (i === readIndex && propsFor(c).done))
    }).length
    const toggle = () => setOpened(open ? new Set([...openSlices].filter((x) => x !== n)) : new Set([...openSlices, n]))
    return [<NovelGroup key={`group-${n}`} from={from} to={to} read={read} total={slice.length} open={open} onToggle={toggle} />, ...rows]
  })

  return (
    <>
      {propose && example && (
        <div className="animate-rise mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-accent/8 p-4 ring-1 ring-accent/20">
          <Icon name="sparkles" size={20} className="shrink-0 text-accent" />
          <div className="min-w-0 flex-1 basis-72">
            <p className="font-bold">{t('Show simpler names?')}</p>
            <p className="text-xs text-muted">
              {t('“{before}” would become “{after}”. You can change this later in Settings, Appearance.', {
                before: example.title!,
                after: chapterName(example, factsOf.get(example.id)!, 'simplified'),
              })}
            </p>
          </div>
          <Button small variant="ghost" onClick={() => update({ chapterNamesAsked: true })}>
            {t('Keep the names')}
          </Button>
          <Button small variant="primary" onClick={() => update({ chapterNames: 'simplified', chapterNamesAsked: true })}>
            {t('Simplify')}
          </Button>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input placeholder={t('Search a chapter')} className="!h-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button small variant="ghost" icon="sort" onClick={() => setNewestFirst(!newestFirst)}>
          {newestFirst ? t('Newest first') : t('Oldest first')}
        </Button>
        {!novel && <Segmented
          label={t('Chapter layout')}
          value={settings.chapterView}
          onChange={(chapterView) => update({ chapterView })}
          options={[
            { value: 'list', label: t('List'), icon: 'list' },
            { value: 'grid', label: t('Covers'), icon: 'grid' },
          ]}
        />}
        {mixed && (
          <Segmented
            label={t('Show')}
            value={kind}
            onChange={setKind}
            options={[
              { value: 'all', label: t('All') },
              { value: 'volume', label: `${t('Volumes')} · ${counts.volumes}` },
              { value: 'chapter', label: `${t('Chapters')} · ${counts.chapters}` },
            ]}
          />
        )}
        <span className="flex-1" />
        {selected.size > 0 ? (
          <>
            <span className="text-xs font-bold">{t('{n} selected', { n: selected.size })}</span>
            {downloadable && (
              <Button small icon="download" onClick={() => act(() => call('downloads.add', manga.id, ids), t('Added to the queue'))}>
                {t('Download')}
              </Button>
            )}
            {ids.some((x) => downloaded.includes(x)) && (
              <Button small icon="trash" onClick={() => setRemoving(ids.filter((x) => downloaded.includes(x)))}>
                {t('Remove from offline')}
              </Button>
            )}
            <Button small variant="ghost" onClick={() => setSelected(new Set(shown.map((c) => c.id)))}>
              {t('All')}
            </Button>
            <Button small variant="ghost" onClick={() => setSelected(new Set())}>
              {t('Cancel')}
            </Button>
          </>
        ) : novel ? (
          <>
            {currentId && shown.some((c) => c.id === currentId) && (
              <Button small variant="ghost" icon="play" onClick={jumpToCurrent}>
                {t('Go to the current chapter')}
              </Button>
            )}
            <span className="text-xs font-semibold text-muted tabular-nums">{t('{read} of {total} read', { read: readCount, total: all.length })}</span>
          </>
        ) : (
          <span className="text-xs text-muted">{t('Ctrl or Shift + click to select')}</span>
        )}
      </div>
      {shown.length === 0 ? (
        <Empty icon="list" title={t('No chapters')} />
      ) : (
        <ul
          className={grid ? 'grid gap-x-4 gap-y-6' : novel ? 'flex flex-col gap-px' : 'flex flex-col gap-0.5'}
          style={grid ? { gridTemplateColumns: `repeat(auto-fill, minmax(${settings.gridSize}px, 1fr))` } : undefined}
        >
          {novel ? novelRows : shown.map((chapter) => {
            const props = propsFor(chapter)
            return grid ? (
              <GridItem key={chapter.id} {...props} manga={manga} online={remote && settings.onlineChapterCovers} />
            ) : (
              <ListItem key={chapter.id} {...props} />
            )
          })}
        </ul>
      )}
      {removing && (
        <RemoveDialog
          manga={manga}
          chapterIds={removing}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setSelected(new Set())
            reload()
          }}
        />
      )}
    </>
  )
}

interface RowProps {
  chapter: Chapter
  facts: ChapterFacts
  index: number
  name: string
  info: ChapterInfo | undefined
  current: boolean
  done: boolean
  isNew: boolean
  selected: boolean
  bookmarked: boolean
  offline: boolean
  downloading: DownloadState | undefined
  /** La liste mêle tomes et chapitres : chaque ligne dit ce qu'elle est */
  showKind: boolean
  /** Page où la lecture s'est arrêtée, pour le chapitre en cours */
  page: number | null
  mangaId: string
  onPages: (pages: number) => void
  open: (e: React.MouseEvent) => void
  menu: (e: React.MouseEvent) => void
}

function Marks({ bookmarked, offline, downloading, done }: Pick<RowProps, 'bookmarked' | 'offline' | 'downloading' | 'done'>) {
  return (
    <>
      {bookmarked && <Icon name="bookmark" size={15} filled className="shrink-0 text-accent" />}
      {downloading && !offline && <DownloadMark state={downloading} />}
      {offline && (
        <span title={t('Available on this PC')} aria-label={t('Available on this PC')} className="shrink-0 rounded-lg bg-emerald-500/12 p-1.5 text-emerald-600 dark:text-emerald-400">
          <Icon name="drive" size={16} />
        </span>
      )}
      {done && <Icon name="check" size={15} className="shrink-0 text-muted" />}
    </>
  )
}

function KindPill({ facts, solid }: { facts: ChapterFacts; solid?: boolean }) {
  if (facts.kind === 'unknown') return null
  const tone = solid
    ? facts.kind === 'volume'
      ? 'bg-sky-600 text-white shadow'
      : 'bg-black/60 text-white backdrop-blur'
    : facts.kind === 'volume'
      ? 'bg-sky-500/12 text-sky-600 dark:text-sky-400'
      : 'bg-softer text-muted'
  return (
    <span
      className={`shrink-0 rounded-md px-1.5 py-px text-[10px] font-bold uppercase ${tone}`}
      title={facts.bundleFrom === 'pages' && facts.end === null ? t('Estimated from the number of pages') : undefined}
    >
      {bundleLabel(facts) ?? (facts.kind === 'volume' ? t('Volume') : t('Chapter'))}
    </span>
  )
}

function ListItem(props: RowProps) {
  const { chapter, facts, index, name, info, current, done, isNew, selected, page, showKind } = props
  const pages = info?.pages
  // Le nom d'origine reste lisible quand l'affichage le simplifie
  const original = chapter.title && chapter.title !== name ? chapter.title : null
  const meta = [formatDate(chapter.uploadDate), chapter.scanlator, original].filter(Boolean).join(' · ')
  return (
    <li style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 64px' }}>
      <button
        type="button"
        onClick={props.open}
        onContextMenu={props.menu}
        className={`group flex min-h-16 w-full items-center gap-3.5 rounded-xl px-3 py-2 text-left transition hover:bg-soft ${
          selected ? '!bg-accent/12' : current ? 'bg-soft' : ''
        }`}
      >
        <span className={`size-2 shrink-0 rounded-full ${current ? 'bg-accent' : isNew ? 'bg-emerald-500' : 'bg-transparent'}`} />
        {info?.cover ? (
          <Cover manga={{ source: 'LOCAL', title: name, coverUrl: info.cover }} className={`w-9 shrink-0 !rounded-lg ${done ? 'opacity-55' : ''}`} />
        ) : (
          <NumberTile facts={facts} index={index} className="h-[54px] w-9 shrink-0" />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={`truncate font-semibold ${done ? 'text-muted' : ''}`}>{name}</span>
            {(showKind || isBundle(facts)) && <KindPill facts={facts} />}
          </span>
          {meta && <span className="block truncate text-xs text-muted">{meta}</span>}
          {current && page !== null && pages ? (
            <span className="mt-1 flex items-center gap-2">
              <span className="h-1 w-28 overflow-hidden rounded-full bg-softer">
                <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(((page + 1) / pages) * 100, 100)}%` }} />
              </span>
              <span className="text-[11px] font-semibold text-muted">{t('Page {done} of {total}', { done: page + 1, total: pages })}</span>
            </span>
          ) : null}
        </span>
        <span className="hidden w-20 shrink-0 text-right text-xs font-semibold text-muted tabular-nums sm:block">
          {pages ? tn(pages, '{n} page', '{n} pages') : ''}
        </span>
        <span className="hidden w-16 shrink-0 text-right text-xs font-semibold text-muted tabular-nums md:block">{info?.bytes ? formatBytes(info.bytes) : ''}</span>
        <span className="flex w-24 shrink-0 items-center justify-end gap-2">
          <Marks {...props} />
        </span>
      </button>
    </li>
  )
}

function GridItem(props: RowProps & { manga: Details['manga']; online: boolean }) {
  const { chapter, facts, index, name, info, current, done, isNew, selected, manga, online, mangaId, showKind } = props
  const { box, preview } = usePreview(mangaId, chapter.id, online && !info?.cover, props.onPages)
  const cover = info?.cover ?? preview?.src
  return (
    <li>
      <button type="button" onClick={props.open} onContextMenu={props.menu} className="group block w-full rounded-2xl text-left">
        <div ref={box} className={`relative overflow-hidden rounded-2xl ${selected ? 'ring-3 ring-accent' : current ? 'ring-2 ring-accent/60' : ''}`}>
          <Cover
            manga={cover ? { source: manga.source, title: manga.title, coverUrl: cover } : manga}
            className={`transition duration-300 group-hover:scale-105 ${done ? 'opacity-55' : ''} ${cover ? '' : 'brightness-50'}`}
          />
          {/* Sans première page, le numéro distingue les chapitres */}
          {!cover && (
            <span className="absolute inset-0 flex flex-col items-center justify-center text-white">
              <span className="text-[11px] font-bold tracking-wide uppercase opacity-80">{facts.kind === 'volume' ? t('Volume') : t('Chapter')}</span>
              <span className="text-2xl font-extrabold">{numberOf(facts, index)}</span>
            </span>
          )}
          {isNew && <span className="absolute top-2 left-2 size-2.5 rounded-full bg-emerald-500" />}
          {(showKind || isBundle(facts)) && cover && (
            <span className="absolute top-2 right-2">
              <KindPill facts={facts} solid />
            </span>
          )}
          {(info?.pages ?? preview?.pages) && (
            <span className="absolute right-2 bottom-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur">
              {tn(info?.pages ?? preview!.pages, '{n} page', '{n} pages')}
            </span>
          )}
        </div>
        <span className="mt-2 flex items-center gap-1.5">
          <span className={`line-clamp-2 min-w-0 flex-1 text-xs leading-snug font-semibold ${done ? 'text-muted' : ''}`}>{name}</span>
          <Marks {...props} />
        </span>
      </button>
    </li>
  )
}
