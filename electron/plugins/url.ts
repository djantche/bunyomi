// Repris de LNReader (licence MIT) : une adresse est-elle absolue ?
export const isUrlAbsolute = (url: string): boolean => {
  if (url) {
    if (url.indexOf('//') === 0) return true // sans protocole : absolue
    if (url.indexOf('://') === -1) return false
    if (url.indexOf('.') === -1) return false
    if (url.indexOf('/') === -1) return false
    if (url.indexOf(':') > url.indexOf('/')) return false
    if (url.indexOf('://') < url.indexOf('.')) return true
  }
  return false
}
