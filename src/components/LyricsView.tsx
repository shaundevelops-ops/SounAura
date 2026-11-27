import { useEffect, useRef, type CSSProperties } from 'react'
import type { LyricLine, LyricsState } from '../lib/lyrics'

const MESSAGES: Record<string, string> = {
  idle: 'Play something to see lyrics here.',
  loading: 'Finding your lyrics…',
  'not-found': "We couldn't find lyrics for this track.",
  error: "Couldn't reach the lyrics service.",
  instrumental: 'Instrumental ♪',
}

export function LyricsView({ lyrics, activeIndex, activeWord, lineProgress }: {
  lyrics: LyricsState
  activeIndex: number
  activeWord: number
  /** 0..1 progress through the active line */
  lineProgress: number
}) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const activeRef = useRef<HTMLDivElement | null>(null)

  // Centre the active line inside the scroller (without ever scrolling the window).
  useEffect(() => {
    const box = scroller.current
    const el = activeRef.current
    if (!box || !el || lyrics.status !== 'synced') return
    box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2, behavior: 'smooth' })
  }, [activeIndex, lyrics.status])

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
  }, [lyrics.lines])

  if (lyrics.status !== 'synced' && lyrics.status !== 'plain') {
    return (
      <div className="lyrics-empty">
        <span className={`lyrics-glyph ${lyrics.status === 'loading' ? 'spin' : ''}`}>♪</span>
        <p>{MESSAGES[lyrics.status] ?? MESSAGES.idle}</p>
      </div>
    )
  }

  const synced = lyrics.status === 'synced'
  return (
    <div ref={scroller} className={`lyrics-scroll ${synced ? 'synced' : 'plain'}`} data-nodrag>
      <div className="lyrics-pad" />
      {lyrics.lines.map((line: LyricLine, i: number) => {
        if (!line.text && synced) return <div key={i} className="lyric-gap" ref={i === activeIndex ? activeRef : null}><span>♪</span></div>
        if (!line.text) return <div key={i} className="lyric-break" />
        const dist = synced ? Math.abs(i - activeIndex) : 0
        const isActive = synced && i === activeIndex
        const style = synced
          ? ({ '--dist': Math.min(dist, 5), '--p': `${(isActive ? lineProgress : i < activeIndex ? 1 : 0) * 100}%` } as CSSProperties)
          : undefined
        return (
          <div
            key={i}
            ref={isActive ? activeRef : null}
            className={`lyric-line ${isActive ? 'active' : i < activeIndex ? 'past' : synced ? 'upcoming' : ''}`}
            style={style}
          >
            {isActive && line.words.length > 0 ? (
              line.words.map((w, wi) => (
                <span key={wi} className={`lyric-word ${wi === activeWord ? 'word-active' : wi < activeWord ? 'word-past' : 'word-upcoming'}`}>{w.text}</span>
              ))
            ) : (
              <span className="lyric-text">{line.text}</span>
            )}
          </div>
        )
      })}
      <div className="lyrics-pad" />
    </div>
  )
}
