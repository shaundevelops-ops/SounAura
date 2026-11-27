export type LyricsStatus = 'idle' | 'loading' | 'synced' | 'plain' | 'instrumental' | 'not-found' | 'error'

export interface LyricWord { time: number; text: string }
export interface LyricLine { time: number; text: string; words: LyricWord[] }
export interface LyricsState { status: LyricsStatus; lines: LyricLine[] }

interface LyricsResult {
  syncedLyrics: string | null
  plainLyrics: string | null
  instrumental: boolean
}

interface LrcSearchItem extends LyricsResult {
  trackName: string
  artistName: string
  duration?: number
}

export interface TrackQuery {
  title?: string
  artist?: string
  album?: string
  durationMs?: number
}

const API_BASE = 'https://lrclib.net/api'
const HEADERS = { 'X-User-Agent': 'Sounaura/1.1' }
const cache = new Map<string, LyricsResult | null>()

export const EMPTY_LYRICS: LyricsState = { status: 'idle', lines: [] }

const ts = (m: string, s: string, f = '0') => Number(m) * 60000 + Number(s) * 1000 + Number(`0.${f}`) * 1000

export function parseLRC(content: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of content.split(/\r?\n/)) {
    // A line can carry several leading timestamps: [00:10.00][01:20.00]text
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d+))?\]/g)]
    if (!stamps.length) continue
    const body = raw.replace(/^(\s*\[[^\]]*\])+/, '')
    const words: LyricWord[] = []
    const wordRegex = /<(\d{1,3}):(\d{2})(?:[.:](\d+))?>([^<]*)/g
    let m: RegExpExecArray | null
    while ((m = wordRegex.exec(body)) !== null) {
      if (m[4]) words.push({ time: ts(m[1], m[2], m[3] || '0'), text: m[4] })
    }
    const text = body.replace(/<\d{1,3}:\d{2}(?:[.:]\d+)?>/g, '').trim()
    for (const s of stamps) {
      lines.push({ time: ts(s[1], s[2], s[3] || '0'), text, words })
    }
  }
  return lines.sort((a, b) => a.time - b.time)
}

export function parsePlainLyrics(content: string): LyricLine[] {
  return content.split(/\r?\n/).map((text) => ({ time: -1, text: text.trim(), words: [] }))
    // keep single blank lines as stanza breaks, drop runs of them
    .filter((line, i, arr) => line.text || (i > 0 && arr[i - 1].text))
}

export function getActiveLyricIndex(lines: LyricLine[], position: number): number {
  let lo = 0, hi = lines.length - 1, found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= position) { found = mid; lo = mid + 1 } else hi = mid - 1
  }
  return found
}

/** Strip the noise streaming sites and browsers add to titles / artists. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[([{][^)\]}]*(official|video|audio|lyrics?|lyric video|visuali[sz]er|hd|4k|remaster(ed)?|live|mv)[^)\]}]*[)\]}]/gi, '')
    .replace(/\s*-\s*(remaster(ed)?( \d{4})?|\d{4} remaster(ed)?|single version|radio edit)\s*$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function cleanArtist(artist: string): string {
  return artist.replace(/\s*-\s*topic$/i, '').replace(/VEVO$/i, '').trim()
}

const norm = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function key(q: TrackQuery): string {
  return [q.title, q.artist, q.album].map((v) => v?.trim().toLowerCase() ?? '').join('|')
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  const res = await fetch(url, { signal, headers: HEADERS })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`LRCLIB ${res.status}`)
  return (await res.json()) as T
}

async function lookup(q: TrackQuery, signal: AbortSignal): Promise<LyricsResult | null> {
  const title = q.title?.trim()
  const artist = q.artist?.trim()
  if (!title || !artist) return null

  const cleanedTitle = cleanTitle(title)
  const cleanedArtist = cleanArtist(artist)
  const attempts: Array<[string, string]> = [[title, artist]]
  if (cleanedTitle !== title || cleanedArtist !== artist) attempts.push([cleanedTitle, cleanedArtist])

  for (const [t, a] of attempts) {
    const params = new URLSearchParams({ track_name: t, artist_name: a })
    if (q.album) params.set('album_name', q.album)
    if (q.durationMs && q.durationMs > 0) params.set('duration', String(Math.round(q.durationMs / 1000)))
    const exact = await getJson<LrcSearchItem>(`${API_BASE}/get?${params}`, signal)
    if (exact) return exact
  }

  // Fall back to fuzzy search and pick the best candidate.
  const [t, a] = attempts[attempts.length - 1]
  const results = await getJson<LrcSearchItem[]>(
    `${API_BASE}/search?${new URLSearchParams({ track_name: t, artist_name: a })}`, signal,
  )
  if (!results?.length) {
    // Last resort: free-text query.
    const loose = await getJson<LrcSearchItem[]>(`${API_BASE}/search?${new URLSearchParams({ q: `${a} ${t}` })}`, signal)
    return pickBest(loose ?? [], t, a, q.durationMs)
  }
  return pickBest(results, t, a, q.durationMs)
}

function pickBest(results: LrcSearchItem[], title: string, artist: string, durationMs?: number): LyricsResult | null {
  if (!results.length) return null
  const scored = results.map((r) => {
    let score = 0
    if (norm(r.trackName) === norm(title)) score += 4
    else if (norm(r.trackName).includes(norm(title)) || norm(title).includes(norm(r.trackName))) score += 1.5
    if (norm(r.artistName) === norm(artist)) score += 3
    else if (norm(r.artistName).includes(norm(artist)) || norm(artist).includes(norm(r.artistName))) score += 1
    if (r.syncedLyrics) score += 2
    if (durationMs && r.duration) score += Math.max(0, 2 - Math.abs(r.duration - durationMs / 1000) / 3)
    return { r, score }
  }).sort((a, b) => b.score - a.score)
  // Avoid showing lyrics from an unrelated song.
  return scored[0].score >= 3 ? scored[0].r : null
}

export async function loadLyrics(q: TrackQuery, signal: AbortSignal): Promise<LyricsState> {
  const k = key(q)
  let result: LyricsResult | null
  if (cache.has(k)) result = cache.get(k) ?? null
  else {
    result = await lookup(q, signal)
    cache.set(k, result)
  }
  if (!result) return { status: 'not-found', lines: [] }
  if (result.instrumental) return { status: 'instrumental', lines: [] }
  if (result.syncedLyrics) {
    const lines = parseLRC(result.syncedLyrics)
    if (lines.length) return { status: 'synced', lines }
  }
  if (result.plainLyrics) return { status: 'plain', lines: parsePlainLyrics(result.plainLyrics) }
  return { status: 'not-found', lines: [] }
}
