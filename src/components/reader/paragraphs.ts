// Le texte d'un chapitre découpé en paragraphes, pour le traduire : ceux que le lecteur numérote et auxquels il
// accroche la traduction. Le chapitre est un document de site, sans règle commune : des <p> le plus souvent, mais
// aussi des <div> et des lignes séparées par des <br><br>.

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, figcaption, dd, dt, td, th, div'

/** Le texte d'un bloc, sur une ligne */
export function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim()
}

const isBlock = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE && (node as Element).matches(BLOCKS)
const isBreak = (node: Node) => node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === 'BR'
const blank = (node: Node) => (node.nodeType === Node.TEXT_NODE ? !(node.textContent ?? '').trim() : isBreak(node))

/** Le premier nœud à partir de [from] qui n'est pas un blanc de mise en forme */
function nextMeaningful(nodes: Node[], from: number): Node | null {
  for (let i = from; i < nodes.length; i++) if (!(nodes[i].nodeType === Node.TEXT_NODE && !nodes[i].textContent?.trim())) return nodes[i]
  return null
}

/**
 * Les textes qui n'ont que des <br><br> pour séparer leurs paragraphes en deviennent de vrais : sans cela, tout un
 * chapitre ne ferait qu'un paragraphe. L'aspect ne change pas (deux sauts de ligne valent un paragraphe).
 */
export function splitBreaks(root: Element): void {
  const doc = root.ownerDocument
  for (const element of [root, ...root.querySelectorAll('div, td, li, blockquote, section, article, main')]) {
    const children = [...element.childNodes]
    const doubled = children.some((node, i) => isBreak(node) && nextMeaningful(children, i + 1) !== null && isBreak(nextMeaningful(children, i + 1)!))
    if (!doubled) continue
    const out: Node[] = []
    let run: Node[] = []
    const flush = () => {
      if (run.some((n) => !blank(n))) {
        const p = doc.createElement('p')
        // Un saut de ligne seul, au bord d'un paragraphe, ne sert à rien
        while (run.length && isBreak(run[0])) run.shift()
        while (run.length && isBreak(run[run.length - 1])) run.pop()
        p.append(...run)
        out.push(p)
      }
      run = []
    }
    for (let i = 0; i < children.length; i++) {
      const node = children[i]
      if (isBlock(node)) {
        flush()
        out.push(node)
      } else if (isBreak(node)) {
        // Deux sauts (avec ou sans blancs entre) : un nouveau paragraphe
        let j = i + 1
        while (j < children.length && children[j].nodeType === Node.TEXT_NODE && !children[j].textContent?.trim()) j++
        if (j < children.length && isBreak(children[j])) {
          flush()
          while (j + 1 < children.length && (isBreak(children[j + 1]) || (children[j + 1].nodeType === Node.TEXT_NODE && !children[j + 1].textContent?.trim()))) j++
          i = j
        } else run.push(node)
      } else run.push(node)
    }
    flush()
    element.replaceChildren(...out)
  }
}

/** Les blocs de texte qui n'en contiennent pas d'autres, dans l'ordre du chapitre. */
export function collectParagraphs(root: Element): HTMLElement[] {
  const candidates = [...root.querySelectorAll<HTMLElement>(BLOCKS)].filter((e) => textOf(e))
  const parents = new Set<Element>()
  for (const element of candidates) {
    for (let up = element.parentElement; up && up !== root && !parents.has(up); up = up.parentElement) parents.add(up)
  }
  return candidates.filter((e) => !parents.has(e))
}
