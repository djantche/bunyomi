'use client'

// La liste des chapitres d'un roman : un numéro bien lisible, le titre, et où en est la lecture.
// Les longues séries se replient par tranches pour ne pas obliger à défiler des centaines de lignes.
import type { Chapter } from '../../shared/types'
import { Icon } from './icons'
import { t } from '../../shared/i18n'

/** Au-delà, la liste se découpe en tranches repliables. */
export const GROUP_FROM = 100
export const GROUP_SIZE = 50

export interface NovelRow {
  chapter: Chapter
  /** Le numéro affiché à gauche */
  label: string
  name: string
  /** Date, groupe de traduction, titre d'origine */
  meta: string
  current: boolean
  done: boolean
  isNew: boolean
  selected: boolean
  bookmarked: boolean
  /** Part lue du chapitre en cours, de 0 à 1 */
  progress: number
  /** Enregistré pour une lecture sans connexion */
  offline: boolean
  /** Dans la file de téléchargement : en attente, ou le pourcentage reçu */
  downloading: 'queued' | number | null
  open: (e: React.MouseEvent) => void
  menu: (e: React.MouseEvent) => void
}

export function NovelItem({ row }: { row: NovelRow }) {
  const { chapter, label, name, meta, current, done, isNew, selected, bookmarked, progress, offline, downloading } = row
  const partial = current && progress > 0 && progress < 1
  return (
    <li id={`chapter-${chapter.id}`} style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 68px' }}>
      <button
        type="button"
        onClick={row.open}
        onContextMenu={row.menu}
        className={`group relative flex min-h-[68px] w-full items-center gap-4 rounded-xl px-3 py-2.5 text-left transition hover:bg-soft ${
          selected ? '!bg-accent/12' : current ? 'bg-accent/[0.07]' : ''
        }`}
      >
        {/* Un liseré à gauche marque le chapitre en cours */}
        <span className={`absolute top-3 bottom-3 left-0 w-[3px] rounded-full transition ${current ? 'bg-accent' : 'bg-transparent'}`} />
        <span
          className={`w-14 shrink-0 text-right text-xl leading-none font-extrabold tracking-tight tabular-nums ${
            current ? 'text-accent' : done ? 'text-muted/50' : 'text-ink/70'
          }`}
        >
          {label}
        </span>
        <span aria-hidden className="h-9 w-px shrink-0 bg-line" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={`truncate font-semibold ${done ? 'text-muted' : ''}`}>{name}</span>
            {isNew && <span title={t('New chapters')} className="size-2 shrink-0 rounded-full bg-emerald-500" />}
          </span>
          {meta && <span className="block truncate text-xs text-muted">{meta}</span>}
          {partial && (
            <span className="mt-1.5 flex items-center gap-2">
              <span className="h-1 w-32 overflow-hidden rounded-full bg-softer">
                <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(progress * 100)}%` }} />
              </span>
              <span className="text-[11px] font-semibold text-muted">{t('{percent}% read', { percent: Math.round(progress * 100) })}</span>
            </span>
          )}
        </span>
        <span className="flex min-w-12 shrink-0 items-center justify-end gap-2">
          {downloading !== null && !offline && (
            <span
              title={downloading === 'queued' ? t('Waiting to download') : t('In progress')}
              className="flex items-center gap-1 text-[11px] font-bold text-accent tabular-nums"
            >
              <Icon name={downloading === 'queued' ? 'clock' : 'download'} size={14} />
              {downloading !== 'queued' && `${downloading} %`}
            </span>
          )}
          {offline && (
            <span title={t('Available on this PC')} aria-label={t('Available on this PC')} className="text-emerald-600 dark:text-emerald-400">
              <Icon name="drive" size={15} />
            </span>
          )}
          {bookmarked && <Icon name="bookmark" size={15} filled className="text-accent" />}
          {done && <Icon name="check" size={16} className="text-muted" />}
        </span>
      </button>
    </li>
  )
}

/** L'en-tête d'une tranche : les numéros qu'elle couvre et combien sont lus. */
export function NovelGroup({ from, to, read, total, open, onToggle }: {
  from: string
  to: string
  read: number
  total: number
  open: boolean
  onToggle: () => void
}) {
  return (
    <li className="mt-2 first:mt-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-bold tracking-wide text-muted uppercase transition hover:bg-soft hover:text-ink"
      >
        <Icon name={open ? 'down' : 'forward'} size={14} />
        <span className="tabular-nums">{from === to ? from : `${from} – ${to}`}</span>
        <span className="flex-1" />
        <span className="font-semibold normal-case tabular-nums">
          {read} / {total}
        </span>
        <span className="h-1 w-16 overflow-hidden rounded-full bg-softer">
          <span className="block h-full rounded-full bg-accent/70" style={{ width: `${(read / total) * 100}%` }} />
        </span>
      </button>
    </li>
  )
}
