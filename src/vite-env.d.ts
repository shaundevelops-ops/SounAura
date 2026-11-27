/// <reference types="vite/client" />

import type {
  IslandState,
  LevelsFrame,
  MediaCommand,
  OverlayInit,
  Palette,
  Settings,
} from './shared/types'

declare global {
  interface SounauraMediaSession {
    id: string
    sourceAppUserModelId: string
    sourceAppDisplayName?: string
    title?: string
    artist?: string
    albumTitle?: string
    playbackStatus: string
    timeline?: {
      positionMs?: number
      durationMs?: number
    }
    controls?: {
      canPlay: boolean
      canPause: boolean
      canSkipNext: boolean
      canSkipPrevious: boolean
    }
    thumbnail?: string
  }

  interface Window {
    sounaura: {
      setState: (state: IslandState) => void
      onIslandState: (cb: (state: IslandState) => void) => () => void

      controlMedia: (
        command: MediaCommand,
        sourceAppUserModelId: string,
      ) => void

      seekTo: (
        positionMs: number,
        sourceAppUserModelId: string,
      ) => void

      getMediaSessions: () => Promise<SounauraMediaSession[]>

      onMediaSessions: (
        cb: (sessions: SounauraMediaSession[]) => void
      ) => () => void

      getSettings: () => Promise<Settings>
      setSettings: (patch: Partial<Settings>) => void
      onSettings: (cb: (settings: Settings) => void) => () => void

      sendPalette: (palette: Palette) => void
      onLevels: (cb: (frame: LevelsFrame) => void) => () => void

      signOut: () => void
      quit: () => void
    }

    sounauraAuth: {
      complete: (accessToken: string) => Promise<
        | { ok: true; userId: string; expiresAt?: string }
        | { ok: false; code: string; message: string; retryable: boolean }
      >
      close: () => void
    }

    sounauraOverlay: {
      getInit: () => Promise<OverlayInit>

      onSettings: (s: (settings: Settings) => void) => () => void
      onPalette: (cb: (palette: Palette) => void) => () => void
      onPlaying: (cb: (playing: boolean) => void) => () => void

      getSystemAudioSource: () => Promise<{
        id: string
        name: string
      } | null>

      sendLevels: (frame: LevelsFrame) => void
    }
  }
}

export {}