// Protocole kimg:// : toutes les images de l'interface passent par ici.
import { nativeImage, net, protocol } from 'electron'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Engine } from './engine'
import { readZipEntry } from './local'
import { resizeWithChromium } from './resize'
import { t } from '../shared/i18n.ts'

export const IMAGE_SCHEME: Electron.CustomScheme = {
  scheme: 'kimg',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}

export function mimeOf(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xd8) return 'image/jpeg'
  if (data.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png'
  if (data.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif'
  if (data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  if (data.subarray(4, 12).toString('latin1').startsWith('ftypavi')) return 'image/avif'
  if (data.subarray(0, 5).toString('latin1').match(/^<(svg|\?xml)/)) return 'image/svg+xml'
  return 'application/octet-stream'
}

export interface ImageData {
  data: Buffer
  mime: string
}

/** Les images des sources de romans (plugins) ne passent pas par le moteur Java : l'application les demande elle-même. */
let pluginImages: ((source: string, url: string | null) => Promise<ImageData>) | null = null
export const setPluginImageLoader = (loader: typeof pluginImages): void => void (pluginImages = loader)

/** Lit l'image désignée par une URL kimg://. Les chemins locaux doivent passer [allowed]. */
export async function loadImage(
  src: string,
  engine: Engine,
  allowed: (file: string) => boolean,
): Promise<ImageData> {
  const url = new URL(src)
  const q = url.searchParams
  const kind = url.hostname
  if (kind === 'remote') {
    // Jaquettes des services de suivi : seuls leurs serveurs d'images sont joignables
    const target = new URL(q.get('u') ?? '')
    if (target.protocol !== 'https:' || !/(^|\.)(anilist\.co|myanimelist\.net|mangabaka\.(org|dev))$/.test(target.hostname)) throw new Error(t('Address not allowed'))
    const response = await net.fetch(target.href)
    if (!response.ok) throw new Error(t('Image: error {status}', { status: response.status }))
    const data = Buffer.from(await response.arrayBuffer())
    return { data, mime: mimeOf(data) }
  }
  if (kind === 'zip' || kind === 'file') {
    const file = path.resolve(q.get('f') ?? '')
    if (!allowed(file)) throw new Error(t('Path not allowed'))
    const data = kind === 'zip' ? await readZipEntry(file, q.get('e') ?? '') : await readFile(file)
    return { data, mime: mimeOf(data) }
  }
  if (pluginImages && (q.get('s') ?? '').startsWith('plugin:')) return pluginImages(q.get('s')!, kind === 'favicon' ? null : q.get('u'))
  const result =
    kind === 'favicon'
      ? await engine.call<{ file: string; mime: string }>('favicon', { source: q.get('s') })
      : await engine.call<{ file: string; mime: string }>('image', {
          source: q.get('s'),
          url: q.get('u'),
          pageId: kind === 'page' ? q.get('i') : null,
        })
  return { data: await readFile(result.file), mime: result.mime }
}

// Une grille de 300 chapitres demande 300 miniatures d'un coup : quelques archives ouvertes à la fois suffisent,
// et les dernières demandées (celles à l'écran) passent en premier.
const THUMB_PARALLEL = 4
let thumbRunning = 0
const thumbWaiting: (() => void)[] = []

async function thumbSlot(): Promise<void> {
  if (thumbRunning < THUMB_PARALLEL) {
    thumbRunning++
    return
  }
  await new Promise<void>((resolve) => thumbWaiting.push(resolve))
}

function thumbDone(): void {
  const next = thumbWaiting.pop()
  if (next) next()
  else thumbRunning--
}

/** Largeurs servies : peu de variantes pour un cache efficace. */
export const THUMB_WIDTHS = [160, 240, 320, 480, 640, 800]

/**
 * Miniature d'une image kimg://, réduite ici avec le meilleur filtre plutôt que par le navigateur,
 * et gardée sur le disque : une couverture tirée d'une archive n'est lue qu'une fois.
 */
async function thumbnail(src: string, engine: Engine, allowed: (file: string) => boolean, dir: string): Promise<ImageData> {
  const url = new URL(src)
  const inner = url.searchParams.get('u') ?? ''
  const wanted = Number(url.searchParams.get('w')) || 320
  const width = THUMB_WIDTHS.find((w) => w >= wanted) ?? THUMB_WIDTHS.at(-1)!
  if (!inner.startsWith('kimg:') || inner.startsWith('kimg://thumb')) throw new Error(t('Invalid image'))
  // Un fichier local remplacé change de date : sa miniature est refaite
  const local = new URL(inner).searchParams.get('f')
  const version = local ? ((await stat(local).catch(() => null))?.mtimeMs ?? 0) : 0
  const file = path.join(dir, `${createHash('sha1').update(`${width}\n${version}\n${inner}`).digest('hex')}.jpg`)
  const cached = await readFile(file).catch(() => null)
  if (cached) return { data: cached, mime: 'image/jpeg' }

  await thumbSlot()
  let data: Buffer | null
  let original: ImageData
  try {
    original = await loadImage(inner, engine, allowed)
    const image = nativeImage.createFromBuffer(original.data)
    // nativeImage ne lit que le JPEG et le PNG : le WebP et l'AVIF sont réduits par Chromium
    data = image.isEmpty()
      ? await resizeWithChromium(original.data, width)
      : image.getSize().width > width
        ? image.resize({ width, quality: 'best' }).toJPEG(88)
        : null
  } finally {
    thumbDone()
  }
  // Image déjà petite (ou illisible) : l'original convient
  if (!data) return original
  await mkdir(dir, { recursive: true })
  await writeFile(file, data).catch(() => {})
  return { data, mime: 'image/jpeg' }
}

export function registerImageProtocol(engine: () => Engine, allowed: (file: string) => boolean, thumbDir: string): void {
  protocol.handle('kimg', async (request) => {
    try {
      const { data, mime } = request.url.startsWith('kimg://thumb/')
        ? await thumbnail(request.url, engine(), allowed, thumbDir)
        : await loadImage(request.url, engine(), allowed)
      return new Response(new Uint8Array(data), {
        headers: {
          'content-type': mime,
          'cache-control': 'max-age=3600',
          'access-control-allow-origin': '*',
        },
      })
    } catch (error) {
      return new Response(String((error as Error).message), { status: 502 })
    }
  })
}

async function files(dir: string): Promise<{ file: string; size: number; mtime: number }[]> {
  const names = await readdir(dir).catch(() => [])
  const result = []
  for (const name of names) {
    const file = path.join(dir, name)
    const info = await stat(file).catch(() => null)
    if (info?.isFile()) result.push({ file, size: info.size, mtime: info.mtimeMs })
  }
  return result
}

export async function cacheSize(dir: string): Promise<number> {
  return (await files(dir)).reduce((sum, f) => sum + f.size, 0)
}

/** Garde le cache sous [limit] octets en supprimant les images les plus anciennement vues. */
export async function trimCache(dir: string, limit: number): Promise<void> {
  const list = (await files(dir)).sort((a, b) => b.mtime - a.mtime)
  let total = 0
  for (const entry of list) {
    total += entry.size
    if (total > limit) await rm(entry.file, { force: true })
  }
}
