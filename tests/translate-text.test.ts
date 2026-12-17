import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanWord, parseDefinitions } from '../shared/dictionary.ts'
import { batches, BATCH_CHARS, BATCH_PARAGRAPHS, fingerprint, readExplanation, readTextReply, translatable } from '../electron/translate-text.ts'

test('paragraphs go to the service in order, in batches that stay small', () => {
  const long = 'a'.repeat(BATCH_CHARS - 100)
  const all = [long, long, 'court', 'court', long]
  assert.deepEqual(batches(all, [0, 1, 2, 3, 4]), [[0], [1, 2, 3], [4]])
  assert.deepEqual(batches(all, [1, 3]), [[1, 3]], 'only what is missing is asked')
  const many = Array.from({ length: BATCH_PARAGRAPHS * 2 + 1 }, () => 'x')
  assert.deepEqual(batches(many, many.map((_, i) => i)).map((b) => b.length), [BATCH_PARAGRAPHS, BATCH_PARAGRAPHS, 1])
  assert.deepEqual(batches(all, []), [])
})

test('lines without letters are never sent', () => {
  assert.equal(translatable('***'), false)
  assert.equal(translatable('———'), false)
  assert.equal(translatable('12'), false)
  assert.equal(translatable('Chapitre 12'), true)
  assert.equal(translatable('猫'), true)
})

test('a translation is reused only while the original text is unchanged', () => {
  assert.equal(fingerprint('Bonjour'), fingerprint('Bonjour'))
  assert.notEqual(fingerprint('Bonjour'), fingerprint('Bonjour !'))
})

test('the reply is read by paragraph number, and tolerates a model that forgets them', () => {
  const found = readTextReply({ paragraphs: [{ index: 4, translation: ' Quatre ' }, { index: 9, translation: 'hors lot' }, { index: 5, translation: '' }, { index: 4, translation: 'doublon' }] }, [4, 5])
  assert.deepEqual([...found], [[4, 'Quatre']])
  const unnumbered = readTextReply({ paragraphs: [{ translation: 'un' }, { translation: 'deux' }] }, [7, 8])
  assert.deepEqual([...unnumbered], [[7, 'un'], [8, 'deux']])
  assert.equal(readTextReply(null, [1]).size, 0)
  assert.equal(readTextReply({ paragraphs: 'non' }, [1]).size, 0)
})

test('an explanation keeps only what the service really gave', () => {
  const e = readExplanation({ translation: ' maison ', word: true, lemma: 'house', partOfSpeech: '', meaning: 'Le bâtiment où l’on vit.', note: '  ' })
  assert.deepEqual(e, { translation: 'maison', word: true, lemma: 'house', partOfSpeech: null, meaning: 'Le bâtiment où l’on vit.', note: null })
  assert.equal(readExplanation(undefined).translation, '')
})

test('a selected word is cleaned before the dictionary is asked', () => {
  assert.equal(cleanWord('  « mourant, '), 'mourant')
  assert.equal(cleanWord('(Fang Yuan)'), 'Fang Yuan')
  assert.equal(cleanWord('une phrase bien trop longue pour un mot de dictionnaire'), null)
  assert.equal(cleanWord('…'), null)
})

test('Wiktionary definitions are reduced to the language of the text', () => {
  const json = {
    en: [{ partOfSpeech: 'Noun', language: 'English', definitions: [{ definition: 'A <a href="/wiki/dwelling">dwelling</a> &amp; home.' }, { definition: '' }] }],
    fr: [{ partOfSpeech: 'Nom', language: 'Français', definitions: [{ definition: 'Maison.' }] }],
  }
  assert.deepEqual(parseDefinitions(json, 'fr'), [{ partOfSpeech: 'Nom', language: 'Français', meanings: ['Maison.'] }])
  assert.deepEqual(parseDefinitions(json, 'de').map((s) => s.language), ['English', 'Français'], 'without an entry in the language, every language is shown')
  assert.deepEqual(parseDefinitions(json, 'en')[0].meanings, ['A dwelling & home.'])
  assert.deepEqual(parseDefinitions(null, 'en'), [])
})
