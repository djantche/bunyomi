'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import type { Source } from '../../../shared/types'
import { SourceIcon } from '@/components/source'
import { useAction, useSettings } from '@/components/shell'
import { Button, Empty, ErrorView, IconButton, Input, Page, Select, Spinner, Tabs, Toggle } from '@/components/ui'
import { call, useQuery } from '@/lib/api'
import { label, languageName, sourceHref } from '@/lib/format'
import { getLocale, t } from '../../../shared/i18n'
import { sourceInSpace, spaceOf } from '../../../shared/space'

const PAGE = 120

export default function ExplorePage() {
  const { settings } = useSettings()
  const run = useAction()
  const query = useQuery(() => call('sources.list'), [])
  const [tab, setTab] = useState<'mine' | 'catalog'>('mine')
  const [search, setSearch] = useState('')
  const [language, setLanguage] = useState<string>(getLocale())
  const [type, setType] = useState('')
  const [limit, setLimit] = useState(PAGE)

  const available = useMemo(
    () =>
      (query.data ?? []).filter(
        (s) => !(settings.disableNsfw && s.contentType === 'HENTAI') && !(settings.hideBroken && s.isBroken),
      ),
    [query.data, settings.disableNsfw, settings.hideBroken],
  )
  const languages = useMemo(
    () =>
      [...new Set(available.map((s) => s.locale))]
        .map((value) => ({ value: value || 'multi', label: languageName(value) }))
        .sort((a, b) => a.label.localeCompare(b.label, getLocale())),
    [available],
  )

  const needle = search.trim().toLowerCase()
  // Le catalogue montre tout, pour pouvoir y trouver une première source de romans ; « Mes sources » suit l'espace
  const space = spaceOf(settings)
  const mine = available
    .filter((s) => (s.enabled || s.pinned) && sourceInSpace(s.contentType, space) && s.title.toLowerCase().includes(needle))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.usedAt - a.usedAt || a.title.localeCompare(b.title))
  const catalog = available.filter(
    (s) =>
      s.title.toLowerCase().includes(needle) &&
      (language === '' || (s.locale || 'multi') === language) &&
      (type === '' || s.contentType === type),
  )

  const patch = (source: Source, change: { pinned?: boolean; enabled?: boolean }) =>
    run(async () => {
      await call('sources.update', [source.name], change)
      query.setData(query.data!.map((s) => (s.name === source.name ? { ...s, ...change } : s)))
    })

  return (
    <Page
      title={t('Explore')}
      subtitle={query.data ? t('{n} sources available', { n: available.length }) : t('Loading the catalogue')}
      actions={
        <>
          <Input
            placeholder={t('Search a source')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setLimit(PAGE)
            }}
          />
          <Tabs
            value={tab}
            onChange={setTab}
            options={[
              { value: 'mine', label: t('My sources') },
              { value: 'catalog', label: t('Catalogue') },
            ]}
          />
        </>
      }
    >
      {query.error ? (
        <ErrorView error={query.error} onRetry={query.reload} />
      ) : !query.data ? (
        <Spinner />
      ) : tab === 'mine' ? (
        mine.length === 0 ? (
          <Empty icon="compass" title={needle ? t('No matching source') : t('Choose your sources')}>
            <p>{t('Enable the sites you want from the catalogue.')}</p>
            <Button variant="primary" onClick={() => setTab('catalog')}>
              {t('Open the catalogue')}
            </Button>
          </Empty>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
            {mine.map((s) => (
              <li key={s.name} className="group relative">
                <Link href={sourceHref(s.name)} className="flex items-center gap-4 rounded-2xl border border-line p-4 transition hover:bg-soft">
                  <SourceIcon source={s} favicon />
                  <div className="min-w-0">
                    <p className="truncate font-bold">{s.title}</p>
                    <p className="truncate text-xs text-muted">
                      {languageName(s.locale)} · {label(s.contentType)}
                    </p>
                  </div>
                </Link>
                <IconButton
                  icon="pin"
                  label={s.pinned ? t('Unpin') : t('Pin')}
                  filled={s.pinned}
                  className={`absolute top-2 right-2 ${s.pinned ? 'text-accent' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
                  onClick={() => patch(s, { pinned: !s.pinned })}
                />
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
          <div className="mb-5 flex flex-wrap gap-2">
            <Select value={language} onChange={setLanguage} options={[{ value: '', label: t('All languages') }, ...languages]} />
            <Select
              value={type}
              onChange={setType}
              options={[
                { value: '', label: t('All types') },
                ...[...new Set(available.map((s) => s.contentType))].map((value) => ({ value, label: label(value) })),
              ]}
            />
          </div>
          <ul className="grid gap-x-6 lg:grid-cols-2">
            {catalog.slice(0, limit).map((s) => (
              <li key={s.name} className="flex items-center gap-4 border-b border-line py-3">
                <SourceIcon source={s} />
                <Link href={sourceHref(s.name)} className="min-w-0 flex-1 rounded-lg hover:text-accent">
                  <p className="truncate font-bold">{s.title}</p>
                  <p className="truncate text-xs text-muted">
                    {languageName(s.locale)} · {label(s.contentType)}
                    {s.isBroken && t(' · broken')}
                  </p>
                </Link>
                <IconButton icon="pin" label={s.pinned ? t('Unpin') : t('Pin')} filled={s.pinned} active={s.pinned} onClick={() => patch(s, { pinned: !s.pinned })} />
                <Toggle label={t('Enable {source}', { source: s.title })} checked={s.enabled} onChange={(enabled) => patch(s, { enabled })} />
              </li>
            ))}
          </ul>
          {catalog.length > limit && (
            <Button className="mx-auto mt-6 flex" onClick={() => setLimit(limit + PAGE)}>
              Afficher plus ({catalog.length - limit})
            </Button>
          )}
        </>
      )}
    </Page>
  )
}
