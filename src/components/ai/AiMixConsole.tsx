import { useEffect, useRef, useState } from 'react'
import {
  apiUrl,
  createAiMix,
  fetchBackendConfig,
  fetchMixAudio,
  fetchMixStatus,
  fetchMixTimeline,
  formatMixTime,
  type BackendConfig,
  type MixCapabilities,
  type MixStage,
  type MixStatus,
  type MixTimeline,
} from '../../lib/aiMixApi'
import { cn } from '../../lib/cn'
import { CloseIcon, DownloadIcon, TrashIcon, UploadIcon } from '../ui/Icons'

const FALLBACK_STAGES: MixStage[] = [
  { id: 'analysis', label: 'ANALYSIS / BPM + KEY' },
  { id: 'planning', label: 'CAMELOT SORT / PLAN' },
  { id: 'separation', label: 'DEMUCS / STEMS' },
  { id: 'transcription', label: 'BASIC PITCH / MIDI' },
  { id: 'rendering', label: 'TRANSITION RENDER' },
  { id: 'finalizing', label: 'MASTER / EXPORT' },
]

const AUDIO_EXTENSIONS = /\.(mp3|wav|flac|ogg|oga|m4a|m4b|aac|aiff?|webm)$/i

type Phase = 'idle' | 'running' | 'done' | 'error'

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function stamp(iso?: string | null) {
  if (!iso) return '--:--:--'
  try {
    return new Date(iso).toLocaleTimeString('en-GB', { hour12: false })
  } catch {
    return '--:--:--'
  }
}

function capabilityTone(ok: boolean | undefined) {
  return ok ? 'text-neon' : 'text-muted/60'
}

export function AiMixConsole({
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
  const [files, setFiles] = useState<File[]>([])
  const [title, setTitle] = useState('')
  const [config, setConfig] = useState<BackendConfig | null>(null)
  const [backendError, setBackendError] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [job, setJob] = useState<MixStatus | null>(null)
  const [timeline, setTimeline] = useState<MixTimeline | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [loadingResult, setLoadingResult] = useState(false)
  const [connectionAttempt, setConnectionAttempt] = useState(0)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const timelineFetchedRef = useRef<string | null>(null)

  const stages = job?.stages?.length ? job.stages : config?.stages ?? FALLBACK_STAGES
  const caps: MixCapabilities = job?.result?.capabilities ?? config?.capabilities ?? {}
  const isRunning = phase === 'running'
  const maxTracks = config?.max_tracks ?? 16
  const maxMb = config?.max_upload_mb ?? 500
  const isActiveMix =
    Boolean(activeTimeline?.mix_id) && activeTimeline?.mix_id === timeline?.mix_id

  useEffect(() => {
    if (!open) return
    let alive = true
    setBackendError(null)
    fetchBackendConfig()
      .then((cfg) => {
        if (alive) setConfig(cfg)
      })
      .catch((error: unknown) => {
        if (alive) {
          setBackendError(
            error instanceof Error ? error.message : 'Backend is not reachable',
          )
        }
      })
    return () => {
      alive = false
    }
  }, [open, connectionAttempt])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const jobId = job?.mix_id

  useEffect(() => {
    if (!jobId || phase !== 'running') return
    let cancelled = false
    let timer = 0

    const tick = async () => {
      try {
        const status = await fetchMixStatus(jobId)
        if (cancelled) return
        setJob(status)
        setBackendError(null)
        if (status.status === 'done') {
          if (timelineFetchedRef.current !== jobId) {
            try {
              const nextTimeline = await fetchMixTimeline(jobId)
              if (!cancelled) {
                timelineFetchedRef.current = jobId
                setTimeline(nextTimeline)
              }
            } catch (error) {
              if (!cancelled) {
                setRunError(
                  `Mix is ready but the timeline could not be loaded: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                )
              }
            }
          }
          if (!cancelled) setPhase('done')
          return
        }
        if (status.status === 'error') {
          setPhase('error')
          setRunError(status.error ?? status.message)
          return
        }
        timer = window.setTimeout(tick, 850)
      } catch (error) {
        if (cancelled) return
        setRunError(
          `Status connection interrupted; retrying... (${error instanceof Error ? error.message : String(error)})`,
        )
        timer = window.setTimeout(tick, 2600)
      }
    }

    timer = window.setTimeout(tick, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [jobId, phase])

  const logCount = job?.logs.length ?? 0

  useEffect(() => {
    if (!open) return
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [logCount, open])

  function addFiles(incoming: FileList | File[]) {
    const candidates = Array.from(incoming).filter(
      (file) => file.type.startsWith('audio/') || AUDIO_EXTENSIONS.test(file.name),
    )
    if (candidates.length === 0) {
      setNotice('No supported audio files in that selection.')
      return
    }
    setNotice(null)
    setFiles((current) => {
      const room = Math.max(0, maxTracks - current.length)
      return [...current, ...candidates.slice(0, room)]
    })
  }

  function resetSession() {
    setPhase('idle')
    setJob(null)
    setTimeline(null)
    setRunError(null)
    setNotice(null)
    timelineFetchedRef.current = null
  }

  async function startMix() {
    if (files.length < 2 || isRunning) return
    setPhase('running')
    setJob(null)
    setTimeline(null)
    setRunError(null)
    setNotice(null)
    timelineFetchedRef.current = null
    try {
      const status = await createAiMix(files, title || 'TWILIGHT DJ SET')
      setJob(status)
    } catch (error) {
      setPhase('error')
      setRunError(error instanceof Error ? error.message : String(error))
    }
  }

  async function loadIntoStudio() {
    if (!job?.result) return
    setLoadingResult(true)
    setRunError(null)
    try {
      let readyTimeline = timeline
      if (!readyTimeline) {
        readyTimeline = await fetchMixTimeline(job.mix_id)
        timelineFetchedRef.current = job.mix_id
        setTimeline(readyTimeline)
      }
      const audio = await fetchMixAudio(job.result.audio_url)
      await onLoadMix(readyTimeline, audio)
      setNotice('Loaded into the studio decks and visualizers.')
    } catch (error) {
      setRunError(`Could not load mix: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setLoadingResult(false)
    }
  }

  async function downloadFile(url: string, filename: string) {
    try {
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
      setNotice(`Downloaded ${filename}`)
    } catch (error) {
      setRunError(`Download failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (!open) return null

  const progress = Math.round((job?.progress ?? 0) * 100)
  const doneAll = phase === 'done' || job?.status === 'done'
  const stageIndex = doneAll
    ? stages.length
    : stages.findIndex((stage) => stage.id === job?.stage)
  const activeIndex = stageIndex < 0 ? 0 : stageIndex
  const result = job?.result
  const displayLogs = job?.logs ?? []
  const resultBpm = timeline
    ? Math.min(...timeline.tracks.map((track) => track.bpm))
    : result?.master_bpm ?? 0
  const resultBpmMax = timeline
    ? Math.max(...timeline.tracks.map((track) => track.bpm))
    : result?.master_bpm ?? 0
  const canStart = files.length >= 2 && !isRunning && !backendError

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1A1A1A]/45 p-4">
      <div className="flex h-[min(860px,92vh)] w-[min(1260px,calc(100vw-32px))] flex-col border border-line-strong bg-paper shadow-2xl">
        <header className="flex h-[38px] shrink-0 items-center justify-between border-b border-line-strong bg-panel-head px-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-[7px] font-semibold tracking-[0.16em] text-neon">09 / RENDER</span>
            <span className="text-[9px] font-semibold tracking-[0.17em]">TWILIGHT DJ / RENDER COMPILER</span>
            <span className="hidden h-[10px] w-px bg-line sm:block" />
            <span className="hidden text-[6.5px] tracking-[0.1em] text-muted md:block">
              DEMUCS · BASIC PITCH · RUBBER BAND · PEDALBOARD
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span className="hidden items-center gap-1.5 text-[6.5px] tracking-[0.08em] text-muted sm:flex">
              <span className={cn('live-dot', !backendError && 'is-live')} />
              {backendError ? 'BACKEND OFFLINE' : `BACKEND LOCAL / ${String(caps.device ?? '—').toUpperCase()}`}
            </span>
            <button type="button" className="icon-btn !h-[22px] !w-[22px]" onClick={onClose} aria-label="Close render console">
              <CloseIcon size={9} />
            </button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[minmax(300px,0.78fr)_minmax(430px,1.35fr)]">
          <section className="flex min-h-0 flex-col overflow-y-auto border-r border-line p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[7px] font-semibold tracking-[0.16em]">01 / SOURCE FILES</span>
              <span className="text-[6.5px] tracking-[0.08em] text-muted">
                {files.length}/{maxTracks} · MAX {maxMb} MB
              </span>
            </div>

            <div
              className={cn(
                'relative flex cursor-pointer flex-col items-center justify-center border border-dashed border-line-strong bg-panel/40 px-4 py-5 text-center transition-colors hover:border-neon hover:bg-neon/[0.03]',
                dragging && 'border-neon bg-neon/[0.06]',
              )}
              onClick={() => fileInputRef.current?.click()}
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
                if (event.key === 'Enter' || event.key === ' ') fileInputRef.current?.click()
              }}
            >
              <span className="mb-2 flex h-7 w-7 items-center justify-center border border-ink bg-ink text-paper">
                <UploadIcon size={12} />
              </span>
              <span className="text-[9px] font-semibold tracking-[0.12em]">DROP AUDIO / ADD TRACKS</span>
              <span className="mt-1 text-[6.5px] tracking-[0.1em] text-muted">
                MP3 · WAV · FLAC · OGG / AT LEAST 2 TRACKS
              </span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="audio/*,.mp3,.wav,.flac,.ogg,.oga,.m4a,.m4b,.aac,.aiff,.webm"
                className="sr-only"
                aria-label="Select audio tracks for the full render"
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => {
                  if (event.target.files) addFiles(event.target.files)
                  event.target.value = ''
                }}
              />
            </div>

            <div className="mt-2 min-h-[74px] flex-1 border border-line bg-panel/50">
              {files.length === 0 ? (
                <div className="flex h-full min-h-[74px] items-center justify-center px-3 text-center text-[6.5px] tracking-[0.11em] text-muted">
                  NO TRACKS IN THE CRATE
                </div>
              ) : (
                <div className="max-h-[170px] overflow-y-auto">
                  {files.map((file, index) => (
                    <div
                      key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                      className="flex items-center gap-2 border-b border-line/80 px-2 py-[6px] last:border-b-0"
                    >
                      <span className="w-4 text-[7px] tabular text-neon">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[8px] font-medium">{file.name}</div>
                        <div className="text-[6px] tracking-[0.08em] text-muted">
                          {formatBytes(file.size)} / AUDIO
                        </div>
                      </div>
                      <button
                        type="button"
                        className="text-muted transition-colors hover:text-neon disabled:opacity-30"
                        onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                        disabled={isRunning}
                        aria-label={`Remove ${file.name}`}
                      >
                        <TrashIcon size={10} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-2 grid grid-cols-[1fr_78px] gap-2">
              <label className="block">
                <span className="mb-1 block text-[6px] tracking-[0.12em] text-muted">MIX TITLE</span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value.slice(0, 120))}
                  placeholder="AUTO-GENERATED"
                  disabled={isRunning}
                  className="h-[27px] w-full border border-line-strong bg-paper px-2 text-[8px] tracking-[0.04em] text-ink outline-none placeholder:text-muted/60 focus:border-neon disabled:opacity-50"
                />
              </label>
              <div className="flex flex-col justify-end">
                <span className="mb-1 text-[6px] tracking-[0.12em] text-muted">ORDER</span>
                <span className="flex h-[27px] items-center justify-center border border-line bg-panel-deep/40 text-[7px] tracking-[0.08em]">
                  CAMELOT / BPM
                </span>
              </div>
            </div>

            <div className="mt-2 border-y border-line py-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[6px] tracking-[0.13em] text-muted">ENGINE CAPABILITIES</span>
                {backendError ? (
                  <button
                    type="button"
                    className="text-[6px] tracking-[0.1em] text-neon underline decoration-dotted"
                    onClick={() => setConnectionAttempt((value) => value + 1)}
                  >
                    RETRY
                  </button>
                ) : (
                  <span className="flex items-center gap-1 text-[6px] tracking-[0.1em] text-muted">
                    <span className="live-dot is-live" /> READY
                  </span>
                )}
              </div>
              {backendError ? (
                <div className="border border-loud/40 bg-loud/[0.04] px-2 py-2 text-[7px] leading-relaxed text-loud">
                  START THE PYTHON BACKEND:
                  <div className="mt-1 font-semibold">cd backend</div>
                  <div className="font-semibold">.\run_backend.ps1</div>
                  <div className="mt-1 text-[6px] text-muted">The local desktop server is not responding.</div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-x-3 gap-y-[3px] text-[6.5px] tracking-[0.06em]">
                  <span className={capabilityTone(caps.demucs)}>
                    {caps.demucs ? '●' : '○'} DEMUCS HTDEMUCS
                  </span>
                  <span className={capabilityTone(caps.basic_pitch)}>
                    {caps.basic_pitch ? '●' : '○'} BASIC PITCH / {String(caps.basic_pitch_backend ?? '—').toUpperCase()}
                  </span>
                  <span className={capabilityTone(caps.rubberband_cli)}>
                    {caps.rubberband_cli ? '●' : '○'} RUBBER BAND
                  </span>
                  <span className={capabilityTone(caps.pedalboard)}>
                    {caps.pedalboard ? '●' : '○'} PEDALBOARD FX
                  </span>
                  <span className={capabilityTone(caps.ffmpeg)}>
                    {caps.ffmpeg ? '●' : '○'} FFMPEG / M4A
                  </span>
                  <span className="text-muted">DEVICE / {String(caps.device ?? '—').toUpperCase()}</span>
                  <span className="text-muted">SR / {Number(caps.sample_rate ?? 44100) / 1000} kHz</span>
                </div>
              )}
            </div>

            {notice && (
              <div className="mt-2 border border-line bg-panel px-2 py-1.5 text-[6.5px] tracking-[0.05em] text-ink">
                {notice}
              </div>
            )}
            {runError && (
              <div className="mt-2 border border-loud/40 bg-loud/[0.04] px-2 py-1.5 text-[7px] leading-relaxed text-loud">
                {runError}
              </div>
            )}

            <div className="mt-auto pt-3">
              {phase === 'idle' || phase === 'error' ? (
                <button
                  type="button"
                  onClick={() => void startMix()}
                  disabled={!canStart}
                  className="flex h-[40px] w-full items-center justify-center gap-2 border border-ink bg-ink text-[9px] font-semibold tracking-[0.17em] text-paper transition-colors hover:border-neon hover:bg-neon disabled:cursor-not-allowed disabled:border-line disabled:bg-line/40 disabled:text-muted"
                >
                  <span className="h-1.5 w-1.5 bg-neon" />
                  RUN FULL RENDER
                </button>
              ) : phase === 'running' ? (
                <button
                  type="button"
                  disabled
                  className="flex h-[40px] w-full items-center justify-center gap-2 border border-neon bg-neon text-[9px] font-semibold tracking-[0.17em] text-white"
                >
                  <span className="live-dot !bg-white" />
                  PROCESSING SESSION…
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={resetSession}
                    className="chrome-btn h-[40px] flex-1 !text-[8px]"
                  >
                    NEW MIX
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadIntoStudio()}
                    disabled={!result || loadingResult}
                    className="flex h-[40px] flex-[1.4] items-center justify-center gap-1.5 border border-neon bg-neon px-2 text-[8px] font-semibold tracking-[0.12em] text-white hover:bg-neon/90 disabled:cursor-not-allowed disabled:border-line disabled:bg-line/40 disabled:text-muted"
                  >
                    {loadingResult ? 'LOADING…' : isActiveMix ? 'RELOAD • VISUALIZERS' : 'LOAD • VISUALIZERS'}
                  </button>
                </div>
              )}
              {files.length < 2 && (
                <div className="mt-1.5 text-center text-[6px] tracking-[0.1em] text-muted">
                  ADD {2 - Math.min(files.length, 2)} MORE TRACK{files.length === 1 ? '' : 'S'} TO MIX
                </div>
              )}
            </div>
          </section>

          <section className="flex min-h-0 flex-col bg-[#151514] text-paper">
            <div className="flex h-[28px] shrink-0 items-center justify-between border-b border-[#34332F] px-3">
              <div className="flex items-center gap-2">
                <span className="text-[6.5px] tracking-[0.12em] text-[#8A857C]">TERMINAL /</span>
                <span className="text-[6.5px] tracking-[0.08em] text-blush">
                  MIX_{job?.mix_id ?? '————————'}
                </span>
              </div>
              <span className="flex items-center gap-1.5 text-[6.5px] tracking-[0.12em]">
                <span
                  className={cn(
                    'h-[5px] w-[5px]',
                    phase === 'done'
                      ? 'bg-blush'
                      : phase === 'error'
                        ? 'bg-loud'
                        : isRunning
                          ? 'bg-neon'
                          : 'bg-[#5F5A52]',
                  )}
                />
                {phase === 'done' ? 'READY' : phase === 'error' ? 'ERROR' : isRunning ? 'PROCESSING' : 'STANDBY'}
              </span>
            </div>

            <div className="shrink-0 border-b border-[#34332F] px-3 py-2.5">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <div className="text-[6px] tracking-[0.16em] text-[#7D786F]">SESSION PROGRESS</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="font-display text-[25px] leading-none tracking-[-0.06em] text-paper">
                      {progress.toString().padStart(2, '0')}%
                    </span>
                    <span className="text-[6.5px] tracking-[0.11em] text-[#A39D93]">
                      {job?.stage_label ?? 'AWAITING SOURCE'}
                    </span>
                  </div>
                </div>
                <div className="max-w-[55%] text-right text-[6.5px] leading-relaxed text-[#A39D93]">
                  {job?.message ?? 'Upload 2+ tracks to let the engine analyze, split and reconstruct a set.'}
                </div>
              </div>
              <div className="relative mt-2 h-[5px] border border-[#3B3933] bg-[#23221F]">
                <div
                  className="h-full bg-neon transition-[width] duration-300"
                  style={{ width: `${Math.max(progress, isRunning ? 2 : 0)}%` }}
                />
                {[25, 50, 75].map((value) => (
                  <span
                    key={value}
                    className="absolute top-0 h-full w-px bg-[#4B4841]"
                    style={{ left: `${value}%` }}
                  />
                ))}
              </div>
            </div>

            <div className="grid shrink-0 grid-cols-2 gap-x-4 border-b border-[#34332F] px-3 py-2">
              {stages.map((stage, index) => {
                const isDone = doneAll || index < activeIndex
                const isActive = !doneAll && index === activeIndex && phase === 'running'
                const isError = phase === 'error' && index === Math.max(0, activeIndex)
                return (
                  <div key={stage.id} className="flex items-center gap-1.5 py-[2px]">
                    <span
                      className={cn(
                        'flex h-[12px] w-[12px] shrink-0 items-center justify-center border text-[5.5px]',
                        isDone
                          ? 'border-blush text-blush'
                          : isError
                            ? 'border-loud text-loud'
                            : isActive
                              ? 'border-neon bg-neon text-white'
                              : 'border-[#4B4841] text-[#6D6860]',
                      )}
                    >
                      {isDone ? '✓' : isError ? '!' : String(index + 1).padStart(2, '0')}
                    </span>
                    <span
                      className={cn(
                        'truncate text-[6.5px] tracking-[0.05em]',
                        isDone
                          ? 'text-[#CFC9BE]'
                          : isActive
                            ? 'text-white'
                            : isError
                              ? 'text-loud'
                              : 'text-[#716C63]',
                      )}
                    >
                      {stage.label}
                    </span>
                  </div>
                )
              })}
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="text-[6px] tracking-[0.14em] text-[#7D786F]">LIVE LOG</span>
                <span className="text-[6px] tracking-[0.08em] text-[#5E5A52]">
                  {logCount > 0 ? `${logCount} EVENTS` : 'ENGINE READY'}
                </span>
              </div>
              <div
                ref={logRef}
                className="scroll-thin mx-3 mb-2 min-h-[140px] flex-1 overflow-y-auto border border-[#34332F] bg-[#10100F] px-2 py-1.5"
              >
                {displayLogs.length === 0 ? (
                  <div className="space-y-1 text-[6.8px] leading-[1.7] text-[#8A857C]">
                    <div>
                      <span className="text-neon">&gt;</span> TWILIGHT ENGINE / RENDER COMPILER v3 online
                    </div>
                    <div>
                      <span className="text-neon">&gt;</span> Waiting for source files. The engine will build a
                      Camelot-ordered set and render stem-level transitions.
                    </div>
                    <div className="text-[#555149]">
                      &nbsp;&nbsp;analysis → demucs → basic pitch → transition render → master
                    </div>
                    <div>
                      <span className="text-neon">&gt;</span> <span className="inline-block h-[8px] w-[5px] bg-blush align-middle" />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-[2px]">
                    {displayLogs.map((log, index) => (
                      <div
                        key={`${log.time}-${index}`}
                        className={cn(
                          'flex gap-2 text-[6.8px] leading-[1.6]',
                          log.level === 'error'
                            ? 'text-loud'
                            : log.level === 'success'
                              ? 'text-blush'
                              : log.level === 'trace'
                                ? 'text-[#5C574E]'
                                : 'text-[#B7B1A6]',
                        )}
                      >
                        <span className="shrink-0 text-[#5E5A51]">{stamp(log.time)}</span>
                        <span className="shrink-0 text-neon">&gt;</span>
                        <span className="min-w-0 whitespace-pre-wrap break-words">{log.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {result && phase === 'done' && (
              <div className="shrink-0 border-t border-[#34332F] px-3 py-2">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <div className="text-[6px] tracking-[0.15em] text-[#7D786F]">MIX READY</div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="font-display text-[16px] leading-none text-paper">
                        {formatMixTime(result.duration)}
                      </span>
                      <span className="text-[6.5px] tracking-[0.06em] text-[#B7B1A6]">
                        {result.track_count} TRACKS / {resultBpm.toFixed(0)}
                        {Math.abs(resultBpmMax - resultBpm) > 0.3 ? `→${resultBpmMax.toFixed(0)}` : ''} BPM
                      </span>
                      <span className="text-[6.5px] tracking-[0.06em] text-[#B7B1A6]">
                        {result.note_count} MIDI / {result.transition_count} XFADE
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="flex h-[22px] items-center gap-1 border border-[#4B4841] px-1.5 text-[6px] tracking-[0.08em] text-[#CFC9BE] hover:border-paper hover:text-paper"
                      onClick={() => void downloadFile(result.audio_url, `${result.title.slice(0, 80)}.wav`)}
                    >
                      <DownloadIcon size={8} /> WAV
                    </button>
                    <button
                      type="button"
                      disabled={!result.mp3_url}
                      className="flex h-[22px] items-center gap-1 border border-[#4B4841] px-1.5 text-[6px] tracking-[0.08em] text-[#CFC9BE] hover:border-paper hover:text-paper disabled:opacity-30"
                      onClick={() => result.mp3_url && void downloadFile(result.mp3_url, `${result.title.slice(0, 80)}.mp3`)}
                    >
                      <DownloadIcon size={8} /> MP3
                    </button>
                    <button
                      type="button"
                      disabled={!result.cue_url}
                      className="flex h-[22px] items-center gap-1 border border-[#4B4841] px-1.5 text-[6px] tracking-[0.08em] text-[#CFC9BE] hover:border-paper hover:text-paper disabled:opacity-30"
                      onClick={() =>
                        result.cue_url &&
                        void downloadFile(result.cue_url, `${result.title.slice(0, 80)}.cue`)
                      }
                    >
                      <DownloadIcon size={8} /> CUE
                    </button>
                    <button
                      type="button"
                      className="flex h-[22px] items-center gap-1 border border-[#4B4841] px-1.5 text-[6px] tracking-[0.08em] text-[#CFC9BE] hover:border-paper hover:text-paper"
                      onClick={() =>
                        void downloadFile(
                          `/api/mix/${result.mix_id}/timeline`,
                          `${result.title.slice(0, 80)}.timeline.json`,
                        )
                      }
                    >
                      <DownloadIcon size={8} /> JSON
                    </button>
                  </div>
                </div>
                {result.warnings.length > 0 && (
                  <div className="mt-1.5 line-clamp-2 text-[6px] leading-relaxed text-[#8A857C]">
                    {result.warnings.join('  ·  ')}
                  </div>
                )}
                <div className="mt-1.5 flex items-center justify-between text-[6px] tracking-[0.08em] text-[#6F6A61]">
                  <span>DECKS / {timeline?.tracks.map((track) => track.deck).join(' + ') ?? 'A'}</span>
                  <span>{timeline?.tracks.map((track) => `${track.camelot} ${track.bpm.toFixed(0)}`).join(' / ') ?? ''}</span>
                  <span>{result.archived ? 'ARCHIVED / EXPORTS' : isActiveMix ? 'ACTIVE IN VISUALIZERS' : 'READY TO LOAD'}</span>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
