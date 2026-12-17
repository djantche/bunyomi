'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { DownloadJob, MangaItem } from '../../../shared/types'
import { RemoveDialog } from '@/components/library'
import { Cover } from '@/components/manga'
import { useAction } from '@/components/shell'
import { Button, Empty, IconButton, Page, Spinner } from '@/components/ui'
import { call, useQuery } from '@/lib/api'
import { formatBytes, formatEta, mangaHref } from '@/lib/format'
import { t, tn, tx } from '../../../shared/i18n'

const STATUS = { queued: 'Waiting', running: 'In progress', paused: 'Paused', done: 'Completed', error: 'Failed' }

/** Ce que fait le lot en cours, en clair : une attente sans explication donne l'impression que rien n'avance. */
function activity(job: DownloadJob): string {
  switch (job.phase) {
    case 'listing':
      return t('Getting the list of pages…')
    case 'images':
      return job.pagesTotal ? t('Page {done} of {total}', { done: job.pagesDone, total: job.pagesTotal }) : t('Getting the list of pages…')
    case 'packing':
      return t('Creating the archive…')
    case 'text':
      return t('Getting the text…')
    case 'pictures':
      return t('Image {done} of {total}', { done: job.pagesDone, total: job.pagesTotal })
    case 'retrying':
      return t('New attempt {detail}', { detail: job.retry ?? '' })
    default:
      return t('Starting…')
  }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex flex-col">
      <span className="text-[10px] font-bold tracking-wide text-muted uppercase">{label}</span>
      <span className="text-sm font-bold tabular-nums">{value}</span>
    </span>
  )
}

function RunningDetails({ job }: { job: DownloadJob }) {
  const stalled = job.phase === 'images' && job.speed === 0
  return (
    <div className="mt-3 rounded-xl bg-soft/70 p-3">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-semibold">
          {job.chapterTitle && <span className="text-ink">{job.chapterTitle} · </span>}
          <span className={job.phase === 'retrying' ? 'text-amber-600 dark:text-amber-400' : 'text-muted'}>{activity(job)}</span>
        </span>
        <span className="shrink-0 font-bold text-accent tabular-nums">{Math.round(job.current * 100)} %</span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-softer">
        <div className="h-full rounded-full bg-accent/70 transition-all" style={{ width: `${job.current * 100}%` }} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t('Speed')} value={`${formatBytes(job.speed)}/s`} />
        <Stat label={t('Received')} value={formatBytes(job.bytes)} />
        <Stat label={t('Chapters')} value={`${job.done}/${job.total}`} />
        <Stat label={t('Time left')} value={job.eta === null ? '…' : formatEta(job.eta)} />
      </div>
      {stalled && <p className="mt-2 text-[11px] text-muted">{t('The site is slow to send the next page; the download goes on.')}</p>}
    </div>
  )
}

export default function DownloadsPage() {
  const run = useAction()
  const jobs = useQuery(() => call('downloads.jobs'), [], ['downloads'])
  const library = useQuery(() => call('downloads.library'), [], ['downloads'])
  const [removing, setRemoving] = useState<MangaItem | null>(null)
  if (!jobs.data || !library.data) return <Spinner />
  return (
    <Page title={t('Downloads')} subtitle={t('To read without a connection.')}>
      {jobs.data.length === 0 && library.data.length === 0 && (
        <Empty icon="download" title={t('Nothing downloaded')}>
          <p>{t('On a manga page, choose “Download”.')}</p>
        </Empty>
      )}
      {jobs.data.length > 0 && (
        <section className="mb-10 flex flex-col gap-2">
          <div className="mb-1 flex items-center justify-between">
            <h2 className="text-sm font-bold text-muted">{t('Queue')}</h2>
            <Button
              small
              variant="ghost"
              onClick={() =>
                run(async () => {
                  for (const j of jobs.data!) if (j.status === 'done') await call('downloads.cancel', j.id)
                })
              }
            >
              {t('Remove finished')}
            </Button>
          </div>
          {jobs.data.map((job) => (
            <div key={job.id} className="flex items-start gap-4 rounded-2xl border border-line p-3">
              <Cover manga={{ title: job.title, source: job.source, coverUrl: job.cover }} className="w-11 shrink-0 !rounded-lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{job.title}</p>
                <p className="truncate text-xs text-muted">
                  {tx(STATUS[job.status])} · {t('{done}/{total} chapters', { done: job.done, total: job.total })}
                  {job.error && <span className="text-red-500"> · {job.error}</span>}
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-softer">
                  <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${((job.done + job.current) / job.total) * 100}%` }} />
                </div>
                {job.status === 'running' && <RunningDetails job={job} />}
              </div>
              {(job.status === 'running' || job.status === 'queued') && (
                <IconButton icon="pause" label={t('Pause')} onClick={() => run(() => call('downloads.pause', job.id))} />
              )}
              {(job.status === 'paused' || job.status === 'error') && (
                <IconButton icon="play" label={t('Resume')} onClick={() => run(() => call('downloads.resume', job.id))} />
              )}
              <IconButton icon="close" label={t('Remove from queue')} onClick={() => run(() => call('downloads.cancel', job.id))} />
            </div>
          ))}
        </section>
      )}
      {library.data.length > 0 && (
        <section>
          <h2 className="mb-3 text-sm font-bold text-muted">
            {t('Available offline')} · {formatBytes(library.data.reduce((s, x) => s + x.bytes, 0))}
          </h2>
          <ul className="grid gap-3 lg:grid-cols-2">
            {library.data.map(({ manga, chapters, bytes }) => (
              <li key={manga.id} className="flex items-center gap-4 rounded-2xl border border-line p-3">
                <Link href={mangaHref(manga.id)} className="flex min-w-0 flex-1 items-center gap-4">
                  <Cover manga={manga} className="w-14 shrink-0 !rounded-xl" />
                  <div className="min-w-0">
                    <p className="truncate font-bold">{manga.title}</p>
                    <p className="text-xs text-muted">
                      {tn(chapters, '{n} chapter', '{n} chapters')} · {formatBytes(bytes)}
                    </p>
                  </div>
                </Link>
                <IconButton icon="trash" label={t('Remove…')} onClick={() => setRemoving(manga)} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {removing && <RemoveDialog manga={removing} onClose={() => setRemoving(null)} onDone={library.reload} />}
    </Page>
  )
}
