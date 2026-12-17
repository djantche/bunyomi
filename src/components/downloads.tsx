'use client'

// Choix manuel des chapitres à télécharger.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Chapter, Details } from '../../shared/types'
import { chapterFacts, coverage, isCovered, type ChapterFacts } from '../../shared/chapters'
import { call, useQuery } from '@/lib/api'
import { chapterTitle, formatDate } from '@/lib/format'
import { Icon } from './icons'
import { useAction } from './shell'
import { Button, Checkbox, ErrorView, Input, Modal, Select, Spinner } from './ui'
import { t } from '../../shared/i18n'

/**
 * [after] : les chapitres de fichiers importés dont ce manga est la suite. Ce qu'ils couvrent déjà est signalé,
 * et le reste est coché d'avance.
 */
export function DownloadDialog({ mangaId, after, onClose }: { mangaId: string; after?: ChapterFacts[]; onClose: () => void }) {
  const query = useQuery(() => call('manga.details', mangaId), [mangaId])
  if (!query.data) {
    return (
      <Modal title={t('Download')} onClose={onClose}>
        {query.error ? <ErrorView error={query.error} onRetry={query.reload} /> : <Spinner />}
      </Modal>
    )
  }
  return <Picker details={query.data} after={after} onClose={onClose} />
}

function Picker({ details, after, onClose }: { details: Details; after?: ChapterFacts[]; onClose: () => void }) {
  const run = useAction()
  const { manga, history, downloaded, prefs } = details
  const everything = manga.chapters ?? []
  const branches = [...new Set(everything.map((c) => c.branch ?? null))]
  const reading = everything.find((c) => c.id === history?.chapterId)
  const [branch, setBranch] = useState<string | null>(
    prefs.branch !== undefined && branches.includes(prefs.branch) ? prefs.branch : (reading?.branch ?? branches[0] ?? null),
  )
  const [search, setSearch] = useState('')
  const anchor = useRef<string | null>(null)
  const shift = useRef(false)

  const chapters = useMemo(() => everything.filter((c) => (c.branch ?? null) === branch), [everything, branch])
  const saved = new Set(downloaded)
  const available = chapters.filter((c) => !saved.has(c.id))
  // Suite de fichiers importés : ce qu'ils contiennent déjà, et ce qui vient après
  const owned = useMemo(() => {
    if (!after) return null
    const facts = chapters.map((c) => chapterFacts(c))
    const reach = coverage(after, facts)
    return new Map(chapters.map((c, i) => [c.id, isCovered(reach, facts[i])]))
  }, [after, chapters])
  const sequel = owned ? available.filter((c) => owned.get(c.id) === false) : []
  const unsure = owned ? chapters.filter((c) => owned.get(c.id) === null).length : 0
  const [selected, setSelected] = useState<Set<string>>(() => new Set(sequel.map((c) => c.id)))
  // La liste s'ouvre sur le premier chapitre qui manque, pas sur ceux que vos fichiers contiennent déjà
  const firstMissing = useRef(sequel[0]?.id)
  useEffect(() => {
    if (firstMissing.current) document.getElementById(`pick-${firstMissing.current}`)?.scrollIntoView({ block: 'center' })
  }, [])
  const readIndex = chapters.findIndex((c) => c.id === history?.chapterId)
  const unread = chapters.slice(Math.max(readIndex, 0)).filter((c) => !saved.has(c.id))
  const shown = chapters.filter((c) => chapterTitle(c).toLowerCase().includes(search.trim().toLowerCase()))

  const choose = (list: Chapter[]) => setSelected(new Set(list.map((c) => c.id)))
  const toggle = (chapter: Chapter, on: boolean) => {
    const next = new Set(selected)
    const from = shown.findIndex((c) => c.id === anchor.current)
    // Maj + clic étend le choix depuis le dernier chapitre cliqué
    const range = shift.current && from >= 0 ? shown.slice(Math.min(from, shown.indexOf(chapter)), Math.max(from, shown.indexOf(chapter)) + 1) : [chapter]
    for (const c of range) if (on && !saved.has(c.id)) next.add(c.id)
    else next.delete(c.id)
    anchor.current = chapter.id
    setSelected(next)
  }
  const download = () =>
    run(async () => {
      // Dans l'ordre de lecture, quel que soit l'ordre des clics
      await call('downloads.add', manga.id, everything.filter((c) => selected.has(c.id)).map((c) => c.id))
      onClose()
    }, t('{n} chapter(s) queued', { n: selected.size }))

  return (
    <Modal
      title={`${t('Download')} · ${manga.title}`}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="mr-auto self-center text-xs font-semibold text-muted">
            {t('{n} of {total} selected', { n: selected.size, total: chapters.length })}
          </span>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" icon="download" disabled={!selected.size} onClick={download}>
            {t('Download')}
          </Button>
        </>
      }
    >
      <div className="sticky top-0 z-10 flex flex-col gap-2.5 bg-raised px-1 pt-1 pb-3">
        <div className="flex flex-wrap gap-2">
          <Input autoFocus className="!h-9 min-w-40 flex-1" placeholder={t('Search a chapter')} value={search} onChange={(e) => setSearch(e.target.value)} />
          {branches.length > 1 && (
            <Select
              small
              label={t('Translation')}
              value={branch}
              onChange={(next) => {
                setBranch(next)
                setSelected(new Set())
              }}
              options={branches.map((b) => ({ value: b, label: b ?? t('Default') }))}
            />
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {owned && (
            <Button small variant="primary" disabled={!sequel.length} onClick={() => choose(sequel)}>
              {t('What comes next')} ({sequel.length})
            </Button>
          )}
          <Button small disabled={!available.length} onClick={() => choose(available)}>{t('All')} ({available.length})</Button>
          <Button small disabled={!unread.length} onClick={() => choose(unread)}>{t('Unread')} ({unread.length})</Button>
          <Button small disabled={!unread.length} onClick={() => choose(unread.slice(0, 5))}>{t('Next 5')}</Button>
          <Button small disabled={!unread.length} onClick={() => choose(unread.slice(0, 10))}>{t('Next 10')}</Button>
          {/* Un chapitre de roman se télécharge vite : on en prend volontiers davantage */}
          {unread.length > 10 && chapters.length > 100 && (
            <Button small onClick={() => choose(unread.slice(0, 50))}>{t('Next 50')}</Button>
          )}
          <Button small variant="ghost" onClick={() => setSelected(new Set())} disabled={!selected.size}>{t('None')}</Button>
        </div>
        {unsure > 0 && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
            {t('Your files are volumes, and this source does not say which volume each chapter belongs to: tick the first chapter you are missing, then Shift + click the last one.')}
          </p>
        )}
        <p className="text-[11px] text-muted">
          {available.length ? t('Tick a chapter, then Shift + click another to take the whole range.') : t('All chapters are already downloaded.')}
        </p>
      </div>
      <ul className="flex min-h-40 flex-col gap-0.5" onClickCapture={(e) => (shift.current = e.shiftKey)}>
        {shown.map((chapter) => {
          const have = saved.has(chapter.id)
          const inFiles = owned?.get(chapter.id) === true
          return (
            <li key={chapter.id} id={`pick-${chapter.id}`} style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 48px' }}>
              <Checkbox
                className={`min-h-12 w-full rounded-xl px-3 py-1.5 hover:bg-soft ${selected.has(chapter.id) ? '!bg-accent/10' : ''}`}
                checked={have || selected.has(chapter.id)}
                disabled={have}
                onChange={(on) => toggle(chapter, on)}
              >
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-semibold ${inFiles ? 'text-muted' : ''}`}>{chapterTitle(chapter)}</span>
                  <span className="block truncate text-xs text-muted">
                    {[formatDate(chapter.uploadDate), chapter.scanlator, have && t('Already downloaded'), inFiles && t('Already in your files')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {have && <Icon name="check" size={15} className="text-emerald-500" />}
                {chapter.id === history?.chapterId && <span className="text-[11px] font-bold text-accent">{t('In progress')}</span>}
              </Checkbox>
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}
