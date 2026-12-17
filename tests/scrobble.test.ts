import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { anilist, isPersonalToken, mangabaka, myanimelist, progressPatch, REDIRECT_URI } from '../electron/scrobble.ts'

const entry = { status: null, score: 0, progress: 0, volumes: 0 } as const
const totals = { chapters: 0, volumes: 0 }
const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

test('un volume terminé avance les volumes, un chapitre avance les chapitres', () => {
  assert.deepEqual(progressPatch({ title: 'Volume 3', number: 0 }, 2, entry, totals), { volumes: 3, status: 'reading' })
  assert.deepEqual(progressPatch({ title: 'Série - Tome 07', number: 0 }, 0, entry, totals), { volumes: 7, status: 'reading' })
  assert.deepEqual(progressPatch({ title: 'Chapitre 12', number: 12 }, 3, entry, totals), { progress: 12, status: 'reading' })
  assert.deepEqual(progressPatch({ title: null, number: 0 }, 4, entry, totals), { progress: 5, status: 'reading' })
})

test('le suivi ne recule jamais et se termine au dernier chapitre', () => {
  assert.equal(progressPatch({ title: null, number: 3 }, 2, { ...entry, status: 'reading', progress: 8 }, totals), null)
  assert.deepEqual(progressPatch({ title: null, number: 10 }, 9, { ...entry, status: 'reading', progress: 9 }, { chapters: 10, volumes: 0 }), {
    progress: 10,
    status: 'completed',
  })
})

test('AniList lit le jeton dans l’adresse de retour', async () => {
  const flow = anilist(async () => reply({})).authorize('123')
  assert.match(flow.url, /client_id=123&response_type=token/)
  assert.equal((await flow.finish(`${REDIRECT_URI}#access_token=abc&token_type=Bearer&expires_in=3600`)).access, 'abc')
  await assert.rejects(flow.finish(REDIRECT_URI), /refused/)
})

test('MyAnimeList échange le code avec le même vérificateur et refuse un état étranger', async () => {
  let sent = new URLSearchParams()
  const flow = myanimelist(async (_url, init) => {
    sent = new URLSearchParams(String(init?.body))
    return reply({ access_token: 'a', refresh_token: 'r', expires_in: 3600 })
  }).authorize('xyz')
  const asked = new URL(flow.url).searchParams
  const tokens = await flow.finish(`${REDIRECT_URI}?code=c1&state=${asked.get('state')}`)
  assert.equal(tokens.refresh, 'r')
  assert.equal(sent.get('code_verifier'), asked.get('code_challenge'))
  await assert.rejects(flow.finish(`${REDIRECT_URI}?code=c1&state=autre`), /refused/)
})

test('les statuts et notes sont traduits dans les deux sens', async () => {
  let variables: Record<string, unknown> = {}
  const service = anilist(async (_url, init) => {
    variables = JSON.parse(String(init?.body)).variables
    return reply({ data: { SaveMediaListEntry: { status: 'PAUSED', score: 8, progress: 4, progressVolumes: 1 } } })
  })
  const saved = await service.save('t', '5', { status: 'paused', score: 8 })
  assert.equal(variables.status, 'PAUSED')
  assert.equal(variables.scoreRaw, 80)
  assert.deepEqual(saved, { status: 'paused', score: 8, progress: 4, volumes: 1 })
})

const mbReply = (status: number, body: unknown) => new Response(JSON.stringify({ status, ...(body as object) }), { status, headers: { 'content-type': 'application/json' } })
const series = {
  id: 5570,
  state: 'active',
  title: 'Hyouka',
  canonical_url: 'https://mangabaka.org/manga/5570/Hyouka',
  cover: { x250: { x2: 'https://cdn.mangabaka.dev/imgproxy/plain/x250@2/abc' }, raw: { url: 'https://images.mangabaka.dev/raw' } },
  total_chapters: '57',
  final_volume: null,
  year: 2012,
}

test('MangaBaka se connecte avec PKCE et garde le nouveau jeton de renouvellement', async () => {
  const sent: URLSearchParams[] = []
  const service = mangabaka(async (_url, init) => {
    sent.push(new URLSearchParams(String(init?.body)))
    return new Response(JSON.stringify({ access_token: 'a1', refresh_token: 'r2', expires_in: 3600 }), { headers: { 'content-type': 'application/json' } })
  })
  const flow = service.authorize('client-1')
  const asked = new URL(flow.url).searchParams
  assert.equal(new URL(flow.url).origin + new URL(flow.url).pathname, 'https://mangabaka.org/auth/oauth2/authorize')
  assert.equal(asked.get('code_challenge_method'), 'S256')
  assert.match(asked.get('scope')!, /openid/)
  assert.match(asked.get('scope')!, /library\.write/)
  const tokens = await flow.finish(`${REDIRECT_URI}?code=c1&state=${asked.get('state')}`)
  assert.equal(tokens.refresh, 'r2')
  // Le défi est l'empreinte SHA-256 du vérificateur envoyé à l'échange
  assert.equal(createHash('sha256').update(sent[0].get('code_verifier')!).digest('base64url'), asked.get('code_challenge'))
  await assert.rejects(flow.finish(`${REDIRECT_URI}?code=c1&state=autre`), /refused/)
  const renewed = await service.refresh('client-1', tokens)
  assert.equal(sent[1].get('grant_type'), 'refresh_token')
  assert.equal(sent[1].get('refresh_token'), 'r2')
  assert.equal(renewed.access, 'a1')
})

test('un jeton personnel MangaBaka passe par x-api-key et ne se renouvelle pas', async () => {
  const headers: Record<string, string>[] = []
  const service = mangabaka(async (_url, init) => {
    headers.push(init?.headers as Record<string, string>)
    return mbReply(200, { data: { nickname: 'Reader', picture: null } })
  })
  assert.ok(isPersonalToken('mb-abc'))
  assert.ok(!isPersonalToken('eyJhbGciOi'))
  assert.deepEqual(await service.user('mb-abc'), { name: 'Reader', avatar: null })
  await service.user('oauth-token')
  assert.equal(headers[0]['x-api-key'], 'mb-abc')
  assert.equal(headers[0].authorization, undefined)
  assert.equal(headers[1].authorization, 'Bearer oauth-token')
  await assert.rejects(service.refresh('', { access: 'mb-abc', expiresAt: 0 }), /Session expired|expirée/)
})

test('MangaBaka lit les séries et la bibliothèque : totaux en texte, note sur 100, série absente de la liste', async () => {
  const service = mangabaka(async (url) => {
    const path = new URL(String(url)).pathname
    if (path === '/v1/series/search') return mbReply(200, { data: [series, { ...series, id: 9, state: 'merged' }] })
    if (path === '/v1/series/5570') return mbReply(200, { data: series })
    if (path === '/v1/my/library/5570') return mbReply(200, { data: { state: 'plan_to_read', rating: 85, progress_chapter: 12.5, progress_volume: null } })
    return mbReply(404, { message: 'Not Found' })
  })
  const [first, ...others] = await service.search('t', 'hyouka')
  assert.equal(others.length, 0)
  assert.deepEqual(first, {
    id: '5570',
    title: 'Hyouka',
    cover: 'https://cdn.mangabaka.dev/imgproxy/plain/x250@2/abc',
    url: 'https://mangabaka.org/manga/5570/Hyouka',
    chapters: 57,
    volumes: 0,
    year: 2012,
  })
  const found = await service.entry('t', '5570')
  assert.deepEqual(found.entry, { status: 'planned', score: 8.5, progress: 12, volumes: 0 })
  const none = mangabaka(async (url) => (String(url).includes('/my/library/') ? mbReply(404, { message: 'Not Found' }) : mbReply(200, { data: series })))
  assert.deepEqual((await none.entry('t', '5570')).entry, { status: null, score: 0, progress: 0, volumes: 0 })
})

test('MangaBaka crée l’entrée quand elle n’existe pas, la met à jour sinon', async () => {
  const calls: { method: string; body: Record<string, unknown> }[] = []
  const make = (exists: boolean) =>
    mangabaka(async (url, init) => {
      const method = init?.method ?? 'GET'
      if (method === 'GET') return exists ? mbReply(200, { data: { state: 'reading' } }) : mbReply(404, { message: 'Not Found' })
      calls.push({ method, body: JSON.parse(String(init?.body)) })
      return mbReply(200, { data: { state: 'completed', rating: 90, progress_chapter: 57, progress_volume: 2 } })
    })
  const saved = await make(false).save('t', '5570', { progress: 57, score: 9 })
  assert.deepEqual(calls[0], { method: 'POST', body: { state: 'reading', progress_chapter: 57, rating: 90 } })
  assert.deepEqual(saved, { status: 'completed', score: 9, progress: 57, volumes: 2 })
  await make(true).save('t', '5570', { status: 'completed', volumes: 2 })
  assert.deepEqual(calls[1], { method: 'PATCH', body: { state: 'completed', progress_volume: 2 } })
})
