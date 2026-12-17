// Accès aux sources à travers le moteur, avec repli sur ce qui est enregistré sur le disque.
import { readFile } from 'node:fs/promises'
import type { Chapter, Manga, MangaFilter, MangaPrefs, NovelChapter, ReaderPage, Settings, Source } from '../shared/types'
import type { Database } from './db'
import type { Engine } from './engine'
import { mergeChapters } from './names'
import { bookHtml } from './books'
import { localPages, scanLocal } from './local'
import type { Plugins } from './plugins/manager'
import { isPluginSource, languageCode, pluginId, pluginSource, toChapters, toManga, type PluginNovel, type PluginNovelItem } from './plugins/model'
import { t } from '../shared/i18n.ts'

export class Sources {
  private catalog: Omit<Source, 'pinned' | 'enabled' | 'usedAt'>[] | null = null

  constructor(
    private readonly db: Database,
    private readonly engine: () => Engine,
    private readonly settings: () => Settings,
    private readonly plugins: Plugins,
  ) {}

  /** Les sources de romans du dépôt de plugins ; la liste des mangas n'attend pas un dépôt qui ne répond pas. */
  private async pluginSources(): Promise<Omit<Source, 'pinned' | 'enabled' | 'usedAt'>[]> {
    const catalog = await this.plugins.catalog().catch(() => this.plugins.installed())
    return catalog.map((p) => ({
      name: pluginSource(p.id),
      title: p.name,
      locale: languageCode(p.lang),
      contentType: 'NOVEL',
      isBroken: false,
    }))
  }

  async list(): Promise<Source[]> {
    if (!this.catalog) {
      this.catalog = await this.engine().call('sources')
      // Les fiches enregistrées plus loin prennent leur type (manga ou roman) de ce catalogue
      this.db.setNovelSources(this.catalog!.filter((s) => s.contentType === 'NOVEL').map((s) => s.name))
    }
    const state = new Map(this.db.all('SELECT * FROM sources').map((r) => [r.name, r]))
    return [...this.catalog!, ...(await this.pluginSources())].map((source) => ({
      ...source,
      pinned: !!state.get(source.name)?.pinned,
      enabled: !!state.get(source.name)?.enabled,
      usedAt: state.get(source.name)?.used_at ?? 0,
    }))
  }

  isHidden(manga: Manga): boolean {
    return this.settings().disableNsfw && manga.contentRating === 'ADULT'
  }

  /** Les listes des plugins vont de page en page : on retient où l'on en est pour chaque recherche. */
  private readonly pagers = new Map<string, number>()

  private async searchPlugin(source: string, offset: number, order: string | null, filter: MangaFilter): Promise<Manga[]> {
    const id = pluginId(source)
    const info = this.plugins.info(id) ?? (await this.plugins.install(id))
    const query = filter.query?.trim() ?? ''
    const key = `${source}\n${order ?? ''}\n${query}`
    const page = offset === 0 ? 1 : (this.pagers.get(key) ?? 0) + 1
    const found = query
      ? await this.plugins.call<PluginNovelItem[]>(id, 'search', { query, page })
      : await this.plugins.call<PluginNovelItem[]>(id, 'popular', { page, showLatest: order === 'UPDATED' })
    this.pagers.set(key, page)
    const manga = (found ?? []).filter((n) => n?.path).map((n) => toManga(id, info.site, n))
    this.db.transaction(() => manga.forEach((m) => this.db.saveManga(m)))
    return manga
  }

  async search(source: string, offset: number, order: string | null, filter: MangaFilter): Promise<Manga[]> {
    if (isPluginSource(source)) return this.searchPlugin(source, offset, order, filter)
    await this.list()
    const found = await this.engine().call<Manga[]>('list', { source, offset, order, filter })
    this.db.transaction(() => found.forEach((m) => this.db.saveManga(m)))
    // Pas de filtrage ici : le décalage de la page suivante compte tout ce que la source a renvoyé
    return found
  }

  /** Recharge la fiche et ses chapitres depuis la source, et l'enregistre. */
  async refresh(id: string): Promise<Manga> {
    const known = this.db.requireManga(id)
    let fresh: Manga | null
    if (known.source === 'LOCAL') {
      fresh = await scanLocal(known.url)
      if (!fresh) throw new Error(t('Files not found'))
      // Le titre choisi à l'import l'emporte sur le nom du fichier
      fresh.title = known.title
    } else if (isPluginSource(known.source)) {
      const id = pluginId(known.source)
      const info = this.plugins.info(id) ?? (await this.plugins.install(id))
      const novel = await this.plugins.call<PluginNovel>(id, 'novel', { path: known.url })
      const publicUrl = await this.plugins.call<string | null>(id, 'resolve', { path: known.url, isNovel: true }).catch(() => null)
      fresh = { ...toManga(id, info.site, { ...novel, path: known.url }, publicUrl), chapters: toChapters(id, novel.chapters) }
    } else {
      await this.list()
      fresh = await this.engine().call<Manga>('details', { manga: known })
    }
    // Un chapitre téléchargé reste lisible même si la source l'a retiré
    const downloaded = new Set(
      this.db.all<{ chapter_id: string }>('SELECT chapter_id FROM downloads WHERE manga_id = ?', id).map((r) => r.chapter_id),
    )
    const kept = (this.db.chapters(id) ?? []).filter((c) => downloaded.has(c.id))
    // L'identifiant reste celui sous lequel la bibliothèque connaît le manga
    const manga = { ...fresh, id, chapters: mergeChapters(fresh.chapters ?? [], kept) }
    this.db.saveManga(manga)
    return manga
  }

  async chapters(id: string): Promise<Chapter[]> {
    return this.db.chapters(id) ?? (await this.refresh(id)).chapters!
  }

  async pages(manga: Manga, chapter: Chapter): Promise<ReaderPage[]> {
    const downloaded = this.db.get<{ path: string; pattern: string | null }>(
      'SELECT path, pattern FROM downloads WHERE manga_id = ? AND chapter_id = ?',
      manga.id,
      chapter.id,
    )
    if (downloaded) {
      const pages = await localPages(downloaded.path, downloaded.pattern).catch(() => [])
      if (pages.length) return pages
    }
    if (manga.source === 'LOCAL') return localPages(chapter.url)
    const pages = await this.engine().call<{ id: string; url: string }[]>('pages', {
      source: manga.source,
      chapter,
    })
    const source = encodeURIComponent(manga.source)
    return pages.map((p) => ({
      id: p.id,
      url: p.url,
      src: `kimg://page/?s=${source}&i=${p.id}&u=${encodeURIComponent(p.url)}`,
    }))
  }

  /** Le texte d'un chapitre de roman sur le site, sans passer par la copie du disque. */
  async onlineText(manga: Manga, chapter: Chapter): Promise<string> {
    if (!isPluginSource(manga.source)) throw new Error(t('Chapter not found'))
    return this.plugins.call<string>(pluginId(manga.source), 'chapter', { path: chapter.url })
  }

  /** Le texte d'un chapitre de roman : la copie du disque si elle existe, sinon celui du site. */
  async text(manga: Manga, chapter: Chapter): Promise<NovelChapter> {
    const saved = this.db.get<{ path: string }>('SELECT path FROM downloads WHERE manga_id = ? AND chapter_id = ?', manga.id, chapter.id)
    if (saved) {
      const html = await readFile(saved.path, 'utf8').catch(() => null)
      if (html) return { html, offline: true }
    }
    // Un livre importé est déjà sur le disque
    if (manga.source === 'LOCAL') return { html: await bookHtml(chapter.url), offline: true }
    return { html: await this.onlineText(manga, chapter), offline: false }
  }

  setPrefs(id: string, prefs: MangaPrefs): void {
    this.db.setPrefs(id, prefs)
  }
}
