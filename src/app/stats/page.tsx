'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { Cover } from '@/components/manga'
import { useAction } from '@/components/shell'
import { Button, Empty, Page, Spinner, Tabs, useConfirm } from '@/components/ui'
import { call, useQuery } from '@/lib/api'
import { formatDuration, mangaHref } from '@/lib/format'
import { getLocale, t, tn } from '../../../shared/i18n'
import type { Stats, StatsStyle } from '../../../shared/types'

const STYLES: Record<StatsStyle, { label: () => string; color: string }> = {
  manga: { label: () => t('Manga'), color: 'var(--accent)' },
  webtoon: { label: () => t('Webtoon'), color: '#10b981' },
  comics: { label: () => t('Comics'), color: '#f59e0b' },
  other: { label: () => t('Other'), color: '#94a3b8' },
  local: { label: () => t('Local files'), color: '#0ea5e9' },
}

const parse = (day: string) => new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10))
const shortDate = (day: string) => parse(day).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' })

/** Regroupe les jours pour que le graphique reste lisible : par jour, par semaine ou par mois. */
function bins(days: Stats['days']): { label: string; ms: number }[] {
  if (days.length <= 31) return days.map((d) => ({ label: shortDate(d.day), ms: d.ms }))
  if (days.length <= 400) {
    const weeks: { label: string; ms: number }[] = []
    for (let i = 0; i < days.length; i += 7) {
      const part = days.slice(i, i + 7)
      weeks.push({ label: `${shortDate(part[0].day)} – ${shortDate(part.at(-1)!.day)}`, ms: part.reduce((n, d) => n + d.ms, 0) })
    }
    return weeks
  }
  const months = new Map<string, number>()
  for (const d of days) months.set(d.day.slice(0, 7), (months.get(d.day.slice(0, 7)) ?? 0) + d.ms)
  return [...months].map(([month, ms]) => ({
    label: parse(`${month}-01`).toLocaleDateString(getLocale(), { month: 'long', year: 'numeric' }),
    ms,
  }))
}

function Tile({ name, value, hint }: { name: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-3xl bg-soft/60 p-5 ring-1 ring-line">
      <p className="text-xs font-bold text-muted">{name}</p>
      <p className="mt-1 text-2xl font-extrabold tracking-tight">{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-muted">{hint}</p>}
    </div>
  )
}

function Card({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-3xl bg-soft/60 p-5 ring-1 ring-line ${className}`}>
      <h2 className="mb-4 text-sm font-extrabold">{title}</h2>
      {children}
    </section>
  )
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
        active ? 'bg-accent text-white' : 'bg-soft text-muted hover:bg-softer hover:text-ink'
      }`}
    >
      {children}
    </button>
  )
}

function Chart({ days }: { days: Stats['days'] }) {
  const data = bins(days)
  const peak = Math.max(1, ...data.map((d) => d.ms))
  return (
    <div>
      <div className="flex h-44 items-stretch gap-1" role="img" aria-label={t('Reading time per day')}>
        {data.map((d, i) => (
          <div key={i} title={`${d.label} : ${formatDuration(d.ms)}`} className="group flex min-w-0.5 flex-1 items-end">
            <div
              className={`w-full rounded-t-md transition ${d.ms ? 'bg-accent/75 group-hover:bg-accent' : 'bg-softer'}`}
              style={{ height: d.ms ? `${Math.max(4, (d.ms / peak) * 100)}%` : '2px' }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted">
        <span>{data[0]?.label.split(' – ')[0]}</span>
        <span>{t('Peak: {time}', { time: formatDuration(peak) })}</span>
        <span>{data.at(-1)?.label.split(' – ').at(-1)}</span>
      </div>
    </div>
  )
}

function Weekdays({ values }: { values: number[] }) {
  const peak = Math.max(1, ...values)
  return (
    <div className="flex h-44 items-stretch gap-3">
      {values.map((ms, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-2" title={`${new Date(2024, 0, 1 + i).toLocaleDateString(getLocale(), { weekday: 'long' })} : ${formatDuration(ms)}`}>
          <div className="flex w-full flex-1 items-end">
            <div className={`w-full rounded-t-md ${ms ? 'bg-accent/75' : 'bg-softer'}`} style={{ height: ms ? `${Math.max(4, (ms / peak) * 100)}%` : '2px' }} />
          </div>
          <span className="text-xs font-semibold text-muted">{new Date(2024, 0, 1 + i).toLocaleDateString(getLocale(), { weekday: 'narrow' })}</span>
        </div>
      ))}
    </div>
  )
}

function Styles({ styles }: { styles: Stats['styles'] }) {
  const total = Math.max(1, styles.reduce((n, s) => n + s.ms, 0))
  if (!styles.length) return <p className="text-muted">{t('Nothing to show.')}</p>
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-softer">
        {styles.map((s) => (
          <div key={s.style} style={{ width: `${(s.ms / total) * 100}%`, background: STYLES[s.style].color }} title={`${STYLES[s.style].label()} : ${formatDuration(s.ms)}`} />
        ))}
      </div>
      <ul className="mt-4 flex flex-col gap-2.5">
        {styles.map((s) => (
          <li key={s.style} className="flex items-center gap-3 text-sm">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: STYLES[s.style].color }} />
            <span className="flex-1 font-semibold">{STYLES[s.style].label()}</span>
            <span className="text-xs text-muted">{tn(s.series, '{n} series|one', '{n} series')}</span>
            <span className="w-14 text-right font-semibold">{Math.round((s.ms / total) * 100)} %</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function StatsPage() {
  const confirm = useConfirm()
  const run = useAction()
  const [days, setDays] = useState(30)
  const [style, setStyle] = useState<StatsStyle | null>(null)
  const [genre, setGenre] = useState<string | null>(null)
  // Le panneau des filtres reste comme on l'a laissé ; replié par défaut
  const [showFilters, setShowFilters] = useState(false)
  useEffect(() => setShowFilters(localStorage.getItem('statsFilters') === 'open'), [])
  const toggleFilters = (open: boolean) => {
    setShowFilters(open)
    localStorage.setItem('statsFilters', open ? 'open' : 'closed')
  }
  const query = useQuery(() => call('stats.get', days, style, genre), [days, style, genre])
  // Changer de filtre garde le dernier affichage au lieu de clignoter
  const last = useRef<Stats | null>(null)
  if (query.data) last.current = query.data
  const data = query.data ?? last.current
  const filtered = !!style || !!genre
  const genres = data ? (genre && !data.genres.some((g) => g.key === genre) ? [{ key: genre, title: genre, ms: 0, series: 0 }, ...data.genres] : data.genres) : []
  const topGenre = genres.at(0)?.ms || 1
  const best = data?.manga.at(0)?.ms || 1

  return (
    <Page
      title={t('Statistics')}
      subtitle={t('Your reading time, kept on this PC.')}
      actions={
        <Tabs
          value={days}
          onChange={setDays}
          options={[
            { value: 7, label: t('7 days') },
            { value: 30, label: t('30 days') },
            { value: 365, label: t('1 year') },
            { value: 0, label: t('All') },
          ]}
        />
      }
    >
      {!data ? (
        <Spinner />
      ) : data.totalMs === 0 && !filtered ? (
        <Empty icon="chart" title={t('No reading over this period yet')} />
      ) : (
        <>
          <div className="mb-6">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={showFilters}
                onClick={() => toggleFilters(!showFilters)}
                className="inline-flex items-center gap-2 rounded-full bg-soft px-3.5 py-1.5 text-sm font-semibold transition hover:bg-softer"
              >
                <Icon name="filter" size={15} />
                {t('Filters')}
                {filtered && <span className="grid size-5 place-items-center rounded-full bg-accent text-[11px] font-bold text-white">{Number(!!style) + Number(!!genre)}</span>}
                <Icon name="down" size={14} className={`text-muted transition ${showFilters ? 'rotate-180' : ''}`} />
              </button>
              {/* Repliés, les filtres actifs restent visibles et se retirent d'un clic */}
              {!showFilters && style && (
                <Chip active onClick={() => setStyle(null)}>
                  <span className="size-2 rounded-full bg-white/80" />
                  {STYLES[style].label()}
                  <Icon name="close" size={13} />
                </Chip>
              )}
              {!showFilters && genre && (
                <Chip active onClick={() => setGenre(null)}>
                  {genres.find((g) => g.key === genre)?.title ?? genre}
                  <Icon name="close" size={13} />
                </Chip>
              )}
              {filtered && (
                <button
                  type="button"
                  onClick={() => {
                    setStyle(null)
                    setGenre(null)
                  }}
                  className="px-2 text-sm font-semibold text-muted hover:text-ink"
                >
                  {t('Reset')}
                </button>
              )}
            </div>
            {showFilters && (
              <div className="animate-fade mt-3 flex flex-col gap-4 rounded-3xl bg-soft/60 p-4 ring-1 ring-line">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-16 shrink-0 text-xs font-bold text-muted">{t('Style')}</span>
                  <Chip active={!style} onClick={() => setStyle(null)}>
                    {t('All styles')}
                  </Chip>
                  {data.styles.map((s) => (
                    <Chip key={s.style} active={style === s.style} onClick={() => setStyle(style === s.style ? null : s.style)}>
                      <span className="size-2 rounded-full" style={{ background: STYLES[s.style].color }} />
                      {STYLES[s.style].label()}
                    </Chip>
                  ))}
                  {style && !data.styles.some((s) => s.style === style) && (
                    <Chip active onClick={() => setStyle(null)}>
                      {STYLES[style].label()}
                    </Chip>
                  )}
                </div>
                {genres.length > 0 && (
                  <div className="flex items-start gap-2">
                    <span className="mt-2 w-16 shrink-0 text-xs font-bold text-muted">{t('Genre')}</span>
                    <div className="flex flex-wrap gap-2">
                      <Chip active={!genre} onClick={() => setGenre(null)}>
                        {t('All genres')}
                      </Chip>
                      {genres.map((g) => (
                        <Chip key={g.key} active={genre === g.key} onClick={() => setGenre(genre === g.key ? null : g.key)}>
                          {g.title}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {data.totalMs === 0 ? (
            <Empty icon="chart" title={t('No reading matches these filters')} />
          ) : (
            <>
              <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
                <Tile name={t('Reading time')} value={formatDuration(data.totalMs)} />
                <Tile name={t('Pages read')} value={data.totalPages.toLocaleString(getLocale())} />
                <Tile name={t('Series|plural')} value={data.series} />
                <Tile
                  name={t('Active days')}
                  value={data.activeDays}
                  hint={data.activeDays ? t('{time} per day on average', { time: formatDuration(data.totalMs / data.activeDays) }) : undefined}
                />
                <Tile
                  name={t('Streak')}
                  value={tn(data.streak.current, '{n} day', '{n} days')}
                  hint={t('Longest: {n}', { n: tn(data.streak.longest, '{n} day', '{n} days') })}
                />
                <Tile name={t('Best day')} value={data.best ? formatDuration(data.best.ms) : '–'} hint={data.best ? shortDate(data.best.day) : undefined} />
              </div>

              <div className="mb-6 grid gap-6 lg:grid-cols-3">
                <Card title={t('Reading time per day')} className="lg:col-span-2">
                  <Chart days={data.days} />
                </Card>
                <Card title={t('By style')}>
                  <Styles styles={data.styles} />
                </Card>
              </div>

              <div className="mb-8 grid gap-6 lg:grid-cols-3">
                <Card title={t('By day of the week')}>
                  <Weekdays values={data.weekdays} />
                </Card>
                <Card title={t('Top genres')} className="lg:col-span-2">
                  {genres.length === 0 ? (
                    <p className="text-muted">{t('Nothing to show.')}</p>
                  ) : (
                    <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
                      {genres.slice(0, 10).map((g) => (
                        <li key={g.key}>
                          <button type="button" onClick={() => setGenre(genre === g.key ? null : g.key)} className="block w-full text-left">
                            <span className="flex items-baseline justify-between gap-3 text-sm">
                              <span className="truncate font-semibold">{g.title}</span>
                              <span className="shrink-0 text-xs text-muted">{formatDuration(g.ms)}</span>
                            </span>
                            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-softer">
                              <span className="block h-full rounded-full bg-accent/80" style={{ width: `${Math.max(3, (g.ms / topGenre) * 100)}%` }} />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              <h2 className="mb-3 px-1 text-sm font-extrabold">{t('Most read')}</h2>
              <ul className="flex flex-col gap-1">
                {data.manga.map(({ manga, ms, pages }, i) => (
                  <li key={manga.id}>
                    <Link href={mangaHref(manga.id)} className="flex items-center gap-4 rounded-2xl p-2.5 hover:bg-soft">
                      <span className="w-6 shrink-0 text-center text-sm font-bold text-muted">{i + 1}</span>
                      <Cover manga={manga} className="w-10 shrink-0 !rounded-lg" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold">{manga.title}</span>
                        <span className="mt-1.5 block h-1 max-w-md overflow-hidden rounded-full bg-softer">
                          <span className="block h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, (ms / best) * 100)}%` }} />
                        </span>
                      </span>
                      {/* Un roman se lit au texte : il n'a pas de pages */}
                      {manga.kind === 'manga' && <span className="text-xs text-muted">{tn(pages, '{n} page', '{n} pages')}</span>}
                      <span className="w-28 shrink-0 text-right font-semibold whitespace-nowrap">{formatDuration(ms)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Button
            variant="danger"
            className="mt-8"
            onClick={async () => {
              if (await confirm({ title: t('Clear statistics?'), confirm: t('Clear'), danger: true }))
                run(async () => {
                  await call('stats.clear')
                  query.reload()
                })
            }}
          >
            {t('Clear statistics')}
          </Button>
        </>
      )}
    </Page>
  )
}
