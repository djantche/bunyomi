import assert from 'node:assert/strict'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { after, before, test } from 'node:test'
import { ZipFile } from 'yazl'
import { bookHtml, scanBook } from '../electron/books.ts'
import { blocksOf, joinPages, type TextItem } from '../electron/pdf.ts'

const item = (str: string, x: number, y: number, width: number, size = 12): TextItem => ({ str, transform: [size, 0, 0, size, x, y], width, height: size })

test('le texte d’une page PDF redevient titres et paragraphes', () => {
  const blocks = blocksOf(
    [
      item('Titre', 50, 700, 80, 24),
      item('Premier paragraphe qui conti-', 50, 660, 300),
      item('nue ici.', 50, 645, 60),
      item('Second paragraphe', 70, 630, 330),
      item('sans fin', 50, 615, 50),
      item('12', 290, 30, 12),
    ],
    800,
  )
  assert.deepEqual(blocks, [
    { kind: 'h', text: 'Titre' },
    { kind: 'p', text: 'Premier paragraphe qui continue ici.' },
    { kind: 'p', text: 'Second paragraphe sans fin', open: true },
  ])
  // Le paragraphe coupé par le saut de page continue sur la suivante
  const joined = joinPages([blocks, [{ kind: 'p', text: 'et la suite.' }]])
  assert.equal(joined[2].text, 'Second paragraphe sans fin et la suite.')
  assert.equal(joined.length, 3)
})

let dir = ''
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'bunyomi-books-'))
})
after(async () => {
  await rm(dir, { recursive: true, force: true })
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const xhtml = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title><style>p{color:red}</style></head><body>${body}</body></html>`

async function makeEpub(file: string, extra: Record<string, string> = {}): Promise<void> {
  const zip = new ZipFile()
  zip.addBuffer(Buffer.from('application/epub+zip'), 'mimetype', { compress: false })
  for (const [name, text] of Object.entries(extra)) zip.addBuffer(Buffer.from(text), name)
  zip.addBuffer(
    Buffer.from('<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'META-INF/container.xml',
  )
  zip.addBuffer(
    Buffer.from(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title>Le Livre</dc:title><dc:creator>Autrice</dc:creator><dc:description>&lt;p&gt;Une histoire.&lt;/p&gt;</dc:description></metadata>
      <manifest>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        <item id="c1" href="text/un.xhtml" media-type="application/xhtml+xml"/>
        <item id="c2" href="text/deux%20bis.xhtml" media-type="application/xhtml+xml"/>
        <item id="notes" href="text/notes.xhtml" media-type="application/xhtml+xml"/>
        <item id="img" href="images/pic.png" media-type="image/png" properties="cover-image"/>
      </manifest>
      <spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="notes" linear="no"/></spine></package>`),
    'OEBPS/content.opf',
  )
  zip.addBuffer(
    Buffer.from(
      xhtml(`<nav epub:type="toc"><ol><li><a href="text/un.xhtml#ch1">Chapitre 1</a></li><li><a href="text/un.xhtml#ch2">Chapitre 2</a></li><li><a href="text/deux%20bis.xhtml">Chapitre 3</a></li></ol></nav>`),
    ),
    'OEBPS/nav.xhtml',
  )
  zip.addBuffer(
    Buffer.from(
      xhtml(`<section id="ch1"><h1>Chapitre 1</h1><p>Premier texte avec une note<a id="r1" epub:type="noteref" href="notes.xhtml#n1">1</a>.</p><script>alert(1)</script></section>
        <section id="ch2"><h1>Chapitre 2</h1><p>Deuxième texte.</p><img src="../images/pic.png" alt=""/><p><a href="#ch1">Retour</a></p></section>`),
    ),
    'OEBPS/text/un.xhtml',
  )
  zip.addBuffer(Buffer.from(xhtml(`<h1>Chapitre 3</h1><p style="color:blue" onclick="x()">Troisième texte, le dernier.</p>`)), 'OEBPS/text/deux bis.xhtml')
  zip.addBuffer(Buffer.from(xhtml(`<aside epub:type="footnote" id="n1"><p><a href="un.xhtml#r1">1</a> La note.</p></aside>`)), 'OEBPS/text/notes.xhtml')
  zip.addBuffer(PNG, 'OEBPS/images/pic.png')
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(file))
}

test('un EPUB devient un roman : chapitres de la table des matières, texte nettoyé, image et note sur place', async () => {
  const file = path.join(dir, 'livre.epub')
  await makeEpub(file)
  const book = await scanBook(file)
  assert.ok(book)
  assert.equal(book.title, 'Le Livre')
  assert.deepEqual(book.authors, ['Autrice'])
  assert.equal(book.description, 'Une histoire.')
  assert.match(book.coverUrl ?? '', /^kimg:\/\/zip\/.*pic\.png$/)
  assert.deepEqual(
    book.chapters!.map((c) => c.title),
    ['Chapitre 1', 'Chapitre 2', 'Chapitre 3'],
  )

  const [one, two, three] = await Promise.all(book.chapters!.map((c) => bookHtml(c.url)))
  assert.match(one, /Premier texte/)
  assert.doesNotMatch(one, /Deuxième/)
  assert.match(one, /data-note="La note\."/)
  assert.doesNotMatch(one, /<script|<style|alert/)
  assert.match(two, /Deuxième texte/)
  assert.match(two, /src="data:image\/png;base64,/)
  // Le lien mène à un autre chapitre : il ne reste que son texte
  assert.doesNotMatch(two, /href=/)
  assert.match(three, /Troisième texte/)
  assert.doesNotMatch(three, /style=|onclick/)
})

const encryption = (algorithm: string, target: string) =>
  `<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
    <enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/><enc:CipherData><enc:CipherReference URI="${target}"/></enc:CipherData></enc:EncryptedData></encryption>`
const AES = 'http://www.w3.org/2001/04/xmlenc#aes128-cbc'

test('un EPUB protégé par DRM est refusé avec le nom du DRM, une police masquée ne gêne pas', async () => {
  const adobe = path.join(dir, 'adobe.epub')
  await makeEpub(adobe, { 'META-INF/encryption.xml': encryption(AES, 'OEBPS/text/un.xhtml'), 'META-INF/rights.xml': '<rights/>' })
  await assert.rejects(scanBook(adobe), /protected by DRM \(Adobe\)/)

  const lcp = path.join(dir, 'lcp.epub')
  await makeEpub(lcp, { 'META-INF/encryption.xml': encryption(AES, 'OEBPS/text/un.xhtml'), 'META-INF/license.lcpl': '{}' })
  await assert.rejects(scanBook(lcp), /protected by DRM \(Readium LCP\)/)

  const fonts = path.join(dir, 'polices.epub')
  await makeEpub(fonts, { 'META-INF/encryption.xml': encryption('http://www.idpf.org/2008/embedding', 'OEBPS/fonts/a.otf') })
  assert.equal((await scanBook(fonts))?.chapters?.length, 3)
})

/** Un PDF minimal : chaque page est une liste de lignes [texte, taille]. */
function makePdf(pages: [string, number][][], title: string, encrypt = ''): Buffer {
  const objects: string[] = []
  const add = (body: string) => objects.push(body) // numéro = position + 1
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add('') // pages, rempli plus bas
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  add(`<< /Title (${title}) >>`)
  if (encrypt) add(encrypt)
  const kids: number[] = []
  for (const lines of pages) {
    let y = 760
    const content = lines.map(([text, size]) => `BT /F1 ${size} Tf 50 ${(y -= size * 1.5)} Td (${text}) Tj ET`).join('\n')
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`)
    kids.push(objects.length)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  const secured = encrypt ? ' /Encrypt 5 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]' : ''
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R${secured} >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

test('un PDF avec du texte se lit comme un roman, un PDF sans texte est refusé', async () => {
  const file = path.join(dir, 'texte.pdf')
  await writeFile(
    file,
    makePdf(
      [
        [['Le debut', 24], ['Il etait une fois un lecteur patient qui lisait.', 12], ['Il tournait les pages une a une.', 12]],
        [['La suite arrive ici, avec une autre phrase.', 12]],
      ],
      'Mon PDF',
    ),
  )
  const book = await scanBook(file)
  assert.ok(book)
  assert.equal(book.title, 'Mon PDF')
  assert.equal(book.chapters!.length, 1)
  const html = await bookHtml(book.chapters![0].url)
  assert.match(html, /<h3>Le debut<\/h3>/)
  assert.match(html, /Il etait une fois un lecteur patient qui lisait/)
  assert.match(html, /La suite arrive ici/)

  const empty = path.join(dir, 'scan.pdf')
  await writeFile(empty, makePdf([[], []], 'Scan'))
  await assert.rejects(scanBook(empty), /scanned pages/)

  const page: [string, number][][] = [[['Du texte bien lisible, sur toute une ligne.', 12]]]
  const drm = path.join(dir, 'drm.pdf')
  await writeFile(drm, makePdf(page, 'DRM', '<< /Filter /EBX_HANDLER /V 2 /R 3 >>'))
  await assert.rejects(scanBook(drm), /protected by DRM/)

  const locked = path.join(dir, 'mot-de-passe.pdf')
  const key = `<${'ab'.repeat(32)}>`
  await writeFile(locked, makePdf(page, 'Secret', `<< /Filter /Standard /V 1 /R 2 /O ${key} /U ${key} /P -4 >>`))
  await assert.rejects(scanBook(locked), /protected by a password/)
})

test('un roman en PDF qui s’ouvre sur des illustrations est lu, ses chapitres viennent des titres de ses pages', async () => {
  const body: [string, number][] = [
    ['Une phrase du roman, assez longue pour faire une ligne.', 12],
    ['Une autre phrase qui suit la premiere sans finir', 12],
    ['et qui se termine enfin sur cette ligne-ci.', 12],
  ]
  const illustrations: [string, number][][] = Array.from({ length: 8 }, () => [])
  const file = path.join(dir, 'roman.pdf')
  await writeFile(
    file,
    makePdf(
      [
        ...illustrations,
        [['Prologue : Le debut', 12], ...body],
        [...body],
        [['Chapitre 1 : La suite', 12], ...body],
        [['1', 20], ...body],
        [['2', 20], ...body],
        [['Chapitre 2 : La fin', 12], ...body],
      ],
      '',
    ),
  )
  const book = await scanBook(file)
  assert.ok(book)
  // Sans titre dans le PDF, celui du fichier
  assert.equal(book.title, 'roman')
  assert.deepEqual(
    book.chapters!.map((c) => c.title),
    ['Prologue : Le debut', 'Chapitre 1 : La suite', 'Chapitre 2 : La fin'],
  )
  const html = await bookHtml(book.chapters![1].url)
  assert.match(html, /^<h3>Chapitre 1 : La suite<\/h3>/)
  assert.match(html, /<h3>2<\/h3>/)
})
