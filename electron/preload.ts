import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('bunyomi', {
  invoke: (method: string, args: unknown[]) => ipcRenderer.invoke('api', method, args),
  on: (listener: (event: string, payload: unknown) => void) => {
    const handler = (_: unknown, event: string, payload: unknown) => listener(event, payload)
    ipcRenderer.on('event', handler)
    return () => void ipcRenderer.removeListener('event', handler)
  },
})
