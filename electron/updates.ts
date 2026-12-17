// Mises à jour : electron-updater lit les versions publiées sur GitHub (voir electron-builder.yml)
// et remplace l'application, installateur sous Windows, fichier AppImage sous Linux.
import { app, Notification } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateState } from '../shared/types'
import { t } from '../shared/i18n.ts'

const EVERY = 6 * 60 * 60_000

export class Updater {
  state: UpdateState
  /** Vrai pendant le redémarrage qui installe : la confirmation de sortie n'a plus lieu d'être */
  installing = false
  private manual = false
  // Squirrel.Mac n'installe que des versions signées par un Developer ID Apple : la version macOS, signée ad hoc, se met à jour à la main
  private readonly supported =
    app.isPackaged && process.platform !== 'darwin' && (process.platform !== 'linux' || !!process.env.APPIMAGE)

  constructor(
    private readonly automatic: () => boolean,
    private readonly changed: (state: UpdateState) => void,
  ) {
    this.state = { status: this.supported ? 'idle' : 'unsupported' }
    if (!this.supported) return
    // Pour essayer une mise à jour sans publier : un dossier servi en HTTP, avec latest*.yml et les fichiers
    if (process.env.BUNYOMI_UPDATE_URL) autoUpdater.setFeedURL({ provider: 'generic', url: process.env.BUNYOMI_UPDATE_URL })
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.on('checking-for-update', () => this.set({ status: 'checking' }))
    autoUpdater.on('update-not-available', () => this.set({ status: 'none' }))
    autoUpdater.on('update-available', (info) => {
      this.set({ status: 'available', version: info.version })
      if (this.automatic()) void this.download()
    })
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', version: this.state.version, percent: Math.round(p.percent) }))
    autoUpdater.on('update-downloaded', (info) => {
      this.set({ status: 'ready', version: info.version })
      if (!this.manual && Notification.isSupported()) {
        new Notification({
          title: t('Update ready'),
          body: t('Version {version} will be installed when you quit.', { version: info.version }),
        }).show()
      }
    })
    // Une vérification automatique qui échoue (hors ligne, par exemple) ne dérange personne
    autoUpdater.on('error', (error) => this.set(this.manual ? { status: 'error', error: error.message.split('\n')[0].slice(0, 160) } : { status: 'idle' }))
  }

  private set(state: UpdateState): void {
    this.state = state
    this.changed(state)
  }

  /** Premier contrôle peu après le démarrage, puis régulièrement tant que l'application reste ouverte. */
  schedule(): void {
    if (!this.supported) return
    setTimeout(() => void this.check(false), 15_000).unref()
    setInterval(() => void this.check(false), EVERY).unref()
  }

  async check(manual: boolean): Promise<UpdateState> {
    if (!this.supported || ['checking', 'downloading', 'ready'].includes(this.state.status)) return this.state
    if (!manual && !this.automatic()) return this.state
    this.manual = manual
    await autoUpdater.checkForUpdates().catch(() => {})
    return this.state
  }

  async download(): Promise<void> {
    if (this.state.status !== 'available') return
    await autoUpdater.downloadUpdate().catch(() => {})
  }

  install(): void {
    if (this.state.status !== 'ready') return
    this.installing = true
    // Silencieux, puis l'application se rouvre
    autoUpdater.quitAndInstall(true, true)
  }
}
