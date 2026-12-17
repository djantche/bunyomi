// Livres importés (EPUB et PDF) : décrits comme un roman de la bibliothèque, lus par le lecteur de texte.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { load } from 'cheerio/slim'
import StreamZip from 'node-stream-zip'
import type { Chapter, Manga } from '../shared/types'
import { cleanTitle, localId } from './names.ts'
import { readPdfInfo, readPdfPages } from './pdf.ts'
import { t } from '../shared/i18n.ts'

export const BOOK = /\.(epub|pdf)$/i
const PDF = /\.pdf$/i

/** Une section d'un chapitre : les fichiers d'un chapitre EPUB sont séparés par ce caractère dans l'adresse. */
const FILE_SEPARATOR = '\u0001'

const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
}
/** Une image plus lourde n'est pas intégrée au texte, ni plus que cette somme par chapitre. */
const MAX_IMAGE = 5 * 1024 * 1024
const MAX_IMAGES = 30 * 1024 * 1024

const decode = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
/** Le chemin, dans l'archive, de ce qu'un fichier désigne par `href` (sans le fragment). */
const resolve = (from: string, href: string): string => path.posix.normalize(path.posix.join(path.posix.dirname(from), decode(href.split('#')[0])))
const stripBom = (text: string) => text.replace(/^﻿/, '')
const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
/** Le texte réécrit garde ses lettres telles quelles : « è » ou « 漢 » en entités pèseraient plusieurs fois plus. */
const UTF8 = { encodeEntities: 'utf8' } as never

class Epub {
  private readonly zip: StreamZip.StreamZipAsync
  private readonly names: Set<string>

  private constructor(zip: StreamZip.StreamZipAsync, names: Set<string>) {
    this.zip = zip
    this.names = names
  }

  static async open(file: string): Promise<Epub> {
    const zip = new StreamZip.async({ file })
    try {
      return new Epub(zip, new Set(Object.values(await zip.entries()).filter((e) => !e.isDirectory).map((e) => e.name)))
    } catch (error) {
      await zip.close().catch(() => {})
      throw error
    }
  }

  has(name: string): boolean {
    return this.names.has(name)
  }

  async data(name: string): Promise<Buffer> {
    return this.zip.entryData(name)
  }

  async text(name: string): Promise<string> {
    return stripBom((await this.data(name)).toString('utf8'))
  }

  close(): Promise<void> {
    return this.zip.close()
  }
}

interface Item {
  id: string
  href: string
  type: string
  properties: string[]
}

/** Une ligne de la table des matières : un fichier, et une ancre à l'intérieur quand le fichier porte plusieurs chapitres. */
interface Entry {
  file: string
  fragment: string | null
  text: string
}

interface Package {
  title: string | null
  authors: string[]
  description: string | null
  cover: string | null
  /** Les fichiers de texte dans l'ordre de lecture */
  spine: string[]
  toc: Entry[]
}

/** Le contenu du livre dans l'ordre de lecture, sans la table des matières. */
async function readSpine(epub: Epub): Promise<{ spine: string[]; items: Map<string, Item>; root: string; opf: ReturnType<typeof load> }> {
  const container = load(await epub.text('META-INF/container.xml'), { xml: true })
  const root = container('rootfile').attr('full-path')
  if (!root || !epub.has(root)) throw new Error(t('This EPUB file is damaged.'))
  const opf = load(await epub.text(root), { xml: true })
  const items = new Map<string, Item>()
  opf('manifest > item').each((_, el) => {
    const { id, href, 'media-type': type, properties } = el.attribs
    if (id && href) items.set(id, { id, href: resolve(root, href), type: type ?? '', properties: (properties ?? '').split(/\s+/).filter(Boolean) })
  })
  const spine: string[] = []
  opf('spine > itemref').each((_, el) => {
    const item = items.get(el.attribs.idref)
    // Les pages hors lecture (notes, table des matières) ne sont pas des chapitres
    if (item && el.attribs.linear !== 'no' && /x?html|xml/.test(item.type) && !item.properties.includes('nav') && epub.has(item.href)) spine.push(item.href)
  })
  return { spine, items, root, opf }
}

async function readPackage(epub: Epub): Promise<Package> {
  const { spine, items, root, opf } = await readSpine(epub)
  const meta = (name: string) =>
    opf('metadata')
      .find(`dc\\:${name}`)
      .map((_, el) => clean(opf(el).text()))
      .get()
      .filter(Boolean)
  const coverId = opf('metadata meta[name="cover"]').attr('content')
  const cover = [...items.values()].find((i) => i.properties.includes('cover-image')) ?? (coverId ? items.get(coverId) : undefined)

  // Table des matières : le sommaire EPUB 3, sinon le fichier NCX d'EPUB 2
  const toc: Entry[] = []
  const note = (href: string | undefined, label: string, from: string) => {
    if (!href || /^[a-z]+:/i.test(href)) return
    const text = clean(label)
    if (text) toc.push({ file: resolve(from, href), fragment: href.includes('#') ? decode(href.split('#')[1]) || null : null, text })
  }
  const nav = [...items.values()].find((i) => i.properties.includes('nav'))
  if (nav && epub.has(nav.href)) {
    const $ = load(await epub.text(nav.href))
    const navs = $('nav').toArray()
    const list = navs.find((n) => `${n.attribs['epub:type'] ?? ''} ${n.attribs.role ?? ''}`.match(/\btoc\b|doc-toc/)) ?? navs[0]
    if (list) $(list).find('a[href]').each((_, a) => note(a.attribs.href, $(a).text(), nav.href))
  }
  if (!toc.length) {
    const ncx = [...items.values()].find((i) => i.type === 'application/x-dtbncx+xml')
    if (ncx && epub.has(ncx.href)) {
      const $ = load(await epub.text(ncx.href), { xml: true })
      $('navPoint').each((_, point) => note($(point).children('content').attr('src'), $(point).children('navLabel').text(), ncx.href))
    }
  }

  return {
    title: meta('title')[0] ?? null,
    authors: meta('creator'),
    description: meta('description')[0] ? clean(load(meta('description')[0]).text()) : null,
    cover: cover && epub.has(cover.href) ? cover.href : null,
    spine,
    toc,
  }
}

/** Un endroit du livre : le n-ième fichier de la lecture et la position dans son source. */
interface Position {
  file: number
  offset: number
}

/** Ce qu'un morceau de source montre : du texte, ou au moins une image. */
const plain = (html: string) => html.replace(/<head[\s\S]*?<\/head>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]*>/gi, '').replace(/\s+/g, ' ').trim()
const readable = (html: string) => plain(html).length >= 20 || /<img\b|<image\b/i.test(html)

/** Les sources de plusieurs fichiers, gardées le temps d'un scan. */
class Sources {
  private readonly texts = new Map<string, string>()
  private readonly trees = new Map<string, ReturnType<typeof load>>()
  private readonly epub: Epub

  constructor(epub: Epub) {
    this.epub = epub
  }

  async text(file: string): Promise<string> {
    if (!this.texts.has(file)) this.texts.set(file, await this.epub.text(file))
    return this.texts.get(file)!
  }

  async tree(file: string) {
    if (!this.trees.has(file)) this.trees.set(file, load(await this.text(file), { withStartIndices: true } as never))
    return this.trees.get(file)!
  }

  /** Où commence l'élément portant cet identifiant : au début de son titre ou de sa division plutôt qu'au milieu. */
  async offsetOf(file: string, fragment: string | null): Promise<number> {
    if (!fragment) return 0
    const $ = await this.tree(file)
    const found = $(`[id="${fragment.replace(/"/g, '')}"], a[name="${fragment.replace(/"/g, '')}"]`)[0] as unknown as DomNode | undefined
    if (!found || found.startIndex === undefined) return 0
    let node = found
    // Un repère placé en tête d'un titre ou d'une division commence avec elle
    while (node.parent && !/^(body|html)$/i.test(node.parent.name ?? '') && node.parent.type === 'tag') {
      const before = node.parent.children.find((c) => c.type === 'tag' || (c.type === 'text' && (c.data ?? '').trim() !== ''))
      if (before !== node || node.parent.startIndex === undefined) break
      node = node.parent
    }
    return node.startIndex ?? 0
  }

  /** Les morceaux de source entre deux positions, un par fichier. */
  async range(spine: string[], from: Position, to: Position | null): Promise<{ file: string; html: string }[]> {
    const pieces: { file: string; html: string }[] = []
    const last = to ? to.file : spine.length - 1
    for (let p = from.file; p <= last; p++) {
      const text = await this.text(spine[p])
      const start = p === from.file ? from.offset : 0
      const end = to && p === to.file ? to.offset : text.length
      if (end > start) pieces.push({ file: spine[p], html: text.slice(start, end) })
    }
    return pieces
  }
}

interface DomNode {
  type: string
  name?: string
  data?: string
  startIndex?: number | null
  parent: DomNode | null
  children: DomNode[]
}

const encode = (from: Position, to: Position | null) => [from.file, from.offset, to?.file ?? '', to?.offset ?? ''].join(FILE_SEPARATOR)
const decodeRange = (text: string): { from: Position; to: Position | null } => {
  const [file, offset, toFile, toOffset] = text.split(FILE_SEPARATOR)
  return { from: { file: Number(file), offset: Number(offset) }, to: toFile === '' ? null : { file: Number(toFile), offset: Number(toOffset) } }
}

/**
 * Les algorithmes qui ne font que masquer une police embarquée : le texte, lui, reste lisible.
 * Tout autre chiffrement déclaré dans encryption.xml est un DRM.
 */
const FONT_OBFUSCATION = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'])

/** Le nom du DRM qui chiffre le texte du livre, ou null si le livre est lisible. */
export async function epubProtection(epub: { has(name: string): boolean; text(name: string): Promise<string> }): Promise<string | null> {
  if (!epub.has('META-INF/encryption.xml')) return null
  const $ = load(await epub.text('META-INF/encryption.xml'), { xml: true })
  const locked = $('EncryptedData, enc\\:EncryptedData')
    .toArray()
    .some((el) => !FONT_OBFUSCATION.has($(el).find('EncryptionMethod, enc\\:EncryptionMethod').first().attr('Algorithm') ?? ''))
  if (!locked) return null
  if (epub.has('META-INF/license.lcpl')) return 'Readium LCP'
  if (epub.has('META-INF/rights.xml')) return 'Adobe'
  if (epub.has('META-INF/sinf.xml')) return 'Apple'
  return 'DRM'
}

/** Un livre protégé ne s'ouvre qu'avec la clé de son vendeur : on le dit plutôt que d'afficher du texte chiffré. */
const protectedError = (name: string) =>
  new Error(name === 'DRM' ? t('This book is protected by DRM and cannot be read here.') : t('This book is protected by DRM ({name}) and cannot be read here.', { name }))

async function scanEpub(target: string): Promise<Manga | null> {
  const epub = await Epub.open(target)
  try {
    const drm = await epubProtection(epub)
    if (drm) throw protectedError(drm)
    const book = await readPackage(epub)
    const sources = new Sources(epub)
    const where = new Map(book.spine.map((file, i) => [file, i]))

    // Chaque ligne de la table des matières est un début de chapitre, à sa place dans le texte
    let marks: (Position & { title: string | null })[] = []
    for (const entry of book.toc) {
      const file = where.get(entry.file)
      if (file !== undefined) marks.push({ file, offset: await sources.offsetOf(entry.file, entry.fragment), title: entry.text })
    }
    marks.sort((a, b) => a.file - b.file || a.offset - b.offset)
    marks = marks.filter((m, i) => i === 0 || m.file !== marks[i - 1].file || m.offset !== marks[i - 1].offset)
    if (!marks.length) {
      // Sans table des matières, chaque fichier lisible est un chapitre, nommé d'après son premier titre
      for (const [file, name] of book.spine.entries()) {
        const text = await sources.text(name)
        if (!readable(text)) continue
        const heading = clean((await sources.tree(name))('h1, h2, h3').first().text())
        marks.push({ file, offset: 0, title: heading && heading.length <= 120 ? heading : null })
      }
    } else if (marks[0].file > 0 || marks[0].offset > 0) {
      // Couverture, page de titre : un premier chapitre, s'il y a quelque chose à lire
      const before = await sources.range(book.spine, { file: 0, offset: 0 }, marks[0])
      if (before.some((piece) => readable(piece.html))) marks.unshift({ file: 0, offset: 0, title: t('Beginning') })
    }

    const chapters: Chapter[] = []
    for (const [i, mark] of marks.entries()) {
      const end = marks[i + 1] ?? null
      // Une division qui ne contient rien (titre de partie, page blanche) n'est pas un chapitre
      if (!(await sources.range(book.spine, mark, end)).some((piece) => readable(piece.html))) continue
      const url = `${target}\u0000${encode(mark, end)}`
      chapters.push({
        id: localId(url),
        title: mark.title ?? t('Section {n}', { n: chapters.length + 1 }),
        number: chapters.length + 1,
        volume: 0,
        url,
        scanlator: null,
        // Un chapitre de livre n'a pas de date de parution : celle du fichier ne dirait rien
        uploadDate: 0,
        branch: null,
      })
    }
    if (!chapters.length) return null
    const cover = book.cover ? `kimg://zip/?f=${encodeURIComponent(target)}&e=${encodeURIComponent(book.cover)}` : null
    return bookManga(target, book.title, book.authors, book.description, cover, chapters)
  } finally {
    await epub.close()
  }
}

async function scanPdf(target: string): Promise<Manga> {
  const info = await readPdfInfo(target)
  const chapters: Chapter[] = info.chapters.map((c, i) => {
    const url = `${target}\u0000${c.from}-${c.to}`
    return { id: localId(url), title: c.title, number: i + 1, volume: 0, url, scanlator: null, uploadDate: 0, branch: null }
  })
  return bookManga(target, info.title, info.author ? [info.author] : [], null, null, chapters)
}

function bookManga(target: string, title: string | null, authors: string[], description: string | null, cover: string | null, chapters: Chapter[]): Manga {
  return {
    id: localId(target),
    // Sans titre dans le livre, celui du fichier, débarrassé des étiquettes de publication
    title: title ?? cleanTitle(path.basename(target).replace(BOOK, '')),
    altTitles: [],
    url: target,
    publicUrl: '',
    rating: -1,
    contentRating: null,
    coverUrl: cover,
    largeCoverUrl: null,
    tags: [],
    state: null,
    authors,
    description,
    source: 'LOCAL',
    chapters,
  }
}

/** Décrit un EPUB ou un PDF comme un roman ; null si le fichier n'a rien à lire. */
export async function scanBook(target: string): Promise<Manga | null> {
  await stat(target)
  return PDF.test(target) ? scanPdf(target) : scanEpub(target)
}

// ---- Le texte d'un chapitre ----

const NOTE = /\b(noteref|footnote|endnote|rearnote|doc-noteref|doc-footnote|doc-endnote)\b/

/** Le document d'un chapitre : le texte seul, sans styles ni scripts, avec ses images intégrées et ses notes ouvrables sur place. */
async function epubHtml(epub: Epub, pieces: { file: string; html: string }[]): Promise<string> {
  const whole = new Map<string, ReturnType<typeof load>>()
  const document = async (file: string) => {
    if (!whole.has(file)) whole.set(file, load(await epub.text(file)))
    return whole.get(file)!
  }
  let budget = MAX_IMAGES
  const parts: string[] = []
  for (const { file, html } of pieces) {
    const $ = load(html, UTF8)
    $('head, script, style, link, meta, title, iframe, object, embed, form, audio, video, noscript').remove()
    // Une couverture ou une illustration est souvent une image dans un SVG
    $('svg').each((_, el) => {
      const image = $(el).find('image').first()
      const href = image.attr('xlink:href') ?? image.attr('href')
      if (href) $(el).replaceWith($('<img>').attr('src', href))
      else $(el).remove()
    })
    for (const el of $('img').toArray()) {
      const src = el.attribs.src ?? ''
      if (src.startsWith('data:')) continue
      const entry = src && !/^[a-z]+:/i.test(src) ? resolve(file, src) : null
      const type = IMAGE_TYPES[path.posix.extname(entry ?? '').slice(1).toLowerCase()]
      const bytes = entry && type && epub.has(entry) ? await epub.data(entry) : null
      if (bytes && bytes.length <= MAX_IMAGE && bytes.length <= budget) {
        budget -= bytes.length
        $(el).attr('src', `data:${type};base64,${bytes.toString('base64')}`)
      } else $(el).remove()
    }
    // Les liens internes sont résolus une fois le chapitre assemblé : on note d'abord où ils mènent
    for (const el of $('a[href]').toArray()) {
      const href = el.attribs.href
      if (/^https?:/i.test(href)) continue
      $(el).removeAttr('href')
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue
      const fragment = href.includes('#') ? decode(href.split('#')[1]) : ''
      $(el).attr('data-to', `${href.startsWith('#') ? file : resolve(file, href)}#${fragment}`)
    }
    $('*').each((_, el) => {
      for (const name of Object.keys((el as { attribs?: Record<string, string> }).attribs ?? {})) {
        if (name === 'style' || name === 'srcset' || name.startsWith('on')) $(el).removeAttr(name)
      }
    })
    parts.push(($('body').length ? $('body').html() : $.root().html()) ?? '')
  }

  const $ = load(`<body>${parts.join('\n')}</body>`, UTF8)
  const ids = new Set($('[id]').map((_, el) => el.attribs.id).get())
  for (const el of $('a[data-to]').toArray()) {
    const [target, fragment] = el.attribs['data-to'].split('#')
    $(el).removeAttr('data-to')
    if (fragment && ids.has(fragment)) {
      $(el).attr('href', `#${fragment}`)
      continue
    }
    // Une note qui se trouve ailleurs dans le livre : son texte est repris sur place
    if (!fragment || !epub.has(target)) continue
    const other = await document(target)
    const note = other(`[id="${fragment.replace(/"/g, '')}"]`).first()
    const kinds = `${el.attribs['epub:type'] ?? ''} ${el.attribs.role ?? ''} ${note.attr('epub:type') ?? ''} ${note.attr('role') ?? ''}`
    if (!note.length || !NOTE.test(kinds)) continue
    const copy = note.clone()
    // Le lien de retour n'est pas le texte de la note
    copy
      .find('a[href]')
      .filter((_, a) => /\b(doc-)?backlink\b/.test(`${a.attribs['epub:type'] ?? ''} ${a.attribs.role ?? ''}`) || clean(other(a).text()).length <= 3)
      .remove()
    const text = clean(copy.text())
    if (text) $(el).attr('data-note', text)
  }
  return $('body').html() ?? ''
}

export async function bookHtml(chapterUrl: string): Promise<string> {
  const [file, rest = ''] = chapterUrl.split('\u0000')
  if (PDF.test(file)) {
    const [from, to] = rest.split('-').map(Number)
    return readPdfPages(file, from, to || from)
  }
  const epub = await Epub.open(file)
  try {
    const { spine } = await readSpine(epub)
    const { from, to } = decodeRange(rest)
    if (!spine[from.file]) throw new Error(t('Chapter not found'))
    return await epubHtml(epub, await new Sources(epub).range(spine, from, to))
  } finally {
    await epub.close()
  }
}
