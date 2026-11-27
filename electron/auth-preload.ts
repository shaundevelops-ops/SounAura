import { contextBridge, ipcRenderer } from 'electron'

type AuthCompletionResult =
  | { ok: true; userId: string; expiresAt?: string }
  | {
      ok: false
      code: string
      message: string
      retryable: boolean
    }

contextBridge.exposeInMainWorld('sounauraAuth', {
  complete: (accessToken: string): Promise<AuthCompletionResult> => {
    if (
      typeof accessToken !== 'string' ||
      accessToken.length < 20 ||
      accessToken.length > 8192
    ) {
      return Promise.resolve({
        ok: false,
        code: 'INVALID_SESSION',
        message: 'A valid sign-in session is required.',
        retryable: false,
      })
    }

    return ipcRenderer.invoke('auth:complete', accessToken) as Promise<AuthCompletionResult>
  },

  close: () => {
    ipcRenderer.send('auth:close')
  },
})
