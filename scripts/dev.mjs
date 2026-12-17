// Serveur Next avec rechargement à chaud, puis Electron pointé dessus.
import { spawn } from 'node:child_process'

const port = process.env.PORT ?? '3000'
const url = `http://127.0.0.1:${port}/`
const run = (command, args, env = {}) =>
  spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' })

await import('./electron.mjs')
const next = run('npx', ['next', 'dev', '--hostname', '127.0.0.1', '--port', port])
let electron
const stop = () => {
  next.kill()
  electron?.kill()
  process.exit()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
next.on('exit', stop)

for (;;) {
  try {
    await fetch(url)
    break
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
}
electron = run('npx', ['electron', '.'], { BUNYOMI_DEV_URL: url })
electron.on('exit', stop)
