import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { topEntries } from '../electron/sync.ts'

test('les livres rangés dans un dossier par série sont chacun un roman de la bibliothèque', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'bunyomi-sync-'))
  try {
    await mkdir(path.join(root, 'Classroom'))
    await writeFile(path.join(root, 'Classroom', 'T1.pdf'), '')
    await writeFile(path.join(root, 'Classroom', 'T2.epub'), '')
    await mkdir(path.join(root, 'Manga', 'Chapitre 1'), { recursive: true })
    await writeFile(path.join(root, 'Manga', 'Bonus.epub'), '')
    await writeFile(path.join(root, 'Seul.pdf'), '')
    await writeFile(path.join(root, 'notes.txt'), '')
    const entries = (await topEntries(root)).map((e) => path.relative(root, e)).sort()
    assert.deepEqual(entries, [path.join('Classroom', 'T1.pdf'), path.join('Classroom', 'T2.epub'), 'Manga', path.join('Manga', 'Bonus.epub'), 'Seul.pdf'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
