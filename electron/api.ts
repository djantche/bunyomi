// Toutes les méthodes que l'interface peut appeler (voir `Api` dans shared/types).
import { app, BrowserWindow, clipboard, dialog, net, powerSaveBlocker, shell } from 'electron'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type {
  Api, ApiMethod, AppError, AuthState, ChapterInfo, ChapterPreview, ImportCandidate, Kind, Manga, Settings, StatsStyle, SyncStep,
  SyncSummary,
} from '../shared/types'
import type { Accounts } from './accounts'
import { backupFileName, exportBackup, importBackup } from './backup'
import { browse, solveChallenge, sourceSession } from './browser'
import type { Database } from './db'
import { mergeDuplicates, tidyLocalTitles } from './duplicates'
import type { Downloads } from './downloads'
import type { Engine } from './engine'
import { removeCovers, storeCover } from './covers'
import { cacheSize, loadImage, mimeOf } from './images'
import { searchAnilist } from './metadata'
import { BOOK } from './books'
import {
  ARCHIVE, archiveEntries, discover, localId, localPages, matchingEntries, readIndexed, scanLocal,
  seriesParts, type IndexedManga,
} from './local'
import { cleanTitle, mergeChapters, safeName, similarity } from './names'
import { trashTargets } from './removal'
import { reachable, signature, topEntries } from './sync'
import type { Plugins } from './plugins/manager'
import { isPluginSource, pluginId } from './plugins/model'
import type { Sources } from './sources'
import type { Tracker } from './tracker'
import { define } from './dictionary'
import { Translator } from './translate'
import type { Updater } from './updates'
import { getLocale, t } from '../shared/i18n.ts'
import { inSpace, spaceOf } from '../shared/space.ts'

export interface Context {
  db: Database
  engine: () => Engine
  sources: Sources
  downloads: Downloads
  tracker: Tracker
  plugins: Plugins
  accounts: Accounts
  window: () => BrowserWindow | null
  settings: () => Settings
  applySettings: (patch: Partial<Settings>) => Promise<Settings>
  updater: Updater
  allowedPath: (file: string) => boolean
  userAgent: string
  cacheDir: string
  backupDir: string
  /** Couvertures choisies, reprises ou copiées au téléchargement */
  coversDir: string
  /** Garde sur le disque la couverture du site d'un manga téléchargé */
  keepCover: (manga: Manga) => Promise<void>
  emit: (event: string, payload?: unknown) => void
  lock: { locked: boolean }
}

type Handlers = { [M in ApiMethod]: (...args: Parameters<Api[M]>) => ReturnType<Api[M]> | Promise<ReturnType<Api[M]>> }

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }

function hashPassword(password: string, salt = randomBytes(16).toString('hex')): string {
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`
}

function checkPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(password, salt, 32))
}

export function createHandlers(ctx: Context): Handlers {
  const { db, sources, downloads, tracker, accounts } = ctx
  const engine = () => ctx.engine()
  let blocker: number | null = null
  const translator = new Translator(db, engine, ctx.allowedPath, ctx.settings)

  const withSrc = (b: ReturnType<Database['bookmarks']>[number], manga: Manga) => ({
    ...b,
    // Les pages d'une source sont redemandées à travers le moteur, les locales sont déjà des URL kimg
    src: b.imageUrl.startsWith('kimg:')
      ? b.imageUrl
      : `kimg://page/?s=${encodeURIComponent(manga.source)}&i=${b.pageId}&u=${encodeURIComponent(b.imageUrl)}`,
  })

  /** Mangas et romans séparés : seul l'espace affiché est listé */
  const visible = (m: { kind: Kind }) => inSpace(m.kind, spaceOf(ctx.settings()))

  const items = (sql: string, ...params: (string | number)[]) =>
    db.items(db.all<{ data: string }>(sql, ...params)).filter((m) => !sources.isHidden(m) && visible(m))

  const authState = (name: string) => engine().call<AuthState>('auth', { source: name })

  const changed = () => ctx.emit('library')

  // Chemins que l'utilisateur a retirés en gardant les fichiers : un nouveau balayage les laisse de côté
  const ignored = () => new Set(db.value<string[]>('ignoredPaths', []))
  const ignoreKey = (file: string, pattern: string | null) => (pattern ? `${file}\n${pattern}` : file)
  const forget = (target: string) => {
    const inside = (p: string) => p === target || p.startsWith(target + path.sep) || p.startsWith(`${target}\n`)
    db.setValue('ignoredPaths', [...ignored()].filter((p) => !inside(p)))
  }

  const addLocal = (found: Manga[]) => {
    const skip = ignored()
    const kept = found.filter((m) => !skip.has(m.url))
    db.transaction(() =>
      kept.forEach((m) => db.saveManga({ ...m, title: db.manga(m.id)?.title ?? m.title })),
    )
    const ids = new Set([...db.value<string[]>('localManga', []), ...kept.map((m) => m.id)])
    db.setValue('localManga', [...ids])
    return kept
  }

  /** Rattache les chapitres déjà sur le disque à leur manga, pour les lire hors ligne. */
  const addDownloaded = async (found: IndexedManga[]) => {
    const skip = ignored()
    for (const { manga, files } of found) {
      const wanted = files.filter((f) => !skip.has(ignoreKey(f.path, f.pattern)))
      if (!wanted.length) continue
      // Un dossier vu avant que son index n'arrive (copie en cours) ne doit pas rester en double
      const anonymous = localId(wanted[0].pattern ? wanted[0].path : path.dirname(wanted[0].path))
      db.setValue('localManga', db.value<string[]>('localManga', []).filter((id) => id !== anonymous))
      const known = db.manga(manga.id)
      if (known?.source === 'LOCAL') {
        // Fiche venue d'une sauvegarde du téléphone : l'index dit de quelle source elle sort
        db.run('UPDATE manga SET source = ?, data = ?, chapters = NULL WHERE id = ?', manga.source, JSON.stringify({ ...manga, chapters: undefined }), manga.id)
      }
      const listed = db.chapters(manga.id)
      if (!listed) {
        db.saveManga(manga)
        // La liste ne contient que les chapitres téléchargés : à redemander à la source dès que possible
        db.run('UPDATE manga SET details_at = 0 WHERE id = ?', manga.id)
      } else {
        const onDisk = new Set(wanted.map((f) => f.chapterId))
        const merged = mergeChapters(listed, (manga.chapters ?? []).filter((c) => onDisk.has(c.id)))
        if (merged !== listed) db.run('UPDATE manga SET chapters = ? WHERE id = ?', JSON.stringify(merged), manga.id)
      }
      if (!db.custom(manga.id).savedCover) void ctx.keepCover(db.requireManga(manga.id)).catch(() => {})
      for (const file of wanted) {
        if (db.get('SELECT 1 FROM downloads WHERE manga_id = ? AND chapter_id = ?', manga.id, file.chapterId)) continue
        const pages = await (file.pattern ? matchingEntries(file.path, file.pattern) : archiveEntries(file.path)).catch(() => [])
        if (!pages.length) continue
        const { size, mtimeMs } = await stat(file.path)
        // Une archive partagée n'est comptée qu'une fois dans la place occupée
        const counted = db.get('SELECT 1 FROM downloads WHERE path = ?', file.path) ? 0 : size
        db.run(
          'INSERT INTO downloads (manga_id, chapter_id, path, pages, bytes, created_at, pattern) VALUES (?, ?, ?, ?, ?, ?, ?)',
          manga.id, file.chapterId, file.path, pages.length, counted, Math.round(mtimeMs), file.pattern,
        )
      }
    }
  }

  interface Row { chapter_id: string; path: string; pattern: string | null; bytes: number }

  /** Les fichiers d'un manga (ou de certains chapitres), et ses dossiers propres. */
  const filesOf = async (mangaId: string, chapterIds: string[] | null) => {
    const manga = db.requireManga(mangaId)
    const rows = db
      .all<Row>('SELECT chapter_id, path, pattern, bytes FROM downloads WHERE manga_id = ?', mangaId)
      .filter((r) => !chapterIds || chapterIds.includes(r.chapter_id))
    const files = new Set<string>()
    const folders = new Set<string>()
    const { downloadDir } = ctx.settings()

    for (const row of rows) {
      // Une archive encore utile à d'autres chapitres n'est pas à effacer
      const others = db
        .all<{ chapter_id: string }>('SELECT chapter_id FROM downloads WHERE path = ?', row.path)
        .some((o) => !rows.some((r) => r.chapter_id === o.chapter_id))
      if (others) continue
      files.add(row.path)
      const parent = path.dirname(row.path)
      if (!row.pattern && (existsSync(path.join(parent, 'index.json')) || path.dirname(parent) === downloadDir)) {
        folders.add(parent)
      }
    }

    if (manga.source === 'LOCAL' && !chapterIds) {
      const isDirectory = (await stat(manga.url).catch(() => null))?.isDirectory()
      if (isDirectory) folders.add(manga.url)
      for (const chapter of db.chapters(mangaId) ?? []) {
        const target = chapter.url.split('\u0000')[0]
        const info = await stat(target).catch(() => null)
        if (!info) continue
        // D'un dossier on n'efface que les images : le reste n'appartient pas au manga
        if (info.isDirectory()) for (const page of await localPages(target)) files.add(new URL(page.src).searchParams.get('f')!)
        else files.add(target)
      }
    }

    const bytes = [...files].reduce((sum, f) => sum + (statSync(f, { throwIfNoEntry: false })?.size ?? 0), 0)
    return { manga, rows, files: [...files], folders: [...folders], bytes }
  }

  const trash = async (files: string[], folders: string[]): Promise<string[]> => {
    const s = ctx.settings()
    const targets = trashTargets(
      { files, folders, protectedDirs: [app.getPath('home'), s.downloadDir, ...s.localDirs] },
      (dir) => readdirSync(dir),
    )
    const failed: string[] = []
    // La corbeille plutôt qu'un effacement définitif : une erreur reste réparable
    for (const target of targets) {
      if (existsSync(target)) await shell.trashItem(target).catch(() => failed.push(target))
    }
    return failed
  }

  let lastScan = new Map<string, ImportCandidate>()

  // ---- Pages et tailles des chapitres sur le disque ----
  // Relire chaque archive à chaque ouverture de fiche serait lent sur un disque réseau : la date du fichier suffit
  const infoCache = new Map<string, { version: number; info: ChapterInfo }>()
  const fileInfo = async (target: string, pattern: string | null, knownBytes: number): Promise<ChapterInfo | null> => {
    const base = target.split('\u0000')[0]
    const info = await stat(base).catch(() => null)
    if (!info) return null
    const key = `${target}\n${pattern ?? ''}`
    const cached = infoCache.get(key)
    if (cached?.version === info.mtimeMs) return cached.info
    const pages = await localPages(target, pattern).catch(() => [])
    if (!pages.length) return null
    let bytes = knownBytes
    if (!bytes && info.isDirectory()) {
      for (const page of pages) bytes += (await stat(new URL(page.src).searchParams.get('f')!).catch(() => null))?.size ?? 0
    } else if (!bytes && base === target && !pattern) bytes = info.size
    const result = { cover: pages[0].src, pages: pages.length, bytes }
    infoCache.set(key, { version: info.mtimeMs, info: result })
    return result
  }

  // ---- Première page des chapitres en ligne ----
  // Une liste de pages par chapitre : quelques demandes à la fois seulement, et gardées d'une session à l'autre
  const previews = new Map<string, Record<string, ChapterPreview>>()
  const previewsOf = (mangaId: string) => {
    let found = previews.get(mangaId)
    if (!found) previews.set(mangaId, (found = db.value<Record<string, ChapterPreview>>(`previews:${mangaId}`, {})))
    return found
  }
  let freeSlots = 2
  const queue: (() => void)[] = []
  const slot = async <T>(task: () => Promise<T>): Promise<T> => {
    while (freeSlots === 0) await new Promise<void>((resolve) => queue.push(resolve))
    freeSlots--
    try {
      return await task()
    } finally {
      freeSlots++
      queue.shift()?.()
    }
  }

  /** Copie une couverture venue d'ailleurs dans le dossier des couvertures, comme couverture choisie. */
  const adoptCover = async (mangaId: string, src: string) => {
    const { data, mime } = await loadImage(src, engine(), ctx.allowedPath)
    db.setCustom(mangaId, { cover: await storeCover(ctx.coversDir, mangaId, 'custom', data, mime) })
  }

  /**
   * Compare l'index aux fichiers : seuls les dossiers et archives dont l'empreinte a changé sont relus.
   * Les fichiers disparus (disque présent) quittent la bibliothèque ; un manga local disparu est signalé.
   */
  const sync = async (): Promise<SyncSummary> => {
    const started = Date.now()
    // Pour chaque dossier ou archive : son empreinte et le manga qu'il a donné
    const index = db.value<Record<string, { print: string; id: string | null }>>('localIndex', {})
    const next: typeof index = {}
    const summary: SyncSummary = { checked: 0, changed: 0, removed: 0, missing: [], ms: 0 }

    const entries: string[] = []
    for (const dir of ctx.settings().localDirs) {
      if (!existsSync(dir)) continue
      if (existsSync(path.join(dir, 'index.json'))) entries.push(dir)
      else entries.push(...(await topEntries(dir)))
    }
    const files = db.all<{ path: string }>('SELECT DISTINCT path FROM downloads').map((r) => r.path)
    const total = entries.length + db.value<string[]>('localManga', []).length + 1
    let done = 0
    const step = (s: Omit<SyncStep, 'done' | 'total'>) => ctx.emit('sync', { ...s, done: ++done, total } satisfies SyncStep)

    for (const entry of entries) {
      summary.checked++
      const print = await signature(entry)
      if (!print) continue
      const before = index[entry]
      if (before?.print === print) {
        next[entry] = before
        const known = before.id ? db.manga(before.id) : undefined
        step({ title: known ? db.shown(known).title : cleanTitle(path.basename(entry).replace(ARCHIVE, '')), mangaId: known?.id ?? null, status: 'ok' })
        continue
      }
      summary.changed++
      const status = before ? 'updated' : 'added'
      const indexed = await readIndexed(entry).catch(() => null)
      if (indexed) {
        await addDownloaded([indexed])
        next[entry] = { print, id: indexed.manga.id }
        step({ title: db.manga(indexed.manga.id)?.title ?? indexed.manga.title, mangaId: indexed.manga.id, status })
        continue
      }
      const manga = await scanLocal(entry).catch(() => null)
      // Le titre d'un livre vient de ses métadonnées, pas d'un nom de fichier à nettoyer
      const kept = manga ? addLocal([{ ...manga, title: BOOK.test(entry) ? manga.title : cleanTitle(manga.title) }]) : []
      next[entry] = { print, id: kept[0]?.id ?? null }
      step({ title: kept[0] ? db.shown(db.manga(kept[0].id)!).title : path.basename(entry), mangaId: kept[0]?.id ?? null, status: kept.length ? status : 'ok' })
    }
    db.setValue('localIndex', next)

    const merged = mergeDuplicates(db)
    tidyLocalTitles(db)
    summary.changed += merged

    for (const file of files) {
      if (existsSync(file) || !reachable(file)) continue
      db.run('DELETE FROM downloads WHERE path = ?', file)
      summary.removed++
    }
    step({ title: t('Downloaded chapters'), mangaId: null, status: summary.removed ? 'updated' : 'ok' })

    for (const id of db.value<string[]>('localManga', [])) {
      const manga = db.manga(id)
      if (!manga) continue
      const target = manga.url.split('\u0000')[0]
      const gone = !existsSync(target) && reachable(target)
      const { title } = db.shown(manga)
      if (gone) summary.missing.push({ id, title, path: target })
      step({ title, mangaId: id, status: gone ? 'missing' : 'ok' })
    }
    db.setValue('missingLocal', summary.missing.map((m) => m.id))

    summary.ms = Date.now() - started
    if (summary.changed || summary.removed) {
      ctx.emit('downloads')
      changed()
    }
    return summary
  }
  let syncing: Promise<SyncSummary> | null = null

  const requireWindow = () => {
    const window = ctx.window()
    if (!window) throw new Error(t('Window unavailable'))
    return window
  }

  return {
    'sources.list': () => sources.list(),
    'sources.update': async (names, patch) => {
      // Activer une source de romans la télécharge depuis le dépôt
      if (patch.enabled) {
        for (const name of names.filter(isPluginSource)) if (!ctx.plugins.info(pluginId(name))) await ctx.plugins.install(pluginId(name))
      }
      db.transaction(() => {
        for (const name of names) {
          db.run('INSERT OR IGNORE INTO sources (name) VALUES (?)', name)
          if (patch.pinned !== undefined) db.run('UPDATE sources SET pinned = ? WHERE name = ?', +patch.pinned, name)
          if (patch.enabled !== undefined) db.run('UPDATE sources SET enabled = ? WHERE name = ?', +patch.enabled, name)
        }
      })
      // Activer une source de romans peut faire apparaître le choix de l'espace
      changed()
    },
    'source.info': async (name) => {
      if (!isPluginSource(name)) return engine().call('sourceInfo', { source: name })
      const info = ctx.plugins.info(pluginId(name))
      return {
        sortOrders: ['POPULARITY', 'UPDATED'],
        capabilities: { multipleTags: false, tagsExclusion: false, search: true, searchWithFilters: false, year: false, yearRange: false, originalLocale: false, author: false },
        domain: info?.site ?? '',
        authUrl: null,
        config: [],
      }
    },
    'source.filters': (name) =>
      isPluginSource(name)
        ? { tags: [], states: [], contentRating: [], types: [], demographics: [], locales: [] }
        : engine().call('filterOptions', { source: name }),
    'source.list': async (name, offset, order, filter) => {
      if (offset === 0) db.touchSource(name)
      return (await sources.search(name, offset, order, filter)).map((m) => db.item(m))
    },
    'source.setConfig': async (name, key, value) => {
      await engine().call('setConfig', { source: name, key, value })
    },
    'source.auth': authState,
    'source.login': async (name) => {
      const state = await authState(name)
      if (!state.authUrl) return state
      const cookies = await browse(state.authUrl, ctx.userAgent, ctx.window())
      await engine().call('cookiesImport', { cookies })
      return authState(name)
    },
    'source.clearCookies': async (name) => {
      const { domain } = await engine().call<{ domain: string }>('sourceInfo', { source: name })
      await engine().call('cookiesClear', { host: domain })
      for (const cookie of await sourceSession().cookies.get({ domain })) {
        const host = (cookie.domain ?? domain).replace(/^\./, '')
        await sourceSession().cookies.remove(`https://${host}${cookie.path}`, cookie.name)
      }
    },

    'manga.get': (id) => {
      const manga = db.manga(id)
      return manga ? db.item(manga) : null
    },
    // Ce qui est déjà connu est rendu aussitôt, sans attendre la source : hors ligne, la fiche doit s'ouvrir quand même.
    // Seul un manga jamais chargé, ou un rafraîchissement demandé, passe par le réseau.
    'manga.details': async (id, refresh) => {
      let manga = db.requireManga(id)
      let chapters = db.chapters(id)
      const age = Date.now() - db.get<{ details_at: number }>('SELECT details_at FROM manga WHERE id = ?', id)!.details_at
      let stale = !refresh && !!chapters && age > 10 * 60_000
      if (refresh || !chapters) {
        try {
          manga = await sources.refresh(id)
          chapters = manga.chapters
        } catch (error) {
          if (!chapters) throw error
        }
      }
      const readingMs = db.get<{ ms: number }>('SELECT COALESCE(SUM(ms), 0) AS ms FROM stats WHERE manga_id = ?', id)!.ms
      return {
        manga: { ...db.shown(db.requireManga(id)), chapters },
        history: db.history(id),
        categories: db.mangaCategories(id),
        bookmarks: db.bookmarks(id).map((b) => withSrc(b, manga)),
        downloaded: db.all<{ chapter_id: string }>('SELECT chapter_id FROM downloads WHERE manga_id = ?', id).map((r) => r.chapter_id),
        newChapters: db.item(manga).newChapters,
        prefs: db.prefs(id),
        readingMs,
        stale,
        edited: db.edited(id),
      }
    },
    'manga.related': async (id) => {
      const manga = db.requireManga(id)
      if (manga.source === 'LOCAL') return []
      await sources.list()
      const related = await engine().call<Manga[]>('related', { manga })
      db.transaction(() => related.forEach((m) => db.saveManga(m)))
      return related.filter((m) => !sources.isHidden(m)).map((m) => db.item(m))
    },
    'manga.alternatives': async (id, source, query) => {
      const manga = db.requireManga(id)
      const titles = query?.trim() ? [query.trim()] : [manga.title, ...manga.altTitles]
      const found = await sources.search(source, 0, null, { query: titles[0] })
      const score = (m: Manga) =>
        Math.max(...titles.flatMap((a) => [m.title, ...m.altTitles].map((b) => similarity(a, b))))
      return found
        .filter((m) => m.id !== id && !sources.isHidden(m))
        .map((m) => ({ m, s: score(m) }))
        .filter((x) => x.s >= 0.6)
        .sort((a, b) => b.s - a.s)
        .slice(0, 5)
        .map((x) => db.item(x.m))
    },
    'manga.sequel': async (id) => {
      const linked = db.value<string | null>(`sequel:${id}`, null)
      const manga = linked ? db.manga(linked) : null
      return manga ? db.item(manga) : null
    },
    'manga.setSequel': async (id, sourceMangaId) => {
      if (sourceMangaId === null) return void db.run('DELETE FROM kv WHERE key = ?', `sequel:${id}`)
      db.requireManga(sourceMangaId)
      db.setValue(`sequel:${id}`, sourceMangaId)
    },
    'manga.migrate': async (fromId, toId) => {
      const from = db.requireManga(fromId)
      const to = await sources.refresh(toId)
      const history = db.history(fromId)
      const oldChapter = db.chapters(fromId)?.find((c) => c.id === history?.chapterId)
      db.transaction(() => {
        db.run('INSERT OR IGNORE INTO favourites SELECT ?, category_id, created_at FROM favourites WHERE manga_id = ?', toId, from.id)
        db.run('DELETE FROM favourites WHERE manga_id = ?', fromId)
        const chapters = to.chapters ?? []
        if (history && chapters.length) {
          // La reprise se fait au chapitre de même numéro, à défaut à la même position dans la liste
          const match =
            chapters.find((c) => oldChapter && oldChapter.number > 0 && c.number === oldChapter.number) ??
            chapters[Math.min(Math.floor(Math.max(history.percent, 0) * chapters.length), chapters.length - 1)]
          db.saveHistory({ ...history, mangaId: toId, chapterId: match.id, chapters: chapters.length, updatedAt: Date.now() })
          db.run('DELETE FROM history WHERE manga_id = ?', fromId)
        }
        db.setPrefs(toId, db.prefs(fromId))
        db.run('UPDATE OR IGNORE scrobbles SET manga_id = ? WHERE manga_id = ?', toId, fromId)
        db.run('DELETE FROM tracks WHERE manga_id = ?', fromId)
      })
      changed()
    },
    'manga.resolveLink': async (url) => {
      await sources.list()
      const { manga } = await engine().call<{ manga: Manga | null }>('resolveLink', { url })
      if (!manga) return null
      db.saveManga(manga)
      return sources.isHidden(manga) ? null : db.item(manga)
    },
    'manga.setPrefs': (id, prefs) => sources.setPrefs(id, prefs),

    'reader.pages': async (mangaId, chapterId) => {
      const manga = db.requireManga(mangaId)
      const chapter = (await sources.chapters(mangaId)).find((c) => c.id === chapterId)
      if (!chapter) throw new Error(t('Chapter not found'))
      return sources.pages(manga, chapter)
    },
    'reader.text': async (mangaId, chapterId) => {
      const manga = db.requireManga(mangaId)
      const chapter = (await sources.chapters(mangaId)).find((c) => c.id === chapterId)
      if (!chapter) throw new Error(t('Chapter not found'))
      return sources.text(manga, chapter)
    },
    'reader.savePage': async (src, name) => {
      const { data, mime } = await loadImage(src, engine(), ctx.allowedPath)
      const file = `${safeName(name)}.${EXTENSIONS[mime] ?? 'img'}`
      const s = ctx.settings()
      let target = path.join(s.savePagesDir || app.getPath('pictures'), file)
      if (s.askSaveDir) {
        const result = await dialog.showSaveDialog(requireWindow(), { defaultPath: target })
        if (result.canceled || !result.filePath) return null
        target = result.filePath
      }
      await writeFile(target, data)
      return target
    },
    'translate.state': () => translator.state(),
    'translate.setKey': (provider, key) => translator.setKey(provider, key),
    'translate.models': (provider) => translator.models(provider),
    'translate.page': (page, fresh) => translator.page(page, fresh),
    'translate.cached': (mangaId, chapterId) => translator.cached(mangaId, chapterId),
    'translate.glossary': (mangaId) => translator.glossary(mangaId),
    'translate.setGlossary': (mangaId, entries) => translator.setGlossary(mangaId, entries),
    'translate.forget': (mangaId) => translator.forget(mangaId),
    'translate.text': (request, fresh) => translator.text(request, fresh),
    'translate.textCached': (mangaId, chapterId, paragraphs) => translator.textCached(mangaId, chapterId, paragraphs),
    'translate.explain': (request) => translator.explain(request),
    'dictionary.define': (word, language) => define(word, language),
    'tracking.accounts': () => accounts.list(),
    'tracking.login': (service, clientId) => accounts.login(service, clientId),
    'tracking.logout': (service) => accounts.logout(service),
    'tracking.search': (service, query) => accounts.search(service, query),
    'tracking.links': (mangaId) => accounts.links(mangaId),
    'tracking.link': (mangaId, service, remoteId) => accounts.link(mangaId, service, remoteId),
    'tracking.update': (mangaId, service, patch) => accounts.update(mangaId, service, patch),
    'tracking.unlink': (mangaId, service) => accounts.unlink(mangaId, service),

    'reader.progress': async (progress, incognito, finished) => {
      if (incognito) return
      const manga = db.requireManga(progress.mangaId)
      if (ctx.settings().incognitoNsfw && manga.contentRating === 'ADULT') return
      const previous = db.history(progress.mangaId)
      db.saveHistory(progress)
      if (finished) {
        const chapters = db.chapters(manga.id) ?? []
        const current = chapters.find((c) => c.id === progress.chapterId)
        // Sans attendre : le réseau ne doit pas retarder la lecture
        if (current) {
          const index = chapters.filter((c) => c.branch === current.branch).indexOf(current)
          void accounts.finished(manga.id, current, index).catch((error) => console.error('Tracking:', error))
        }
      }
      // Ouvrir un nouveau chapitre le retire des nouveautés
      const track = db.get('SELECT fresh FROM tracks WHERE manga_id = ?', manga.id)
      if (track) {
        const fresh = (JSON.parse(track.fresh) as string[]).filter((id) => id !== progress.chapterId)
        db.run('UPDATE tracks SET fresh = ? WHERE manga_id = ?', JSON.stringify(fresh), manga.id)
      }
      if (previous && previous.chapterId !== progress.chapterId && ctx.settings().deleteReadDownloads) {
        const list = (await sources.chapters(manga.id)).map((c) => c.id)
        // Seulement quand on avance : revenir en arrière ne supprime rien
        if (list.indexOf(progress.chapterId) > list.indexOf(previous.chapterId)) {
          await downloads.delete(manga.id, [previous.chapterId])
        }
      }
    },
    'reader.time': (mangaId, ms, pages) => {
      if (!ctx.settings().statsEnabled || ms < 1000 || !db.manga(mangaId)) return
      db.run(
        `INSERT INTO stats VALUES (?, date('now', 'localtime'), ?, ?)
         ON CONFLICT(manga_id, day) DO UPDATE SET ms = ms + excluded.ms, pages = pages + excluded.pages`,
        mangaId,
        Math.round(ms),
        pages,
      )
    },

    'history.list': () =>
      db
        .all(
          `SELECT m.data, h.* FROM history h JOIN manga m ON m.id = h.manga_id ORDER BY h.updated_at DESC LIMIT 1000`,
        )
        .map((row) => ({ manga: db.item(JSON.parse(row.data)), history: db.history(row.manga_id)! }))
        .filter((x) => !sources.isHidden(x.manga) && visible(x.manga)),
    'history.remove': (ids) => {
      db.transaction(() => ids.forEach((id) => db.run('DELETE FROM history WHERE manga_id = ?', id)))
      changed()
    },
    'history.markRead': async (mangaId) => {
      const chapters = await sources.chapters(mangaId)
      const last = chapters.at(-1)
      if (!last) return
      db.saveHistory({ mangaId, chapterId: last.id, page: 0, scroll: 0, percent: 1, chapters: chapters.length })
      void accounts.finished(mangaId, last, chapters.length - 1).catch((error) => console.error('Tracking:', error))
      db.run("UPDATE tracks SET fresh = '[]' WHERE manga_id = ?", mangaId)
      changed()
    },

    'categories.list': () => db.categories().filter(visible),
    'categories.create': (title) =>
      db.createCategory(title.trim() || t('Untitled'), Date.now(), true, spaceOf(ctx.settings()) ?? 'manga'),
    'categories.update': (id, patch) => {
      if (patch.title?.trim()) db.run('UPDATE categories SET title = ? WHERE id = ?', patch.title.trim(), id)
      if (patch.track !== undefined) db.run('UPDATE categories SET track = ? WHERE id = ?', +patch.track, id)
    },
    'categories.remove': (id) => {
      db.run('DELETE FROM categories WHERE id = ?', id)
      changed()
    },
    'categories.move': (id, delta) => {
      const list = db.categories().map((c) => c.id)
      const from = list.indexOf(id)
      const to = from + delta
      if (from < 0 || to < 0 || to >= list.length) return
      list.splice(to, 0, ...list.splice(from, 1))
      db.transaction(() => list.forEach((cid, i) => db.run('UPDATE categories SET sort_key = ? WHERE id = ?', i, cid)))
    },
    'favourites.list': (categoryId) =>
      categoryId === null
        ? items(
            `SELECT m.data FROM manga m JOIN favourites f ON f.manga_id = m.id
             GROUP BY m.id ORDER BY MAX(f.created_at) DESC`,
          )
        : items(
            `SELECT m.data FROM manga m JOIN favourites f ON f.manga_id = m.id
             WHERE f.category_id = ? ORDER BY f.created_at DESC`,
            categoryId,
          ),
    'favourites.set': (mangaId, categoryIds) => {
      db.transaction(() => {
        const current = new Set(db.mangaCategories(mangaId))
        for (const id of current) {
          if (!categoryIds.includes(id)) {
            db.run('DELETE FROM favourites WHERE manga_id = ? AND category_id = ?', mangaId, id)
          }
        }
        for (const id of categoryIds) {
          if (!current.has(id)) db.run('INSERT INTO favourites VALUES (?, ?, ?)', mangaId, id, Date.now())
        }
      })
      changed()
    },

    'bookmarks.list': () => {
      const grouped = Map.groupBy(db.bookmarks(), (b) => b.mangaId)
      return [...grouped]
        .map(([id, list]) => {
          const manga = db.requireManga(id)
          return { manga: db.item(manga), bookmarks: list.map((b) => withSrc(b, manga)) }
        })
        .filter((group) => visible(group.manga))
    },
    'bookmarks.toggle': (bookmark) => {
      const removed = db.run(
        'DELETE FROM bookmarks WHERE manga_id = ? AND chapter_id = ? AND page = ?',
        bookmark.mangaId,
        bookmark.chapterId,
        bookmark.page,
      ).changes
      if (removed) return false
      db.addBookmark({ ...bookmark, createdAt: Date.now() })
      return true
    },

    'downloads.jobs': () => downloads.list().filter((job) => visible({ kind: db.kind(job.mangaId) })),
    'downloads.library': () =>
      db
        .all('SELECT manga_id, COUNT(*) AS chapters, SUM(bytes) AS bytes FROM downloads GROUP BY manga_id')
        .map((r) => ({ manga: db.item(db.requireManga(r.manga_id)), chapters: r.chapters, bytes: r.bytes }))
        .filter((entry) => visible(entry.manga)),
    'downloads.add': async (mangaId, chapterIds) => {
      await sources.chapters(mangaId)
      downloads.add(mangaId, chapterIds)
    },
    'downloads.pause': (id) => downloads.pause(id),
    'downloads.resume': (id) => downloads.resume(id),
    'downloads.cancel': (id) => downloads.cancel(id),

    'library.sync': () => {
      syncing ??= sync().finally(() => (syncing = null))
      return syncing
    },
    // L'index suffit : les fichiers sont comparés par library.sync, au démarrage ou sur demande
    'local.list': () => {
      const missing = new Set(db.value<string[]>('missingLocal', []))
      const downloaded = db.all<{ manga_id: string }>('SELECT DISTINCT manga_id FROM downloads').map((r) => r.manga_id)
      const ids = [...new Set([...db.value<string[]>('localManga', []), ...downloaded])]
      return ids.flatMap((id) => {
        const manga = db.manga(id)
        const item = manga && db.item(manga)
        return item && visible(item) ? [{ ...item, missing: missing.has(id) }] : []
      })
    },
    'library.hasNovels': async () => {
      // Le catalogue du moteur donne le type des sources ; sans lui (moteur absent), les sources des plugins se reconnaissent seules
      await sources.list().catch(() => {})
      return db.hasNovels(db.all<{ name: string }>('SELECT name FROM sources WHERE enabled = 1 OR pinned = 1').map((r) => r.name))
    },
    'local.import': async () => {
      const result = await dialog.showOpenDialog(requireWindow(), {
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: t('Comics and books'), extensions: ['cbz', 'cbr', 'zip', 'epub', 'pdf'] },
          { name: t('Comic books'), extensions: ['cbz', 'cbr', 'zip'] },
          { name: t('Books (EPUB, PDF)'), extensions: ['epub', 'pdf'] },
        ],
      })
      if (result.canceled) return 0
      let count = 0
      let failure: Error | null = null
      for (const file of result.filePaths.filter((f) => ARCHIVE.test(f) || BOOK.test(f))) {
        forget(file)
        if (BOOK.test(file)) {
          // Le titre d'un livre vient de ses métadonnées : il n'a pas de numéro de volume à retirer
          const book = await scanLocal(file).catch((error: Error) => ((failure ??= error), null))
          if (book) count += addLocal([book]).length
          else failure ??= new Error(t('Nothing to read in this file'))
          continue
        }
        const download = await readIndexed(file)
        if (download) {
          await addDownloaded([download])
          count++
          continue
        }
        const manga = await scanLocal(file).catch(() => null)
        if (manga) count += addLocal([{ ...manga, title: cleanTitle(manga.title) }]).length
      }
      changed()
      // Rien n'a pu être ajouté : on dit pourquoi plutôt que de ne rien faire
      if (!count && failure) throw failure
      return count
    },
    'local.scan': async () => {
      const result = await dialog.showOpenDialog(requireWindow(), { properties: ['openDirectory'] })
      if (result.canceled) return null
      const root = result.filePaths[0]
      const { candidates, skipped } = await discover(root)
      const known = new Set(db.value<string[]>('localManga', []))
      for (const candidate of candidates) {
        candidate.already =
          known.has(localId(candidate.path)) ||
          !!db.get('SELECT 1 FROM downloads WHERE path = ? OR substr(path, 1, ?) = ?', candidate.path, candidate.path.length + 1, candidate.path + path.sep)
      }
      lastScan = new Map(candidates.map((c) => [c.path, c]))
      return { root, candidates, skipped }
    },
    'local.add': async (choices, categoryId) => {
      const added: string[] = []
      for (const choice of choices) {
        // Seul ce que l'utilisateur vient de désigner puis de voir peut être ajouté
        const candidate = lastScan.get(choice.path)
        if (!candidate) continue
        forget(candidate.path)
        if (candidate.kind === 'kotatsu') {
          const download = await readIndexed(candidate.path)
          if (!download) continue
          await addDownloaded([download])
          added.push(download.manga.id)
          continue
        }
        const targets = choice.split && candidate.kind === 'series' ? await seriesParts(candidate.path) : [candidate.path]
        for (const target of targets) {
          const manga = await scanLocal(target).catch(() => null)
          if (!manga) continue
          const title = choice.split ? cleanTitle(manga.title) : choice.title.trim() || candidate.title || manga.title
          db.saveManga({ ...manga, title })
          addLocal([{ ...manga, title }])
          added.push(manga.id)
        }
      }
      if (categoryId !== null) {
        for (const id of added) {
          db.run('INSERT OR IGNORE INTO favourites VALUES (?, ?, ?)', id, categoryId, Date.now())
        }
      }
      changed()
      return added.length
    },

    'library.rename': (mangaId, title) => {
      db.rename(mangaId, title)
      changed()
      ctx.emit('downloads')
    },
    'library.chapterInfo': async (mangaId) => {
      const manga = db.requireManga(mangaId)
      // Un roman n'a ni pages ni miniatures à montrer
      if (db.kind(mangaId) === 'novel') return {}
      const saved = db.all<{ chapter_id: string; path: string; pattern: string | null; bytes: number }>(
        'SELECT chapter_id, path, pattern, bytes FROM downloads WHERE manga_id = ?',
        mangaId,
      )
      const files = new Map(saved.map((r) => [r.chapter_id, { target: r.path, pattern: r.pattern, bytes: r.bytes }]))
      if (manga.source === 'LOCAL') {
        for (const c of db.chapters(mangaId) ?? []) files.set(c.id, { target: c.url, pattern: null, bytes: 0 })
      }
      const result: Record<string, ChapterInfo> = {}
      for (const [id, file] of files) {
        const info = await fileInfo(file.target, file.pattern, file.bytes)
        if (info) result[id] = info
      }
      return result
    },
    'chapter.preview': async (mangaId, chapterId, refresh) => {
      const known = previewsOf(mangaId)
      if (!refresh && known[chapterId]) return known[chapterId]
      const manga = db.requireManga(mangaId)
      const chapter = (await sources.chapters(mangaId)).find((c) => c.id === chapterId)
      if (!chapter) return null
      const pages = await slot(() => sources.pages(manga, chapter))
      if (!pages.length) return null
      known[chapterId] = { src: pages[0].src, pages: pages.length }
      db.setValue(`previews:${mangaId}`, known)
      return known[chapterId]
    },

    'manga.edit': (mangaId, patch) => {
      db.requireManga(mangaId)
      const clean = (list: string[] | null | undefined) => list && [...new Set(list.map((x) => x.trim()).filter(Boolean))]
      db.setCustom(mangaId, {
        ...patch,
        description: patch.description === undefined ? undefined : patch.description?.trim() || null,
        authors: clean(patch.authors),
        tags: clean(patch.tags),
        altTitles: clean(patch.altTitles),
      })
      changed()
    },
    'manga.pickCover': async (mangaId) => {
      db.requireManga(mangaId)
      const result = await dialog.showOpenDialog(requireWindow(), {
        properties: ['openFile'],
        filters: [{ name: t('Images'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'] }],
      })
      if (result.canceled || !result.filePaths[0]) return false
      const data = await readFile(result.filePaths[0])
      db.setCustom(mangaId, { cover: await storeCover(ctx.coversDir, mangaId, 'custom', data, mimeOf(data)) })
      changed()
      return true
    },
    'manga.resetInfo': async (mangaId) => {
      db.setCustom(mangaId, { cover: null, description: null, authors: null, tags: null, state: null, altTitles: null })
      await removeCovers(ctx.coversDir, mangaId, 'custom')
      changed()
    },
    'metadata.search': (query) => searchAnilist((url, init) => net.fetch(url, init), query),
    'metadata.apply': async (mangaId, result, fields) => {
      db.requireManga(mangaId)
      let found = result
      let cover = result.cover
      if (result.origin === 'source') {
        // La liste d'une source ne donne qu'un résumé : la fiche complète est demandée avant de la recopier
        const full = db.shown(await sources.refresh(result.id))
        const url = full.largeCoverUrl ?? full.coverUrl
        found = { ...result, description: full.description, authors: full.authors, tags: full.tags.map((x) => x.title), state: full.state, altTitles: full.altTitles }
        cover = url && (url.startsWith('kimg:') ? url : `kimg://cover/?s=${encodeURIComponent(full.source)}&u=${encodeURIComponent(url)}`)
      }
      if (fields.includes('cover') && cover) await adoptCover(mangaId, cover)
      db.setCustom(mangaId, {
        description: fields.includes('description') && found.description ? found.description : undefined,
        authors: fields.includes('authors') && found.authors.length ? found.authors : undefined,
        tags: fields.includes('tags') && found.tags.length ? found.tags : undefined,
        state: fields.includes('state') && found.state ? found.state : undefined,
        altTitles: fields.includes('altTitles') && found.altTitles.length ? found.altTitles : undefined,
      })
      changed()
    },
    'library.files': async (mangaId, chapterIds) => {
      const { files, bytes } = await filesOf(mangaId, chapterIds)
      return { paths: files, bytes }
    },
    'library.remove': async (mangaId, chapterIds, deleteFiles) => {
      const { manga, rows, files, folders } = await filesOf(mangaId, chapterIds)
      const failed = deleteFiles ? await trash(files, folders) : []
      // Un fichier qui n'a pas pu être effacé reste dans la bibliothèque
      if (failed.length) return { failed }

      if (!deleteFiles) {
        const skip = ignored()
        for (const row of rows) skip.add(ignoreKey(row.path, row.pattern))
        if (manga.source === 'LOCAL' && !chapterIds) skip.add(manga.url)
        db.setValue('ignoredPaths', [...skip])
      }
      for (const row of rows) db.run('DELETE FROM downloads WHERE manga_id = ? AND chapter_id = ?', mangaId, row.chapter_id)
      if (!chapterIds) {
        db.run('DELETE FROM jobs WHERE manga_id = ?', mangaId)
        db.setValue('localManga', db.value<string[]>('localManga', []).filter((id) => id !== mangaId))
        // Un manga d'une source reste suivi en ligne ; un manga fait de fichiers n'a plus rien à montrer
        if (manga.source === 'LOCAL') {
          for (const table of ['history', 'favourites', 'bookmarks']) db.run(`DELETE FROM ${table} WHERE manga_id = ?`, mangaId)
        }
      }
      ctx.emit('downloads')
      changed()
      return { failed: [] }
    },

    'updates.list': () => tracker.list().filter((update) => visible(update.manga)),
    'updates.check': async () => {
      const count = await tracker.check()
      ctx.emit('updates')
      return count
    },
    'updates.clear': () => {
      db.run("UPDATE tracks SET fresh = '[]'")
      ctx.emit('updates')
    },

    'suggestions.list': () => items('SELECT m.data FROM manga m JOIN suggestions s ON s.manga_id = m.id ORDER BY s.rank'),
    'suggestions.refresh': () => tracker.suggest(),

    'stats.get': async (days, style, genre) => {
      const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const parse = (value: string) => new Date(+value.slice(0, 4), +value.slice(5, 7) - 1, +value.slice(8, 10))
      const today = new Date()
      const since = days > 0 ? day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - Math.floor(days) + 1)) : '0000-00-00'

      // Le type vient de la source ; on garde la dernière table connue pour ne pas dépendre du moteur
      let types = db.value<Record<string, string>>('sourceTypes', {})
      try {
        types = Object.fromEntries((await sources.list()).map((s) => [s.name, s.contentType]))
        db.setValue('sourceTypes', types)
      } catch {
        /* moteur indisponible : table précédente */
      }
      const STYLES: Record<string, StatsStyle> = { MANGA: 'manga', ONE_SHOT: 'manga', DOUJINSHI: 'manga', HENTAI: 'manga', MANHWA: 'webtoon', MANHUA: 'webtoon', COMICS: 'comics' }
      const known = new Map<string, { style: StatsStyle; genres: Map<string, string> }>()
      for (const row of db.all<{ id: string; source: string; data: string; kind: Kind }>(
        'SELECT id, source, data, kind FROM manga WHERE id IN (SELECT manga_id FROM stats)',
      )) {
        if (!visible(row)) continue
        const genres = new Map<string, string>()
        for (const tag of (JSON.parse(row.data) as Manga).tags ?? []) genres.set(tag.title.trim().toLowerCase(), tag.title.trim())
        // Beaucoup de sources de webtoons sont déclarées « manga » : les tags du titre tranchent alors
        const names = [...genres.keys()].join('|')
        let kind: StatsStyle = row.source === 'LOCAL' ? 'local' : (STYLES[types[row.source]] ?? 'other')
        if (kind === 'manga' || kind === 'other') {
          if (/webtoon|manhwa|manhua|long.?strip|web comic/.test(names)) kind = 'webtoon'
          else if (/(^|\|)(comics?|western|superhero|super-héros)(\||$)/.test(names)) kind = 'comics'
        }
        known.set(row.id, { style: kind, genres })
      }

      const rows = db
        .all<{ manga_id: string; day: string; ms: number; pages: number }>('SELECT manga_id, day, ms, pages FROM stats WHERE day >= ?', since)
        .filter((r) => known.has(r.manga_id))
      const withStyle = (r: { manga_id: string }) => !style || known.get(r.manga_id)?.style === style
      const withGenre = (r: { manga_id: string }) => !genre || known.get(r.manga_id)?.genres.has(genre)
      const kept = rows.filter((r) => withStyle(r) && withGenre(r))

      const perDay = new Map<string, number>()
      const perManga = new Map<string, { ms: number; pages: number }>()
      const weekdays = Array<number>(7).fill(0)
      for (const r of kept) {
        perDay.set(r.day, (perDay.get(r.day) ?? 0) + r.ms)
        const m = perManga.get(r.manga_id) ?? { ms: 0, pages: 0 }
        m.ms += r.ms
        m.pages += r.pages
        perManga.set(r.manga_id, m)
        weekdays[(parse(r.day).getDay() + 6) % 7] += r.ms
      }

      // Jours continus : les jours sans lecture comptent aussi dans le graphique
      const first = days > 0 ? since : ([...perDay.keys()].sort()[0] ?? day(today))
      const series: { day: string; ms: number }[] = []
      for (let d = parse(first); day(d) <= day(today); d.setDate(d.getDate() + 1)) series.push({ day: day(d), ms: perDay.get(day(d)) ?? 0 })

      // Les styles se comptent avec le filtre de genre, les genres avec le filtre de style
      const styles = new Map<StatsStyle, { ms: number; pages: number; ids: Set<string> }>()
      for (const r of rows.filter(withGenre)) {
        const key = known.get(r.manga_id)?.style ?? 'other'
        const v = styles.get(key) ?? { ms: 0, pages: 0, ids: new Set() }
        v.ms += r.ms
        v.pages += r.pages
        v.ids.add(r.manga_id)
        styles.set(key, v)
      }
      const genres = new Map<string, { title: string; ms: number; ids: Set<string> }>()
      for (const r of rows.filter(withStyle)) {
        for (const [key, title] of known.get(r.manga_id)?.genres ?? []) {
          const v = genres.get(key) ?? { title, ms: 0, ids: new Set() }
          v.ms += r.ms
          v.ids.add(r.manga_id)
          genres.set(key, v)
        }
      }

      const all = [
        ...new Set(db.all<{ manga_id: string; day: string }>('SELECT manga_id, day FROM stats').filter((r) => known.has(r.manga_id)).map((r) => r.day)),
      ].sort()
      let longest = 0
      let run = 0
      all.forEach((d, i) => {
        run = i > 0 && Math.round((parse(d).getTime() - parse(all[i - 1]).getTime()) / 864e5) === 1 ? run + 1 : 1
        longest = Math.max(longest, run)
      })
      const yesterday = day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))
      const last = all.at(-1)
      const current = last === day(today) || last === yesterday ? run : 0

      const best = series.reduce<{ day: string; ms: number } | null>((b, d) => (d.ms > (b?.ms ?? 0) ? d : b), null)
      return {
        totalMs: kept.reduce((n, r) => n + r.ms, 0),
        totalPages: kept.reduce((n, r) => n + r.pages, 0),
        series: perManga.size,
        activeDays: perDay.size,
        days: series,
        weekdays,
        best,
        streak: { current, longest },
        styles: [...styles].map(([style, v]) => ({ style, ms: v.ms, pages: v.pages, series: v.ids.size })).sort((a, b) => b.ms - a.ms),
        genres: [...genres]
          .map(([key, v]) => ({ key, title: v.title, ms: v.ms, series: v.ids.size }))
          .sort((a, b) => b.ms - a.ms)
          .slice(0, 24),
        manga: [...perManga]
          .sort((a, b) => b[1].ms - a[1].ms)
          .slice(0, 50)
          .map(([id, v]) => ({ manga: db.item(db.requireManga(id)), ms: v.ms, pages: v.pages })),
      }
    },
    'stats.clear': () => {
      db.run('DELETE FROM stats')
    },

    'search.history': () => db.value<string[]>('searchHistory', []),
    'search.remember': (query) => {
      const list = db.value<string[]>('searchHistory', []).filter((q) => q !== query)
      db.setValue('searchHistory', [query, ...list].slice(0, 30))
    },

    'backup.export': async () => {
      await mkdir(ctx.backupDir, { recursive: true })
      const result = await dialog.showSaveDialog(requireWindow(), {
        defaultPath: path.join(ctx.backupDir, backupFileName()),
        filters: [{ name: t('Kotatsu backup'), extensions: ['zip'] }],
      })
      if (result.canceled || !result.filePath) return null
      await exportBackup(db, result.filePath)
      return result.filePath
    },
    'backup.import': async () => {
      const result = await dialog.showOpenDialog(requireWindow(), {
        properties: ['openFile'],
        defaultPath: existsSync(ctx.backupDir) ? ctx.backupDir : undefined,
        filters: [
          { name: t('Kotatsu backup'), extensions: ['zip', 'bk'] },
          { name: t('All files'), extensions: ['*'] },
        ],
      })
      if (result.canceled) return null
      const imported = await importBackup(db, result.filePaths[0])
      await ctx.applySettings({})
      changed()
      return imported
    },

    'settings.get': () => ctx.settings(),
    'settings.set': (patch) => ctx.applySettings(patch),

    'data.clear': async (target) => {
      if (target === 'searchHistory') db.setValue('searchHistory', [])
      if (target === 'updates') db.run("UPDATE tracks SET fresh = '[]'")
      if (target === 'covers' || target === 'pages') await rm(path.join(ctx.cacheDir, target), { recursive: true, force: true })
      if (target === 'covers') await rm(path.join(ctx.cacheDir, 'thumbs'), { recursive: true, force: true })
      if (target === 'cookies') {
        await engine().call('cookiesClear', { host: null })
        await sourceSession().clearStorageData({ storages: ['cookies'] })
      }
      if (target === 'browser') {
        await sourceSession().clearStorageData()
        await sourceSession().clearCache()
      }
      if (target === 'history') db.run('DELETE FROM history')
      if (target === 'database') {
        // Retire les fiches auxquelles plus rien ne se rattache
        const local = JSON.stringify(db.value<string[]>('localManga', []))
        db.run(
          `DELETE FROM manga WHERE id NOT IN (
             SELECT manga_id FROM history UNION SELECT manga_id FROM favourites UNION SELECT manga_id FROM bookmarks
             UNION SELECT manga_id FROM scrobbles
             UNION SELECT manga_id FROM downloads UNION SELECT manga_id FROM jobs UNION SELECT manga_id FROM stats
             UNION SELECT value FROM json_each(?))`,
          local,
        )
      }
      changed()
    },

    'app.info': async () => ({
      version: app.getVersion(),
      parsersRevision: engine().revision,
      dataDir: app.getPath('userData'),
      cacheDir: ctx.cacheDir,
      backupDir: ctx.backupDir,
      cacheBytes: {
        covers: await cacheSize(path.join(ctx.cacheDir, 'covers')),
        pages: await cacheSize(path.join(ctx.cacheDir, 'pages')),
      },
      hasPassword: !!db.value('password', ''),
      platform: process.platform,
    }),
    'app.openExternal': async (url) => {
      if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
    },
    'app.openFolder': async (which) => {
      const dir = { data: app.getPath('userData'), cache: ctx.cacheDir, backups: ctx.backupDir }[which]
      if (!dir) return
      await mkdir(dir, { recursive: true })
      await shell.openPath(dir)
    },
    'app.copy': (text) => clipboard.writeText(text),
    'app.pickDirectory': async () => {
      const result = await dialog.showOpenDialog(requireWindow(), { properties: ['openDirectory', 'createDirectory'] })
      return result.canceled ? null : result.filePaths[0]
    },
    'app.fullscreen': (value) => {
      ctx.window()?.setFullScreen(value)
    },
    'app.keepAwake': (value) => {
      if (value && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep')
      if (!value && blocker !== null) {
        powerSaveBlocker.stop(blocker)
        blocker = null
      }
    },
    'app.setPassword': (current, next) => {
      const stored = db.value('password', '')
      if (stored && !checkPassword(current, stored)) return false
      db.setValue('password', next ? hashPassword(next) : '')
      return true
    },
    'app.unlock': async (password) => {
      const ok = checkPassword(password, db.value('password', ''))
      if (ok) ctx.lock.locked = false
      // Freine les essais en série
      else await new Promise((resolve) => setTimeout(resolve, 800))
      return ok
    },
    'app.locked': () => ctx.lock.locked,
    'app.locale': () => getLocale(),
    'update.state': () => ctx.updater.state,
    'update.check': () => ctx.updater.check(true),
    'update.download': () => ctx.updater.download(),
    'update.install': () => ctx.updater.install(),
    'browser.resolve': async (error: AppError) => {
      if (!error.url) return false
      const userAgent = error.userAgent ?? ctx.userAgent
      if (error.type === 'cloudflare') {
        const { solved, cookies } = await solveChallenge(error.url, userAgent, ctx.window())
        // Les sources de romans lisent les cookies de la session elle-même : le moteur Java n'a rien à en savoir
        if (!error.source || !isPluginSource(error.source)) await engine().call('cookiesImport', { cookies, source: error.source, userAgent })
        return solved
      }
      const cookies = await browse(error.url, userAgent, ctx.window())
      await engine().call('cookiesImport', { cookies })
      return true
    },
    'browser.open': async (url) => {
      if (!/^https?:\/\//i.test(url)) return
      const cookies = await browse(url, ctx.userAgent, ctx.window())
      await engine().call('cookiesImport', { cookies })
    },
  }
}
