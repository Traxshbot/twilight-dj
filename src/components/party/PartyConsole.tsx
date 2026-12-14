import { useRef, useState } from 'react'
import type { PartyDjSnapshot } from '../../lib/partyDj'
import {
  partyTime,
  partyUrl,
  type PartySession,
  type PartyTrack,
} from '../../lib/partyApi'
import { cn } from '../../lib/cn'
import { CloseIcon, TrashIcon, UploadIcon } from '../ui/Icons'

const AUDIO_EXTENSIONS = /\.(mp3|wav|flac|ogg|oga|m4a|aac|m4b|aiff?|webm)$/i

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function statusTone(status: string) {
  if (status === 'ready') return 'text-neon'
  if (status === 'error') return 'text-loud'
  if (status === 'downloading' || status === 'analyzing' || status === 'preparing') return 'text-blush'
  return 'text-muted'
}

function queueStatus(track: PartyTrack, current: boolean) {
  if (current && track.audio_ready) return 'LIVE'
  if (track.status === 'error') return 'ERROR'
  if (track.audio_ready && !track.prepared) return 'STANDBY'
  if (track.status === 'queued') return 'QUEUED'
  if (track.status === 'downloading') return 'DOWNLOAD'
  if (track.status === 'analyzing') return 'ANALYZE'
  if (track.status === 'preparing') return 'STEMS'
  return 'READY'
}

export function PartyConsole({
  open,
  onClose,
  onCreateLocal,
  onCreateSpotify,
  session,
  busy,
  error,
  hud,
  onForce,
  onStop,
  onOpenRender,
  onModeration,
  onApproveRequest,
  onRejectRequest,
  onEarChange,
  onForceMashup,
}: {
  open: boolean
  onClose: () => void
  onCreateLocal: (files: File[], title: string) => Promise<void>
  onCreateSpotify: (url: string, title: string) => Promise<void>
  session: PartySession | null
  busy: boolean
  error: string | null
  hud: PartyDjSnapshot
  onForce: () => void
  onStop: () => void
  onOpenRender: () => void
  onModeration: (enabled: boolean) => Promise<void>
  onApproveRequest: (requestId: string) => Promise<void>
  onRejectRequest: (requestId: string) => Promise<void>
  onEarChange: (input: { mode?: boolean; mood?: string; style?: number }) => Promise<void>
  onForceMashup: () => Promise<void>
}) {
  const [tab, setTab] = useState<'local' | 'spotify'>('local')
  const [files, setFiles] = useState<File[]>([])
  const [title, setTitle] = useState('')
  const [spotifyUrl, setSpotifyUrl] = useState('')
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  if (!open) return null

  const addFiles = (incoming: FileList | File[]) => {
    const candidates = Array.from(incoming).filter(
      (file) => file.type.startsWith('audio/') || AUDIO_EXTENSIONS.test(file.name),
    )
    setFiles((current) => [...current, ...candidates].slice(0, 50))
  }

  const runLocal = async () => {
    if (files.length === 0 || busy) return
    await onCreateLocal(files, title)
  }

  const runSpotify = async () => {
    if (!spotifyUrl.trim() || busy) return
    await onCreateSpotify(spotifyUrl.trim(), title)
  }

  const active = Boolean(session)

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1A1A1A]/45 p-4">
      <div className="flex h-[min(820px,92vh)] w-[min(1280px,calc(100vw-32px))] flex-col border border-line-strong bg-paper shadow-2xl">
        <header className="flex h-[38px] shrink-0 items-center justify-between border-b border-line-strong bg-panel-head px-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-[7px] font-semibold tracking-[0.16em] text-neon">09 / PARTY</span>
            <span className="text-[9px] font-semibold tracking-[0.17em]">TWILIGHT DJ / LIVE QUEUE</span>
            <span className="hidden h-[10px] w-px bg-line sm:block" />
            <span className="hidden text-[6.5px] tracking-[0.1em] text-muted md:block">
              STREAMING BEATMATCH · SEGMENT DEMUCS · DROP SWAP
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              className="chrome-btn hidden h-[22px] !text-[6px] sm:flex"
              onClick={onOpenRender}
              title="Open the legacy full-mix renderer"
            >
              RENDER SET
            </button>
            <button type="button" className="icon-btn !h-[22px] !w-[22px]" onClick={onClose} aria-label="Close party console">
              <CloseIcon size={9} />
            </button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[minmax(300px,0.78fr)_minmax(430px,1.35fr)]">
          <section className="flex min-h-0 flex-col overflow-y-auto border-r border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[7px] font-semibold tracking-[0.16em]">01 / SOURCE QUEUE</span>
              <span className="text-[6px] tracking-[0.08em] text-muted">
                {files.length > 0 ? `${files.length} LOCAL` : 'MP3 · WAV · FLAC · M4A · AAC'}
              </span>
            </div>

            <div className="seg mb-2 flex h-[24px] w-full">
              <button
                type="button"
                className={cn('flex-1', tab === 'local' && 'is-on')}
                onClick={() => setTab('local')}
              >
                LOCAL FILES
              </button>
              <button
                type="button"
                className={cn('flex-1', tab === 'spotify' && 'is-on')}
                onClick={() => setTab('spotify')}
              >
                SPOTIFY URL
              </button>
            </div>

            {tab === 'local' ? (
              <>
                <div
                  className={cn(
                    'relative flex cursor-pointer flex-col items-center justify-center border border-dashed border-line-strong bg-panel/40 px-4 py-5 text-center transition-colors hover:border-neon hover:bg-neon/[0.03]',
                    dragging && 'border-neon bg-neon/[0.06]',
                  )}
                  onClick={() => inputRef.current?.click()}
                  onDragEnter={(event) => {
                    event.preventDefault()
                    setDragging(true)
                  }}
                  onDragOver={(event) => {
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'copy'
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault()
                    setDragging(false)
                    addFiles(event.dataTransfer.files)
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click()
                  }}
                >
                  <span className="mb-2 flex h-7 w-7 items-center justify-center border border-ink bg-ink text-paper">
                    <UploadIcon size={12} />
                  </span>
                  <span className="text-[9px] font-semibold tracking-[0.12em]">DROP A CRATE / START LIVE</span>
                  <span className="mt-1 text-[6.5px] tracking-[0.1em] text-muted">
                    FIRST TRACK PLAYS IMMEDIATELY · NEXT PREPARES IN BACKGROUND
                  </span>
                  <input
                    ref={inputRef}
                    type="file"
                    multiple
                    accept="audio/*,.mp3,.wav,.flac,.ogg,.oga,.m4a,.aac,.m4b,.aiff,.aif,.webm"
                    className="sr-only"
                    aria-label="Select audio files for the party queue"
                    onClick={(event) => event.stopPropagation()}
                    onChange={(event) => {
                      if (event.target.files) addFiles(event.target.files)
                      event.target.value = ''
                    }}
                  />
                </div>
                <div className="mt-2 min-h-[72px] flex-1 border border-line bg-panel/50">
                  {files.length === 0 ? (
                    <div className="flex h-full min-h-[72px] items-center justify-center px-3 text-center text-[6.5px] tracking-[0.11em] text-muted">
                      NO TRACKS IN THE PARTY CRATE
                    </div>
                  ) : (
                    <div className="max-h-[170px] overflow-y-auto">
                      {files.map((file, index) => (
                        <div key={`${file.name}-${file.size}-${index}`} className="flex items-center gap-2 border-b border-line/80 px-2 py-[6px] last:border-b-0">
                          <span className="w-4 text-[7px] tabular text-neon">{String(index + 1).padStart(2, '0')}</span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[8px] font-medium">{file.name}</div>
                            <div className="text-[6px] tracking-[0.08em] text-muted">{formatBytes(file.size)} / AUDIO</div>
                          </div>
                          <button
                            type="button"
                            className="text-muted hover:text-neon"
                            onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                            aria-label={`Remove ${file.name}`}
                          >
                            <TrashIcon size={10} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col gap-2">
                <label className="block">
                  <span className="mb-1 block text-[6px] tracking-[0.12em] text-muted">SPOTIFY TRACK / ALBUM / PLAYLIST URL</span>
                  <input
                    value={spotifyUrl}
                    onChange={(event) => setSpotifyUrl(event.target.value)}
                    placeholder="https://open.spotify.com/playlist/..."
                    className="h-[30px] w-full border border-line-strong bg-paper px-2 text-[8px] tracking-[0.02em] text-ink outline-none placeholder:text-muted/60 focus:border-neon"
                  />
                </label>
                <div className="border border-line bg-panel/50 p-2 text-[6.5px] leading-relaxed text-muted">
                  The backend reads public playlists with the Spotify embed payload, downloads the first track
                  immediately and keeps filling the live queue with <span className="text-ink">yt-dlp</span>.
                  Add <span className="text-ink">SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET</span> to backend/.env
                  for the official API and private playlists.
                </div>
              </div>
            )}

            <label className="mt-2 block">
              <span className="mb-1 block text-[6px] tracking-[0.12em] text-muted">SESSION TITLE</span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value.slice(0, 120))}
                placeholder="TWILIGHT PARTY SET"
                className="h-[27px] w-full border border-line-strong bg-paper px-2 text-[8px] tracking-[0.04em] text-ink outline-none placeholder:text-muted/60 focus:border-neon"
              />
            </label>

            {error && (
              <div className="mt-2 border border-loud/40 bg-loud/[0.04] px-2 py-1.5 text-[7px] leading-relaxed text-loud">
                {error}
              </div>
            )}

            <div className="mt-auto pt-3">
              <button
                type="button"
                onClick={() => void (tab === 'local' ? runLocal() : runSpotify())}
                disabled={busy || (tab === 'local' ? files.length === 0 : !spotifyUrl.trim())}
                className="flex h-[40px] w-full items-center justify-center gap-2 border border-ink bg-ink text-[9px] font-semibold tracking-[0.17em] text-paper transition-colors hover:border-neon hover:bg-neon disabled:cursor-not-allowed disabled:border-line disabled:bg-line/40 disabled:text-muted"
              >
                <span className="h-1.5 w-1.5 bg-neon" />
                {busy ? 'STARTING PARTY…' : `START LIVE PARTY${tab === 'spotify' ? ' / IMPORT' : ''}`}
              </button>
              <div className="mt-1.5 text-center text-[6px] tracking-[0.1em] text-muted">
                MUSIC STARTS AS SOON AS THE FIRST TRACK IS DECODED
              </div>
            </div>
          </section>

          <section className="flex min-h-0 flex-col bg-[#151514] text-paper">
            <div className="flex h-[28px] shrink-0 items-center justify-between border-b border-[#34332F] px-3">
              <div className="flex items-center gap-2">
                <span className="text-[6.5px] tracking-[0.12em] text-[#8A857C]">QUEUE /</span>
                <span className="text-[6.5px] tracking-[0.08em] text-blush">
                  {session?.id ?? 'NO SESSION'}
                </span>
              </div>
              <span className="flex items-center gap-1.5 text-[6.5px] tracking-[0.12em]">
                <span className={cn('h-[5px] w-[5px]', active ? 'bg-neon' : 'bg-[#5F5A52]')} />
                {active ? hud.sessionStatus.toUpperCase() : 'STANDBY'}
              </span>
            </div>

            <div className="shrink-0 border-b border-[#34332F] px-3 py-2.5">
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[6px] tracking-[0.16em] text-[#7D786F]">TWILIGHT DJ ACTION</div>
                  <div className="mt-1 truncate font-display text-[16px] leading-none tracking-[-0.04em] text-paper">
                    {hud.action}
                  </div>
                  <div className="mt-1 truncate text-[6.5px] tracking-[0.08em] text-[#A39D93]">{hud.detail}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <button
                    type="button"
                    className="flex h-[30px] items-center justify-center border border-neon bg-neon px-2 text-[7px] font-semibold tracking-[0.11em] text-white hover:bg-neon/90 disabled:opacity-40"
                    onClick={onForce}
                    disabled={!active || !hud.nextTitle}
                  >
                    NEXT DROP / MIX NOW
                  </button>
                  <button
                    type="button"
                    className={cn(
                      'flex h-[20px] items-center justify-center border px-2 text-[5.5px] font-semibold tracking-[0.08em]',
                      session?.crowd_locked
                        ? 'border-neon bg-neon/15 text-neon'
                        : 'border-[#4B4841] text-[#A39D93] hover:border-paper hover:text-paper',
                    )}
                    onClick={() => void onModeration(!session?.crowd_locked)}
                    disabled={!session}
                  >
                    CROWD LOCK / {session?.crowd_locked ? 'ON' : 'OFF'}
                  </button>
                  <span className="text-[5.5px] tracking-[0.08em] text-[#777168]">
                    {hud.queueReady}/{hud.queueTotal} PREPARED
                  </span>
                </div>
              </div>
              <div className="mt-2 h-[5px] border border-[#3B3933] bg-[#23221F]">
                <div
                  className="h-full bg-neon transition-[width] duration-300"
                  style={{ width: `${hud.duration > 0 ? Math.min(100, (hud.currentTime / hud.duration) * 100) : 0}%` }}
                />
              </div>
              {session && (
                <div className="mt-2 border border-[#3B3933] bg-[#10100F] px-2 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 border border-neon px-1 py-[1px] text-[5px] font-semibold tracking-[0.1em] text-neon">
                      AI EAR
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[6px] tracking-[0.05em] text-[#E4DFD5]">
                      {session.transition?.ear_label ?? 'AI EAR: LISTENING / WAITING FOR NEXT TRACK'}
                    </span>
                    <span className="shrink-0 text-[6px] tabular text-neon">{session.transition?.taste ?? 0}%</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      className={cn('chrome-btn !h-[18px] !px-1.5 !text-[5px]', session.ear.mode && '!border-neon !text-neon')}
                      onClick={() => void onEarChange({ mode: !session.ear.mode })}
                      title="Toggle automatic AI ear selection"
                    >
                      AUTO EAR / {session.ear.mode ? 'ON' : 'OFF'}
                    </button>
                    {([
                      ['smooth', 'SMOOTH / HOUSE'],
                      ['club', 'CLUB / DYNAMIC'],
                      ['mashup', 'MASHUP / PARTY'],
                    ] as const).map(([mood, label]) => (
                      <button
                        key={mood}
                        type="button"
                        className={cn(
                          'chrome-btn !h-[18px] !px-1.5 !text-[5px]',
                          session.ear.mood === mood && '!border-blush !text-blush',
                        )}
                        onClick={() => void onEarChange({ mode: true, mood })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {([
                      [1, '01 MASHUP'],
                      [2, '02 EQ BLEND'],
                      [3, '03 BUILD DROP'],
                      [4, '04 ECHO WASH'],
                      [5, '05 HARD CUT'],
                    ] as const).map(([style, label]) => (
                      <button
                        key={style}
                        type="button"
                        className={cn(
                          'chrome-btn !h-[18px] !px-1.5 !text-[5px]',
                          session.ear.manual_style === style && '!border-neon !text-neon',
                        )}
                        onClick={() => void onEarChange({ style })}
                        title={`Manual transition style: ${label}`}
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="chrome-btn !h-[18px] !border-neon !px-1.5 !text-[5px] !text-neon disabled:opacity-35"
                      onClick={() => void onForceMashup()}
                      disabled={!session.next_index}
                      title="Force the next transition to use the harmonic mashup style"
                    >
                      FORCE MASHUP NOW
                    </button>
                  </div>
                  {session.transition && (
                    <div className="mt-1 flex flex-wrap gap-x-2 gap-y-[2px] text-[5px] tracking-[0.05em] text-[#777168]">
                      <span>BPM Δ {session.transition.bpm_diff.toFixed(1)}%</span>
                      <span>KEY {session.transition.camelot_a}→{session.transition.camelot_b}</span>
                      <span>HARM {Math.round(session.transition.harmonic_fit * 100)}%</span>
                      <span>{session.transition.vocal_clash ? 'VOCAL PROTECT' : 'NO VOCAL CLASH'}</span>
                      <span>{session.transition.transition_bars} BARS</span>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-1 flex items-center justify-between text-[6px] tracking-[0.08em] text-[#8A857C]">
                <span className="truncate">NOW / {hud.currentTitle || '—'}</span>
                <span>{partyTime(hud.currentTime)} / {partyTime(hud.duration)}</span>
                <span className="truncate text-right">NEXT / {hud.nextTitle || '—'}</span>
              </div>
            </div>

            <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {!session ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                  <span className="flex h-9 w-9 items-center justify-center border border-[#4B4841] text-[#8A857C]">
                    <UploadIcon size={14} />
                  </span>
                  <span className="text-[8px] font-semibold tracking-[0.14em] text-[#CFC9BE]">LIVE QUEUE IDLE</span>
                  <span className="max-w-[270px] text-[6.5px] leading-relaxed text-[#8A857C]">
                    Drop local files or import a Spotify playlist. The first track starts before the rest of the crate is prepared.
                  </span>
                </div>
              ) : (
                <div className="space-y-[3px]">
                  {session.tracks.map((track) => {
                    const isCurrent = track.index === hud.currentIndex
                    const isNext = track.index === hud.currentIndex + 1
                    return (
                      <div
                        key={track.index}
                        className={cn(
                          'flex items-center gap-2 border border-[#34332F] px-2 py-[6px]',
                          isCurrent && 'border-neon bg-neon/[0.06]',
                          isNext && 'border-blush/60',
                        )}
                      >
                        <span className={cn('w-5 shrink-0 text-[7px] tabular', isCurrent ? 'text-neon' : isNext ? 'text-blush' : 'text-[#6F6A61]')}>
                          {String(track.index + 1).padStart(2, '0')}
                        </span>
                        <div className="h-7 w-7 shrink-0 overflow-hidden border border-[#3B3933] bg-[#22211F]">
                          {track.cover_url ? (
                            <img src={partyUrl(track.cover_url)} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <span className="flex h-full w-full items-center justify-center text-[8px] text-neon">T</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[8px] font-medium text-[#E4DFD5]">{track.title}</div>
                          <div className="flex items-center gap-2 truncate text-[5.5px] tracking-[0.06em] text-[#8A857C]">
                            <span className="truncate">{track.artist}</span>
                            <span>{track.bpm.toFixed(0)} BPM</span>
                            <span>{track.camelot}</span>
                            {track.requested_by && (
                              <span className="shrink-0 border border-neon/70 px-1 text-[5px] text-neon">
                                REQ {track.requested_by}
                              </span>
                            )}
                          </div>
                          <div className="mt-[3px] h-[2px] bg-[#2C2A26]">
                            <div
                              className={cn('h-full', track.status === 'error' ? 'bg-loud' : track.prepared ? 'bg-blush' : 'bg-neon')}
                              style={{ width: `${Math.max(2, Math.min(100, track.progress * 100))}%` }}
                            />
                          </div>
                        </div>
                        <span className={cn('w-[46px] shrink-0 text-right text-[5.5px] tracking-[0.05em]', statusTone(track.status))}>
                          {queueStatus(track, isCurrent)}
                        </span>
                        {isCurrent && <span className="live-dot is-live shrink-0" />}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {session && session.pending_requests.length > 0 && (
              <div className="shrink-0 border-t border-[#34332F] px-3 py-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[6px] tracking-[0.14em] text-blush">CROWD MODERATION / {session.pending_requests.length} PENDING</span>
                  <span className="text-[5.5px] text-[#777168]">ADMIN APPROVAL</span>
                </div>
                <div className="space-y-1">
                  {session.pending_requests.map((track) => (
                    <div key={track.request_id ?? `${track.title}-${track.artist}`} className="flex items-center gap-2 border border-blush/50 bg-blush/[0.04] px-2 py-1">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[7.5px] font-medium text-[#E4DFD5]">{track.title}</div>
                        <div className="truncate text-[5.5px] text-[#A39D93]">
                          {track.artist} · {track.requested_by ?? 'GUEST'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="chrome-btn !h-[18px] !border-neon !px-1.5 !text-[5.5px] !text-neon"
                        onClick={() => track.request_id && void onApproveRequest(track.request_id)}
                        disabled={!track.request_id}
                      >
                        APPROVE
                      </button>
                      <button
                        type="button"
                        className="chrome-btn !h-[18px] !border-[#5F5A52] !px-1.5 !text-[5.5px] !text-[#A39D93]"
                        onClick={() => track.request_id && void onRejectRequest(track.request_id)}
                        disabled={!track.request_id}
                      >
                        REJECT
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex min-h-0 flex-col border-t border-[#34332F]">
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="text-[6px] tracking-[0.14em] text-[#7D786F]">LIVE LOG</span>
                <span className="text-[6px] tracking-[0.08em] text-[#5E5A52]">
                  {session?.logs.length ?? 0} EVENTS
                </span>
              </div>
              <div className="scroll-thin mx-3 mb-2 max-h-[150px] min-h-[92px] overflow-y-auto border border-[#34332F] bg-[#10100F] px-2 py-1.5">
                {session?.logs.length ? (
                  <div className="space-y-[2px]">
                    {session.logs.slice(-28).map((log, index) => (
                      <div key={`${log.time}-${index}`} className={cn('flex gap-2 text-[6.5px] leading-[1.55]', log.level === 'error' ? 'text-loud' : 'text-[#B7B1A6]')}>
                        <span className="shrink-0 text-[#5E5A51]">{new Date(log.time).toLocaleTimeString('en-GB', { hour12: false })}</span>
                        <span className="shrink-0 text-neon">&gt;</span>
                        <span className="min-w-0 break-words">{log.message}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[6.5px] leading-relaxed text-[#8A857C]">
                    <span className="text-neon">&gt;</span> Waiting for a party queue. The first decoded track starts immediately.
                  </div>
                )}
              </div>
              {active && (
                <div className="flex items-center justify-between border-t border-[#34332F] px-3 py-2">
                  <span className="text-[5.5px] tracking-[0.08em] text-[#777168]">
                    LIVE QUEUE · {hud.currentDeck} → {hud.nextDeck} · {hud.bpm.toFixed(1)} BPM
                  </span>
                  <button type="button" className="chrome-btn !h-[18px] !border-[#5F5A52] !text-[5.5px] !text-[#CFC9BE]" onClick={onStop}>
                    STOP QUEUE
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
