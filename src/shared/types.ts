// Shared between the Electron main process, the island UI and the aura overlay.

export type AuraMode = 'aura' | 'pulse' | 'spectrum' | 'wave' | 'prism' | 'ambient'
export type ThemeId = 'album' | 'violet' | 'ocean' | 'sunset' | 'neon' | 'forest' | 'mono'

export interface Palette {
  primary: string
  secondary: string
  accent: string
}

export interface Settings {
  effectsEnabled: boolean
  mode: AuraMode
  theme: ThemeId
  /** 0.2 – 1.6 : brightness / reactivity of the aura */
  intensity: number
  /** 0.5 – 1.6 : how far the light bleeds into the screen */
  thickness: number
  hueCycle: boolean
  allDisplays: boolean
  /** Fade the aura out completely while music is paused. */
  autoHideWhenPaused: boolean
  /** Briefly show the island when the track changes while it is hidden. */
  peekOnTrackChange: boolean
  launchAtLogin: boolean
  /** Manual lyric sync nudge in milliseconds. */
  lyricsOffsetMs: number
}

export const DEFAULT_SETTINGS: Settings = {
  effectsEnabled: true,
  mode: 'aura',
  theme: 'album',
  intensity: 1,
  thickness: 1,
  hueCycle: false,
  allDisplays: false,
  autoHideWhenPaused: true,
  peekOnTrackChange: true,
  launchAtLogin: false,
  lyricsOffsetMs: 0,
}

export const AURA_MODES: { id: AuraMode; label: string; hint: string }[] = [
  { id: 'aura', label: 'Aura', hint: 'Living light that drifts around your screen' },
  { id: 'pulse', label: 'Pulse', hint: 'Shockwaves on every beat' },
  { id: 'spectrum', label: 'Spectrum', hint: 'Soft frequency glow rising from the edge' },
  { id: 'wave', label: 'Wave', hint: 'Liquid light that flows with the music' },
  { id: 'prism', label: 'Prism', hint: 'A rotating ring of colour around the display' },
  { id: 'ambient', label: 'Ambient', hint: 'Calm, low-key glow. Easy on the eyes' },
]

export const THEMES: { id: ThemeId; label: string; palette: Palette | null }[] = [
  { id: 'album', label: 'Album', palette: null },
  { id: 'violet', label: 'Violet', palette: { primary: '#8b5cf6', secondary: '#06b6d4', accent: '#c084fc' } },
  { id: 'ocean', label: 'Ocean', palette: { primary: '#0ea5e9', secondary: '#22d3ee', accent: '#6366f1' } },
  { id: 'sunset', label: 'Sunset', palette: { primary: '#fb7185', secondary: '#f59e0b', accent: '#e879f9' } },
  { id: 'neon', label: 'Neon', palette: { primary: '#f0abfc', secondary: '#22d3ee', accent: '#a3e635' } },
  { id: 'forest', label: 'Forest', palette: { primary: '#34d399', secondary: '#a3e635', accent: '#2dd4bf' } },
  { id: 'mono', label: 'Mono', palette: { primary: '#e5e7eb', secondary: '#9ca3af', accent: '#ffffff' } },
]

export const DEFAULT_PALETTE: Palette = THEMES[1].palette as Palette

export type MediaCommand =
  | 'play'
  | 'pause'
  | 'playPause'
  | 'next'
  | 'previous'
  | 'seekForward'
  | 'seekBackward'
  
export type IslandState = 'compact' | 'expanded' | 'hidden'

/** Audio analysis frame relayed from the overlay to the island (≈20 Hz). */
export interface LevelsFrame {
  bands: number[] // 16 log-spaced bands, 0..1
  energy: number
  beat: number
  source: 'live' | 'simulated' | 'idle'
}

export interface OverlayInit {
  settings: Settings
  palette: Palette
  playing: boolean
  isPrimary: boolean
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}
