import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chapterFacts, chapterName, countKinds, coverage, isCovered, kindsLabel, novelTitle, readingOrder, simplifiesNames, volumesIn } from '../shared/chapters.ts'
import { setLocale } from '../shared/i18n.ts'
import type { Chapter } from '../shared/types.ts'

const chapter = (title: string | null, number = 0, volume = 0): Chapter => ({
  id: title ?? String(number),
  title,
  number,
  volume,
  url: '',
  scanlator: null,
  uploadDate: 0,
  branch: null,
})

test('les noms de tomes sont reconnus, collés ou non au numéro', () => {
  for (const [title, n] of [['Shine T16 (Inoya)', 16], ['Volume 17 (887941)', 17], ['Naruto - Tome 01', 1], ['Vol.3', 3], ['Berserk v42', 42], ['ワンピース 第5巻', 5]] as const) {
    const facts = chapterFacts(chapter(title, 99))
    assert.equal(facts.kind, 'volume', title)
    assert.equal(facts.number, n, title)
  }
})

test('les chapitres le restent, y compris rangés dans un tome', () => {
  assert.deepEqual(
    { ...chapterFacts(chapter('Vol. 3 Ch. 12 - The Return')) },
    { kind: 'chapter', number: 12, end: null, bundle: null, bundleFrom: null, volume: 3, subtitle: 'The Return', reason: 'title' },
  )
  assert.equal(chapterFacts(chapter('Chapitre 105.5')).number, 105.5)
  assert.equal(chapterFacts(chapter('One Piece c1050 [Team]')).number, 1050)
  assert.equal(chapterFacts(chapter('Episode 4')).kind, 'chapter')
})

test('un mot qui contient un t ou un v suivi d’un chiffre n’est pas un tome', () => {
  assert.notEqual(chapterFacts(chapter('Art16')).kind, 'volume')
  assert.notEqual(chapterFacts(chapter('Shine (Inoya)')).kind, 'volume')
})

test('sans indice dans le titre : les champs de la source, puis le nombre de pages', () => {
  assert.equal(chapterFacts(chapter(null, 0, 4)).kind, 'volume')
  assert.equal(chapterFacts(chapter(null, 12)).kind, 'chapter')
  assert.equal(chapterFacts(chapter('One Piece 1050', 3), 190).kind, 'volume')
  assert.equal(chapterFacts(chapter('One Piece 1050', 3), 190).number, 1050)
  assert.equal(chapterFacts(chapter('Bonus', 3), 20).kind, 'chapter')
  assert.equal(chapterFacts(chapter('Bonus', 3), 80).kind, 'unknown')
})

test('noms simplifiés et étiquette de la liste', () => {
  setLocale('fr')
  const shine = chapter('Shine T16 (Inoya)', 16)
  assert.equal(chapterName(shine, chapterFacts(shine), 'simplified'), 'Tome 16')
  assert.equal(chapterName(shine, chapterFacts(shine), 'original'), 'Shine T16 (Inoya)')
  const titled = chapter('Ch. 12 - The Return')
  assert.equal(chapterName(titled, chapterFacts(titled), 'simplified'), 'Chapitre 12 : The Return')
  assert.equal(chapterName(chapter(null, 0, 4), chapterFacts(chapter(null, 0, 4)), 'original'), 'Tome 4')
  const release = chapter('My.Home.Hero.Tome.01.FR-NoFace696')
  assert.equal(chapterName(release, chapterFacts(release), 'simplified'), 'Tome 1')
  const named = chapter('Naruto - Tome 01 - Uzumaki Naruto')
  assert.equal(chapterName(named, chapterFacts(named), 'simplified'), 'Tome 1 : Uzumaki Naruto')
  const dandadan = chapter('Chapitre 153 (687862)')
  assert.equal(chapterName(dandadan, chapterFacts(dandadan), 'simplified'), 'Chapitre 153')

  const mixed = [chapter('Tome 1'), chapter('Tome 2'), chapter('Chapitre 30')].map((c) => chapterFacts(c))
  assert.equal(kindsLabel(countKinds(mixed)), 'Tomes · 2 · Chapitres · 1')
  assert.equal(kindsLabel(countKinds(mixed.slice(0, 2))), 'Tomes · 2')
  setLocale('en')
})

test('la proposition de noms simplifiés ne vient que si elle change quelque chose', () => {
  const files = ['Shine T01 (Inoya)', 'Shine T02 (Inoya)'].map((t) => chapter(t))
  assert.equal(simplifiesNames(files, files.map((c) => chapterFacts(c))), true)
  const clean = ['Chapter 1', 'Chapter 2'].map((t) => chapter(t))
  assert.equal(simplifiesNames(clean, clean.map((c) => chapterFacts(c))), false)
  // Une autre langue, des zéros ou un sous-titre déjà propre ne sont pas du bruit
  const translated = ['Chapitre 112', 'Volume 1', 'Chapter 01', 'Chapter 244 - The Marriage Bond'].map((t) => chapter(t))
  assert.equal(simplifiesNames(translated, translated.map((c) => chapterFacts(c))), false)
  const noisy = ['Chapitre 153 (687862)', 'My.Home.Hero.Tome.01.FR-NoFace696'].map((t) => chapter(t))
  assert.equal(simplifiesNames(noisy, noisy.map((c) => chapterFacts(c))), true)
})

test('les recueils : plages de tomes, « 3 en 1 », intégrales et très gros fichiers', () => {
  const range = (title: string) => {
    const f = chapterFacts(chapter(title))
    return [f.kind, f.number, f.end, volumesIn(f)]
  }
  assert.deepEqual(range('A town where you live -1- Tome 1 à 10'), ['volume', 1, 10, 10])
  assert.deepEqual(range('A town where you live -3- Tome 21 à 27'), ['volume', 21, 27, 7])
  assert.deepEqual(range('Naruto Tomes 1-3'), ['volume', 1, 3, 3])
  assert.deepEqual(range('Berserk T01-T05 [FR]'), ['volume', 1, 5, 5])
  assert.deepEqual(range('Vol. 1 & 2'), ['volume', 1, 2, 2])
  assert.deepEqual(range('One Piece Volumes 10 to 12'), ['volume', 10, 12, 3])
  assert.deepEqual(range('Tomo 4 y 5'), ['volume', 4, 5, 2])
  assert.deepEqual(range('ワンピース 第1-3巻'), ['volume', 1, 3, 3])
  // Une plage qui recule ou s'emballe n'en est pas une
  assert.deepEqual(range('Tome 3 - 1995'), ['volume', 3, null, 1])
  assert.deepEqual(range('Tome 5 - 2'), ['volume', 5, null, 1])
  // Un tome suivi d'un chapitre reste un chapitre de ce tome
  assert.deepEqual(range('Vol. 3 - Ch. 12'), ['chapter', 12, null, 0])
  assert.deepEqual(range('Chapitres 1 à 12'), ['chapter', 1, 12, 0])
  assert.deepEqual(range('Vol. 2 Ch. 10-18'), ['chapter', 10, 18, 0])

  const bundle = (title: string, pages?: number) => {
    const f = chapterFacts(chapter(title), pages)
    return [f.kind, f.number, f.bundle, f.bundleFrom]
  }
  assert.deepEqual(bundle('Naruto 3-en-1 Tome 2'), ['volume', 2, 3, 'title'])
  assert.deepEqual(bundle('Dragon Ball (2-in-1 edition) 4'), ['volume', 4, 2, 'title'])
  assert.deepEqual(bundle('Gunnm édition double 1'), ['volume', 1, 2, 'title'])
  assert.deepEqual(bundle('Berserk Deluxe 3'), ['volume', 3, null, null])
  assert.deepEqual(bundle('Akira Intégrale'), ['volume', null, null, null])
  // Sans rien dans le nom, 2000 pages valent une dizaine de tomes : une estimation, signalée comme telle
  assert.deepEqual(bundle('Gros fichier 1', 2018), ['volume', 1, 11, 'pages'])
  assert.deepEqual(bundle('Shine T1', 2018), ['volume', 1, 11, 'pages'])
  assert.equal(volumesIn(chapterFacts(chapter('Shine T1'), 2018)), 1)
})

test('noms et étiquettes des recueils', () => {
  setLocale('fr')
  const name = (title: string) => {
    const c = chapter(title)
    return chapterName(c, chapterFacts(c), 'simplified')
  }
  assert.equal(name('A town where you live -1- Tome 1 à 10'), 'Tomes 1 à 10')
  assert.equal(name('Vol. 1 & 2'), 'Tomes 1 et 2')
  assert.equal(name('Naruto 3-en-1 Tome 2'), 'Tome 2 (3 en 1)')
  assert.equal(name('Chapitres 1 à 12'), 'Chapitres 1 à 12')
  assert.equal(name('Vol. 2 Ch. 10-18'), 'Tome 2 · Chapitres 10 à 18')
  const town = ['A town where you live -1- Tome 1 à 10', 'A town where you live -2- Tome 11 à 20', 'A town where you live -3- Tome 21 à 27']
  assert.equal(kindsLabel(countKinds(town.map((t) => chapterFacts(chapter(t))))), 'Tomes · 27 (en 3 fichiers)')
  setLocale('en')
})

test('ordre de lecture : les tomes, puis les chapitres parus depuis', () => {
  const titles = (list: Chapter[]) => readingOrder(list).map((c) => c.title)
  const dandadan = ['Chapitre 141 (687000)', 'Chapitre 163 (688823)', 'Volume 1 (424596)', 'Volume 2 (424565)', 'Volume 10 (424000)']
  assert.deepEqual(titles(dandadan.map((t) => chapter(t))), ['Volume 1 (424596)', 'Volume 2 (424565)', 'Volume 10 (424000)', 'Chapitre 141 (687000)', 'Chapitre 163 (688823)'])
  // Les chapitres rangés dans un tome le suivent ; une liste d'une seule sorte ne bouge pas
  assert.deepEqual(titles(['Vol. 2 Ch. 9', 'Tome 1', 'Chapitre 20', 'Tome 3'].map((t) => chapter(t))), ['Tome 1', 'Vol. 2 Ch. 9', 'Tome 3', 'Chapitre 20'])
  const same = ['Chapitre 2', 'Chapitre 1'].map((t) => chapter(t))
  assert.equal(readingOrder(same), same)
})

test('la suite sur une source : ce que les fichiers couvrent déjà', () => {
  const facts = (titles: string[], volume = 0) => titles.map((t) => chapterFacts(chapter(t, 0, volume)))
  // Dandadan : tomes 1 à 17 et chapitres 148 à 163 sur le PC
  const dandadan = coverage(facts(['Volume 1', 'Volume 17', 'Chapitre 148', 'Chapitre 163']))
  assert.deepEqual(dandadan, { volume: 17, chapter: 163 })
  assert.equal(isCovered(dandadan, chapterFacts(chapter('Chapitre 163'))), true)
  assert.equal(isCovered(dandadan, chapterFacts(chapter('Chapitre 164'))), false)
  assert.equal(isCovered(dandadan, chapterFacts(chapter('Volume 18'))), false)
  // Des recueils : « Tome 21 à 27 » couvre jusqu'au tome 27
  const town = coverage(facts(['Town -1- Tome 1 à 10', 'Town -3- Tome 21 à 27']))
  assert.equal(isCovered(town, chapterFacts(chapter('Tome 27'))), true)
  assert.equal(isCovered(town, chapterFacts(chapter('Tome 28'))), false)
  // Des tomes face à des chapitres : la source dit dans quel tome ils tombent…
  const remote = [chapter('Chapitre 180', 180, 22), chapter('Chapitre 181', 181, 23), chapter('Chapitre 190', 190, 0)].map((c) => chapterFacts(c))
  const shine = coverage(facts(['Shine T01', 'Shine T22']), remote)
  assert.deepEqual(shine, { volume: 22, chapter: 180 })
  assert.equal(isCovered(shine, remote[0]), true)
  assert.equal(isCovered(shine, remote[1]), false)
  assert.equal(isCovered(shine, remote[2]), false)
  // …ou ne dit rien : impossible de savoir où s'arrête le tome 22
  const silent = coverage(facts(['Shine T01', 'Shine T22']), [chapterFacts(chapter('Chapitre 190'))])
  assert.equal(isCovered(silent, chapterFacts(chapter('Chapitre 190'))), null)
  assert.equal(isCovered(coverage([]), chapterFacts(chapter('Chapitre 1'))), false)
})

test('le titre d’un chapitre de roman ne répète pas le numéro déjà affiché', () => {
  assert.equal(novelTitle('Chapitre 2334 - Fang Yuan affronte', '2334'), 'Fang Yuan affronte')
  assert.equal(novelTitle('Chapter 12: The gate', '12'), 'The gate')
  assert.equal(novelTitle('Chapter 1.5 – Interlude', '1.5'), 'Interlude')
  // Un autre numéro, ou un titre réduit au préfixe, reste intact
  assert.equal(novelTitle('Chapitre 12 - Suite', '2'), 'Chapitre 12 - Suite')
  assert.equal(novelTitle('Chapter 7', '7'), 'Chapter 7')
  assert.equal(novelTitle('La lettre de Bénarès', '1'), 'La lettre de Bénarès')
})
