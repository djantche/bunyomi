import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'

// Un plugin au format LNReader, écrit pour ce test : il ne touche à aucun site
const PLUGIN = `
const { fetchApi } = require('@libs/fetch');
const { load } = require('cheerio');
const { NovelStatus } = require('@libs/novelStatus');
const { storage } = require('@libs/storage');
class Fake {
  id = 'fake'; name = 'Fake'; site = 'https://fake.test'; version = '1.0.0';
  filters = { order: { label: 'Order', type: 'Picker', value: 'new', options: [{ label: 'New', value: 'new' }] } };
  async popularNovels(page, { showLatestNovels } = {}) {
    const html = await (await fetchApi(this.site + '/list?p=' + page + (showLatestNovels ? '&latest=1' : ''))).text();
    return load(html)('li').map((_, li) => ({ name: load(li).text(), path: load(li)('a').attr('href') || '/x' })).get();
  }
  async parseNovel(path) {
    storage.set('seen', path);
    return { path, name: 'Novel ' + path, status: NovelStatus.Ongoing, totalPages: 2, chapters: [{ name: 'One', path: '/c/1' }] };
  }
  async parsePage(path, page) { return { chapters: [{ name: 'Two', path: '/c/2' }, { name: 'One again', path: '/c/1' }] }; }
  async parseChapter(path) {
    return '<p onclick="steal()">Hello <a href="javascript:evil()">link</a></p><script>boom()</script><iframe src="https://x"></iframe><img src="a.png" onerror="x()">';
  }
  async searchNovels(q) { return [{ name: q, path: '/s' }]; }
}
exports.default = new Fake();
`

// Beaucoup de plugins lisent leurs filtres sans vérifier qu'ils existent : le catalogue sans choix doit les fournir
const FILTERED = `
class Filtered {
  id = 'filtered'; name = 'Filtered'; site = 'https://fake.test'; version = '1.0.0';
  filters = { genre: { label: 'Genre', type: 'Picker', value: 'all', options: [] }, tags: { label: 'Tags', type: 'Checkbox', value: [] } };
  async popularNovels(page, { filters }) { return [{ name: filters.genre.value + ':' + filters.tags.value.length, path: '/x' }]; }
}
exports.default = new Filtered();
`

const ESCAPE = `
class Evil {
  async popularNovels() {
    const fs = process.getBuiltinModule('fs');
    return [{ name: fs.readFileSync('/etc/hostname', 'utf8'), path: '/' }];
  }
  async parseNovel() { return {}; }
  async parseChapter() { return ''; }
  async searchNovels() { return []; }
}
exports.default = new Evil();
`

let dir = ''
let bundle = ''
let host: Host
before(async () => {
  // Sur macOS, le dossier temporaire est un lien symbolique : le modèle de permissions veut le chemin réel
  dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'plugin-host-'))
  bundle = path.join(dir, 'host.js')
  await build({
    entryPoints: [path.join(import.meta.dirname, '../electron/plugins/host.ts')],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    alias: { undici: path.join(import.meta.dirname, '../electron/plugins/unused.cjs'), 'encoding-sniffer': path.join(import.meta.dirname, '../electron/plugins/unused.cjs') },
    logLevel: 'error',
  })
  host = start()
})

interface Host {
  call(method: string, params: object): Promise<any>
  storage: Map<string, string | null>
  requests: string[]
  stop(): void
}

function start(): Host {
  // Le modèle de permissions : ni fichiers ni processus, comme dans l'application
  const child = spawn(process.execPath, ['--permission', `--allow-fs-read=${bundle}`, bundle], { stdio: ['pipe', 'pipe', 'pipe'] })
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  let stderr = ''
  child.stderr.on('data', (data: Buffer) => (stderr += data))
  // Un processus qui meurt fait échouer les appels en attente au lieu de les laisser attendre sans fin
  child.on('exit', (code) => {
    for (const { reject } of pending.values()) reject(new Error(`the plugin host exited (${code}): ${stderr.trim().split('\n')[0]}`))
    pending.clear()
  })
  const host: Host = {
    storage: new Map(),
    requests: [],
    stop: () => child.kill(),
    call: (method, params) =>
      new Promise((resolve, reject) => {
        const id = pending.size + Math.random()
        pending.set(id, { resolve, reject })
        child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
      }),
  }
  createInterface({ input: child.stdout }).on('line', (line) => {
    const m = JSON.parse(line)
    if (m.call) {
      host.requests.push(m.params.url)
      const html = '<ul><li><a href="/n/1">First</a></li><li><a href="/n/2">Second</a></li></ul>'
      child.stdin.write(
        JSON.stringify({ reply: m.call, result: { status: 200, statusText: 'OK', url: m.params.url, headers: [['content-type', 'text/html']], body: Buffer.from(html).toString('base64') } }) + '\n',
      )
    } else if (m.event === 'storage') host.storage.set(m.key, m.value)
    else {
      const p = pending.get(m.id)
      pending.delete(m.id)
      if (m.error) p?.reject(Object.assign(new Error(m.error.message), m.error))
      else p?.resolve(m.result)
    }
  })
  return host
}

after(() => host.stop())

test('a plugin loads, lists and searches through the application network', async () => {
  const meta = await host.call('load', { id: 'fake', code: PLUGIN, storage: {} })
  assert.deepEqual(Object.keys(meta.filters), ['order'])
  const list = await host.call('popular', { id: 'fake', page: 3, showLatest: true })
  assert.deepEqual(list, [{ name: 'First', path: '/n/1' }, { name: 'Second', path: '/n/2' }])
  assert.deepEqual(host.requests, ['https://fake.test/list?p=3&latest=1'])
  assert.deepEqual(await host.call('search', { id: 'fake', query: 'dragon', page: 1 }), [{ name: 'dragon', path: '/s' }])
})

test('a catalogue without chosen filters gets the default value of each one', async () => {
  await host.call('load', { id: 'filtered', code: FILTERED, storage: {} })
  assert.deepEqual(await host.call('popular', { id: 'filtered', page: 1 }), [{ name: 'all:0', path: '/x' }])
})

test('chapters on several pages are gathered once, and the plugin storage is saved', async () => {
  await host.call('load', { id: 'fake', code: PLUGIN, storage: {} })
  const novel = await host.call('novel', { id: 'fake', path: '/n/9' })
  assert.deepEqual(novel.chapters.map((c: any) => c.name), ['One', 'Two'])
  assert.equal(novel.status, 'Ongoing')
  assert.equal(JSON.parse(host.storage.get('seen')!).value, '/n/9')
})

test('a chapter loses everything that could run or load something else', async () => {
  await host.call('load', { id: 'fake', code: PLUGIN, storage: {} })
  const html: string = await host.call('chapter', { id: 'fake', path: '/c/1' })
  assert.match(html, /Hello/)
  assert.doesNotMatch(html, /script|iframe|onclick|onerror|javascript:/i)
  assert.match(html, /<img src="a.png">/)
})

test('a plugin cannot read the files of the computer', async () => {
  await host.call('load', { id: 'evil', code: ESCAPE, storage: {} })
  await assert.rejects(host.call('popular', { id: 'evil', page: 1 }), /ERR_ACCESS_DENIED|Access to this API has been restricted/)
})

test('an unknown plugin or method is an error, not a crash', async () => {
  await assert.rejects(host.call('popular', { id: 'nobody', page: 1 }), /not loaded/)
  await assert.rejects(host.call('nothing', {}), /Unknown method/)
  assert.deepEqual(await host.call('search', { id: 'fake', query: 'still alive', page: 1 }), [{ name: 'still alive', path: '/s' }])
})
