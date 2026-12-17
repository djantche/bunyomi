// La traduction du texte des romans : consignes, formes de réponse, découpage en lots et lecture des réponses.
// Rien ici ne touche au réseau ni à la base : le Translator s'en sert avec ses fournisseurs et son cache.
import crypto from 'node:crypto'
import type { Explanation, GlossaryEntry } from '../shared/types'
import type { JsonSchema } from './providers'

/** Un lot tient en une requête : assez de texte pour une bonne traduction, pas assez pour dépasser la réponse permise */
export const BATCH_CHARS = 3200
export const BATCH_PARAGRAPHS = 28
/** Paragraphes déjà traduits remis au modèle pour la suite du récit, et paragraphes à venir montrés pour le sens */
export const BEFORE_PARAGRAPHS = 6
export const AFTER_PARAGRAPHS = 3

export const TEXT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    sourceLanguage: { type: 'string', description: 'ISO 639-1 code of the language of the text' },
    paragraphs: {
      type: 'array',
      items: {
        type: 'object',
        properties: { index: { type: 'integer' }, translation: { type: 'string' } },
        required: ['index', 'translation'],
      },
    },
    glossary: {
      type: 'array',
      items: {
        type: 'object',
        properties: { term: { type: 'string' }, translation: { type: 'string' } },
        required: ['term', 'translation'],
      },
    },
  },
  required: ['sourceLanguage', 'paragraphs', 'glossary'],
}

export const TEXT_INSTRUCTIONS = `You are the translator of a light novel reader app. You receive paragraphs of a chapter, each marked with its number like [12], and translate them into {language}, so that a reader can enjoy a work that has no official translation in their language.

Return one entry per paragraph asked, with the same number (index) and its {language} translation.

How to translate:
- Write natural, literary {language}, as a professional novel translator would: not word for word. Keep the meaning, the tone, the register, the humour and the personality of each character's voice.
- Use the series context, the glossary and the previous paragraphs to stay consistent: names, invented terms, techniques, places, how characters address each other (in French: tutoiement or vouvoiement), the gender and number of the people spoken about, and the tense of the narration.
- Paragraphs are translated in context: a sentence or a dialogue can continue from the previous paragraph or into the next one. Use the paragraphs marked as "context only" to understand, but never translate them.
- Never merge, split, drop or reorder paragraphs. One paragraph in, one paragraph out.
- Keep the punctuation that carries tone (!?, …, —) and the way dialogue is marked, adapted to {language} typography (« » in French).
- Keep references to footnotes such as [1] or (2) exactly where they are.
- Keep names as they are in the glossary; otherwise keep them as written (romanized). Keep honorifics (-san, -kun, senpai…) only if the glossary or the previous paragraphs keep them.
- A heading, a scene break (***, ———) or a line without letters is copied unchanged. A text already in {language} is copied unchanged.
- Ignore nothing else: translate the whole paragraph, including translator notes in brackets, but do not add comments of your own.

In glossary, list the names of characters, places, techniques and invented terms you met in these paragraphs, with the {language} form you used, so that the next paragraphs stay consistent. Do not repeat entries already in the glossary you were given.`

export const EXPLAIN_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    translation: { type: 'string', description: 'The selection translated into the target language, as it is meant in this very sentence' },
    word: { type: 'boolean', description: 'True when the selection is a single word or a fixed expression' },
    lemma: { type: 'string', description: 'Dictionary form of the word, in the language of the text. Empty if the selection is not a word' },
    partOfSpeech: { type: 'string', description: 'Grammatical category in the target language (noun, verb…). Empty if the selection is not a word' },
    meaning: { type: 'string', description: 'The sense of the word in this sentence, explained in the target language in one or two short sentences. Empty if the selection is not a word' },
    note: { type: 'string', description: 'Only if useful: an idiom, a pun, a cultural reference or a grammatical point worth knowing. Otherwise empty' },
  },
  required: ['translation', 'word', 'lemma', 'partOfSpeech', 'meaning', 'note'],
}

export const EXPLAIN_INSTRUCTIONS = `You are the dictionary and translator of a light novel reader app. The reader selected a word or a passage in the novel and wants to understand it in {language}.

Translate the selection as it is meant in its sentence, using the series context, the glossary and the surrounding text: the same word can mean different things depending on the scene. If the selection is a single word or a fixed expression, also give its dictionary form, its grammatical category and its sense in this sentence. If it is a longer passage, only translate it (and add a note if a turn of phrase would be lost in translation).
Keep names as they are in the glossary. Be short: a reader is waiting with the book open.`

/** Une empreinte courte du texte d'origine : une traduction n'est reprise que si le texte n'a pas changé */
export function fingerprint(text: string): string {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)
}

/** Une ligne sans lettre (séparateur de scène, numéro) ne se traduit pas */
export function translatable(text: string): boolean {
  return /\p{L}/u.test(text)
}

/** Les paragraphes à traduire, regroupés en lots qui gardent l'ordre du texte */
export function batches(paragraphs: readonly string[], todo: readonly number[]): number[][] {
  const out: number[][] = []
  let current: number[] = []
  let size = 0
  for (const index of todo) {
    const length = paragraphs[index]?.length ?? 0
    if (current.length && (size + length > BATCH_CHARS || current.length >= BATCH_PARAGRAPHS)) {
      out.push(current)
      current = []
      size = 0
    }
    current.push(index)
    size += length
  }
  if (current.length) out.push(current)
  return out
}

interface TextReply {
  sourceLanguage?: string
  paragraphs?: { index?: number; translation?: string }[]
  glossary?: GlossaryEntry[]
}

/** Les traductions rendues pour les numéros demandés ; un numéro absent de la réponse reste absent. */
export function readTextReply(reply: unknown, wanted: readonly number[]): Map<number, string> {
  const found = new Map<number, string>()
  const list = (reply as TextReply | null)?.paragraphs
  if (!Array.isArray(list)) return found
  const asked = new Set(wanted)
  for (const entry of list) {
    const index = Number(entry?.index)
    const text = typeof entry?.translation === 'string' ? entry.translation.trim() : ''
    if (asked.has(index) && text && !found.has(index)) found.set(index, text)
  }
  // Un modèle qui oublie les numéros mais rend autant de paragraphes qu'on en a demandés : l'ordre fait foi
  if (!found.size && list.length === wanted.length) {
    list.forEach((entry, i) => {
      const text = typeof entry?.translation === 'string' ? entry.translation.trim() : ''
      if (text) found.set(wanted[i], text)
    })
  }
  return found
}

export function readGlossary(reply: unknown): GlossaryEntry[] {
  const list = (reply as TextReply | null)?.glossary
  return (Array.isArray(list) ? list : []).filter(
    (e): e is GlossaryEntry => typeof e?.term === 'string' && typeof e.translation === 'string' && !!e.term.trim() && !!e.translation.trim(),
  )
}

export function readExplanation(reply: unknown): Explanation {
  const r = (reply ?? {}) as Record<string, unknown>
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)
  return {
    translation: text(r.translation) ?? '',
    word: r.word === true,
    lemma: text(r.lemma),
    partOfSpeech: text(r.partOfSpeech),
    meaning: text(r.meaning),
    note: text(r.note),
  }
}
