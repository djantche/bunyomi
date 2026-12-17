'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { Kind, MangaItem, Source } from '../../../shared/types'
import { Cover } from '@/components/manga'
import { SourceIcon } from '@/components/source'
import { useAction, useSettings, useToast } from '@/components/shell'
import { Button, Chip, Disclosure, Empty, Input, Page, Spinner } from '@/components/ui'
import { call, toAppError } from '@/lib/api'
import { mangaHref, sourceHref } from '@/lib/format'
import { t } from '../../../shared/i18n'
import { sourceInSpace, spaceOf } from '../../../shared/space'

interface Row {
  source: Source
  items?: MangaItem[]
  error?: string
}

// Conservé d'une visite à l'autre : revenir d'une fiche ne relance pas la recherche
let cache: { query: string; space: Kind | null; rows: Row[] } = { query: '', space: null, rows: [] }

export default function SearchPage() {
  const router = useRouter()
  const params = useSearchParams()
  const query = params.get('q') ?? ''
  const { settings } = useSettings()
  const space = spaceOf(settings)
  const run = useAction()
  const toast = useToast()
  const [text, setText] = useState(query)
  const [rows, setRows] = useState<Row[]>(cache.query === query && cache.space === space ? cache.rows : [])
  const [history, setHistory] = useState<string[]>([])
  const [noSources, setNoSources] = useState(false)
  const generation = useRef(0)

  useEffect(() => {
    call('search.history').then(setHistory, () => {})
  }, [query])

  useEffect(() => {
    setText(query)
    const current = ++generation.current
    if (!query) return setRows([])
    if (cache.query === query && cache.space === space && cache.rows.length && cache.rows.every((r) => r.items || r.error)) return setRows(cache.rows)
    run(async () => {
      const sources = (await call('sources.list'))
        .filter((s) => (s.enabled || s.pinned) && !s.isBroken)
        .filter((s) => !(settings.disableNsfw && s.contentType === 'HENTAI'))
        .filter((s) => sourceInSpace(s.contentType, space))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.usedAt - a.usedAt)
      setNoSources(sources.length === 0)
      let next: Row[] = sources.map((source) => ({ source }))
      const publish = (name: string, patch: Partial<Row>) => {
        next = next.map((r) => (r.source.name === name ? { ...r, ...patch } : r))
        if (generation.current !== current) return
        cache = { query, space, rows: next }
        setRows(next)
      }
      setRows(next)
      let index = 0
      const worker = async () => {
        while (index < sources.length && generation.current === current) {
          const { name } = sources[index++]
          try {
            const items = await call('source.list', name, 0, 'RELEVANCE', { query })
            publish(name, { items: items.filter((m) => !(settings.disableNsfw && m.contentRating === 'ADULT')) })
          } catch (error) {
            publish(name, { error: toAppError(error).message })
          }
        }
      }
      await Promise.all(Array.from({ length: 4 }, worker))
    })
    return () => {
      generation.current++
    }
  }, [query, space])

  const submit = (value: string) => {
    const q = value.trim()
    if (!q) return
    if (/^https?:\/\//i.test(q)) {
      return run(async () => {
        const manga = await call('manga.resolveLink', q)
        if (manga) router.push(mangaHref(manga.id))
        else toast(t('No source recognises this link.'))
      })
    }
    run(() => call('search.remember', q))
    router.replace(`/search/?q=${encodeURIComponent(q)}`)
  }

  const pending = rows.filter((r) => !r.items && !r.error).length
  const failed = rows.filter((r) => r.error)
  const found = rows.filter((r) => r.items?.length)

  return (
    <Page title={t('Search')} subtitle={t('In your sources, or paste the link of a manga.')}>
      <form
        className="mb-6 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          submit(text)
        }}
      >
        <Input autoFocus className="!h-12 min-w-0 flex-1 !rounded-2xl text-base" placeholder={t('Title, author or link')} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="primary" icon="search" className="!h-12 !rounded-2xl">
          {t('Search')}
        </Button>
      </form>
      {!query && history.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {history.map((q) => (
            <Chip key={q} onClick={() => submit(q)}>
              {q}
            </Chip>
          ))}
        </div>
      )}
      {query && noSources && (
        <Empty icon="compass" title={t('No source enabled')}>
          <Link href="/explore/" className="font-semibold text-accent">
            {t('Choose sources')}
          </Link>
        </Empty>
      )}
      {pending > 0 && (
        <p className="mb-6 text-xs font-semibold text-muted">
          {t('Searching: {done}/{total} sources', { done: rows.length - pending, total: rows.length })}
        </p>
      )}
      {found.map(({ source, items }) => (
        <section key={source.name} className="mb-10">
          <div className="mb-4 flex items-center gap-3">
            <SourceIcon source={source} favicon small />
            <h2 className="flex-1 font-bold">{source.title}</h2>
            <Link href={sourceHref(source.name, `&q=${encodeURIComponent(query)}`)} className="text-xs font-bold text-accent">
              {t('See all')}
            </Link>
          </div>
          <ul className="flex gap-4 overflow-x-auto pb-2">
            {items!.slice(0, 20).map((manga) => (
              <li key={manga.id} className="w-36 shrink-0">
                <Link href={mangaHref(manga.id)} className="block rounded-2xl">
                  <Cover manga={manga} />
                  <p className="mt-2 line-clamp-2 text-xs leading-snug font-bold">{manga.title}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {query && !noSources && pending === 0 && found.length === 0 && rows.length > 0 && <Empty icon="search" title={t('No results')} />}
      {query && rows.length === 0 && !noSources && <Spinner />}
      {failed.length > 0 && pending === 0 && (
        <Disclosure className="text-xs text-muted" summary={t('{n} source(s) failed', { n: failed.length })}>
          <ul className="selectable mt-2 flex flex-col gap-1">
            {failed.map((r) => (
              <li key={r.source.name}>
                <Link href={sourceHref(r.source.name, `&q=${encodeURIComponent(query)}`)} className="font-bold hover:text-accent">
                  {r.source.title}
                </Link>{' '}
                : {r.error}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </Page>
  )
}
