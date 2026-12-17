// Les services qui lisent une page et la traduisent. Tous reçoivent la même consigne, la même image et le même
// schéma de réponse ; seule la façon de l'imposer change (schéma de Gemini, outil forcé de Claude, json_schema
// d'OpenAI). Les erreurs sont rendues sous une même forme, pour que la file d'attente sache quoi en faire.
import { net } from 'electron'
import type { LiveLimits, ModelOption, TranslateProvider } from '../shared/types'
import { t } from '../shared/i18n.ts'

const TIMEOUT_MS = 120_000
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta'
const ANTHROPIC = 'https://api.anthropic.com/v1'
const OPENAI = 'https://api.openai.com/v1'

/** Schéma JSON standard ; converti pour Gemini, qui en lit une variante */
export type JsonSchema = { type: string; [key: string]: unknown }

export interface Ask {
  key: string
  model: string
  /** Pour « custom » : l'adresse du service, jusqu'à /v1 */
  baseUrl: string
  system: string
  text: string
  /** Absente pour un texte seul (romans, dictionnaire) */
  image?: { data: Buffer; mime: string }
  schema: JsonSchema
}

export interface Answer {
  json: unknown
  inputTokens: number
  outputTokens: number
  live: LiveLimits | null
}

export type ErrorKind = 'key' | 'credit' | 'quota' | 'rate' | 'busy' | 'refused' | 'model' | 'network' | 'answer' | 'other'

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: ErrorKind,
    /** Délai conseillé par le service avant de réessayer */
    readonly retryIn = 0,
    /** Plafonds annoncés par Gemini dans une réponse « limite atteinte » */
    readonly limits?: { perDay?: number; perMinute?: number },
  ) {
    super(message)
  }
}

export interface Adapter {
  name: string
  ask(request: Ask): Promise<Answer>
  /** Les modèles de la clé qui lisent les images, les plus adaptés d'abord */
  models(key: string, baseUrl: string): Promise<ModelOption[]>
  /** Une clé refusée lève une ProviderError de type « key » */
  verify(key: string, baseUrl: string): Promise<void>
  /** Modèle conseillé parmi ceux de la clé, quand aucun n'est choisi */
  pick(models: ModelOption[]): string | null
}

// ---- Outils communs ----

const seconds = (text: unknown) => (typeof text === 'string' && /^[\d.]+s$/.test(text) ? Math.ceil(parseFloat(text) * 1000) : 0)

/** « 1m30s », « 6ms », « 2s » (OpenAI) ou une date (Claude) : en millisecondes à partir de maintenant */
function delay(value: string | null): number | null {
  if (!value) return null
  if (/^\d{4}-\d\d-\d\dT/.test(value)) return Math.max(0, Date.parse(value) - Date.now())
  let total = 0
  let matched = false
  for (const [, amount, unit] of value.matchAll(/([\d.]+)(ms|h|m|s)/g)) {
    matched = true
    total += parseFloat(amount) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[unit as 'ms' | 's' | 'm' | 'h']
  }
  return matched ? Math.round(total) : null
}

const number = (value: string | null) => (value !== null && value !== '' && !Number.isNaN(Number(value)) ? Number(value) : null)

async function send(url: string, init: RequestInit): Promise<{ response: Response; json: any }> {
  let response: Response
  try {
    response = await net.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    throw new ProviderError(t('The service could not be reached. Check your connection.'), 'network')
  }
  const json = await response.json().catch(() => null)
  return { response, json }
}

/** Les erreurs que tous les services rendent de la même façon */
function common(status: number, message: string, retryAfter: number): ProviderError {
  if (status === 401 || status === 403) return new ProviderError(t('The service refused this key. Check that you copied it whole.'), 'key')
  if (status === 404) return new ProviderError(t('This model is not offered to your key: choose another one in Settings.'), 'model')
  if (status === 429) return new ProviderError(t('Too many pages at once for your quota. Try again in a minute.'), 'rate', retryAfter || 60_000)
  if (status === 408 || status >= 500) return new ProviderError(t('The service is overloaded right now. Try again in a moment.'), 'busy', retryAfter)
  return new ProviderError(t('Error from the service: {message}', { message: message.slice(0, 200) || String(status) }), 'other')
}

function parse(text: string): unknown {
  const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '')
  try {
    return JSON.parse(clean)
  } catch {
    throw new ProviderError(t('The service sent an unreadable answer. Try again.'), 'answer')
  }
}

/**
 * Les versions numérotées d'abord, des plus récentes aux plus anciennes (« gemini-3.5-flash » avant
 * « gemini-2.5-flash »), puis les alias (« -latest ») ; les préversions en dernier.
 */
function byVersion(a: ModelOption, b: ModelOption): number {
  const rank = (id: string) => {
    const version = /(\d+(?:\.\d+)?)/.exec(id.replace(/^(gemini|gpt|claude)-/, '$1 '))
    return { version: version ? parseFloat(version[1]) : -1, preview: /preview|exp|alpha|beta/.test(id) }
  }
  const ra = rank(a.id)
  const rb = rank(b.id)
  if (ra.preview !== rb.preview) return ra.preview ? 1 : -1
  if (ra.version !== rb.version) return rb.version - ra.version
  return a.id.localeCompare(b.id, 'en', { numeric: true })
}

// ---- Gemini ----

/** Gemini lit une variante du schéma JSON : les types en capitales */
function forGemini(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(forGemini)
  if (!schema || typeof schema !== 'object') return schema
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties') continue
    out[key] = key === 'type' && typeof value === 'string' ? value.toUpperCase() : forGemini(value)
  }
  return out
}

const gemini: Adapter = {
  name: 'Gemini',
  async ask({ key, model, system, text, image, schema }) {
    const { response, json } = await send(`${GEMINI}/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [...(image ? [{ inline_data: { mime_type: image.mime, data: image.data.toString('base64') } }] : []), { text }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: forGemini(schema), temperature: 0.3 },
      }),
    })
    const usage = json?.usageMetadata
    const tokens = { inputTokens: usage?.promptTokenCount ?? 0, outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0) }
    if (!response.ok) {
      const error = json?.error ?? {}
      const details: any[] = error.details ?? []
      if (response.status === 429) {
        let retry = 0
        const limits: { perDay?: number; perMinute?: number } = {}
        for (const detail of details) {
          if (String(detail['@type']).endsWith('RetryInfo')) retry = seconds(detail.retryDelay)
          for (const violation of String(detail['@type']).endsWith('QuotaFailure') ? (detail.violations ?? []) : []) {
            const id = String(violation.quotaId ?? '')
            const value = Number(violation.quotaValue)
            if (!value || !/Request/i.test(id)) continue
            if (/PerDay/i.test(id)) limits.perDay = value
            else if (/PerMinute/i.test(id)) limits.perMinute = value
          }
        }
        const daily = /PerDay/i.test(JSON.stringify(details))
        throw new ProviderError(
          daily
            ? t('The daily free quota of this key is used up. It comes back at midnight, Pacific time.')
            : t('Too many pages at once for your quota. Try again in a minute.'),
          daily ? 'quota' : 'rate',
          daily ? 0 : retry || 60_000,
          limits,
        )
      }
      if (response.status === 400 && /API_KEY|api key/i.test(JSON.stringify(error))) throw common(401, '', 0)
      throw common(response.status, String(error.message ?? ''), 0)
    }
    const candidate = json?.candidates?.[0]
    const blocked = json?.promptFeedback?.blockReason ?? (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'OTHER'].includes(candidate?.finishReason) ? candidate.finishReason : null)
    if (blocked) throw new ProviderError(t('The service refused to translate this page ({reason}).', { reason: String(blocked).toLowerCase() }), 'refused')
    const answer = (candidate?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('')
    return { json: parse(answer), ...tokens, live: null }
  },
  async models(key) {
    const { response, json } = await send(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } })
    if (!response.ok) throw common(response.status, String(json?.error?.message ?? ''), 0)
    return (json?.models ?? [])
      .filter((m: any) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m: any) => ({ id: String(m.name).replace(/^models\//, ''), label: String(m.displayName ?? m.name) }))
      .filter((m: ModelOption) => /^gemini-/.test(m.id) && !/tts|image|embed|audio|live|transcribe|computer|robotics|research|customtools|banana|lyria|veo|imagen|antigravity/i.test(m.id))
      .sort(byVersion)
  },
  async verify(key) {
    const { response, json } = await send(`${GEMINI}/models?pageSize=1`, { headers: { 'x-goog-api-key': key } })
    if (!response.ok) throw response.status === 400 ? common(401, '', 0) : common(response.status, String(json?.error?.message ?? ''), 0)
  },
  pick: (models) => models.find((m) => /flash-lite$/.test(m.id))?.id ?? models.find((m) => /flash/.test(m.id))?.id ?? models[0]?.id ?? null,
}

// ---- Claude ----

const anthropicHeaders = (key: string) => ({ 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' })

function anthropicLimits(headers: Headers): LiveLimits | null {
  const get = (name: string) => headers.get(`anthropic-ratelimit-${name}`)
  const requestsLimit = number(get('requests-limit'))
  if (requestsLimit === null) return null
  const reset = delay(get('requests-reset'))
  return {
    requestsLimit,
    requestsRemaining: number(get('requests-remaining')),
    tokensLimit: number(get('tokens-limit') ?? get('input-tokens-limit')),
    tokensRemaining: number(get('tokens-remaining') ?? get('input-tokens-remaining')),
    resetsAt: reset === null ? null : Date.now() + reset,
    at: Date.now(),
  }
}

const anthropic: Adapter = {
  name: 'Claude',
  async ask({ key, model, system, text, image, schema }) {
    // Un outil imposé : la réponse est forcément un objet conforme au schéma
    const { response, json } = await send(`${ANTHROPIC}/messages`, {
      method: 'POST',
      headers: anthropicHeaders(key),
      body: JSON.stringify({
        model,
        max_tokens: 8192,
        temperature: 0.3,
        system,
        tools: [{ name: 'page_translation', description: 'Report the translation.', input_schema: schema }],
        tool_choice: { type: 'tool', name: 'page_translation' },
        messages: [
          {
            role: 'user',
            content: [
              ...(image ? [{ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.data.toString('base64') } }] : []),
              { type: 'text', text },
            ],
          },
        ],
      }),
    })
    const live = anthropicLimits(response.headers)
    if (!response.ok) {
      const message = String(json?.error?.message ?? '')
      if (/credit balance/i.test(message)) throw new ProviderError(t('Your Anthropic account has no credit left. Add some in the Console, under Billing.'), 'credit')
      if (response.status === 529) throw common(503, message, 0)
      throw common(response.status, message, (number(response.headers.get('retry-after')) ?? 0) * 1000)
    }
    if (json?.stop_reason === 'refusal') throw new ProviderError(t('The service refused to translate this page ({reason}).', { reason: 'refusal' }), 'refused')
    const tool = (json?.content ?? []).find((c: any) => c.type === 'tool_use')
    if (!tool) throw new ProviderError(t('The service sent an unreadable answer. Try again.'), 'answer')
    return { json: tool.input, inputTokens: json?.usage?.input_tokens ?? 0, outputTokens: json?.usage?.output_tokens ?? 0, live }
  },
  async models(key) {
    const { response, json } = await send(`${ANTHROPIC}/models?limit=100`, { headers: anthropicHeaders(key) })
    if (!response.ok) throw common(response.status, String(json?.error?.message ?? ''), 0)
    return (json?.data ?? []).map((m: any) => ({ id: String(m.id), label: String(m.display_name ?? m.id) }))
  },
  async verify(key) {
    const { response, json } = await send(`${ANTHROPIC}/models?limit=1`, { headers: anthropicHeaders(key) })
    if (!response.ok) throw common(response.status, String(json?.error?.message ?? ''), 0)
  },
  // Haiku : rapide et le moins cher, assez bon pour des bulles de manga
  pick: (models) => models.find((m) => /haiku/.test(m.id))?.id ?? models.find((m) => /sonnet/.test(m.id))?.id ?? models[0]?.id ?? null,
}

// ---- OpenAI et services compatibles ----

function openaiLimits(headers: Headers): LiveLimits | null {
  const requestsLimit = number(headers.get('x-ratelimit-limit-requests'))
  if (requestsLimit === null) return null
  const reset = delay(headers.get('x-ratelimit-reset-requests'))
  return {
    requestsLimit,
    requestsRemaining: number(headers.get('x-ratelimit-remaining-requests')),
    tokensLimit: number(headers.get('x-ratelimit-limit-tokens')),
    tokensRemaining: number(headers.get('x-ratelimit-remaining-tokens')),
    resetsAt: reset === null ? null : Date.now() + reset,
    at: Date.now(),
  }
}

/** OpenAI exige en mode strict que chaque objet liste toutes ses propriétés et n'en accepte pas d'autres */
function strict(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strict)
  if (!schema || typeof schema !== 'object') return schema
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) if (key !== 'description') out[key] = strict(value)
  if (out.type === 'object' && out.properties) {
    out.required = Object.keys(out.properties as object)
    out.additionalProperties = false
  }
  return out
}

function compatible(name: string, base: (baseUrl: string) => string): Adapter {
  const headers = (key: string) => ({ 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) })
  const root = (baseUrl: string) => {
    const url = base(baseUrl).replace(/\/+$/, '')
    if (!/^https?:\/\//.test(url)) throw new ProviderError(t('Enter the address of the service, for example https://openrouter.ai/api/v1.'), 'other')
    return url
  }
  return {
    name,
    async ask({ key, model, baseUrl, system, text, image, schema }) {
      const messages: any[] = [
        { role: 'system', content: system },
        { role: 'user', content: [...(image ? [{ type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.data.toString('base64')}` } }] : []), { type: 'text', text }] },
      ]
      const call = (format: object) =>
        send(`${root(baseUrl)}/chat/completions`, { method: 'POST', headers: headers(key), body: JSON.stringify({ model, messages, response_format: format }) })
      let { response, json } = await call({ type: 'json_schema', json_schema: { name: 'page_translation', strict: true, schema: strict(schema) } })
      // Certains services compatibles ne connaissent pas les schémas : une réponse JSON simple, décrite par la consigne
      if (response.status === 400 && /response_format|json_schema|schema/i.test(JSON.stringify(json))) {
        messages[1].content.push({ type: 'text', text: `Answer with one JSON object that follows this JSON Schema:\n${JSON.stringify(schema)}` } as any)
        ;({ response, json } = await call({ type: 'json_object' }))
      }
      const live = openaiLimits(response.headers)
      if (!response.ok) {
        const error = json?.error ?? {}
        if (error.code === 'insufficient_quota') throw new ProviderError(t('Your account has no credit left with this service. Add some on its website.'), 'credit')
        if (error.code === 'model_not_found') throw common(404, '', 0)
        throw common(response.status, String(error.message ?? ''), delay(response.headers.get('retry-after-ms') ? `${response.headers.get('retry-after-ms')}ms` : null) ?? (number(response.headers.get('retry-after')) ?? 0) * 1000)
      }
      const choice = json?.choices?.[0]
      if (choice?.message?.refusal) throw new ProviderError(t('The service refused to translate this page ({reason}).', { reason: 'refusal' }), 'refused')
      if (choice?.finish_reason === 'content_filter') throw new ProviderError(t('The service refused to translate this page ({reason}).', { reason: 'content filter' }), 'refused')
      return { json: parse(String(choice?.message?.content ?? '')), inputTokens: json?.usage?.prompt_tokens ?? 0, outputTokens: json?.usage?.completion_tokens ?? 0, live }
    },
    async models(key, baseUrl) {
      const { response, json } = await send(`${root(baseUrl)}/models`, { headers: headers(key) })
      if (!response.ok) throw common(response.status, String(json?.error?.message ?? ''), 0)
      const list: ModelOption[] = (json?.data ?? []).map((m: any) => ({ id: String(m.id), label: String(m.name ?? m.id) }))
      if (name !== 'OpenAI') return list.sort((a, b) => a.label.localeCompare(b.label))
      // Chez OpenAI, seuls les modèles de conversation lisent les images
      return list
        .filter((m) => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/audio|realtime|tts|transcribe|search|image|embed|instruct|codex|moderation/.test(m.id))
        .sort(byVersion)
    },
    async verify(key, baseUrl) {
      const { response, json } = await send(`${root(baseUrl)}/models`, { headers: headers(key) })
      if (!response.ok) throw common(response.status, String(json?.error?.message ?? ''), 0)
    },
    // Les versions « mini » : rapides et peu chères
    pick: (models) => models.find((m) => /^gpt-[\d.]+-mini$/.test(m.id))?.id ?? models.find((m) => /mini/.test(m.id))?.id ?? models[0]?.id ?? null,
  }
}

export const ADAPTERS: Record<TranslateProvider, Adapter> = {
  gemini,
  anthropic,
  openai: compatible('OpenAI', () => OPENAI),
  custom: compatible('custom', (baseUrl) => baseUrl),
}
