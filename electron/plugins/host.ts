// Processus qui fait tourner les plugins de sources de romans, au format de LNReader (licence MIT).
// Il est lancé par l'application avec le modèle de permissions de Node : aucun accès aux fichiers ni aux
// processus, et le réseau passe par l'application (cookies, proxy, vérifications des sites).
// Protocole : une ligne JSON par message, comme avec le moteur Java.
import { load } from 'cheerio'
import dayjs from 'dayjs'
import { Parser } from 'htmlparser2'
import { createInterface } from 'node:readline'
import { createPluginError, httpError, checkResponse, isChallengeHtml, assertNoChallenge, isPluginError, PluginError } from './errors.ts'
import { isUrlAbsolute } from './url.ts'

// stdout est réservé au protocole : tout ce que dit un plugin va sur stderr
console.log = console.info = console.debug = console.warn = (...args: unknown[]) => process.stderr.write(args.join(' ') + '\n')

const out = (message: object) => process.stdout.write(JSON.stringify(message) + '\n')

// ---- Appels à l'application ----

const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
let nextCall = 0
const callApp = <T>(method: string, params: object): Promise<T> =>
  new Promise((resolve, reject) => {
    const call = ++nextCall
    waiting.set(call, { resolve, reject })
    out({ call, method, params })
  })

interface AppResponse {
  status: number
  statusText: string
  url: string
  headers: [string, string][]
  body: string
}

type FetchInit = {
  headers?: Record<string, string> | Headers | [string, string][]
  method?: string
  body?: unknown
  [key: string]: unknown
}

const headerObject = (headers: FetchInit['headers']): Record<string, string> => {
  if (!headers) return {}
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  return { ...headers }
}

/** Le corps d'une requête, sous la forme que l'application sait envoyer. */
async function encodeBody(body: unknown, headers: Record<string, string>): Promise<string | null> {
  if (body === undefined || body === null) return null
  if (typeof body === 'string') return Buffer.from(body).toString('base64')
  if (body instanceof URLSearchParams) {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8'
    return Buffer.from(body.toString()).toString('base64')
  }
  // FormData, Blob, binaire : Response sait les sérialiser (et choisir le séparateur d'un formulaire)
  const response = new Response(body as BodyInit)
  const type = response.headers.get('content-type')
  if (type && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = type
  return Buffer.from(await response.arrayBuffer()).toString('base64')
}

const NO_BODY = new Set([101, 204, 205, 304])

async function fetchApi(url: string, init: FetchInit = {}): Promise<Response> {
  const headers = headerObject(init.headers)
  const body = await encodeBody(init.body, headers)
  const reply = await callApp<AppResponse>('fetch', { url: String(url), method: init.method ?? 'GET', headers, body })
  const response = new Response(NO_BODY.has(reply.status) ? null : Buffer.from(reply.body, 'base64'), {
    status: reply.status,
    statusText: reply.statusText,
    headers: reply.headers,
  })
  Object.defineProperty(response, 'url', { value: reply.url })
  return response
}

/** Le texte d'une page ; chaîne vide si elle n'a pas répondu, comme dans LNReader. */
async function fetchText(url: string, init?: FetchInit, encoding?: string): Promise<string> {
  try {
    const response = await fetchApi(url, init)
    if (!response.ok) return ''
    return new TextDecoder(encoding || 'utf-8').decode(await response.arrayBuffer())
  } catch {
    return ''
  }
}

const fetchProto = async () => {
  throw new Error('fetchProto is not supported')
}

// ---- Stockage des plugins : en mémoire, recopié par l'application ----

const stored = new Map<string, Map<string, string>>()

class Storage {
  constructor(private readonly plugin: string) {}
  private get items() {
    return stored.get(this.plugin)!
  }
  set(key: string, value: unknown, expires?: Date | number): void {
    const item = { created: new Date(), value, expires: expires instanceof Date ? expires.getTime() : expires }
    const json = JSON.stringify(item)
    this.items.set(key, json)
    out({ event: 'storage', plugin: this.plugin, key, value: json })
  }
  get(key: string, raw?: boolean): any {
    const json = this.items.get(key)
    if (!json) return undefined
    const item = JSON.parse(json)
    if (item.expires && Date.now() > item.expires) {
      this.delete(key)
      return undefined
    }
    return raw ? item : item.value
  }
  delete(key: string): void {
    this.items.delete(key)
    out({ event: 'storage', plugin: this.plugin, key, value: null })
  }
  clearAll(): void {
    for (const key of this.getAllKeys()) this.delete(key)
  }
  getAllKeys(): string[] {
    return [...this.items.keys()]
  }
}

// Les plugins qui lisent le stockage d'une page web ne peuvent pas en avoir ici
const emptyWebStorage = { get: () => undefined }

// ---- Chargement ----

const NovelStatus = {
  Unknown: 'Unknown',
  Ongoing: 'Ongoing',
  Completed: 'Completed',
  Licensed: 'Licensed',
  PublishingFinished: 'Publishing Finished',
  Cancelled: 'Cancelled',
  OnHiatus: 'On Hiatus',
  STUB: 'STUB',
  Inactive: 'Inactive',
}

const FilterTypes = {
  TextInput: 'Text',
  Picker: 'Picker',
  CheckboxGroup: 'Checkbox',
  Switch: 'Switch',
  ExcludableCheckboxGroup: 'XCheckbox',
  MultiText: 'MultiText',
}

const defaultCover = 'https://github.com/lnreader/lnreader-plugins/blob/master/public/static/coverNotAvailable.webp?raw=true'

const unsupported = (name: string) => () => {
  throw new Error(`${name} is not supported by this reader`)
}

function packages(pluginId: string): Record<string, unknown> {
  return {
    'cheerio': { load },
    'htmlparser2': { Parser },
    'dayjs': dayjs,
    'urlencode': { encode: encodeURIComponent, decode: decodeURIComponent },
    '@libs/novelStatus': { NovelStatus },
    '@libs/pluginError': { PluginError, createPluginError, httpError, checkResponse, isChallengeHtml, assertNoChallenge, isPluginError },
    '@libs/fetch': { fetchApi, fetchText, fetchProto, fetchViaWebview: unsupported('fetchViaWebview') },
    '@libs/isAbsoluteUrl': { isUrlAbsolute },
    '@libs/filterInputs': { FilterTypes },
    '@libs/defaultCover': { defaultCover },
    '@libs/storage': { storage: new Storage(pluginId), localStorage: emptyWebStorage, sessionStorage: emptyWebStorage },
    '@libs/aes': { gcm: unsupported('@libs/aes') },
    '@libs/utils': { utf8ToBytes: (s: string) => new TextEncoder().encode(s), bytesToUtf8: (b: Uint8Array) => new TextDecoder().decode(b) },
  }
}

interface Plugin {
  id: string
  name: string
  site: string
  filters?: Record<string, unknown>
  pluginSettings?: Record<string, unknown>
  imageRequestInit?: { headers?: Record<string, string> }
  webStorageUtilized?: boolean
  popularNovels(page: number, options?: object): Promise<unknown[]>
  parseNovel(path: string): Promise<any>
  parsePage?(path: string, page: string): Promise<{ chapters: any[] }>
  parseChapter(path: string): Promise<string>
  searchNovels(query: string, page: number): Promise<unknown[]>
  getFilterSuggestions?(key: string, query: string): Promise<unknown[]>
  resolveUrl?(path: string, isNovel?: boolean): string
}

const plugins = new Map<string, Plugin>()

function instantiate(id: string, code: string): Plugin {
  const modules = packages(id)
  const require = (name: string) => {
    if (!(name in modules)) throw new Error(`Module not available: ${name}`)
    return modules[name]
  }
  const make = Function('require', 'module', `const exports = module.exports = {};\n${code}\n;return exports.default`)
  return make(require, {})
}

const need = (id: string): Plugin => {
  const plugin = plugins.get(id)
  if (!plugin) throw new Error(`Plugin not loaded: ${id}`)
  return plugin
}

// ---- Texte d'un chapitre : tout ce qui peut s'exécuter ou charger autre chose est retiré ----

const UNSAFE = 'script, iframe, frame, frameset, object, embed, applet, link, meta, base, form, noscript, template, portal'

export function cleanChapter(html: string): string {
  const $ = load(html, undefined, false)
  $(UNSAFE).remove()
  $('*').each((_, element) => {
    for (const [name, value] of Object.entries((element as any).attribs ?? {})) {
      const lower = name.toLowerCase()
      if (lower.startsWith('on') || (['href', 'src', 'xlink:href', 'action', 'formaction', 'poster'].includes(lower) && /^\s*(javascript|vbscript|data:text\/html)/i.test(String(value)))) {
        $(element).removeAttr(name)
      }
    }
  })
  return $.html()
}

/**
 * Les valeurs de filtres d'un catalogue sans choix : celles par défaut de chaque filtre, comme le fait LNReader.
 * Beaucoup de plugins lisent `filters.genre.value` sans vérifier qu'il existe et échouent sinon.
 */
export function defaultFilters(definitions: Record<string, any> | undefined): Record<string, { type: unknown; value: unknown }> {
  const values: Record<string, { type: unknown; value: unknown }> = {}
  for (const [key, filter] of Object.entries(definitions ?? {})) values[key] = { type: filter?.type, value: filter?.value }
  return values
}

// ---- Méthodes ----

const MAX_PAGES = 200

const methods: Record<string, (params: any) => Promise<unknown>> = {
  async load({ id, code, storage }: { id: string; code: string; storage: Record<string, string> }) {
    stored.set(id, new Map(Object.entries(storage ?? {})))
    const plugin = instantiate(id, code)
    if (!plugin || typeof plugin.popularNovels !== 'function') throw new Error('Not a plugin')
    plugins.set(id, plugin)
    return {
      filters: plugin.filters ?? null,
      pluginSettings: plugin.pluginSettings ?? null,
      imageHeaders: plugin.imageRequestInit?.headers ?? {},
      webStorageUtilized: !!plugin.webStorageUtilized,
    }
  },
  unload: async ({ id }) => void plugins.delete(id),
  popular: ({ id, page, showLatest, filters }) => {
    const plugin = need(id)
    return plugin.popularNovels(page, { showLatestNovels: !!showLatest, filters: filters ?? defaultFilters(plugin.filters) })
  },
  search: ({ id, query, page }) => need(id).searchNovels(query, page),
  async novel({ id, path }) {
    const plugin = need(id)
    const novel = await plugin.parseNovel(path)
    // Les chapitres de certains sites sont répartis en pages
    const pages = Number(novel.totalPages) || 0
    if (pages > 1 && plugin.parsePage) {
      const seen = new Set<string>((novel.chapters ?? []).map((c: any) => c.path))
      for (let page = 2; page <= Math.min(pages, MAX_PAGES); page++) {
        const next = await plugin.parsePage(path, String(page))
        for (const chapter of next.chapters ?? []) {
          if (!seen.has(chapter.path)) {
            seen.add(chapter.path)
            novel.chapters.push(chapter)
          }
        }
      }
    }
    return novel
  },
  async chapter({ id, path }) {
    const html = await need(id).parseChapter(path)
    if (typeof html !== 'string' || !html.trim()) throw createPluginError(PluginError.EmptyContent)
    return cleanChapter(html)
  },
  suggestions: async ({ id, key, query }) => (await need(id).getFilterSuggestions?.(key, query)) ?? [],
  resolve: async ({ id, path, isNovel }) => need(id).resolveUrl?.(path, isNovel) ?? null,
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let message: any
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message.reply !== undefined) {
    const pending = waiting.get(message.reply)
    waiting.delete(message.reply)
    if (message.error !== undefined) pending?.reject(new Error(String(message.error)))
    else pending?.resolve(message.result)
    return
  }
  const { id, method, params } = message
  const run = methods[method]
  if (!run) return out({ id, error: { message: `Unknown method: ${method}` } })
  // Une erreur levée avant la première attente doit, elle aussi, être renvoyée
  Promise.resolve()
    .then(() => run(params))
    .then(
      (result) => out({ id, result: result ?? null }),
      (error) => out({ id, error: { message: String(error?.message ?? error), code: error?.code, status: error?.status, url: error?.url } }),
    )
})
// Un plugin qui oublie d'attendre une promesse ne doit pas arrêter le processus
process.on('unhandledRejection', (reason) => process.stderr.write(`Unhandled: ${String(reason)}\n`))
process.on('uncaughtException', (error) => process.stderr.write(`Uncaught: ${String(error)}\n`))
