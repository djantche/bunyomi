'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppError, Details, NovelTheme, Settings } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { call, toAppError } from '@/lib/api'
import { Segmented, Slider } from '../controls'
import { ErrorView, IconButton, Menu, Spinner } from '../ui'
import { GlossaryDialog, KeyDialog } from '../translator'
import { useAction, useSettings } from '../shell'
import { chapterOfUrl, prepareNotes, resolveLink } from './links'
import { LookupCard, NoteCard, SelectionBar, type Anchor, type Selection } from './novel-lookup'
import { collectParagraphs, splitBreaks } from './paragraphs'
import { useNovelTranslation, type TranslationMode } from './novel-translation'

/** Les couleurs viennent de LNReader : fond et texte assortis, du plus sombre au plus clair. */
const THEMES: Record<NovelTheme, { bg: string; fg: string }> = {
  dark: { bg: '#292832', fg: '#cccccc' },
  black: { bg: '#000000', fg: '#b8b8b8' },
  sepia: { bg: '#f4ecd8', fg: '#5b4636' },
  light: { bg: '#ffffff', fg: '#1a1a1a' },
}

const FONTS: Record<Settings['novelFont'], string> = {
  serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
  sans: 'system-ui, "Segoe UI", Roboto, sans-serif',
  mono: 'ui-monospace, "Cascadia Mono", Menlo, monospace',
}

/** Un chapitre lu jusqu'ici compte comme terminé : suivi AniList/MyAnimeList et « nouveautés » */
const FINISHED = 0.97

type Style = Pick<Settings, 'novelTheme' | 'novelTextSize' | 'novelLineHeight' | 'novelWidth' | 'novelAlign' | 'novelFont'>

/** Le document du chapitre. Il s'affiche dans un cadre sans scripts : le texte vient d'un site, jamais de nous. */
function chapterDocument(html: string, s: Style): string {
  const { bg, fg } = THEMES[s.novelTheme]
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: data: kimg:; style-src 'unsafe-inline'">
<style>
html{background:${bg};color:${fg};color-scheme:${s.novelTheme === 'light' || s.novelTheme === 'sepia' ? 'light' : 'dark'}}
body{margin:0;padding:40px 28px 120px;font:${s.novelTextSize}px/${s.novelLineHeight} ${FONTS[s.novelFont]};text-align:${s.novelAlign};overflow-wrap:anywhere;hyphens:auto}
.page{max-width:${s.novelWidth}ch;margin:0 auto}
p{margin:0 0 1em} h1,h2,h3,h4{line-height:1.3;margin:1.4em 0 .6em} img{max-width:100%;max-height:85vh;width:auto;height:auto;display:block;margin:1em auto}
a{color:inherit;text-decoration:underline;text-underline-offset:3px} hr{border:0;border-top:1px solid currentColor;opacity:.25;margin:2em 0}
blockquote{margin:1em 0;padding-left:1em;border-left:3px solid currentColor;opacity:.85}
a[data-note]{cursor:pointer;text-decoration:none;font-size:.78em;font-weight:700;vertical-align:super;line-height:0;padding:0 .1em;opacity:.9}
sup:has(>a[data-note]){line-height:0}
.tr-only .tr{margin:0 0 1em;padding:0;border:0;background:none;border-radius:0;font-size:1em;text-align:inherit}
.tr{margin:-.35em 0 1.1em;padding:.5em .9em;border-left:3px solid ${fg}55;background:${fg}10;border-radius:0 .5em .5em 0;font-size:.96em;text-align:left}
::selection{background:${fg};color:${bg}}
</style></head><body><div class="page">${html}</div></body></html>`
}

type Panel = 'chapters' | 'style' | null

export function NovelReader({ manga: id, chapter: firstChapter, incognito, onClose, details }: {
  manga: string
  chapter: string
  incognito: boolean
  onClose: () => void
  details: Details
}) {
  const { settings, update } = useSettings()
  const { manga } = details
  const chapters = useMemo(() => manga.chapters ?? [], [manga.chapters])

  const [chapterId, setChapterId] = useState(firstChapter)
  const index = chapters.findIndex((c) => c.id === chapterId)
  const chapter = chapters[index]

  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [panel, setPanel] = useState<Panel>(null)
  const [percent, setPercent] = useState(0)
  // La note ouverte par un renvoi du texte, à l'endroit du clic (dans le repère du conteneur du cadre)
  const [note, setNote] = useState<{ label: string; text: string; anchor: Anchor; show?: () => void } | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const run = useAction()

  // Traduction du chapitre, et mot choisi dans le texte
  const [translating, setTranslating] = useState(!!details.prefs.translate)
  const [translationMode, setTranslationMode] = useState<TranslationMode>('both')
  const [dialog, setDialog] = useState<'key' | 'glossary' | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [lookup, setLookup] = useState<'define' | 'translate' | null>(null)
  const [keyVersion, setKeyVersion] = useState(0)
  const [language, setLanguage] = useState('')
  const translation = useNovelTranslation({ mangaId: id, chapterId, enabled: translating, mode: translationMode })
  const translationRef = useRef(translation)
  translationRef.current = translation
  useEffect(() => {
    setNote(null)
    setSelection(null)
    setLookup(null)
  }, [chapterId])
  // La langue du texte : celle de la source, pour choisir l'entrée du dictionnaire
  useEffect(() => {
    call('sources.list').then((list) => setLanguage(list.find((s) => s.name === manga.source)?.locale ?? ''), () => {})
  }, [manga.source])

  /** Où l'on en est dans le chapitre (0..1) : gardé à part pour survivre à un changement de style */
  const fraction = useRef(details.history?.chapterId === firstChapter ? details.history.scroll : 0)
  const furthest = useRef(fraction.current)
  const frame = useRef<HTMLIFrameElement>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  // ---- Chargement du texte ----

  useEffect(() => {
    let alive = true
    setHtml(null)
    setError(null)
    call('reader.text', id, chapterId).then(
      (result) => alive && setHtml(result.html),
      (e) => alive && setError(toAppError(e)),
    )
    return () => {
      alive = false
    }
  }, [id, chapterId, attempt])

  // ---- Progression ----

  const flush = useCallback(
    (finished: boolean) => {
      clearTimeout(saveTimer.current)
      if (incognito || index < 0) return
      call(
        'reader.progress',
        { mangaId: id, chapterId, page: 0, scroll: fraction.current, percent: (index + fraction.current) / chapters.length, chapters: chapters.length },
        incognito,
        finished,
      ).catch(() => {})
    },
    [id, chapterId, index, chapters.length, incognito],
  )

  const scrolled = useCallback(
    (value: number) => {
      fraction.current = value
      furthest.current = Math.max(furthest.current, value)
      setPercent(value)
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => flush(false), 800)
    },
    [flush],
  )

  const open = useCallback(
    (next: number, at = 0) => {
      if (next < 0 || next >= chapters.length || next === index) return
      flush(furthest.current >= FINISHED)
      fraction.current = at
      furthest.current = at
      setPercent(at)
      setPanel(null)
      setChapterId(chapters[next].id)
    },
    [chapters, index, flush],
  )

  // ---- Fermeture, clavier ----

  const close = useCallback(() => {
    flush(furthest.current >= FINISHED)
    onClose()
  }, [flush, onClose])

  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Escape') (lookup || selection ? (setLookup(null), setSelection(null)) : note ? setNote(null) : panel ? setPanel(null) : close())
    else if (e.key === 'ArrowLeft') open(index - 1)
    else if (e.key === 'ArrowRight') open(index + 1)
  }
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  // Temps de lecture, pour les statistiques : seulement quand la fenêtre est visible
  useEffect(() => {
    if (incognito) return
    let ms = 0
    let since = document.visibilityState === 'visible' ? Date.now() : 0
    const stop = () => {
      if (since) ms += Date.now() - since
      since = 0
    }
    const onVisible = () => (document.visibilityState === 'visible' ? (since = Date.now()) : stop())
    const send = () => {
      stop()
      if (ms > 0) call('reader.time', id, ms, 0).catch(() => {})
      ms = 0
      if (document.visibilityState === 'visible') since = Date.now()
    }
    const timer = setInterval(send, 60_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      send()
    }
  }, [id, incognito])

  // Le chapitre en cours est enregistré en partant, même si la fenêtre se ferme sans passer par la croix
  useEffect(() => () => flush(false), [flush])

  // ---- Le cadre du chapitre ----

  const style: Style = settings
  const srcDoc = useMemo(
    () => (html === null ? '' : chapterDocument(html, style)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [html, settings.novelTheme, settings.novelTextSize, settings.novelLineHeight, settings.novelWidth, settings.novelAlign, settings.novelFont],
  )

  const loaded = useCallback(() => {
    const win = frame.current?.contentWindow
    const doc = frame.current?.contentDocument
    const root = doc?.scrollingElement
    const page = doc?.querySelector('.page')
    if (!win || !doc || !root || !page) return
    // Les notes que le site n'a pas liées, et les paragraphes séparés par des <br><br>, avant tout calcul de position
    prepareNotes(page)
    splitBreaks(page)
    const range = () => Math.max(1, root.scrollHeight - root.clientHeight)
    root.scrollTop = fraction.current * range()
    win.addEventListener(
      'scroll',
      () => {
        setNote(null)
        setSelection(null)
        setLookup(null)
        scrolled(Math.min(1, root.scrollTop / range()))
      },
      { passive: true },
    )
    win.addEventListener('keydown', (e) => keys.current(e))
    // Les liens du texte ne quittent jamais le lecteur : le lecteur les prend en charge lui-même
    doc.addEventListener('click', (e) => links.current(e))
    doc.addEventListener('mouseup', () => setTimeout(() => chosen.current(), 0))
    doc.addEventListener('keyup', (e) => e.shiftKey && setTimeout(() => chosen.current(), 0))
    translationRef.current.attach(collectParagraphs(page))
    win.focus()
  }, [scrolled])

  /** Les coordonnées du cadre deviennent celles du conteneur où flottent les cartes */
  const toStage = (rect: { left: number; right: number; top: number; bottom: number }): Anchor | null => {
    const box = frame.current?.getBoundingClientRect()
    const stageBox = stage.current?.getBoundingClientRect()
    if (!box || !stageBox) return null
    const dx = box.left - stageBox.left
    const dy = box.top - stageBox.top
    return { x: dx + (rect.left + rect.right) / 2, below: dy + rect.bottom, above: dy + rect.top }
  }

  // Un mot ou un passage choisi : le dictionnaire et la traduction s'offrent près de lui
  const chosen = useRef<() => void>(() => {})
  chosen.current = () => {
    const win = frame.current?.contentWindow
    const picked = win?.getSelection()
    const text = picked?.toString().replace(/\s+/g, ' ').trim() ?? ''
    if (!win || !picked || picked.isCollapsed || !text || text.length > 600) return setSelection(null)
    const located = translationRef.current.paragraphOf(picked.anchorNode)
    const anchor = toStage(picked.getRangeAt(0).getBoundingClientRect())
    if (!anchor) return
    setNote(null)
    setLookup(null)
    setSelection({ text, anchor, paragraph: located?.text ?? text, before: located?.before ?? '', after: located?.after ?? '' })
  }

  const links = useRef<(e: MouseEvent) => void>(() => {})
  links.current = (e) => {
    const link = (e.target as Element | null)?.closest('a')
    if (!link) {
      setNote(null)
      // Un simple clic défait la sélection ; une sélection faite à la souris est traitée par mouseup
      if (frame.current?.contentWindow?.getSelection()?.isCollapsed) {
        setSelection(null)
        setLookup(null)
      }
      return
    }
    e.preventDefault()
    const action = resolveLink(link, manga.publicUrl ?? '')
    if (action.kind === 'note') {
      // Les coordonnées du clic sont celles du cadre ; la note se place dans le conteneur
      const anchor = toStage({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })
      if (anchor) setNote({ label: action.label, text: action.text, show: action.show, anchor })
      return
    }
    setNote(null)
    if (action.kind !== 'url') return
    // Un lien vers un autre chapitre du même roman s'ouvre dans le lecteur
    const other = chapterOfUrl(action.url, chapters)
    if (other) open(chapters.indexOf(other))
    else call('app.openExternal', action.url).catch(() => {})
  }

  const setTranslation = async (on: boolean) => {
    if (on && !(await call('translate.state')).configured) return setDialog('key')
    setTranslating(on)
    run(() => call('manga.setPrefs', id, { translate: on }))
  }

  const { bg, fg } = THEMES[settings.novelTheme]
  const title = chapter?.title ?? t('Chapter {n}', { n: chapter?.number ?? index + 1 })
  const last = index === chapters.length - 1

  return (
    <div className="relative flex h-full flex-col" style={{ background: bg, color: fg }}>
      <header className="flex h-12 shrink-0 items-center gap-1 px-2" style={{ background: `${bg}ee`, borderBottom: `1px solid ${fg}22` }}>
        <IconButton icon="back" label={t('Close')} onClick={close} />
        <div className="min-w-0 flex-1 px-2 leading-tight">
          <p className="truncate text-[13px] font-bold">{manga.title}</p>
          <p className="truncate text-[12px] opacity-70">{title}</p>
        </div>
        <IconButton icon="translate" label={t('Translate')} active={translating} onClick={() => void setTranslation(!translating)} />
        {translating && (
          <Menu
            icon="more"
            label={t('Translation')}
            items={[
              translationMode === 'both'
                ? { label: t('Show the translation only'), icon: 'translate', onSelect: () => setTranslationMode('translation') }
                : { label: t('Show both texts'), icon: 'translate', onSelect: () => setTranslationMode('both') },
              { label: t('Translate this chapter again'), icon: 'refresh', onSelect: translation.redo },
              { label: t('Glossary…'), icon: 'book', onSelect: () => setDialog('glossary') },
              { label: t('Stop translating'), icon: 'close', onSelect: () => void setTranslation(false) },
            ]}
          />
        )}
        <IconButton icon="list" label={t('Chapters')} active={panel === 'chapters'} onClick={() => setPanel(panel === 'chapters' ? null : 'chapters')} />
        <IconButton icon="palette" label={t('Appearance')} active={panel === 'style'} onClick={() => setPanel(panel === 'style' ? null : 'style')} />
      </header>

      <div ref={stage} className="relative min-h-0 flex-1">
        {error ? (
          <div className="h-full overflow-auto">
            <ErrorView error={error} onRetry={() => setAttempt((n) => n + 1)} />
          </div>
        ) : html === null ? (
          <div className="flex h-full items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <iframe
            key={chapterId}
            ref={frame}
            title={title}
            // Pas de scripts : seulement le texte et sa mise en page
            sandbox="allow-same-origin"
            srcDoc={srcDoc}
            onLoad={loaded}
            className="size-full border-0"
          />
        )}

        {note && <NoteCard note={note} theme={THEMES[settings.novelTheme]} width={stage.current?.clientWidth ?? 0} height={stage.current?.clientHeight ?? 0} onClose={() => setNote(null)} />}

        {selection && !lookup && (
          <SelectionBar selection={selection} theme={THEMES[settings.novelTheme]} width={stage.current?.clientWidth ?? 0} height={stage.current?.clientHeight ?? 0} onPick={setLookup} />
        )}
        {selection && lookup && (
          <LookupCard
            selection={selection}
            mode={lookup}
            language={language}
            mangaId={id}
            chapterId={chapterId}
            keyVersion={keyVersion}
            theme={THEMES[settings.novelTheme]}
            width={stage.current?.clientWidth ?? 0}
            height={stage.current?.clientHeight ?? 0}
            onNeedKey={() => setDialog('key')}
            onClose={() => (setLookup(null), setSelection(null))}
          />
        )}

        {translating && translation.status.state !== 'idle' && translation.status.state !== 'done' && (
          <div className="animate-fade pointer-events-none absolute top-3 left-1/2 z-10 flex -translate-x-1/2 justify-center">
            <div className="pointer-events-auto flex max-w-[90%] items-center gap-3 rounded-full bg-black/75 px-4 py-2 text-[13px] font-semibold text-white shadow-lg backdrop-blur">
              {translation.status.state === 'working' ? (
                <>
                  <span className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  <span>
                    {t('Translating the chapter…')} {translation.status.total ? `${translation.status.done} / ${translation.status.total}` : ''}
                  </span>
                </>
              ) : (
                <>
                  <span className="min-w-0 truncate" title={translation.status.error ?? ''}>
                    {translation.status.error}
                  </span>
                  <button type="button" className="shrink-0 rounded-lg px-2 py-1 hover:bg-white/15" onClick={translation.retry}>
                    {t('Try again')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {panel && (
          <aside
            className="absolute inset-y-0 right-0 z-10 flex w-80 max-w-full flex-col overflow-y-auto border-l bg-surface p-4 text-ink shadow-xl"
            style={{ borderColor: `${fg}22` }}
          >
            {panel === 'chapters' ? (
              <ChapterList chapters={chapters} current={index} onPick={(i) => (i === index ? setPanel(null) : open(i))} />
            ) : (
              <StylePanel settings={settings} update={update} />
            )}
          </aside>
        )}
      </div>

      <footer className="flex h-11 shrink-0 items-center gap-2 px-2 text-[12px]" style={{ background: `${bg}ee`, borderTop: `1px solid ${fg}22` }}>
        <IconButton icon="back" label={t('Previous chapter')} disabled={index <= 0} onClick={() => open(index - 1)} />
        <div className="h-1 flex-1 overflow-hidden rounded-full" style={{ background: `${fg}22` }}>
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(percent * 100)}%` }} />
        </div>
        <span className="w-10 text-right tabular-nums opacity-70">{Math.round(percent * 100)} %</span>
        <span className="hidden opacity-60 sm:block">{index + 1} / {chapters.length}</span>
        <IconButton icon="forward" label={t('Next chapter')} disabled={last} onClick={() => open(index + 1)} />
      </footer>

      {dialog === 'key' && (
        <KeyDialog
          text
          onClose={() => setDialog(null)}
          onReady={() => {
            setDialog(null)
            setKeyVersion((n) => n + 1)
            if (!translating) void setTranslation(true)
          }}
        />
      )}
      {dialog === 'glossary' && <GlossaryDialog mangaId={id} onClose={() => setDialog(null)} />}
    </div>
  )
}

function ChapterList({ chapters, current, onPick }: { chapters: NonNullable<Details['manga']['chapters']>; current: number; onPick: (index: number) => void }) {
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <>
      <h2 className="mb-2 text-[15px] font-extrabold">{t('Chapters')}</h2>
      <ul className="-mx-2 flex flex-col gap-0.5">
        {chapters.map((c, i) => (
          <li key={c.id}>
            <button
              ref={i === current ? active : undefined}
              type="button"
              onClick={() => onPick(i)}
              className={`w-full truncate rounded-lg px-2 py-1.5 text-left text-[13px] transition ${i === current ? 'bg-accent/12 font-bold text-accent' : 'hover:bg-soft'}`}
            >
              {c.title ?? t('Chapter {n}', { n: c.number })}
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

function StylePanel({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-[15px] font-extrabold">{t('Appearance')}</h2>
      <Section label={t('Theme')}>
        <div className="grid grid-cols-4 gap-2">
          {(Object.keys(THEMES) as NovelTheme[]).map((name) => (
            <button
              key={name}
              type="button"
              aria-label={name}
              aria-pressed={settings.novelTheme === name}
              onClick={() => update({ novelTheme: name })}
              className={`h-10 rounded-xl border text-[15px] font-bold transition ${settings.novelTheme === name ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : ''}`}
              style={{ background: THEMES[name].bg, color: THEMES[name].fg, borderColor: `${THEMES[name].fg}33` }}
            >
              Aa
            </button>
          ))}
        </div>
      </Section>
      <Section label={t('Font')}>
        <Segmented
          value={settings.novelFont}
          onChange={(novelFont) => update({ novelFont })}
          options={[
            { value: 'serif', label: 'Serif' },
            { value: 'sans', label: 'Sans' },
            { value: 'mono', label: 'Mono' },
          ]}
        />
      </Section>
      <Slider label={t('Text size')} value={settings.novelTextSize} min={12} max={32} onChange={(novelTextSize) => update({ novelTextSize })} format={(v) => `${v} px`} />
      <Slider label={t('Line height')} value={settings.novelLineHeight} min={1.2} max={2.4} step={0.1} onChange={(novelLineHeight) => update({ novelLineHeight })} format={(v) => v.toFixed(1)} />
      <Slider label={t('Text width')} value={settings.novelWidth} min={40} max={120} step={4} onChange={(novelWidth) => update({ novelWidth })} format={(v) => `${v}`} />
      <Section label={t('Alignment')}>
        <Segmented
          value={settings.novelAlign}
          onChange={(novelAlign) => update({ novelAlign })}
          options={[
            { value: 'left', label: t('Left') },
            { value: 'justify', label: t('Justified') },
          ]}
        />
      </Section>
    </div>
  )
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] font-bold tracking-wide text-muted uppercase">{label}</p>
      {children}
    </div>
  )
}
