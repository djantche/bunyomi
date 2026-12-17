import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Database } from '../electron/db.ts'

test('the space switch appears as soon as a novel source is chosen, engine catalogue or not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bunyomi-space-'))
  const db = new Database(path.join(dir, 'library.db'))
  try {
    assert.equal(db.hasNovels([]), false)
    assert.equal(db.hasNovels(['MANGADEX']), false, 'a manga source is not enough')
    assert.equal(db.hasNovels(['plugin:jgarden']), true, 'a plugin source is always a novel source')
    db.setNovelSources(['SOME_ENGINE_NOVEL_SOURCE'])
    assert.equal(db.hasNovels(['SOME_ENGINE_NOVEL_SOURCE']), true)
  } finally {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the engine catalogue does not turn plugin novels into manga', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bunyomi-space-'))
  const db = new Database(path.join(dir, 'library.db'))
  const entry = (id: string, source: string) => ({
    id, title: id, altTitles: [], url: id, publicUrl: '', rating: -1, contentRating: null, coverUrl: null,
    largeCoverUrl: null, tags: [], state: null, authors: [], description: null, source,
  })
  try {
    db.saveManga(entry('novel', 'plugin:jgarden'))
    db.saveManga(entry('manga', 'MANGADEX'))
    // Une fiche mal classée par une version précédente est réparée au passage
    db.run("UPDATE manga SET kind = 'manga' WHERE id = 'novel'")
    db.setNovelSources(['SOME_ENGINE_NOVEL_SOURCE'])
    assert.equal(db.kind('novel'), 'novel')
    assert.equal(db.kind('manga'), 'manga')
  } finally {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
