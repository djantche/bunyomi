// Lire un PDF comme un roman : le texte de chaque page est remis en paragraphes, les signets font les chapitres.
// Seul le texte compte : un PDF fait de pages scannées n'a rien à lire et est refusé.
import { readFile } from 'node:fs/promises'
import { t } from '../shared/i18n.ts'

/** Ce que pdf.js donne pour un morceau de texte d'une page. */
export interface TextItem {
  str: string
  /** Matrice : [échelle x, 0, 0, échelle y, x, y] ; l'origine est en bas à gauche de la page */
  transform: number[]
  width: number
  height: number
}

interface Line {
  text: string
  x0: number
  x1: number
  y: number
  size: number
}

const SENTENCE_END = /[.!?…:»”"’)\]]$/
/**
 * Un titre de chapitre écrit dans la taille du texte : « Chapitre 2 : Point faible », « Prologue », « Part III »…
 * Les mots seuls doivent être suivis d'un séparateur, les autres d'un numéro.
 */
const CHAPTER_TITLE =
  /^(?:(?:prologue|épilogue|epilogue|interlude|intermède|postface|afterword|avant-propos|préface|preface|foreword)(?:\s*[:.–—-]|$)|(?:chapitre|chapter|chap\.?|partie|part|acte|act|livre|book|tome)\s*(?:\d+|[ivxlc]+\b))/i
/** Un titre fait de chiffres seuls (« 1 », « II ») marque une partie de chapitre, pas un chapitre. */
const SECTION_NUMBER = /^[\divxlc\s.]+$/i
const median = (values: number[]): number => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/** Les morceaux de texte d'une page, regroupés en lignes de haut en bas. */
export function linesOf(items: TextItem[]): Line[] {
  const pieces = items
    .filter((i) => i.str.trim() !== '')
    .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, size: i.height || Math.abs(i.transform[3]) }))
    .sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: { y: number; parts: typeof pieces }[] = []
  for (const piece of pieces) {
    const line = lines.find((l) => Math.abs(l.y - piece.y) <= piece.size * 0.5)
    if (line) line.parts.push(piece)
    else lines.push({ y: piece.y, parts: [piece] })
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map(({ y, parts }) => {
      parts.sort((a, b) => a.x - b.x)
      let text = ''
      let end = parts[0].x
      for (const part of parts) {
        // Un blanc entre deux morceaux qui ne se touchent pas
        if (text && part.x - end > part.size * 0.15 && !text.endsWith(' ') && !part.str.startsWith(' ')) text += ' '
        text += part.str
        end = part.x + part.w
      }
      return { text: text.trim(), x0: parts[0].x, x1: end, y, size: Math.max(...parts.map((p) => p.size)) }
    })
}

export interface Block {
  kind: 'p' | 'h'
  text: string
  /** La page se termine au milieu de ce paragraphe, qui peut continuer sur la suivante */
  open?: boolean
}

/** Remet les lignes d'une page en paragraphes et en titres. */
export function blocksOf(items: TextItem[], pageHeight: number): Block[] {
  let lines = linesOf(items)
  // Numéros de page en haut ou en bas : ils ne font pas partie du texte
  lines = lines.filter((l) => !(/^\d{1,4}$/.test(l.text) && (l.y < pageHeight * 0.1 || l.y > pageHeight * 0.9)))
  if (!lines.length) return []
  const body = median(lines.map((l) => l.size))
  const gaps = lines.slice(1).map((l, i) => lines[i].y - l.y).filter((g) => g > 0)
  const step = median(gaps) || body * 1.4
  const left = Math.min(...lines.map((l) => l.x0))
  const right = Math.max(...lines.map((l) => l.x1))
  const blocks: Block[] = []
  let current: Line[] = []
  const flush = () => {
    if (!current.length) return
    // Une coupure de fin de ligne n'est pas un tiret du texte
    let text = current[0].text
    for (const line of current.slice(1)) text = /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line.text) ? text.slice(0, -1) + line.text : `${text} ${line.text}`
    blocks.push({ kind: 'p', text })
    current = []
  }
  lines.forEach((line, i) => {
    const titled = i === 0 && line.text.length <= 90 && CHAPTER_TITLE.test(line.text) && !/[.,;]$/.test(line.text)
    if (line.size > body * 1.25 || titled) {
      // Un titre tient sur une ou plusieurs lignes de même taille
      const last = blocks[blocks.length - 1]
      const prev = lines[i - 1]
      if (!current.length && last?.kind === 'h' && prev && prev.size > body * 1.25 && prev.y - line.y < step * 1.3) last.text += ` ${line.text}`
      else {
        flush()
        blocks.push({ kind: 'h', text: line.text })
      }
      return
    }
    const prev = current[current.length - 1]
    if (prev) {
      const newParagraph =
        prev.y - line.y > step * 1.45 ||
        (line.x0 - left > body * 1.2 && SENTENCE_END.test(prev.text)) ||
        (prev.x1 < right - body * 4 && SENTENCE_END.test(prev.text))
      if (newParagraph) flush()
    }
    current.push(line)
  })
  const unfinished = current.length > 0 && !SENTENCE_END.test(current[current.length - 1].text)
  flush()
  if (unfinished) blocks[blocks.length - 1].open = true
  return blocks
}

/** Les blocs de plusieurs pages à la suite : un paragraphe coupé par un saut de page est recollé. */
export function joinPages(pages: Block[][]): Block[] {
  const out: Block[] = []
  for (const page of pages) {
    for (const block of page) {
      const last = out[out.length - 1]
      if (last?.kind === 'p' && last.open && block.kind === 'p') {
        last.text = /\p{L}-$/u.test(last.text) && /^\p{Ll}/u.test(block.text) ? last.text.slice(0, -1) + block.text : `${last.text} ${block.text}`
        last.open = block.open
      } else out.push({ ...block })
    }
  }
  return out
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const htmlOf = (blocks: Block[]): string => blocks.map((b) => (b.kind === 'h' ? `<h3>${escape(b.text)}</h3>` : `<p>${escape(b.text)}</p>`)).join('\n')

// ---- pdf.js ----

type PdfModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs')
type Document = Awaited<ReturnType<PdfModule['getDocument']>['promise']>
let library: Promise<PdfModule> | null = null

/** pdf.js ne se charge qu'à la première lecture d'un PDF. Son travailleur est ici repris tel quel, sans fichier à part. */
function pdfjs(): Promise<PdfModule> {
  library ??= (async () => {
    // Les versions minifiées : deux fois moins lourdes dans l'application
    ;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs')
    return (await import('pdfjs-dist/legacy/build/pdf.min.mjs')) as PdfModule
  })()
  return library
}

async function open(file: string): Promise<{ doc: Document; close: () => Promise<void> }> {
  const lib = await pdfjs()
  const data = new Uint8Array(await readFile(file))
  const task = lib.getDocument({ data, useSystemFonts: true, verbosity: 0 })
  try {
    return { doc: await task.promise, close: () => task.destroy() }
  } catch (error) {
    await task.destroy().catch(() => {})
    const { name, message } = error as Error
    if (name === 'PasswordException') throw new Error(t('This PDF is protected by a password.'))
    // Un chiffrement autre que celui de la norme est celui d'un DRM (Adobe, FileOpen…)
    if (/unknown encryption method/i.test(message)) throw new Error(t('This book is protected by DRM and cannot be read here.'))
    throw error
  }
}

async function pageBlocks(doc: Document, index: number): Promise<Block[]> {
  const page = await doc.getPage(index)
  const { height } = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  page.cleanup()
  return blocksOf(content.items.filter((i): i is typeof i & TextItem => 'str' in i) as TextItem[], height)
}

export interface PdfChapter {
  title: string
  /** Pages, à partir de 1, bornes comprises */
  from: number
  to: number
}

export interface PdfInfo {
  title: string | null
  author: string | null
  pages: number
  chapters: PdfChapter[]
}

/** Combien de pages par chapitre quand le document n'a pas de signets. */
const PAGES_PER_CHAPTER = 20

/** Ce qu'une page apporte au découpage : combien de texte, et le titre qui l'ouvre. */
export interface PageSummary {
  characters: number
  title: string | null
}

export function summaryOf(blocks: Block[]): PageSummary {
  const first = blocks[0]
  const title = first?.kind === 'h' && !SECTION_NUMBER.test(first.text) ? first.text.replace(/\s+/g, ' ').replace(/\s+:/, ' :') : null
  return { characters: blocks.reduce((sum, b) => sum + b.text.length, 0), title }
}

/**
 * Les chapitres d'après les titres en haut des pages, quand les signets manquent ou sont cassés.
 * Les pages sans texte du début (couverture, illustrations) ne forment pas de chapitre.
 */
export function chaptersFromPages(pages: PageSummary[]): PdfChapter[] | null {
  const seen = new Map<string, number>()
  for (const page of pages) if (page.title) seen.set(page.title, (seen.get(page.title) ?? 0) + 1)
  // Un titre répété sur plusieurs pages est un en-tête courant, pas un début de chapitre
  const starts = pages.flatMap((page, i) => (page.title && seen.get(page.title)! < 3 ? [{ title: page.title, page: i + 1 }] : []))
  if (starts.length < 2 || starts.length > pages.length / 2) return null
  const chapters = starts.map((s, i) => ({ title: s.title, from: s.page, to: (starts[i + 1]?.page ?? pages.length + 1) - 1 }))
  const before = pages.slice(0, starts[0].page - 1).reduce((sum, p) => sum + p.characters, 0)
  if (before >= 200) chapters.unshift({ title: t('Beginning'), from: 1, to: starts[0].page - 1 })
  return chapters
}

/** Au-delà, chercher les titres page par page prendrait trop de temps. */
const MAX_SCANNED_PAGES = 1500

/** Les chapitres : les signets de premier niveau, sinon les titres des pages, sinon des tranches de pages. */
async function chaptersOf(doc: Document, summaries: () => Promise<PageSummary[]>): Promise<PdfChapter[]> {
  const total = doc.numPages
  const outline = (await doc.getOutline().catch(() => null)) ?? []
  // Un seul signet qui contient tous les autres est le titre du livre
  const level = outline.length === 1 && outline[0].items?.length ? outline[0].items : outline
  const starts: { title: string; page: number }[] = []
  for (const entry of level) {
    try {
      const destination = typeof entry.dest === 'string' ? await doc.getDestination(entry.dest) : entry.dest
      if (!destination) continue
      const ref = destination[0]
      const page = typeof ref === 'number' ? ref : await doc.getPageIndex(ref)
      starts.push({ title: String(entry.title).trim() || t('Section {n}', { n: starts.length + 1 }), page: page + 1 })
    } catch {
      // Un signet cassé n'empêche pas de lire les autres
    }
  }
  const ordered = starts.sort((a, b) => a.page - b.page).filter((s, i, all) => i === 0 || s.page !== all[i - 1].page)
  if (ordered.length >= 2) {
    // Les pages avant le premier signet (couverture, titre) forment un premier chapitre
    const chapters = ordered.map((s, i) => ({ title: s.title, from: s.page, to: (ordered[i + 1]?.page ?? total + 1) - 1 }))
    if (ordered[0].page > 1) chapters.unshift({ title: t('Beginning'), from: 1, to: ordered[0].page - 1 })
    return chapters
  }
  if (total <= MAX_SCANNED_PAGES) {
    const found = chaptersFromPages(await summaries())
    if (found) return found
  }
  const chapters: PdfChapter[] = []
  for (let from = 1; from <= total; from += PAGES_PER_CHAPTER) {
    const to = Math.min(from + PAGES_PER_CHAPTER - 1, total)
    chapters.push({ title: t('Pages {from}–{to}', { from, to }), from, to })
  }
  return chapters
}

export async function readPdfInfo(file: string): Promise<PdfInfo> {
  const { doc, close } = await open(file)
  try {
    // Des pages prises dans tout le document : un roman s'ouvre souvent sur des illustrations sans texte
    const total = doc.numPages
    const sample = [...new Set(Array.from({ length: Math.min(total, 16) }, (_, i) => 1 + Math.floor((i * total) / Math.min(total, 16))))]
    let characters = 0
    for (const i of sample) {
      if (characters >= 60) break
      characters += summaryOf(await pageBlocks(doc, i)).characters
    }
    if (characters < 60) throw new Error(t('This PDF has no text to read: it seems to be made of scanned pages.'))
    const summaries = async () => {
      const pages: PageSummary[] = []
      for (let i = 1; i <= total; i++) pages.push(summaryOf(await pageBlocks(doc, i)))
      return pages
    }
    const meta = (await doc.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string } | undefined
    // Certains outils d'impression y mettent l'adresse de la page imprimée
    const title = meta?.Title?.trim()
    return { title: title && !/^(data|https?|file):/i.test(title) ? title : null, author: meta?.Author?.trim() || null, pages: total, chapters: await chaptersOf(doc, summaries) }
  } finally {
    await close()
  }
}

/** Le texte des pages `from` à `to` (à partir de 1), en HTML. */
export async function readPdfPages(file: string, from: number, to: number): Promise<string> {
  const { doc, close } = await open(file)
  try {
    const pages: Block[][] = []
    for (let i = Math.max(from, 1); i <= Math.min(to, doc.numPages); i++) pages.push(await pageBlocks(doc, i))
    return htmlOf(joinPages(pages))
  } finally {
    await close()
  }
}
