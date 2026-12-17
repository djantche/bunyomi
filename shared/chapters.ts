// Tome ou chapitre ? Les sources et les noms de fichiers le disent rarement de façon uniforme : le titre,
// les champs de la source et le nombre de pages sont lus dans cet ordre de confiance.
import type { Chapter } from './types.ts'
import { t } from './i18n.ts'

export type ChapterKind = 'volume' | 'chapter' | 'unknown'

export interface ChapterFacts {
  kind: ChapterKind
  /** Numéro du tome pour un tome, du chapitre pour un chapitre */
  number: number | null
  /** Tome auquel appartient un chapitre, quand le titre ou la source le dit */
  volume: number | null
  /** Dernier numéro d'un recueil : « Tome 1 à 10 » a pour numéro 1 et pour fin 10 */
  end: number | null
  /**
   * Nombre de tomes réunis dans le fichier quand on le sait sans plage : « 3 en 1 », « édition double »,
   * ou une estimation d'après le nombre de pages pour un très gros fichier (voir [bundleFrom])
   */
  bundle: number | null
  bundleFrom: 'title' | 'pages' | null
  /** Ce qui suit le numéro dans le titre (« Le retour »), sans les mentions entre crochets ou parenthèses */
  subtitle: string | null
  /** D'où vient la conclusion */
  reason: 'title' | 'source' | 'pages' | 'none'
}

/** Comment nommer les chapitres : tels que la source ou le fichier les donne, ou « Tome 3 », « Chapitre 12 ». */
export type ChapterNames = 'original' | 'simplified'

const NUM = String.raw`(\d+(?:[.,]\d+)?)`
// Un mot entier ou une lettre collée au numéro (« T16 », « v2 », « c012 ») : « Art16 » n'est pas un tome
const BEFORE = String.raw`(?:^|[^\p{L}\p{N}])`
const VOLUME_WORD = String.raw`(?:vol(?:ume|umen)?s?|tomes?|tomos?|band|bände)`
const CHAPTER_WORD = String.raw`(?:ch(?:ap(?:ters?|itres?|itulos?)?)?s?|chp|cap(?:[ií]tulos?)?|ep(?:isodes?|isodios?)?|kapitel|chương|глава)`
// Un recueil : « Tome 1 à 10 », « Tomes 1-3 », « T01-T05 », « Vol. 1 & 2 », « Tomo 1 y 2 », « Chapitres 1 to 12 »
const JOIN = String.raw`(?:\s*[-–—~〜～+&/]\s*|\s+(?:à|a|au|to|thru|through|till|until|al|bis|et|and|y|e|und)\s+)`
const VOLUME_PATTERNS = [
  new RegExp(String.raw`第?\s*${NUM}\s*[-~〜～]\s*${NUM}\s*[巻卷권]`, 'u'),
  new RegExp(String.raw`${BEFORE}${VOLUME_WORD}\.?\s*[-_#:]?\s*${NUM}`, 'iu'),
  new RegExp(String.raw`${BEFORE}[tv]\.?${NUM}(?![\p{L}])`, 'iu'),
  new RegExp(String.raw`第?\s*${NUM}\s*[巻卷권]`, 'u'),
]
const VOLUME_RANGE = new RegExp(String.raw`^${JOIN}(?:(?:${VOLUME_WORD}|[tv])\.?\s*)?${NUM}(?![\p{L}\p{N}]|[.,]\d)`, 'iu')
const CHAPTER_RANGE = new RegExp(String.raw`^${JOIN}(?:(?:${CHAPTER_WORD}|c|#)\.?\s*)?${NUM}(?![\p{L}\p{N}]|[.,]\d)`, 'iu')
// « 3 en 1 », « 2-in-1 », « 3 em 1 » ; « édition double », « double tome »
const IN_ONE = /(?<![\p{N}])([2-9])\s*[-‐ ]?\s*(?:en|in|em|in einem)\s*[-‐ ]?\s*1(?![\p{N}])/iu
const DOUBLE = /[ée]dition\s+double|double\s+(?:tome|volume)|tome\s+double|doppelband/iu
// Une intégrale ou un omnibus : plusieurs tomes, sans dire lesquels
const OMNIBUS = /\b(?:int[ée]grale|omnibus|perfect\s+edition|deluxe|kanzenban|aizouban|wideban|complete\s+edition|édition\s+(?:collector|prestige))\b/iu
/** Pages moyennes d'un tome, pour estimer ce que contient un très gros fichier */
const PAGES_PER_VOLUME = 190
/** Au-delà, un fichier sans plage dans son nom contient presque sûrement plusieurs tomes */
const BUNDLE_PAGES = 450
const CHAPTER_PATTERNS = [
  new RegExp(String.raw`${BEFORE}${CHAPTER_WORD}\.?\s*[-_#:]?\s*${NUM}`, 'iu'),
  new RegExp(String.raw`${BEFORE}[c#]\.?${NUM}(?![\p{L}])`, 'iu'),
  new RegExp(String.raw`第?\s*${NUM}\s*[話话章화]`, 'u'),
]

/** Au-delà, presque toujours un tome ; en deçà, presque toujours un chapitre. */
export const VOLUME_PAGES = 90
export const CHAPTER_PAGES = 70

interface Found {
  number: number
  /** Dernier numéro d'une plage */
  last: number | null
  end: number
}

const toNumber = (text: string) => Number(text.replace(',', '.'))

/** Une plage ne compte que si elle avance, et pas de façon absurde (« Tome 3 - 1995 » n'est pas un recueil) */
function plausible(first: number, last: number, span: number): number | null {
  return last > first && last - first <= span ? last : null
}

function find(patterns: RegExp[], range: RegExp, span: number, text: string): Found | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (!match) continue
    const number = toNumber(match[1])
    let end = match.index + match[0].length
    // Plage écrite dans le motif lui-même (第1-3巻), ou à la suite (« Tome 1 à 10 »)
    let last = match[2] !== undefined ? plausible(number, toNumber(match[2]), span) : null
    const after = last === null ? range.exec(text.slice(end)) : null
    if (after) {
      last = plausible(number, toNumber(after[1]), span)
      if (last !== null) end += after[0].length
    }
    return { number, last, end }
  }
  return null
}

const findVolume = (text: string) => find(VOLUME_PATTERNS, VOLUME_RANGE, 100, text)
const findChapter = (text: string) => find(CHAPTER_PATTERNS, CHAPTER_RANGE, 2000, text)

/** Combien de tomes le titre dit réunir sans donner de plage */
function bundleIn(title: string): number | null {
  const inOne = IN_ONE.exec(title)
  if (inOne) return Number(inOne[1])
  return DOUBLE.test(title) ? 2 : null
}

const RELEASE = /^(?:fr|vf|en|eng|vostfr|french|english|scans?|digital|notag|hq|raw|cbz|cbr)\b/i

/**
 * Le texte qui suit le numéro : un vrai titre (« Chapitre 12 - Le retour »), pas un groupe de traduction ni un
 * identifiant. Un nom de fichier sans espace (« My.Home.Hero.Tome.01.FR-NoFace696 ») n'en a jamais.
 */
function subtitleAfter(text: string, end: number): string | null {
  if (!/\s/.test(text)) return null
  const after = text.slice(end).replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
  if (!/^\s*[:–—\-|]/.test(after)) return null
  const rest = after
    .replace(/^[\s:–—\-.,_|]+/, '')
    .replace(/[\s\-–—_.]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return /\p{L}/u.test(rest) && !RELEASE.test(rest) ? rest : null
}

/** Ce que l'on peut dire d'un chapitre, à partir de son titre, des champs de la source et de son nombre de pages. */
export function chapterFacts(chapter: Pick<Chapter, 'title' | 'number' | 'volume'>, pages?: number | null): ChapterFacts {
  const title = chapter.title ?? ''
  const volume = findVolume(title)
  const chapterMatch = findChapter(title)
  const none = { end: null, bundle: null, bundleFrom: null } as const
  // « Vol. 3 Ch. 12 » : un chapitre rangé dans un tome ; « Vol. 3 Ch. 12-20 » : plusieurs chapitres de ce tome
  if (chapterMatch) {
    return {
      ...none,
      kind: 'chapter',
      number: chapterMatch.number,
      end: chapterMatch.last,
      volume: volume?.number ?? (chapter.volume > 0 ? chapter.volume : null),
      subtitle: subtitleAfter(title, Math.max(chapterMatch.end, volume?.end ?? 0)),
      reason: 'title',
    }
  }
  if (volume) {
    const bundle = volume.last === null ? bundleIn(title) : null
    return {
      kind: 'volume',
      number: volume.number,
      end: volume.last,
      volume: volume.number,
      ...withBundle(bundle, volume.last === null ? pages : null),
      subtitle: subtitleAfter(title, volume.end),
      reason: 'title',
    }
  }

  if (!title || !/\p{L}/u.test(title)) {
    if (chapter.volume > 0 && chapter.number <= 0) {
      return { ...none, ...withBundle(null, pages), kind: 'volume', number: chapter.volume, volume: chapter.volume, subtitle: null, reason: 'source' }
    }
    if (chapter.number > 0) {
      return { ...none, kind: 'chapter', number: chapter.number, volume: chapter.volume > 0 ? chapter.volume : null, subtitle: null, reason: 'source' }
    }
  }

  // « One Piece 1050 » : le dernier nombre du nom, hors mentions entre crochets ou parenthèses et hors « 3 en 1 »
  const plain = title.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ').replace(IN_ONE, ' ')
  const bare = [...plain.matchAll(/(?<![\p{L}\p{N}.])(\d+(?:[.,]\d+)?)(?![\p{L}\p{N}])/gu)].at(-1)
  const number = bare ? toNumber(bare[1]) : chapter.number > 0 ? chapter.number : null
  // « Berserk Deluxe 3 », « Naruto 3-en-1 » : plusieurs tomes reliés, même sans le mot « tome »
  const bundle = bundleIn(title)
  if (bundle || OMNIBUS.test(title)) {
    return { ...none, ...withBundle(bundle, pages), kind: 'volume', number, volume: number, subtitle: null, reason: 'title' }
  }
  if (pages && pages >= VOLUME_PAGES) return { ...none, ...withBundle(null, pages), kind: 'volume', number, volume: number, subtitle: null, reason: 'pages' }
  if (pages && pages <= CHAPTER_PAGES) return { ...none, kind: 'chapter', number, volume: null, subtitle: null, reason: 'pages' }
  return { ...none, kind: 'unknown', number, volume: null, subtitle: null, reason: 'none' }
}

/** Les tomes réunis : ceux que dit le titre, sinon une estimation pour un fichier bien plus gros qu'un tome. */
function withBundle(bundle: number | null, pages: number | null | undefined): Pick<ChapterFacts, 'bundle' | 'bundleFrom'> {
  if (bundle) return { bundle, bundleFrom: 'title' }
  if (pages && pages >= BUNDLE_PAGES) return { bundle: Math.max(2, Math.round(pages / PAGES_PER_VOLUME)), bundleFrom: 'pages' }
  return { bundle: null, bundleFrom: null }
}

const clean = (n: number) => Number(n.toFixed(2))

/** « Tome 16 », « Tomes 1 à 10 », « Tome 1 (3 en 1) », « Chapitre 12 » ou « Tome 3 · Chapitres 12 à 20 ». */
export function simpleName(facts: ChapterFacts): string | null {
  if (facts.number === null || facts.kind === 'unknown') return null
  const from = clean(facts.number)
  const to = facts.end !== null ? clean(facts.end) : null
  if (facts.kind === 'volume') {
    if (to !== null) return to === from + 1 ? t('Volumes {a} and {b}', { a: from, b: to }) : t('Volumes {from} to {to}', { from, to })
    const name = t('Volume {n}', { n: from })
    return facts.bundle && facts.bundleFrom === 'title' ? `${name} (${t('{n} in 1', { n: facts.bundle })})` : name
  }
  const name = to !== null ? t('Chapters {from} to {to}', { from, to }) : t('Chapter {n}', { n: from })
  return facts.volume !== null ? `${t('Volume {n}', { n: clean(facts.volume) })} · ${name}` : name
}

/** Tomes contenus dans une entrée : 10 pour « Tome 1 à 10 », 3 pour « 3 en 1 », 1 sinon (estimations exclues). */
export function volumesIn(facts: ChapterFacts): number {
  if (facts.kind !== 'volume') return 0
  if (facts.end !== null && facts.number !== null) return Math.max(1, Math.floor(facts.end) - Math.floor(facts.number) + 1)
  return facts.bundleFrom === 'title' && facts.bundle ? facts.bundle : 1
}

/** Une entrée qui réunit plusieurs tomes, d'après son titre ou (estimation) son nombre de pages. */
export const isBundle = (facts: ChapterFacts) => facts.kind === 'volume' && (volumesIn(facts) > 1 || !!facts.bundle)

/** Le nom à afficher selon le réglage ; sans titre, le nom se déduit du type et du numéro. */
export function chapterName(chapter: Chapter, facts: ChapterFacts, names: ChapterNames): string {
  if (names === 'simplified' || !chapter.title) {
    const simple = simpleName(facts)
    if (simple) return facts.subtitle && names === 'simplified' ? `${simple} : ${facts.subtitle}` : simple
  }
  if (chapter.title) return chapter.title
  const parts = []
  if (chapter.volume > 0) parts.push(t('Vol. {n}', { n: chapter.volume }))
  parts.push(chapter.number > 0 ? t('Chapter {n}', { n: clean(chapter.number) }) : t('Chapter'))
  return parts.join(' · ')
}

export interface KindCount {
  /** Entrées de la liste reconnues comme tomes */
  volumes: number
  /** Les autres entrées : chapitres et inconnus */
  chapters: number
  /** Tomes réellement contenus : « Tome 1 à 10 » en compte dix */
  volumesInside: number
}

/** Les tomes d'un côté, le reste (chapitres et inconnus) de l'autre. */
export function countKinds(facts: ChapterFacts[]): KindCount {
  const volumes = facts.filter((f) => f.kind === 'volume')
  return { volumes: volumes.length, chapters: facts.length - volumes.length, volumesInside: volumes.reduce((n, f) => n + volumesIn(f), 0) }
}

/**
 * L'étiquette d'une liste : « Tomes · 17 », « Chapitres · 22 », « Tomes · 5 · Chapitres · 17 »,
 * ou « Tomes · 27 (en 3 fichiers) » quand des tomes sont reliés ensemble.
 */
export function kindsLabel({ volumes, chapters, volumesInside }: KindCount): string {
  const inside = volumesInside > volumes ? `${t('Volumes')} · ${volumesInside} ${t('(in {n} files)', { n: volumes })}` : `${t('Volumes')} · ${volumes}`
  if (volumes && chapters) return `${inside} · ${t('Chapters')} · ${chapters}`
  if (volumes) return inside
  return chapters ? `${t('Chapters')} · ${chapters}` : t('Chapters')
}

const KEYWORDS = /(?:chapters?|chapitres?|chap|ch|c|volumes?|vol|tomes?|t|v|#)\.?\s*(?=\d)|\b(?:to|à|and|et)\b|\b[2-9]\s*(?:en|in)\s*1\b/giu

/** Le nom réduit à ce qu'il dit : sans les mots « Chapitre », « Tome »…, la ponctuation ni les zéros en tête. */
const gist = (text: string) =>
  text
    .toLowerCase()
    .replace(KEYWORDS, ' ')
    .replace(/(?<!\d)0+(?=\d)/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * La simplification retire-t-elle quelque chose de ce nom (titre du manga, identifiant, groupe de traduction) ?
 * Changer « Chapitre » en « Chapter » ou « 01 » en « 1 » ne compte pas.
 */
export function simplifies(chapter: Chapter, facts: ChapterFacts): boolean {
  if (!chapter.title || facts.reason !== 'title') return false
  return gist(chapterName(chapter, facts, 'simplified')) !== gist(chapter.title)
}

/** Le réglage « noms simplifiés » change-t-il quelque chose de visible pour ces chapitres ? */
export function simplifiesNames(chapters: Chapter[], facts: ChapterFacts[]): boolean {
  const changed = chapters.filter((chapter, i) => simplifies(chapter, facts[i])).length
  return changed > 0 && changed >= chapters.length / 2
}

/**
 * L'ordre de lecture d'une liste qui mêle tomes et chapitres : les tomes d'abord, par numéro, puis les chapitres
 * parus depuis. Un chapitre rangé dans un tome (« Vol. 3 Ch. 12 ») suit ce tome. Triés par nom, les fichiers
 * mettraient « Chapitre 141 » avant « Volume 1 ». Une liste d'une seule sorte garde son ordre.
 */
export function readingOrder<T extends Pick<Chapter, 'title' | 'number' | 'volume'>>(chapters: T[]): T[] {
  const facts = chapters.map((c) => chapterFacts(c))
  const volumes = facts.some((f) => f.kind === 'volume' && f.number !== null)
  const loose = facts.some((f) => f.kind === 'chapter' && f.number !== null)
  if (!volumes || !loose) return chapters
  const key = (f: ChapterFacts): [number, number] => {
    if (f.number === null || f.kind === 'unknown') return [Infinity, Infinity]
    if (f.kind === 'volume') return [f.number, -Infinity]
    return [f.volume ?? Infinity, f.number]
  }
  return chapters
    .map((chapter, i) => ({ chapter, i, key: key(facts[i]) }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.i - b.i)
    .map((e) => e.chapter)
}

/** Jusqu'où vont des fichiers : le dernier tome et le dernier chapitre qu'ils contiennent. */
export interface Coverage {
  volume: number | null
  chapter: number | null
}

const top = (f: ChapterFacts) => (f.number === null ? null : (f.end ?? f.number))

/**
 * Ce que couvrent les chapitres [owned] (des fichiers importés) face à la liste [others] d'une source.
 * Quand la source range ses chapitres dans des tomes, les tomes possédés couvrent ces chapitres-là.
 */
export function coverage(owned: ChapterFacts[], others: ChapterFacts[] = []): Coverage {
  let volume: number | null = null
  let chapter: number | null = null
  for (const f of owned) {
    const last = top(f)
    if (last === null) continue
    if (f.kind === 'volume') volume = Math.max(volume ?? last, last)
    if (f.kind === 'chapter') chapter = Math.max(chapter ?? last, last)
  }
  if (volume !== null) {
    for (const f of others) {
      const last = top(f)
      if (f.kind === 'chapter' && last !== null && f.volume !== null && f.volume <= volume) chapter = Math.max(chapter ?? last, last)
    }
  }
  return { volume, chapter }
}

/**
 * Ce chapitre de la source est-il déjà dans les fichiers ? null quand on ne peut pas le savoir : des tomes d'un côté,
 * des chapitres de l'autre, sans rien qui dise dans quel tome tombe chaque chapitre.
 */
export function isCovered(c: Coverage, f: ChapterFacts): boolean | null {
  const last = top(f)
  if (last === null || f.kind === 'unknown') return null
  if (f.kind === 'volume') return c.volume !== null ? last <= c.volume : c.chapter !== null ? null : false
  if (c.chapter !== null) return last <= c.chapter
  if (f.volume !== null && c.volume !== null) return f.volume <= c.volume
  return c.volume !== null ? null : false
}

/**
 * Le titre d'un chapitre de roman sans le « Chapitre 12 - » du début quand ce numéro est celui qu'on affiche déjà à côté.
 * Un titre qui n'est que ce préfixe reste tel quel.
 */
export function novelTitle(title: string, label: string): string {
  const number = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const prefix = new RegExp(`^\\s*(?:chapitre|chapter|chap\\.?|ch\\.?|cap[ií]tulo|capitolo|kapitel|episode|épisode|ep\\.?)\\s*#?\\s*${number}(?![\\d.])\\s*(?:[-:–—.|]+\\s*)?`, 'i')
  const rest = title.replace(prefix, '').trim()
  return rest && rest !== title.trim() ? rest : title
}
