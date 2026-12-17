import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import path from 'node:path'

const env = path.join(import.meta.dirname, '..', '.env')
if (existsSync(env)) process.loadEnvFile(env)

await build({
  entryPoints: ['electron/main.ts', 'electron/preload.ts'],
  outdir: 'dist-electron',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron', 'electron-updater'],
  // Les identifiants de client sont publics (ils figurent dans l'adresse de connexion) ; un secret n'est jamais intégré
  define: {
    'process.env.ANILIST_CLIENT_ID': JSON.stringify(process.env.ANILIST_CLIENT_ID ?? ''),
    'process.env.MAL_CLIENT_ID': JSON.stringify(process.env.MAL_CLIENT_ID ?? ''),
    'process.env.MANGABAKA_CLIENT_ID': JSON.stringify(process.env.MANGABAKA_CLIENT_ID ?? ''),
  },
  sourcemap: true,
  logLevel: 'warning',
})

// Les plugins de sources de romans tournent dans leur propre processus, sans accès aux fichiers
await build({
  entryPoints: ['electron/plugins/host.ts'],
  outfile: 'dist-electron/plugin-host.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  minify: true,
  // Plus d'un mégaoctet de lecture d'adresses et d'encodages que les plugins n'utilisent pas
  alias: { undici: './electron/plugins/unused.cjs', 'encoding-sniffer': './electron/plugins/unused.cjs' },
  logLevel: 'warning',
})
