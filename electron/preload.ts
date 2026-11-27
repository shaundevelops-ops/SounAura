import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

type IslandState = 'compact' | 'expanded' | 'hidden'
type MediaCommand = 'playPause' | 'next' | 'previous'

const sub = <T,>(channel: string, cb: (v: T) => void) => {
  const listener = (_e: IpcRendererEvent, v: T) => cb(v)

  ipcRenderer.on(channel, listener)

  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  setState: (state: IslandState) => {
    if (
      state === 'compact' ||
      state === 'expanded' ||
      state === 'hidden'
    ) {
      ipcRenderer.send('island:set-state', state)
    }
  },

  onIslandState: (cb: (s: IslandState) => void) =>
    sub('island:state', cb),

  controlMedia: (
    command: MediaCommand,
    sourceAppUserModelId: string,
  ) => {
  
   const allowed: MediaCommand[] = ['playPause', 'next', 'previous']

   if (
     allowed.includes(command) &&
     typeof sourceAppUserModelId === 'string' &&
     sourceAppUserModelId.trim()
   ) {
     ipcRenderer.send('media:control', {
       command,
       sourceAppUserModelId,
     })
   }
 },

seekTo: (
  positionMs: number,
  sourceAppUserModelId: string,
) => {
  if (
    Number.isFinite(positionMs) &&
    positionMs >= 0 &&
    typeof sourceAppUserModelId === 'string' &&
    sourceAppUserModelId.trim()
  ) {
    ipcRenderer.send('media:seek', {
      positionMs,
      sourceAppUserModelId,
    })
  }
},

  getMediaSessions: async (): Promise<unknown[]> => {
    try {
      const sessions: unknown =
        await ipcRenderer.invoke('media:get-sessions')

      return Array.isArray(sessions) ? sessions : []
    } catch {
      return []
    }
  },

  onMediaSessions: (cb: (s: unknown[]) => void) =>
    sub('media:sessions', (v: unknown) =>
      cb(Array.isArray(v) ? v : []),
    ),

  getSettings: (): Promise<unknown> =>
    ipcRenderer.invoke('settings:get'),

  setSettings: (patch: Record<string, unknown>) =>
    ipcRenderer.send('settings:set', patch),

  onSettings: (cb: (s: unknown) => void) =>
    sub('settings:changed', cb),

  sendPalette: (p: unknown) =>
    ipcRenderer.send('palette:update', p),

  onLevels: (cb: (l: unknown) => void) =>
    sub('levels:frame', cb),

  signOut: () => ipcRenderer.send('auth:sign-out'),

  quit: () => ipcRenderer.send('app:quit'),
}

contextBridge.exposeInMainWorld('sounaura', api)