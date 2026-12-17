'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ListMode, Manga, MangaItem } from '../../shared/types'
import { call, useQuery } from '@/lib/api'
import { coverSrc, label, mangaHref, localize, plainText, thumbSrc } from '@/lib/format'
import { DownloadDialog } from './downloads'
import { Icon } from './icons'
import { useSourceTitle } from './source'
import { useAction, useReader, useSettings } from './shell'
import { Button, Checkbox, IconButton, Input, MenuList, Modal, Select, Slider, Spinner, type MenuItem } from './ui'
import { t, tn } from '../../shared/i18n'

export function Cover({ manga, className = '' }: { manga: Pick<Manga, 'coverUrl' | 'source' | 'title'>; className?: string }) {
  const src = coverSrc(manga)
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  // 0 : miniature, 1 : image d'origine, 2 : rien d'affichable
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    setAttempt(0)
    setLoaded(false)
  }, [src])
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setWidth((w) => Math.max(w, element.offsetWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const shown = src && width && attempt < 2 ? (attempt === 0 ? thumbSrc(src, width) : src) : null
  return (
    <div ref={box} className={`relative aspect-[2/3] overflow-hidden rounded-2xl bg-soft ${className}`}>
      {shown ? (
        <img
          src={shown}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setAttempt((n) => n + 1)}
          className={`size-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : src && attempt < 2 ? null : (
        <div className="flex size-full items-center justify-center p-3 text-center text-xs font-semibold text-muted">
          {manga.title}
        </div>
      )}
    </div>
  )
}

export function FavouriteModal({ mangaIds, onClose }: { mangaIds: string[]; onClose: () => void }) {
  const run = useAction()
  const categories = useQuery(() => call('categories.list'), [])
  const [selected, setSelected] = useState<number[] | null>(null)
  const [title, setTitle] = useState('')

  useEffect(() => {
    if (mangaIds.length !== 1) return setSelected([])
    call('manga.details', mangaIds[0]).then((d) => setSelected(d.categories), () => setSelected([]))
  }, [mangaIds[0]])

  const create = async () => {
    const id = await call('categories.create', title)
    setTitle('')
    setSelected((s) => [...(s ?? []), id])
    categories.reload()
  }
  const save = () =>
    run(async () => {
      for (const id of mangaIds) await call('favourites.set', id, selected ?? [])
      onClose()
    })

  return (
    <Modal
      title={t('Add to favourites|title')}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={save} disabled={!selected}>
          {t('Save')}
        </Button>
      }
    >
      {!selected || !categories.data ? (
        <Spinner />
      ) : (
        <div className="flex flex-col gap-1">
          {categories.data.map((c) => (
            <Checkbox
              key={c.id}
              className="w-full rounded-xl px-3 py-2.5 font-semibold hover:bg-soft"
              checked={selected.includes(c.id)}
              onChange={(on) => setSelected(on ? [...selected, c.id] : selected.filter((x) => x !== c.id))}
            >
              <span className="flex-1">{c.title}</span>
              <span className="text-xs text-muted">{c.count}</span>
            </Checkbox>
          ))}
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (title.trim()) run(create)
            }}
          >
            <Input className="min-w-0 flex-1" placeholder={t('New category')} value={title} onChange={(e) => setTitle(e.target.value)} />
            <Button type="submit" icon="plus" disabled={!title.trim()}>
              {t('Create')}
            </Button>
          </form>
        </div>
      )}
    </Modal>
  )
}

interface CollectionProps {
  items: MangaItem[]
  /** Texte secondaire sous le titre */
  caption?: (manga: MangaItem) => string | undefined
  menu?: (manga: MangaItem) => MenuItem[]
  mode?: ListMode
  showSource?: boolean
}

export function RenameModal({ manga, onClose }: { manga: Pick<MangaItem, 'id' | 'title' | 'originalTitle'>; onClose: () => void }) {
  const run = useAction()
  const [title, setTitle] = useState(manga.title)
  const rename = (value: string | null) =>
    run(async () => {
      await call('library.rename', manga.id, value)
      onClose()
    })
  return (
    <Modal
      title={t('Rename')}
      onClose={onClose}
      footer={
        <>
          {manga.originalTitle && (
            <Button variant="ghost" icon="undo" onClick={() => rename(null)}>
              {t('Original title')}
            </Button>
          )}
          <Button variant="primary" disabled={!title.trim()} onClick={() => rename(title)}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim()) rename(title)
        }}
      >
        <Input autoFocus className="w-full" value={title} onFocus={(e) => e.target.select()} onChange={(e) => setTitle(e.target.value)} />
      </form>
      <p className="mt-3 text-xs text-muted">
        {t('The new name only applies inside the app: your files and folders are not touched.')}
        {manga.originalTitle && <span className="selectable mt-1 block">{t('Original title')}: {manga.originalTitle}</span>}
      </p>
    </Modal>
  )
}

function useCardMenu(extra?: CollectionProps['menu']) {
  const router = useRouter()
  const read = useReader()
  const run = useAction()
  const [open, setOpen] = useState<{ manga: MangaItem; x: number; y: number } | null>(null)
  const [favourite, setFavourite] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<MangaItem | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(null)
    window.addEventListener('click', close)
    window.addEventListener('wheel', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('wheel', close)
      window.removeEventListener('blur', close)
    }
  }, [open])

  const resume = async (manga: MangaItem) => {
    const details = await call('manga.details', manga.id)
    const chapter = details.history?.chapterId ?? details.manga.chapters?.[0]?.id
    if (chapter) read({ manga: manga.id, chapter, page: details.history?.page ?? 0 })
    else router.push(mangaHref(manga.id))
  }

  const element = (
    <>
      {open && (
        <div
          role="menu"
          className="animate-fade fixed z-50 w-60 rounded-2xl border border-line bg-raised p-1.5 shadow-float"
          style={{ left: Math.min(open.x, window.innerWidth - 250), top: Math.min(open.y, window.innerHeight - 360) }}
        >
          <MenuList
            onDone={() => setOpen(null)}
            items={[
              { label: t('Read'), icon: 'play', onSelect: () => run(() => resume(open.manga)) },
              { label: t('Favourites…'), icon: 'heart', onSelect: () => setFavourite(open.manga.id) },
              { label: t('Mark as read'), icon: 'check', onSelect: () => run(() => call('history.markRead', open.manga.id)) },
              { label: t('Rename…'), icon: 'edit', onSelect: () => setRenaming(open.manga) },
              ...(open.manga.source !== 'LOCAL' && !open.manga.source.startsWith('plugin:')
                ? [{ label: t('Download…'), icon: 'download' as const, onSelect: () => setDownloading(open.manga.id) }]
                : []),
              ...(open.manga.publicUrl
                ? [{ label: t('Open the site'), icon: 'external' as const, onSelect: () => run(() => call('app.openExternal', open.manga.publicUrl)) }]
                : []),
              ...(extra?.(open.manga) ?? []),
            ]}
          />
        </div>
      )}
      {favourite && <FavouriteModal mangaIds={[favourite]} onClose={() => setFavourite(null)} />}
      {renaming && <RenameModal manga={renaming} onClose={() => setRenaming(null)} />}
      {downloading && <DownloadDialog mangaId={downloading} onClose={() => setDownloading(null)} />}
    </>
  )
  const onContextMenu = (manga: MangaItem) => (e: React.MouseEvent) => {
    e.preventDefault()
    setOpen({ manga, x: e.clientX, y: e.clientY })
  }
  return { element, onContextMenu }
}

function Badges({ manga }: { manga: MangaItem }) {
  const { settings } = useSettings()
  if (manga.missing) {
    return (
      <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/55 p-2 text-center text-xs font-bold text-white" title={t('Files not found')}>
        <Icon name="warning" size={22} />
      </div>
    )
  }
  if (!settings.showBadges) return null
  return (
    <div className="absolute top-2 right-2 left-2 flex items-start justify-between">
      <span>
        {manga.newChapters > 0 && (
          <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-white shadow">+{manga.newChapters}</span>
        )}
      </span>
      {manga.favourite && (
        <span className="flex size-6 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur">
          <Icon name="heart" size={12} filled />
        </span>
      )}
    </div>
  )
}

function ProgressBar({ manga }: { manga: MangaItem }) {
  const { settings } = useSettings()
  if (!settings.showProgress || manga.percent < 0) return null
  return (
    <div className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-black/45 backdrop-blur">
      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(manga.percent, 1) * 100}%` }} />
    </div>
  )
}

const STATE_TONES: Record<string, string> = {
  ONGOING: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
  FINISHED: 'bg-sky-500/12 text-sky-600 dark:text-sky-400',
  PAUSED: 'bg-amber-500/14 text-amber-600 dark:text-amber-400',
  ABANDONED: 'bg-red-500/12 text-red-600 dark:text-red-400',
}

function Pill({ children, tone = 'bg-softer text-muted' }: { children: ReactNode; tone?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${tone}`}>{children}</span>
}

function chapterSummary(manga: MangaItem): string {
  const parts = []
  if (manga.chapterCount > 0) parts.push(tn(manga.chapterCount, '{n} chapter', '{n} chapters'))
  if (manga.source !== 'LOCAL' && manga.downloadedCount > 0) parts.push(t('{n} offline', { n: manga.downloadedCount }))
  return parts.join(' · ')
}

/** Carte détaillée : couverture, titre, auteur, état, note, genres, résumé et avancement. */
function DetailedCard({ manga, source, onContextMenu }: { manga: MangaItem; source: string; onContextMenu: (e: React.MouseEvent) => void }) {
  const percent = Math.round(Math.min(Math.max(manga.percent, 0), 1) * 100)
  const description = manga.description ? plainText(manga.description) : ''
  return (
    <Link
      href={mangaHref(manga.id)}
      draggable={false}
      onContextMenu={onContextMenu}
      className="group flex h-full gap-4 rounded-3xl bg-soft/50 p-3 ring-1 ring-line transition hover:bg-soft hover:shadow-float"
    >
      <div className="relative w-28 shrink-0 self-start sm:w-32">
        <Cover manga={manga} />
        <Badges manga={manga} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col py-1">
        <div className="flex items-start gap-3">
          <p className="line-clamp-2 min-w-0 flex-1 text-[15px] leading-snug font-extrabold tracking-tight group-hover:text-accent">{manga.title}</p>
          {manga.rating > 0 && (
            <Pill tone="bg-amber-400/16 text-amber-600 dark:text-amber-300">
              <Icon name="star" size={11} filled /> {(manga.rating * 10).toFixed(1)}
            </Pill>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted">{[manga.authors[0], source].filter(Boolean).join(' · ')}</p>
        <div className="mt-2 flex flex-wrap gap-1">
          {manga.state && <Pill tone={STATE_TONES[manga.state]}>{label(manga.state)}</Pill>}
          {manga.contentRating === 'ADULT' && <Pill tone="bg-red-500/12 text-red-500">18+</Pill>}
          {manga.newChapters > 0 && <Pill tone="bg-accent text-white">+{manga.newChapters} {tn(manga.newChapters, 'new|one', 'new|many')}</Pill>}
          {manga.missing && <Pill tone="bg-amber-500/14 text-amber-600">{t('Files not found')}</Pill>}
        </div>
        {manga.tags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {manga.tags.slice(0, 4).map((t) => (
              <span key={t.key} className="rounded-md border border-line px-1.5 text-[11px] font-semibold text-muted">
                {t.title}
              </span>
            ))}
            {manga.tags.length > 4 && <span className="text-[11px] font-semibold text-muted">+{manga.tags.length - 4}</span>}
          </div>
        )}
        {description && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted">{description}</p>}
        <div className="mt-auto pt-3">
          <div className="mb-1.5 flex justify-between gap-2 text-[11px] font-bold text-muted">
            <span className="truncate">{chapterSummary(manga)}</span>
            <span className="shrink-0">{manga.percent < 0 ? t('Not started') : percent >= 100 ? t('Completed') : t('{percent}% read', { percent })}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-softer">
            <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
          </div>
        </div>
      </div>
    </Link>
  )
}

export function MangaCollection({ items, caption, menu, mode, showSource }: CollectionProps) {
  const { settings } = useSettings()
  const view = mode ?? settings.listMode
  const { element, onContextMenu } = useCardMenu(menu)
  const sourceTitle = useSourceTitle()
  const secondary = (m: MangaItem) => caption?.(m) ?? (showSource ? sourceTitle(m.source) : m.authors[0])
  const columns = (size: number) => ({ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size}px), 1fr))` })

  let list: ReactNode
  if (view === 'grid') {
    list = (
      <ul className="grid gap-x-5 gap-y-8" style={columns(settings.gridSize)}>
        {items.map((manga) => (
          <li key={manga.id}>
            <Link href={mangaHref(manga.id)} draggable={false} onContextMenu={onContextMenu(manga)} className="group block rounded-2xl">
              <div className="relative transition duration-200 group-hover:-translate-y-1">
                <Cover manga={manga} className="group-hover:shadow-float" />
                <Badges manga={manga} />
                <ProgressBar manga={manga} />
              </div>
              <p className="mt-2.5 line-clamp-2 leading-snug font-bold">{manga.title}</p>
              {secondary(manga) && <p className="mt-0.5 truncate text-xs text-muted">{secondary(manga)}</p>}
            </Link>
          </li>
        ))}
      </ul>
    )
  } else if (view === 'covers') {
    // Un mur de couvertures : le titre n'apparaît qu'au survol
    list = (
      <ul className="grid gap-2" style={columns(settings.gridSize)}>
        {items.map((manga) => (
          <li key={manga.id}>
            <Link
              href={mangaHref(manga.id)}
              aria-label={manga.title}
              draggable={false}
              onContextMenu={onContextMenu(manga)}
              className="group relative block overflow-hidden rounded-xl"
            >
              <Cover manga={manga} className="!rounded-xl transition duration-300 group-hover:scale-105" />
              <Badges manga={manga} />
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-2.5 pt-8 pb-4 text-xs leading-snug font-bold text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
                {manga.title}
              </span>
              <ProgressBar manga={manga} />
            </Link>
          </li>
        ))}
      </ul>
    )
  } else if (view === 'detailed') {
    list = (
      <ul className="grid gap-4" style={columns(430)}>
        {items.map((manga) => (
          <li key={manga.id}>
            <DetailedCard manga={manga} source={caption?.(manga) ?? sourceTitle(manga.source)} onContextMenu={onContextMenu(manga)} />
          </li>
        ))}
      </ul>
    )
  } else {
    list = (
      <ul className="flex flex-col gap-1">
        {items.map((manga) => (
          <li key={manga.id}>
            <Link href={mangaHref(manga.id)} draggable={false} onContextMenu={onContextMenu(manga)} className="flex items-center gap-4 rounded-2xl p-2.5 transition hover:bg-soft">
              <Cover manga={manga} className="w-11 shrink-0 !rounded-xl" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{manga.title}</p>
                <p className="truncate text-xs text-muted">{[secondary(manga), chapterSummary(manga)].filter(Boolean).join(' · ')}</p>
              </div>
              {manga.state && <span className="hidden md:inline"><Pill tone={STATE_TONES[manga.state]}>{label(manga.state)}</Pill></span>}
              {manga.newChapters > 0 && <Pill tone="bg-accent text-white">+{manga.newChapters}</Pill>}
              <span className="w-12 text-right text-xs font-semibold text-muted">{manga.percent >= 0 ? `${Math.round(manga.percent * 100)} %` : ''}</span>
            </Link>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <>
      {list}
      {element}
    </>
  )
}

export const VIEWS = [
  { value: 'grid', label: 'Grid', icon: 'grid' },
  { value: 'covers', label: 'Covers', icon: 'page' },
  { value: 'detailed', label: 'Detailed cards', icon: 'layers' },
  { value: 'list', label: 'List', icon: 'list' },
] as const satisfies readonly { value: ListMode; label: string; icon: string }[]

export function ViewSwitch() {
  const { settings, update } = useSettings()
  return (
    <>
      {(settings.listMode === 'grid' || settings.listMode === 'covers') && (
        <Slider
          label={t('Cover size')}
          min={110}
          max={260}
          step={10}
          value={settings.gridSize}
          format={(v) => `${v} px`}
          onChange={(gridSize) => update({ gridSize })}
          className="w-24 mr-1"
        />
      )}
      <Select label={t('Layout')} align="end" value={settings.listMode} onChange={(listMode) => update({ listMode })} options={localize(VIEWS)} />
    </>
  )
}
