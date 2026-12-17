import assert from 'node:assert/strict'
import { test } from 'node:test'
import { patched } from '../electron/plugins/patches.ts'

const SNIPPET = 'var x=1;return{summary:h.prevAll().text().trim(),chapters:[]}'

test('a known plugin gets its fix, and only for the version it was written for', () => {
  const fixed = patched('jgarden', '1.0.6', SNIPPET)
  assert.match(fixed, /function __synopsis/)
  assert.match(fixed, /summary:h\.prevAll\(\)\.text\(\)\.trim\(\)\|\|__synopsis\(l,h\)/)
  assert.equal(patched('jgarden', '1.0.7', SNIPPET), SNIPPET, 'a newer version is left alone')
  assert.equal(patched('other', '1.0.6', SNIPPET), SNIPPET)
})

test('a plugin whose code no longer matches is left untouched rather than damaged', () => {
  const changed = 'return{summary:somethingElse(),chapters:[]}'
  assert.equal(patched('jgarden', '1.0.6', changed), changed)
  const twice = `${SNIPPET};${SNIPPET}`
  assert.equal(patched('jgarden', '1.0.6', twice), twice, 'an ambiguous match is not patched either')
})
