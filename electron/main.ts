import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  Menu,
  nativeImage,
  screen,
  session,
  Tray,
  type Display,
} from 'electron'

import {
  onSessionsChanged,
  getAllSessions,
  shutdown,
  type MediaSession,
} from 'windows-media-sessions'

import {
  spawn,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process'

import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'

import { TRAY_ICON_DATA_URL } from './icons'

import {
  AURA_MODES,
  DEFAULT_PALETTE,
  DEFAULT_SETTINGS,
  THEMES,
  clamp,
  type AuraMode,
  type IslandState,
  type LevelsFrame,
  type MediaCommand,
  type Palette,
  type Settings,
  type ThemeId,
} from '../src/shared/types'


// ============================================================
// PATHS
// ============================================================

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const APP_ROOT = path.join(__dirname, '..')

process.env.APP_ROOT = APP_ROOT

export const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL

export const MAIN_DIST = path.join(APP_ROOT, 'dist-electron')

export const RENDERER_DIST = path.join(APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
  ? path.join(APP_ROOT, 'public')
  : RENDERER_DIST


// ============================================================
// WINDOWS MEDIA BACKEND
// ============================================================

if (app.isPackaged) {
  process.env.WINDOWS_MEDIA_SESSIONS_BACKEND = path.join(
    process.resourcesPath,
    'app.asar.unpacked',
    'node_modules',
    'windows-media-sessions',
    'bin',
    'win-x64',
    'windows-media-sessions-backend.exe',
  )
}


// ============================================================
// SINGLE INSTANCE
// ============================================================

const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
}


// ============================================================
// GLOBAL STATE
// ============================================================

let mainWindow: BrowserWindow | null = null
let authWindow: BrowserWindow | null = null
let tray: Tray | null = null

let isAuthorized = false
let authorizedStartupComplete = false
let signOutRequested = false
let authVerificationInFlight: { token: string; promise: Promise<AuthVerificationResult> } | null = null

const overlays = new Map<number, BrowserWindow>()
const overlayPrimary = new Map<number, boolean>()

let currentState: IslandState = 'compact'

let latestSessions: MediaSession[] = []

let stopMediaListener: (() => void) | null = null

let animationTimer: ReturnType<typeof setTimeout> | null = null

let edgeTimer: ReturnType<typeof setInterval> | null = null

let edgeTriggered = false

let peekTimer: ReturnType<typeof setTimeout> | null = null

let peeking = false

let lastTrackKey = ''

let lastPlaying = false

let palette: Palette = DEFAULT_PALETTE

let settings: Settings = { ...DEFAULT_SETTINGS }

let isShuttingDown = false
let shutdownStarted = false
let shutdownComplete = false

type AuthVerificationResult =
  | { ok: true; userId: string; expiresAt?: string }
  | {
      ok: false
      code:
        | 'INVALID_SESSION'
        | 'EMAIL_UNCONFIRMED'
        | 'NO_LICENSE'
        | 'LICENSE_EXPIRED'
        | 'LICENSE_REVOKED'
        | 'NETWORK_ERROR'
        | 'SERVER_ERROR'
        | 'CONFIGURATION_ERROR'
      message: string
      retryable: boolean
    }

const SUPABASE_URL = __SOUNAURA_SUPABASE_URL__.replace(/\/$/, '')
const SUPABASE_ANON_KEY = __SOUNAURA_SUPABASE_KEY__

async function requestSupabaseJson(
  url: string,
  init: RequestInit,
  timeoutMs = 12_000,
): Promise<{ response: Response; body: Record<string, unknown> | null }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    const body = await response.json().catch(() => null) as Record<string, unknown> | null
    return { response, body }
  } finally {
    clearTimeout(timer)
  }
}

async function verifySupabaseAccessToken(
  accessToken: string,
): Promise<AuthVerificationResult> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return {
      ok: false,
      code: 'CONFIGURATION_ERROR',
      message: 'SounAura authentication is not configured. Please reinstall or contact support.',
      retryable: false,
    }
  }

  if (typeof accessToken !== 'string' || accessToken.length < 20 || accessToken.length > 8192) {
    return {
      ok: false,
      code: 'INVALID_SESSION',
      message: 'Your sign-in session is invalid. Please sign in again.',
      retryable: false,
    }
  }

  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  }

  try {
    const userResult = await requestSupabaseJson(
      `${SUPABASE_URL}/auth/v1/user`,
      { method: 'GET', headers },
    )

    if (userResult.response.status === 401 || userResult.response.status === 403) {
      return {
        ok: false,
        code: 'INVALID_SESSION',
        message: 'Your session has expired. Please sign in again.',
        retryable: false,
      }
    }

    if (!userResult.response.ok) {
      return {
        ok: false,
        code: 'SERVER_ERROR',
        message: 'SounAura could not verify your account right now. Please try again.',
        retryable: true,
      }
    }

    const user = userResult.body
    if (!user || typeof user.id !== 'string') {
      return {
        ok: false,
        code: 'INVALID_SESSION',
        message: 'Supabase returned an invalid account session. Please sign in again.',
        retryable: false,
      }
    }

    if (!user.email_confirmed_at && !user.confirmed_at) {
      return {
        ok: false,
        code: 'EMAIL_UNCONFIRMED',
        message: 'Please confirm your email address before using SounAura.',
        retryable: false,
      }
    }

    const licenseResult = await requestSupabaseJson(
      `${SUPABASE_URL}/functions/v1/validate-license`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      },
    )

    if (licenseResult.response.status === 401 || licenseResult.response.status === 403) {
      return {
        ok: false,
        code: 'INVALID_SESSION',
        message: 'Your session could not be authenticated. Please sign in again.',
        retryable: false,
      }
    }

    if (!licenseResult.response.ok) {
      return {
        ok: false,
        code: 'SERVER_ERROR',
        message: 'The beta licensing service is temporarily unavailable. Please retry.',
        retryable: true,
      }
    }

    const license = licenseResult.body
    if (license?.valid === true) {
      return {
        ok: true,
        userId: user.id,
        expiresAt: typeof license.expires_at === 'string'
          ? license.expires_at
          : undefined,
      }
    }

    switch (license?.reason) {
      case 'NO_LICENSE':
        return {
          ok: false,
          code: 'NO_LICENSE',
          message: 'Your account does not have an active beta license. Activate an invitation code to continue.',
          retryable: false,
        }
      case 'EXPIRED':
        return {
          ok: false,
          code: 'LICENSE_EXPIRED',
          message: 'Your SounAura beta license has expired.',
          retryable: false,
        }
      case 'REVOKED':
        return {
          ok: false,
          code: 'LICENSE_REVOKED',
          message: 'Your SounAura beta license has been revoked.',
          retryable: false,
        }
      default:
        return {
          ok: false,
          code: 'SERVER_ERROR',
          message: 'The beta licensing service returned an unexpected response. Please retry.',
          retryable: true,
        }
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'AbortError'
    console.warn('[SOUNAURA AUTH] Supabase verification failed:', error)
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      message: timedOut
        ? 'The authentication request timed out. Check your connection and retry.'
        : 'Could not reach Supabase. Check your internet connection and retry.',
      retryable: true,
    }
  }
}

function isAuthenticationWindowSender(
  event: IpcMainEvent | IpcMainInvokeEvent,
): boolean {
  return Boolean(
    authWindow &&
    !authWindow.isDestroyed() &&
    event.sender === authWindow.webContents &&
    event.senderFrame === authWindow.webContents.mainFrame,
  )
}

async function completeAuthentication(
  accessToken: string,
): Promise<AuthVerificationResult> {
  if (authVerificationInFlight) {
    if (authVerificationInFlight.token === accessToken) {
      return authVerificationInFlight.promise
    }
    return {
      ok: false,
      code: 'SERVER_ERROR',
      message: 'Another sign-in verification is already in progress. Please wait.',
      retryable: true,
    }
  }

  const promise = verifySupabaseAccessToken(accessToken)
  authVerificationInFlight = { token: accessToken, promise }

  try {
    const result = await promise
    if (result.ok) {
      isAuthorized = true
      startAuthorizedApp()
      const authenticatedWindow = authWindow
      setTimeout(() => {
        if (authenticatedWindow && !authenticatedWindow.isDestroyed()) {
          authenticatedWindow.close()
        }
      }, 250).unref()
    }
    return result
  } finally {
    if (authVerificationInFlight?.promise === promise) {
      authVerificationInFlight = null
    }
  }
}

const ISLAND_SIZES = {
  compact: {
    width: 400,
    height: 96,
  },
  expanded: {
    width: 460,
    height: 660,
  },
} as const


// ============================================================
// SETTINGS
// ============================================================

const settingsFile = () =>
  path.join(app.getPath('userData'), 'settings.json')

let saveTimer: ReturnType<typeof setTimeout> | null = null


function sanitize(
  input: unknown,
  base: Settings,
): Settings {
  const s = { ...base }

  if (!input || typeof input !== 'object') {
    return s
  }

  const p = input as Record<string, unknown>

  const bool = (key: keyof Settings) => {
    if (typeof p[key] === 'boolean') {
      (s as Record<string, unknown>)[key] = p[key]
    }
  }

  bool('effectsEnabled')
  bool('hueCycle')
  bool('allDisplays')
  bool('autoHideWhenPaused')
  bool('peekOnTrackChange')
  bool('launchAtLogin')

  if (AURA_MODES.some((m) => m.id === p.mode)) {
    s.mode = p.mode as AuraMode
  }

  if (THEMES.some((t) => t.id === p.theme)) {
    s.theme = p.theme as ThemeId
  }

  if (
    typeof p.intensity === 'number' &&
    Number.isFinite(p.intensity)
  ) {
    s.intensity = clamp(p.intensity, 0.2, 1.6)
  }

  if (
    typeof p.thickness === 'number' &&
    Number.isFinite(p.thickness)
  ) {
    s.thickness = clamp(p.thickness, 0.5, 1.6)
  }

  if (
    typeof p.lyricsOffsetMs === 'number' &&
    Number.isFinite(p.lyricsOffsetMs)
  ) {
    s.lyricsOffsetMs = clamp(
      Math.round(p.lyricsOffsetMs),
      -5000,
      5000,
    )
  }

  return s
}


function loadSettings() {
  try {
    settings = sanitize(
      JSON.parse(fs.readFileSync(settingsFile(), 'utf8')),
      DEFAULT_SETTINGS,
    )
  } catch {
    settings = { ...DEFAULT_SETTINGS }
  }
}


function saveSettingsSoon() {
  if (saveTimer) {
    clearTimeout(saveTimer)
  }

  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(
        settingsFile(),
        JSON.stringify(settings, null, 2),
      )
    } catch (error) {
      console.error(
        '[SOUNAURA] Could not save settings:',
        error,
      )
    }

    saveTimer = null
  }, 300)
}


function applySettings(
  patch: unknown,
  from?: Electron.WebContents,
) {
  const before = settings

  settings = sanitize(patch, settings)

  saveSettingsSoon()

  for (const win of [mainWindow, ...overlays.values()]) {
    if (
      win &&
      !win.isDestroyed() &&
      win.webContents !== from
    ) {
      win.webContents.send(
        'settings:changed',
        settings,
      )
    }
  }

  if (
    before.effectsEnabled !== settings.effectsEnabled ||
    before.allDisplays !== settings.allDisplays
  ) {
    syncOverlays()
  }

  if (
    before.launchAtLogin !== settings.launchAtLogin &&
    app.isPackaged
  ) {
    app.setLoginItemSettings({
      openAtLogin: settings.launchAtLogin,
    })
  }

  rebuildTray()
}


// ============================================================
// ISLAND WINDOW POSITIONING
// ============================================================

function getTargetPosition(width: number) {
  const display = mainWindow
    ? screen.getDisplayMatching(mainWindow.getBounds())
    : screen.getPrimaryDisplay()

  const { workArea } = display

  return {
    x: Math.round(
      workArea.x + (workArea.width - width) / 2,
    ),
    y: workArea.y + 16,
  }
}


function sizeFor(state: 'compact' | 'expanded') {
  const size: {
    width: number
    height: number
  } = {
    ...ISLAND_SIZES[state],
  }

  const display = mainWindow
    ? screen.getDisplayMatching(mainWindow.getBounds())
    : screen.getPrimaryDisplay()

  size.height = Math.min(
    size.height,
    display.workArea.height - 40,
  )

  size.width = Math.min(
    size.width,
    display.workArea.width - 20,
  )

  return size
}


// ============================================================
// WINDOW ANIMATION
// ============================================================

function stopAnimation() {
  if (animationTimer !== null) {
    clearTimeout(animationTimer)
    animationTimer = null
  }
}


function animateWindow(
  width: number,
  height: number,
) {
  if (!mainWindow || mainWindow.isDestroyed()) return

  stopAnimation()

  const win = mainWindow

  const start = win.getBounds()

  const target = getTargetPosition(width)

  const startTime = performance.now()

  const duration = 420

  let lastBounds = { ...start }

  const smoothStep = (t: number) =>
    t * t * (3 - 2 * t)

  const step = () => {
    if (win.isDestroyed() || mainWindow !== win) {
      stopAnimation()
      return
    }

    const elapsed = performance.now() - startTime

    const progress = Math.min(
      elapsed / duration,
      1,
    )

    const eased = smoothStep(progress)

    const nextBounds = {
      x: Math.round(
        start.x + (target.x - start.x) * eased,
      ),
      y: Math.round(
        start.y + (target.y - start.y) * eased,
      ),
      width: Math.round(
        start.width + (width - start.width) * eased,
      ),
      height: Math.round(
        start.height + (height - start.height) * eased,
      ),
    }

    if (
      nextBounds.x !== lastBounds.x ||
      nextBounds.y !== lastBounds.y ||
      nextBounds.width !== lastBounds.width ||
      nextBounds.height !== lastBounds.height
    ) {
      win.setBounds(nextBounds)

      lastBounds = nextBounds
    }

    if (progress < 1) {
      animationTimer = setTimeout(step, 16)
    } else {
      animationTimer = null
    }
  }

  step()
}


// ============================================================
// ISLAND STATE
// ============================================================

function setIslandState(
  state: IslandState,
  fromUser = true,
) {
  if (!isAuthorized) {
    createAuthWindow()
    return
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return
  }

  if (fromUser) {
    cancelPeek()
  }

  currentState = state

  const win = mainWindow

  if (state === 'hidden') {
    stopAnimation()

    win.hide()
  } else {
    const size = sizeFor(state)

    if (!win.isVisible()) {
      stopAnimation()

      win.setBounds({
        ...getTargetPosition(size.width),
        ...size,
      })

      win.showInactive()

      win.setAlwaysOnTop(true, 'screen-saver')
    } else {
      animateWindow(
        size.width,
        size.height,
      )
    }
  }

  if (!win.isDestroyed()) {
    win.webContents.send(
      'island:state',
      state,
    )
  }

  rebuildTray()
}


function cancelPeek() {
  if (peekTimer) {
    clearTimeout(peekTimer)
    peekTimer = null
  }

  peeking = false
}


function peekIsland() {
  if (
    currentState !== 'hidden' ||
    !settings.peekOnTrackChange
  ) {
    return
  }

  setIslandState('compact', false)

  peeking = true

  peekTimer = setTimeout(() => {
    if (
      peeking &&
      currentState === 'compact'
    ) {
      setIslandState('hidden', false)
    }

    peeking = false
    peekTimer = null
  }, 5000)
}


// ============================================================
// MAIN ISLAND WINDOW
// ============================================================

function createWindow() {
  if (!isAuthorized) {
    createAuthWindow()
    return
  }

  if (mainWindow && !mainWindow.isDestroyed()) {
    if (currentState === 'hidden') {
      setIslandState('compact')
    } else {
      mainWindow.showInactive()
    }

    return
  }

  const size = sizeFor('compact')

  const win = new BrowserWindow({
    ...getTargetPosition(size.width),
    ...size,

    frame: false,
    transparent: true,
    backgroundColor: '#00000000',

    alwaysOnTop: true,
    skipTaskbar: true,

    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,

    hasShadow: false,
    autoHideMenuBar: true,

    show: false,

    icon: nativeImage.createFromDataURL(
      TRAY_ICON_DATA_URL,
    ),

    webPreferences: {
      preload: path.join(
        __dirname,
        'preload.mjs',
      ),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })

  mainWindow = win

  win.setMenuBarVisibility(false)

  win.setAlwaysOnTop(true, 'screen-saver')

  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
  })

  const showIsland = () => {
    if (
      win.isDestroyed() ||
      mainWindow !== win ||
      currentState === 'hidden'
    ) {
      return
    }

    const targetSize = sizeFor(currentState)

    win.setBounds({
      ...getTargetPosition(targetSize.width),
      ...targetSize,
    })

    if (!win.isVisible()) {
      win.showInactive()
    }

    win.setAlwaysOnTop(true, 'screen-saver')

    console.log(
      '[SOUNAURA] Island window shown:',
      currentState,
    )
  }

  win.once('ready-to-show', showIsland)

  win.webContents.on('did-finish-load', () => {
    if (
      win.isDestroyed() ||
      mainWindow !== win
    ) {
      return
    }

    sendSessions()

    win.webContents.send(
      'island:state',
      currentState,
    )

    showIsland()
  })

  win.webContents.on(
    'did-fail-load',
    (_event, code, description) => {
      console.error(
        '[SOUNAURA] Renderer failed to load:',
        code,
        description,
      )
    },
  )

  win.on('closed', () => {
    if (mainWindow === win) {
      stopAnimation()
      mainWindow = null
    }
  })

  win.webContents.setWindowOpenHandler(() => ({
    action: 'deny',
  }))

  if (VITE_DEV_SERVER_URL) {
    void win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    void win.loadFile(
      path.join(RENDERER_DIST, 'index.html'),
    )
  }
}

function startAuthorizedApp() {
  if (!isAuthorized || authorizedStartupComplete || isShuttingDown) {
    return
  }

  authorizedStartupComplete = true

  createWindow()
  syncOverlays()
  createTray()
  registerShortcuts()
  startEdgeDetection()

  void startMusicDetection()
  ensureMediaHost()

  screen.on('display-added', handleDisplaysChanged)
  screen.on('display-removed', handleDisplaysChanged)
  screen.on('display-metrics-changed', handleDisplaysChanged)

  console.log('[SOUNAURA] Application initialized')
}

// ============================================================
// AUTHENTICATION WINDOW
// ============================================================

function createAuthWindow() {
  if (authWindow && !authWindow.isDestroyed()) {
    authWindow.focus()
    return
  }

  const win = new BrowserWindow({
    width: 540,
    height: 650,

    minWidth: 420,
    minHeight: 520,

    title: 'SounAura — Account',

    frame: true,
    transparent: false,
    backgroundColor: '#08080d',

    resizable: true,
    maximizable: false,
    minimizable: true,

    show: false,

    autoHideMenuBar: true,

    icon: nativeImage.createFromDataURL(
      TRAY_ICON_DATA_URL,
    ),

    webPreferences: {
      preload: path.join(__dirname, 'auth-preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  authWindow = win

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show()
      win.focus()
    }
  })

  win.on('closed', () => {
    if (authWindow === win) {
      authWindow = null
    }
    if (!isAuthorized && !isShuttingDown) {
      app.quit()
    }
  })

  win.webContents.setWindowOpenHandler(() => ({
    action: 'deny',
  }))

  if (VITE_DEV_SERVER_URL) {
    void win.loadURL(`${VITE_DEV_SERVER_URL}/auth.html`)
  } else {
    void win.loadFile(
      path.join(RENDERER_DIST, 'auth.html'),
    )
  }
}

// ============================================================
// AURA OVERLAYS
// ============================================================

function createOverlay(
  display: Display,
  isPrimary: boolean,
) {
  if (!isAuthorized || isShuttingDown) return

  const overlayHtmlPath = path.join(RENDERER_DIST, 'overlay.html')
  const overlayPreloadPath = path.join(__dirname, 'overlay-preload.mjs')

  console.log('[SOUNAURA] Creating screen aura overlay:', {
    displayId: display.id,
    isPrimary,
    bounds: display.bounds,
    packaged: app.isPackaged,
    rendererPath: overlayHtmlPath,
    rendererExists: VITE_DEV_SERVER_URL
      ? 'using Vite dev server'
      : fs.existsSync(overlayHtmlPath),
    preloadPath: overlayPreloadPath,
    preloadExists: fs.existsSync(overlayPreloadPath),
  })

  if (!VITE_DEV_SERVER_URL && !fs.existsSync(overlayHtmlPath)) {
    console.error(
      '[SOUNAURA] Overlay HTML is missing. Expected:',
      overlayHtmlPath,
    )
  }

  if (!fs.existsSync(overlayPreloadPath)) {
    console.error(
      '[SOUNAURA] Overlay preload is missing. Expected:',
      overlayPreloadPath,
    )
  }

  const win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,

    frame: false,
    transparent: true,
    backgroundColor: '#00000000',

    alwaysOnTop: true,
    skipTaskbar: true,

    resizable: false,
    movable: false,
    focusable: false,

    hasShadow: false,
    roundedCorners: false,

    show: false,

    webPreferences: {
      preload: overlayPreloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })

  const wc = win.webContents
  const wcId = wc.id

  overlayPrimary.set(wcId, isPrimary)

  // Capture renderer console output. This is especially useful because the
  // aura runs in a hidden, click-through BrowserWindow rather than the island.
  wc.on('console-message', (_event, level, message, line, sourceId) => {
    console.log('[SOUNAURA Overlay Console]', {
      displayId: display.id,
      level,
      message,
      lineNumber: line,
      sourceId,
    })
  })

  wc.on('did-finish-load', () => {
    console.log('[SOUNAURA] Overlay page loaded:', {
      displayId: display.id,
      isPrimary,
      url: wc.getURL(),
      title: wc.getTitle(),
    })

    // Inspect the actual page after its HTML and module scripts have loaded.
    // This does not modify the renderer or its settings.
    void wc.executeJavaScript(`(() => {
      const canvas = document.getElementById('aura');
      let contextAvailable = false;
      let canvasContextError = null;

      try {
        contextAvailable = !!canvas &&
          !!canvas.getContext &&
          !!canvas.getContext('2d', { alpha: true });
      } catch (error) {
        canvasContextError = String(error);
      }

      const rect = canvas?.getBoundingClientRect();
      const style = canvas ? getComputedStyle(canvas) : null;

      return {
        readyState: document.readyState,
        pageUrl: location.href,
        canvasFound: !!canvas,
        canvasBackingSize: canvas
          ? { width: canvas.width, height: canvas.height }
          : null,
        canvasDisplaySize: rect
          ? { width: rect.width, height: rect.height }
          : null,
        canvasContextAvailable: contextAvailable,
        canvasContextError,
        canvasDisplay: style?.display ?? null,
        canvasVisibility: style?.visibility ?? null,
        canvasOpacity: style?.opacity ?? null,
        overlayBridgeType: typeof window.sounauraOverlay,
        devicePixelRatio: window.devicePixelRatio,
        bodyBackground: getComputedStyle(document.body).backgroundColor,
      };
    })()`)
      .then((diagnostics) => {
        console.log('[SOUNAURA] Overlay page diagnostics:', {
          displayId: display.id,
          ...diagnostics,
        })
      })
      .catch((error) => {
        console.error(
          '[SOUNAURA] Could not inspect overlay page:',
          display.id,
          error,
        )
      })
  })

  wc.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      console.error('[SOUNAURA] Overlay failed to load:', {
        displayId: display.id,
        errorCode,
        errorDescription,
        validatedURL,
        isMainFrame,
      })
    },
  )

  wc.on('render-process-gone', (_event, details) => {
    console.error('[SOUNAURA] Overlay renderer process exited:', {
      displayId: display.id,
      reason: details.reason,
      exitCode: details.exitCode,
    })
  })

  wc.on('unresponsive', () => {
    console.error(
      '[SOUNAURA] Overlay renderer became unresponsive:',
      display.id,
    )
  })

  win.setAlwaysOnTop(true, 'screen-saver')

  win.setIgnoreMouseEvents(true, {
    forward: true,
  })

  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
  })

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return

    win.showInactive()

    console.log('[SOUNAURA] Overlay window shown:', {
      displayId: display.id,
      isPrimary,
      visible: win.isVisible(),
      bounds: win.getBounds(),
      alwaysOnTop: win.isAlwaysOnTop(),
      opacity: win.getOpacity(),
    })
  })

  win.on('show', () => {
    console.log('[SOUNAURA] Overlay show event:', {
      displayId: display.id,
      visible: !win.isDestroyed() && win.isVisible(),
    })
  })

  win.on('closed', () => {
    overlayPrimary.delete(wcId)

    for (const [id, overlay] of overlays) {
      if (overlay === win) {
        overlays.delete(id)
      }
    }

    console.log('[SOUNAURA] Overlay window closed:', {
      displayId: display.id,
      webContentsId: wcId,
    })
  })

  const loadPromise = VITE_DEV_SERVER_URL
    ? win.loadURL(
        new URL(
          'overlay.html',
          VITE_DEV_SERVER_URL,
        ).toString(),
      )
    : win.loadFile(overlayHtmlPath)

  void loadPromise.catch((error) => {
    console.error('[SOUNAURA] Overlay navigation failed:', {
      displayId: display.id,
      url: VITE_DEV_SERVER_URL
        ? new URL('overlay.html', VITE_DEV_SERVER_URL).toString()
        : overlayHtmlPath,
      error,
    })
  })

  overlays.set(display.id, win)
}

function syncOverlays() {
  if (!isAuthorized || isShuttingDown) return

  if (!settings.effectsEnabled) {
    for (const win of overlays.values()) {
      if (!win.isDestroyed()) {
        win.destroy()
      }
    }

    overlays.clear()
    return
  }

  const primary = screen.getPrimaryDisplay()

  const wanted = settings.allDisplays
    ? screen.getAllDisplays()
    : [primary]

  const wantedIds = new Set(
    wanted.map((display) => display.id),
  )

  for (const [id, win] of overlays) {
    if (!wantedIds.has(id)) {
      if (!win.isDestroyed()) {
        win.destroy()
      }

      overlays.delete(id)
    }
  }

  for (const display of wanted) {
    const existing = overlays.get(display.id)

    if (existing && !existing.isDestroyed()) {
      existing.setBounds(display.bounds)
    } else {
      createOverlay(
        display,
        display.id === primary.id,
      )
    }
  }
}


function broadcastPlaying() {
  for (const win of overlays.values()) {
    if (!win.isDestroyed()) {
      win.webContents.send(
        'overlay:playing',
        lastPlaying,
      )
    }
  }
}


// ============================================================
// MEDIA SESSIONS
// ============================================================

function sendSessions() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return
  }

  mainWindow.webContents.send(
    'media:sessions',
    latestSessions,
  )
}


function handleSessions(
  sessions: readonly MediaSession[],
) {
  latestSessions = [...sessions]

  sendSessions()

  const active = latestSessions.find(
    (s) => s.playbackStatus === 'playing',
  )

  const playing = !!active

  if (playing !== lastPlaying) {
    lastPlaying = playing
    broadcastPlaying()
  }

  const key = active
    ? `${active.id}|${active.title ?? ''}|${active.artist ?? ''}`
    : lastTrackKey

  if (
    active &&
    key !== lastTrackKey &&
    lastTrackKey !== ''
  ) {
    peekIsland()
  }

  if (key) {
    lastTrackKey = key
  }
}


async function startMusicDetection() {
  try {
    stopMediaListener = onSessionsChanged((sessions) => {
      if (!isShuttingDown) {
        handleSessions(sessions)
      }
    })

    const initial = await getAllSessions()

    if (!isShuttingDown) {
      handleSessions(initial)
    }

    console.log(
      '[SOUNAURA] Media detection active',
    )
  } catch (error) {
    console.error(
      '[SOUNAURA] Media detection failed:',
      error,
    )
  }
}


// ============================================================
// UNIFIED NATIVE WINDOWS MEDIA CONTROLLER
// ============================================================

type NativeMediaCommand = MediaCommand | 'seek'

let mediaHost: ChildProcessWithoutNullStreams | null = null
let mediaOutputBuffer = ''

// The helper emits one response for every command, in input order.
// Keep unique queue entries so write failures cannot remove the wrong
// request when identical commands are issued rapidly.
const pendingMediaCommands: Array<{ command: NativeMediaCommand }> = []

const MAX_SEEK_POSITION_MS = 900_000_000_000_000

function getMediaExecutablePath() {
  if (app.isPackaged) {
    return path.join(
      process.resourcesPath,
      'media-control',
      'SounauraMediaControl.exe',
    )
  }

  return path.join(
    APP_ROOT,
    'media-control',
    'publish',
    'SounauraMediaControl.exe',
  )
}

function resetMediaHost(host: ChildProcessWithoutNullStreams) {
  if (mediaHost !== host) return

  mediaHost = null
  mediaOutputBuffer = ''
  pendingMediaCommands.length = 0
}

function handleMediaHostOutput(chunk: string) {
  mediaOutputBuffer += chunk

  let newlineIndex = mediaOutputBuffer.indexOf('\n')

  while (newlineIndex !== -1) {
    const line = mediaOutputBuffer.slice(0, newlineIndex).trim()
    mediaOutputBuffer = mediaOutputBuffer.slice(newlineIndex + 1)

    if (line) {
      let result: { ok?: unknown; message?: unknown }

      try {
        result = JSON.parse(line) as {
          ok?: unknown
          message?: unknown
        }
      } catch (error) {
        console.warn(
          '[SOUNAURA] Invalid native media response:',
          line,
          error,
        )
        newlineIndex = mediaOutputBuffer.indexOf('\n')
        continue
      }

      const pending = pendingMediaCommands.shift()
      const command = pending?.command
      const message =
        typeof result.message === 'string'
          ? result.message
          : 'No response message supplied'

      if (result.ok === true) {
        console.log(
          '[SOUNAURA] Native media command successful:',
          command ?? 'unknown',
          message,
        )
      } else if (result.ok === false) {
        console.warn(
          '[SOUNAURA] Native media command rejected:',
          command ?? 'unknown',
          message,
        )
      } else {
        console.warn(
          '[SOUNAURA] Unrecognised native media response:',
          line,
        )
      }
    }

    newlineIndex = mediaOutputBuffer.indexOf('\n')
  }

  // Protect the main process from an unexpectedly chatty/broken helper.
  if (mediaOutputBuffer.length > 1024 * 1024) {
    console.error(
      '[SOUNAURA] Native media output buffer exceeded 1 MiB; resetting it.',
    )
    mediaOutputBuffer = ''
  }
}

function ensureMediaHost(): ChildProcessWithoutNullStreams | null {
  if (isShuttingDown) {
    console.warn('[SOUNAURA] Native media command ignored during shutdown.')
    return null
  }

  if (process.platform !== 'win32') {
    console.error('[SOUNAURA] Native media controls are only supported on Windows.')
    return null
  }

  if (
    mediaHost &&
    mediaHost.exitCode === null &&
    mediaHost.signalCode === null &&
    mediaHost.stdin.writable &&
    !mediaHost.stdin.destroyed
  ) {
    return mediaHost
  }

  // Do not spawn a second helper while an earlier process is still referenced.
  if (mediaHost) {
    console.warn('[SOUNAURA] Previous native media host is not writable; waiting for its exit.')
    return null
  }

  const executable = getMediaExecutablePath()

  if (!fs.existsSync(executable)) {
    console.error(
      '[SOUNAURA] Native media-control executable not found:',
      executable,
    )
    return null
  }

  try {
    console.log('[SOUNAURA] Starting native media-control host:', executable)

    const host = spawn(executable, [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    mediaHost = host
    mediaOutputBuffer = ''
    pendingMediaCommands.length = 0

    host.stdout.setEncoding('utf8')
    host.stderr.setEncoding('utf8')

    host.stdout.on('data', (chunk: string) => {
      if (mediaHost === host) {
        handleMediaHostOutput(chunk)
      }
    })

    host.stderr.on('data', (chunk: string) => {
      const message = chunk.trim()
      if (message) {
        console.error('[SOUNAURA] Native media host stderr:', message)
      }
    })

    host.stdin.on('error', (error) => {
      console.error('[SOUNAURA] Native media host stdin error:', error.message)
      resetMediaHost(host)
    })

    host.on('error', (error) => {
      console.error('[SOUNAURA] Could not start/run native media host:', error.message)
      resetMediaHost(host)
    })

    host.on('exit', (code, signal) => {
      console.log('[SOUNAURA] Native media host exited:', { code, signal })

      if (mediaHost === host) {
        if (mediaOutputBuffer.trim()) {
          console.warn(
            '[SOUNAURA] Discarding incomplete native media response:',
            mediaOutputBuffer,
          )
        }
        resetMediaHost(host)
      }
    })

    console.log('[SOUNAURA] Native media-control host started.')
    return host
  } catch (error) {
    console.error('[SOUNAURA] Native media host initialization failed:', error)
    mediaHost = null
    mediaOutputBuffer = ''
    pendingMediaCommands.length = 0
    return null
  }
}

function sendNativeMediaCommand(
  command: NativeMediaCommand,
  sourceAppUserModelId: string,
  positionMs?: number,
) {
  if (isShuttingDown) {
    console.warn('[SOUNAURA] Media command ignored: application is shutting down.')
    return
  }

  if (
    command !== 'playPause' &&
    command !== 'next' &&
    command !== 'previous' &&
    command !== 'seek'
  ) {
    console.warn('[SOUNAURA] Invalid native media command:', command)
    return
  }

  let payload: {
  command: NativeMediaCommand
  sourceAppUserModelId: string
  positionMs?: number
 }

  if (command === 'seek') {
    if (
      typeof positionMs !== 'number' ||
      !Number.isFinite(positionMs) ||
      positionMs < 0 ||
      positionMs > MAX_SEEK_POSITION_MS
    ) {
      console.warn('[SOUNAURA] Invalid seek position:', positionMs)
      return
    }

    payload = {
      command: 'seek',
      sourceAppUserModelId,
      positionMs: Math.round(positionMs),
    }
  } else {
    payload = { command, sourceAppUserModelId }
  }

  const host = ensureMediaHost()

  if (!host || !host.stdin.writable || host.stdin.destroyed) {
    console.error(
      '[SOUNAURA] Native media host unavailable; command was not sent:',
      command,
    )
    return
  }

  const line = `${JSON.stringify(payload)}\n`
  const pendingEntry = { command }
  pendingMediaCommands.push(pendingEntry)

  try {
    console.log('[SOUNAURA] Sending native command:', line)
    host.stdin.write(line, 'utf8', (error) => {
      if (!error) return

      console.error(
        '[SOUNAURA] Failed writing native media command:',
        command,
        error.message,
      )

      const index = pendingMediaCommands.indexOf(pendingEntry)
      if (index !== -1) pendingMediaCommands.splice(index, 1)

      resetMediaHost(host)
      try {
        if (!host.killed) host.kill()
      } catch (killError) {
        console.error('[SOUNAURA] Could not terminate failed media host:', killError)
      }
    })
  } catch (error) {
    console.error('[SOUNAURA] Could not queue native media command:', command, error)

    const index = pendingMediaCommands.indexOf(pendingEntry)
    if (index !== -1) pendingMediaCommands.splice(index, 1)

    resetMediaHost(host)
    try {
      if (!host.killed) host.kill()
    } catch (killError) {
      console.error('[SOUNAURA] Could not terminate failed media host:', killError)
    }
  }
}

function stopMediaHost() {
  const host = mediaHost

  mediaHost = null
  mediaOutputBuffer = ''
  pendingMediaCommands.length = 0

  if (!host) return

  try {
    if (host.stdin.writable && !host.stdin.destroyed) {
      host.stdin.end()
    }
  } catch (error) {
    console.warn('[SOUNAURA] Native media host stdin shutdown failed:', error)
  }

  // Give the helper a brief opportunity to exit after stdin EOF, but never
  // let a stuck native process hold up Electron's application shutdown.
  const forceKillTimer = setTimeout(() => {
    try {
      if (host.exitCode === null && host.signalCode === null && !host.killed) {
        host.kill()
      }
    } catch (error) {
      console.warn('[SOUNAURA] Native media host termination failed:', error)
    }
  }, 250)
  forceKillTimer.unref()
}


// ============================================================
// TRAY ACTIONS
// ============================================================

function toggleIsland() {
  if (!isAuthorized) {
    createAuthWindow()
    return
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }

  setIslandState(
    mainWindow.isVisible()
      ? 'hidden'
      : 'compact',
  )
}


function cycleMode() {
  if (!isAuthorized) return

  const index = AURA_MODES.findIndex(
    (m) => m.id === settings.mode,
  )

  applySettings({
    mode: AURA_MODES[
      (index + 1) % AURA_MODES.length
    ].id,
    effectsEnabled: true,
  })

  mainWindow?.webContents.send(
    'settings:changed',
    settings,
  )
}


function toggleEffects() {
  if (!isAuthorized) return

  applySettings({
    effectsEnabled: !settings.effectsEnabled,
  })

  mainWindow?.webContents.send(
    'settings:changed',
    settings,
  )
}


// ============================================================
// SYSTEM TRAY
// ============================================================

function rebuildTray() {
  if (!tray) return

  const set = (patch: Partial<Settings>) => () => {
    applySettings(patch)

    mainWindow?.webContents.send(
      'settings:changed',
      settings,
    )
  }

  const islandVisible =
    !!mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible()

  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: islandVisible
          ? 'Hide island'
          : 'Show island',

        accelerator: 'Ctrl+Alt+S',

        click: () => {
          setIslandState(
            islandVisible
              ? 'hidden'
              : 'compact',
          )
        },
      },

      {
        label: currentState === 'expanded'
          ? 'Collapse player'
          : 'Expand player',

        accelerator: 'Ctrl+Alt+L',

        click: () => {
          setIslandState(
            currentState === 'expanded'
              ? 'compact'
              : 'expanded',
          )
        },
      },

      {
        type: 'separator',
      },

      {
        label: 'Screen aura',
        type: 'checkbox',
        checked: settings.effectsEnabled,
        accelerator: 'Ctrl+Alt+E',
        click: toggleEffects,
      },

      {
        label: 'Aura mode',

        submenu: AURA_MODES.map((mode) => ({
          label: mode.label,
          type: 'radio' as const,
          checked: settings.mode === mode.id,

          click: set({
            mode: mode.id,
            effectsEnabled: true,
          }),
        })),
      },

      {
        label: 'Show on all displays',
        type: 'checkbox',
        checked: settings.allDisplays,

        click: set({
          allDisplays: !settings.allDisplays,
        }),
      },

      {
        type: 'separator',
      },

      {
        label: 'Launch at login',
        type: 'checkbox',
        checked: settings.launchAtLogin,

        click: set({
          launchAtLogin: !settings.launchAtLogin,
        }),
      },

      {
        label: 'Quit Sounaura',
        click: () => app.quit(),
      },
    ]),
  )
}


function createTray() {
  if (!isAuthorized || tray) return

  tray = new Tray(
    nativeImage.createFromDataURL(
      TRAY_ICON_DATA_URL,
    ),
  )

  tray.setToolTip('Sounaura')

  tray.on('click', toggleIsland)

  rebuildTray()
}

// ============================================================
// GLOBAL SHORTCUTS
// ============================================================

function registerShortcuts() {
  if (!isAuthorized) return

  const register = (
    accelerator: string,
    callback: () => void,
  ) => {
    try {
      const success = globalShortcut.register(
        accelerator,
        callback,
      )

      if (!success) {
        console.warn(
          `[SOUNAURA] Shortcut unavailable: ${accelerator}`,
        )
      } else {
        console.log(
          `[SOUNAURA] Registered shortcut: ${accelerator}`,
        )
      }
    } catch (error) {
      console.warn(
        '[SOUNAURA] Shortcut registration failed:',
        accelerator,
        error,
      )
    }
  }

  // Main island visibility.
  register(
    'Control+Alt+S',
    toggleIsland,
  )

  // Aura controls.
  register(
    'Control+Alt+E',
    toggleEffects,
  )

  register(
    'Control+Alt+M',
    cycleMode,
  )

  // Expanded / compact player.
  register(
    'Control+Alt+L',
    () => {
      setIslandState(
        currentState === 'expanded'
          ? 'compact'
          : 'expanded',
      )
    },
  )
}


// ============================================================
// IPC: AUTHENTICATION
// ============================================================

ipcMain.handle(
  'auth:complete',
  async (event, accessToken: unknown): Promise<AuthVerificationResult> => {
    if (!isAuthenticationWindowSender(event)) {
      return {
        ok: false,
        code: 'INVALID_SESSION',
        message: 'Authentication request was rejected.',
        retryable: false,
      }
    }

    if (typeof accessToken !== 'string') {
      return {
        ok: false,
        code: 'INVALID_SESSION',
        message: 'A valid sign-in token is required.',
        retryable: false,
      }
    }

    return completeAuthentication(accessToken)
  },
)

ipcMain.on('auth:close', (event) => {
  if (!isAuthenticationWindowSender(event)) return
  app.quit()
})

ipcMain.on('auth:sign-out', (event) => {
  // Only the authenticated island renderer may request a sign-out.
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    !isAuthorized ||
    signOutRequested
  ) {
    return
  }

  signOutRequested = true
  console.log('[SOUNAURA AUTH] Sign-out requested. Restarting into the login screen...')

  // The renderer has already called Supabase auth.signOut(), which clears
  // the persisted session. Relaunching gives the Windows media backend and
  // all Electron services a clean lifecycle before another account signs in.
  app.relaunch()
  app.quit()
})

// ============================================================
// IPC: ISLAND STATE
// ============================================================

ipcMain.on(
  'island:set-state',
  (_event, state: IslandState) => {
    if (!isAuthorized) return
    if (
      state === 'compact' ||
      state === 'expanded' ||
      state === 'hidden'
    ) {
      setIslandState(state)
    }
  },
)


// ============================================================
// IPC: MEDIA CONTROLS
// ============================================================

ipcMain.on(
  'media:control',
  (_event, request: unknown) => {
    if (!isAuthorized) return
    const req = request as {
      command?: unknown
      sourceAppUserModelId?: unknown
    } | null

    if (
      !req ||
      (req.command !== 'playPause' &&
        req.command !== 'next' &&
        req.command !== 'previous') ||
      typeof req.sourceAppUserModelId !== 'string' ||
      !req.sourceAppUserModelId.trim()
    ) {
      console.warn('[SOUNAURA IPC] Invalid media:control request:', request)
      return
    }

    console.log('[SOUNAURA IPC] Received command:', req.command)
    sendNativeMediaCommand(req.command, req.sourceAppUserModelId)
  },
)


ipcMain.on(
  'media:seek',
  (_event, request: unknown) => {
    if (!isAuthorized) return
    const req = request as {
      positionMs?: unknown
      sourceAppUserModelId?: unknown
    } | null

    if (
      !req ||
      typeof req.positionMs !== 'number' ||
      !Number.isFinite(req.positionMs) ||
      req.positionMs < 0 ||
      typeof req.sourceAppUserModelId !== 'string' ||
      !req.sourceAppUserModelId.trim()
    ) {
      return
    }

    sendNativeMediaCommand('seek', req.sourceAppUserModelId, req.positionMs)
  },
)


ipcMain.handle(
  'media:get-sessions',
  () => isAuthorized ? latestSessions : [],
)


// ============================================================
// IPC: SETTINGS
// ============================================================

ipcMain.handle(
  'settings:get',
  () => settings,
)


ipcMain.on(
  'settings:set',
  (event, patch: unknown) => {
    applySettings(
      patch,
      event.sender,
    )
  },
)


ipcMain.on(
  'app:quit',
  () => app.quit(),
)


// ============================================================
// IPC: PALETTE
// ============================================================

ipcMain.on(
  'palette:update',
  (_event, input: unknown) => {
    const hex = /^#[0-9a-f]{6}$/i

    const value = input as Palette

    if (
      !value ||
      typeof value !== 'object' ||
      !hex.test(value.primary) ||
      !hex.test(value.secondary) ||
      !hex.test(value.accent)
    ) {
      return
    }

    palette = {
      primary: value.primary,
      secondary: value.secondary,
      accent: value.accent,
    }

    for (const win of overlays.values()) {
      if (!win.isDestroyed()) {
        win.webContents.send(
          'overlay:palette',
          palette,
        )
      }
    }
  },
)


// ============================================================
// IPC: OVERLAY INITIALIZATION
// ============================================================

ipcMain.handle(
  'overlay:init',
  (event) => ({
    settings,
    palette,
    playing: lastPlaying,
    isPrimary:
      overlayPrimary.get(event.sender.id) ?? false,
  }),
)


// ============================================================
// IPC: AUDIO LEVELS
// ============================================================

ipcMain.on(
  'levels:update',
  (_event, frame: LevelsFrame) => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      !mainWindow.isVisible()
    ) {
      return
    }

    mainWindow.webContents.send(
      'levels:frame',
      frame,
    )
  },
)


// ============================================================
// IPC: AUDIO SOURCE
// ============================================================

ipcMain.handle(
  'audio:get-source',
  async () => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],

        thumbnailSize: {
          width: 1,
          height: 1,
        },

        fetchWindowIcons: false,
      })

      return sources[0]
        ? {
            id: sources[0].id,
            name: sources[0].name,
          }
        : null
    } catch (error) {
      console.error(
        '[SOUNAURA] Could not enumerate capture sources:',
        error,
      )

      return null
    }
  },
)


// ============================================================
// EDGE REVEAL
// ============================================================

function startEdgeDetection() {
  if (edgeTimer !== null) return

  edgeTimer = setInterval(() => {
    if (
      isShuttingDown ||
      !mainWindow ||
      mainWindow.isDestroyed()
    ) {
      return
    }

    const cursor = screen.getCursorScreenPoint()

    const { bounds } =
      screen.getDisplayNearestPoint(cursor)

    const nearTop = cursor.y <= bounds.y + 6

    const nearCenter =
      Math.abs(
        cursor.x -
        (bounds.x + bounds.width / 2),
      ) <= 150

    if (
      currentState === 'hidden' &&
      nearTop &&
      nearCenter &&
      !edgeTriggered
    ) {
      edgeTriggered = true

      setIslandState('compact')
    }

    if (!nearTop || !nearCenter) {
      edgeTriggered = false
    }
  }, 80)
}


// ============================================================
// DISPLAY CHANGES
// ============================================================

function handleDisplaysChanged() {
  syncOverlays()

  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    currentState !== 'hidden'
  ) {
    const size = sizeFor(currentState)

    mainWindow.setBounds({
      ...getTargetPosition(size.width),
      ...size,
    })
  }
}


// ============================================================
// CL/EANUP
// ============================================================

async function cleanup() {
  if (isShuttingDown) return

  isShuttingDown = true

  console.log('[SOUNAURA] Shutting down...')

  stopAnimation()

  cancelPeek()

  globalShortcut.unregisterAll()

  if (edgeTimer !== null) {
    clearInterval(edgeTimer)
    edgeTimer = null
  }

  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null

    try {
      fs.writeFileSync(
        settingsFile(),
        JSON.stringify(settings, null, 2),
      )
    } catch {
      // Ignore settings save errors during shutdown.
    }
  }

  for (const win of overlays.values()) {
    if (!win.isDestroyed()) {
      win.destroy()
    }
  }

  overlays.clear()
  overlayPrimary.clear()

  tray?.destroy()
  tray = null

  stopMediaHost()

  try {
    stopMediaListener?.()
  } catch (error) {
    console.error(
      '[SOUNAURA] Listener cleanup failed:',
      error,
    )
  }

  stopMediaListener = null

  // Avoid hanging shutdown on an unresponsive backend.
  await Promise.race([
    shutdown().catch(() => undefined),

    new Promise((resolve) => {
      setTimeout(resolve, 2500)
    }),
  ])

  console.log('[SOUNAURA] Cleanup complete')
}


// ============================================================
// APPLICATION LIFECYCLE
// ============================================================

app.on('second-instance', () => {
  if (!isAuthorized) {
    createAuthWindow()
    return
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }

  if (currentState === 'hidden') {
    setIslandState('compact')
  } else {
    mainWindow.showInactive()
  }
})


app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return

  console.log('[SOUNAURA] Starting application...')

  loadSettings()

  // Keep the existing system-audio analysis path working. The renderer asks
  // for display media with audio enabled; Electron supplies Windows loopback.
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 1, height: 1 },
          fetchWindowIcons: false,
        })

        const primaryDisplayId = String(screen.getPrimaryDisplay().id)
        const source =
          sources.find((item) => item.display_id === primaryDisplayId) ??
          sources[0]

        if (!source) {
          callback({})
          return
        }

        callback({ video: source, audio: 'loopback' })
      } catch (error) {
        console.error('[SOUNAURA] Display/audio capture source selection failed:', error)
        callback({})
      }
    },
  )

  createAuthWindow()

  console.log('[SOUNAURA] Waiting for authentication...')
})

// ============================================================
// QUIT HANDLING
// ============================================================

app.on('before-quit', (event) => {
  if (shutdownComplete) return

  event.preventDefault()

  if (shutdownStarted) return

  shutdownStarted = true

  void cleanup().finally(() => {
    shutdownComplete = true
    app.quit()
  })
})


// Tray application: closing windows must not quit it.
app.on('window-all-closed', () => undefined)


app.on('activate', () => {
  if (!isAuthorized) {
    createAuthWindow()
    return
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
  } else if (!mainWindow.isVisible()) {
    setIslandState('compact')
  }
})