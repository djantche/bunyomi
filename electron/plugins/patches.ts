// Correctifs de plugins : quelques plugins du dépôt de LNReader ont un défaut que leur auteur n'a pas corrigé.
// Un correctif remplace un morceau précis du code, uniquement pour la version prévue : si le plugin change, le
// morceau n'est plus trouvé et le plugin reste tel quel plutôt que d'être abîmé.

interface Patch {
  /** Version du plugin pour laquelle le correctif a été écrit */
  version: string
  /** Code ajouté au début du plugin */
  prepend?: string
  /** Remplacements exacts : chacun doit trouver son morceau, sinon rien n'est appliqué */
  replace: [from: string, to: string][]
}

/**
 * J-Garden : le synopsis est cherché parmi les frères qui précèdent le premier lien de chapitre, or ces liens sont
 * toujours dans un conteneur à part : le résumé est vide. Il est ici lu dans les paragraphes qui précèdent ce lien.
 */
const SYNOPSIS = `
function __synopsis($, first) {
  var link = first && first.get(0);
  var parts = [];
  var done = false;
  $("p, a[href]").each(function (_, element) {
    if (done) return;
    if (element === link) { done = true; return; }
    if (element.tagName !== "p") return;
    var node = $(element);
    var text = node.text().replace(/\\s+/g, " ").trim();
    if (text.length > 60 && !node.find("a[href]").length) parts.push(text);
  });
  return parts.slice(0, 4).join("\\n\\n");
}
`

const PATCHES: Record<string, Patch> = {
  jgarden: {
    version: '1.0.6',
    prepend: SYNOPSIS,
    replace: [['summary:h.prevAll().text().trim()', 'summary:h.prevAll().text().trim()||__synopsis(l,h)']],
  },
}

/** Le code du plugin avec son correctif, s'il en a un pour cette version. */
export function patched(id: string, version: string, code: string): string {
  const patch = PATCHES[id]
  if (!patch || patch.version !== version) return code
  if (!patch.replace.every(([from]) => code.split(from).length === 2)) return code
  let result = code
  for (const [from, to] of patch.replace) result = result.replace(from, () => to)
  return `${patch.prepend ?? ''}${result}`
}
