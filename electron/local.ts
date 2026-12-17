// Mangas présents sur le disque : archives CBZ/ZIP importées, dossiers d'images et téléchargements.
import { open, readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import StreamZip from 'node-stream-zip'
import type { Chapter, ImportCandidate, ImportSkipped, Manga, ReaderPage } from '../shared/types'
import { mangaFromIndex } from './backup-format.ts'
import { BOOK, scanBook } from './books.ts'
import { cleanTitle, localId } from './names.ts'
import { t } from '../shared/i18n.ts'
import { readingOrder } from '../shared/chapters.ts'

const IMAGE = /\.(jpe?g|png|gif|webp|avif|bmp)$/i
export const ARCHIVE = /\.(cbz|cbr|zip)$/i
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
export const naturalSort = (a: string, b: string) => collator.compare(a, b)

export const zipUrl = (file: string, entry: string) =>
  `kimg://zip/?f=${encodeURIComponent(file)}&e=${encodeURIComponent(entry)}`
export const fileUrl = (file: string) => `kimg://file/?f=${encodeURIComponent(file)}`

export async function archiveEntries(file: string): Promise<string[]> {
  const zip = new StreamZip.async({ file })
  try {
    const entries = Object.values(await zip.entries())
    return entries
      .filter((e) => !e.isDirectory && IMAGE.test(e.name) && !e.name.startsWith('__MACOSX'))
      .map((e) => e.name)
      .sort(naturalSort)
  } finally {
    await zip.close()
  }
}

export async function readZipEntry(file: string, entry: string): Promise<Buffer> {
  const zip = new StreamZip.async({ file })
  try {
    return await zip.entryData(entry)
  } finally {
    await zip.close()
  }
}

async function folderImages(dir: string): Promise<string[]> {
  const names = await readdir(dir)
  return names.filter((n) => IMAGE.test(n) && !n.startsWith('.')).sort(naturalSort).map((n) => path.join(dir, n))
}

/** Les pages d'un chapitre dans une archive Android qui les contient tous. */
export async function matchingEntries(file: string, pattern: string): Promise<string[]> {
  const wanted = new RegExp(`^(?:${pattern})$`)
  return (await archiveEntries(file)).filter((e) => wanted.test(path.posix.basename(e).split('.')[0]))
}

/** Un chapitre local est désigné par `chemin` ou `chemin\0sous-dossier` pour une archive à plusieurs dossiers. */
export async function localPages(chapterUrl: string, pattern: string | null = null): Promise<ReaderPage[]> {
  const [target, folder] = chapterUrl.split('\u0000')
  const info = await stat(target)
  let sources: string[]
  if (info.isDirectory()) {
    sources = (await folderImages(target)).map(fileUrl)
  } else {
    const entries = pattern ? await matchingEntries(target, pattern) : await archiveEntries(target)
    sources = entries
      .filter((e) => folder === undefined || path.posix.dirname(e) === folder)
      .map((e) => zipUrl(target, e))
  }
  return sources.map((src, i) => ({ id: String(i), url: src, src }))
}

export { localId }

function chapter(url: string, title: string, number: number, date: number): Chapter {
  return {
    id: localId(url),
    title,
    number,
    volume: 0,
    url,
    scanlator: null,
    uploadDate: date,
    branch: null,
  }
}

const baseName = (target: string) => path.basename(target).replace(ARCHIVE, '')

/** Décrit un chemin comme un manga, ou null s'il ne contient aucune image. */
export async function scanLocal(target: string): Promise<Manga | null> {
  // Un EPUB ou un PDF est un livre à lire, pas des pages
  if (BOOK.test(target)) return scanBook(target)
  const info = await stat(target)
  const chapters: Chapter[] = []
  let cover: string | null = null
  // Première page de chaque chapitre : la couverture est celle du premier dans l'ordre de lecture
  const firstPages = new Map<string, string>()

  if (info.isDirectory()) {
    const entries = (await readdir(target, { withFileTypes: true })).sort((a, b) => naturalSort(a.name, b.name))
    for (const entry of entries) {
      // Fichiers cachés : entre autres les « .chapitre.part » d'un téléchargement en cours
      if (entry.name.startsWith('.')) continue
      const child = path.join(target, entry.name)
      if (entry.isFile() && ARCHIVE.test(entry.name)) {
        const images = await archiveEntries(child).catch(() => [])
        if (!images.length) continue
        firstPages.set(child, zipUrl(child, images[0]))
        chapters.push(chapter(child, baseName(child), chapters.length + 1, info.mtimeMs))
      } else if (entry.isDirectory()) {
        const images = await folderImages(child)
        if (!images.length) continue
        firstPages.set(child, fileUrl(images[0]))
        chapters.push(chapter(child, entry.name, chapters.length + 1, info.mtimeMs))
      }
    }
    const loose = await folderImages(target)
    if (!chapters.length && loose.length) {
      cover = fileUrl(loose[0])
      chapters.push(chapter(target, path.basename(target), 1, info.mtimeMs))
    }
  } else if (ARCHIVE.test(target)) {
    const images = await archiveEntries(target)
    if (!images.length) return null
    cover = zipUrl(target, images[0])
    const folders = [...new Set(images.map((e) => path.posix.dirname(e)))].sort(naturalSort)
    if (folders.length > 1) {
      folders.forEach((folder, i) =>
        chapters.push(chapter(`${target}\u0000${folder}`, folder === '.' ? 'Pages' : folder, i + 1, info.mtimeMs)),
      )
    } else {
      chapters.push(chapter(target, baseName(target), 1, info.mtimeMs))
    }
  }

  if (!chapters.length) return null
  // « Chapitre 141 » avant « Volume 1 » par ordre alphabétique : les tomes passent d'abord
  const ordered = readingOrder(chapters).map((c, i) => ({ ...c, number: i + 1 }))
  cover ??= firstPages.get(ordered[0].url) ?? null
  return {
    id: localId(target),
    title: baseName(target),
    altTitles: [],
    url: target,
    publicUrl: '',
    rating: -1,
    contentRating: null,
    coverUrl: cover,
    largeCoverUrl: null,
    tags: [],
    state: null,
    authors: [],
    description: null,
    source: 'LOCAL',
    chapters: ordered,
  }
}

export interface IndexedFile {
  chapterId: string
  path: string
  /** Renseigné quand l'archive contient plusieurs chapitres */
  pattern: string | null
}

export interface IndexedManga {
  manga: Manga
  /** Chapitres bien présents sur le disque */
  files: IndexedFile[]
}

async function indexedArchive(file: string): Promise<IndexedManga | null> {
  const index = await readZipEntry(file, 'index.json')
    .then((data) => mangaFromIndex(data.toString('utf8')))
    .catch(() => null)
  if (!index) return null
  const entries = await archiveEntries(file)
  const files = index.files.flatMap(({ chapterId, pattern }) => {
    const wanted = pattern && new RegExp(`^(?:${pattern})$`)
    const present = wanted && entries.some((e) => wanted.test(path.posix.basename(e).split('.')[0]))
    return present ? [{ chapterId, path: file, pattern }] : []
  })
  return files.length ? { manga: index.manga, files } : null
}

/** Un téléchargement Kotatsu (dossier ou archive) : un manga connu d'une source. */
export async function readIndexed(target: string): Promise<IndexedManga | null> {
  const info = await stat(target).catch(() => null)
  if (!info) return null
  if (!info.isDirectory()) return ARCHIVE.test(target) ? indexedArchive(target) : null
  const index = await readFile(path.join(target, 'index.json'), 'utf8').then(mangaFromIndex).catch(() => null)
  if (!index) return null
  const present = new Set(await readdir(target))
  // Seuls les noms présents dans le dossier sont acceptés : l'index ne peut pas désigner un fichier ailleurs
  const files = index.files
    .filter(({ file }) => file !== null && present.has(file))
    .map(({ chapterId, file }) => ({ chapterId, path: path.join(target, file!), pattern: null }))
  return files.length ? { manga: index.manga, files } : null
}

/** Les téléchargements Kotatsu que contient un dossier, lui compris. */
export async function scanIndexed(dir: string): Promise<IndexedManga[]> {
  const self = await readIndexed(dir)
  if (self) return [self]
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const found: IndexedManga[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !(entry.isDirectory() || ARCHIVE.test(entry.name))) continue
    const manga = await readIndexed(path.join(dir, entry.name))
    if (manga) found.push(manga)
  }
  return found
}

/** Un `.cbr` est souvent un ZIP renommé : c'est le contenu qui tranche. */
async function archiveKind(file: string): Promise<'zip' | 'rar' | 'unknown'> {
  const handle = await open(file, 'r')
  try {
    const head = Buffer.alloc(4)
    await handle.read(head, 0, 4, 0)
    if (head.toString('latin1', 0, 2) === 'PK') return 'zip'
    return head.toString('latin1') === 'Rar!' ? 'rar' : 'unknown'
  } finally {
    await handle.close()
  }
}

export interface Discovery {
  candidates: ImportCandidate[]
  skipped: ImportSkipped[]
}

/**
 * Cherche les mangas d'un dossier choisi par l'utilisateur. Un dossier d'archives (ou de dossiers
 * d'images) est une série ; un dossier qui range des séries est parcouru, et ses archives isolées
 * sont chacune un manga.
 */
export async function discover(root: string, depth = 0, out: Discovery = { candidates: [], skipped: [] }): Promise<Discovery> {
  const entries = (await readdir(root, { withFileTypes: true }).catch(() => []))
    .filter((e) => !e.name.startsWith('.') && !e.name.startsWith('$'))
    .sort((a, b) => naturalSort(a.name, b.name))

  const indexed = entries.some((e) => e.name === 'index.json') ? await readIndexed(root) : null
  if (indexed) {
    out.candidates.push(await indexedCandidate(root, indexed))
    return out
  }

  // Les livres (EPUB, PDF) sont chacun un roman, où qu'ils soient rangés
  for (const entry of entries) {
    if (!entry.isFile() || !BOOK.test(entry.name)) continue
    const file = path.join(root, entry.name)
    const book = await scanBook(file).catch((error: Error) => error)
    if (book instanceof Error || !book) out.skipped.push({ path: file, reason: book instanceof Error ? book.message : t('Nothing to read in this file') })
    else out.candidates.push({ path: file, title: book.title, kind: 'book', chapters: book.chapters!.length, bytes: (await stat(file)).size, already: false })
  }

  const archives: { path: string; bytes: number }[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !ARCHIVE.test(entry.name)) continue
    const file = path.join(root, entry.name)
    const kind = await archiveKind(file).catch(() => 'unknown' as const)
    if (kind === 'zip') archives.push({ path: file, bytes: (await stat(file)).size })
    else out.skipped.push({ path: file, reason: kind === 'rar' ? t('RAR format not supported') : t('Unreadable archive') })
  }
  const images = entries.filter((e) => e.isFile() && IMAGE.test(e.name))
  const imageDirs: string[] = []
  const otherDirs: string[] = []
  for (const entry of entries.filter((e) => e.isDirectory())) {
    const dir = path.join(root, entry.name)
    const inside = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const flat = inside.some((e) => IMAGE.test(e.name)) && !inside.some((e) => e.isDirectory() || ARCHIVE.test(e.name))
    ;(flat ? imageDirs : otherDirs).push(dir)
  }

  if (!otherDirs.length) {
    const parts = archives.length + imageDirs.length
    if (!parts && !images.length) return out
    // Un dossier qui ne range que des livres n'est pas une série de volumes
    if (!images.length && !imageDirs.length && archives.length && out.candidates.some((c) => c.kind === 'book' && path.dirname(c.path) === root)) {
      for (const archive of archives) out.candidates.push({ path: archive.path, title: cleanTitle(baseName(archive.path)), kind: 'volume', chapters: 1, bytes: archive.bytes, already: false })
      return out
    }
    out.candidates.push({
      path: root,
      title: cleanTitle(path.basename(root)),
      kind: 'series',
      chapters: parts || 1,
      bytes: archives.reduce((sum, a) => sum + a.bytes, 0),
      already: false,
    })
    return out
  }

  for (const archive of archives) {
    const download = await indexedArchive(archive.path)
    out.candidates.push(
      download
        ? await indexedCandidate(archive.path, download)
        : { path: archive.path, title: cleanTitle(baseName(archive.path)), kind: 'volume', chapters: 1, bytes: archive.bytes, already: false },
    )
  }
  if (depth < 4) for (const dir of [...imageDirs, ...otherDirs]) await discover(dir, depth + 1, out)
  return out
}

async function indexedCandidate(target: string, { manga, files }: IndexedManga): Promise<ImportCandidate> {
  let bytes = 0
  for (const file of new Set(files.map((f) => f.path))) bytes += (await stat(file)).size
  return { path: target, title: manga.title, kind: 'kotatsu', chapters: files.length, bytes, already: false }
}

/** Les parties d'une série, pour qui préfère un manga par fichier. */
export async function seriesParts(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  return entries
    .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || ARCHIVE.test(e.name)))
    .map((e) => path.join(dir, e.name))
    .sort(naturalSort)
}

/** Les mangas d'un dossier de bibliothèque : une archive ou un sous-dossier chacun. */
export async function scanDirectory(dir: string): Promise<Manga[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const found: Manga[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (!entry.isDirectory() && !ARCHIVE.test(entry.name) && !BOOK.test(entry.name)) continue
    // Les téléchargements Kotatsu sont rattachés à leur source, pas traités comme des fichiers anonymes
    if (await readIndexed(path.join(dir, entry.name))) continue
    const manga = await scanLocal(path.join(dir, entry.name)).catch(() => null)
    if (manga) found.push(manga)
  }
  return found
}
