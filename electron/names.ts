import { createHash } from 'node:crypto'
import type { Chapter } from '../shared/types'
import { t } from '../shared/i18n.ts'

/** L'identifiant d'un manga ou d'un livre du disque : il ne dépend que de son chemin. */
export const localId = (target: string): string => 'L' + createHash('sha1').update(target).digest('hex').slice(0, 20)

/** Nom de fichier valide sur Linux, Windows et macOS. */
export function safeName(value: string, fallback = 'sans-titre'): string {
  const cleaned = value
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '')
    .replace(/^\.+/, '')
  // Windows réserve ces noms, extension comprise
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned)) return `_${cleaned}`
  return cleaned || fallback
}

const RELEASE_TAG = /^(tomes?|t\d+|vol(ume)?s?\d*|int[ée]grale?|digital.*|cbz|cbr|fr|french|vf|vostfr|notag.*|scans?|\d+-\d+)$/i

/** Le titre d'un manga tiré d'un nom de dossier ou d'archive, sans les mentions de publication. */
export function cleanTitle(name: string): string {
  // Un nom sans espace les remplace par des points ou des soulignés
  const spaced = /\s/.test(name.replace(/\[[^\]]*\]/g, '').trim())
  let text = name.replace(/\[[^\]]*\]/g, ' ')
  if (!spaced) text = text.replace(/[._]+/g, ' ')
  const words = text.split(/\s+/).filter(Boolean)
  const cut = words.findIndex((word, i) => i > 0 && RELEASE_TAG.test(word.replace(/^[-–(]+|[-–),]+$/g, '').split('.')[0]))
  const kept = (cut > 0 ? words.slice(0, cut) : words).join(' ').replace(/[\s\-–_.]+$/, '')
  return kept || name.trim()
}

export function chapterLabel(chapter: Chapter): string {
  if (chapter.title) return chapter.title
  const parts = []
  if (chapter.volume > 0) parts.push(t('Vol. {n}', { n: chapter.volume }))
  parts.push(chapter.number > 0 ? t('Chapter {n}', { n: Number(chapter.number.toFixed(2)) }) : t('Chapter'))
  return parts.join(' ')
}

/** Titres comparables : sans casse, accents ni ponctuation. */
export function normalizeTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Similarité de Dice sur les bigrammes, entre 0 et 1. */
export function similarity(a: string, b: string): number {
  const x = normalizeTitle(a)
  const y = normalizeTitle(b)
  if (x === y) return 1
  if (x.length < 2 || y.length < 2) return 0
  const grams = new Map<string, number>()
  for (let i = 0; i < x.length - 1; i++) {
    const g = x.slice(i, i + 2)
    grams.set(g, (grams.get(g) ?? 0) + 1)
  }
  let common = 0
  for (let i = 0; i < y.length - 1; i++) {
    const g = y.slice(i, i + 2)
    const count = grams.get(g) ?? 0
    if (count > 0) {
      grams.set(g, count - 1)
      common++
    }
  }
  return (2 * common) / (x.length + y.length - 2)
}

/**
 * Ajoute à la liste d'une source les chapitres qu'elle ne propose plus mais qu'on a sur le disque,
 * à leur place par numéro.
 */
export function mergeChapters(listed: Chapter[], kept: Chapter[]): Chapter[] {
  const known = new Set(listed.map((c) => c.id))
  const missing = kept.filter((c) => !known.has(c.id))
  return missing.length ? [...listed, ...missing].sort((a, b) => a.volume - b.volume || a.number - b.number) : listed
}
