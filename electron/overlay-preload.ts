import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

const sub = <T,>(channel: string, cb: (v: T) => void) => {
  const listener = (_e: IpcRendererEvent, v: T) => cb(v)
  ipcRenderer.on(channel, listener)
  return () => { ipcRenderer.removeListener(channel, listener) }
}

contextBridge.exposeInMainWorld('sounauraOverlay', {
  getInit: (): Promise<unknown> => ipcRenderer.invoke('overlay:init'),
  onSettings: (cb: (s: unknown) => void) => sub('settings:changed', cb),
  onPalette: (cb: (p: unknown) => void) => sub('overlay:palette', cb),
  onPlaying: (cb: (p: boolean) => void) => sub('overlay:playing', cb),
  getSystemAudioSource: (): Promise<unknown> => ipcRenderer.invoke('audio:get-source'),
  sendLevels: (frame: unknown) => ipcRenderer.send('levels:update', frame),
})
