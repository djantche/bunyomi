// Nouveaux chapitres et suggestions.
import type { Manga, Settings, Tag, UpdateItem } from '../shared/types'
import type { Database } from './db'
import type { Engine } from './engine'
import { normalizeTitle } from './names'
import type { Sources } from './sources'
import { t } from '../shared/i18n.ts'
import { sourceInSpace, spaceOf } from '../shared/space.ts'

export interface TrackerDeps {
  db: Database
  settings: () => Settings
  sources: Sources
  engine: () => Engine
  onNew: (manga: Manga, count: number, chapterIds: string[]) => void
  progress: (label: string, done: number, total: number) => void
}

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await work(items[next++])
    }),
  )
}

export class Tracker {
  private running: Promise<number> | null = null

  constructor(private readonly deps: TrackerDeps) {}

  list(): UpdateItem[] {
    const { db } = this.deps
    return db
      .all("SELECT * FROM tracks WHERE fresh != '[]' ORDER BY updated_at DESC")
      .map((row) => {
        const manga = db.requireManga(row.manga_id)
        const titles = new Map(db.chapters(manga.id)?.map((c) => [c.id, c.title ?? t('Chapter {n}', { n: c.number })]))
        return {
          manga: db.item(manga),
          chapters: (JSON.parse(row.fresh) as string[]).map((id) => titles.get(id) ?? t('Chapter')),
          createdAt: row.updated_at,
        }
      })
  }

  /** Une seule vérification à la fois ; renvoie le nombre de nouveaux chapitres. */
  check(): Promise<number> {
    this.running ??= this.run().finally(() => (this.running = null))
    return this.running
  }

  private async run(): Promise<number> {
    const { db, settings, sources, progress } = this.deps
    const history = settings().trackerHistory ? 'UNION SELECT manga_id FROM history' : ''
    const ids = db
      .all<{ id: string }>(
        `SELECT id FROM manga WHERE source != 'LOCAL' AND id IN (
           SELECT f.manga_id FROM favourites f JOIN categories c ON c.id = f.category_id WHERE c.track = 1 ${history}
         )`,
      )
      .map((r) => r.id)
    let total = 0
    let done = 0
    progress(t('Looking for new chapters'), 0, ids.length)
    await pool(ids, 3, async (id) => {
      try {
        const before = db.chapters(id)
        const manga = await sources.refresh(id)
        const current = manga.chapters!.map((c) => c.id)
        const track = db.get('SELECT * FROM tracks WHERE manga_id = ?', id)
        // Sans repère antérieur, rien n'est « nouveau » : on note seulement l'existant
        const known = new Set<string>(track ? JSON.parse(track.known) : (before?.map((c) => c.id) ?? current))
        const added = current.filter((c) => !known.has(c))
        const previous: string[] = track ? JSON.parse(track.fresh) : []
        const fresh = [...new Set([...previous, ...added])].filter((c) => current.includes(c))
        db.run(
          `INSERT INTO tracks VALUES (?, ?, ?, ?) ON CONFLICT(manga_id) DO UPDATE SET
             known = excluded.known, fresh = excluded.fresh, updated_at = excluded.updated_at`,
          id,
          JSON.stringify(current),
          JSON.stringify(fresh),
          added.length ? Date.now() : (track?.updated_at ?? 0),
        )
        if (added.length) {
          total += added.length
          this.deps.onNew(manga, added.length, added)
        }
      } catch (error) {
        console.warn(`Check of ${id}:`, (error as Error).message)
      }
      progress(t('Looking for new chapters'), ++done, ids.length)
    })
    db.setValue('lastTrackerRun', Date.now())
    return total
  }

  due(): boolean {
    const s = this.deps.settings()
    return s.trackerEnabled && Date.now() - this.deps.db.value('lastTrackerRun', 0) >= s.trackerHours * 3_600_000
  }

  /** Propose des titres partageant les genres les plus lus, pris dans les sources utilisées. */
  async suggest(): Promise<number> {
    const { db, settings, sources, engine, progress } = this.deps
    const s = settings()
    // Chaque espace a ses suggestions : on part de ce qui s'y lit, et on cherche dans ses sources
    const space = spaceOf(s)
    const seeds = db.all<{ data: string }>(
      `SELECT data FROM manga WHERE id IN (SELECT manga_id FROM history UNION SELECT manga_id FROM favourites)
         AND (?1 IS NULL OR kind = ?1)`,
      space,
    )
    const excluded = new Set(s.suggestionsExclude.split(',').map(normalizeTitle).filter(Boolean))
    const weights = new Map<string, number>()
    const usedSources = new Map<string, number>()
    const read = new Set<string>()
    for (const row of seeds) {
      const manga: Manga = JSON.parse(row.data)
      read.add(manga.id)
      if (manga.source !== 'LOCAL') usedSources.set(manga.source, (usedSources.get(manga.source) ?? 0) + 1)
      for (const tag of manga.tags) {
        const name = normalizeTitle(tag.title)
        if (name && !excluded.has(name)) weights.set(name, (weights.get(name) ?? 0) + 1)
      }
    }
    const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name)
    if (!top.length) return 0

    let names = [...usedSources].sort((a, b) => b[1] - a[1]).map(([name]) => name)
    for (const source of await sources.list()) {
      if ((source.pinned || source.enabled || s.suggestionsIncludeDisabled) && !names.includes(source.name)) {
        names.push(source.name)
      }
    }
    const catalog = new Map((await sources.list()).map((x) => [x.name, x]))
    names = names
      .filter((n) => catalog.get(n) && !catalog.get(n)!.isBroken && sourceInSpace(catalog.get(n)!.contentType, space))
      .slice(0, 6)

    const scored = new Map<string, number>()
    let done = 0
    progress(t('Suggestions'), 0, names.length)
    await pool(names, 2, async (name) => {
      try {
        const options = await engine().call<{ tags: Tag[] }>('filterOptions', { source: name })
        const matching = options.tags.filter((t) => top.includes(normalizeTitle(t.title))).slice(0, 3)
        for (const tag of matching) {
          const found = await sources.search(name, 0, null, { tags: [tag] })
          for (const manga of found) {
            if (read.has(manga.id) || manga.contentRating === 'ADULT') continue
            if (manga.tags.some((t) => excluded.has(normalizeTitle(t.title)))) continue
            const overlap = manga.tags.reduce((sum, t) => sum + (weights.get(normalizeTitle(t.title)) ?? 0), 0)
            scored.set(manga.id, overlap + (weights.get(normalizeTitle(tag.title)) ?? 0))
          }
        }
      } catch (error) {
        console.warn(`Suggestions ${name} :`, (error as Error).message)
      }
      progress(t('Suggestions'), ++done, names.length)
    })

    const best = [...scored].sort((a, b) => b[1] - a[1]).slice(0, 80)
    db.transaction(() => {
      db.run('DELETE FROM suggestions WHERE ?1 IS NULL OR manga_id IN (SELECT id FROM manga WHERE kind = ?1)', space)
      best.forEach(([id], rank) => db.run('INSERT INTO suggestions VALUES (?, ?)', id, rank))
    })
    return best.length
  }
}
