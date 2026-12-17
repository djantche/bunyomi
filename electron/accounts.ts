// Comptes de suivi : connexion dans une fenêtre dédiée, jetons chiffrés par le système quand il le permet.
import { BrowserWindow, net, safeStorage } from 'electron'
import type { TrackerAccount, TrackerEntry, TrackerLink, TrackerResult, TrackerService } from '../shared/types'
import type { Database } from './db'
import { isPersonalToken, progressPatch, REDIRECT_URI, SERVICES, type Service, type Tokens } from './scrobble'
import { t } from '../shared/i18n.ts'

const NAMES: TrackerService[] = ['anilist', 'mal', 'mangabaka']

/** Identifiants fournis avec l'application (voir scripts/electron.mjs) : rien à configurer pour ces services. */
const BUILT_IN: Partial<Record<TrackerService, string>> = {
  anilist: process.env.ANILIST_CLIENT_ID,
  mal: process.env.MAL_CLIENT_ID,
  mangabaka: process.env.MANGABAKA_CLIENT_ID,
}

/** Les services où un jeton personnel tient lieu de connexion. */
const PERSONAL_TOKEN: TrackerService[] = ['mangabaka']

/** Un jeton personnel dure un an et ne se renouvelle pas : on le garde « valide » jusqu'à son expiration réelle. */
const PERSONAL_TOKEN_LIFE = 360 * 86_400_000

interface Stored {
  clientId?: string
  user?: TrackerAccount['user']
  /** Jetons chiffrés (base64) ou, sans trousseau système, en clair */
  tokens?: { sealed: boolean; value: string }
}

export class Accounts {
  private readonly services: Record<TrackerService, Service>

  constructor(
    private readonly db: Database,
    private readonly window: () => BrowserWindow | null,
  ) {
    const fetcher = (url: string, init?: RequestInit) => net.fetch(url, init)
    this.services = { anilist: SERVICES.anilist(fetcher), mal: SERVICES.mal(fetcher), mangabaka: SERVICES.mangabaka(fetcher) }
  }

  private stored(service: TrackerService): Stored {
    return this.db.value<Stored>(`tracker:${service}`, {})
  }

  private save(service: TrackerService, patch: Stored): void {
    this.db.setValue(`tracker:${service}`, { ...this.stored(service), ...patch })
  }

  private seal(tokens: Tokens): Stored['tokens'] {
    const text = JSON.stringify(tokens)
    return safeStorage.isEncryptionAvailable()
      ? { sealed: true, value: safeStorage.encryptString(text).toString('base64') }
      : { sealed: false, value: text }
  }

  private async token(service: TrackerService): Promise<string> {
    const { tokens, clientId } = this.stored(service)
    if (!tokens) throw new Error(t('Account not connected (Settings → Tracking).'))
    let open: Tokens = JSON.parse(tokens.sealed ? safeStorage.decryptString(Buffer.from(tokens.value, 'base64')) : tokens.value)
    if (open.expiresAt < Date.now() + 60_000) {
      // Sans identifiant, la seule connexion possible était un jeton personnel, qui ne se renouvelle pas
      if (!clientId) throw new Error(t('Session expired: sign in to the account again.'))
      open = await this.refreshing(service, clientId, open)
    }
    return open.access
  }

  list(): TrackerAccount[] {
    return NAMES.map((service) => {
      const { clientId, user, tokens } = this.stored(service)
      return {
        service,
        builtIn: !!BUILT_IN[service],
        personalToken: PERSONAL_TOKEN.includes(service),
        clientId: clientId ?? '',
        user: tokens ? (user ?? null) : null,
        redirectUri: REDIRECT_URI,
      }
    })
  }

  /** Un seul renouvellement à la fois : MangaBaka retire l'ancien jeton dès qu'on s'en sert, un second envoi déconnecterait tout. */
  private readonly renewals = new Map<TrackerService, Promise<Tokens>>()

  private refreshing(service: TrackerService, clientId: string, open: Tokens): Promise<Tokens> {
    let pending = this.renewals.get(service)
    if (!pending) {
      pending = this.services[service]
        .refresh(clientId, open)
        .then((fresh) => {
          this.save(service, { tokens: this.seal(fresh) })
          return fresh
        })
        .finally(() => this.renewals.delete(service))
      this.renewals.set(service, pending)
    }
    return pending
  }

  async login(service: TrackerService, secret: string): Promise<TrackerAccount> {
    // Un jeton personnel colle directement : pas de fenêtre, pas d'application à créer
    if (PERSONAL_TOKEN.includes(service) && isPersonalToken(secret)) {
      const access = secret.trim()
      // Un jeton refusé à la connexion n'est pas une session expirée
      const user = await this.services[service].user(access).catch((error: Error & { status?: number }) => {
        throw error.status === 401 || error.status === 403 ? new Error(t('This token is not valid.')) : error
      })
      this.save(service, { tokens: this.seal({ access, expiresAt: Date.now() + PERSONAL_TOKEN_LIFE }), user, clientId: undefined })
      return this.list().find((a) => a.service === service)!
    }
    const clientId = secret
    const id = BUILT_IN[service] || clientId.trim()
    if (!id) throw new Error(t('Enter the client ID first.'))
    this.save(service, { clientId: id })
    const authorization = this.services[service].authorize(id)
    const redirected = await this.prompt(authorization.url)
    const tokens = await authorization.finish(redirected)
    const user = await this.services[service].user(tokens.access)
    this.save(service, { tokens: this.seal(tokens), user })
    return this.list().find((a) => a.service === service)!
  }

  /** Ouvre la page d'autorisation et attend le retour vers l'adresse convenue, sans la charger. */
  private prompt(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const popup = new BrowserWindow({
        width: 520,
        height: 760,
        parent: this.window() ?? undefined,
        autoHideMenuBar: true,
        title: t('Sign-in|window'),
        webPreferences: { partition: 'persist:tracker', sandbox: true, contextIsolation: true, nodeIntegration: false },
      })
      let done = false
      const watch = (event: { preventDefault: () => void } | null, target: string) => {
        if (done || !target.startsWith(REDIRECT_URI)) return
        done = true
        event?.preventDefault()
        resolve(target)
        popup.destroy()
      }
      popup.webContents.on('will-redirect', (e, target) => watch(e, target))
      popup.webContents.on('will-navigate', (e, target) => watch(e, target))
      popup.webContents.on('did-navigate', (_e, target) => watch(null, target))
      popup.webContents.on('did-fail-load', (_e, _code, _reason, target) => watch(null, target))
      popup.on('closed', () => !done && reject(new Error(t('Sign-in cancelled.'))))
      void popup.loadURL(url).catch(() => {})
    })
  }

  logout(service: TrackerService): void {
    this.db.setValue(`tracker:${service}`, { clientId: this.stored(service).clientId })
    this.db.run('DELETE FROM scrobbles WHERE service = ?', service)
  }

  async search(service: TrackerService, query: string): Promise<TrackerResult[]> {
    return this.services[service].search(await this.token(service), query)
  }

  links(mangaId: string): TrackerLink[] {
    return this.db
      .all<{ data: string }>('SELECT data FROM scrobbles WHERE manga_id = ? ORDER BY service', mangaId)
      .map((r) => JSON.parse(r.data))
  }

  private store(mangaId: string, link: TrackerLink): TrackerLink {
    this.db.run(
      'INSERT INTO scrobbles VALUES (?, ?, ?) ON CONFLICT(manga_id, service) DO UPDATE SET data = excluded.data',
      mangaId,
      link.service,
      JSON.stringify(link),
    )
    return link
  }

  async link(mangaId: string, service: TrackerService, remoteId: string): Promise<TrackerLink> {
    const { result, entry } = await this.services[service].entry(await this.token(service), remoteId)
    const { volumes: totalVolumes, ...rest } = result
    return this.store(mangaId, { service, ...rest, ...entry, totalVolumes, error: null })
  }

  async update(mangaId: string, service: TrackerService, patch: Partial<TrackerEntry>): Promise<TrackerLink> {
    const current = this.links(mangaId).find((l) => l.service === service)
    if (!current) throw new Error(t('This manga is not tracked.'))
    // Un manga qu'on ajoute à sa liste a besoin d'un état
    const complete = current.status === null && !patch.status ? { ...patch, status: 'reading' as const } : patch
    const entry = await this.services[service].save(await this.token(service), current.id, complete)
    return this.store(mangaId, { ...current, ...entry, error: null })
  }

  unlink(mangaId: string, service: TrackerService): void {
    this.db.run('DELETE FROM scrobbles WHERE manga_id = ? AND service = ?', mangaId, service)
  }

  /** Fait avancer chaque suivi lié quand un chapitre est terminé. Un échec est noté sur le lien. */
  async finished(mangaId: string, chapter: { title: string | null; number: number }, index: number): Promise<void> {
    for (const link of this.links(mangaId)) {
      const patch = progressPatch(chapter, index, link, { chapters: link.chapters, volumes: link.totalVolumes })
      if (!patch) continue
      await this.update(mangaId, link.service, patch).catch((error) => this.store(mangaId, { ...link, error: (error as Error).message }))
    }
  }
}
