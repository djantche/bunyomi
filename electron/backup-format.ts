// Format de sauvegarde de Kotatsu : une archive ZIP d'entrées JSON, avec des identifiants Long.
import type { Chapter, Manga, Settings, Tag, TapAction } from '../shared/types'

/** Les entiers trop grands pour JavaScript sont lus comme des chaînes. */
export function parseBackupJson(text: string): any {
  // Les chaînes sont sautées d'un bloc ; les garde-fous évitent de couper un décimal comme 0.07142857142857142
  return JSON.parse(
    text.replace(/("(?:[^"\\]|\\.)*")|(?<![\d.eE+-])(-?\d{16,})(?![\d.eE])/g, (all, string) => (string ? all : `"${all}"`)),
  )
}

const MARK = '\u0001L:'

/** Marque une chaîne pour qu'elle soit écrite comme un nombre. */
export const long = (value: string) => MARK + value

export function stringifyBackupJson(value: unknown): string {
  return JSON.stringify(value).replace(/"\\u0001L:(-?\d+)"/g, '$1')
}

export const isLong = (value: string) => /^-?\d+$/.test(value)

/** String.longHashCode() des parsers : sert d'identifiant aux étiquettes. */
export function longHash(value: string): string {
  let hash = 1125899906842597n
  for (let i = 0; i < value.length; i++) {
    hash = BigInt.asIntN(64, 31n * hash + BigInt(value.charCodeAt(i)))
  }
  return hash.toString()
}

const tagToBackup = (tag: Tag, source: string) => ({
  id: long(longHash(`${tag.key}_${source}`)),
  title: tag.title,
  key: tag.key,
  source,
  pinned: false,
})

export function mangaToBackup(manga: Manga) {
  return {
    id: long(manga.id),
    title: manga.title,
    alt_title: manga.altTitles.join('\n') || null,
    url: manga.url,
    public_url: manga.publicUrl,
    rating: manga.rating,
    nsfw: manga.contentRating === 'ADULT',
    content_rating: manga.contentRating,
    cover_url: manga.coverUrl ?? '',
    large_cover_url: manga.largeCoverUrl,
    state: manga.state,
    author: manga.authors.join('\n') || null,
    source: manga.source,
    tags: manga.tags.map((tag) => tagToBackup(tag, manga.source)),
  }
}

const lines = (value: unknown): string[] =>
  typeof value === 'string' ? value.split('\n').map((s) => s.trim()).filter(Boolean) : []

export function mangaFromBackup(raw: any, tags: any[] = raw.tags ?? []): Manga {
  return {
    id: String(raw.id),
    title: raw.title,
    altTitles: lines(raw.alt_title),
    url: raw.url,
    publicUrl: raw.public_url ?? '',
    rating: raw.rating ?? -1,
    contentRating: raw.content_rating ?? (raw.nsfw ? 'ADULT' : null),
    coverUrl: raw.cover_url || null,
    largeCoverUrl: raw.large_cover_url ?? null,
    tags: tags.map((t) => ({ title: t.title, key: t.key })),
    state: raw.state ?? null,
    authors: lines(raw.author),
    description: null,
    source: raw.source,
  }
}

export interface IndexedFile {
  chapterId: string
  file: string | null
  pattern: string | null
}

/**
 * `index.json` que l'application Android écrit avec les chapitres téléchargés : à côté d'une archive
 * par chapitre (`file`), ou dans une archive unique où `entries` désigne les pages de chacun.
 */
export function mangaFromIndex(text: string): { manga: Manga & { chapters: Chapter[] }; files: IndexedFile[] } | null {
  const raw = parseBackupJson(text)
  if (!raw?.id || !raw.title || !raw.url || !raw.source || raw.source === 'LOCAL') return null
  const entries = Object.entries<any>(raw.chapters ?? {})
  const list = (many: unknown, one: unknown): string[] => (Array.isArray(many) ? many : [one]).filter(Boolean) as string[]
  const chapters = entries
    .map(([id, c]) => ({
      id,
      title: c.name ?? '',
      number: c.number ?? 0,
      volume: c.volume ?? 0,
      url: c.url,
      scanlator: c.scanlator ?? null,
      uploadDate: c.uploadDate ?? 0,
      branch: c.branch ?? null,
    }))
    .sort((a, b) => a.number - b.number)
  return {
    manga: {
      ...mangaFromBackup({ ...raw, alt_title: null, author: null, public_url: raw.public_url, cover_url: raw.cover, large_cover_url: raw.cover_large || null }),
      altTitles: list(raw.alt_titles, raw.title_alt),
      authors: list(raw.authors, raw.author),
      description: raw.description ?? null,
      chapters,
    },
    files: entries.map(([chapterId, c]) => ({
      chapterId,
      file: typeof c.file === 'string' ? c.file : null,
      // Le motif vient d'un fichier : seule la forme produite par Android est acceptée
      pattern: typeof c.entries === 'string' && /^-?\d+_\d+\\d\{4\}$/.test(c.entries) ? c.entries : null,
    })),
  }
}

const nearest = (value: number, options: number[]) =>
  options.reduce((best, o) => (Math.abs(o - value) < Math.abs(best - value) ? o : best))

/** Les zones tactiles d'Android, dans l'ordre de la grille de bureau. */
const AREAS = [
  'TOP_LEFT', 'TOP_CENTER', 'TOP_RIGHT',
  'CENTER_LEFT', 'CENTER', 'CENTER_RIGHT',
  'BOTTOM_LEFT', 'BOTTOM_CENTER', 'BOTTOM_RIGHT',
]

/**
 * Traduit les préférences Android qui ont un équivalent sur ordinateur.
 * Une préférence absente de la sauvegarde laisse le réglage actuel.
 */
export function settingsFromAndroid(raw: Record<string, unknown>, grid?: Record<string, unknown>): Partial<Settings> {
  const out: Record<string, unknown> = {}
  const flag = (from: string, to: keyof Settings) => {
    if (typeof raw[from] === 'boolean') out[to] = raw[from]
  }
  const choice = (from: string, to: keyof Settings, values: Record<string, unknown>) => {
    const value = values[String(raw[from])]
    if (value !== undefined) out[to] = value
  }

  choice('theme', 'theme', { '-1': 'system', '1': 'light', '2': 'dark' })
  flag('amoled_theme', 'amoled')
  choice('list_mode_2', 'listMode', { GRID: 'grid', LIST: 'list', DETAILED_LIST: 'detailed' })
  // Android exprime la taille en pourcentage, le bureau en pixels
  if (typeof raw.grid_size === 'number') out.gridSize = Math.min(260, Math.max(110, Math.round((raw.grid_size * 1.6) / 10) * 10))
  if (typeof raw.progress_indicators === 'string') out.showProgress = raw.progress_indicators !== 'NONE'
  if (Array.isArray(raw.manga_list_badges)) out.showBadges = raw.manga_list_badges.length > 0
  flag('description_collapse', 'collapseDescription')
  flag('exit_confirm', 'confirmExit')

  flag('no_nsfw', 'disableNsfw')
  choice('incognito_nsfw', 'incognitoNsfw', { ENABLED: true, DISABLED: false, ASK: false })
  flag('mirror_switching', 'autoMirror')

  choice('reader_mode', 'readerMode', { STANDARD: 'standard', REVERSED: 'reversed', VERTICAL: 'vertical', WEBTOON: 'webtoon' })
  flag('reader_double_pages', 'doublePage')
  flag('reader_mode_detect', 'autoDetectWebtoon')
  choice('zoom_mode', 'scaleMode', { FIT_CENTER: 'fit-center', FIT_WIDTH: 'fit-width', FIT_HEIGHT: 'fit-height', KEEP_START: 'original' })
  choice('reader_background', 'readerBackground', { DEFAULT: 'default', LIGHT: 'white', WHITE: 'white', DARK: 'gray', BLACK: 'black' })
  flag('pages_numbers', 'pageNumbers')
  flag('webtoon_gaps', 'webtoonGaps')
  flag('reader_navigation_inverted', 'invertControls')
  flag('reader_zoom_buttons', 'zoomButtons')
  flag('reader_screen_on', 'keepScreenOn')
  flag('reader_bar', 'infoBar')
  flag('reader_bar_transparent', 'infoBarTransparent')
  flag('reader_chapter_toast', 'chapterToast')
  flag('eink_flash', 'einkFlash')
  if (typeof raw.eink_flash_duration === 'number') out.einkFlashMs = raw.eink_flash_duration
  if (typeof raw.eink_flash_every === 'number') out.einkFlashEvery = raw.eink_flash_every
  choice('eink_flash_color', 'einkFlashColor', { BLACK: 'black', WHITE: 'white' })

  flag('pages_dir_ask', 'askSaveDir')
  flag('tracker_enabled', 'trackerEnabled')
  flag('tracker_notifications', 'trackerNotifications')
  if (Array.isArray(raw.track_sources)) out.trackerHistory = raw.track_sources.includes('history')
  if (typeof raw.tracker_download === 'string') out.trackerAutoDownload = raw.tracker_download !== 'DISABLED'
  flag('suggestions', 'suggestionsEnabled')
  flag('suggestions_disabled_sources', 'suggestionsIncludeDisabled')
  if (typeof raw.suggestions_exclude_tags === 'string') out.suggestionsExclude = raw.suggestions_exclude_tags
  choice('doh', 'doh', { NONE: 'none', GOOGLE: 'google', CLOUDFLARE: 'cloudflare', ADGUARD: 'adguard' })
  flag('stats_on', 'statsEnabled')

  flag('backup_periodic', 'periodicBackup')
  const days = Number(raw.backup_periodic_freq)
  if (days > 0) out.periodicBackupDays = nearest(days, [1, 3, 7, 30])
  if (typeof raw.backup_periodic_count === 'number') {
    out.periodicBackupKeep = raw.backup_periodic_trim === false ? 0 : nearest(raw.backup_periodic_count, [3, 10, 30])
  }

  if (grid) {
    const actions: Record<string, TapAction> = { PAGE_PREV: 'prev', PAGE_NEXT: 'next', TOGGLE_UI: 'menu', SHOW_MENU: 'menu' }
    if (AREAS.some((area) => area in grid)) out.tapGrid = AREAS.map((area) => actions[String(grid[area])] ?? 'none')
  }
  return out as Partial<Settings>
}

/** Les sessions de lecture d'Android, regroupées par manga et par jour comme sur le bureau. */
export function statsByDay(sessions: any[]): { mangaId: string; day: string; ms: number; pages: number }[] {
  const days = new Map<string, { mangaId: string; day: string; ms: number; pages: number }>()
  for (const session of sessions) {
    const date = new Date(Number(session.started_at))
    if (Number.isNaN(date.getTime())) continue
    const two = (n: number) => String(n).padStart(2, '0')
    const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
    const mangaId = String(session.manga_id)
    const entry = days.get(`${mangaId} ${day}`) ?? { mangaId, day, ms: 0, pages: 0 }
    entry.ms += Number(session.duration) || 0
    entry.pages += Number(session.pages) || 0
    days.set(`${mangaId} ${day}`, entry)
  }
  return [...days.values()]
}

/** Les sauvegardes faites sous l'ancien nom de l'application comptent aussi dans la rotation. */
const BACKUP_NAME = /^(?:bunyomi|kotatsu_desktop)_(\d{8}-\d{4})\.bk\.zip$/

/** Les plus anciennes sauvegardes d'une liste de fichiers, au-delà des `keep` plus récentes. */
export function expiredBackups(names: string[], keep: number): string[] {
  return names
    .flatMap((name) => {
      const stamp = BACKUP_NAME.exec(name)?.[1]
      return stamp ? [{ name, stamp }] : []
    })
    .sort((a, b) => a.stamp.localeCompare(b.stamp))
    .slice(0, -keep)
    .map((entry) => entry.name)
}
