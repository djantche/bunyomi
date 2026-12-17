// Les liens d'un chapitre de roman : notes de bas de page, renvois internes, sites externes, autres chapitres.
//
// Le texte vient d'un site et s'affiche dans un cadre sans scripts. Les liens y sont donc inertes : c'est le lecteur
// qui les prend en charge, depuis l'extérieur du cadre. Les sites écrivent leurs notes de bien des façons :
//   - Word / WordPress (J-Garden) : <a href="#_ftn1" name="_ftnref1">[1]</a> dans le texte, <a href="#_ftnref1" name="_ftn1">[1]</a> en fin de page
//   - Markdown, Pandoc, EPUB : <sup><a href="#fn1" id="fnref1">1</a></sup>, <li id="fn1">…<a href="#fnref1">↩</a></li>
// Les cibles se trouvent par `id` ou par `name`, et le texte de la note est le bloc qui les contient.

export type LinkAction =
  /** Rien à faire (lien vide, cible absente, adresse inconnue) */
  | { kind: 'none' }
  /** Le lecteur a défilé jusqu'à la cible */
  | { kind: 'jump' }
  /** Un renvoi vers une note placée plus loin : son texte s'affiche sans quitter la page */
  | { kind: 'note'; label: string; text: string; show?: () => void }
  /** Une adresse web, à ouvrir dans le navigateur du système, ou dans le lecteur si c'est un autre chapitre */
  | { kind: 'url'; url: string }

/** Les blocs qui portent le texte d'une note */
const BLOCK = 'li, p, dd, aside, blockquote, td, div'
/** Au-delà, la « note » est une section entière : on y défile plutôt que de l'afficher */
const MAX_NOTE = 1500
/** Un repère de note ou un retour au texte : [1], (2), 3., ↩, ↑ */
const MARKER = /^\s*(?:[[(]?\s*[\p{N}*†‡]{1,4}\s*[\])]?|[↩↑↥^⏎])\s*[.:]?\s*$/u

function target(doc: Document, id: string): Element | null {
  let wanted = id
  try {
    wanted = decodeURIComponent(id)
  } catch {
    /* identifiant mal encodé : tel quel */
  }
  if (!wanted) return null
  return doc.getElementById(wanted) ?? doc.getElementsByName(wanted)[0] ?? null
}

/** Le texte d'une note, sans son repère ni ses liens de retour. */
function noteText(anchor: Element): string | null {
  const block = anchor.matches(BLOCK) ? anchor : anchor.closest(BLOCK)
  if (!block) return null
  const copy = block.cloneNode(true) as Element
  for (const link of copy.querySelectorAll('a[href^="#"]')) {
    if (MARKER.test(link.textContent ?? '')) link.remove()
  }
  const text = (copy.textContent ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*[[(]?\s*[\p{N}*†‡]{1,4}\s*[\])]?\s*[.:)\-–—]?\s+/u, '')
    .trim()
  return text && text.length <= MAX_NOTE ? text : null
}

/** Fait défiler jusqu'à [element] et le met un instant en évidence. */
export function scrollToTarget(element: Element): void {
  const block = element.matches(BLOCK) ? element : (element.closest(BLOCK) ?? element)
  block.scrollIntoView({ block: 'center', behavior: 'smooth' })
  const mark = block as HTMLElement
  const before = { transition: mark.style.transition, background: mark.style.background }
  mark.style.transition = 'background .5s'
  mark.style.background = 'rgba(128,128,128,.3)'
  setTimeout(() => {
    mark.style.background = before.background
    setTimeout(() => (mark.style.transition = before.transition), 600)
  }, 1500)
}

/** Un renvoi interne : une note à afficher, ou un endroit du texte où défiler. */
function internal(link: HTMLAnchorElement, id: string): LinkAction {
  const to = target(link.ownerDocument, id)
  if (!to || to === link || to.contains(link)) return { kind: 'none' }
  // Une cible placée après le lien est une note à lire ; avant, c'est le retour vers le texte
  const after = !!(link.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING)
  const text = after ? noteText(to) : null
  if (text === null) {
    scrollToTarget(to)
    return { kind: 'jump' }
  }
  return { kind: 'note', label: (link.textContent ?? '').replace(/\s+/g, ' ').trim(), text, show: () => scrollToTarget(to) }
}

/**
 * Que faire d'un clic sur [link] ? [base] est l'adresse de la page du roman, pour résoudre les liens relatifs.
 * Les renvois internes sont traités ici ; les adresses web sont rendues à l'appelant.
 */
export function resolveLink(link: HTMLAnchorElement, base: string): LinkAction {
  // Une note que prepareNotes a rangée dans le renvoi lui-même
  const own = link.getAttribute('data-note')
  if (own) return { kind: 'note', label: (link.textContent ?? '').replace(/\s+/g, ' ').trim(), text: own }
  const href = link.getAttribute('href')?.trim()
  if (!href) return { kind: 'none' }
  if (href.startsWith('#')) return internal(link, href.slice(1))
  let url: URL
  try {
    url = new URL(href, base || undefined)
  } catch {
    return { kind: 'none' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { kind: 'none' }
  // Certains sites écrivent leurs renvois avec l'adresse complète de la page : https://site/chapitre#note1
  if (url.hash && base) {
    try {
      const here = new URL(base)
      if (url.origin === here.origin && url.pathname === here.pathname && url.search === here.search) return internal(link, url.hash.slice(1))
    } catch {
      /* adresse de base invalide */
    }
  }
  return { kind: 'url', url: url.toString() }
}

function path(url: string): string {
  try {
    return new URL(url).pathname.replace(/^\/+|\/+$/g, '').toLowerCase()
  } catch {
    return ''
  }
}

/**
 * Le chapitre de la liste qu'une adresse désigne, s'il n'y en a qu'un.
 * Les chapitres des plugins n'ont qu'un chemin ; on le cherche à la fin du chemin de l'adresse.
 */
export function chapterOfUrl<T extends { url: string }>(url: string, chapters: readonly T[]): T | null {
  const wanted = path(url)
  if (!wanted) return null
  const found = chapters.filter((c) => {
    const own = (/^https?:/i.test(c.url) ? path(c.url) : c.url.replace(/[?#].*$/, '').replace(/^\/+|\/+$/g, '')).toLowerCase()
    return !!own && (wanted === own || wanted.endsWith(`/${own}`))
  })
  return found.length === 1 ? found[0] : null
}

// ---- Les notes que les sites n'ont pas liées ----
//
// Tous les sites ne font pas de vrais liens : certains cachent la note dans une info-bulle (Modern Footnotes de
// WordPress), l'écrivent entre crochets dans le texte, ou numérotent le renvoi sans le lier à la liste de fin.
// prepareNotes les ramène à une forme unique : un renvoi <a data-note="texte"> que resolveLink sait ouvrir.

const NOTE_START = /^\s*(?:\[(\d{1,3})\]|\((\d{1,3})\)|(\d{1,3})\s*[.):])\s*[:.\-–—]?\s*(?=\S)/
const NUMBER_ONLY = /^\s*\[?\(?(\d{1,3})\)?\]?\s*$/
const MIN_INLINE_NOTE = 12

function makeRef(doc: Document, label: string, note: string): HTMLAnchorElement {
  const a = doc.createElement('a')
  a.setAttribute('href', '#')
  a.setAttribute('data-note', note)
  a.textContent = label
  return a
}

/** Le numéro et le texte d'une note écrite « [2] : texte » ou « 2. texte » en début de bloc. */
function numberedNote(block: Element): { n: number; text: string } | null {
  const raw = (block.textContent ?? '').replace(/\s+/g, ' ')
  const match = NOTE_START.exec(raw)
  if (!match) return null
  const text = raw.slice(match[0].length).trim()
  return text ? { n: Number(match[1] ?? match[2] ?? match[3]), text } : null
}

/** Range les notes du chapitre dans leurs renvois ; rend le nombre de renvois créés. */
export function prepareNotes(root: Element): number {
  const doc = root.ownerDocument
  let made = 0

  // 1. Modern Footnotes : le renvoi est suivi de sa note, cachée par la page
  for (const sup of root.querySelectorAll('sup.modern-footnotes-footnote, sup[data-mfn]')) {
    const button = sup.querySelector('a')
    const note = sup.nextElementSibling
    if (!button || !note?.matches('.modern-footnotes-footnote__note, [role="tooltip"]')) continue
    const text = (note.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    sup.replaceChildren(makeRef(doc, (button.textContent ?? '').trim() || String(++made), text))
    note.remove()
    made++
  }

  // 2. Une note écrite dans le texte : <sup>[Ce que l'auteur précise]</sup>
  let inline = 0
  for (const sup of root.querySelectorAll('sup')) {
    if (sup.querySelector('a')) continue
    const raw = (sup.textContent ?? '').replace(/\s+/g, ' ').trim()
    const text = raw.replace(/^\[(.*)\]$/s, '$1').trim()
    if (text.length < MIN_INLINE_NOTE || NUMBER_ONLY.test(raw)) continue
    sup.replaceChildren(makeRef(doc, `[${++inline}]`, text))
    made++
  }

  // 3. Des renvois numérotés, sans lien, et leurs notes plus bas dans le chapitre : « [1] », « <sup>1</sup> » et « [1] : … »
  const blocks = [...root.querySelectorAll('p, li, div, dd, blockquote')].filter((e) => !e.querySelector('p, li, div, dd, blockquote'))
  const notes = new Map<number, { text: string; block: Element }>()
  for (const block of blocks) {
    const found = numberedNote(block)
    if (found && !notes.has(found.n)) notes.set(found.n, { text: found.text, block })
  }
  // La liste numérotée qui clôt le chapitre : sa n-ième entrée est la note n, même sans chiffre écrit devant
  const lists = root.querySelectorAll('ol')
  const closing = lists[lists.length - 1]
  if (closing && [...root.querySelectorAll('sup')].some((sup) => !sup.querySelector('a') && NUMBER_ONLY.test(sup.textContent ?? ''))) {
    ;[...closing.children].filter((li) => li.tagName === 'LI').forEach((li, i) => {
      if (notes.has(i + 1)) return
      const raw = (li.textContent ?? '').replace(/\s+/g, ' ').trim()
      const text = raw.slice(NOTE_START.exec(raw)?.[0].length ?? 0).trim()
      if (text) notes.set(i + 1, { text, block: li })
    })
  }
  if (notes.size) {
    const placed = (n: number, from: Node) => {
      const note = notes.get(n)
      return note && !!(from.compareDocumentPosition(note.block) & Node.DOCUMENT_POSITION_FOLLOWING) ? note.text : null
    }
    for (const sup of root.querySelectorAll('sup')) {
      const n = NUMBER_ONLY.exec(sup.textContent ?? '')?.[1]
      const text = n && !sup.querySelector('a') ? placed(Number(n), sup) : null
      if (text) {
        sup.replaceChildren(makeRef(doc, `[${n}]`, text))
        made++
      }
    }
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const texts: Text[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text)
    for (const node of texts) {
      if (node.parentElement?.closest('a, [data-note]') || !/\[\d{1,3}\]/.test(node.data)) continue
      // Le début d'une note n'est pas un renvoi : « [2] : texte » commence le bloc de la note
      const parts = node.data.split(/(\[\d{1,3}\])/)
      const fragment = doc.createDocumentFragment()
      let changed = false
      parts.forEach((part, i) => {
        const n = i % 2 ? Number(part.slice(1, -1)) : NaN
        const startOfNote = i === 1 && !parts[0].trim() && numberedNote(node.parentElement!)?.n === n && node === node.parentElement!.firstChild
        const text = Number.isNaN(n) || startOfNote ? null : placed(n, node)
        if (text) {
          fragment.append(makeRef(doc, part, text))
          made++
          changed = true
        } else fragment.append(part)
      })
      if (changed) node.replaceWith(fragment)
    }
  }
  return made
}
