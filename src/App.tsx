import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type MouseEvent,
} from 'react'
import {
  ChevronUp,
  Disc3,
  Minus,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  Sparkles,
  Mic2,
  UserRound,
  LogOut,
  Mail,
  ShieldCheck,
} from 'lucide-react'
import { AuraPanel } from './components/AuraPanel'
import { getCurrentSession, logout } from './shared/auth'
import { Equalizer } from './components/Equalizer'
import { LyricsView } from './components/LyricsView'
import { extractPalette } from './lib/palette'
import {
  EMPTY_LYRICS,
  getActiveLyricIndex,
  loadLyrics,
  type LyricsState,
} from './lib/lyrics'
import {
  DEFAULT_PALETTE,
  DEFAULT_SETTINGS,
  THEMES,
  clamp,
  type IslandState,
  type LevelsFrame,
  type MediaCommand,
  type Palette,
  type Settings,
} from './shared/types'


type Tab = 'lyrics' | 'aura'

function formatTime(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function PlayerApp() {
  const [islandState, setIslandState] = useState<IslandState>('compact')
  const [tab, setTab] = useState<Tab>('lyrics')
  const [showAccount, setShowAccount] = useState(false)
  const [accountEmail, setAccountEmail] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [accountError, setAccountError] = useState('')
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)

  useEffect(() => {
    let alive = true
    void getCurrentSession()
      .then((session) => {
        if (alive) setAccountEmail(session?.user.email ?? '')
      })
      .catch((error) => {
        console.warn('[SOUNAURA] Could not load account details:', error)
      })
    return () => { alive = false }
  }, [])

  const handleSignOut = async () => {
    if (signingOut) return
    const confirmed = window.confirm(
      'Sign out of SounAura? Your music player will close and you will return to the sign-in screen.',
    )
    if (!confirmed) return

    setSigningOut(true)
    setAccountError('')
    try {
      await logout()
      window.sounaura.signOut()
    } catch (error) {
      setAccountError(
        error instanceof Error ? error.message : 'Could not sign out. Please try again.',
      )
      setSigningOut(false)
    }
  }
  const [sessions, setSessions] = useState<SounauraMediaSession[]>([])
  const [lyrics, setLyrics] = useState<LyricsState>(EMPTY_LYRICS)
  const [albumPalette, setAlbumPalette] = useState<Palette>(DEFAULT_PALETTE)
  const [clock, setClock] = useState(() => Date.now())
  const [position0, setPosition0] = useState({
    position: 0,
    updatedAt: Date.now(),
  })
  const [audioSource, setAudioSource] =
    useState<LevelsFrame['source']>('idle')

  // Seeking preview state
  const [seekPreviewMs, setSeekPreviewMs] = useState<number | null>(null)

  const expanded = islandState === 'expanded'

  const pointerStart = useRef<{
    x: number
    y: number
    time: number
  } | null>(null)

  const seekingPointerId = useRef<number | null>(null)
  const receivedLive = useRef(false)
  const lastSessionId = useRef<string | null>(null)
  const lastTargetId = useRef<string | null>(null)
  const lastControlAt = useRef(0)
  const [optimisticPlaying, setOptimisticPlaying] =
    useState<boolean | null>(null)

  // ── settings ────────────────────────────────────────────

  useEffect(() => {
    let alive = true

    void window.sounaura.getSettings().then((s) => {
      if (alive && s) setSettings(s)
    })

    const off = window.sounaura.onSettings((s) => setSettings(s))

    return () => {
      alive = false
      off()
    }
  }, [])

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }))
    window.sounaura.setSettings(patch)
  }, [])

  // ── island state ────────────────────────────────────────

  useEffect(() => window.sounaura.onIslandState(setIslandState), [])

  const changeState = useCallback((state: IslandState) => {
    setIslandState(state)
    window.sounaura.setState(state)
  }, [])

  // ── media sessions ──────────────────────────────────────

  useEffect(() => {
    let mounted = true

    const off = window.sounaura.onMediaSessions((s) => {
      if (!mounted) return

      receivedLive.current = true
      setSessions(s)
    })

    window.sounaura
      .getMediaSessions()
      .then((s) => {
        if (mounted && !receivedLive.current) setSessions(s)
      })
      .catch((e) =>
        console.error('[SOUNAURA] Media retrieval failed:', e),
      )

    return () => {
      mounted = false
      off()
    }
  }, [])

  const currentSession = useMemo(() => {
    const playing = sessions.filter(
      (s) => s.playbackStatus === 'playing',
    )

    const sticky = playing.find(
      (s) => s.id === lastSessionId.current,
    )

    return (
      sticky ??
      playing[0] ??
      sessions.find(
        (s) =>
          s.id === lastSessionId.current &&
          s.playbackStatus === 'paused',
      ) ??
      sessions.find((s) => s.playbackStatus === 'paused') ??
      sessions.find((s) => s.id === lastSessionId.current) ??
      sessions[0] ??
      null
    )
  }, [sessions])

  useEffect(() => {
    lastSessionId.current = currentSession?.id ?? null
  }, [currentSession?.id])

  const actualPlaying =
    currentSession?.playbackStatus === 'playing'

  const isPlaying =
    optimisticPlaying !== null ? optimisticPlaying : actualPlaying

  useEffect(() => {
    if (currentSession?.sourceAppUserModelId) {
      lastTargetId.current = currentSession.sourceAppUserModelId
    }
  }, [currentSession?.sourceAppUserModelId])

  // Drop the optimistic value once Windows reports the real state
  // (or after a short timeout so we can never get stuck).
  useEffect(() => {
    if (optimisticPlaying === null) return

    if (actualPlaying === optimisticPlaying) {
      setOptimisticPlaying(null)
      return
    }

    const t = window.setTimeout(() => setOptimisticPlaying(null), 1500)
    return () => window.clearTimeout(t)
  }, [optimisticPlaying, actualPlaying])

  const title = currentSession?.title || 'Nothing playing'

  const artist =
    currentSession?.artist ||
    currentSession?.sourceAppDisplayName ||
    'Waiting for music'

  const artwork = currentSession?.thumbnail

  const duration =
    currentSession?.timeline?.durationMs ?? 0

  // ── palette / theme ─────────────────────────────────────

  useEffect(() => {
    let active = true

    void extractPalette(artwork).then((p) => {
      if (active) setAlbumPalette(p)
    })

    return () => {
      active = false
    }
  }, [artwork])

  const palette = useMemo<Palette>(
    () =>
      THEMES.find((t) => t.id === settings.theme)?.palette ??
      albumPalette,
    [settings.theme, albumPalette],
  )

  useEffect(() => {
    window.sounaura.sendPalette(palette)
  }, [palette])

  // ── audio status from the overlay ───────────────────────

  useEffect(() => {
    let last = 0

    const off = window.sounaura.onLevels((f) => {
      const now = performance.now()

      if (now - last < 500) return

      last = now
      setAudioSource(f.source)
    })

    return off
  }, [])

  // ── lyrics ──────────────────────────────────────────────

  useEffect(() => {
    if (!currentSession?.title || !currentSession.artist) {
      setLyrics(EMPTY_LYRICS)
      return
    }

    const controller = new AbortController()

    setLyrics({
      status: 'loading',
      lines: [],
    })

    loadLyrics(
      {
        title: currentSession.title,
        artist: currentSession.artist,
        album: currentSession.albumTitle,
        durationMs: currentSession.timeline?.durationMs,
      },
      controller.signal,
    )
      .then((r) => {
        if (!controller.signal.aborted) setLyrics(r)
      })
      .catch((e) => {
        if (controller.signal.aborted) return

        console.error('[SOUNAURA] Lyrics error:', e)

        setLyrics({
          status: 'error',
          lines: [],
        })
      })

    return () => controller.abort()

  }, [
    currentSession,
    currentSession?.id,
    currentSession?.title,
    currentSession?.artist,
    currentSession?.albumTitle,
  ])

  // ── playback position ───────────────────────────────────

  const reportedPosition =
    currentSession?.timeline?.positionMs

  useEffect(() => {
    if (!currentSession) {
      setPosition0({
        position: 0,
        updatedAt: Date.now(),
      })
      return
    }

    setPosition0({
      position: reportedPosition ?? 0,
      updatedAt: Date.now(),
    })

    // Reset any preview when the track changes.
    setSeekPreviewMs(null)
    seekingPointerId.current = null
  }, [
    currentSession?.id,
    currentSession?.title,
    reportedPosition,
    isPlaying,
  ]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isPlaying || islandState === 'hidden') return

    const timer = window.setInterval(
      () => setClock(Date.now()),
      100,
    )

    return () => window.clearInterval(timer)
  }, [isPlaying, islandState])

  const estimated = isPlaying
    ? position0.position +
      Math.max(0, clock - position0.updatedAt)
    : position0.position

  const position =
    duration > 0 ? Math.min(estimated, duration) : estimated


  // Display the preview position while dragging.
  const displayPosition = seekPreviewMs ?? position

  const displayProgress =
    duration > 0
      ? clamp((displayPosition / duration) * 100, 0, 100)
      : 0

  // ── seeking ─────────────────────────────────────────────

  const getSeekPosition = (
    clientX: number,
    element: HTMLDivElement,
  ) => {
    if (duration <= 0) return 0

    const rect = element.getBoundingClientRect()

    if (rect.width <= 0) return 0

    const ratio = clamp(
      (clientX - rect.left) / rect.width,
      0,
      1,
    )

    return ratio * duration
  }

  const onSeekPointerDown = (
    e: PointerEvent<HTMLDivElement>,
  ) => {
    if (
      !currentSession ||
      duration <= 0 ||
      (e.pointerType === 'mouse' && e.button !== 0)
    ) {
      return
    }

    e.preventDefault()
    e.stopPropagation()

    seekingPointerId.current = e.pointerId

    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Pointer capture may fail during window teardown.
    }

    const target = getSeekPosition(
      e.clientX,
      e.currentTarget,
    )

    setSeekPreviewMs(target)
  }

  const onSeekPointerMove = (
    e: PointerEvent<HTMLDivElement>,
  ) => {
    if (
      seekingPointerId.current !== e.pointerId ||
      duration <= 0
    ) {
      return
    }

    e.preventDefault()
    e.stopPropagation()

    const target = getSeekPosition(
      e.clientX,
      e.currentTarget,
    )

    setSeekPreviewMs(target)
  }

  const onSeekPointerUp = (
    e: PointerEvent<HTMLDivElement>,
  ) => {
    if (seekingPointerId.current !== e.pointerId) return

    e.preventDefault()
    e.stopPropagation()

    const target = getSeekPosition(
      e.clientX,
      e.currentTarget,
    )

    seekingPointerId.current = null

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Ignore pointer capture cleanup errors.
    }

    setSeekPreviewMs(null)

    if (currentSession && duration > 0) {
      if (currentSession) {
        window.sounaura.seekTo(
          Math.round(target),
          currentSession.sourceAppUserModelId,
        )
      }
    }
  }

  const onSeekPointerCancel = (
    e: PointerEvent<HTMLDivElement>,
  ) => {
    if (seekingPointerId.current !== e.pointerId) return

    seekingPointerId.current = null
    setSeekPreviewMs(null)
  }

  const onSeekKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if (!currentSession || duration <= 0) return

    let target: number | null = null

    switch (e.key) {
      case 'ArrowLeft':
        target = displayPosition - 5000
        break

      case 'ArrowRight':
        target = displayPosition + 5000
        break

      case 'Home':
        target = 0
        break

      case 'End':
        target = duration
        break

      default:
        return
    }

    e.preventDefault()

    target = clamp(target, 0, duration)

    setSeekPreviewMs(null)
    if (currentSession) {
        window.sounaura.seekTo(
          Math.round(target),
          currentSession.sourceAppUserModelId,
        )
      }
  }

  // ── lyric synchronization ───────────────────────────────

  const lyricPos =
    displayPosition + settings.lyricsOffsetMs

  const synced = lyrics.status === 'synced'

  const activeIndex = synced
    ? getActiveLyricIndex(lyrics.lines, lyricPos)
    : -1

  const activeLine = lyrics.lines[activeIndex]

  const nextTime = lyrics.lines[activeIndex + 1]?.time

  const lineProgress =
    activeLine && synced
      ? clamp(
          (lyricPos - activeLine.time) /
            Math.min(
              Math.max(
                300,
                (nextTime ?? activeLine.time + 4000) -
                  activeLine.time,
              ),
              7000,
            ),
          0,
          1,
        )
      : 0

  let activeWord = -1

  if (activeLine?.words.length) {
    for (let i = 0; i < activeLine.words.length; i++) {
      if (activeLine.words[i].time <= lyricPos) {
        activeWord = i
      }
    }
  }

  const compactLine =
    isPlaying && synced && activeLine?.text
      ? activeLine.text
      : artist

  // ── gestures ────────────────────────────────────────────

  // SVG icons inside buttons are SVGElements, not HTMLElements.
  // Treat any Element inside an interactive control as interactive so the
  // island gesture handler never captures the button's pointer sequence.
  const isInteractive = (target: EventTarget | null): boolean =>
    target instanceof Element &&
    !!target.closest('button, input, label, [data-nodrag]')

  const onPointerDown = (
    e: PointerEvent<HTMLDivElement>,
  ) => {
    if (
      isInteractive(e.target) ||
      (e.pointerType === 'mouse' && e.button !== 0)
    ) {
      return
    }

    pointerStart.current = {
      x: e.clientX,
      y: e.clientY,
      time: Date.now(),
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Capture can fail during window teardown.
    }
  }

  const onPointerUp = (
    e: PointerEvent<HTMLDivElement>,
  ) => {
    const start = pointerStart.current

    pointerStart.current = null

    if (!start) return

    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    const elapsed = Date.now() - start.time

    if (
      dy < -48 &&
      Math.abs(dx) < 125 &&
      elapsed < 1400
    ) {
      changeState('hidden')
    }
  }

  const onDoubleClick = (
    e: MouseEvent<HTMLDivElement>,
  ) => {
    if (isInteractive(e.target)) return

    e.preventDefault()

    changeState(expanded ? 'compact' : 'expanded')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return

      changeState(expanded ? 'compact' : 'hidden')
    }

    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, changeState])

  const control = (cmd: MediaCommand) => {
    const target =
      currentSession?.sourceAppUserModelId ?? lastTargetId.current

    if (!target) {
      console.warn('[SOUNAURA] Cannot send media command: no active media target.')
      return
    }

    // Prevent accidental duplicate events without suppressing normal clicks.
    const now = Date.now()
    if (now - lastControlAt.current < 150) return
    lastControlAt.current = now

    if (cmd === 'playPause') {
      setOptimisticPlaying(!isPlaying)
    }

    window.sounaura.controlMedia(cmd, target)
  }

  const themeStyle = {
    '--c1': palette.primary,
    '--c2': palette.secondary,
    '--c3': palette.accent,
  } as CSSProperties

  const art = (size: number) =>
    artwork ? (
      <img src={artwork} alt="" draggable={false} />
    ) : (
      <Disc3 size={size} />
    )

  // ── render ──────────────────────────────────────────────

  return (
    <main
      className={`desktop ${
        isPlaying ? 'is-playing' : 'is-paused'
      }`}
      style={themeStyle}
    >
     <div
         className={`island ${expanded ? 'expanded' : 'compact'}`}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          pointerStart.current = null
       }}
       onDoubleClick={onDoubleClick}
      >
        <div className="ambience" aria-hidden="true">
          <span className="orb orb-a" />
          <span className="orb orb-b" />
          <span className="orb orb-c" />

          {artwork && (
            <img
              className="backdrop-art"
              src={artwork}
              alt=""
              draggable={false}
            />
          )}
        </div>

        {!expanded ? (
          <div className="compact-content">
            <div className="art-wrap">
              <div className="art-ring" />
              <div className="album-art">{art(24)}</div>
            </div>

            <div className="track-info">
              <span className="track-title">{title}</span>
              <span className="track-sub" key={compactLine}>
                {compactLine}
              </span>
            </div>

            <div className="compact-right">
              <Equalizer playing={!!isPlaying} />

              <div className="quick-controls" data-nodrag>
                <button
                  className="icon-btn"
                  disabled={sessions.length === 0 && !lastTargetId.current}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    control('previous')
                  }}
                  aria-label="Previous track"
                >
                  <SkipBack size={16} fill="currentColor" />
                </button>

                <button
                    className="icon-btn primary"
                    disabled={sessions.length === 0 && !lastTargetId.current}
                    onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    control('playPause')
                  }}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                 >
                    {isPlaying ? (
                      <Pause size={16} fill="currentColor" />
                    ) : (
                      <Play size={16} fill="currentColor" />
                    )}
                 </button>

                <button
                  className="icon-btn"
                  disabled={sessions.length === 0 && !lastTargetId.current}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    control('next')
                  }}
                  aria-label="Next track"
                >
                  <SkipForward size={16} fill="currentColor" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="expanded-content">
            <header className="expanded-header">
              <div className="art-wrap big">
                <div className="art-ring" />
                <div className="album-art big">
                  {art(30)}
                </div>
              </div>

              <div className="expanded-track-info">
                <h2>{title}</h2>
                <p>{artist}</p>

                {currentSession?.sourceAppDisplayName && (
                  <span className="source-chip">
                    {currentSession.sourceAppDisplayName}
                  </span>
                )}
              </div>

              <div className="expanded-header-actions" data-nodrag>
                <button
                  className={`icon-btn ghost ${showAccount ? 'active' : ''}`}
                  onClick={() => setShowAccount((value) => !value)}
                  aria-label="Account"
                  title="Account"
                >
                  <UserRound size={18} />
                </button>
                <button
                  className="icon-btn ghost"
                  onClick={() => changeState('compact')}
                  aria-label="Collapse player"
                  title="Collapse player"
                >
                  <ChevronUp size={20} />
                </button>
              </div>
            </header>

            <nav className="tabs" data-nodrag role="tablist">
              <span
                className="tab-indicator"
                style={{
                  transform: `translateX(${
                    tab === 'lyrics' ? 0 : 100
                  }%)`,
                }}
              />

              <button
                role="tab"
                aria-selected={tab === 'lyrics'}
                className={tab === 'lyrics' ? 'active' : ''}
                onClick={() => setTab('lyrics')}
              >
                <Mic2 size={14} />
                Lyrics
              </button>

              <button
                role="tab"
                aria-selected={tab === 'aura'}
                className={tab === 'aura' ? 'active' : ''}
                onClick={() => setTab('aura')}
              >
                <Sparkles size={14} />
                Aura
              </button>
            </nav>

            <div className="tab-body" key={showAccount ? 'account' : tab}>
              {showAccount ? (
                <section className="account-panel">
                  <div className="account-panel-heading">
                    <div className="account-avatar"><UserRound size={22} /></div>
                    <div>
                      <span className="account-eyebrow">YOUR ACCOUNT</span>
                      <h3>Account settings</h3>
                    </div>
                  </div>
                  <div className="account-detail-card">
                    <Mail size={17} />
                    <div><span>Signed in as</span><strong>{accountEmail || 'Loading account…'}</strong></div>
                  </div>
                  <div className="account-detail-card">
                    <ShieldCheck size={17} />
                    <div><span>Access</span><strong>SounAura Beta</strong></div>
                  </div>
                  {accountError && <p className="account-error" role="alert">{accountError}</p>}
                  <button className="account-signout" onClick={() => void handleSignOut()} disabled={signingOut}>
                    <LogOut size={16} /> {signingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                  <p className="account-note">Signing out closes the player and returns you to the secure sign-in screen.</p>
                </section>
              ) : tab === 'lyrics' ? (
                <div className="lyrics-container">
                  <div className="lyrics-bar">
                    <span className="lyrics-label">
                      {lyrics.status === 'loading'
                        ? 'Finding lyrics'
                        : synced
                          ? 'Synced lyrics'
                          : lyrics.status === 'plain'
                            ? 'Lyrics · not synced'
                            : lyrics.status === 'instrumental'
                              ? 'Instrumental'
                              : 'Now playing'}
                    </span>

                    {synced && (
                      <span
                        className="offset"
                        data-nodrag
                        title="Nudge lyric timing"
                      >
                        <button
                          className="mini-btn"
                          onClick={() =>
                            update({
                              lyricsOffsetMs:
                                settings.lyricsOffsetMs - 250,
                            })
                          }
                          aria-label="Lyrics earlier"
                        >
                          <Minus size={12} />
                        </button>

                        <button
                          className="offset-value"
                          onClick={() =>
                            update({ lyricsOffsetMs: 0 })
                          }
                          title="Reset"
                        >
                          {settings.lyricsOffsetMs === 0
                            ? 'sync'
                            : `${
                                settings.lyricsOffsetMs > 0
                                  ? '+'
                                  : ''
                              }${(
                                settings.lyricsOffsetMs / 1000
                              ).toFixed(2)}s`}
                        </button>

                        <button
                          className="mini-btn"
                          onClick={() =>
                            update({
                              lyricsOffsetMs:
                                settings.lyricsOffsetMs + 250,
                            })
                          }
                          aria-label="Lyrics later"
                        >
                          <Plus size={12} />
                        </button>
                      </span>
                    )}
                  </div>

                  <LyricsView
                    lyrics={lyrics}
                    activeIndex={activeIndex}
                    activeWord={activeWord}
                    lineProgress={lineProgress}
                  />
                </div>
              ) : (
                <AuraPanel
                  settings={settings}
                  update={update}
                  palette={palette}
                  albumPalette={albumPalette}
                  audioSource={audioSource}
                />
              )}
            </div>

            <footer className="player">
              <div className="progress">
                <span>{formatTime(displayPosition)}</span>

                <div
                  className="progress-track"
                  data-nodrag
                  role="slider"
                  tabIndex={
                    currentSession && duration > 0 ? 0 : -1
                  }
                  aria-label="Seek through track"
                  aria-valuemin={0}
                  aria-valuemax={duration}
                  aria-valuenow={Math.round(displayPosition)}
                  aria-valuetext={`${formatTime(
                    displayPosition,
                  )} of ${formatTime(duration)}`}
                  aria-disabled={!currentSession || duration <= 0}
                  onPointerDown={onSeekPointerDown}
                  onPointerMove={onSeekPointerMove}
                  onPointerUp={onSeekPointerUp}
                  onPointerCancel={onSeekPointerCancel}
                  onKeyDown={onSeekKeyDown}
                >
                  <div
                    className="progress-fill"
                    style={{
                      width: `${displayProgress}%`,
                    }}
                  >
                    <span className="progress-thumb" />
                  </div>
                </div>

                <span>{formatTime(duration)}</span>
              </div>

              <div className="player-controls" data-nodrag>
                <button
                  className="control-button"
                  disabled={sessions.length === 0 && !lastTargetId.current}
                  onClick={(e) => {
                    e.stopPropagation()
                    control('previous')
                  }}
                  aria-label="Previous track"
                >
                  <SkipBack size={22} fill="currentColor" />
                </button>

                <button
                  className="play-button"
                  disabled={sessions.length === 0 && !lastTargetId.current}
                  onClick={(e) => {
                    e.stopPropagation()
                    control('playPause')
                  }}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? (
                    <Pause size={24} fill="currentColor" />
                  ) : (
                    <Play size={24} fill="currentColor" />
                  )}
                </button>

                <button
                  className="control-button"
                  disabled={sessions.length === 0 && !lastTargetId.current}
                  onClick={(e) => {
                    e.stopPropagation()
                    control('next')
                  }}
                  aria-label="Next track"
                >
                  <SkipForward size={22} fill="currentColor" />
                </button>
              </div>
            </footer>
          </div>
        )}
      </div>
    </main>
  )
}

function App() {
  return <PlayerApp />
}

export default App