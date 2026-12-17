import assert from 'node:assert/strict'
import { test } from 'node:test'
import { absolute, isPluginSource, languageCode, pluginId, pluginSource, releaseTime, toChapters, toManga } from '../electron/plugins/model.ts'

test('plugin sources are told apart by their prefix', () => {
  assert.equal(pluginSource('novelfrance'), 'plugin:novelfrance')
  assert.equal(isPluginSource('plugin:novelfrance'), true)
  assert.equal(isPluginSource('MANGADEX'), false)
  assert.equal(pluginId('plugin:novelfrance'), 'novelfrance')
})

test('repository languages become language codes', () => {
  assert.equal(languageCode('Français'), 'fr')
  assert.equal(languageCode('‎العربية'), 'ar')
  assert.equal(languageCode('中文, 汉语, 漢語'), 'zh')
  assert.equal(languageCode('Klingon'), '')
})

test('a novel becomes an entry with a stable identifier and absolute addresses', () => {
  const item = { name: ' Shadow Slave ', path: 'shadow-slave', cover: '/uploads/c.webp' }
  const a = toManga('novelfrance', 'https://novelfrance.fr/', item)
  const b = toManga('novelfrance', 'https://novelfrance.fr/', item)
  assert.equal(a.id, b.id)
  assert.notEqual(a.id, toManga('other', 'https://novelfrance.fr/', item).id)
  assert.equal(a.title, 'Shadow Slave')
  assert.equal(a.coverUrl, 'https://novelfrance.fr/uploads/c.webp')
  assert.equal(a.publicUrl, 'https://novelfrance.fr/shadow-slave')
  assert.equal(a.source, 'plugin:novelfrance')
  assert.equal(absolute('https://x.test/a/', 'https://y.test/z'), 'https://y.test/z')
})

test('details are carried over: genres, authors, state', () => {
  const m = toManga('p', 'https://s.test', { name: 'N', path: 'n', genres: 'Action, , Isekai', author: 'A', artist: 'A', status: 'Completed', summary: ' Résumé ' } as never)
  assert.deepEqual(m.tags.map((t) => t.title), ['Action', 'Isekai'])
  assert.deepEqual(m.authors, ['A'])
  assert.equal(m.state, 'FINISHED')
  assert.equal(m.description, 'Résumé')
})

test('chapters are numbered, deduplicated and dated', () => {
  const list = toChapters('p', [
    { name: 'Un', path: '/1', chapterNumber: 1, releaseTime: '2026-01-02' },
    { name: 'Deux', path: '/2' },
    { name: 'Un encore', path: '/1' },
    { name: 'Trois', path: '/3', chapterNumber: 0, scanlator: ['a', 'b'] },
  ])
  assert.deepEqual(list.map((c) => c.title), ['Un', 'Deux', 'Trois'])
  assert.deepEqual(list.map((c) => c.number), [1, 2, 4])
  assert.equal(list[0].uploadDate, Date.parse('2026-01-02'))
  assert.equal(list[1].uploadDate, 0)
  assert.equal(list[2].scanlator, 'a, b')
  assert.equal(new Set(list.map((c) => c.id)).size, 3)
  assert.equal(releaseTime('not a date'), 0)
})
