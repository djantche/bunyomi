'use client'

// Suivi de lecture AniList, MyAnimeList et MangaBaka : comptes (réglages) et lien d'un manga (fiche).
import { useEffect, useState } from 'react'
import type { TrackerAccount, TrackerEntry, TrackerLink, TrackerResult, TrackerService, TrackerStatus } from '../../shared/types'
import { call, toAppError, useQuery } from '@/lib/api'
import { localize, remoteSrc } from '@/lib/format'
import { Icon } from './icons'
import { useAction } from './shell'
import { Button, IconButton, Input, Modal, Select, Spinner, Tabs, useConfirm } from './ui'
import { t, tn, tx } from '../../shared/i18n'

export const TRACKERS: Record<TrackerService, { name: string; register: string; steps: string }> = {
  anilist: {
    name: 'AniList',
    register: 'https://anilist.co/settings/developer',
    steps: 'Create a client (“Create New Client”), give it a name and paste the redirect address into “Redirect URL”.',
  },
  mal: {
    name: 'MyAnimeList',
    register: 'https://myanimelist.net/apiconfig',
    steps: 'Create an identifier (“Create ID”), choose the type “other” and paste the redirect address into “App Redirect URL”.',
  },
  // Un jeton personnel suffit : l'application OAuth n'est utile que si l'identifiant est fourni avec l'application
  mangabaka: { name: 'MangaBaka', register: 'https://mangabaka.org/developers/guides/authenticate-with-a-token', steps: '' },
}

const STATUSES: { value: TrackerStatus; label: string }[] = [
  { value: 'reading', label: 'Reading' },
  { value: 'planned', label: 'Plan to read' },
  { value: 'completed', label: 'Completed' },
  { value: 'paused', label: 'Paused' },
  { value: 'dropped', label: 'Abandoned' },
  { value: 'rereading', label: 'Rereading' },
]

export function AccountCard({ account, reload }: { account: TrackerAccount; reload: () => void }) {
  const run = useAction()
  const confirm = useConfirm()
  const [clientId, setClientId] = useState(account.clientId)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const info = TRACKERS[account.service]

  const login = (secret = clientId) =>
    run(async () => {
      setBusy(true)
      try {
        await call('tracking.login', account.service, secret)
      } finally {
        setBusy(false)
        reload()
      }
    }, t('{service} account connected', { service: info.name }))

  return (
    <section className="mb-6 rounded-3xl bg-soft/60 p-5 ring-1 ring-line">
      <h2 className="text-base font-extrabold">{info.name}</h2>
      {account.user ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {account.user.avatar && <img src={remoteSrc(account.user.avatar)} alt="" className="size-10 rounded-full object-cover" />}
          <p className="min-w-0 flex-1 font-semibold">{t('Signed in as {name}', { name: account.user.name })}</p>
          <Button
            variant="ghost"
            onClick={async () => {
              if (await confirm({ title: t('Disconnect {service}?', { service: info.name }), message: t('The links between your manga and this account will be forgotten. Your online list does not change.'), confirm: t('Disconnect'), danger: true }))
                run(async () => {
                  await call('tracking.logout', account.service)
                  reload()
                })
            }}
          >
            {t('Disconnect')}
          </Button>
        </div>
      ) : (
        <>
          {account.builtIn && (
            <Button variant="primary" className="mt-3" disabled={busy} onClick={() => login()}>
              {busy ? t('Signing in…') : t('Sign in')}
            </Button>
          )}
          {account.personalToken && (
            <>
              <p className="mt-3 text-xs text-muted">
                {account.builtIn ? t('Or use a personal access token.') : t('Create a personal access token in the developer settings of your account, then paste it here.')}
              </p>
              <form
                className="mt-2 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (token.trim() && !busy) login(token.trim())
                }}
              >
                <Button small icon="external" onClick={() => run(() => call('app.openExternal', info.register))}>
                  {t('Open the instructions')}
                </Button>
                <Input type="password" className="min-w-52 flex-1" placeholder={t('Personal access token (mb-…)')} value={token} onChange={(e) => setToken(e.target.value)} />
                <Button type="submit" variant={account.builtIn ? 'soft' : 'primary'} disabled={!token.trim() || busy}>
                  {busy ? t('Signing in…') : t('Sign in')}
                </Button>
              </form>
            </>
          )}
          {!account.builtIn && !account.personalToken && (
            <>
              <p className="mt-1 text-xs text-muted">{tx(info.steps)}{' '}{t('Then copy the client identifier (“Client ID”) here.')}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button small icon="external" onClick={() => run(() => call('app.openExternal', info.register))}>
                  {t('Open the creation page')}
                </Button>
                <Button small icon="link" onClick={() => run(() => call('app.copy', account.redirectUri), t('Address copied'))}>
                  {t('Copy the redirect address')}
                </Button>
                <code className="selectable text-xs break-all text-muted">{account.redirectUri}</code>
              </div>
              <form
                className="mt-3 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (clientId.trim() && !busy) login()
                }}
              >
                <Input className="min-w-52 flex-1" placeholder={t('Client ID')} value={clientId} onChange={(e) => setClientId(e.target.value)} />
                <Button type="submit" variant="primary" disabled={!clientId.trim() || busy}>
                  {busy ? t('Signing in…') : t('Sign in')}
                </Button>
              </form>
            </>
          )}
        </>
      )}
    </section>
  )
}

function Stepper({ label, value, total, onChange }: { label: string; value: number; total: number; onChange: (value: number) => void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = (next: number) => {
    const clean = Math.max(0, total > 0 ? Math.min(total, next) : next)
    setText(String(clean))
    if (clean !== value) onChange(clean)
  }
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-muted">
        {label}
        {total > 0 && ` · ${t('{total} in total', { total })}`}
      </p>
      <div className="flex items-center gap-1">
        <IconButton icon="minus" label={t('{label}: one less', { label })} className="bg-soft" onClick={() => commit(value - 1)} />
        <Input
          aria-label={label}
          inputMode="numeric"
          className="!h-9 w-20 text-center"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
          onBlur={() => commit(Number(text))}
          onKeyDown={(e) => e.key === 'Enter' && commit(Number(text))}
        />
        <IconButton icon="plus" label={t('{label}: one more', { label })} className="bg-soft" onClick={() => commit(value + 1)} />
      </div>
    </div>
  )
}

function Linked({ mangaId, link, reload }: { mangaId: string; link: TrackerLink; reload: () => void }) {
  const run = useAction()
  const update = (patch: Partial<TrackerEntry>) =>
    run(async () => {
      await call('tracking.update', mangaId, link.service, patch)
      reload()
    })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-4">
        {link.cover && <img src={remoteSrc(link.cover)} alt="" className="h-28 w-20 shrink-0 rounded-xl bg-soft object-cover" />}
        <div className="min-w-0 flex-1">
          <p className="selectable line-clamp-2 font-bold">{link.title}</p>
          <p className="text-xs text-muted">{[link.year, TRACKERS[link.service].name].filter(Boolean).join(' · ')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button small icon="external" onClick={() => run(() => call('app.openExternal', link.url))}>
              {t('View entry')}
            </Button>
            <Button
              small
              variant="ghost"
              onClick={() =>
                run(async () => {
                  await call('tracking.unlink', mangaId, link.service)
                  reload()
                })
              }
            >
              {t('Unlink')}
            </Button>
          </div>
        </div>
      </div>
      {link.error && <p className="selectable rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-600">{link.error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-semibold text-muted">{t('Status')}</p>
          <Select
            className="w-full"
            label={t('Status')}
            placeholder={t('Not in your list')}
            value={link.status as TrackerStatus}
            onChange={(status) => update({ status })}
            options={localize(STATUSES)}
          />
        </div>
        <div>
          <p className="mb-1 text-xs font-semibold text-muted">{t('Your score')}</p>
          <Select
            className="w-full"
            label={t('Rating')}
            value={Math.round(link.score)}
            onChange={(score) => update({ score })}
            options={[{ value: 0, label: t('No score') }, ...Array.from({ length: 10 }, (_, i) => ({ value: i + 1, label: `${i + 1} / 10` }))]}
          />
        </div>
        <Stepper label={t('Chapters read')} value={link.progress} total={link.chapters} onChange={(progress) => update({ progress })} />
        <Stepper label={t('Volumes read')} value={link.volumes} total={link.totalVolumes} onChange={(volumes) => update({ volumes })} />
      </div>
    </div>
  )
}

function Search({ mangaId, service, title, reload }: { mangaId: string; service: TrackerService; title: string; reload: () => void }) {
  const run = useAction()
  const [text, setText] = useState(title)
  const [results, setResults] = useState<TrackerResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const search = async (value: string) => {
    setResults(null)
    setError(null)
    try {
      setResults(await call('tracking.search', service, value))
    } catch (e) {
      setError(toAppError(e).message)
      setResults([])
    }
  }
  useEffect(() => {
    search(title)
  }, [service, title])

  return (
    <>
      <form
        className="mb-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          search(text)
        }}
      >
        <Input className="min-w-0 flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Title to search')} />
        <Button type="submit" icon="search">
          {t('Search|button')}
        </Button>
      </form>
      {error && <p className="selectable text-sm font-semibold text-red-500">{error}</p>}
      {!results ? (
        <Spinner />
      ) : (
        <ul className="flex min-h-40 flex-col gap-1">
          {!results.length && !error && <p className="py-8 text-center text-muted">{t('No results: try the original or English title.')}</p>}
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 rounded-2xl p-2 text-left hover:bg-soft"
                onClick={() =>
                  run(async () => {
                    await call('tracking.link', mangaId, service, r.id)
                    reload()
                  }, t('Manga linked'))
                }
              >
                {r.cover ? <img src={remoteSrc(r.cover)} alt="" loading="lazy" className="h-16 w-11 shrink-0 rounded-lg object-cover" /> : <span className="h-16 w-11 shrink-0 rounded-lg bg-soft" />}
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-semibold">{r.title}</span>
                  <span className="block text-xs text-muted">
                    {[r.year, r.volumes && t('{n} volumes', { n: r.volumes }), r.chapters && tn(r.chapters, '{n} chapter', '{n} chapters')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <Icon name="link" size={16} className="text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function TrackingDialog({ mangaId, title, onClose, onSettings }: { mangaId: string; title: string; onClose: () => void; onSettings: () => void }) {
  const accounts = useQuery(() => call('tracking.accounts'), [])
  const links = useQuery(() => call('tracking.links', mangaId), [mangaId])
  const [chosen, setChosen] = useState<TrackerService | null>(null)
  const connected = accounts.data?.filter((a) => a.user) ?? []
  const service = chosen ?? connected[0]?.service
  const link = links.data?.find((l) => l.service === service)

  return (
    <Modal title={t('Reading tracking')} onClose={onClose}>
      {!accounts.data || !links.data ? (
        <Spinner />
      ) : !service ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-muted">{t('Connect your AniList, MyAnimeList or MangaBaka account to track this manga: finished chapters will be reported automatically.')}</p>
          <Button variant="primary" onClick={onSettings}>
            {t('Connect an account')}
          </Button>
        </div>
      ) : (
        <>
          {connected.length > 1 && (
            <div className="mb-4">
              <Tabs value={service} onChange={setChosen} options={connected.map((a) => ({ value: a.service, label: TRACKERS[a.service].name }))} />
            </div>
          )}
          {link ? <Linked mangaId={mangaId} link={link} reload={links.reload} /> : <Search key={service} mangaId={mangaId} service={service} title={title} reload={links.reload} />}
        </>
      )}
    </Modal>
  )
}
