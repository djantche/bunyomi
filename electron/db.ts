import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import path from 'node:path'
import {
  DEFAULT_SETTINGS,
  type Bookmark,
  type Category,
  type Chapter,
  type History,
  type Kind,
  type Manga,
  type MangaItem,
  type MangaEdit,
  type MangaPrefs,
  type Settings,
} from '../shared/types.ts'
import { t } from '../shared/i18n.ts'
import { kindOf } from '../shared/space.ts'
import { readingOrder } from '../shared/chapters.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS manga (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, data TEXT NOT NULL, chapters TEXT, details_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, sort_key INTEGER NOT NULL,
  created_at INTEGER NOT NULL, track INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS favourites (
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (manga_id, category_id)
);
CREATE TABLE IF NOT EXISTS history (
  manga_id TEXT PRIMARY KEY REFERENCES manga(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL, page INTEGER NOT NULL, scroll REAL NOT NULL, percent REAL NOT NULL,
  chapters INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bookmarks (
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL, page INTEGER NOT NULL, page_id TEXT NOT NULL, scroll REAL NOT NULL,
  image_url TEXT NOT NULL, created_at INTEGER NOT NULL, percent REAL NOT NULL,
  PRIMARY KEY (manga_id, chapter_id, page)
);
CREATE TABLE IF NOT EXISTS prefs (manga_id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sources (
  name TEXT PRIMARY KEY, pinned INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS downloads (
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL, path TEXT NOT NULL, pages INTEGER NOT NULL, bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL, PRIMARY KEY (manga_id, chapter_id)
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  chapters TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, error TEXT
);
CREATE TABLE IF NOT EXISTS tracks (
  manga_id TEXT PRIMARY KEY REFERENCES manga(id) ON DELETE CASCADE,
  known TEXT NOT NULL, fresh TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stats (
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  day TEXT NOT NULL, ms INTEGER NOT NULL, pages INTEGER NOT NULL, PRIMARY KEY (manga_id, day)
);
CREATE TABLE IF NOT EXISTS suggestions (
  manga_id TEXT PRIMARY KEY REFERENCES manga(id) ON DELETE CASCADE, rank INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS plugins (id TEXT PRIMARY KEY, info TEXT NOT NULL, code TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scrobbles (
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  service TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (manga_id, service)
);
`

const MANGA_NULLS = { contentRating: null, coverUrl: null, largeCoverUrl: null, state: null, description: null }
const CHAPTER_NULLS = { title: null, scanlator: null, branch: null }

/** Une liste en dit moins qu'une fiche : elle ne doit pas effacer ce que la fiche avait appris. */
function keepDetails(old: Manga, summary: Manga): Manga {
  const merged = { ...old, ...summary }
  merged.description = summary.description ?? old.description
  merged.coverUrl = summary.coverUrl ?? old.coverUrl
  merged.largeCoverUrl = summary.largeCoverUrl ?? old.largeCoverUrl
  merged.state = summary.state ?? old.state
  merged.contentRating = summary.contentRating ?? old.contentRating
  if (summary.rating < 0) merged.rating = old.rating
  if (summary.authors.length < old.authors.length) merged.authors = old.authors
  if (summary.altTitles.length < old.altTitles.length) merged.altTitles = old.altTitles
  if (summary.tags.length < old.tags.length) merged.tags = old.tags
  return merged
}

export class Database {
  private readonly db: DatabaseSync
  /** Les sources qui publient des romans, d'après le catalogue du moteur */
  private novelSources = new Set<string>()

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    this.db.exec(SCHEMA)
    // Ajoutée après coup : le motif des archives Android à plusieurs chapitres
    if (!this.all('PRAGMA table_info(downloads)').some((c) => c.name === 'pattern')) {
      this.db.exec('ALTER TABLE downloads ADD COLUMN pattern TEXT')
    }
    // Le titre choisi par l'utilisateur, à part : une actualisation de la source ne l'efface pas
    if (!this.all('PRAGMA table_info(manga)').some((c) => c.name === 'alias')) {
      this.db.exec('ALTER TABLE manga ADD COLUMN alias TEXT')
    }
    // Les corrections de l'utilisateur et les couvertures gardées sur le disque, à part pour la même raison
    if (!this.all('PRAGMA table_info(manga)').some((c) => c.name === 'custom')) {
      this.db.exec('ALTER TABLE manga ADD COLUMN custom TEXT')
    }
    // Mangas et romans : toute fiche et toute catégorie existante est un manga
    for (const table of ['manga', 'categories']) {
      if (!this.all(`PRAGMA table_info(${table})`).some((c) => c.name === 'kind')) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN kind TEXT NOT NULL DEFAULT 'manga'`)
      }
    }
    this.restoreNulls()
  }

  /**
   * Retient les sources de romans du moteur et reclasse les fiches déjà enregistrées de ces sources.
   * Le catalogue du moteur ignore les plugins : leurs fiches restent (ou redeviennent) des romans.
   */
  setNovelSources(names: Iterable<string>): void {
    const list = [...names]
    this.novelSources = new Set(list)
    const kind = `CASE WHEN source LIKE 'plugin:%' OR source IN (SELECT value FROM json_each(?1)) THEN 'novel' ELSE 'manga' END`
    this.run(`UPDATE manga SET kind = ${kind} WHERE source != 'LOCAL' AND kind != ${kind}`, JSON.stringify(list))
  }

  kind(id: string): Kind {
    return this.get<{ kind: Kind }>('SELECT kind FROM manga WHERE id = ?', id)?.kind ?? 'manga'
  }

  /** Y a-t-il des romans, ou une source de romans que l'utilisateur a choisie ? */
  hasNovels(enabledSources: Iterable<string>): boolean {
    const used = this.get(
      `SELECT 1 FROM manga WHERE kind = 'novel' AND (source = 'LOCAL' OR id IN (
         SELECT manga_id FROM history UNION SELECT manga_id FROM favourites UNION SELECT manga_id FROM downloads))`,
    )
    if (used) {
      return true
    }
    // Les sources des plugins sont toujours des sources de romans, même absentes du catalogue du moteur
    return [...enabledSources].some((name) => kindOf({ source: name, url: '' }, this.novelSources) === 'novel')
  }

  /** Les anciennes versions du moteur omettaient les champs vides : ils redeviennent des null explicites. */
  private restoreNulls(): void {
    if (this.get("SELECT 1 FROM kv WHERE key = 'nullsRestored'")) return
    this.transaction(() => {
      for (const row of this.all<{ id: string; data: string; chapters: string | null }>('SELECT id, data, chapters FROM manga')) {
        const data = { ...MANGA_NULLS, ...JSON.parse(row.data) }
        const chapters = row.chapters && (JSON.parse(row.chapters) as Chapter[]).map((c) => ({ ...CHAPTER_NULLS, ...c }))
        this.run('UPDATE manga SET data = ?, chapters = ? WHERE id = ?', JSON.stringify(data), chapters ? JSON.stringify(chapters) : null, row.id)
      }
      this.run("INSERT INTO kv VALUES ('nullsRestored', 'true')")
    })
  }

  close(): void {
    this.db.close()
  }

  all<T = any>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[]
  }

  get<T = any>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined
  }

  run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params)
  }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // ---- Réglages et petites valeurs ----

  value<T>(key: string, fallback: T): T {
    const row = this.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)
    return row ? (JSON.parse(row.value) as T) : fallback
  }

  setValue(key: string, value: unknown): void {
    this.run('INSERT INTO kv VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
  }

  settings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.value<Partial<Settings>>('settings', {}) }
  }

  updateSettings(patch: Partial<Settings>): Settings {
    this.setValue('settings', { ...this.value<Partial<Settings>>('settings', {}), ...patch })
    return this.settings()
  }

  // ---- Mangas ----

  /** Enregistre la fiche. Une fiche venant d'une liste n'efface pas les détails déjà connus. */
  saveManga(manga: Manga): void {
    const { chapters, ...data } = manga
    const old = this.manga(manga.id)
    const merged = chapters || !old ? data : keepDetails(old, data)
    this.run(
      `INSERT INTO manga (id, source, data, chapters, details_at, kind) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data,
         chapters = COALESCE(excluded.chapters, manga.chapters),
         details_at = MAX(excluded.details_at, manga.details_at),
         kind = excluded.kind`,
      manga.id,
      manga.source,
      JSON.stringify(merged),
      chapters ? JSON.stringify(chapters) : null,
      chapters ? Date.now() : 0,
      kindOf(manga, this.novelSources),
    )
  }

  manga(id: string): Manga | undefined {
    const row = this.get<{ data: string }>('SELECT data FROM manga WHERE id = ?', id)
    return row && JSON.parse(row.data)
  }

  requireManga(id: string): Manga {
    const manga = this.manga(id)
    if (!manga) throw new Error(t('Unknown manga'))
    return manga
  }

  chapters(id: string): Chapter[] | undefined {
    const row = this.get<{ chapters: string | null }>('SELECT chapters FROM manga WHERE id = ?', id)
    if (!row?.chapters) return undefined
    const chapters: Chapter[] = JSON.parse(row.chapters)
    // Fichiers d'un dossier : triés par nom à l'import, remis dans l'ordre de lecture (tomes, puis chapitres)
    return id.startsWith('L') ? readingOrder(chapters) : chapters
  }

  /**
   * La fiche telle qu'on la montre : avec le titre et les informations corrigées par l'utilisateur, et la
   * couverture gardée sur le disque plutôt que celle du site quand il y en a une.
   */
  shown<T extends Manga>(manga: T): T & { originalTitle?: string } {
    const row = this.get<{ alias: string | null; custom: string | null }>('SELECT alias, custom FROM manga WHERE id = ?', manga.id)
    let shown: T & { originalTitle?: string } = manga
    if (row?.alias) shown = { ...shown, title: row.alias, originalTitle: manga.title }
    const custom = row?.custom ? (JSON.parse(row.custom) as CustomInfo) : null
    if (!custom) return shown
    shown = { ...shown }
    if (custom.description !== undefined) shown.description = custom.description
    if (custom.authors) shown.authors = custom.authors
    if (custom.altTitles) shown.altTitles = custom.altTitles
    if (custom.state !== undefined) shown.state = custom.state
    if (custom.tags) shown.tags = custom.tags.map((title) => ({ title, key: title }))
    const cover = custom.cover ?? custom.savedCover
    if (cover) shown.coverUrl = shown.largeCoverUrl = cover
    return shown
  }

  custom(id: string): CustomInfo {
    const row = this.get<{ custom: string | null }>('SELECT custom FROM manga WHERE id = ?', id)
    return row?.custom ? JSON.parse(row.custom) : {}
  }

  /** Une valeur à null efface la correction ; une valeur absente la laisse telle quelle. */
  /**
   * Les couvertures enregistrées ou choisies gardent l'adresse de leur fichier dans le dossier des données.
   * Quand ce dossier change de nom, ces adresses suivent ; renvoie le nombre de fiches réparées.
   */
  relocateData(from: string, to: string): number {
    const prefix = (dir: string) => encodeURIComponent(dir.replace(/[/\\]+$/, '') + path.sep)
    if (prefix(from) === prefix(to)) return 0
    const before = this.get<{ n: number }>('SELECT COUNT(*) AS n FROM manga WHERE instr(custom, ?) > 0', prefix(from))!.n
    if (before) this.run('UPDATE manga SET custom = replace(custom, ?1, ?2) WHERE instr(custom, ?1) > 0', prefix(from), prefix(to))
    return before
  }

  setCustom(id: string, patch: { [K in keyof CustomInfo]?: CustomInfo[K] | null }): void {
    const next: Record<string, unknown> = { ...this.custom(id) }
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete next[key]
      else if (value !== undefined) next[key] = value
    }
    this.run('UPDATE manga SET custom = ? WHERE id = ?', Object.keys(next).length ? JSON.stringify(next) : null, id)
  }

  /** L'utilisateur a-t-il corrigé la fiche ? La couverture gardée lors d'un téléchargement ne compte pas. */
  edited(id: string): boolean {
    const { savedCover: _, ...rest } = this.custom(id)
    return Object.keys(rest).length > 0
  }

  rename(id: string, title: string | null): void {
    const clean = title?.trim()
    const original = this.requireManga(id).title
    this.run('UPDATE manga SET alias = ? WHERE id = ?', clean && clean !== original ? clean : null, id)
  }

  item(manga: Manga): MangaItem {
    const row = this.get<{ percent: number | null; fav: number; fresh: string | null; total: number | null; saved: number; kind: Kind }>(
      `SELECT (SELECT percent FROM history WHERE manga_id = ?1) AS percent,
              (SELECT kind FROM manga WHERE id = ?1) AS kind,
              EXISTS(SELECT 1 FROM favourites WHERE manga_id = ?1) AS fav,
              (SELECT fresh FROM tracks WHERE manga_id = ?1) AS fresh,
              (SELECT json_array_length(chapters) FROM manga WHERE id = ?1) AS total,
              (SELECT COUNT(*) FROM downloads WHERE manga_id = ?1) AS saved`,
      manga.id,
    )!
    const { chapters: _, ...rest } = this.shown(manga)
    return {
      ...rest,
      kind: row.kind ?? kindOf(manga, this.novelSources),
      chapterCount: row.total ?? 0,
      downloadedCount: row.saved,
      percent: row.percent ?? -1,
      favourite: !!row.fav,
      newChapters: row.fresh ? JSON.parse(row.fresh).length : 0,
    }
  }

  items(rows: { data: string }[]): MangaItem[] {
    return rows.map((row) => this.item(JSON.parse(row.data)))
  }

  // ---- Historique ----

  history(mangaId: string): History | null {
    const row = this.get('SELECT * FROM history WHERE manga_id = ?', mangaId)
    return row ? toHistory(row) : null
  }

  saveHistory(h: Omit<History, 'createdAt' | 'updatedAt'> & Partial<History>): void {
    const now = Date.now()
    this.run(
      `INSERT INTO history VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(manga_id) DO UPDATE SET chapter_id = excluded.chapter_id, page = excluded.page,
         scroll = excluded.scroll, percent = excluded.percent, chapters = excluded.chapters,
         updated_at = excluded.updated_at`,
      h.mangaId,
      h.chapterId,
      h.page,
      h.scroll,
      h.percent,
      h.chapters,
      h.createdAt ?? now,
      h.updatedAt ?? now,
    )
  }

  // ---- Catégories et favoris ----

  categories(): Category[] {
    return this.all(
      `SELECT c.*, (SELECT COUNT(*) FROM favourites f WHERE f.category_id = c.id) AS count
       FROM categories c ORDER BY sort_key, id`,
    ).map((r) => ({
      id: r.id,
      title: r.title,
      kind: r.kind,
      sortKey: r.sort_key,
      createdAt: r.created_at,
      track: !!r.track,
      count: r.count,
    }))
  }

  createCategory(title: string, createdAt = Date.now(), track = true, kind: Kind = 'manga'): number {
    const next = this.get<{ k: number }>('SELECT COALESCE(MAX(sort_key), 0) + 1 AS k FROM categories')!.k
    const result = this.run(
      'INSERT INTO categories (title, sort_key, created_at, track, kind) VALUES (?, ?, ?, ?, ?)',
      title,
      next,
      createdAt,
      track ? 1 : 0,
      kind,
    )
    return Number(result.lastInsertRowid)
  }

  mangaCategories(mangaId: string): number[] {
    return this.all<{ category_id: number }>('SELECT category_id FROM favourites WHERE manga_id = ?', mangaId).map(
      (r) => r.category_id,
    )
  }

  // ---- Signets, préférences ----

  bookmarks(mangaId?: string): Bookmark[] {
    const rows = mangaId
      ? this.all('SELECT * FROM bookmarks WHERE manga_id = ? ORDER BY created_at DESC', mangaId)
      : this.all('SELECT * FROM bookmarks ORDER BY created_at DESC')
    return rows.map((r) => ({
      mangaId: r.manga_id,
      chapterId: r.chapter_id,
      page: r.page,
      pageId: r.page_id,
      scroll: r.scroll,
      imageUrl: r.image_url,
      createdAt: r.created_at,
      percent: r.percent,
    }))
  }

  addBookmark(b: Bookmark): void {
    this.run(
      'INSERT OR REPLACE INTO bookmarks VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      b.mangaId,
      b.chapterId,
      b.page,
      b.pageId,
      b.scroll,
      b.imageUrl,
      b.createdAt,
      b.percent,
    )
  }

  prefs(mangaId: string): MangaPrefs {
    const row = this.get<{ data: string }>('SELECT data FROM prefs WHERE manga_id = ?', mangaId)
    return row ? JSON.parse(row.data) : {}
  }

  setPrefs(mangaId: string, patch: MangaPrefs): void {
    this.run(
      'INSERT INTO prefs VALUES (?, ?) ON CONFLICT(manga_id) DO UPDATE SET data = excluded.data',
      mangaId,
      JSON.stringify({ ...this.prefs(mangaId), ...patch }),
    )
  }

  touchSource(name: string): void {
    this.run(
      'INSERT INTO sources (name, used_at) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET used_at = excluded.used_at',
      name,
      Date.now(),
    )
  }
}

/** Corrections de l'utilisateur, et couvertures en URL kimg://file vers le dossier des couvertures. */
export interface CustomInfo extends MangaEdit {
  /** Couverture choisie par l'utilisateur ou reprise d'une autre fiche */
  cover?: string
  /** Copie de la couverture du site, faite au premier téléchargement */
  savedCover?: string
}

export function toHistory(r: any): History {
  return {
    mangaId: r.manga_id,
    chapterId: r.chapter_id,
    page: r.page,
    scroll: r.scroll,
    percent: r.percent,
    chapters: r.chapters,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}
