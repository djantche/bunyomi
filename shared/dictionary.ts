// Lecture des réponses du dictionnaire en ligne (Wiktionnaire) : sans réseau ni Electron, pour être testable.
import type { DictionarySense } from './types'

const MAX_SENSES = 4
const MAX_MEANINGS = 4

/** Un mot sans ponctuation autour ni espaces en trop ; un passage de plusieurs mots n'est pas un mot de dictionnaire. */
export function cleanWord(selection: string): string | null {
  const word = selection.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/\s+/g, ' ')
  return word && word.length <= 40 && word.split(' ').length <= 3 ? word : null
}

function text(html: unknown): string {
  return String(html ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** Les sens du mot dans la langue du texte (tous si la langue n'est pas connue ou n'a pas d'entrée). */
export function parseDefinitions(json: unknown, language: string): DictionarySense[] {
  const byLanguage = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const wanted = byLanguage[language.toLowerCase()]
  const groups = Array.isArray(wanted) ? wanted : Object.values(byLanguage).flatMap((g) => (Array.isArray(g) ? g : []))
  return groups
    .map((group: any): DictionarySense => ({
      partOfSpeech: text(group?.partOfSpeech),
      language: text(group?.language),
      meanings: (Array.isArray(group?.definitions) ? group.definitions : [])
        .map((d: any) => text(d?.definition))
        .filter(Boolean)
        .slice(0, MAX_MEANINGS),
    }))
    .filter((sense) => sense.meanings.length)
    .slice(0, MAX_SENSES)
}
