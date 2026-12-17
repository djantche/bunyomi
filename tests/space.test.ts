import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inSpace, kindOf, sourceInSpace, spaceOf } from '../shared/space.ts'

const novels = new Set(['RANOBES'])

test('a local EPUB is a novel, any other local file is a manga', () => {
  assert.equal(kindOf({ source: 'LOCAL', url: '/home/me/Books/Overlord.EPUB' }, novels), 'novel')
  assert.equal(kindOf({ source: 'LOCAL', url: '/home/me/Manga/Berserk.cbz' }, novels), 'manga')
  assert.equal(kindOf({ source: 'LOCAL', url: '/home/me/Manga/epub-guide' }, novels), 'manga')
})

test('an online entry is a novel when its source is declared as one', () => {
  assert.equal(kindOf({ source: 'RANOBES', url: '/n/1' }, novels), 'novel')
  assert.equal(kindOf({ source: 'MANGADEX', url: '/m/1' }, novels), 'manga')
  assert.equal(kindOf({ source: 'RANOBES', url: '/n/1' }, new Set()), 'manga')
})

test('the space shown follows the setting, and nothing is filtered when mixed', () => {
  assert.equal(spaceOf({ separateNovels: true, space: 'novel' }), 'novel')
  assert.equal(spaceOf({ separateNovels: false, space: 'novel' }), null)
  assert.equal(inSpace('novel', 'manga'), false)
  assert.equal(inSpace('manga', 'manga'), true)
  assert.equal(inSpace('novel', null), true)
})

test('sources are listed in the space of what they publish', () => {
  assert.equal(sourceInSpace('NOVEL', 'novel'), true)
  assert.equal(sourceInSpace('NOVEL', 'manga'), false)
  assert.equal(sourceInSpace('MANHWA', 'manga'), true)
  assert.equal(sourceInSpace('MANHWA', 'novel'), false)
  assert.equal(sourceInSpace('NOVEL', null), true)
})
