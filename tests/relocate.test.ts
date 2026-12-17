import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Database } from '../electron/db.ts'

test('saved covers follow the data folder when it is renamed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bunyomi-relocate-'))
  const db = new Database(path.join(dir, 'library.db'))
  const legacy = path.join(dir, 'Kotatsu Desktop')
  const current = path.join(dir, 'Bunyomi')
  const url = (base: string) => `kimg://file/?f=${encodeURIComponent(path.join(base, 'covers', '42-saved-abc.jpg'))}`
  try {
    db.saveManga({
      id: '42', title: 'x', altTitles: [], url: 'x', publicUrl: '', rating: -1, contentRating: null, coverUrl: null,
      largeCoverUrl: null, tags: [], state: null, authors: [], description: null, source: 'MANGADEX',
    })
    db.setCustom('42', { savedCover: url(legacy) })
    assert.equal(db.relocateData(legacy, current), 1)
    assert.equal(db.custom('42').savedCover, url(current))
    // Une seconde fois, il n'y a plus rien à réparer
    assert.equal(db.relocateData(legacy, current), 0)
  } finally {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
