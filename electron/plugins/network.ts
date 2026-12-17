// Le réseau des plugins : la session des sources (cookies, proxy), avec les redirections suivies à la main.
// `session.fetch` ne dit pas où l'on a fini (`response.url` est vide), or des plugins en ont besoin : J-Garden retrouve
// ainsi l'adresse réelle d'un chapitre dont le lien a changé.
import { net, type Session } from 'electron'
import type { NetworkReply, NetworkRequest } from './manager'

const MAX_REDIRECTS = 10
const MAX_BYTES = 40 * 1024 * 1024
const TIMEOUT = 60_000

export function sessionFetch(ses: Session, request: NetworkRequest): Promise<NetworkReply> {
  return new Promise((resolve, reject) => {
    if (!/^https?:\/\//i.test(request.url)) return reject(new Error('Address not allowed'))
    let url = request.url
    let hops = 0
    const call = net.request({ method: request.method, url, session: ses, useSessionCookies: true, redirect: 'manual' })
    for (const [name, value] of Object.entries(request.headers)) {
      try {
        call.setHeader(name, value)
      } catch {
        /* en-tête réservé au navigateur */
      }
    }
    const timer = setTimeout(() => {
      call.abort()
      reject(new Error('Timeout'))
    }, TIMEOUT)
    const fail = (error: Error) => (clearTimeout(timer), reject(error))
    call.on('redirect', (_status, _method, to) => {
      if (++hops > MAX_REDIRECTS || !/^https?:\/\//i.test(to)) {
        call.abort()
        return fail(new Error('Too many redirects'))
      }
      url = to
      call.followRedirect()
    })
    call.on('response', (response) => {
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BYTES) {
          call.abort()
          return fail(new Error('Response too large'))
        }
        chunks.push(chunk)
      })
      response.on('end', () => {
        clearTimeout(timer)
        const headers: [string, string][] = []
        for (const [name, value] of Object.entries(response.headers)) {
          for (const v of Array.isArray(value) ? value : [value]) headers.push([name, v])
        }
        resolve({
          status: response.statusCode,
          statusText: response.statusMessage,
          url,
          headers,
          body: Buffer.concat(chunks).toString('base64'),
        })
      })
      response.on('error', fail)
    })
    call.on('error', fail)
    if (request.body) call.write(Buffer.from(request.body, 'base64'))
    call.end()
  })
}
