// File de téléchargement : un chapitre à la fois, quelques pages en parallèle.
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { load } from 'cheerio/slim'
import { ZipFile } from 'yazl'
import { chapterFacts, chapterName } from '../shared/chapters.ts'
import type { Chapter, DownloadJob, DownloadPhase, DownloadStatus, Manga, ReaderPage, Settings } from '../shared/types'
import type { Database } from './db'
import type { ImageData } from './images'
import { chapterLabel, safeName } from './names'
import { t } from '../shared/i18n.ts'

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
}

export interface DownloadDeps {
  db: Database
  settings: () => Settings
  pages: (manga: Manga, chapter: Chapter) => Promise<ReaderPage[]>
  /** Le texte d'un chapitre de roman tel que le site le donne */
  text: (manga: Manga, chapter: Chapter) => Promise<string>
  image: (src: string) => Promise<ImageData>
  /** Copie la couverture du site, pour que la fiche s'affiche hors ligne */
  keepCover: (manga: Manga) => Promise<void>
  changed: () => void
}

/** Ce que l'on sait du lot en cours, pour dire où il en est. */
interface Progress {
  chapterId: string | null
  chapterTitle: string | null
  phase: DownloadPhase | null
  pagesDone: number
  pagesTotal: number
  bytes: number
  retry: string | null
  /** Pages reçues et chapitres finis depuis le début du lot, pour estimer la suite */
  pages: number
  chapterPages: number[]
  started: number
  /** Octets reçus au fil du temps, sur une fenêtre glissante */
  samples: { time: number; bytes: number }[]
}

const WINDOW_MS = 6000

const fresh = (): Progress => ({
  chapterId: null,
  chapterTitle: null,
  phase: null,
  pagesDone: 0,
  pagesTotal: 0,
  bytes: 0,
  retry: null,
  pages: 0,
  chapterPages: [],
  started: Date.now(),
  samples: [],
})

class Stopped extends Error {}

export class Downloads {
  private active: number | null = null
  private stopRequested = false
  private current = 0
  private progress = fresh()
  private ticker: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: DownloadDeps) {
    deps.db.run("UPDATE jobs SET status = 'queued' WHERE status = 'running'")
  }

  list(): DownloadJob[] {
    const { db } = this.deps
    return db.all('SELECT * FROM jobs ORDER BY id DESC').map((row) => {
      const manga = db.shown(db.requireManga(row.manga_id))
      const chapterIds: string[] = JSON.parse(row.chapters)
      const active = row.id === this.active
      const p = active ? this.progress : fresh()
      return {
        id: row.id,
        mangaId: manga.id,
        title: manga.title,
        cover: manga.coverUrl,
        source: manga.source,
        total: chapterIds.length,
        done: row.done,
        current: active ? this.current : 0,
        status: row.status as DownloadStatus,
        error: row.error,
        chapterIds,
        chapterId: p.chapterId,
        chapterTitle: p.chapterTitle,
        phase: p.phase,
        pagesDone: p.pagesDone,
        pagesTotal: p.pagesTotal,
        bytes: p.bytes,
        speed: active ? this.speed() : 0,
        eta: active ? this.eta(chapterIds.length - row.done) : null,
        retry: p.retry,
      }
    })
  }

  /** Octets par seconde sur les dernières secondes : une page qui bloque fait retomber la vitesse. */
  private speed(): number {
    const now = Date.now()
    const samples = this.progress.samples.filter((x) => now - x.time <= WINDOW_MS)
    if (!samples.length) return 0
    const span = Math.max(now - Math.min(samples[0].time, now - 1000), 1000)
    return Math.round((samples.reduce((sum, x) => sum + x.bytes, 0) * 1000) / span)
  }

  /** Secondes restantes : le rythme des pages depuis le début, et la taille moyenne des chapitres déjà vus. */
  private eta(chaptersLeft: number): number | null {
    const p = this.progress
    if (p.pages < 3) return null
    const known = [...p.chapterPages, ...(p.pagesTotal ? [p.pagesTotal] : [])]
    const perChapter = known.reduce((sum, n) => sum + n, 0) / known.length
    const remaining = Math.max(p.pagesTotal - p.pagesDone, 0) + Math.max(chaptersLeft - 1, 0) * perChapter
    const perPage = (Date.now() - p.started) / 1000 / p.pages
    return Math.round(remaining * perPage)
  }

  private set(patch: Partial<Progress>): void {
    Object.assign(this.progress, patch)
    this.deps.changed()
  }

  add(mangaId: string, chapterIds: string[]): void {
    const { db } = this.deps
    const known = new Set(
      db.all<{ chapter_id: string }>('SELECT chapter_id FROM downloads WHERE manga_id = ?', mangaId).map((r) => r.chapter_id),
    )
    const wanted = chapterIds.filter((id) => !known.has(id))
    if (!wanted.length) return
    db.run("INSERT INTO jobs (manga_id, chapters, status) VALUES (?, ?, 'queued')", mangaId, JSON.stringify(wanted))
    this.deps.changed()
    void this.pump()
  }

  pause(id: number): void {
    this.setStatus(id, 'paused')
    if (this.active === id) this.stopRequested = true
  }

  resume(id: number): void {
    this.setStatus(id, 'queued')
    void this.pump()
  }

  cancel(id: number): void {
    if (this.active === id) this.stopRequested = true
    this.deps.db.run('DELETE FROM jobs WHERE id = ?', id)
    this.deps.changed()
  }

  /** Efface définitivement des chapitres téléchargés (nettoyage après lecture). */
  async delete(mangaId: string, chapterIds: string[]): Promise<void> {
    const { db } = this.deps
    for (const chapterId of chapterIds) {
      const row = db.get<{ path: string }>('SELECT path FROM downloads WHERE manga_id = ? AND chapter_id = ?', mangaId, chapterId)
      if (!row) continue
      db.run('DELETE FROM downloads WHERE manga_id = ? AND chapter_id = ?', mangaId, chapterId)
      // Une archive peut porter plusieurs chapitres : elle reste tant que l'un d'eux en a besoin
      if (!db.get('SELECT 1 FROM downloads WHERE path = ?', row.path)) await rm(row.path, { recursive: true, force: true })
    }
    this.deps.changed()
  }

  async pump(): Promise<void> {
    if (this.active !== null) return
    const { db } = this.deps
    const job = db.get("SELECT * FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1")
    if (!job) return
    this.active = job.id
    this.stopRequested = false
    this.progress = fresh()
    // La vitesse et le temps restant bougent même quand aucune page n'arrive
    this.ticker = setInterval(() => this.deps.changed(), 1000)
    this.setStatus(job.id, 'running')
    try {
      const manga = db.requireManga(job.manga_id)
      void this.deps.keepCover(manga).catch(() => {})
      const chapters = new Map(db.chapters(manga.id)?.map((c) => [c.id, c]) ?? [])
      const ids: string[] = JSON.parse(job.chapters)
      for (let i = job.done; i < ids.length; i++) {
        const chapter = chapters.get(ids[i])
        if (chapter) await (db.kind(manga.id) === 'novel' ? this.novel(manga, chapter) : this.chapter(manga, chapter))
        db.run('UPDATE jobs SET done = ? WHERE id = ?', i + 1, job.id)
        this.deps.changed()
      }
      this.setStatus(job.id, 'done')
    } catch (error) {
      if (!(error instanceof Stopped)) {
        db.run("UPDATE jobs SET status = 'error', error = ? WHERE id = ?", (error as Error).message, job.id)
        this.deps.changed()
      }
    } finally {
      if (this.ticker) clearInterval(this.ticker)
      this.ticker = null
      this.active = null
      this.current = 0
      this.progress = fresh()
      void this.pump()
    }
  }

  private setStatus(id: number, status: DownloadStatus): void {
    this.deps.db.run('UPDATE jobs SET status = ?, error = NULL WHERE id = ?', status, id)
    this.deps.changed()
  }

  private async chapter(manga: Manga, chapter: Chapter): Promise<void> {
    const { db, settings } = this.deps
    const { downloadDir, downloadFormat } = settings()
    const dir = path.join(downloadDir, safeName(`${manga.title} [${manga.source}]`))
    await mkdir(dir, { recursive: true })
    // La fin de l'identifiant distingue deux chapitres de même nom
    const name = `${safeName(chapterLabel(chapter))} (${chapter.id.slice(-6)})`
    const partial = path.join(dir, `.${name}.part`)
    await rm(partial, { recursive: true, force: true })
    await mkdir(partial)
    this.current = 0
    this.set({
      chapterId: chapter.id,
      chapterTitle: chapterName(chapter, chapterFacts(chapter), settings().chapterNames),
      phase: 'listing',
      pagesDone: 0,
      pagesTotal: 0,
      retry: null,
    })
    try {
      const pages = await this.retry(() => this.deps.pages(manga, chapter))
      if (!pages.length) throw new Error(t('Chapter without pages'))
      this.set({ phase: 'images', pagesTotal: pages.length })
      const names: string[] = new Array(pages.length)
      let next = 0
      let done = 0
      let bytes = 0
      const worker = async () => {
        while (next < pages.length) {
          if (this.stopRequested) throw new Stopped()
          const index = next++
          const { data, mime } = await this.retry(() => this.deps.image(pages[index].src))
          names[index] = `${String(index + 1).padStart(4, '0')}.${EXTENSIONS[mime] ?? 'img'}`
          await writeFile(path.join(partial, names[index]), data)
          bytes += data.length
          this.current = ++done / pages.length
          const p = this.progress
          p.samples.push({ time: Date.now(), bytes: data.length })
          p.samples = p.samples.filter((x) => Date.now() - x.time <= WINDOW_MS)
          this.set({ pagesDone: done, bytes: p.bytes + data.length, pages: p.pages + 1 })
        }
      }
      const results = await Promise.allSettled([worker(), worker(), worker()])
      const failure = results.find((r) => r.status === 'rejected')
      if (failure) throw failure.reason

      this.set({ phase: 'packing', chapterPages: [...this.progress.chapterPages, pages.length] })
      let target: string
      if (downloadFormat === 'cbz') {
        target = path.join(dir, `${name}.cbz`)
        const zip = new ZipFile()
        // Les images sont déjà compressées
        for (const page of names) zip.addFile(path.join(partial, page), page, { compress: false })
        zip.end()
        await pipeline(zip.outputStream, createWriteStream(`${target}.tmp`))
        await rename(`${target}.tmp`, target)
        bytes = (await stat(target)).size
      } else {
        target = path.join(dir, name)
        await rm(target, { recursive: true, force: true })
        await rename(partial, target)
      }
      db.run(
        'INSERT OR REPLACE INTO downloads (manga_id, chapter_id, path, pages, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        manga.id,
        chapter.id,
        target,
        pages.length,
        bytes,
        Date.now(),
      )
    } finally {
      await rm(partial, { recursive: true, force: true })
    }
  }

  /**
   * Un chapitre de roman : une page HTML qui se suffit à elle-même, ses illustrations intégrées.
   * Une illustration introuvable garde son adresse : le texte compte plus qu'elle.
   */
  private async novel(manga: Manga, chapter: Chapter): Promise<void> {
    const { db, settings } = this.deps
    const dir = path.join(settings().downloadDir, safeName(`${manga.title} [${manga.source}]`))
    await mkdir(dir, { recursive: true })
    const target = path.join(dir, `${safeName(chapterLabel(chapter))} (${chapter.id.slice(-6)}).html`)
    this.current = 0
    this.set({
      chapterId: chapter.id,
      chapterTitle: chapterName(chapter, chapterFacts(chapter), settings().chapterNames),
      phase: 'text',
      pagesDone: 0,
      pagesTotal: 0,
      retry: null,
    })
    const html = await this.retry(() => this.deps.text(manga, chapter))
    if (!html.trim()) throw new Error(t('Chapter not found'))
    if (this.stopRequested) throw new Stopped()
    let bytes = Buffer.byteLength(html)
    this.received(bytes)
    this.current = 0.5

    // Les lettres restent telles quelles, sans être réécrites en entités
    const $ = load(html, { encodeEntities: 'utf8' } as never, false)
    const images = $('img[src]')
      .toArray()
      .filter((el) => /^https?:/i.test(el.attribs.src))
    if (images.length) this.set({ phase: 'pictures', pagesTotal: images.length })
    const source = encodeURIComponent(manga.source)
    for (const [i, el] of images.entries()) {
      if (this.stopRequested) throw new Stopped()
      const picture = await this.retry(() => this.deps.image(`kimg://page/?s=${source}&u=${encodeURIComponent(el.attribs.src)}`)).catch(() => null)
      if (picture) {
        $(el).attr('src', `data:${picture.mime};base64,${picture.data.toString('base64')}`).removeAttr('srcset')
        bytes += picture.data.length
        this.received(picture.data.length)
      }
      this.current = 0.5 + ((i + 1) / images.length) * 0.5
      this.set({ pagesDone: i + 1 })
    }

    const saved = images.length ? $.html() : html
    await writeFile(`${target}.tmp`, saved)
    await rename(`${target}.tmp`, target)
    this.current = 1
    const p = this.progress
    this.set({ pagesTotal: 0, pagesDone: 0, pages: p.pages + 1, chapterPages: [...p.chapterPages, 1] })
    db.run(
      'INSERT OR REPLACE INTO downloads (manga_id, chapter_id, path, pages, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      manga.id,
      chapter.id,
      target,
      0,
      Buffer.byteLength(saved),
      Date.now(),
    )
  }

  /** Compte des octets reçus, pour la vitesse affichée. */
  private received(bytes: number): void {
    const p = this.progress
    p.samples.push({ time: Date.now(), bytes })
    p.samples = p.samples.filter((x) => Date.now() - x.time <= WINDOW_MS)
    this.set({ bytes: p.bytes + bytes })
  }

  private async retry<T>(task: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await task()
      } catch (error) {
        if (attempt >= 3 || this.stopRequested) throw error
        const phase = this.progress.phase === 'retrying' ? 'images' : (this.progress.phase ?? 'images')
        this.set({ phase: 'retrying', retry: `${attempt}/3 · ${(error as Error).message.split('\n')[0].slice(0, 120)}` })
        await new Promise((resolve) => setTimeout(resolve, attempt * 1500))
        this.set({ phase, retry: null })
      }
    }
  }
}
