'use client'

// Ce qui entoure la traduction des pages : le service choisi (Gemini, Claude, OpenAI ou un service compatible),
// sa clé, son modèle et sa consommation, et le glossaire d'une série.
import { useEffect, useState } from 'react'
import type { GlossaryEntry, ModelOption, TranslateProvider, TranslatorQuota, TranslatorState } from '../../shared/types'
import { call, toAppError } from '@/lib/api'
import { Icon } from './icons'
import { useAction, useSettings } from './shell'
import { Button, Combobox, Input, Modal, Segmented } from './ui'
import { getLocale, t, tn } from '../../shared/i18n'

/** Ce que l'interface dit de chaque service */
export const PROVIDERS: Record<TranslateProvider, {
  name: string
  /** Gratuit, ou payé à l'usage */
  free: boolean
  keyPage?: string
  usagePage?: string
  /** Nom du site des clés */
  site?: string
  placeholder?: string
}> = {
  gemini: { name: 'Gemini', free: true, keyPage: 'https://aistudio.google.com/app/apikey', usagePage: 'https://aistudio.google.com/usage', site: 'Google AI Studio' },
  anthropic: {
    name: 'Claude',
    free: false,
    keyPage: 'https://console.anthropic.com/settings/keys',
    usagePage: 'https://console.anthropic.com/settings/usage',
    site: 'Claude Console',
    placeholder: 'sk-ant-…',
  },
  openai: { name: 'OpenAI', free: false, keyPage: 'https://platform.openai.com/api-keys', usagePage: 'https://platform.openai.com/usage', site: 'OpenAI Platform', placeholder: 'sk-…' },
  custom: { name: 'Other', free: false },
}

export const PROVIDER_ORDER: TranslateProvider[] = ['gemini', 'anthropic', 'openai', 'custom']

export const providerName = (provider: TranslateProvider) => (provider === 'custom' ? t('Other service') : PROVIDERS[provider].name)

/** Langues proposées pour les traductions : celles que les modèles écrivent bien */
export const TARGET_LANGUAGES = [
  'af', 'ar', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'eo', 'es', 'et', 'eu', 'fa', 'fi',
  'fil', 'fr', 'ga', 'gl', 'gu', 'ha', 'he', 'hi', 'hr', 'hu', 'hy', 'id', 'is', 'it', 'ja', 'ka', 'kk', 'km', 'kn', 'ko',
  'lo', 'lt', 'lv', 'mk', 'ml', 'mn', 'mr', 'ms', 'my', 'ne', 'nl', 'no', 'pa', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'si',
  'sk', 'sl', 'sq', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'wo', 'yo', 'zh-Hans', 'zh-Hant', 'zu',
]

const capitalize = (name: string) => name.charAt(0).toLocaleUpperCase() + name.slice(1)

/** Nom d'une langue, dans la langue de l'interface (ou dans la sienne avec [inItself]) */
export const languageLabel = (code: string, inItself = false) => {
  try {
    return capitalize(new Intl.DisplayNames([inItself ? code : getLocale()], { type: 'language' }).of(code) ?? code)
  } catch {
    return code
  }
}

/** Les langues pour une liste avec recherche : triées par nom, avec leur nom d'origine en indication */
export function languageOptions(): { value: string; label: string; hint?: string }[] {
  return TARGET_LANGUAGES.map((code) => {
    const label = languageLabel(code)
    const own = languageLabel(code, true)
    return { value: code, label, hint: own !== label ? own : undefined }
  }).sort((a, b) => a.label.localeCompare(b.label, getLocale()))
}

const open = (url: string) => void call('app.openExternal', url).catch(() => {})

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <button type="button" className="font-semibold text-accent hover:underline" onClick={() => open(href)}>
      {children}
    </button>
  )
}

/** Le choix du service : Gemini gratuit, Claude et OpenAI payés à l'usage, ou tout service compatible avec OpenAI */
export function ProviderPicker({ value, onChange }: { value: TranslateProvider; onChange: (provider: TranslateProvider) => void }) {
  return (
    <Segmented
      label={t('Service')}
      value={value}
      onChange={onChange}
      options={PROVIDER_ORDER.map((id) => ({ value: id, label: providerName(id) }))}
    />
  )
}

/** Comment obtenir une clé, service par service */
function Steps({ provider }: { provider: TranslateProvider }) {
  const info = PROVIDERS[provider]
  if (provider === 'custom') {
    return (
      <p className="text-sm text-muted">
        {t('Any service that speaks the OpenAI API and reads images: OpenRouter (https://openrouter.ai/api/v1), Mistral (https://api.mistral.ai/v1), Groq, or Ollama on this PC (http://localhost:11434/v1, no key needed).')}
      </p>
    )
  }
  return (
    <ol className="flex flex-col gap-1.5 text-sm text-muted">
      <li>
        1. <Link href={info.keyPage!}>{t('Open {site}', { site: info.site! })}</Link> {t('and sign in.')}
      </li>
      <li>2. {t('Create an API key, then copy it.')}</li>
      <li>
        3.{' '}
        {provider === 'gemini'
          ? t('Paste it here. Without billing turned on, it stays free: past the quota, pages wait until the next day.')
          : provider === 'anthropic'
            ? t('Paste it here, and add credit under Billing: Claude is paid per page translated. A Claude.ai subscription (Pro, Max) does not include the API.')
            : t('Paste it here, and add credit under Billing: OpenAI is paid per page translated. A ChatGPT subscription (Plus, Pro) does not include the API.')}
      </li>
    </ol>
  )
}

/** L'adresse d'un service compatible ; enregistrée en quittant le champ */
function BaseUrl({ onSaved }: { onSaved: () => void }) {
  const { settings, update } = useSettings()
  return (
    <Input
      aria-label={t('Address of the service')}
      placeholder="https://openrouter.ai/api/v1"
      spellCheck={false}
      className="font-mono"
      defaultValue={settings.translateBaseUrl}
      onBlur={async (e) => {
        const value = e.target.value.trim().replace(/\/+$/, '')
        if (value === settings.translateBaseUrl) return
        await update({ translateBaseUrl: value })
        onSaved()
      }}
    />
  )
}

/** Saisie de la clé d'un service : vérifiée par le service avant d'être gardée, chiffrée, sur ce PC. */
export function KeyForm({ provider, state, onChange, autoFocus }: {
  provider: TranslateProvider
  state: TranslatorState
  onChange: (state: TranslatorState) => void
  autoFocus?: boolean
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useAction()
  const key = state.keys[provider]
  const info = PROVIDERS[provider]

  useEffect(() => {
    setValue('')
    setError(null)
  }, [provider])

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      onChange(await call('translate.setKey', provider, value))
      setValue('')
    } catch (e) {
      setError(toAppError(e).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Steps provider={provider} />
      {key.fromEnv && (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-600 dark:text-amber-400">
          {t('Development: the key comes from the .env file. A key saved here takes its place.')}
        </p>
      )}
      {key.hint && (
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Icon name="check" size={16} className="text-emerald-500" />
          {t('Key saved ({hint})', { hint: key.hint })}
        </p>
      )}
      {provider === 'custom' && <BaseUrl onSaved={() => void call('translate.state').then(onChange, () => {})} />}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (value.trim()) void save()
        }}
      >
        <Input
          autoFocus={autoFocus}
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="flex-1 font-mono"
          placeholder={key.hint ? t('Saved key {hint}', { hint: key.hint }) : provider === 'custom' ? t('Key (if the service asks for one)') : (info.placeholder ?? t('Paste your key here'))}
          aria-label={t('API key')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={busy || !value.trim()}>
          {busy ? t('Checking…') : t('Save')}
        </Button>
        {key.hint && (
          <Button variant="ghost" icon="trash" onClick={() => run(async () => onChange(await call('translate.setKey', provider, null)), t('Key removed'))}>
            {t('Remove')}
          </Button>
        )}
      </form>
      {error && <p className="text-sm font-semibold text-red-500">{error}</p>}
      <p className="flex items-start gap-2 text-xs text-muted">
        <Icon name="lock" size={14} className="mt-0.5 shrink-0" />
        {provider === 'gemini'
          ? t('The key is encrypted on this PC and only sent to Google. Translated pages are sent to Google too: on the free tier, Google may use them to improve its models.')
          : t('The key is encrypted on this PC and only sent to {service}, along with the pages to translate.', { service: provider === 'custom' ? t('this service') : info.name })}
      </p>
    </div>
  )
}

/** Le modèle du service : la liste vient du service lui-même, pour ne jamais proposer un nom périmé */
export function ModelPicker({ provider, ready }: { provider: TranslateProvider; ready: boolean }) {
  const { settings, update } = useSettings()
  const [models, setModels] = useState<ModelOption[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const current = settings.translateModels[provider] ?? ''

  useEffect(() => {
    if (!ready) return setModels(null)
    let alive = true
    setModels(null)
    setError(null)
    call('translate.models', provider).then(
      (list) => alive && setModels(list),
      (e) => alive && (setModels([]), setError(toAppError(e).message)),
    )
    return () => {
      alive = false
    }
  }, [provider, ready, settings.translateBaseUrl])

  const options = (models ?? []).map((m) => ({ value: m.id, label: m.label, hint: m.label !== m.id ? m.id : undefined }))
  // Un modèle choisi à la main (ou plus listé) reste visible
  if (current && !options.some((o) => o.value === current)) options.unshift({ value: current, label: current, hint: undefined })

  return (
    <div className="flex flex-col items-end gap-1">
      <Combobox
        free
        className="w-80"
        label={t('Model')}
        value={current}
        placeholder={models === null && ready ? t('Loading…') : t('Model name')}
        empty={t('Press Enter to use this name')}
        options={options}
        onChange={(model) => update({ translateModels: { ...settings.translateModels, [provider]: model } })}
      />
      {error && <p className="max-w-80 text-right text-xs text-red-500">{error}</p>}
    </div>
  )
}

function Meter({ label, used, limit, hint, remaining }: { label: string; used: number; limit: number | null; hint?: string; remaining?: number | null }) {
  const part = limit ? Math.min(1, used / limit) : 0
  const left = remaining ?? (limit !== null ? Math.max(0, limit - used) : null)
  return (
    <div className="min-w-0 flex-1 basis-48">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-xs font-bold text-muted">{label}</span>
        <span className="text-sm font-bold tabular-nums">
          {used}
          {limit ? <span className="text-muted"> / {limit}</span> : null}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-ink/10">
        <div
          className={`h-full rounded-full transition-[width] ${part > 0.9 ? 'bg-red-500' : part > 0.7 ? 'bg-amber-500' : 'bg-accent'}`}
          style={{ width: limit ? `${part * 100}%` : used ? '100%' : '0%', opacity: limit ? 1 : 0.25 }}
        />
      </div>
      <p className="mt-1 text-xs text-muted">{left !== null ? tn(left, '{n} left', '{n} left|plural') : hint}</p>
    </div>
  )
}

const compact = (n: number) => new Intl.NumberFormat(getLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(n)
const clock = (time: number) => new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' }).format(time)

/**
 * La consommation : comptée par l'application, et complétée par ce que le service dit de lui-même. Claude et OpenAI
 * renvoient leurs limites et le restant avec chaque réponse ; Google n'annonce ses plafonds qu'une fois atteints.
 */
export function QuotaView({ quota }: { quota: TranslatorQuota }) {
  const info = PROVIDERS[quota.provider]
  const name = providerName(quota.provider)
  const live = quota.live
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-6">
        <Meter
          label={t('Pages translated today')}
          used={quota.requestsToday}
          limit={quota.perDay}
          hint={quota.provider === 'gemini' ? t('Limit not announced by Google yet') : t('Paid per page: no daily limit')}
        />
        {live ? (
          <>
            <Meter
              label={t('Requests per minute')}
              used={live.requestsLimit !== null && live.requestsRemaining !== null ? live.requestsLimit - live.requestsRemaining : quota.requestsLastMinute}
              limit={live.requestsLimit}
              remaining={live.requestsRemaining}
            />
            {live.tokensLimit !== null && live.tokensRemaining !== null && (
              <Meter label={t('Tokens per minute')} used={live.tokensLimit - live.tokensRemaining} limit={live.tokensLimit} remaining={live.tokensRemaining} />
            )}
          </>
        ) : (
          <Meter
            label={t('In the last minute')}
            used={quota.requestsLastMinute}
            limit={quota.perMinute}
            hint={quota.provider === 'gemini' ? t('Limit not announced by Google yet') : t('Shown after the first page')}
          />
        )}
      </div>
      <p className="text-xs text-muted">
        {[
          t('{input} tokens sent, {output} received today', { input: compact(quota.inputTokensToday), output: compact(quota.outputTokensToday) }),
          quota.failedToday ? tn(quota.failedToday, '{n} failed request', '{n} failed requests') : null,
          t('Back to zero at {time}', { time: clock(quota.resetsAt) }),
          live ? t('Limits sent by {service} at {time}', { service: name, time: clock(live.at) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="text-xs text-muted">
        {quota.provider === 'gemini'
          ? t('Google gives no way to read the quota: the app counts its own requests from this PC, and learns the limits the first time Google reports them.')
          : quota.provider === 'custom'
            ? t('The app counts its own requests from this PC; the remaining quota shows if the service sends it.')
            : t('The app counts its own requests from this PC; the per-minute limits come from {service} with each answer. The money spent is on its website.', { service: name })}{' '}
        {info.usagePage && <Link href={info.usagePage}>{t('See the exact usage on {site}', { site: info.site! })}</Link>}
      </p>
    </div>
  )
}

/** Fenêtre d'accueil du lecteur quand le service choisi n'est pas prêt */
/** [text] : pour traduire du texte (romans) plutôt que des pages */
export function KeyDialog({ onClose, onReady, text }: { onClose: () => void; onReady: () => void; text?: boolean }) {
  const { settings, update } = useSettings()
  const [state, setState] = useState<TranslatorState | null>(null)
  const provider = settings.translateProvider
  useEffect(() => {
    call('translate.state').then(setState, () => {})
  }, [provider, settings.translateBaseUrl])
  return (
    <Modal title={text ? t('Translate the text with AI') : t('Translate pages with AI')} onClose={onClose} wide>
      <p className="mb-4 text-sm">
        {text
          ? t('An AI translates the chapter paragraph by paragraph, knowing the series, its names and what comes before, with your own key. Each paragraph is translated once and kept on this PC, readable offline. Gemini has a free tier; Claude and OpenAI are paid per use.')
          : t('An AI reads each page and translates its bubbles, with your own key. Each page is translated once and kept on this PC, readable offline. Gemini has a free tier; Claude and OpenAI are paid per page.')}
      </p>
      <div className="mb-4">
        <ProviderPicker value={provider} onChange={(translateProvider) => update({ translateProvider })} />
      </div>
      {state && (
        <>
          <KeyForm
            autoFocus
            provider={provider}
            state={state}
            onChange={(next) => {
              setState(next)
              if (next.keys[provider].configured && provider !== 'custom') onReady()
            }}
          />
          {provider === 'custom' && state.keys.custom.configured && (
            <Button variant="primary" className="mt-4" onClick={onReady}>
              {t('Translate')}
            </Button>
          )}
        </>
      )}
    </Modal>
  )
}

/** Les noms et termes d'une série, tels que la traduction les emploie ; corrigés ici, ils valent pour les pages suivantes. */
export function GlossaryDialog({ mangaId, onClose }: { mangaId: string; onClose: () => void }) {
  const run = useAction()
  const [entries, setEntries] = useState<GlossaryEntry[] | null>(null)
  useEffect(() => {
    call('translate.glossary', mangaId).then(setEntries, () => setEntries([]))
  }, [mangaId])

  const edit = (i: number, patch: Partial<GlossaryEntry>) => setEntries((list) => list!.map((e, j) => (j === i ? { ...e, ...patch } : e)))

  return (
    <Modal
      title={t('Glossary')}
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!entries}
            onClick={() =>
              run(async () => {
                await call('translate.setGlossary', mangaId, entries!)
                onClose()
              }, t('Glossary saved'))
            }
          >
            {t('Save')}
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">
        {t('Names and terms met while translating, with the form used. Fix one here and the next pages will follow it; pages already translated keep theirs until you translate them again.')}
      </p>
      {entries && !entries.length && <p className="py-6 text-center text-sm text-muted">{t('Empty for now: it fills up as pages are translated.')}</p>}
      <div className="flex flex-col gap-2">
        {entries?.map((entry, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input className="min-w-0 flex-1" value={entry.term} aria-label={t('Original')} onChange={(e) => edit(i, { term: e.target.value })} />
            <Icon name="arrowRight" size={16} className="shrink-0 text-muted" />
            <Input className="min-w-0 flex-1" value={entry.translation} aria-label={t('Translation')} onChange={(e) => edit(i, { translation: e.target.value })} />
            <Button small variant="ghost" icon="trash" aria-label={t('Remove')} onClick={() => setEntries((list) => list!.filter((_, j) => j !== i))} />
          </div>
        ))}
      </div>
      {entries && (
        <Button small icon="plus" className="mt-3" onClick={() => setEntries((list) => [...list!, { term: '', translation: '' }])}>
          {t('Add a term')}
        </Button>
      )}
    </Modal>
  )
}
