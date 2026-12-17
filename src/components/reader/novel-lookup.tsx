'use client'

// Ce qui s'ouvre près du texte : une note de bas de page, ou le dictionnaire et la traduction d'un mot choisi.
import { useEffect, useState, type ReactNode } from 'react'
import type { DictionarySense, Explanation } from '../../../shared/types'
import { cleanWord } from '../../../shared/dictionary'
import { t } from '../../../shared/i18n'
import { call, toAppError } from '@/lib/api'
import { Button } from '../ui'

export interface Theme {
  bg: string
  fg: string
}

/** Où la carte s'ouvre, dans le repère du conteneur : sous [below] ou au-dessus de [above] */
export interface Anchor {
  x: number
  below: number
  above: number
}

/** Une carte posée près d'un point du texte, au-dessus ou au-dessous selon la place. */
export function FloatingCard({ anchor, theme, width, height, label, children, onClose }: {
  anchor: Anchor
  theme: Theme
  width: number
  height: number
  label: string
  children: ReactNode
  onClose: () => void
}) {
  const WIDTH = Math.min(400, Math.max(240, width - 24))
  const left = Math.max(12, Math.min(anchor.x - WIDTH / 2, width - WIDTH - 12))
  // Sous le point, ou au-dessus quand il est dans la moitié basse
  const below = anchor.below < height / 2
  return (
    <div
      role="dialog"
      aria-label={label}
      className="animate-fade absolute z-20 flex flex-col gap-2 rounded-2xl border p-4 text-[14px] leading-relaxed shadow-2xl"
      style={{
        width: WIDTH,
        left,
        ...(below ? { top: anchor.below + 12 } : { bottom: Math.max(12, height - anchor.above + 12) }),
        maxHeight: Math.max(180, (below ? height - anchor.below : anchor.above) - 28),
        // Un peu à part du fond de la page, pour se détacher du texte qu'elle recouvre
        background: `color-mix(in srgb, ${theme.bg} 90%, ${theme.fg})`,
        color: theme.fg,
        borderColor: `${theme.fg}44`,
      }}
    >
      <button type="button" onClick={onClose} aria-label={t('Close')} className="absolute top-2 right-3 rounded-lg px-1.5 text-lg leading-none opacity-50 hover:opacity-100">
        ×
      </button>
      {children}
    </div>
  )
}

const caption = 'text-[12px] font-bold tracking-wide uppercase opacity-60'

/** Le texte d'une note de bas de page */
export function NoteCard({ note, ...frame }: {
  note: { label: string; text: string; anchor: Anchor; show?: () => void }
  theme: Theme
  width: number
  height: number
  onClose: () => void
}) {
  return (
    <FloatingCard anchor={note.anchor} label={t('Note')} {...frame}>
      <span className={caption}>
        {t('Note')} {note.label}
      </span>
      <p className="overflow-y-auto whitespace-pre-line">{note.text}</p>
      {note.show && (
        <button
          type="button"
          onClick={() => {
            note.show!()
            frame.onClose()
          }}
          className="self-start rounded-lg px-2 py-1 text-[12px] font-bold text-accent hover:bg-accent/10"
        >
          {t('Go to the note')}
        </button>
      )}
    </FloatingCard>
  )
}

export interface Selection {
  text: string
  anchor: Anchor
  paragraph: string
  before: string
  after: string
}

/** Les deux gestes possibles sur un texte choisi : le dictionnaire (un mot) ou la traduction */
export function SelectionBar({ selection, theme, width, height, onPick }: {
  selection: Selection
  theme: Theme
  width: number
  height: number
  onPick: (mode: 'define' | 'translate') => void
}) {
  const word = cleanWord(selection.text) !== null
  const WIDTH = word ? 210 : 110
  const left = Math.max(8, Math.min(selection.anchor.x - WIDTH / 2, width - WIDTH - 8))
  // Au-dessus du texte choisi ; au-dessous s'il touche le haut
  const above = selection.anchor.above > 56
  const button = 'rounded-lg px-3 py-1.5 text-[13px] font-bold hover:bg-accent/15'
  return (
    <div
      role="toolbar"
      className="animate-fade absolute z-20 flex items-center gap-1 rounded-xl border p-1 shadow-xl"
      style={{ left, ...(above ? { top: selection.anchor.above - 46 } : { top: selection.anchor.below + 10 }), background: `color-mix(in srgb, ${theme.bg} 90%, ${theme.fg})`, color: theme.fg, borderColor: `${theme.fg}44` }}
      // Cliquer ici ne doit pas défaire la sélection avant d'avoir lu
      onMouseDown={(e) => e.preventDefault()}
    >
      {word && (
        <button type="button" className={button} onClick={() => onPick('define')}>
          {t('Define')}
        </button>
      )}
      <button type="button" className={button} onClick={() => onPick('translate')}>
        {t('Translate')}
      </button>
    </div>
  )
}

/** Le mot choisi : ses définitions au dictionnaire, puis son sens dans cette phrase ; ou la traduction du passage. */
export function LookupCard({ selection, mode, language, mangaId, chapterId, theme, width, height, onNeedKey, onClose, keyVersion }: {
  selection: Selection
  mode: 'define' | 'translate'
  /** Langue du texte (code ISO), pour choisir l'entrée du dictionnaire */
  language: string
  mangaId: string
  chapterId: string
  theme: Theme
  width: number
  height: number
  onNeedKey: () => void
  onClose: () => void
  /** Change quand la clé vient d'être ajoutée : la question est reposée */
  keyVersion: number
}) {
  const word = cleanWord(selection.text)
  const [senses, setSenses] = useState<DictionarySense[] | null>(null)
  const [senseError, setSenseError] = useState(false)
  const [explanation, setExplanation] = useState<Explanation | null>(null)
  const [problem, setProblem] = useState<{ message: string; needsKey: boolean } | null>(null)

  useEffect(() => {
    let alive = true
    setSenses(null)
    setSenseError(false)
    if (mode !== 'define' || !word) return
    call('dictionary.define', word, language).then(
      (found) => alive && setSenses(found),
      () => alive && (setSenses([]), setSenseError(true)),
    )
    return () => {
      alive = false
    }
  }, [mode, word, language])

  useEffect(() => {
    let alive = true
    setExplanation(null)
    setProblem(null)
    call('translate.explain', { mangaId, chapterId, selection: selection.text, paragraph: selection.paragraph, before: selection.before, after: selection.after }).then(
      (result) => alive && setExplanation(result),
      (e) => {
        if (!alive) return
        const message = toAppError(e).message
        // Pas de clé : une proposition d'en ajouter, pas une erreur
        setProblem({ message, needsKey: /Settings|Réglages/.test(message) })
      },
    )
    return () => {
      alive = false
    }
  }, [mangaId, chapterId, selection.text, selection.paragraph, selection.before, selection.after, keyVersion])

  return (
    <FloatingCard anchor={selection.anchor} theme={theme} width={width} height={height} label={t('Dictionary')} onClose={onClose}>
      <p className="pr-6 text-[16px] font-bold">{selection.text.length > 80 ? `${selection.text.slice(0, 80)}…` : selection.text}</p>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        <section>
          <p className={caption}>{explanation?.word || mode === 'define' ? t('In this sentence') : t('Translation')}</p>
          {explanation ? (
            <div className="mt-1 flex flex-col gap-1.5">
              <p className="text-[15px] font-semibold">
                {explanation.translation}
                {explanation.partOfSpeech && <span className="ml-2 text-[12px] font-normal italic opacity-60">{explanation.partOfSpeech}</span>}
              </p>
              {explanation.word && explanation.lemma && explanation.lemma.toLowerCase() !== selection.text.trim().toLowerCase() && (
                <p className="text-[12px] opacity-70">{t('From “{word}”', { word: explanation.lemma })}</p>
              )}
              {explanation.word && explanation.meaning && <p>{explanation.meaning}</p>}
              {explanation.note && <p className="text-[13px] opacity-80">{explanation.note}</p>}
            </div>
          ) : problem ? (
            <div className="mt-1 flex flex-col items-start gap-2">
              <p className="text-[13px] opacity-80">{problem.message}</p>
              {problem.needsKey && (
                <Button variant="primary" onClick={onNeedKey}>
                  {t('Set up translation')}
                </Button>
              )}
            </div>
          ) : (
            <p className="mt-1 opacity-60">{t('Reading the sentence…')}</p>
          )}
        </section>

        {mode === 'define' && word && (
          <section>
            <p className={caption}>{t('Dictionary')} · Wiktionary</p>
            {senses === null ? (
              <p className="mt-1 opacity-60">{t('Loading')}…</p>
            ) : senses.length ? (
              <div className="mt-1 flex flex-col gap-2">
                {senses.map((sense, i) => (
                  <div key={i}>
                    <p className="text-[12px] font-bold italic opacity-70">
                      {sense.partOfSpeech}
                      {sense.language && senses.some((s) => s.language !== sense.language) ? ` · ${sense.language}` : ''}
                    </p>
                    <ol className="ml-5 list-decimal text-[13.5px]">
                      {sense.meanings.map((meaning, k) => (
                        <li key={k}>{meaning}</li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-1 opacity-60">{senseError ? t('The dictionary could not be reached.') : t('No definition found for this word.')}</p>
            )}
          </section>
        )}
      </div>
    </FloatingCard>
  )
}
