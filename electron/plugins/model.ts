// Ce qu'un plugin de LNReader renvoie, traduit dans les fiches et les chapitres de l'application.
import { createHash } from 'node:crypto'
import type { Chapter, Manga } from '../../shared/types.ts'

const SOURCE_PREFIX = 'plugin:'
export const isPluginSource = (source: string): boolean => source.startsWith(SOURCE_PREFIX)
export const pluginSource = (id: string): string => SOURCE_PREFIX + id
export const pluginId = (source: string): string => source.slice(SOURCE_PREFIX.length)

/** Identifiant stable d'un roman ou d'un chapitre : l'adresse relative suffit à le retrouver. */
export const novelKey = (...parts: string[]): string => createHash('sha1').update(parts.join('\n')).digest('hex').slice(0, 16)

/** Langue du dépôt (nom natif) vers code de langue. */
const LANGUAGES: Record<string, string> = {
  english: 'en', français: 'fr', español: 'es', português: 'pt', deutsch: 'de', italiano: 'it', nederlands: 'nl', polski: 'pl',
  türkçe: 'tr', русский: 'ru', українська: 'uk', 'bahasa indonesia': 'id', 'bahasa melayu': 'ms', 'tiếng việt': 'vi', ไทย: 'th',
  日本語: 'ja', 한국어: 'ko', 中文: 'zh', العربية: 'ar', עברית: 'he', فارسی: 'fa', हिन्दी: 'hi', বাংলা: 'bn', română: 'ro',
  magyar: 'hu', čeština: 'cs', ελληνικά: 'el', svenska: 'sv', suomi: 'fi', filipino: 'fil',
}

export function languageCode(lang: string): string {
  const name = lang.replace(/[‎‏]/g, '').split(',')[0].trim().toLowerCase()
  return LANGUAGES[name] ?? ''
}

export interface PluginNovelItem {
  name: string
  path: string
  cover?: string
}

export interface PluginChapterItem {
  name: string
  path: string
  chapterNumber?: number
  releaseTime?: string
  scanlator?: string | string[]
}

export interface PluginNovel extends PluginNovelItem {
  genres?: string
  summary?: string
  author?: string
  artist?: string
  status?: string
  chapters?: PluginChapterItem[]
}

const STATES: Record<string, string> = {
  Ongoing: 'ONGOING',
  Completed: 'FINISHED',
  'Publishing Finished': 'FINISHED',
  'On Hiatus': 'PAUSED',
  Cancelled: 'ABANDONED',
  Inactive: 'ABANDONED',
}

/** Les sites donnent leurs adresses relatives au site, ou déjà complètes. */
export function absolute(site: string, target: string | undefined): string {
  if (!target) return ''
  try {
    return new URL(target, site).href
  } catch {
    return target
  }
}

export function toManga(plugin: string, site: string, novel: PluginNovelItem | PluginNovel, publicUrl?: string | null): Manga {
  const full = novel as PluginNovel
  const cover = novel.cover ? absolute(site, novel.cover) : null
  const authors = [full.author, full.artist].filter((a, i, all): a is string => !!a?.trim() && all.indexOf(a) === i).map((a) => a.trim())
  return {
    id: 'N' + novelKey(plugin, novel.path),
    title: novel.name?.trim() || novel.path,
    altTitles: [],
    url: novel.path,
    publicUrl: publicUrl || absolute(site, novel.path),
    rating: -1,
    contentRating: null,
    coverUrl: cover,
    largeCoverUrl: cover,
    tags: (full.genres ?? '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean)
      .map((title) => ({ title, key: title })),
    state: (full.status && STATES[full.status]) || null,
    authors,
    description: full.summary?.trim() || null,
    source: pluginSource(plugin),
  }
}

/** « 2024-03-05 », « 05/03/2024 », ou un nom de jour que la source donne ; 0 quand on ne sait pas. */
export function releaseTime(value: string | undefined): number {
  if (!value) return 0
  const time = Date.parse(value)
  return Number.isNaN(time) ? 0 : time
}

export function toChapters(plugin: string, chapters: PluginChapterItem[] | undefined): Chapter[] {
  const seen = new Set<string>()
  const list: Chapter[] = []
  for (const [index, c] of (chapters ?? []).entries()) {
    if (!c?.path || seen.has(c.path)) continue
    seen.add(c.path)
    list.push({
      id: novelKey(plugin, 'chapter', c.path),
      title: c.name?.trim() || null,
      number: typeof c.chapterNumber === 'number' && c.chapterNumber > 0 ? c.chapterNumber : index + 1,
      volume: 0,
      url: c.path,
      scanlator: Array.isArray(c.scanlator) ? c.scanlator.join(', ') : (c.scanlator ?? null),
      uploadDate: releaseTime(c.releaseTime),
      branch: null,
    })
  }
  return list
}
