// Sources de romans : plugins au format LNReader (licence MIT), chargés depuis un dépôt et exécutés dans un
// processus séparé (voir host.ts). Cette classe en est le pilote : dépôt, installation, appels.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { AppError } from '../../shared/types'
import { t } from '../../shared/i18n.ts'
import { EngineError } from '../engine'
import type { Database } from '../db'
import { PluginError } from './errors'
import { pluginSource } from './model'
import { patched } from './patches'

/** Ce que le dépôt dit d'un plugin. */
export interface PluginInfo {
  id: string
  name: string
  site: string
  /** Nom de la langue dans cette langue (« Français ») */
  lang: string
  version: string
  /** Adresse du code du plugin */
  url: string
  iconUrl: string
}

/** Réponse du réseau de l'application, telle que le processus des plugins la reçoit. */
export interface NetworkReply {
  status: number
  statusText: string
  url: string
  headers: [string, string][]
  /** Base64 */
  body: string
}

export interface NetworkRequest {
  url: string
  method: string
  headers: Record<string, string>
  body: string | null
}

export const DEFAULT_REPOSITORY = 'https://raw.githubusercontent.com/LNReader/lnreader-plugins/plugins/v3.0.0/.dist/plugins.min.json'

const CALL_TIMEOUT = 90_000
const CATALOG_MAX_AGE = 12 * 3_600_000

/** Les erreurs des plugins, dans les catégories que l'interface sait présenter. */
export function toAppError(error: { message: string; code?: string; status?: number; url?: string }, source: string): AppError {
  const base = { message: error.message, source, url: error.url }
  switch (error.code) {
    case PluginError.Captcha:
    case PluginError.Cloudflare:
      return { ...base, type: 'cloudflare', message: t('The site asks for a check. Open it in the built-in browser, then try again.') }
    case PluginError.AuthRequired:
      return { ...base, type: 'auth' }
    case PluginError.RateLimited:
      return { ...base, type: 'rate_limit' }
    case PluginError.NotFound:
    case PluginError.NovelNotFound:
    case PluginError.ChapterNotFound:
      return { ...base, type: 'not_found' }
    case PluginError.NetworkError:
      return { ...base, type: 'network' }
    default:
      return { ...base, type: 'error' }
  }
}

export interface PluginsOptions {
  db: Database
  /** Le fichier du processus des plugins (dist-electron/plugin-host.js) */
  hostFile: string
  /** Exécutable qui lance le processus : celui de l'application, en mode Node */
  execPath: string
  fetch: (request: NetworkRequest) => Promise<NetworkReply>
}

export interface LoadedPlugin {
  filters: Record<string, unknown> | null
  pluginSettings: Record<string, unknown> | null
  imageHeaders: Record<string, string>
  webStorageUtilized: boolean
}

export class Plugins {
  private child: ChildProcessWithoutNullStreams | null = null
  private readonly pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; source: string }>()
  private readonly loaded = new Map<string, Promise<LoadedPlugin>>()
  private nextId = 0
  private catalogCache: { at: number; list: PluginInfo[] } | null = null

  constructor(private readonly options: PluginsOptions) {}

  // ---- Dépôt ----

  repositories(): string[] {
    return this.options.db.value<string[]>('pluginRepositories', [DEFAULT_REPOSITORY])
  }

  /** Tous les plugins des dépôts ; la dernière liste connue sert quand le dépôt ne répond pas. */
  async catalog(refresh = false): Promise<PluginInfo[]> {
    const { db } = this.options
    const known = this.catalogCache ?? db.value<{ at: number; list: PluginInfo[] } | null>('pluginCatalog', null)
    if (known && !refresh && Date.now() - known.at < CATALOG_MAX_AGE) return (this.catalogCache = known).list
    const lists = await Promise.all(this.repositories().map((url) => this.fetchRepository(url).catch(() => null)))
    if (lists.every((list) => list === null)) {
      if (known) return (this.catalogCache = known).list
      throw new EngineError({ type: 'network', message: t('Could not reach the novel sources repository.') })
    }
    // Un plugin de plusieurs dépôts : le dernier l'emporte, comme dans LNReader
    const byId = new Map<string, PluginInfo>()
    for (const list of lists) for (const info of list ?? []) byId.set(info.id, info)
    const list = [...byId.values()]
    this.catalogCache = { at: Date.now(), list }
    db.setValue('pluginCatalog', this.catalogCache)
    return list
  }

  private async fetchRepository(url: string): Promise<PluginInfo[]> {
    const reply = await this.options.fetch({ url, method: 'GET', headers: { Accept: 'application/json' }, body: null })
    if (reply.status !== 200) throw new Error(`Repository: ${reply.status}`)
    const data = JSON.parse(Buffer.from(reply.body, 'base64').toString('utf8')) as PluginInfo[]
    return data.filter((p) => p && typeof p.id === 'string' && typeof p.url === 'string' && /^https:\/\//.test(p.url))
  }

  info(id: string): PluginInfo | undefined {
    const row = this.options.db.get<{ info: string }>('SELECT info FROM plugins WHERE id = ?', id)
    return row && JSON.parse(row.info)
  }

  installed(): PluginInfo[] {
    return this.options.db.all<{ info: string }>('SELECT info FROM plugins').map((r) => JSON.parse(r.info))
  }

  /** Télécharge le code d'un plugin et le garde : il est ensuite utilisable sans connexion. */
  async install(id: string): Promise<PluginInfo> {
    const info = (await this.catalog()).find((p) => p.id === id)
    if (!info) throw new EngineError({ type: 'not_found', message: t('This source is not in the repository.') })
    const reply = await this.options.fetch({ url: info.url, method: 'GET', headers: {}, body: null })
    if (reply.status !== 200) throw new EngineError({ type: 'network', message: t('Could not download the source ({status}).', { status: reply.status }) })
    const code = Buffer.from(reply.body, 'base64').toString('utf8')
    this.options.db.run(
      'INSERT INTO plugins (id, info, code) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET info = excluded.info, code = excluded.code',
      id,
      JSON.stringify(info),
      code,
    )
    this.loaded.delete(id)
    if (this.child) await this.send('unload', { id }, pluginSource(id)).catch(() => {})
    // Un plugin qui ne se charge pas ne doit pas rester installé
    try {
      await this.ensure(id)
    } catch (error) {
      this.options.db.run('DELETE FROM plugins WHERE id = ?', id)
      throw error
    }
    return info
  }

  /** Remplace les plugins installés dont le dépôt propose une version plus récente. */
  async update(): Promise<number> {
    const catalog = new Map((await this.catalog(true)).map((p) => [p.id, p]))
    let count = 0
    for (const have of this.installed()) {
      const latest = catalog.get(have.id)
      if (latest && latest.version !== have.version) {
        await this.install(have.id).then(() => count++, () => {})
      }
    }
    return count
  }

  remove(id: string): void {
    this.options.db.run('DELETE FROM plugins WHERE id = ?', id)
    this.options.db.run("DELETE FROM kv WHERE key = ?", `pluginStorage:${id}`)
    this.loaded.delete(id)
    if (this.child) void this.send('unload', { id }, pluginSource(id)).catch(() => {})
  }

  // ---- Appels ----

  /** Charge le plugin dans le processus s'il ne l'est pas, et renvoie ce qu'il déclare. */
  ensure(id: string): Promise<LoadedPlugin> {
    let loading = this.loaded.get(id)
    if (!loading) {
      loading = this.load(id)
      this.loaded.set(id, loading)
      loading.catch(() => this.loaded.get(id) === loading && this.loaded.delete(id))
    }
    return loading
  }

  private async load(id: string): Promise<LoadedPlugin> {
    const row = this.options.db.get<{ info: string; code: string }>('SELECT info, code FROM plugins WHERE id = ?', id)
    if (!row) throw new EngineError({ type: 'not_found', message: t('This source is not installed.') })
    const storage = this.options.db.value<Record<string, string>>(`pluginStorage:${id}`, {})
    const version = (JSON.parse(row.info) as { version?: string }).version ?? ''
    return this.send<LoadedPlugin>('load', { id, code: patched(id, version, row.code), storage }, pluginSource(id))
  }

  async call<T = any>(id: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.ensure(id)
    return this.send<T>(method, { id, ...params }, pluginSource(id))
  }

  /** Les en-têtes que le plugin veut sur les images de son site (jaquettes, illustrations). */
  async imageHeaders(id: string): Promise<Record<string, string>> {
    return (await this.ensure(id)).imageHeaders
  }

  stop(): void {
    this.child?.stdin.end()
    this.child?.kill()
    this.child = null
    this.loaded.clear()
  }

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child
    const { execPath } = this.options
    // Le modèle de permissions de Node : le processus ne lit que son propre fichier, ne lance rien.
    // Il compare les chemins réels : par un lien symbolique, il ne pourrait pas lire son propre fichier
    const hostFile = realpathSync(this.options.hostFile)
    const child = spawn(execPath, ['--permission', `--allow-fs-read=${hostFile}`, hostFile], {
      env: { ELECTRON_RUN_AS_NODE: '1', PATH: process.env.PATH ?? '', NODE_ENV: 'production' },
    })
    this.child = child
    child.stderr.on('data', (data: Buffer) => console.warn('[plugins]', data.toString().trimEnd()))
    child.stdin.on('error', () => {})
    const gone = (message: string) => {
      if (this.child !== child) return
      this.child = null
      this.loaded.clear()
      for (const { reject, source } of this.pending.values()) reject(new EngineError({ type: 'error', message, source }))
      this.pending.clear()
    }
    child.on('error', (error) => gone(t('Could not start the novel sources: {message}', { message: error.message })))
    child.on('exit', () => gone(t('The novel sources stopped.')))
    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(child, line))
    return child
  }

  private send<T>(method: string, params: object, source: string): Promise<T> {
    const child = this.start()
    const id = ++this.nextId
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new EngineError({ type: 'network', message: t('The source did not answer in time.'), source }))
      }, CALL_TIMEOUT)
      this.pending.set(id, {
        source,
        resolve: (value) => (clearTimeout(timer), resolve(value)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      })
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }

  private onLine(child: ChildProcessWithoutNullStreams, line: string): void {
    let message: any
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.call !== undefined) {
      this.options.fetch(message.params).then(
        (result) => child.stdin.write(JSON.stringify({ reply: message.call, result }) + '\n'),
        (error) => child.stdin.write(JSON.stringify({ reply: message.call, error: String(error?.message ?? error) }) + '\n'),
      )
      return
    }
    if (message.event === 'storage') {
      const key = `pluginStorage:${message.plugin}`
      const items = this.options.db.value<Record<string, string>>(key, {})
      if (message.value === null) delete items[message.key]
      else items[message.key] = message.value
      this.options.db.setValue(key, items)
      return
    }
    const pending = this.pending.get(message.id)
    if (!pending) return
    this.pending.delete(message.id)
    if (message.error) pending.reject(new EngineError(toAppError(message.error, pending.source)))
    else pending.resolve(message.result)
  }
}
