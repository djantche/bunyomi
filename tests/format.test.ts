import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { expiredBackups, long, longHash, mangaFromBackup, mangaFromIndex, mangaToBackup, parseBackupJson, settingsFromAndroid, statsByDay, stringifyBackupJson } from '../electron/backup-format.ts'
import { cleanTitle, mergeChapters, safeName, similarity } from '../electron/names.ts'
import { adoptLegacyData, cacheRoot } from '../electron/paths.ts'
import { trashTargets } from '../electron/removal.ts'
import { matchesFilterScript } from '../electron/predicate.ts'

test('les identifiants 64 bits traversent la lecture et l’écriture sans perte', () => {
  const text = '[{"manga_id":-8234567890123456789,"page":3,"scroll":0.5,"title":"n° 12345678901234567890 \\"x\\":9223372036854775807"}]'
  const [entry] = parseBackupJson(text)
  assert.equal(entry.manga_id, '-8234567890123456789')
  assert.equal(entry.page, 3)
  assert.equal(entry.scroll, 0.5)
  assert.equal(entry.title, 'n° 12345678901234567890 "x":9223372036854775807')
  assert.equal(stringifyBackupJson({ id: long('9223372036854775807'), t: 'a' }), '{"id":9223372036854775807,"t":"a"}')
})

test('les décimaux longs ne sont pas pris pour des identifiants', () => {
  const [entry] = parseBackupJson('[{"percent":0.07142857142857142,"neg":-0.3333333333333333333,"big":12345678901234567.5,"exp":1.5e-7,"id":-1234567890123456789}]')
  assert.equal(entry.percent, 0.07142857142857142)
  assert.equal(entry.neg, -0.3333333333333333333)
  assert.equal(entry.big, 12345678901234567.5)
  assert.equal(entry.exp, 1.5e-7)
  assert.equal(entry.id, '-1234567890123456789')
})

test('longHash reproduit String.longHashCode des parsers', () => {
  assert.equal(longHash(''), '1125899906842597')
  assert.equal(longHash('a'), (1125899906842597n * 31n + 97n).toString())
  // Valeur de référence calculée avec Java
  assert.equal(longHash('genre-action_MANGADEX'), '-1116938942765012803')
})

test('un manga survit à un aller-retour de sauvegarde', () => {
  const manga = {
    id: '-5000000000000000001', title: 'T', altTitles: ['A', 'B'], url: '/u', publicUrl: 'https://e/u', rating: 0.8,
    contentRating: 'ADULT' as const, coverUrl: 'https://e/c.jpg', largeCoverUrl: null, tags: [{ title: 'Action', key: 'action' }],
    state: 'ONGOING', authors: ['X'], description: null, source: 'MANGADEX',
  }
  assert.deepEqual(mangaFromBackup(parseBackupJson(stringifyBackupJson(mangaToBackup(manga)))), manga)
})

test('les noms de fichiers restent valides', () => {
  assert.equal(safeName('../..'), 'sans-titre')
  assert.equal(safeName('a/b:c?'), 'a b c')
  assert.equal(safeName('.cache'), 'cache')
})

test('la similarité ignore casse et accents', () => {
  assert.equal(similarity('Éden', 'eden'), 1)
  assert.ok(similarity('One Piece', 'One-Punch Man') < 0.6)
})

test('les filtres de requêtes suivent la règle de l’application Android', () => {
  const script = "return url.includes('vrf=') && url.includes('/ajax') || url.includes(\"token\");"
  assert.equal(matchesFilterScript(script, 'https://x/ajax?vrf=1'), true)
  assert.equal(matchesFilterScript(script, 'https://x/token'), true)
  assert.equal(matchesFilterScript(script, 'https://x/other?vrf=1'), false)
  assert.equal(matchesFilterScript(null, 'https://x'), true)
  assert.equal(matchesFilterScript('return fetch(url)', 'https://x'), false)
})

test('l’index d’un téléchargement Android est relu sans perdre les identifiants', () => {
  const index = mangaFromIndex(
    '{"id":2468517912506175876,"title":"T","alt_titles":[""],"url":"/t","source":"SUSHISCAN","nsfw":false,"tags":[],' +
      '"chapters":{"-458120005337644515":{"number":2,"url":"/2","name":"Deux","file":"1.cbz"},' +
      '"-458120005337644516":{"number":1,"url":"/1","name":"Un","file":"0.cbz"}}}',
  )!
  assert.equal(index.manga.id, '2468517912506175876')
  assert.deepEqual(index.manga.altTitles, [])
  assert.deepEqual(index.manga.chapters.map((c) => c.id), ['-458120005337644516', '-458120005337644515'])
  assert.deepEqual(index.files.map((f) => f.file).sort(), ['0.cbz', '1.cbz'])
  assert.equal(mangaFromIndex('{"id":1,"title":"T","url":"/","source":"LOCAL"}'), null)
})

test('les noms de dossiers publiés deviennent des titres', () => {
  const cases = {
    '20th Century boys [Intégrale] [Digital 1920] [CBZ] NOTAG': '20th Century boys',
    'My.Home.Hero.Tome.01-26.Intégral.Digital-1900.CBR.FR-NoFace696': 'My Home Hero',
    'Shine.Kotoba.Inoya.[INTEGRALE].FR.[CBZ]-NOTAG': 'Shine Kotoba Inoya',
    'A town where you live': 'A town where you live',
    'Dragon Head': 'Dragon Head',
    PTSD_Radio: 'PTSD Radio',
    'Les Fleurs du Mal (Oshimi Shuzo)': 'Les Fleurs du Mal (Oshimi Shuzo)',
  }
  for (const [name, title] of Object.entries(cases)) assert.equal(cleanTitle(name), title, name)
})

test('les noms réservés par Windows sont évités', () => {
  assert.equal(safeName('CON'), '_CON')
  assert.equal(safeName('nul.txt'), '_nul.txt')
  assert.equal(safeName('Conan'), 'Conan')
})

test('le cache a sa place sur chaque système', () => {
  assert.equal(cacheRoot('App', 'linux', {}, '/home/u'), '/home/u/.cache/App')
  assert.equal(cacheRoot('App', 'linux', { XDG_CACHE_HOME: '/x' }, '/home/u'), '/x/App')
  assert.equal(cacheRoot('App', 'win32', { LOCALAPPDATA: 'C:\\L' }, 'C:\\U'), 'C:\\L\\App\\Cache')
  assert.equal(cacheRoot('App', 'win32', {}, 'C:\\U'), 'C:\\U\\AppData\\Local\\App\\Cache')
})

test('la suppression n’emporte un dossier que s’il ne contient rien d’autre', () => {
  const tree: Record<string, string[]> = {
    '/lib': ['Serie', 'Autre'],
    '/lib/Serie': ['1.cbz', '2.cbz', 'index.json', 'cover.jpg'],
    '/lib/Autre': ['1.cbz', 'notes.txt'],
    '/lib/Images': ['t1'],
    '/lib/Images/t1': ['a.png'],
  }
  const plan = (files: string[], folders: string[], protectedDirs = ['/lib']) =>
    trashTargets({ files, folders, protectedDirs }, (d) => tree[d], path.posix).sort()
  assert.deepEqual(plan(['/lib/Serie/1.cbz', '/lib/Serie/2.cbz'], ['/lib/Serie']), ['/lib/Serie'])
  assert.deepEqual(plan(['/lib/Serie/1.cbz'], ['/lib/Serie']), ['/lib/Serie/1.cbz'])
  assert.deepEqual(plan(['/lib/Autre/1.cbz'], ['/lib/Autre']), ['/lib/Autre/1.cbz'])
  assert.deepEqual(plan(['/lib/Images/t1/a.png'], ['/lib/Images']), ['/lib/Images'])
  // Sans dossier propre, ou dossier protégé : seuls les fichiers partent
  assert.deepEqual(plan(['/lib/Images/t1/a.png'], []), ['/lib/Images/t1/a.png'])
  assert.deepEqual(plan(['/lib/Images/t1/a.png'], ['/lib/Images/t1'], ['/lib/Images/t1']), ['/lib/Images/t1/a.png'])
})

test('les réglages et statistiques Android trouvent leur équivalent', () => {
  const settings = settingsFromAndroid(
    { theme: '-1', amoled_theme: true, reader_mode: 'REVERSED', grid_size: 70, backup_periodic_freq: '0.25', backup_periodic_count: 32 },
    { TOP_LEFT: 'PAGE_PREV', CENTER: 'TOGGLE_UI', BOTTOM_RIGHT: 'PAGE_NEXT' },
  )
  assert.equal(settings.theme, 'system')
  assert.equal(settings.readerMode, 'reversed')
  assert.equal(settings.gridSize, 110)
  assert.equal(settings.periodicBackupDays, 1)
  assert.equal(settings.periodicBackupKeep, 30)
  assert.deepEqual(settings.tapGrid, ['prev', 'none', 'none', 'none', 'menu', 'none', 'none', 'none', 'next'])
  assert.deepEqual(settingsFromAndroid({}), {})
  const at = new Date(2026, 0, 5, 12).getTime()
  const session = { manga_id: '1', started_at: at, duration: 10, pages: 2 }
  assert.deepEqual(statsByDay([session, session]), [{ mangaId: '1', day: '2026-01-05', ms: 20, pages: 4 }])
})

test('un chapitre téléchargé reste listé quand la source le retire', () => {
  const chapter = (id: string, number: number) => ({ id, title: '', number, volume: 0, url: '', scanlator: null, uploadDate: 0, branch: null })
  const listed = [chapter('a', 1), chapter('c', 3)]
  assert.deepEqual(mergeChapters(listed, [chapter('b', 2), chapter('a', 1)]).map((c) => c.id), ['a', 'b', 'c'])
  assert.equal(mergeChapters(listed, [chapter('a', 1)]), listed)
})

test('la rotation des sauvegardes compte celles de l’ancien nom et trie par date', () => {
  const names = [
    'kotatsu_desktop_20260101-1000.bk.zip',
    'bunyomi_20260301-1000.bk.zip',
    'kotatsu_desktop_20260201-1000.bk.zip',
    'bunyomi_20260401-1000.bk.zip',
    'photo.zip',
  ]
  assert.deepEqual(expiredBackups(names, 2), ['kotatsu_desktop_20260101-1000.bk.zip', 'kotatsu_desktop_20260201-1000.bk.zip'])
  assert.deepEqual(expiredBackups(names, 10), [])
})

test('le profil d’un ancien nom est repris, sans jamais écraser le nouveau', () => {
  const join = path.posix.join
  const make = (files: string[]) => {
    const present = new Set<string>(files)
    return {
      present,
      fs: {
        exists: (p: string) => [...present].some((f) => f === p || f.startsWith(`${p}/`)),
        list: (dir: string) => [...new Set([...present].filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1).split('/')[0]))],
        move: (from: string, to: string) => {
          for (const f of [...present]) if (f === from || f.startsWith(`${from}/`)) { present.delete(f); present.add(to + f.slice(from.length)) }
        },
        remove: (p: string) => {
          for (const f of [...present]) if (f === p || f.startsWith(`${p}/`)) present.delete(f)
        },
      },
    }
  }
  // Chromium a déjà recréé son cache dans le nouveau dossier : la bibliothèque et les couvertures passent, pas le cache
  const a = make(['/cfg/Kotatsu Desktop/library.db', '/cfg/Kotatsu Desktop/covers/1.jpg', '/cfg/Kotatsu Desktop/Cache/x', '/cfg/Bunyomi/Cache/y'])
  assert.equal(adoptLegacyData('/cfg/Bunyomi', ['/cfg/Kotatsu Desktop'], a.fs, join), '/cfg/Bunyomi')
  assert.deepEqual([...a.present].sort(), ['/cfg/Bunyomi/Cache/y', '/cfg/Bunyomi/covers/1.jpg', '/cfg/Bunyomi/library.db'])
  // Un profil déjà présent n'est jamais écrasé
  const b = make(['/cfg/Kotatsu Desktop/library.db', '/cfg/Bunyomi/library.db'])
  assert.equal(adoptLegacyData('/cfg/Bunyomi', ['/cfg/Kotatsu Desktop'], b.fs, join), '/cfg/Bunyomi')
  assert.ok(b.present.has('/cfg/Kotatsu Desktop/library.db'))
  // Si la bibliothèque ne peut pas être déplacée, on garde l'ancien dossier
  const c = make(['/cfg/Kotatsu Desktop/library.db'])
  assert.equal(adoptLegacyData('/cfg/Bunyomi', ['/cfg/Kotatsu Desktop'], { ...c.fs, move: () => { throw new Error('EXDEV') } }, join), '/cfg/Kotatsu Desktop')
  // Rien à reprendre
  assert.equal(adoptLegacyData('/cfg/Bunyomi', ['/cfg/Kotatsu Desktop'], make([]).fs, join), '/cfg/Bunyomi')
})
