import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import StreamZip from 'node-stream-zip'
import { ZipFile } from 'yazl'
import type { Database } from './db'
import { toHistory } from './db'
import {
  expiredBackups, isLong, long, mangaFromBackup, mangaToBackup, parseBackupJson, settingsFromAndroid, statsByDay, stringifyBackupJson,
} from './backup-format'
import type { ImportSummary } from '../shared/types'
import { t } from '../shared/i18n.ts'

const FILE_PREFIX = 'bunyomi_'

export async function exportBackup(db: Database, file: string): Promise<void> {
  // Les mangas locaux n'ont pas de sens sur un autre appareil
  const manga = (id: string) => {
    const found = db.manga(id)
    // Le format de l'application Android ne connaît pas les romans
    return found && found.source !== 'LOCAL' && isLong(id) && db.kind(id) === 'manga' ? found : null
  }

  const history = db.all('SELECT * FROM history').flatMap((row) => {
    const h = toHistory(row)
    const m = manga(h.mangaId)
    if (!m) return []
    return [
      {
        manga_id: long(h.mangaId),
        created_at: h.createdAt,
        updated_at: h.updatedAt,
        chapter_id: long(h.chapterId),
        page: h.page,
        scroll: h.scroll,
        percent: h.percent,
        chapters: h.chapters,
        manga: mangaToBackup(m),
      },
    ]
  })

  const categories = db.categories().filter((c) => c.kind === 'manga').map((c) => ({
    category_id: c.id,
    created_at: c.createdAt,
    sort_key: c.sortKey,
    title: c.title,
    order: 'NEWEST',
    track: c.track,
    show_in_lib: true,
  }))

  const favourites = db.all('SELECT * FROM favourites').flatMap((row) => {
    const m = manga(row.manga_id)
    if (!m) return []
    return [
      {
        manga_id: long(row.manga_id),
        category_id: row.category_id,
        sort_key: 0,
        pinned: false,
        created_at: row.created_at,
        manga: mangaToBackup(m),
      },
    ]
  })

  const grouped = Map.groupBy(db.bookmarks(), (b) => b.mangaId)
  const bookmarks = [...grouped].flatMap(([id, list]) => {
    const m = manga(id)
    if (!m) return []
    const { tags, ...rest } = mangaToBackup(m)
    return [
      {
        manga: { ...rest, tags: [] },
        tags,
        bookmarks: list.map((b) => ({
          manga_id: long(b.mangaId),
          page_id: long(isLong(b.pageId) ? b.pageId : '0'),
          chapter_id: long(b.chapterId),
          page: b.page,
          scroll: Math.round(b.scroll),
          image_url: b.imageUrl,
          created_at: b.createdAt,
          percent: b.percent,
        })),
      },
    ]
  })

  const sources = db
    .all('SELECT * FROM sources WHERE enabled = 1')
    .map((r, i) => ({ source: r.name, sort_key: i, used_at: r.used_at, added_in: 0, pinned: !!r.pinned, enabled: true }))

  const zip = new ZipFile()
  const add = (name: string, value: unknown) => zip.addBuffer(Buffer.from(stringifyBackupJson(value)), name)
  // Même ordre que l'application Android, qui restaure les entrées dans l'ordre où elles viennent
  add('index', [{ app_id: 'io.github.kotatsuredo.kotatsu', app_version: 2049, created_at: Date.now() }])
  add('history', history)
  add('categories', categories)
  add('favourites', favourites)
  add('bookmarks', bookmarks)
  add('sources', sources)
  // Ignorée par Android : les réglages propres à la version de bureau
  const { proxyPassword: _, ...settings } = db.settings()
  add('desktop_settings', settings)
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(`${file}.tmp`))
  await rename(`${file}.tmp`, file)
}

export async function importBackup(db: Database, file: string): Promise<ImportSummary> {
  const zip = new StreamZip.async({ file })
  const sections = new Map<string, any>()
  const result: ImportSummary = { history: 0, favourites: 0, categories: 0, bookmarks: 0, stats: 0, settings: false, errors: [] }
  try {
    for (const entry of Object.values(await zip.entries())) {
      if (entry.isDirectory) continue
      const name = path.posix.basename(entry.name.replaceAll('\\', '/')).replace(/\.json$/i, '').toLowerCase()
      try {
        sections.set(name, parseBackupJson((await zip.entryData(entry)).toString('utf8')))
      } catch (error) {
        result.errors.push(`${name}: ${(error as Error).message}`)
      }
    }
  } finally {
    await zip.close()
  }
  if (!['history', 'favourites', 'categories', 'bookmarks'].some((name) => sections.has(name))) {
    throw new Error(t('This file is not a Kotatsu backup'))
  }

  const list = (name: string): any[] => (Array.isArray(sections.get(name)) ? sections.get(name) : [])
  const each = (name: string, work: (entry: any) => void) => {
    for (const entry of list(name)) {
      try {
        work(entry)
      } catch (error) {
        if (result.errors.length < 20) result.errors.push(`${name}: ${(error as Error).message}`)
      }
    }
  }

  db.transaction(() => {
    const keep = (raw: any, tags?: any[]) => {
      const manga = mangaFromBackup(raw, tags)
      if (!db.manga(manga.id)) db.saveManga(manga)
      return manga.id
    }

    // Les catégories sont reconnues par leur nom : les numéros diffèrent d'un appareil à l'autre
    const categoryIds = new Map<number, number>()
    const byTitle = new Map(db.categories().map((c) => [c.title, c.id]))
    each('categories', (c) => {
      let id = byTitle.get(c.title)
      if (id === undefined) {
        id = db.createCategory(c.title, c.created_at, c.track ?? true)
        byTitle.set(c.title, id)
        result.categories++
      }
      categoryIds.set(c.category_id, id)
    })

    // Un fichier du téléphone n'est retrouvé que si ses chapitres ont déjà été importés sur ce PC
    let unreachable = 0
    each('history', (h) => {
      if (h.manga.source === 'LOCAL' && !db.manga(String(h.manga.id))) return void unreachable++
      const mangaId = keep(h.manga)
      const current = db.history(mangaId)
      // La lecture la plus récente l'emporte
      if (current && current.updatedAt >= h.updated_at) return
      db.saveHistory({
        mangaId,
        chapterId: String(h.chapter_id),
        page: h.page,
        scroll: h.scroll,
        percent: h.percent ?? -1,
        chapters: h.chapters ?? 0,
        createdAt: h.created_at,
        updatedAt: h.updated_at,
      })
      result.history++
    })

    each('favourites', (f) => {
      const mangaId = keep(f.manga)
      let category = categoryIds.get(f.category_id)
      if (category === undefined) {
        const imported = t('Imported|category')
        category = byTitle.get(imported) ?? db.createCategory(imported)
        byTitle.set(imported, category)
      }
      const changes = db.run('INSERT OR IGNORE INTO favourites VALUES (?, ?, ?)', mangaId, category, f.created_at).changes
      result.favourites += Number(changes)
    })

    each('bookmarks', (group) => {
      const mangaId = keep(group.manga, group.tags)
      for (const b of group.bookmarks) {
        const known = db.get('SELECT 1 FROM bookmarks WHERE manga_id = ? AND chapter_id = ? AND page = ?', mangaId, String(b.chapter_id), b.page)
        if (!known) result.bookmarks++
        db.addBookmark({
          mangaId,
          chapterId: String(b.chapter_id),
          pageId: String(b.page_id),
          page: b.page,
          scroll: b.scroll,
          imageUrl: b.image_url,
          createdAt: b.created_at,
          percent: b.percent,
        })
      }
    })

    each('sources', (s) => {
      db.run(
        `INSERT INTO sources (name, pinned, enabled, used_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET pinned = excluded.pinned, enabled = excluded.enabled`,
        s.source,
        s.pinned ? 1 : 0,
        s.enabled === false ? 0 : 1,
        s.used_at ?? 0,
      )
    })

    for (const day of statsByDay(list('statistics'))) {
      if (!db.manga(day.mangaId)) continue
      // Le plus grand des deux : réimporter la même sauvegarde ne double rien
      db.run(
        `INSERT INTO stats VALUES (?, ?, ?, ?)
         ON CONFLICT(manga_id, day) DO UPDATE SET ms = MAX(ms, excluded.ms), pages = MAX(pages, excluded.pages)`,
        day.mangaId,
        day.day,
        day.ms,
        day.pages,
      )
      result.stats++
    }
    if (unreachable) result.errors.push(t('{n} reading(s) of phone files that are not on this PC', { n: unreachable }))

    const first = (name: string) => (Array.isArray(sections.get(name)) ? sections.get(name)[0] : sections.get(name))
    const android = first('settings')
    if (android) {
      db.updateSettings(settingsFromAndroid(android, first('reader_grid')))
      result.settings = true
    }

    const desktop = sections.get('desktop_settings')
    if (desktop) {
      // Les dossiers d'une autre machine n'ont pas à remplacer ceux d'ici
      const { downloadDir, savePagesDir, localDirs, periodicBackupDir, ...rest } = desktop
      db.updateSettings(rest)
      result.settings = true
    }
  })
  return result
}

export const backupFileName = () => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')
  return `${FILE_PREFIX}${stamp}.bk.zip`
}

export async function periodicBackup(db: Database): Promise<void> {
  const s = db.settings()
  if (!s.periodicBackup || !s.periodicBackupDir) return
  if (Date.now() - s.lastBackupAt < s.periodicBackupDays * 86_400_000) return
  await mkdir(s.periodicBackupDir, { recursive: true })
  await exportBackup(db, path.join(s.periodicBackupDir, backupFileName()))
  db.updateSettings({ lastBackupAt: Date.now() })
  if (s.periodicBackupKeep > 0) {
    const old = expiredBackups(await readdir(s.periodicBackupDir), s.periodicBackupKeep)
    for (const name of old) await rm(path.join(s.periodicBackupDir, name), { force: true })
  }
}
