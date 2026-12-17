// Traduction des pages : une image et son contexte (la série, le glossaire, les pages d'avant) partent chez le
// service choisi (Gemini, Claude, OpenAI ou un service compatible), qui rend les zones de texte, leur position et
// leur traduction. Chaque page n'est demandée qu'une fois : elle est gardée sur le PC, lisible sans connexion.
import { app, nativeImage, safeStorage } from 'electron'
import type { Database } from './db'
import type { Engine } from './engine'
import { loadImage } from './images'
import { ADAPTERS, ProviderError, type JsonSchema } from './providers'
import { resizeWithChromium } from './resize'
import type {
  GlossaryEntry,
  LiveLimits,
  Manga,
  ModelOption,
  PageRequest,
  PageTranslation,
  ExplainRequest,
  Explanation,
  ProviderKey,
  Settings,
  TextRequest,
  TextTranslation,
  TranslatedBubble,
  TranslateProvider,
  TranslatorQuota,
  TranslatorState,
} from '../shared/types'
import { getLocale, t } from '../shared/i18n.ts'
import {
  AFTER_PARAGRAPHS,
  BEFORE_PARAGRAPHS,
  EXPLAIN_INSTRUCTIONS,
  EXPLAIN_SCHEMA,
  TEXT_INSTRUCTIONS,
  TEXT_SCHEMA,
  batches,
  fingerprint,
  readExplanation,
  readGlossary,
  readTextReply,
  translatable,
} from './translate-text'

/** Largeur envoyée : assez pour lire les petites bulles, sans gonfler le nombre de jetons */
const IMAGE_WIDTH = 1280
/** Deux pages à la fois au plus : les offres gratuites limitent les requêtes par minute */
const PARALLEL = 2
/** Attentes successives quand le service est surchargé ou injoignable */
const BACKOFF_MS = [2_000, 5_000, 12_000]
/** Une limite par minute qui demande d'attendre plus longtemps est rendue à l'utilisateur */
const MAX_WAIT_MS = 40_000
const GLOSSARY_MAX = 120
const CONTEXT_PAGES = 2
const PROVIDERS: TranslateProvider[] = ['gemini', 'anthropic', 'openai', 'custom']
/** Clés lues dans .env en développement */
const ENV_KEYS: Partial<Record<TranslateProvider, string>> = { gemini: 'GEMINI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY' }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS translations (
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL, page INTEGER NOT NULL, language TEXT NOT NULL,
  data TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (manga_id, chapter_id, page, language)
);
CREATE TABLE IF NOT EXISTS text_translations (
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  chapter_id TEXT NOT NULL, idx INTEGER NOT NULL, language TEXT NOT NULL,
  hash TEXT NOT NULL, translation TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (manga_id, chapter_id, idx, language)
);
`

/** La forme de la réponse, imposée à chaque service */
const RESPONSE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    sourceLanguage: { type: 'string', description: 'ISO 639-1 code of the language written on the page' },
    bubbles: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          box_2d: { type: 'array', items: { type: 'integer' }, description: '[ymin, xmin, ymax, xmax], 0-1000' },
          kind: { type: 'string', enum: ['speech', 'thought', 'narration', 'sign', 'sfx'] },
          original: { type: 'string' },
          translation: { type: 'string' },
        },
        required: ['box_2d', 'kind', 'original', 'translation'],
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
  required: ['sourceLanguage', 'bubbles', 'glossary'],
}

const INSTRUCTIONS = `You are the translator of a manga reader app. You receive one page of a comic (manga, manhwa, manhua or western comic) and translate its text into {language}, so that a reader can enjoy a work that has no official translation in their language.

For every area of text on the page, in reading order (right to left then top to bottom for Japanese manga; left to right for Korean, Chinese and western comics; top to bottom for vertical webtoons), return:
- box_2d: [ymin, xmin, ymax, xmax], normalized to 0-1000, tightly around the lines of text themselves.
- kind: speech (speech bubble), thought (thought bubble or inner monologue), narration (caption box), sign (text drawn in the scene: signs, screens, letters), sfx (sound effect).
- original: the exact text as written, on one line.
- translation: the {language} text that will replace it.

How to translate:
- Write natural, idiomatic {language}, as a professional manga translator would: not word for word. Keep the meaning, the tone, the jokes and the personality of each character.
- Use the series context, the glossary and the previous pages to stay consistent: names, invented terms, how characters address each other (in French: tutoiement or vouvoiement), gender and number of the people spoken about.
- A sentence often runs across several bubbles: translate each bubble so that, read in order, they form one natural sentence.
- Keep the length close to the original so that it fits the bubble. Keep the punctuation that carries emotion (!?, …, —).
- Write in sentence case, even if the original is in capitals; keep capitals only for shouting.
- Keep names as they are (romanized). Keep honorifics (-san, -kun, senpai…) only if the glossary or the previous pages keep them.
- Sound effects: include them only when they are words that matter to the scene, translated briefly.
- If a text is already in {language}, copy it unchanged.
- Ignore page numbers, scanlation credits, watermarks and website addresses.

In glossary, list the names of characters, places, techniques and invented terms you met on this page, with the {language} form you used, so that the next pages stay consistent. Do not repeat entries already in the glossary you were given.`

type Sealed = { sealed: boolean; value: string }

interface Stored {
  keys?: Partial<Record<TranslateProvider, Sealed>>
  /** Ancien emplacement de la clé Gemini */
  key?: Sealed
}

interface Usage {
  /** Jour du compte : à l'heure du Pacifique pour Gemini, comme chez Google ; local sinon */
  day: string
  requests: number
  failed: number
  inputTokens: number
  outputTokens: number
  /** Plafonds annoncés par Google dans ses réponses « limite atteinte », par modèle */
  limits?: Record<string, { perDay?: number; perMinute?: number }>
  /** Limites renvoyées avec la dernière réponse (Claude, OpenAI) */
  live?: LiveLimits | null
}

interface Reply {
  sourceLanguage?: string
  bubbles?: { box_2d?: number[]; kind?: string; original?: string; translation?: string }[]
  glossary?: GlossaryEntry[]
}

const dayIn = (timeZone: string | undefined, time = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(time)

/** Prochain minuit dans ce fuseau, quand le compte du jour repart de zéro */
function nextMidnight(timeZone: string | undefined, now = Date.now()): number {
  const today = dayIn(timeZone, now)
  let low = now
  let high = now + 26 * 3600_000
  while (high - low > 60_000) {
    const middle = Math.floor((low + high) / 2)
    if (dayIn(timeZone, middle) === today) low = middle
    else high = middle
  }
  return high
}

/** Google remet ses quotas à zéro à minuit, heure du Pacifique */
const zoneOf = (provider: TranslateProvider) => (provider === 'gemini' ? 'America/Los_Angeles' : undefined)

const languageName = (code: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class Translator {
  private running = 0
  private readonly waiting: (() => void)[] = []
  private readonly inflight = new Map<string, Promise<PageTranslation>>()
  /** Requêtes de la dernière minute, par service, pour l'affichage du quota */
  private readonly recent = new Map<TranslateProvider, number[]>()

  constructor(
    private readonly db: Database,
    private readonly engine: () => Engine,
    private readonly allowed: (file: string) => boolean,
    private readonly settings: () => Settings,
  ) {
    // `run` n'exécute qu'une instruction à la fois
    for (const statement of SCHEMA.split(';').map((q) => q.trim()).filter(Boolean)) db.run(statement)
  }

  // ---- Clés ----

  private stored(): Stored {
    return this.db.value<Stored>('translator', {})
  }

  private provider(): TranslateProvider {
    const chosen = this.settings().translateProvider
    return PROVIDERS.includes(chosen) ? chosen : 'gemini'
  }

  /** La clé enregistrée ; en développement, celle du fichier .env la remplace si aucune ne l'est */
  private key(provider: TranslateProvider): { value: string; fromEnv: boolean } | null {
    const stored = this.stored()
    const sealed = stored.keys?.[provider] ?? (provider === 'gemini' ? stored.key : undefined)
    if (sealed) {
      try {
        return { value: sealed.sealed ? safeStorage.decryptString(Buffer.from(sealed.value, 'base64')) : sealed.value, fromEnv: false }
      } catch {
        return null
      }
    }
    const name = ENV_KEYS[provider]
    const env = name && !app.isPackaged ? process.env[name]?.trim() : ''
    return env ? { value: env, fromEnv: true } : null
  }

  private keyState(provider: TranslateProvider): ProviderKey {
    const key = this.key(provider)
    // Un service compatible peut se passer de clé (Ollama en local) : son adresse suffit
    const configured = provider === 'custom' ? !!this.settings().translateBaseUrl.trim() : !!key
    return { configured, fromEnv: !!key?.fromEnv, hint: key && !key.fromEnv ? `…${key.value.slice(-4)}` : null }
  }

  state(): TranslatorState {
    const saved = this.db.get<{ pages: number; manga: number; bytes: number }>(
      'SELECT COUNT(*) AS pages, COUNT(DISTINCT manga_id) AS manga, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM translations',
    )!
    const keys = Object.fromEntries(PROVIDERS.map((p) => [p, this.keyState(p)])) as Record<TranslateProvider, ProviderKey>
    const provider = this.provider()
    return {
      provider,
      configured: keys[provider].configured,
      keys,
      quota: this.quota(),
      saved: { pages: Number(saved.pages), manga: Number(saved.manga), bytes: Number(saved.bytes) },
    }
  }

  async setKey(provider: TranslateProvider, key: string | null): Promise<TranslatorState> {
    const value = key?.trim()
    const stored = this.stored()
    const keys = { ...stored.keys }
    if (!value) {
      delete keys[provider]
      this.db.setValue('translator', { keys, key: provider === 'gemini' ? undefined : stored.key })
      return this.state()
    }
    // Une clé refusée n'est pas enregistrée : l'erreur se voit tout de suite, pas à la première page
    await ADAPTERS[provider].verify(value, this.settings().translateBaseUrl)
    keys[provider] = safeStorage.isEncryptionAvailable()
      ? { sealed: true, value: safeStorage.encryptString(value).toString('base64') }
      : { sealed: false, value }
    this.db.setValue('translator', { keys, key: provider === 'gemini' ? undefined : stored.key })
    // Premier choix de modèle : celui que le service conseille parmi ceux de la clé
    if (!this.settings().translateModels[provider]) await this.models(provider).catch(() => [])
    return this.state()
  }

  async models(provider: TranslateProvider): Promise<ModelOption[]> {
    const key = this.key(provider)?.value ?? ''
    if (!key && provider !== 'custom') return []
    const adapter = ADAPTERS[provider]
    const list = await adapter.models(key, this.settings().translateBaseUrl)
    const models = this.settings().translateModels
    if (!models[provider]) {
      const picked = adapter.pick(list)
      if (picked) this.db.updateSettings({ translateModels: { ...models, [provider]: picked } })
    }
    return list
  }

  private model(provider: TranslateProvider): string {
    return this.settings().translateModels[provider] ?? ''
  }

  // ---- Consommation ----

  private usage(provider: TranslateProvider): Usage {
    const stored = this.db.value<Usage | null>(`translator:usage:${provider}`, null) ?? (provider === 'gemini' ? this.db.value<Usage | null>('translator:usage', null) : null)
    const day = dayIn(zoneOf(provider))
    if (stored?.day === day) return stored
    return { day, requests: 0, failed: 0, inputTokens: 0, outputTokens: 0, limits: stored?.limits ?? {}, live: stored?.live ?? null }
  }

  private count(provider: TranslateProvider, patch: (usage: Usage) => void): void {
    const usage = this.usage(provider)
    patch(usage)
    this.db.setValue(`translator:usage:${provider}`, usage)
  }

  quota(): TranslatorQuota {
    const provider = this.provider()
    const now = Date.now()
    const recent = (this.recent.get(provider) ?? []).filter((time) => time > now - 60_000)
    this.recent.set(provider, recent)
    const usage = this.usage(provider)
    const model = this.model(provider)
    const limits = usage.limits?.[model] ?? {}
    // Des limites vieilles de plus d'une heure ne disent plus rien du restant
    const live = usage.live && now - usage.live.at < 3600_000 ? usage.live : null
    return {
      provider,
      model,
      requestsToday: usage.requests,
      failedToday: usage.failed,
      inputTokensToday: usage.inputTokens,
      outputTokensToday: usage.outputTokens,
      requestsLastMinute: recent.length,
      perDay: limits.perDay ?? null,
      perMinute: limits.perMinute ?? null,
      resetsAt: nextMidnight(zoneOf(provider), now),
      live,
    }
  }

  // ---- Cache et glossaire ----

  private language(): string {
    return this.settings().translateLanguage || getLocale()
  }

  cached(mangaId: string, chapterId: string): Record<number, PageTranslation> {
    const rows = this.db.all<{ page: number; data: string }>(
      'SELECT page, data FROM translations WHERE manga_id = ? AND chapter_id = ? AND language = ?',
      mangaId,
      chapterId,
      this.language(),
    )
    return Object.fromEntries(rows.map((r) => [r.page, JSON.parse(r.data)]))
  }

  private cachedPage(page: PageRequest, language: string): PageTranslation | null {
    const row = this.db.get<{ data: string }>(
      'SELECT data FROM translations WHERE manga_id = ? AND chapter_id = ? AND page = ? AND language = ?',
      page.mangaId,
      page.chapterId,
      page.index,
      language,
    )
    return row ? JSON.parse(row.data) : null
  }

  glossary(mangaId: string, language = this.language()): GlossaryEntry[] {
    return this.db.value<GlossaryEntry[]>(`glossary:${mangaId}:${language}`, [])
  }

  setGlossary(mangaId: string, entries: GlossaryEntry[], language = this.language()): void {
    const seen = new Set<string>()
    const clean = entries
      .map((e) => ({ term: e.term.trim(), translation: e.translation.trim() }))
      .filter((e) => e.term && e.translation && !seen.has(e.term.toLowerCase()) && seen.add(e.term.toLowerCase()))
    this.db.setValue(`glossary:${mangaId}:${language}`, clean.slice(0, GLOSSARY_MAX))
  }

  forget(mangaId: string | null): number {
    const result = mangaId ? this.db.run('DELETE FROM translations WHERE manga_id = ?', mangaId) : this.db.run('DELETE FROM translations')
    const text = mangaId ? this.db.run('DELETE FROM text_translations WHERE manga_id = ?', mangaId) : this.db.run('DELETE FROM text_translations')
    return Number(result.changes) + Number(text.changes)
  }

  // ---- Traduction ----

  async page(page: PageRequest, fresh = false): Promise<PageTranslation> {
    const language = this.language()
    if (!fresh) {
      const hit = this.cachedPage(page, language)
      if (hit) return hit
    }
    const id = `${page.mangaId}\n${page.chapterId}\n${page.index}\n${language}`
    const pending = this.inflight.get(id)
    if (pending) return pending
    const work = this.translate(page, language).finally(() => this.inflight.delete(id))
    this.inflight.set(id, work)
    return work
  }

  // ---- Romans : le texte, paragraphe par paragraphe, dans son contexte ----

  private readonly textInflight = new Map<string, Promise<TextTranslation>>()
  private readonly explained = new Map<string, Explanation>()

  /** Le service choisi et son modèle, ou une erreur qui dit quoi régler. */
  private async ready(): Promise<{ provider: TranslateProvider; model: string }> {
    const provider = this.provider()
    if (!this.keyState(provider).configured) throw new Error(t('Choose a service and add its key in Settings → Translation to translate.'))
    const model = this.model(provider) || (await this.models(provider).catch(() => []), this.model(provider))
    if (!model) throw new Error(t('Choose a model in Settings → Translation.'))
    return { provider, model }
  }

  textCached(mangaId: string, chapterId: string, paragraphs: string[]): (string | null)[] {
    const rows = new Map(
      this.db
        .all<{ idx: number; hash: string; translation: string }>(
          'SELECT idx, hash, translation FROM text_translations WHERE manga_id = ? AND chapter_id = ? AND language = ?',
          mangaId,
          chapterId,
          this.language(),
        )
        .map((r) => [r.idx, r]),
    )
    return paragraphs.map((text, i) => {
      const row = rows.get(i)
      return row && row.hash === fingerprint(text) ? row.translation : null
    })
  }

  async text(request: TextRequest, fresh = false): Promise<TextTranslation> {
    const language = this.language()
    const from = Math.max(0, Math.min(request.from, request.paragraphs.length))
    const to = Math.max(from, Math.min(request.to, request.paragraphs.length))
    const id = `${request.mangaId}\n${request.chapterId}\n${from}\n${to}\n${language}`
    const pending = this.textInflight.get(id)
    if (pending && !fresh) return pending
    const work = this.translateText(request, from, to, language, fresh).finally(() => this.textInflight.delete(id))
    this.textInflight.set(id, work)
    return work
  }

  private async translateText(request: TextRequest, from: number, to: number, language: string, fresh: boolean): Promise<TextTranslation> {
    const { mangaId, chapterId, paragraphs } = request
    const cached = fresh ? paragraphs.map(() => null) : this.textCached(mangaId, chapterId, paragraphs)
    const range = Array.from({ length: to - from }, (_, i) => from + i)
    const wanted = range.filter((i) => translatable(paragraphs[i]) && cached[i] === null)
    let model = this.model(this.provider())
    if (wanted.length) {
      const ready = await this.ready()
      model = ready.model
      const manga = this.db.requireManga(mangaId)
      const chapter = manga.chapters?.find((c) => c.id === chapterId)
      for (const batch of batches(paragraphs, wanted)) {
        await this.slot()
        let reply: unknown
        try {
          reply = await this.complete(ready.provider, ready.model, {
            system: TEXT_INSTRUCTIONS.replaceAll('{language}', languageName(language)),
            text: `${this.novelContext(manga, chapter?.title || (chapter ? `#${chapter.number}` : ''), language, paragraphs, cached, batch)}\n\nParagraphs to translate:\n${batch.map((i) => `[${i}] ${paragraphs[i]}`).join('\n')}`,
            schema: TEXT_SCHEMA,
          })
        } finally {
          this.release()
        }
        const found = readTextReply(reply, batch)
        this.db.transaction(() => {
          for (const [i, translation] of found) {
            cached[i] = translation
            this.db.run(
              'INSERT INTO text_translations VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET hash = excluded.hash, translation = excluded.translation, created_at = excluded.created_at',
              mangaId,
              chapterId,
              i,
              language,
              fingerprint(paragraphs[i]),
              translation,
              Date.now(),
            )
          }
        })
        this.learn(mangaId, language, readGlossary(reply))
      }
    }
    // Une ligne sans lettres reste telle quelle ; un paragraphe que le service a oublié reste vide, à redemander
    return { language, model, items: range.map((i) => (translatable(paragraphs[i]) ? (cached[i] ?? '') : paragraphs[i])) }
  }

  /** Les noms rencontrés rejoignent le glossaire de l'œuvre, sans écraser ce que l'utilisateur a corrigé */
  private learn(mangaId: string, language: string, entries: { term: string; translation: string }[]): void {
    const glossary = this.glossary(mangaId, language)
    const known = new Set(glossary.map((e) => e.term.toLowerCase()))
    const added = entries.filter((e) => !known.has(e.term.trim().toLowerCase()))
    if (added.length) this.setGlossary(mangaId, [...glossary, ...added], language)
  }

  /** La série, son glossaire et, pour un chapitre, ce qui précède déjà traduit et ce qui suit pour le sens */
  private novelContext(manga: Manga, chapter: string, language: string, paragraphs: string[], cached: (string | null)[], batch: number[]): string {
    const parts = [this.seriesContext(manga, language)]
    if (chapter) parts.push(`Chapter: ${chapter}`)
    const first = batch[0]
    const before: string[] = []
    for (let i = Math.max(0, first - BEFORE_PARAGRAPHS); i < first; i++) {
      if (!translatable(paragraphs[i])) continue
      const original = paragraphs[i].slice(0, 500)
      before.push(cached[i] ? `[${i}] ${original} → ${cached[i]!.slice(0, 500)}` : `[${i}] ${original}`)
    }
    parts.push(before.length ? `Previous paragraphs (translated when a translation is shown):\n${before.join('\n')}` : 'Previous paragraphs: (this is the start of the chapter)')
    const after: string[] = []
    for (let i = batch[batch.length - 1] + 1; i < paragraphs.length && after.length < AFTER_PARAGRAPHS; i++) {
      if (translatable(paragraphs[i])) after.push(`[${i}] ${paragraphs[i].slice(0, 500)}`)
    }
    if (after.length) parts.push(`Following paragraphs (context only, do not translate):\n${after.join('\n')}`)
    return parts.join('\n\n').replaceAll('{language}', languageName(language))
  }

  private seriesContext(manga: Manga, language: string): string {
    const parts: string[] = []
    const titles = [manga.title, ...manga.altTitles.filter((a) => a !== manga.title).slice(0, 3)]
    parts.push(`Series: ${titles.map((s) => `"${s}"`).join(' / ')}`)
    if (manga.authors.length) parts.push(`Authors: ${manga.authors.join(', ')}`)
    if (manga.tags.length) parts.push(`Genres: ${manga.tags.slice(0, 10).map((tag) => tag.title).join(', ')}`)
    const synopsis = manga.description?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    if (synopsis) parts.push(`Synopsis: ${synopsis.slice(0, 900)}`)
    const glossary = this.glossary(manga.id, language)
    parts.push(glossary.length ? `Glossary (always use these {language} forms):\n${glossary.map((e) => `- ${e.term} → ${e.translation}`).join('\n')}` : 'Glossary: (empty)')
    return parts.join('\n')
  }

  /** Un mot ou un passage choisi par le lecteur, expliqué d'après la phrase, la scène et l'œuvre */
  async explain(request: ExplainRequest): Promise<Explanation> {
    const language = this.language()
    const selection = request.selection.trim().slice(0, 600)
    if (!selection) return readExplanation(null)
    const key = `${request.mangaId}\n${language}\n${selection}\n${fingerprint(request.paragraph)}`
    const hit = this.explained.get(key)
    if (hit) return hit
    const { provider, model } = await this.ready()
    const manga = this.db.requireManga(request.mangaId)
    const chapter = manga.chapters?.find((c) => c.id === request.chapterId)
    const text = [
      this.seriesContext(manga, language).replaceAll('{language}', languageName(language)),
      chapter ? `Chapter: ${chapter.title || `#${chapter.number}`}` : '',
      request.before.trim() ? `Paragraph before: ${request.before.slice(0, 600)}` : '',
      `Paragraph containing the selection: ${request.paragraph.slice(0, 1500)}`,
      request.after.trim() ? `Paragraph after: ${request.after.slice(0, 600)}` : '',
      `Selection: "${selection}"`,
    ]
      .filter(Boolean)
      .join('\n\n')
    await this.slot()
    let reply: unknown
    try {
      reply = await this.complete(provider, model, { system: EXPLAIN_INSTRUCTIONS.replaceAll('{language}', languageName(language)), text, schema: EXPLAIN_SCHEMA })
    } finally {
      this.release()
    }
    const result = readExplanation(reply)
    if (!result.translation) throw new Error(t('The service gave no answer. Try again.'))
    if (this.explained.size >= 300) this.explained.delete(this.explained.keys().next().value!)
    this.explained.set(key, result)
    return result
  }

  private async slot(): Promise<void> {
    if (this.running < PARALLEL) {
      this.running++
      return
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve))
  }

  private release(): void {
    const next = this.waiting.shift()
    if (next) next()
    else this.running--
  }

  private async translate(page: PageRequest, language: string): Promise<PageTranslation> {
    const provider = this.provider()
    const state = this.keyState(provider)
    if (!state.configured) throw new Error(t('Choose a service and add its key in Settings → Translation to translate pages.'))
    const model = this.model(provider) || (await this.models(provider).catch(() => []), this.model(provider))
    if (!model) throw new Error(t('Choose a model in Settings → Translation.'))
    const manga = this.db.requireManga(page.mangaId)
    const image = await this.image(page.src)
    const context = this.context(manga, page, language)

    await this.slot()
    let reply: Reply
    try {
      reply = await this.ask(provider, model, language, image, context)
    } finally {
      this.release()
    }

    const result: PageTranslation = {
      source: (reply.sourceLanguage ?? '').slice(0, 8).toLowerCase(),
      language,
      model,
      bubbles: (Array.isArray(reply.bubbles) ? reply.bubbles : []).flatMap((b): TranslatedBubble[] => {
        const [y0, x0, y1, x1] = (Array.isArray(b.box_2d) ? b.box_2d : []).map((v) => Math.min(1000, Math.max(0, Number(v) || 0)) / 1000)
        if (!(x1 > x0 && y1 > y0) || typeof b.translation !== 'string' || !b.translation.trim()) return []
        const kind = (['speech', 'thought', 'narration', 'sign', 'sfx'] as const).find((k) => k === b.kind) ?? 'speech'
        return [{ box: [x0, y0, x1 - x0, y1 - y0], kind, original: String(b.original ?? '').trim(), text: b.translation.trim() }]
      }),
    }
    this.db.run(
      'INSERT INTO translations VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data, created_at = excluded.created_at',
      page.mangaId,
      page.chapterId,
      page.index,
      language,
      JSON.stringify(result),
      Date.now(),
    )
    // Les noms rencontrés rejoignent le glossaire, sans écraser ce que l'utilisateur a corrigé
    const glossary = this.glossary(page.mangaId, language)
    const known = new Set(glossary.map((e) => e.term.toLowerCase()))
    const added = (Array.isArray(reply.glossary) ? reply.glossary : []).filter(
      (e) => typeof e?.term === 'string' && typeof e.translation === 'string' && e.term.trim() && e.translation.trim() && !known.has(e.term.trim().toLowerCase()),
    )
    if (added.length) this.setGlossary(page.mangaId, [...glossary, ...added], language)
    return result
  }

  /** La page en JPEG (ou PNG) réduit : Gemini ne lit pas l'AVIF, et une page de 3000 px coûte des jetons pour rien. */
  private async image(src: string): Promise<{ data: Buffer; mime: string }> {
    const original = await loadImage(src, this.engine(), this.allowed)
    const native = nativeImage.createFromBuffer(original.data)
    if (!native.isEmpty()) {
      if (native.getSize().width <= IMAGE_WIDTH) return original
      return { data: native.resize({ width: IMAGE_WIDTH, quality: 'best' }).toJPEG(88), mime: 'image/jpeg' }
    }
    const resized = await resizeWithChromium(original.data, IMAGE_WIDTH, true)
    if (!resized) throw new Error(t('This page could not be read.'))
    return { data: resized, mime: 'image/jpeg' }
  }

  /** Ce que le modèle doit savoir pour bien traduire cette page : la série, le glossaire, ce qui précède. */
  private context(manga: Manga, page: PageRequest, language: string): string {
    const parts: string[] = []
    const titles = [manga.title, ...manga.altTitles.filter((a) => a !== manga.title).slice(0, 3)]
    parts.push(`Series: ${titles.map((s) => `"${s}"`).join(' / ')}`)
    if (manga.authors.length) parts.push(`Authors: ${manga.authors.join(', ')}`)
    if (manga.tags.length) parts.push(`Genres: ${manga.tags.slice(0, 10).map((tag) => tag.title).join(', ')}`)
    const synopsis = manga.description?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    if (synopsis) parts.push(`Synopsis: ${synopsis.slice(0, 900)}`)
    const chapter = manga.chapters?.find((c) => c.id === page.chapterId)
    if (chapter) parts.push(`Chapter: ${chapter.title || `#${chapter.number}`}, page ${page.index + 1}`)

    const glossary = this.glossary(manga.id, language)
    parts.push(
      glossary.length
        ? `Glossary (always use these {language} forms):\n${glossary.map((e) => `- ${e.term} → ${e.translation}`).join('\n')}`
        : 'Glossary: (empty)',
    )

    // Les pages juste avant, déjà traduites : la suite d'une phrase, le ton d'une scène
    const before: string[] = []
    for (let i = Math.max(0, page.index - CONTEXT_PAGES); i < page.index; i++) {
      const previous = this.cachedPage({ ...page, index: i }, language)
      if (!previous?.bubbles.length) continue
      before.push(`Page ${i + 1}:\n${previous.bubbles.map((b) => `- ${b.original} → ${b.text}`).join('\n')}`)
    }
    parts.push(before.length ? `Previous pages of this chapter, already translated:\n${before.join('\n')}` : 'Previous pages: (none translated yet)')
    return parts.join('\n\n').replaceAll('{language}', languageName(language))
  }

  private async ask(provider: TranslateProvider, model: string, language: string, image: { data: Buffer; mime: string }, context: string): Promise<Reply> {
    return (await this.complete(provider, model, {
      system: INSTRUCTIONS.replaceAll('{language}', languageName(language)),
      text: `${context}\n\nTranslate this page.`,
      image,
      schema: RESPONSE_SCHEMA,
    })) as Reply
  }

  /** Un appel au service, relancé quand il est surchargé ou demande d'attendre un peu */
  private async complete(provider: TranslateProvider, model: string, ask: { system: string; text: string; image?: { data: Buffer; mime: string }; schema: JsonSchema }): Promise<unknown> {
    const adapter = ADAPTERS[provider]
    const request = { key: this.key(provider)?.value ?? '', model, baseUrl: this.settings().translateBaseUrl, ...ask }
    for (let attempt = 0; ; attempt++) {
      this.recent.set(provider, [...(this.recent.get(provider) ?? []), Date.now()])
      try {
        const answer = await adapter.ask(request)
        this.count(provider, (u) => {
          u.requests++
          u.inputTokens += answer.inputTokens
          u.outputTokens += answer.outputTokens
          if (answer.live) u.live = answer.live
        })
        return answer.json ?? {}
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error
        this.count(provider, (u) => {
          u.requests++
          u.failed++
          if (error.limits && Object.keys(error.limits).length) u.limits = { ...u.limits, [model]: { ...u.limits?.[model], ...error.limits } }
        })
        const again =
          ((error.kind === 'busy' || error.kind === 'network') && attempt < BACKOFF_MS.length) ||
          (error.kind === 'rate' && error.retryIn <= MAX_WAIT_MS && attempt < 2) ||
          (error.kind === 'answer' && attempt < 1)
        if (!again) throw error
        await wait(error.kind === 'rate' ? error.retryIn + 500 : Math.max(error.retryIn, BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]))
      }
    }
  }
}
