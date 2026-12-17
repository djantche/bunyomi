// Mangas et romans : le type d'une fiche et l'espace de la bibliothèque qui l'affiche.
import type { Kind, Settings } from './types.ts'

/** Un fichier EPUB ou PDF local est un roman ; une fiche en ligne en est un quand sa source est déclarée comme telle. */
export function kindOf(manga: { source: string; url: string }, novelSources: ReadonlySet<string>): Kind {
  // Les sources installées depuis le dépôt de LNReader ne publient que des romans
  if (manga.source.startsWith('plugin:')) return 'novel'
  if (manga.source === 'LOCAL') return /\.(epub|pdf)$/i.test(manga.url) ? 'novel' : 'manga'
  return novelSources.has(manga.source) ? 'novel' : 'manga'
}

/** L'espace affiché ; null quand mangas et romans sont mélangés. */
export function spaceOf(settings: Pick<Settings, 'separateNovels' | 'space'>): Kind | null {
  return settings.separateNovels ? settings.space : null
}

export const inSpace = (kind: Kind, space: Kind | null): boolean => space === null || kind === space

/** Une source de romans n'a sa place que dans l'espace des romans, les autres que dans celui des mangas. */
export const sourceInSpace = (contentType: string, space: Kind | null): boolean =>
  inSpace(contentType === 'NOVEL' ? 'novel' : 'manga', space)
