// Essai à la main d'un vrai plugin LNReader, sur le vrai site (non lancé par `npm test`).
//   npm run build:electron && node tests/manual/drive-plugin.mjs <id du plugin> [recherche]
// Le code du plugin est téléchargé du dépôt de LNReader, puis exécuté dans le même processus restreint que
// dans l'application (modèle de permissions de Node : ni fichiers ni processus). Le réseau reste ouvert.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'

const [id, query = 'dragon'] = process.argv.slice(2)
if (!id) {
  console.error('Usage: node tests/manual/drive-plugin.mjs <id du plugin> [recherche]')
  process.exit(1)
}

const INDEX = 'https://raw.githubusercontent.com/LNReader/lnreader-plugins/plugins/v3.0.0/.dist/plugins.min.json'
const host = path.resolve(import.meta.dirname, '../../dist-electron/plugin-host.js')
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

const index = await (await fetch(INDEX)).json()
const info = index.find((p) => p.id === id)
if (!info) {
  console.error(`Plugin inconnu : ${id}. Exemples : ${index.slice(0, 8).map((p) => p.id).join(', ')}`)
  process.exit(1)
}
if (!/^https:\/\/raw\.githubusercontent\.com\/(lnreader|LNReader)\//.test(info.url)) throw new Error(`Adresse inattendue : ${info.url}`)
const code = await (await fetch(info.url)).text()
console.log(`${info.name} ${info.version} (${info.site}) : ${code.length} octets`)

const child = spawn(process.execPath, ['--permission', `--allow-fs-read=${host}`, host], { stdio: ['pipe', 'pipe', 'inherit'] })
const pending = new Map()
let next = 0
const call = (method, params) =>
  new Promise((resolve, reject) => {
    const n = ++next
    pending.set(n, { resolve, reject })
    child.stdin.write(JSON.stringify({ id: n, method, params }) + '\n')
  })

createInterface({ input: child.stdout }).on('line', async (line) => {
  const m = JSON.parse(line)
  if (m.call !== undefined) {
    const { url, method, headers, body } = m.params
    try {
      if (!/^https?:\/\//i.test(url)) throw new Error('Adresse refusée')
      const r = await fetch(url, { method, headers: { 'User-Agent': UA, ...headers }, body: body ? Buffer.from(body, 'base64') : undefined })
      const bytes = Buffer.from(await r.arrayBuffer())
      child.stdin.write(JSON.stringify({ reply: m.call, result: { status: r.status, statusText: r.statusText, url: r.url, headers: [...r.headers.entries()], body: bytes.toString('base64') } }) + '\n')
    } catch (error) {
      child.stdin.write(JSON.stringify({ reply: m.call, error: String(error) }) + '\n')
    }
  } else if (m.id !== undefined) {
    const p = pending.get(m.id)
    pending.delete(m.id)
    if (m.error) p.reject(new Error(`${m.error.message}${m.error.code ? ` [${m.error.code}]` : ''}`))
    else p.resolve(m.result)
  }
})

const show = (label, value) => console.log(`\n== ${label}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`)
try {
  const meta = await call('load', { id, code, storage: {} })
  show('filtres', Object.keys(meta.filters ?? {}))
  const popular = await call('popular', { id, page: 1, showLatest: false })
  show(`populaires (${popular.length})`, popular.slice(0, 3))
  const found = await call('search', { id, query, page: 1 }).catch((e) => `erreur : ${e.message}`)
  show(`recherche « ${query} »`, Array.isArray(found) ? `${found.length} résultats, ex. ${JSON.stringify(found[0])}` : found)
  const novel = await call('novel', { id, path: popular[0].path })
  show('roman', { name: novel.name, resume: (novel.summary ?? '').length, author: novel.author, status: novel.status, chapitres: novel.chapters.length, premier: novel.chapters[0] })
  // NOVEL=<chemin> ouvre un autre roman que le premier du catalogue, CHAPTER=<n> un autre chapitre, DUMP=<fichier> garde le HTML
  const target = process.env.NOVEL ? await call('novel', { id, path: process.env.NOVEL }) : novel
  const html = await call('chapter', { id, path: target.chapters[Math.min(Number(process.env.CHAPTER ?? 0), target.chapters.length - 1)].path })
  if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, html)
  show(`chapitre (${html.length} caractères)`, html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300))
} catch (error) {
  console.error('\nÉchec :', error.message)
  process.exitCode = 1
} finally {
  child.stdin.end()
  child.kill()
}
