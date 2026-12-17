'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import type { ClearTarget, Settings, TranslatorState, UpdateState } from '../../../shared/types'
import { MODES, SCALES, ShortcutsHelp, TapGrid } from '@/components/reader/panels'
import { VIEWS } from '@/components/manga'
import { AccountCard } from '@/components/tracking'
import { KeyForm, languageLabel, languageOptions, ModelPicker, ProviderPicker, PROVIDERS, providerName, QuotaView } from '@/components/translator'
import { useAction, useSettings, useToast } from '@/components/shell'
import { Icon, type IconName } from '@/components/icons'
import { Button, Combobox, Input, Page, Select, Spinner, Toggle, useConfirm } from '@/components/ui'
import { call, useEvent, useQuery } from '@/lib/api'
import { formatBytes, formatDate } from '@/lib/format'
import { getLocale, t, tn, tx } from '../../../shared/i18n'

type KeysOf<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings]

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-2.5 px-1 text-[11px] font-bold tracking-wider text-muted uppercase">{title}</h2>
      <div className="divide-y divide-line overflow-hidden rounded-3xl bg-soft/60 ring-1 ring-line">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-semibold">{label}</p>
        {hint && <p className="selectable text-xs break-words text-muted">{hint}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

function Switch({ name, label, hint }: { name: KeysOf<boolean>; label: string; hint?: string }) {
  const { settings, update } = useSettings()
  return (
    <Row label={label} hint={hint}>
      <Toggle label={label} checked={settings[name]} onChange={(v) => update({ [name]: v })} />
    </Row>
  )
}

function Choice<K extends keyof Settings>({ name, label, hint, options }: {
  name: K
  label: string
  hint?: string
  options: [Settings[K] & (string | number), string][]
}) {
  const { settings, update } = useSettings()
  const numeric = typeof settings[name] === 'number'
  return (
    <Row label={label} hint={hint}>
      <Select
        align="end"
        className="min-w-48"
        label={label}
        value={String(settings[name])}
        onChange={(v) => update({ [name]: numeric ? Number(v) : v } as Partial<Settings>)}
        options={options.map(([value, text]) => ({ value: String(value), label: text }))}
      />
    </Row>
  )
}

function Text({ name, label, hint, type = 'text' }: { name: KeysOf<string> | 'proxyPort'; label: string; hint?: string; type?: string }) {
  const { settings, update } = useSettings()
  return (
    <Row label={label} hint={hint}>
      <Input
        type={type}
        inputMode={name === 'proxyPort' ? 'numeric' : undefined}
        aria-label={label}
        defaultValue={String(settings[name])}
        onBlur={(e) => {
          const value = name === 'proxyPort' ? Number(e.target.value) : e.target.value
          if (value !== settings[name]) update({ [name]: value } as Partial<Settings>)
        }}
      />
    </Row>
  )
}

function Folder({ name, label, fallback }: { name: 'downloadDir' | 'savePagesDir' | 'periodicBackupDir'; label: string; fallback?: string }) {
  const { settings, update } = useSettings()
  const run = useAction()
  return (
    <Row label={label} hint={settings[name] || fallback}>
      <Button
        small
        icon="folder"
        onClick={() =>
          run(async () => {
            const dir = await call('app.pickDirectory')
            if (dir) update({ [name]: dir })
          })
        }
      >
        {t('Choose')}
      </Button>
    </Row>
  )
}

const ACCENTS = ['#d6432a', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#6d5cf0', '#d946ef', '#f43f5e']

function Appearance() {
  const { settings, update } = useSettings()
  return (
    <>
      <Card title={t('Language')}>
        <Choice name="language" label={t('Interface language')} options={[['system', t('Same as the system')], ['fr', 'Français'], ['en', 'English']]} />
      </Card>
      <Card title={t('Theme')}>
        <Choice name="theme" label={t('Appearance')} options={[['system', t('Same as the system')], ['light', t('Light')], ['dark', t('Dark')]]} />
        <Switch name="amoled" label={t('Pure black')} hint={t('In dark theme, for OLED screens.')} />
        <Row label={t('Accent colour')}>
          {ACCENTS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={`${t('Accent colour')} ${color}`}
              onClick={() => update({ accent: color })}
              className={`size-7 rounded-full transition ${settings.accent === color ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface' : 'hover:scale-110'}`}
              style={{ background: color }}
            />
          ))}
        </Row>
      </Card>
      <Card title={t('Lists and manga pages')}>
        <Choice name="listMode" label={t('Layout')} options={VIEWS.map((v) => [v.value, tx(v.label)])} />
        <Choice name="chapterView" label={t('Chapters on a manga page')} options={[['list', t('List')], ['grid', t('Covers')]]} />
        <Choice
          name="chapterNames"
          label={t('Chapter and volume names')}
          hint={t('Simplified: “Volume 16” rather than “Shine T16 (Inoya)”. The original name stays visible in the list.')}
          options={[['original', t('As the source or the file gives them')], ['simplified', t('Simplified')]]}
        />
        <Switch
          name="onlineChapterCovers"
          label={t('First page of online chapters')}
          hint={t('In the covers layout, the source is asked for the first page of each chapter shown.')}
        />
        <Switch
          name="separateNovels"
          label={t('Keep novels apart from manga')}
          hint={t('Each has its own library, updates, statistics and sources. A switch appears in the side bar once you have novels.')}
        />
        <Switch name="showProgress" label={t('Progress on covers')} />
        <Switch name="showBadges" label={t('Badges (favourites, updates)')} />
        <Switch name="collapseDescription" label={t('Collapse long descriptions')} />
        <Switch name="confirmExit" label={t('Confirm before quitting')} />
      </Card>
    </>
  )
}

function ReaderSection() {
  const { settings, update } = useSettings()
  const [help, setHelp] = useState(false)
  return (
    <>
      <Card title="Pages">
        <Choice name="readerMode" label={t('Default mode')} options={MODES.map((m) => [m.value, tx(m.label as string)])} />
        <Switch name="autoDetectWebtoon" label={t('Detect webtoons')} />
        <Switch name="doublePage" label={t('Double page')} />
        <Switch name="singleCover" label={t('Cover alone in double page')} hint={t('The first page stays alone, the following ones go in pairs.')} />
        <Switch name="wideAlone" label={t('Wide pages alone in double page')} hint={t('A page wider than it is tall is shown by itself.')} />
        <Choice name="scaleMode" label={t('Fit')} options={SCALES.map((s) => [s.value, tx(s.label as string)])} />
        <Switch name="pageAnimation" label={t('Page turn animation')} />
        <Switch name="cropPages" label={t('Crop margins')} />
        <Choice name="readerBackground" label={t('Background')} options={[['default', t('From theme')], ['white', t('White')], ['gray', t('Grey')], ['black', t('Black')]]} />
        <Choice name="preloadPages" label={t('Pages loaded in advance')} options={[[0, t('None|f')], [2, '2'], [4, '4'], [8, '8'], [15, '15']]} />
        <Choice name="webtoonZoom" label={t('Width in webtoon mode')} options={[[35, '35 %'], [50, '50 %'], [65, '65 %'], [80, '80 %'], [100, '100 %']]} />
        <Switch name="webtoonGaps" label={t('Gaps in webtoon mode')} />
      </Card>
      <Card title={t('Controls')}>
        <Row label={t('Tap zones')} hint={t('The page is split into nine zones: choose the action of each one.')}>
          <TapGrid className="w-80" value={settings.tapGrid} onChange={(tapGrid) => update({ tapGrid })} />
        </Row>
        <Switch name="invertControls" label={t('Invert controls')} />
        <Switch name="zoomButtons" label={t('Zoom buttons')} />
        <Row label={t('Keyboard shortcuts')} hint={t('Also from the reader, with the ? key')}>
          <Button small icon="keyboard" onClick={() => setHelp(true)}>
            {t('Show')}
          </Button>
        </Row>
        {help && <ShortcutsHelp onClose={() => setHelp(false)} />}
      </Card>
      <Card title={t('Screen')}>
        <Switch name="fullscreen" label={t('Read in full screen')} />
        <Switch name="keepScreenOn" label={t('Prevent sleep')} />
        <Switch name="pinReaderBar" label={t('Title always visible')} hint={t('Otherwise the top bar comes back when you scroll up.')} />
        <Switch name="infoBar" label={t('Info bar')} />
        <Switch name="infoBarTransparent" label={t('Translucent info bar')} />
        <Switch name="chapterToast" label={t('Announce the chapter')} />
      </Card>
      <Card title={t('E-ink screen')}>
        <Switch name="einkFlash" label={t('Flash on page turn')} />
        <Choice name="einkFlashMs" label={t('Flash duration')} options={[[50, '50 ms'], [100, '100 ms'], [200, '200 ms'], [400, '400 ms']]} />
        <Choice name="einkFlashEvery" label={t('Frequency')} options={[[1, t('Every page')], [3, t('Every 3 pages')], [5, t('Every 5 pages')], [10, t('Every 10 pages')]]} />
        <Choice name="einkFlashColor" label={t('Colour')} options={[['black', t('Black')], ['white', t('White')]]} />
      </Card>
    </>
  )
}

function SourcesSection() {
  return (
    <Card title="Sources">
      <Switch name="autoMirror" label={t('Switch mirrors automatically')} hint={t('Tries the other domains of a site when it stops responding.')} />
      <Switch name="hideBroken" label={t('Hide broken sources')} />
      <Switch name="disableNsfw" label={t('Disable adult content')} />
      <Switch name="incognitoNsfw" label={t('Incognito for adult content')} hint={t('No history and no notifications.')} />
    </Card>
  )
}

function Discovery() {
  return (
    <>
      <Card title={t('New chapters')}>
        <Switch name="trackerEnabled" label={t('Check automatically')} hint={t('While the app is open.')} />
        <Choice name="trackerHours" label={t('Frequency')} options={[[1, t('Every hour')], [3, t('Every 3 h')], [6, t('Every 6 h')], [12, t('Every 12 h')], [24, t('Every day')]]} />
        <Switch name="trackerHistory" label={t('Also track history')} hint={t('Tracked categories are chosen in Favourites.')} />
        <Switch name="trackerNotifications" label="Notifications" />
        <Switch name="trackerAutoDownload" label={t('Download new chapters')} />
      </Card>
      <Card title="Suggestions">
        <Switch name="suggestionsEnabled" label={t('Enable suggestions')} />
        <Switch name="suggestionsIncludeDisabled" label={t('Include sources that are not enabled')} />
        <Text name="suggestionsExclude" label={t('Excluded genres')} hint={t('Separated by commas.')} />
      </Card>
    </>
  )
}

function Downloads() {
  const { settings, update } = useSettings()
  const run = useAction()
  return (
    <>
      <Card title={t('Downloads')}>
        <Folder name="downloadDir" label={t('Download folder')} />
        <Choice name="downloadFormat" label="Format" options={[['cbz', t('CBZ archive')], ['folder', t('Image folder')]]} />
        <Switch name="deleteReadDownloads" label={t('Delete read chapters')} />
      </Card>
      <Card title={t('Saving pages')}>
        <Switch name="askSaveDir" label={t('Ask for the location every time')} />
        <Folder name="savePagesDir" label={t('Default folder')} fallback={t('Pictures folder')} />
      </Card>
      <Card title={t('Local library folders')}>
        {settings.localDirs.map((dir) => (
          <Row key={dir} label={dir.split(/[/\\]/).pop() || dir} hint={dir}>
            <Button small variant="danger" onClick={() => update({ localDirs: settings.localDirs.filter((d) => d !== dir) })}>
              {t('Remove')}
            </Button>
          </Row>
        ))}
        <Row label={t('Add a folder')} hint={t('Each archive or subfolder becomes a manga.')}>
          <Button
            small
            icon="plus"
            onClick={() =>
              run(async () => {
                const dir = await call('app.pickDirectory')
                if (dir && !settings.localDirs.includes(dir)) update({ localDirs: [...settings.localDirs, dir] })
              })
            }
          >
            {t('Add')}
          </Button>
        </Row>
      </Card>
    </>
  )
}

function Backups() {
  const { settings, reload } = useSettings()
  const run = useAction()
  const toast = useToast()
  return (
    <>
      <Card title={t('Backup and restore')}>
        <Row label={t('Import a backup')} hint={t('Compatible with backups from the Android app: favourites, categories, history, bookmarks and sources.')}>
          <Button
            variant="primary"
            onClick={() =>
              run(async () => {
                const r = await call('backup.import')
                if (!r) return
                reload()
                toast(
                  t('Imported: {favourites} favourites, {history} readings, {categories} categories, {bookmarks} bookmarks', {
                    favourites: r.favourites,
                    history: r.history,
                    categories: r.categories,
                    bookmarks: r.bookmarks,
                  }) +
                    (r.settings ? t(', settings') : '') +
                    (r.errors.length ? ` · ${t('{n} error(s): {first}', { n: r.errors.length, first: r.errors[0] })}` : ''),
                )
              })
            }
          >
            {t('Import')}
          </Button>
        </Row>
        <Row label={t('Create a backup')}>
          <Button
            onClick={() =>
              run(async () => {
                const file = await call('backup.export')
                if (file) toast(t('Backup created: {file}', { file }))
              })
            }
          >
            {t('Export')}
          </Button>
        </Row>
      </Card>
      <Card title={t('Periodic backups')}>
        <Switch name="periodicBackup" label={t('Enable')} hint={settings.lastBackupAt ? t('Latest: {date}', { date: formatDate(settings.lastBackupAt) }) : t('Also choose a folder.')} />
        <Folder name="periodicBackupDir" label={t('Folder')} fallback={t('No folder chosen')} />
        <Choice name="periodicBackupDays" label={t('Frequency')} options={[[1, t('Every day')], [3, t('Every 3 days')], [7, t('Every week')], [30, t('Every month')]]} />
        <Choice name="periodicBackupKeep" label={t('Keep')} options={[[3, t('3 backups')], [10, t('10 backups')], [30, t('30 backups')], [0, t('All|f')]]} />
      </Card>
    </>
  )
}

function Network() {
  const { settings } = useSettings()
  return (
    <>
      <Card title="Proxy">
        <Choice name="proxyType" label="Type" options={[['none', t('None')], ['http', 'HTTP'], ['socks', 'SOCKS']]} />
        {settings.proxyType !== 'none' && (
          <>
            <Text name="proxyAddress" label={t('Address')} />
            <Text name="proxyPort" label="Port" />
            <Text name="proxyUsername" label={t('Username (optional)')} />
            <Text name="proxyPassword" label={t('Password')} type="password" />
          </>
        )}
      </Card>
      <Card title={t('Connection')}>
        <Choice name="doh" label="DNS over HTTPS" options={[['none', t('Disabled')], ['google', 'Google'], ['cloudflare', 'Cloudflare'], ['adguard', 'AdGuard']]} />
        <Switch name="ignoreSslErrors" label={t('Ignore SSL errors')} hint={t('Dangerous: your connections can be intercepted.')} />
      </Card>
    </>
  )
}

function Privacy() {
  const run = useAction()
  const toast = useToast()
  const info = useQuery(() => call('app.info'), [])
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')

  const confirm = useConfirm()
  const clear = async (target: ClearTarget, question?: string) => {
    if (question && !(await confirm({ title: question, confirm: t('Clear'), danger: true }))) return
    run(async () => {
      await call('data.clear', target)
      info.reload()
    }, t('Cleared'))
  }
  const item = (label: string, target: ClearTarget, hint?: string, question?: string) => (
    <Row label={label} hint={hint}>
      <Button small variant="danger" onClick={() => clear(target, question)}>
        {t('Clear')}
      </Button>
    </Row>
  )

  return (
    <>
      <Card title={t('Protection')}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              if (!(await call('app.setPassword', current, next))) return toast(t('Wrong current password'))
              toast(next ? t('Password saved') : t('Protection removed'))
              setCurrent('')
              setNext('')
              info.reload()
            })
          }}
        >
          <Row label={t('Password on start-up')} hint={t('Leave the new one empty to remove protection. Data is not encrypted.')}>
            {info.data?.hasPassword && <Input type="password" placeholder={t('Current')} value={current} onChange={(e) => setCurrent(e.target.value)} />}
            <Input type="password" placeholder={t('New')} value={next} onChange={(e) => setNext(e.target.value)} />
            <Button type="submit">{t('Confirm|validate')}</Button>
          </Row>
        </form>
        {info.data && info.data.platform !== 'linux' && <Switch name="contentProtection" label={t('Block screenshots')} />}
        <Switch name="statsEnabled" label={t('Reading statistics')} />
      </Card>
      <Card title={t('Clear data')}>
        {item(t('Search history'), 'searchHistory')}
        {item(t('Updates feed'), 'updates')}
        {item(t('Cover cache'), 'covers', info.data && formatBytes(info.data.cacheBytes.covers))}
        {item(t('Page cache'), 'pages', info.data && formatBytes(info.data.cacheBytes.pages))}
        {item('Cookies', 'cookies', t('You will be signed out of the sources.'))}
        {item(t('Built-in browser data'), 'browser')}
        {item(t('Reading history'), 'history', undefined, t('Clear the whole reading history?'))}
        {item(t('Unused entries'), 'database', t('Keeps favourites, history, bookmarks and files.'))}
      </Card>
    </>
  )
}

function Updates() {
  const run = useAction()
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    call('update.state').then(setState, () => {})
  }, [])
  useEvent('update', setState)
  if (!state) return null
  const busy = state.status === 'checking' || state.status === 'downloading'
  const hint = {
    unsupported: navigator.userAgent.includes('Macintosh')
      ? t('Automatic updates are not available on macOS yet: download new versions from GitHub.')
      : t('Updates are only available in the installed app.'),
    idle: t('Checks whether a newer version has been published.'),
    checking: t('Checking…'),
    none: t('You have the latest version.'),
    available: t('Version {version} is available.', { version: state.version ?? '' }),
    downloading: t('Downloading version {version}… {percent} %', { version: state.version ?? '', percent: state.percent ?? 0 }),
    ready: t('Version {version} is ready: it is installed when you quit, or now.', { version: state.version ?? '' }),
    error: t('Could not check for updates: {error}', { error: state.error ?? '' }),
  }[state.status]
  return (
    <>
      <Switch name="autoUpdate" label={t('Update automatically')} hint={t('New versions are downloaded in the background and installed when you quit.')} />
      <Row label={t('Application updates')} hint={hint}>
        {state.status === 'ready' ? (
          <Button small variant="primary" icon="refresh" onClick={() => run(() => call('update.install'))}>
            {t('Restart and update')}
          </Button>
        ) : state.status === 'available' ? (
          <Button small variant="primary" icon="download" onClick={() => run(() => call('update.download'))}>
            {t('Download')}
          </Button>
        ) : (
          <Button small icon="refresh" disabled={busy || state.status === 'unsupported'} onClick={() => run(async () => setState(await call('update.check')))}>
            {t('Check for updates')}
          </Button>
        )}
      </Row>
    </>
  )
}

function About() {
  const run = useAction()
  const info = useQuery(() => call('app.info'), [])
  if (!info.data) return <Spinner />
  return (
    <>
    <SupportCard />
    <Card title={t('About')}>
      <Row label="Bunyomi" hint={`${t('Version')} ${info.data.version} · ${t('Sources')} ${info.data.parsersRevision || t('not started')}`}>
        <span />
      </Row>
      {(
        [
          ['data', t('Configuration and library'), info.data.dataDir],
          ['backups', t('Backups'), info.data.backupDir],
          ['cache', t('Image cache'), info.data.cacheDir],
        ] as const
      ).map(([which, title, dir]) => (
        <Row key={which} label={title} hint={dir}>
          <Button small icon="folder" onClick={() => run(() => call('app.openFolder', which))}>
            {t('Open')}
          </Button>
        </Row>
      ))}
      <Updates />
      <Row label={t('Free software (GPL-3.0)')} hint={t('Inspired by Kotatsu-Redo. The app hosts no content.')}>
        <Button small icon="external" onClick={() => run(() => call('app.openExternal', 'https://github.com/Kotatsu-Redo/Kotatsu-Redo'))}>
          {t('Original project')}
        </Button>
      </Row>
      <Row label={t('Data and credits')} hint={t('Tracking and metadata: AniList, MyAnimeList and MangaBaka. Dictionary: Wiktionary (CC BY-SA). Novel sources: LNReader plugins.')}>
        <Button small icon="external" onClick={() => run(() => call('app.openExternal', 'https://mangabaka.org'))}>
          MangaBaka
        </Button>
      </Row>
    </Card>
    </>
  )
}

export const SUPPORT_URL = 'https://buymeacoffee.com/djantchengamo'

/** Le soutien au projet, mis en avant : une carte à part, aux couleurs de Buy Me a Coffee */
function SupportCard() {
  const run = useAction()
  return (
    <section className="mb-8 flex flex-wrap items-center gap-x-5 gap-y-4 overflow-hidden rounded-3xl bg-gradient-to-br from-amber-300/25 via-amber-200/15 to-transparent p-5 ring-1 ring-amber-400/40">
      <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#ffdd00] text-black shadow-sm">
        <Icon name="coffee" size={24} />
      </div>
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-bold">{t('Enjoying Bunyomi?')}</p>
        <p className="text-sm text-muted">{t('Bunyomi is free and made on free time. A coffee helps it keep going.')}</p>
      </div>
      <button
        type="button"
        onClick={() => run(() => call('app.openExternal', SUPPORT_URL))}
        className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#ffdd00] px-4 font-bold text-black shadow-sm transition hover:brightness-95 active:scale-[0.98]"
      >
        <Icon name="coffee" size={17} />
        Buy me a coffee
      </button>
    </section>
  )
}

function Translation() {
  const run = useAction()
  const { settings, update } = useSettings()
  const confirm = useConfirm()
  const [state, setState] = useState<TranslatorState | null>(null)
  const reload = () => call('translate.state').then(setState, () => {})
  useEffect(() => {
    void reload()
    // La consommation de la minute bouge pendant qu'on lit ailleurs
    const timer = setInterval(reload, 15_000)
    return () => clearInterval(timer)
  }, [])
  if (!state) return <Spinner />
  const ui = getLocale()
  const languages = languageOptions()
  const provider = settings.translateProvider
  return (
    <>
      <p className="mb-5 px-1 text-muted">
        {t('Read a manga that has no translation in your language: an AI reads each page and translates its bubbles using the series, a glossary of its names and the previous pages. Turn it on from the reader, with the button in the top bar or the Y key.')}
      </p>
      <Card title={t('Service')}>
        <div className="flex flex-col gap-4 px-5 py-4">
          <ProviderPicker value={provider} onChange={(translateProvider) => update({ translateProvider })} />
          <p className="text-xs text-muted">
            {PROVIDERS[provider].free
              ? t('Gemini has a free tier: enough for a few chapters a day, then pages wait until the next day.')
              : provider === 'custom'
                ? t('The price depends on the service; Ollama runs on this PC for free, with a model that reads images.')
                : t('{service} is paid per page, at a price that depends on the model. Each page is only paid once: it is kept on this PC.', { service: providerName(provider) })}
          </p>
          <KeyForm provider={provider} state={state} onChange={setState} />
        </div>
      </Card>
      {state.configured && (
        <Card title={t('Usage today')}>
          <div className="px-5 py-4">
            <QuotaView quota={state.quota} />
          </div>
        </Card>
      )}
      <Card title={t('Translation')}>
        <Row label={t('Translate into')} hint={t('Search by name, in your language or in its own.')}>
          <Combobox
            className="w-80"
            label={t('Translate into')}
            value={settings.translateLanguage}
            onChange={(translateLanguage) => update({ translateLanguage })}
            empty={t('No language found')}
            options={[{ value: '', label: t('Language of the app ({language})', { language: languageLabel(ui) }) }, ...languages]}
          />
        </Row>
        <Row
          label={t('Model')}
          hint={
            provider === 'gemini'
              ? t('Flash-Lite answers in about ten seconds a page; Flash places the text more precisely but is slower.')
              : provider === 'anthropic'
                ? t('Haiku is fast and the cheapest; Sonnet translates with more nuance and costs more.')
                : t('Choose a model that reads images. The list comes from the service.')
          }
        >
          <ModelPicker provider={provider} ready={state.configured} />
        </Row>
        <Choice name="translateAhead" label={t('Pages translated in advance')} options={[[0, t('None|f')], [1, '1'], [2, '2'], [4, '4']]} />
      </Card>
      <Card title={t('Saved translations')}>
        <Row
          label={tn(state.saved.pages, '{n} page translated', '{n} pages translated')}
          hint={`${tn(state.saved.manga, 'In {n} manga', 'In {n} manga|plural')} · ${formatBytes(state.saved.bytes)} · ${t('Kept on this PC: they show up again without a connection and use no quota.')}`}
        >
          <Button
            small
            variant="ghost"
            icon="trash"
            disabled={!state.saved.pages}
            onClick={async () => {
              if (!(await confirm({ title: t('Delete every saved translation?'), message: t('The pages will be translated again, and use your quota, the next time you read them. Glossaries are kept.'), confirm: t('Delete'), danger: true }))) return
              run(async () => {
                await call('translate.forget', null)
                await reload()
              }, t('Translations deleted'))
            }}
          >
            {t('Delete all')}
          </Button>
        </Row>
      </Card>
    </>
  )
}

function Tracking() {
  const accounts = useQuery(() => call('tracking.accounts'), [])
  if (!accounts.data) return <Spinner />
  return (
    <>
      <p className="mb-5 px-1 text-muted">
        {t('Link your manga to AniList, MyAnimeList or MangaBaka: each finished chapter is reported to your account.')}
        {accounts.data.some((a) => a.service === 'mal' && !a.builtIn && !a.user) && ` ${t('MyAnimeList asks you to create your own free identifier, once.')}`}
      </p>
      {accounts.data.map((account) => (
        <AccountCard key={account.service} account={account} reload={accounts.reload} />
      ))}
    </>
  )
}

const SECTIONS = {
  appearance: ['Appearance', 'palette', Appearance],
  reader: ['Reader', 'book', ReaderSection],
  tracking: ['Tracking', 'sync', Tracking],
  translation: ['Translation', 'translate', Translation],
  sources: ['Sources', 'compass', SourcesSection],
  discovery: ['Updates', 'bell', Discovery],
  downloads: ['Storage', 'folder', Downloads],
  backups: ['Backups', 'download', Backups],
  network: ['Network', 'link', Network],
  privacy: ['Privacy', 'lock', Privacy],
  about: ['About', 'info', About],
} as const satisfies Record<string, readonly [string, IconName, () => ReactNode]>

type SectionKey = keyof typeof SECTIONS

export default function SettingsPage() {
  const wanted = useSearchParams().get('section')
  const [section, setSection] = useState<SectionKey>(wanted && wanted in SECTIONS ? (wanted as SectionKey) : 'appearance')
  const Section = SECTIONS[section][2]
  const keys = Object.keys(SECTIONS) as SectionKey[]
  return (
    <Page title={t('Settings')}>
      <div className="mx-auto flex max-w-5xl flex-col gap-8 md:flex-row">
        {/* Sur une fenêtre étroite, la liste des rubriques devient une liste déroulante */}
        <Select
          className="w-full md:hidden"
          label={t('Section')}
          value={section}
          onChange={setSection}
          options={keys.map((key) => ({ value: key, label: tx(SECTIONS[key][0]), icon: SECTIONS[key][1] }))}
        />
        <nav className="sticky top-24 hidden w-52 shrink-0 flex-col gap-0.5 self-start md:flex">
          {keys.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              className={`flex h-10 items-center gap-3 rounded-xl px-3 text-left font-semibold transition ${
                section === key ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-soft hover:text-ink'
              }`}
            >
              <Icon name={SECTIONS[key][1]} size={17} />
              {tx(SECTIONS[key][0])}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void call('app.openExternal', SUPPORT_URL).catch(() => {})}
            className="mt-3 flex h-10 items-center gap-3 rounded-xl border border-amber-400/40 bg-amber-300/15 px-3 text-left font-semibold text-amber-700 transition hover:bg-amber-300/30 dark:text-amber-300"
          >
            <Icon name="coffee" size={17} />
            {t('Support the project')}
          </button>
        </nav>
        <div key={section} className="animate-rise min-w-0 flex-1">
          <Section />
        </div>
      </div>
    </Page>
  )
}
