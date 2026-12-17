// Où l'application range ses fichiers, sur Linux comme sur Windows.
import path from 'node:path'

/**
 * La configuration suit le dossier standard d'Electron (~/.config, %APPDATA%).
 * Le cache, lui, ne doit ni se synchroniser ni se sauvegarder avec le profil.
 */
export function cacheRoot(appName: string, platform: string, env: Record<string, string | undefined>, home: string): string {
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
    return path.win32.join(base, appName, 'Cache')
  }
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Caches', appName)
  return path.posix.join(env.XDG_CACHE_HOME || path.posix.join(home, '.cache'), appName)
}

/** Dossiers visibles de l'utilisateur, dans ses Documents (localisés par le système). */
export const userDirs = (documents: string, join: (...parts: string[]) => string = path.join) => ({
  downloads: join(documents, 'Bunyomi'),
  backups: join(documents, 'Bunyomi', 'Sauvegardes'),
})

/** Anciens noms du dossier de données : on y reprend le profil existant au lieu d'en recommencer un. */
export const LEGACY_DATA_NAMES = ['Kotatsu Desktop']

/** Le fichier qui fait d'un dossier un profil : Chromium crée le dossier lui-même avant que notre code ne tourne. */
const PROFILE_MARKER = 'library.db'

/**
 * Reprend le profil d'une version qui portait un autre nom.
 * Les éléments de l'ancien dossier passent dans le nouveau, sauf ceux que Chromium y a déjà recréés ;
 * le reste de l'ancien dossier, qui n'est que du cache du navigateur, est supprimé.
 * Renvoie le dossier à utiliser : le nouveau une fois le profil déplacé, l'ancien si le déplacement échoue.
 */
export function adoptLegacyData(
  target: string,
  legacy: string[],
  fs: {
    exists(p: string): boolean
    list(dir: string): string[]
    move(from: string, to: string): void
    remove(p: string): void
  },
  join: (...parts: string[]) => string = path.join,
): string {
  if (fs.exists(join(target, PROFILE_MARKER))) return target
  const found = legacy.find((p) => p !== target && fs.exists(join(p, PROFILE_MARKER)))
  if (!found) return target
  try {
    // La bibliothèque d'abord : si elle ne passe pas, on reste sur l'ancien dossier
    fs.move(join(found, PROFILE_MARKER), join(target, PROFILE_MARKER))
  } catch {
    return found
  }
  for (const name of fs.list(found)) {
    if (fs.exists(join(target, name))) continue
    try {
      fs.move(join(found, name), join(target, name))
    } catch {
      // Un élément qui ne passe pas reste dans l'ancien dossier, qu'on ne supprime alors pas
      return target
    }
  }
  try {
    fs.remove(found)
  } catch {
    // Un reste de cache n'empêche pas de travailler
  }
  return target
}
