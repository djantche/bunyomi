// La traduction d'un chapitre de roman, paragraphe par paragraphe : la traduction se glisse sous chaque paragraphe
// du cadre de lecture (ou le remplace), à mesure que le service la rend. Elle commence là où le lecteur en est.
import { useCallback, useEffect, useRef, useState } from 'react'
import { call, toAppError } from '@/lib/api'
import { t } from '../../../shared/i18n'
import { textOf } from './paragraphs'

/** Paragraphes demandés d'un coup : le service les traduit en lots, avec ce qui précède et ce qui suit en contexte */
const WINDOW = 14

export type TranslationMode = 'both' | 'translation'

const hasLetters = (text: string) => /\p{L}/u.test(text)

export interface TranslationStatus {
  state: 'idle' | 'working' | 'done' | 'error'
  done: number
  total: number
  error: string | null
}

const IDLE: TranslationStatus = { state: 'idle', done: 0, total: 0, error: null }

export function useNovelTranslation({ mangaId, chapterId, enabled, mode }: { mangaId: string; chapterId: string; enabled: boolean; mode: TranslationMode }) {
  const blocks = useRef<HTMLElement[]>([])
  const texts = useRef<string[]>([])
  const translated = useRef<(string | null)[]>([])
  const generation = useRef(0)
  const [attached, setAttached] = useState(0)
  const [retry, setRetry] = useState(0)
  const [status, setStatus] = useState<TranslationStatus>(IDLE)
  const redoing = useRef(false)
  const modeRef = useRef(mode)
  modeRef.current = mode

  /** Le chapitre affiché : ses paragraphes, dans l'ordre. Appelé à chaque chargement du cadre. */
  const attach = useCallback((paragraphs: HTMLElement[]) => {
    generation.current++
    blocks.current = paragraphs
    texts.current = paragraphs.map(textOf)
    translated.current = paragraphs.map(() => null)
    setStatus(IDLE)
    setAttached((n) => n + 1)
  }, [])

  const render = (i: number, text: string) => {
    const block = blocks.current[i]
    if (!block?.isConnected) return
    translated.current[i] = text
    let tr = block.nextElementSibling as HTMLElement | null
    if (!tr?.matches(`.tr[data-for="${i}"]`)) {
      tr = block.ownerDocument.createElement('div')
      tr.className = 'tr'
      tr.dataset.for = String(i)
      block.after(tr)
    }
    tr.textContent = text
    block.hidden = modeRef.current === 'translation'
    block.ownerDocument.body.classList.toggle('tr-only', modeRef.current === 'translation')
  }

  const clear = () => {
    blocks.current[0]?.ownerDocument.body.classList.remove('tr-only')
    for (const block of blocks.current) {
      if (!block.isConnected) continue
      block.hidden = false
      const next = block.nextElementSibling
      if (next?.matches('.tr')) next.remove()
    }
    translated.current = blocks.current.map(() => null)
  }

  // Le texte d'origine seul, ou caché derrière sa traduction
  useEffect(() => {
    const only = enabled && mode === 'translation'
    blocks.current[0]?.ownerDocument.body.classList.toggle('tr-only', only)
    blocks.current.forEach((block, i) => {
      if (block.isConnected) block.hidden = only && translated.current[i] !== null
    })
  }, [mode, enabled])

  useEffect(() => {
    const mine = ++generation.current
    const alive = () => generation.current === mine
    if (!enabled || !blocks.current.length) {
      clear()
      setStatus(IDLE)
      return
    }
    const total = texts.current.filter(hasLetters).length
    const count = () => translated.current.filter((t, i) => t !== null && hasLetters(texts.current[i])).length
    const failed = new Set<number>()
    const needs = (i: number) => hasLetters(texts.current[i]) && translated.current[i] === null && !failed.has(i)
    /** Le premier paragraphe visible : la traduction commence là où l'on lit */
    const visible = () => {
      const first = blocks.current.findIndex((b) => b.isConnected && b.getBoundingClientRect().bottom > 0)
      return Math.max(0, first)
    }
    void (async () => {
      try {
        setStatus({ state: 'working', done: 0, total, error: null })
        if (!redoing.current) {
          const cached = await call('translate.textCached', mangaId, chapterId, texts.current)
          if (!alive()) return
          cached.forEach((text, i) => text && render(i, text))
        } else clear()
        const fresh = redoing.current
        redoing.current = false
        setStatus({ state: 'working', done: count(), total, error: null })
        for (;;) {
          if (!alive()) return
          const from = visible()
          let start = texts.current.findIndex((_, i) => i >= from && needs(i))
          if (start < 0) start = texts.current.findIndex((_, i) => needs(i))
          if (start < 0) break
          // Les paragraphes d'une fenêtre qui n'ont pas besoin de traduction n'allongent pas la demande
          let end = start
          let asked = 0
          while (end < texts.current.length && asked < WINDOW) {
            if (needs(end)) asked++
            end++
          }
          const answer = await call('translate.text', { mangaId, chapterId, paragraphs: texts.current, from: start, to: end }, fresh)
          if (!alive()) return
          answer.items.forEach((text, k) => {
            const i = start + k
            if (!hasLetters(texts.current[i])) return
            if (text) render(i, text)
            else failed.add(i)
          })
          setStatus({ state: 'working', done: count(), total, error: null })
        }
        setStatus({
          state: failed.size ? 'error' : 'done',
          done: count(),
          total,
          error: failed.size ? t('Some paragraphs could not be translated.') : null,
        })
      } catch (e) {
        if (alive()) setStatus({ state: 'error', done: count(), total, error: toAppError(e).message })
      }
    })()
    return () => {
      generation.current++
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, attached, retry, mangaId, chapterId])

  return {
    status,
    attach,
    /** Reprend là où la traduction s'est arrêtée */
    retry: useCallback(() => setRetry((n) => n + 1), []),
    /** Retraduit tout le chapitre, sans reprendre ce qui est gardé */
    redo: useCallback(() => {
      redoing.current = true
      setRetry((n) => n + 1)
    }, []),
    /** Le bloc du texte, son numéro et ses voisins, pour situer une sélection */
    paragraphOf(node: Node | null): { index: number; text: string; before: string; after: string } | null {
      const element = node && (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)
      const block = element?.closest<HTMLElement>('.tr') ? (element.closest('.tr')!.previousElementSibling as HTMLElement | null) : null
      const index = blocks.current.findIndex((b) => b === (block ?? (element && blocks.current.find((x) => x.contains(element)))))
      if (index < 0) return null
      return { index, text: texts.current[index], before: texts.current[index - 1] ?? '', after: texts.current[index + 1] ?? '' }
    },
  }
}
