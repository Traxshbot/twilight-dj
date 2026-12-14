import { useEffect, useState } from 'react'
import {
  apiUrl,
  deleteArchiveItem,
  fetchArchive,
  fetchArchiveAudio,
  fetchArchiveTimeline,
  formatMixTime,
  type ArchiveItem,
  type MixTimeline,
} from '../../lib/aiMixApi'
import { cn } from '../../lib/cn'
import { CloseIcon, DownloadIcon, TrashIcon } from '../ui/Icons'
import { GenerativeCover } from '../visualizers/GenerativeCover'

function formatDate(iso?: string | null) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return '—'
  }
}

function formatBytes(bytes?: number) {
  if (!bytes) return '—'
  if (bytes > 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

async function downloadUrl(url: string, filename: string) {
  const response = await fetch(apiUrl(url))
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
  const blob = await response.blob()
  const href = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(href), 4000)
}

export function ArchiveDrawer({
  open,
  onClose,
  onLoadMix,
  activeTimeline,
}: {
  open: boolean
  onClose: () => void
  onLoadMix: (timeline: MixTimeline, audio: Blob) => Promise<void>
  activeTimeline: MixTimeline | null
}) {
  const [items, setItems] = useState<ArchiveItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    setError(null)
    fetchArchive()
      .then((payload) => {
        if (!alive) return
        setItems(payload.items)
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open, refresh])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  async function handleDownload(item: ArchiveItem, format: 'wav' | 'mp3' | 'cue' | 'json') {
    const base = item.title.slice(0, 80).replace(/[/\\?%*:|"<>]/g, '-')
    try {
      if (format === 'wav') {
        if (!item.audio_url) throw new Error('WAV is not available')
        await downloadUrl(item.audio_url, `${base}.wav`)
      } else if (format === 'mp3') {
        if (!item.mp3_url) throw new Error('MP3 is not available')
        await downloadUrl(item.mp3_url, `${base}.mp3`)
      } else if (format === 'cue') {
        if (!item.cue_url) throw new Error('CUE is not available')
        await downloadUrl(item.cue_url, `${base}.cue`)
      } else {
        if (!item.timeline_url) throw new Error('Timeline is not available')
        await downloadUrl(item.timeline_url, `${base}.timeline.json`)
      }
      setNotice(`Downloaded ${base}.${format === 'json' ? 'timeline.json' : format}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function loadItem(item: ArchiveItem) {
    if (busyId) return
    setBusyId(item.id)
    setError(null)
    setNotice(null)
    try {
      const [timeline, audio] = await Promise.all([
        fetchArchiveTimeline(item.id),
        fetchArchiveAudio(item.id, item.has_wav ? 'wav' : 'mp3'),
      ])
      await onLoadMix(timeline, audio)
      setNotice(`Loaded ${item.title} into the studio.`)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  async function removeItem(item: ArchiveItem) {
    if (deletingId) return
    setDeletingId(item.id)
    setError(null)
    try {
      await deleteArchiveItem(item.id)
      setItems((current) => current.filter((row) => row.id !== item.id))
      setNotice(`Removed ${item.title} from the exports folder.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingId(null)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[95] flex justify-end bg-[#1A1A1A]/35" role="dialog" aria-modal="true" aria-label="Mix archive">
      <button type="button" className="absolute inset-0 cursor-default" onClick={onClose} aria-label="Close archive" />
      <aside className="relative flex h-full w-[min(440px,100vw)] flex-col border-l border-line-strong bg-paper shadow-2xl">
        <header className="flex h-[38px] shrink-0 items-center justify-between border-b border-line-strong bg-panel-head px-3">
          <div className="flex items-center gap-2.5">
            <span className="text-[7px] font-semibold tracking-[0.16em] text-neon">10 / ARCHIVE</span>
            <span className="text-[9px] font-semibold tracking-[0.15em]">LOCAL EXPORTS</span>
            <span className="text-tabular text-[6.5px] text-muted">{String(items.length).padStart(2, '0')}</span>
          </div>
          <button type="button" className="icon-btn !h-[22px] !w-[22px]" onClick={onClose} aria-label="Close archive">
            <CloseIcon size={9} />
          </button>
        </header>

        <div className="flex items-center justify-between border-b border-line px-3 py-1.5 text-[6px] tracking-[0.09em] text-muted">
          <span>exports/ · WAV / MP3 · CUE · JSON</span>
          <button type="button" className="text-neon hover:underline" onClick={() => setRefresh((value) => value + 1)}>
            REFRESH
          </button>
        </div>

        {(notice || error) && (
          <div className={cn('border-b border-line px-3 py-1.5 text-[6.5px] leading-relaxed', error ? 'bg-loud/[0.05] text-loud' : 'text-ink')}>
            {error ?? notice}
          </div>
        )}

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="flex h-full items-center justify-center text-[7px] tracking-[0.12em] text-muted">READING /EXPORTS …</div>
          ) : items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
              <span className="flex h-9 w-9 items-center justify-center border border-line-strong text-muted">
                <DownloadIcon size={14} />
              </span>
              <span className="text-[8px] font-semibold tracking-[0.14em]">ARCHIVE EMPTY</span>
              <span className="text-[6.5px] leading-relaxed text-muted">
                Every completed TWILIGHT render is copied to the local exports folder with WAV, MP3, CUE and timeline JSON.
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((item) => {
                const active = activeTimeline?.mix_id === item.id
                return (
                  <article key={item.id} className={cn('border border-line bg-panel', active && 'border-neon')}>
                    <div className="flex gap-2.5 p-2">
                      <div className="relative h-[64px] w-[64px] shrink-0 overflow-hidden border border-line-strong bg-panel-deep">
                        {item.cover_url ? (
                          <img src={apiUrl(item.cover_url)} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <GenerativeCover seed={item.title} label="TWILIGHT DJ / ARCHIVE" />
                        )}
                        <span className="absolute bottom-0 left-0 bg-paper/90 px-1 py-[1px] text-[5px] tracking-[0.08em] text-ink">
                          {item.has_wav ? 'WAV' : 'MP3'}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="line-clamp-2 text-[9px] font-semibold leading-tight">{item.title}</h3>
                            <p className="mt-[2px] text-[5.5px] tracking-[0.08em] text-muted">
                              {formatDate(item.archived_at ?? item.created_at)} / {item.track_count} TRACKS
                            </p>
                          </div>
                          <button
                            type="button"
                            className="shrink-0 text-muted hover:text-loud disabled:opacity-30"
                            onClick={() => void removeItem(item)}
                            disabled={Boolean(deletingId)}
                            aria-label={`Delete ${item.title} from archive`}
                            title="Delete from /exports"
                          >
                            <TrashIcon size={9} />
                          </button>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[5.5px] tracking-[0.06em] text-muted">
                          <span className="text-tabular text-ink">{formatMixTime(item.duration)}</span>
                          <span>{item.master_bpm.toFixed(0)} BPM</span>
                          <span>{item.note_count} MIDI</span>
                          <span>{formatBytes(item.bytes)}</span>
                          {active && <span className="text-neon">ACTIVE</span>}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {(['wav', 'mp3', 'cue', 'json'] as const).map((format) => {
                            const enabled =
                              format === 'wav'
                                ? Boolean(item.audio_url)
                                : format === 'mp3'
                                  ? Boolean(item.mp3_url)
                                  : format === 'cue'
                                    ? Boolean(item.cue_url)
                                    : Boolean(item.timeline_url)
                            return (
                              <button
                                key={format}
                                type="button"
                                className="chrome-btn !h-[18px] !px-1.5 !text-[5.5px]"
                                onClick={() => void handleDownload(item, format)}
                                disabled={!enabled}
                                title={enabled ? `Download ${format.toUpperCase()}` : `${format.toUpperCase()} unavailable`}
                              >
                                <DownloadIcon size={7} /> {format.toUpperCase()}
                              </button>
                            )
                          })}
                          <button
                            type="button"
                            className="chrome-btn !h-[18px] !border-ink !bg-ink !px-1.5 !text-[5.5px] !text-paper hover:!border-neon hover:!bg-neon"
                            onClick={() => void loadItem(item)}
                            disabled={Boolean(busyId)}
                            title="Load this archived mix into the visualizers"
                          >
                            {busyId === item.id ? 'LOADING…' : active ? 'RELOAD' : 'LOAD'}
                          </button>
                        </div>
                      </div>
                    </div>
                    <div className="border-t border-line px-2 py-1 text-[5px] tracking-[0.07em] text-muted">
                      {item.tracks.slice(0, 3).map((track) => track.title).join(' / ')}
                      {item.tracks.length > 3 ? ` +${item.tracks.length - 3}` : ''}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>

        <footer className="shrink-0 border-t border-line px-3 py-2 text-[5.5px] leading-relaxed tracking-[0.07em] text-muted">
          Exports persist across backend restarts. The archive keeps the 30 most recent sessions; the generated CUE file
          maps track starts and transition points to the WAV.
        </footer>
      </aside>
    </div>
  )
}
