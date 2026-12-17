import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, protocol } from 'electron'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { ApiMethod, ApiResponse, AppError, Settings } from '../shared/types'
import { Accounts } from './accounts'
import { keepCover } from './covers'
import { closeResizer } from './resize'
import { createHandlers, type Context } from './api'
import { periodicBackup } from './backup'
import { evaluateJs, intercept, setupSourceSession, sourceSession } from './browser'
import { Database } from './db'
import { Downloads } from './downloads'
import { Engine, EngineError } from './engine'
import { IMAGE_SCHEME, loadImage, mimeOf, registerImageProtocol, setPluginImageLoader, trimCache } from './images'
import { adoptLegacyData, cacheRoot, LEGACY_DATA_NAMES, userDirs } from './paths'
import { Plugins } from './plugins/manager'
import { pluginId } from './plugins/model'
import { sessionFetch } from './plugins/network'
import { Sources } from './sources'
import { Tracker } from './tracker'
import { Updater } from './updates'
import { resolveLocale, setLocale, t, tn } from '../shared/i18n.ts'

const root = path.join(__dirname, '..')
const devUrl = process.env.BUNYOMI_DEV_URL

if (process.env.BUNYOMI_DATA_DIR) app.setPath('userData', process.env.BUNYOMI_DATA_DIR)
else {
  // L'application s'appelait autrement : on reprend la bibliothèque et les réglages au lieu de repartir de zéro
  const home = app.getPath('appData')
  app.setPath(
    'userData',
    adoptLegacyData(
      app.getPath('userData'),
      LEGACY_DATA_NAMES.map((name) => path.join(home, name)),
      {
        exists: existsSync,
        list: (dir) => readdirSync(dir),
        move: renameSync,
        remove: (p) => rmSync(p, { recursive: true, force: true }),
      },
    ),
  )
}
// Sous Flatpak, la fenêtre doit porter l'identifiant de l'application pour que le bureau lui associe son icône
if (process.env.FLATPAK_ID) app.setDesktopName(`${process.env.FLATPAK_ID}.desktop`)

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  IMAGE_SCHEME,
])

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

const CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' kimg: data: blob:; connect-src 'self' kimg:; object-src 'none'; base-uri 'self'; form-action 'none'"

function serveInterface(): void {
  const out = path.join(root, 'out')
  protocol.handle('app', async (request) => {
    let file = path.join(out, decodeURIComponent(new URL(request.url).pathname))
    if (file !== out && !file.startsWith(out + path.sep)) return new Response('', { status: 403 })
    if (!path.extname(file)) file = path.join(file, 'index.html')
    try {
      return new Response(new Uint8Array(await readFile(file)), {
        headers: { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP },
      })
    } catch {
      return new Response('', { status: 404 })
    }
  })
}

let window: BrowserWindow | null = null

function main(): void {
  const dataDir = app.getPath('userData')
  const dirs = userDirs(app.getPath('documents'))
  // Un profil d'essai garde son cache avec lui
  const cacheDir = process.env.BUNYOMI_DATA_DIR
    ? path.join(dataDir, 'cache')
    : cacheRoot(app.getName(), process.platform, process.env, app.getPath('home'))
  // Ancien emplacement du cache, à l'intérieur du profil
  rmSync(path.join(dataDir, 'image-cache'), { recursive: true, force: true })
  mkdirSync(path.join(dataDir, 'engine'), { recursive: true })
  mkdirSync(cacheDir, { recursive: true })

  // Le User-Agent d'un Chrome ordinaire : certains sites refusent celui qui mentionne Electron
  const userAgent = app.userAgentFallback.replace(/ (?!Chrome\/|Safari\/|AppleWebKit\/)[\w.-]+\/[\w.-]+(?= |$)/g, '')
  setupSourceSession(userAgent)

  const db = new Database(path.join(dataDir, 'library.db'))
  // Les couvertures enregistrées sous l'ancien nom pointent encore vers l'ancien dossier
  if (!process.env.BUNYOMI_DATA_DIR) for (const name of LEGACY_DATA_NAMES) db.relocateData(path.join(app.getPath('appData'), name), dataDir)
  const coversDir = path.join(dataDir, 'covers')
  const settings = (): Settings => db.settings()
  if (!settings().downloadDir) db.updateSettings({ downloadDir: dirs.downloads })
  if (!settings().periodicBackupDir) db.updateSettings({ periodicBackupDir: dirs.backups })

  const lock = { locked: !!db.value('password', '') }

  const emit = (event: string, payload?: unknown) => {
    if (window && !window.isDestroyed()) window.webContents.send('event', event, payload)
  }

  const networkSettings = () => {
    const s = settings()
    return {
      proxy: {
        type: s.proxyType,
        address: s.proxyAddress,
        port: s.proxyPort,
        username: s.proxyUsername,
        password: s.proxyPassword,
      },
      doh: s.doh,
      ignoreSslErrors: s.ignoreSslErrors,
      autoMirror: s.autoMirror,
    }
  }

  const bundled = path.join(process.resourcesPath, 'jre')
  const engine = new Engine({
    libDir: app.isPackaged
      ? path.join(process.resourcesPath, 'engine')
      : path.join(root, 'engine/build/install/engine/lib'),
    javaHome: app.isPackaged && existsSync(bundled) ? bundled : process.env.JAVA_HOME,
    init: {
      dataDir: path.join(dataDir, 'engine'),
      cacheDir,
      userAgent,
      locales: app.getPreferredSystemLanguages(),
    },
    network: networkSettings,
    onHostCall: async (method, params) => {
      if (method === 'evaluateJs') return evaluateJs(params)
      if (method === 'intercept') return intercept(params)
      throw new Error(t('Unknown call: {method}', { method }))
    },
  })

  /** Seuls les fichiers de la bibliothèque peuvent être lus à travers kimg://. */
  const allowedPath = (file: string): boolean => {
    const within = (base: string) => file === base || file.startsWith(base.replace(/[/\\]+$/, '') + path.sep)
    const s = settings()
    if ([s.downloadDir, ...s.localDirs, coversDir].filter(Boolean).some(within)) return true
    if (db.all<{ path: string }>('SELECT path FROM downloads').some((r) => within(r.path))) return true
    return db.value<string[]>('localManga', []).some((id) => {
      const manga = db.manga(id)
      return !!manga && within(manga.url)
    })
  }

  const applyProxy = async () => {
    const s = settings()
    const direct = s.proxyType === 'none' || !s.proxyAddress
    await sourceSession().setProxy(
      direct
        ? { mode: 'system' }
        : { proxyRules: `${s.proxyType === 'socks' ? 'socks5' : 'http'}://${s.proxyAddress}:${s.proxyPort}` },
    )
  }

  const applyLocale = () => setLocale(resolveLocale(settings().language, [...app.getPreferredSystemLanguages(), app.getLocale()]))
  applyLocale()

  const applyWindowSettings = () => {
    const s = settings()
    nativeTheme.themeSource = s.theme
    window?.setContentProtection(s.contentProtection)
  }

  const applySettings = async (patch: Partial<Settings>): Promise<Settings> => {
    const next = db.updateSettings(patch)
    if (patch.autoUpdate) void updater.check(false)
    applyLocale()
    applyWindowSettings()
    await applyProxy()
    await engine.call('setNetwork', networkSettings())
    return next
  }

  const updater = new Updater(() => settings().autoUpdate, (state) => emit('update', state))
  // Les sources de romans (plugins LNReader) tournent à part, et passent par la session des sources
  const plugins = new Plugins({
    db,
    hostFile: path.join(__dirname, 'plugin-host.js').replace('app.asar', 'app.asar.unpacked'),
    execPath: process.execPath,
    fetch: (request) => sessionFetch(sourceSession(), request),
  })
  setPluginImageLoader(async (source, url) => {
    const id = pluginId(source)
    const installed = plugins.info(id)
    // Sans adresse : l'icône de la source, qui est dans le dépôt même quand le plugin n'est pas installé
    const info = installed ?? (await plugins.catalog().catch(() => [])).find((p) => p.id === id)
    const target = url ?? info?.iconUrl
    if (!target || !/^https?:\/\//i.test(target)) throw new Error(t('Address not allowed'))
    const headers = installed && url ? await plugins.imageHeaders(id).catch(() => ({})) : {}
    const response = await sourceSession().fetch(target, { headers: { ...(info ? { Referer: info.site } : {}), ...headers } })
    if (!response.ok) throw new Error(t('Image: error {status}', { status: response.status }))
    const data = Buffer.from(await response.arrayBuffer())
    return { data, mime: mimeOf(data) }
  })
  const sources = new Sources(db, () => engine, settings, plugins)

  const downloads = new Downloads({
    db,
    settings,
    pages: (manga, chapter) => sources.pages(manga, chapter),
    text: (manga, chapter) => sources.onlineText(manga, chapter),
    image: (src) => loadImage(src, engine, allowedPath),
    keepCover: (manga) => keepCover(db, coversDir, manga, (src) => loadImage(src, engine, allowedPath)),
    changed: () => emit('downloads'),
  })

  const tracker = new Tracker({
    db,
    settings,
    sources,
    engine: () => engine,
    progress: (label, done, total) => emit('progress', { label, done, total }),
    onNew: (manga, count, chapterIds) => {
      const s = settings()
      if (s.trackerAutoDownload) downloads.add(manga.id, chapterIds)
      const hidden = manga.contentRating === 'ADULT' && s.incognitoNsfw
      if (s.trackerNotifications && !hidden && Notification.isSupported()) {
        const notification = new Notification({
          title: db.shown(manga).title,
          body: tn(count, '{n} new chapter', '{n} new chapters'),
        })
        notification.on('click', () => {
          window?.show()
          emit('navigate', `/manga/?id=${manga.id}`)
        })
        notification.show()
      }
    },
  })

  const context: Context = {
    accounts: new Accounts(db, () => window),
    db,
    engine: () => engine,
    sources,
    downloads,
    tracker,
    plugins,
    window: () => window,
    settings,
    applySettings,
    updater,
    allowedPath,
    userAgent,
    cacheDir,
    backupDir: dirs.backups,
    coversDir,
    keepCover: (manga) => keepCover(db, coversDir, manga, (src) => loadImage(src, engine, allowedPath)),
    emit,
    lock,
  }
  const handlers = createHandlers(context)
  const openWhenLocked = new Set<ApiMethod>(['app.locked', 'app.locale', 'app.unlock', 'settings.get'])

  ipcMain.handle('api', async (event, method: ApiMethod, args: unknown[]): Promise<ApiResponse<unknown>> => {
    try {
      if (event.sender !== window?.webContents) throw new Error(t('Call refused'))
      if (!Object.hasOwn(handlers, method)) throw new Error(t('Unknown method: {method}', { method }))
      if (lock.locked && !openWhenLocked.has(method)) throw new Error(t('The app is locked'))
      const handler = handlers[method] as (...a: unknown[]) => unknown
      return { ok: true, value: await handler(...args) }
    } catch (error) {
      const info: AppError =
        error instanceof EngineError ? error.info : { type: 'error', message: (error as Error).message }
      if (info.type === 'error') console.error(method, error)
      return { ok: false, error: info }
    }
  })

  serveInterface()
  registerImageProtocol(() => engine, allowedPath, path.join(cacheDir, 'thumbs'))

  const createWindow = () => {
    const bounds = db.value('window', { width: 1280, height: 840 })
    window = new BrowserWindow({
      ...bounds,
      minWidth: 640,
      minHeight: 480,
      icon: path.join(root, 'out', 'icon.png'),
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#0c0c10' : '#f3f3f6',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    })
    applyWindowSettings()
    // L'interface ne quitte jamais son origine ; les liens externes passent par app.openExternal
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith(devUrl ?? 'app://ui/')) event.preventDefault()
    })
    window.on('enter-full-screen', () => emit('fullscreen', true))
    window.on('leave-full-screen', () => emit('fullscreen', false))
    let confirmed = false
    window.on('close', (event) => {
      if (settings().confirmExit && !confirmed && !updater.installing) {
        const choice = dialog.showMessageBoxSync(window!, {
          type: 'question',
          message: t('Quit Bunyomi?'),
          buttons: [t('Quit'), t('Cancel')],
          cancelId: 1,
        })
        if (choice === 1) return event.preventDefault()
        confirmed = true
      }
      if (!window!.isFullScreen()) db.setValue('window', window!.getNormalBounds())
    })
    window.on('closed', () => {
      window = null
      closeResizer()
    })
    void window.loadURL(devUrl ?? 'app://ui/')
  }

  // macOS a besoin d'un menu pour les raccourcis du système (⌘C, ⌘V, ⌘Q, ⌘W…) ; ailleurs l'interface s'en passe
  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null,
  )
  createWindow()
  updater.schedule()

  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('activate', () => window ?? createWindow())
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => {
    engine.stop()
    db.close()
  })

  const background = async () => {
    try {
      if (tracker.due()) {
        await tracker.check()
        emit('updates')
      }
      await periodicBackup(db)
    } catch (error) {
      console.error('Background task:', error)
    }
  }

  void applyProxy()
  engine
    .start()
    .then(() => downloads.pump())
    .catch((error) => console.error(error.message))
  setTimeout(background, 30_000)
  setInterval(background, 10 * 60_000)
  void trimCache(path.join(cacheDir, 'pages'), 500 * 1024 * 1024)
  void trimCache(path.join(cacheDir, 'covers'), 150 * 1024 * 1024)
  void trimCache(path.join(cacheDir, 'thumbs'), 200 * 1024 * 1024)
}

if (app.requestSingleInstanceLock()) {
  app.whenReady().then(main)
} else {
  app.quit()
}
