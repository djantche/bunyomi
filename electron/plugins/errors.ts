// Les erreurs que les plugins lèvent et que l'application sait expliquer. Repris de LNReader (licence MIT).
export enum PluginError {
  Captcha = 'Captcha error, please open in webview',
  Cloudflare = 'Cloudflare is blocking requests. Try again later.',
  RateLimited = 'Too many requests (429). Please try again later.',
  NotFound = 'Content not found (404), it may have been removed from this source.',
  NovelNotFound = 'Novel not found (404), it may have been removed from this source.',
  ChapterNotFound = 'Chapter not found (404), it may have been removed from this source.',
  AuthRequired = 'Authentication required. Please log in via WebView.',
  EmptyContent = 'No readable content was found.',
  InvalidResponse = 'Invalid response from source.',
  NetworkError = 'Could not reach site, please try to open in webview.',
}

type Code = `${PluginError}`

export type PluginErrorInstance = Error & { code: Code; status?: number; url?: string }

const CODES: readonly string[] = Object.values(PluginError)

const STATUS_TO_CODE: Record<number, Code> = {
  401: PluginError.AuthRequired,
  403: PluginError.Cloudflare,
  404: PluginError.NotFound,
  429: PluginError.RateLimited,
  503: PluginError.Cloudflare,
}

const CHALLENGE_TITLES = [
  'bot verification',
  'you are being redirected...',
  'un instant...',
  'one moment...',
  'just a moment...',
  'redirecting...',
  'attention required! | cloudflare',
]

function hostBase(url: string): string {
  const host = (url.match(/^https?:\/\/([^/?#]+)/i)?.[1] ?? '').toLowerCase().replace(/^www\./, '')
  const parts = host.split('.')
  if (parts.length > 1) parts.pop()
  return parts.join('.')
}

export function createPluginError(code: Code, options?: { status?: number; message?: string; url?: string }): PluginErrorInstance {
  const error = new Error(options?.message || code) as PluginErrorInstance
  error.name = 'PluginError'
  error.code = code
  if (options?.status !== undefined) error.status = options.status
  if (options?.url) error.url = options.url
  return error
}

export function httpError(status: number, message?: string, url?: string): PluginErrorInstance {
  const code = STATUS_TO_CODE[status] ?? PluginError.NetworkError
  const fallback = code === PluginError.NetworkError && status ? `Could not reach site (${status}), please try to open in webview.` : code
  return createPluginError(code, { status, message: message || fallback, url })
}

export function checkResponse(
  response: Response,
  options?: { search?: boolean; notFoundCode?: Code; message?: string },
): Response {
  if (response.ok || (options?.search && response.status === 404)) return response
  if (response.status === 404 && options?.notFoundCode) {
    throw createPluginError(options.notFoundCode, { status: response.status, message: options.message, url: response.url || undefined })
  }
  throw httpError(response.status, options?.message, response.url || undefined)
}

/** La page est-elle une vérification (Cloudflare…) plutôt que le contenu demandé ? */
export function isChallengeHtml(html: string, requestUrl?: string, responseUrl?: string): boolean {
  if (requestUrl && responseUrl) {
    const asked = hostBase(requestUrl)
    const got = hostBase(responseUrl)
    if (asked && got && asked !== got) return true
  }
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1].trim().toLowerCase() ?? ''
  if (!title) return false
  return CHALLENGE_TITLES.includes(title) || /\bcloudflare\b/i.test(title)
}

export function assertNoChallenge(html: string, requestUrl?: string, responseUrl?: string, message?: string): void {
  if (isChallengeHtml(html, requestUrl, responseUrl)) {
    throw createPluginError(PluginError.Captcha, { status: 403, message, url: responseUrl || requestUrl })
  }
}

export function isPluginError(error: unknown): error is PluginErrorInstance {
  return error instanceof Error && typeof (error as { code?: unknown }).code === 'string' && CODES.includes((error as unknown as { code: string }).code)
}
