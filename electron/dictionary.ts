// Le dictionnaire en ligne : les définitions d'un mot, lues au Wiktionnaire anglais (toutes les langues y sont
// décrites, et son interface renvoie des données structurées). Le sens dans la phrase vient, lui, du traducteur.
import { net } from 'electron'
import type { DictionarySense } from '../shared/types'
import { cleanWord, parseDefinitions } from '../shared/dictionary'

const ENDPOINT = 'https://en.wiktionary.org/api/rest_v1/page/definition/'

export async function define(selection: string, language: string): Promise<DictionarySense[]> {
  const word = cleanWord(selection)
  if (!word) return []
  // Un nom propre ou un début de phrase : la forme en minuscules est souvent la seule à avoir sa page
  for (const form of word === word.toLowerCase() ? [word] : [word, word.toLowerCase()]) {
    const response = await net.fetch(ENDPOINT + encodeURIComponent(form), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    if (response.status === 404) continue
    if (!response.ok) throw new Error(`Wiktionary ${response.status}`)
    const senses = parseDefinitions(await response.json(), language)
    if (senses.length) return senses
  }
  return []
}
