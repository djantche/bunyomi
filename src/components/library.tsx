'use client'

import { useState } from 'react'
import type { ImportCandidate, ImportChoice, ImportSkipped } from '../../shared/types'
import { call, useQuery } from '@/lib/api'
import { formatBytes } from '@/lib/format'
import { useAction, useToast } from './shell'
import { Button, Checkbox, Input, Modal, Select, Spinner, Toggle } from './ui'
import { t, tn, tx } from '../../shared/i18n'

/** Retirer de la bibliothèque, en laissant choisir le sort des fichiers. */
export function RemoveDialog({ manga, chapterIds = null, onClose, onDone }: {
  manga: { id: string; title: string; source: string }
  /** null : tout le manga */
  chapterIds?: string[] | null
  onClose: () => void
  onDone: () => void
}) {
  const run = useAction()
  const toast = useToast()
  const files = useQuery(() => call('library.files', manga.id, chapterIds), [manga.id])
  const [deleteFiles, setDeleteFiles] = useState(false)
  const [busy, setBusy] = useState(false)
  const local = manga.source === 'LOCAL' && !chapterIds

  const confirm = async () => {
    setBusy(true)
    await run(async () => {
      const { failed } = await call('library.remove', manga.id, chapterIds, deleteFiles)
      if (failed.length) return toast(t('Could not move to the trash: {file}', { file: failed[0] }))
      toast(deleteFiles ? t('Removed, files moved to the trash') : t('Removed from the library'))
      onDone()
      onClose()
    })
    setBusy(false)
  }

  return (
    <Modal
      title={chapterIds ? t('Remove offline chapters') : t('Remove from library')}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant={deleteFiles ? 'danger' : 'primary'} onClick={confirm} disabled={busy || !files.data}>
            {deleteFiles ? t('Remove and delete') : t('Remove')}
          </Button>
        </>
      }
    >
      <p className="font-bold">{manga.title}</p>
      <p className="mt-1 text-muted">
        {chapterIds
          ? t('{n} chapter(s) will no longer be available offline.', { n: chapterIds.length })
          : local
            ? t('The manga leaves the library, with its favourites, progress and bookmarks.')
            : t('Its offline chapters leave the library. Favourites and progress are kept.')}
      </p>
      {files.data && files.data.paths.length > 0 && (
        <div className="mt-5 rounded-2xl bg-soft p-4">
          <div className="flex items-center justify-between gap-4">
            <p className="font-semibold">{t('Also delete the files from disk')}</p>
            <Toggle label={t('Also delete the files from disk')} checked={deleteFiles} onChange={setDeleteFiles} />
          </div>
          <p className="mt-1 text-xs text-muted">
            {t('{n} item(s), {size}. They are moved to the trash.', { n: files.data.paths.length, size: formatBytes(files.data.bytes) })}
          </p>
          <p className="selectable mt-2 truncate text-xs text-muted" title={files.data.paths[0]}>
            {files.data.paths[0]}
          </p>
        </div>
      )}
    </Modal>
  )
}

const KINDS: Record<ImportCandidate['kind'], string> = {
  kotatsu: 'Kotatsu download',
  series: 'Series',
  volume: 'Single volume',
  book: 'Book',
}

export interface Scan {
  root: string
  candidates: ImportCandidate[]
  skipped: ImportSkipped[]
}

const relative = (root: string, target: string) => (target === root ? target.split(/[/\\]/).pop()! : target.slice(root.length + 1))

/** Montre ce qui a été trouvé dans un dossier avant de l'ajouter. */
export function ImportDialog({ scan, onClose, onDone }: { scan: Scan; onClose: () => void; onDone: () => void }) {
  const run = useAction()
  const toast = useToast()
  const categories = useQuery(() => call('categories.list'), [])
  const [choices, setChoices] = useState(() =>
    scan.candidates.map((c) => ({ ...c, selected: !c.already, split: false })),
  )
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const selected = choices.filter((c) => c.selected)
  const patch = (path: string, change: Partial<(typeof choices)[number]>) =>
    setChoices((list) => list.map((c) => (c.path === path ? { ...c, ...change } : c)))

  const add = async () => {
    setBusy(true)
    await run(async () => {
      const payload: ImportChoice[] = selected.map(({ path, title, split }) => ({ path, title, split }))
      const count = await call('local.add', payload, category ? Number(category) : null)
      toast(tn(count, '{n} manga added', '{n} manga added|plural'))
      onDone()
      onClose()
    })
    setBusy(false)
  }

  return (
    <Modal
      title={t('Import from this PC')}
      wide
      onClose={onClose}
      footer={
        <>
          <div className="mr-auto flex items-center gap-2">
            <span className="text-xs font-semibold text-muted">{t('Favourites')}</span>
            <Select
              value={category}
              onChange={setCategory}
              options={[
                { value: '', label: t('Do not add') },
                ...(categories.data ?? []).map((c) => ({ value: String(c.id), label: c.title })),
              ]}
            />
          </div>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" onClick={add} disabled={busy || !selected.length}>
            {t('Import')}{' '}{selected.length || ''}
          </Button>
        </>
      }
    >
      <p className="selectable mb-3 text-xs text-muted">
        {scan.root} · {tn(choices.length, '{n} manga found', '{n} manga found|plural')}
      </p>
      {busy && <Spinner label={t('Importing')} />}
      {!busy && (
        <ul className="flex flex-col gap-2">
          {choices.map((c) => (
            <li key={c.path} className="flex items-start gap-3 rounded-2xl border border-line p-3">
              <Checkbox
                label={t('Import {title}', { title: c.title })}
                className="mt-2.5"
                checked={c.selected}
                onChange={(selected) => patch(c.path, { selected })}
              />
              <div className="min-w-0 flex-1">
                <Input
                  className="!h-9 w-full font-semibold"
                  aria-label={t('Title')}
                  value={c.title}
                  disabled={c.kind === 'kotatsu' || c.split}
                  onChange={(e) => patch(c.path, { title: e.target.value })}
                />
                <p className="mt-1.5 truncate text-xs text-muted" title={c.path}>
                  {tx(KINDS[c.kind])} · {tn(c.chapters, '{n} chapter', '{n} chapters')}
                  {c.bytes > 0 && ` · ${formatBytes(c.bytes)}`} · {relative(scan.root, c.path)}
                  {c.already && t(' · already in the library')}
                </p>
              </div>
              {c.kind === 'series' && c.chapters > 1 && (
                <Checkbox className="mt-2 text-xs font-semibold text-muted" checked={c.split} onChange={(split) => patch(c.path, { split })}>
                  {t('One manga per file')}
                </Checkbox>
              )}
            </li>
          ))}
        </ul>
      )}
      {!choices.length && <p className="py-8 text-center text-muted">{t('No manga found in this folder.')}</p>}
      {scan.skipped.length > 0 && (
        <section className="mt-4 rounded-2xl bg-soft p-4 text-xs text-muted">
          <p className="mb-1 font-bold">{t('{n} file(s) left out', { n: scan.skipped.length })}</p>
          {scan.skipped.slice(0, 5).map((s) => (
            <p key={s.path} className="truncate">
              {relative(scan.root, s.path)} : {s.reason}
            </p>
          ))}
        </section>
      )}
    </Modal>
  )
}
