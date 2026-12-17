'use client'

import { useMemo, useState } from 'react'
import type { MangaItem } from '../../../shared/types'
import { ImportDialog, RemoveDialog, type Scan } from '@/components/library'
import { MangaCollection, ViewSwitch } from '@/components/manga'
import { useAction } from '@/components/shell'
import { Icon } from '@/components/icons'
import { Button, Empty, ErrorView, IconButton, Input, Page, Segmented, Select, Spinner } from '@/components/ui'
import { call, useQuery } from '@/lib/api'
import { getLocale, t } from '../../../shared/i18n'

type Origin = 'all' | 'imported' | 'downloaded'
type Reading = 'all' | 'unread' | 'reading' | 'finished'
type Status = 'all' | 'ongoing' | 'finished'
type Sort = 'added' | 'title' | 'progress' | 'chapters'

interface Filters {
  search: string
  origin: Origin
  reading: Reading
  status: Status
  sort: Sort
}

const NO_FILTERS: Filters = { search: '', origin: 'all', reading: 'all', status: 'all', sort: 'added' }
// Gardés le temps de la session : revenir d'une fiche retrouve la liste comme on l'a laissée
let remembered = NO_FILTERS

const FINISHED = 0.999
const readingOf = (m: MangaItem): Exclude<Reading, 'all'> => (m.percent < 0 ? 'unread' : m.percent >= FINISHED ? 'finished' : 'reading')

function applyFilters(items: MangaItem[], f: Filters): MangaItem[] {
  const words = f.search.trim().toLowerCase()
  const shown = items.filter((m) => {
    if (f.origin === 'imported' && m.source !== 'LOCAL') return false
    if (f.origin === 'downloaded' && m.source === 'LOCAL') return false
    if (f.reading !== 'all' && readingOf(m) !== f.reading) return false
    if (f.status === 'ongoing' && m.state !== 'ONGOING') return false
    if (f.status === 'finished' && m.state !== 'FINISHED') return false
    return !words || [m.title, m.originalTitle, ...m.altTitles, ...m.authors].some((x) => x?.toLowerCase().includes(words))
  })
  if (f.sort === 'title') shown.sort((a, b) => a.title.localeCompare(b.title, getLocale(), { numeric: true }))
  if (f.sort === 'progress') shown.sort((a, b) => b.percent - a.percent)
  if (f.sort === 'chapters') shown.sort((a, b) => b.chapterCount - a.chapterCount)
  return shown
}

export default function LocalPage() {
  const run = useAction()
  const query = useQuery(() => call('local.list'), [], ['library'])
  const [checking, setChecking] = useState(false)
  const missing = query.data?.filter((m) => m.missing) ?? []
  const [scan, setScan] = useState<Scan | null>(null)
  const [scanning, setScanning] = useState(false)
  const [removing, setRemoving] = useState<MangaItem | null>(null)
  const [filters, setFiltersState] = useState(remembered)
  const setFilters = (patch: Partial<Filters>) =>
    setFiltersState((f) => {
      remembered = { ...f, ...patch }
      return remembered
    })
  const items = query.data
  const shown = useMemo(() => (items ? applyFilters(items, filters) : []), [items, filters])
  const count = (origin: Origin) => applyFilters(items ?? [], { ...filters, origin, sort: 'added' }).length
  const filtered = filters.search || filters.origin !== 'all' || filters.reading !== 'all' || filters.status !== 'all'

  const importFolder = async () => {
    setScanning(true)
    await run(async () => setScan(await call('local.scan')))
    setScanning(false)
  }
  const importFiles = () =>
    run(async () => {
      if (await call('local.import')) query.reload()
    })

  return (
    <Page
      title={t('On this PC')}
      subtitle={t('Your downloads, CBZ, CBR and ZIP archives, image folders and EPUB and PDF books.')}
      toolbar={
        !!items?.length && (
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="!h-10 w-56"
          placeholder={t('Title, author…')}
          aria-label={t('Search')}
          value={filters.search}
          onChange={(e) => setFilters({ search: e.target.value })}
        />
        <Segmented
          label={t('Origin')}
          value={filters.origin}
          onChange={(origin) => setFilters({ origin })}
          options={[
            { value: 'all', label: `${t('All')} · ${count('all')}` },
            { value: 'imported', label: `${t('Imported')} · ${count('imported')}` },
            { value: 'downloaded', label: `${t('Downloaded')} · ${count('downloaded')}` },
          ]}
        />
        <Select
          small
          label={t('Reading')}
          value={filters.reading}
          onChange={(reading) => setFilters({ reading })}
          options={[
            { value: 'all', label: t('All reading states') },
            { value: 'unread', label: t('Not started|filter') },
            { value: 'reading', label: t('Being read') },
            { value: 'finished', label: t('Read to the end') },
          ]}
        />
        <Select
          small
          label={t('Status')}
          value={filters.status}
          onChange={(status) => setFilters({ status })}
          options={[
            { value: 'all', label: t('Any status') },
            { value: 'ongoing', label: t('Ongoing') },
            { value: 'finished', label: t('Completed') },
          ]}
        />
        <Select
          small
          label={t('Sort')}
          value={filters.sort}
          onChange={(sort) => setFilters({ sort })}
          options={[
            { value: 'added', label: t('Recently added') },
            { value: 'title', label: t('Title (A–Z)') },
            { value: 'progress', label: t('Most read') },
            { value: 'chapters', label: t('Most chapters') },
          ]}
        />
        {filtered && (
          <Button small variant="ghost" icon="close" onClick={() => setFilters({ ...NO_FILTERS, sort: filters.sort })}>
            {t('Clear filters')}
          </Button>
        )}
      </div>
        )
      }
      actions={
        <>
          <Button variant="primary" icon="folder" onClick={importFolder} disabled={scanning}>
            {t('Import a folder')}
          </Button>
          <Button icon="plus" onClick={importFiles}>
            {t('Import files')}
          </Button>
          <IconButton
            icon="refresh"
            label={t('Check files')}
            className={checking ? 'animate-spin' : ''}
            disabled={checking}
            onClick={async () => {
              setChecking(true)
              await run(async () => {
                const r = await call('library.sync')
                query.reload()
                return r
              })
              setChecking(false)
            }}
          />
          <ViewSwitch />
        </>
      }
    >
      {scanning && <Spinner label={t('Looking for manga')} />}
      {missing.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-700 dark:text-amber-400">
          <Icon name="warning" />
          <span className="flex-1">
            {missing.length === 1 ? t('The files of “{title}” cannot be found.', { title: missing[0].title }) : t('The files of {n} manga cannot be found.', { n: missing.length })}{' '}{t('They may have been moved or renamed.')}
          </span>
          {missing.length === 1 && (
            <Button small onClick={() => setRemoving(missing[0])}>
              {t('Remove')}
            </Button>
          )}
        </div>
      )}
      {query.error ? (
        <ErrorView error={query.error} onRetry={query.reload} />
      ) : !query.data ? (
        <Spinner />
      ) : query.data.length === 0 ? (
        <Empty icon="folder" title={t('No manga on this PC')}>
          <p>{t('Choose the folder where you keep your manga: series are detected automatically.')}</p>
        </Empty>
      ) : (
        <>
        {shown.length === 0 ? (
          <Empty icon="search" title={t('No manga match these filters')} />
        ) : (
        <MangaCollection
          items={shown}
          showSource
          menu={(manga) => [{ label: t('Remove…'), icon: 'trash', danger: true, onSelect: () => setRemoving(manga) }]}
        />
        )}
        </>
      )}
      {scan && <ImportDialog scan={scan} onClose={() => setScan(null)} onDone={query.reload} />}
      {removing && <RemoveDialog manga={removing} onClose={() => setRemoving(null)} onDone={query.reload} />}
    </Page>
  )
}
