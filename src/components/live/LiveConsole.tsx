import { useEffect, useRef, useState } from 'react'
import {
  type AudioEngine,
  type DeckId,
  type DeckSnapshot,
  type EqBand,
  type StemKey,
  type StudioSnapshot,
  EQ_BANDS,
  LIVE_STEMS,
  STEM_DISPLAY,
  filterFrequency,
} from '../../audio/engine'
import { useMix } from '../../hooks/useMix'
import { apiUrl, prepareLiveStems } from '../../lib/aiMixApi'
import { cn } from '../../lib/cn'
import { addFilesToDeck } from '../../lib/trackLoader'
import {
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  ResetIcon,
  UploadIcon,
} from '../ui/Icons'

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function Knob({
  value,
  min,
  max,
  defaultValue = 0,
  label,
  display,
  onChange,
  accent = false,
  size = 30,
}: {
  value: number
  min: number
  max: number
  defaultValue?: number
  label: string
  display: string
  onChange: (value: number) => void
  accent?: boolean
  size?: number
}) {
  const drag = useRef<{ y: number; value: number } | null>(null)
  const norm = clamp((value - min) / (max - min), 0, 1)
  const angle = -135 + norm * 270
  const radius = size / 2

  return (
    <div className="flex w-[34px] shrink-0 flex-col items-center gap-[2px]">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        className={cn('live-knob', accent && 'is-accent')}
        style={{ width: size, height: size }}
        onPointerDown={(event) => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { y: event.clientY, value }
        }}
        onPointerMove={(event) => {
          if (!drag.current) return
          const delta = ((drag.current.y - event.clientY) / 110) * (max - min)
          onChange(clamp(drag.current.value + delta, min, max))
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onDoubleClick={() => onChange(defaultValue)}
        onKeyDown={(event) => {
          const step = (max - min) / 40
          if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
            event.preventDefault()
            onChange(clamp(value + step, min, max))
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
            event.preventDefault()
            onChange(clamp(value - step, min, max))
          }
        }}
      >
        <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full" aria-hidden="true">
          {Array.from({ length: 11 }).map((_, index) => {
            const tickAngle = (-135 + (index / 10) * 270) * (Math.PI / 180)
            const inner = radius - 4.4
            const outer = radius - 2
            const cx = radius + Math.sin(tickAngle) * inner
            const cy = radius - Math.cos(tickAngle) * inner
            const ox = radius + Math.sin(tickAngle) * outer
            const oy = radius - Math.cos(tickAngle) * outer
            return (
              <line
                key={index}
                x1={cx}
                y1={cy}
                x2={ox}
                y2={oy}
                stroke={index === 5 ? '#1A1A1A' : '#999999'}
                strokeWidth="0.55"
              />
            )
          })}
          <circle cx={radius} cy={radius} r={radius - 6.5} fill="#F4F3F0" stroke="#1A1A1A" strokeWidth="0.9" />
          <circle cx={radius} cy={radius} r={radius - 9} fill="#E3E1DD" stroke="#CCCCCC" strokeWidth="0.5" />
          <g transform={`rotate(${angle} ${radius} ${radius})`}>
            <line
              x1={radius}
              y1={radius - 3}
              x2={radius}
              y2={radius - (radius - 9)}
              stroke={accent ? '#E61E6E' : '#1A1A1A'}
              strokeWidth="1.15"
            />
            <circle cx={radius} cy={radius - (radius - 9)} r="1.3" fill={accent ? '#E61E6E' : '#1A1A1A'} />
          </g>
        </svg>
      </div>
      <span className="text-[5.5px] tracking-[0.1em] text-muted">{label}</span>
      <span className={cn('text-tabular text-[5.5px] tracking-[0.02em]', accent ? 'text-neon' : 'text-ink/75')}>
        {display}
      </span>
    </div>
  )
}

function PitchFader({
  value,
  onChange,
}: {
  value: number
  onChange: (value: number) => void
}) {
  const drag = useRef<{ y: number; value: number } | null>(null)
  const norm = clamp((value + 0.12) / 0.24, 0, 1)
  return (
    <div className="flex w-[38px] shrink-0 flex-col items-center gap-[2px]">
      <div
        role="slider"
        tabIndex={0}
        aria-label="Pitch fader"
        aria-valuemin={-12}
        aria-valuemax={12}
        aria-valuenow={Math.round(value * 1000) / 10}
        className="relative h-[62px] w-[22px] cursor-ns-resize"
        onPointerDown={(event) => {
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { y: event.clientY, value }
        }}
        onPointerMove={(event) => {
          if (!drag.current) return
          const delta = ((drag.current.y - event.clientY) / 72) * 0.24
          onChange(clamp(drag.current.value + delta, -0.12, 0.12))
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onDoubleClick={() => onChange(0)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp') {
            event.preventDefault()
            onChange(clamp(value + 0.002, -0.12, 0.12))
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            onChange(clamp(value - 0.002, -0.12, 0.12))
          }
        }}
      >
        <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-line-strong" />
        <span className="absolute left-1/2 top-1/2 h-[7px] w-[20px] -translate-x-1/2 -translate-y-1/2 border-t border-line-strong" />
        {[0, 25, 50, 75, 100].map((tick) => (
          <span
            key={tick}
            className={cn('absolute left-1/2 h-px bg-line', tick === 50 ? 'w-[14px]' : 'w-[9px]')}
            style={{ top: `${tick}%`, transform: 'translate(-50%, -50%)' }}
          />
        ))}
        <span
          className="absolute left-1/2 h-[8px] w-[22px] -translate-x-1/2 -translate-y-1/2 border border-ink bg-ink"
          style={{ top: `${(1 - norm) * 100}%`, boxShadow: '0 0 0 2px #F4F3F0' }}
        >
          <span className="absolute left-1/2 top-1/2 h-px w-[12px] -translate-x-1/2 bg-blush" />
        </span>
      </div>
      <span className="text-[5.5px] tracking-[0.1em] text-muted">PITCH</span>
      <span className={cn('text-tabular text-[5.5px]', Math.abs(value) > 0.001 ? 'text-neon' : 'text-ink/75')}>
        {value >= 0 ? '+' : ''}
        {(value * 100).toFixed(1)}%
      </span>
    </div>
  )
}

function DeckMeter({ engine, id }: { engine: AudioEngine; id: DeckId }) {
  const refs = useRef<Array<HTMLSpanElement | null>>([])
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const level = Math.min(1, engine.getLevel(id) * 5.6)
      const lit = Math.round(level * 10)
      refs.current.forEach((bar, index) => {
        if (!bar) return
        bar.style.opacity = index < lit ? (index > 7 ? '1' : '0.72') : '0.12'
        bar.style.transform = index < lit ? 'scaleY(1)' : 'scaleY(0.3)'
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, id])
  return (
    <div className="flex h-[18px] w-[30px] shrink-0 items-end gap-[1.5px]" aria-hidden="true">
      {Array.from({ length: 10 }).map((_, index) => (
        <span
          key={index}
          ref={(node) => {
            refs.current[index] = node
          }}
          className={cn('w-[1.6px] origin-bottom', index > 7 ? 'bg-neon' : id === 'B' ? 'bg-blush' : 'bg-ink')}
          style={{ height: `${4 + index * 1.3}px` }}
        />
      ))}
    </div>
  )
}

function LiveProgress({ engine, deck }: { engine: AudioEngine; deck: DeckSnapshot }) {
  const [state, setState] = useState({ current: 0, duration: 0 })
  useEffect(() => {
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      if (now - last > 120) {
        last = now
        const info = engine.getTrackInfo(deck.id)
        setState({ current: info.current, duration: info.duration })
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, deck.id, deck.index, deck.title])
  const progress = state.duration > 0 ? clamp(state.current / state.duration, 0, 1) : 0
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="w-[24px] shrink-0 text-tabular text-[6px] text-ink/75">{formatTime(state.current)}</span>
      <div
        className="group relative h-[10px] min-w-[30px] flex-1 cursor-crosshair"
        role="slider"
        tabIndex={0}
        aria-label={`Seek deck ${deck.id}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        onPointerDown={(event) => {
          event.preventDefault()
          const rect = event.currentTarget.getBoundingClientRect()
          void engine.seek(deck.id, (event.clientX - rect.left) / rect.width)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') void engine.seek(deck.id, Math.min(0.99, progress + 0.02))
          if (event.key === 'ArrowLeft') void engine.seek(deck.id, Math.max(0, progress - 0.02))
        }}
      >
        <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
        <span
          className={cn('absolute left-0 top-1/2 h-[2px] -translate-y-1/2', deck.id === 'A' ? 'bg-ink' : 'bg-neon')}
          style={{ width: `${progress * 100}%` }}
        />
        <span className="absolute top-1/2 h-[7px] w-[2px] -translate-y-1/2 bg-neon" style={{ left: `calc(${progress * 100}% - 1px)` }} />
      </div>
      <span className="w-[24px] shrink-0 text-right text-tabular text-[6px] text-muted">{formatTime(state.duration)}</span>
    </div>
  )
}

function LiveDeck({
  engine,
  deck,
  other,
}: {
  engine: AudioEngine
  deck: DeckSnapshot
  other: DeckSnapshot
}) {
  const [bank, setBank] = useState<'cue' | 'loop'>('cue')
  const [stemBusy, setStemBusy] = useState(false)
  const [stemError, setStemError] = useState('')
  const [drag, setDrag] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const cueTimes = deck.cues
  const loopSizes = [0.5, 1, 4, 8]

  useEffect(() => {
    setStemError('')
  }, [deck.index, deck.title])

  const loadFiles = (files: FileList | File[] | null) => {
    if (!files) return
    const list = Array.from(files)
    if (list.length === 0) return
    void addFilesToDeck(engine, deck.id, list)
  }

  const prepareStems = async () => {
    if (stemBusy) return
    const file = engine.getTrackFile(deck.id)
    if (!file) {
      setStemError('Load a local audio file to separate stems.')
      return
    }
    const trackId = engine.getTrackInfo(deck.id).track?.id
    setStemBusy(true)
    setStemError('')
    engine.markStemLoading(deck.id, 'Demucs / separating 4 stems')
    try {
      const result = await prepareLiveStems(file)
      if (engine.getTrackInfo(deck.id).track?.id !== trackId) return
      const stems = Object.fromEntries(
        Object.entries(result.stems).map(([key, url]) => [key, url ? apiUrl(url) : url]),
      ) as Partial<Record<StemKey, string>>
      await engine.attachStems(deck.id, stems, {
        bpm: result.bpm,
        key: result.camelot && result.camelot !== '—' ? result.camelot : result.key,
        duration: result.duration,
      })
      if (result.fallback) setStemError('Demucs fallback: only the OTHER stem is available.')
    } catch (error) {
      if (engine.getTrackInfo(deck.id).track?.id === trackId) {
        const message = error instanceof Error ? error.message : String(error)
        engine.markStemError(deck.id, message)
        setStemError(message)
      }
    } finally {
      setStemBusy(false)
    }
  }

  const canSync = other.hasTrack && deck.hasTrack && deck.isGenerated === false && other.isGenerated === false
  const localFile = Boolean(engine.getTrackFile(deck.id))

  return (
    <section
      className={cn('live-deck flex min-w-0 flex-1 flex-col gap-[4px] border border-line bg-panel px-2 py-[5px]', drag && 'border-neon')}
      onDragEnter={(event) => {
        event.preventDefault()
        dragDepth.current += 1
        setDrag(true)
      }}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={() => {
        dragDepth.current -= 1
        if (dragDepth.current <= 0) {
          dragDepth.current = 0
          setDrag(false)
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        dragDepth.current = 0
        setDrag(false)
        loadFiles(event.dataTransfer.files)
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('flex h-[16px] w-[16px] items-center justify-center text-[8px] font-semibold', deck.id === 'A' ? 'bg-ink text-paper' : 'bg-neon text-white')}>
            {deck.id}
          </span>
          <span className="text-[7px] font-semibold tracking-[0.14em]">DECK {deck.id}</span>
          <span className="text-[5.5px] tracking-[0.1em] text-muted">
            {deck.isGenerated ? 'RENDER' : deck.isDemo ? 'DEMO' : deck.hasTrack ? 'LOCAL' : 'EMPTY'}
          </span>
          {deck.count > 1 && <span className="text-[5.5px] text-muted">+{deck.count - 1}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <DeckMeter engine={engine} id={deck.id} />
          <button
            type="button"
            className="chrome-btn !h-[17px] !px-1.5 !text-[6px]"
            onClick={() => fileRef.current?.click()}
            title={`Load audio into deck ${deck.id}`}
          >
            <UploadIcon size={8} /> LOAD
          </button>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          className="icon-btn !h-[19px] !w-[17px]"
          onClick={() => void engine.nextTrack(deck.id, -1)}
          disabled={deck.count < 2}
          aria-label={`Previous track on deck ${deck.id}`}
        >
          <PrevIcon size={8} />
        </button>
        <button
          type="button"
          className={cn('icon-btn !h-[24px] !w-[24px]', deck.playing && 'is-play is-on')}
          onClick={() => void engine.toggleDeck(deck.id)}
          disabled={!deck.hasTrack}
          aria-label={deck.playing ? `Pause deck ${deck.id}` : `Play deck ${deck.id}`}
        >
          {deck.playing ? <PauseIcon size={10} /> : <PlayIcon size={10} />}
        </button>
        <button
          type="button"
          className="icon-btn !h-[19px] !w-[17px]"
          onClick={() => void engine.nextTrack(deck.id, 1)}
          disabled={deck.count < 2}
          aria-label={`Next track on deck ${deck.id}`}
        >
          <NextIcon size={8} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[8.5px] font-semibold leading-tight tracking-[0.01em]">{deck.title}</div>
          <div className="truncate text-[5.5px] tracking-[0.08em] text-muted">
            {deck.artist} / {deck.coverUrl ? 'ID3 ART' : 'PROC ART'}
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-tabular text-[9px] font-semibold leading-none">{deck.bpm.toFixed(1)}</span>
          <span className="text-[5px] tracking-[0.1em] text-muted">
            {deck.key === '—' ? 'KEY —' : deck.key}
          </span>
        </div>
      </div>

      <LiveProgress engine={engine} deck={deck} />

      <div className="flex items-start justify-between gap-1.5 border-t border-line pt-[4px]">
        <div className="flex gap-0.5">
          {EQ_BANDS.map((band: EqBand) => (
            <div key={band} className="flex flex-col items-center gap-[1px]">
              <Knob
                value={deck.eq[band]}
                min={-24}
                max={6}
                defaultValue={0}
                label={band.toUpperCase()}
                display={`${deck.eq[band] > 0 ? '+' : ''}${deck.eq[band].toFixed(0)}`}
                onChange={(value) => engine.setEq(deck.id, band, value)}
                accent={deck.kills[band]}
                size={28}
              />
              <button
                type="button"
                className={cn('kill-btn', deck.kills[band] && 'is-on')}
                onClick={() => engine.toggleEqKill(deck.id, band)}
                aria-pressed={deck.kills[band]}
                aria-label={`Kill ${band} on deck ${deck.id}`}
                title={`Kill ${band}`}
              >
                KILL
              </button>
            </div>
          ))}
        </div>
        <div className="flex gap-1.5">
          <Knob
            value={deck.filter}
            min={-1}
            max={1}
            defaultValue={0}
            label="FILTER"
            display={filterFrequency(deck.filter)}
            onChange={(value) => engine.setFilter(deck.id, value)}
            accent={Math.abs(deck.filter) > 0.02}
            size={30}
          />
          <PitchFader value={deck.pitch} onChange={(value) => engine.setPitch(deck.id, value)} />
          <div className="flex w-[34px] flex-col items-center justify-between pb-[1px]">
            <button
              type="button"
              className={cn('chrome-btn h-[19px] w-full !px-1 !text-[6px]', deck.sync && 'is-active')}
              onClick={() => engine.syncDeck(deck.id)}
              disabled={!canSync}
              title={canSync ? `Sync deck ${deck.id} to ${other.bpm.toFixed(1)} BPM` : 'Load two local decks to sync'}
            >
              SYNC
            </button>
            <button
              type="button"
              className="chrome-btn h-[19px] w-full !px-1 !text-[6px]"
              onClick={() => engine.setPitch(deck.id, 0)}
              title="Reset pitch to 0%"
            >
              <ResetIcon size={7} /> 0
            </button>
            <span className="text-[5px] tracking-[0.08em] text-muted">{deck.sync ? 'LOCKED' : `${deck.nativeBpm.toFixed(0)} NAT`}</span>
          </div>
        </div>
      </div>

      <div className="flex min-h-[20px] items-center gap-1 border-t border-line pt-[3px]">
        {deck.stemStatus === 'ready' ? (
          <>
            <span className="mr-[2px] text-[5px] tracking-[0.1em] text-muted">STEMS</span>
            {LIVE_STEMS.map((key: StemKey) => (
              <button
                key={key}
                type="button"
                className={cn(
                  'stem-btn',
                  deck.stemMutes[key] && 'is-muted',
                  !deck.stemAvailable.includes(key) && 'opacity-30',
                )}
                onClick={() => engine.setStemMute(deck.id, key, !deck.stemMutes[key])}
                disabled={!deck.stemAvailable.includes(key)}
                aria-pressed={deck.stemMutes[key]}
                title={`${deck.stemMutes[key] ? 'Unmute' : 'Mute'} ${STEM_DISPLAY[key]}`}
              >
                {STEM_DISPLAY[key]}
              </button>
            ))}
          </>
        ) : (
          <>
            <button
              type="button"
              className={cn('chrome-btn h-[18px] !px-1.5 !text-[6px]', stemBusy && 'is-active')}
              onClick={() => void prepareStems()}
              disabled={stemBusy || !localFile}
              title={localFile ? 'Separate this track into four live stems with Demucs' : 'Load a local file first'}
            >
              {stemBusy || deck.stemStatus === 'loading' ? 'STEMS / DEMUCS…' : 'PREP STEMS'}
            </button>
            <span className="min-w-0 truncate text-[5px] tracking-[0.07em] text-muted">
              {stemError ||
                deck.stemMessage ||
                (deck.isGenerated
                  ? 'RENDER / STEMS N/A'
                  : deck.isDemo
                    ? 'DEMO SIGNAL / STEMS N/A'
                    : localFile
                      ? 'VOCAL / DRUMS / BASS / OTHER'
                      : 'LOAD A LOCAL FILE TO PREPARE STEMS')}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-1 border-t border-line pt-[3px]">
        <div className="seg h-[15px] shrink-0">
          <button type="button" className={cn(bank === 'cue' && 'is-on')} onClick={() => setBank('cue')} title="Hot cue pads">
            CUE
          </button>
          <button type="button" className={cn(bank === 'loop' && 'is-on')} onClick={() => setBank('loop')} title="Beat loops">
            LOOP
          </button>
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-4 gap-1">
          {Array.from({ length: 4 }).map((_, index) => {
            if (bank === 'cue') {
              const cue = cueTimes[index]
              return (
                <button
                  key={index}
                  type="button"
                  className={cn('pad-btn', cue != null && 'is-set')}
                  onClick={() => {
                    if (cue == null) engine.setCue(deck.id, index)
                    else engine.triggerCue(deck.id, index)
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    engine.clearCue(deck.id, index)
                  }}
                  disabled={!deck.hasTrack}
                  title={cue == null ? 'Click to set hot cue / right-click to clear' : 'Click to jump / right-click to clear'}
                >
                  <span>CUE {index + 1}</span>
                  <strong>{cue == null ? 'SET' : formatTime(cue)}</strong>
                </button>
              )
            }
            const bars = loopSizes[index]
            const active = deck.loop?.bars === bars
            return (
              <button
                key={bars}
                type="button"
                className={cn('pad-btn', active && 'is-on')}
                onClick={() => engine.toggleLoop(deck.id, bars)}
                disabled={!deck.hasTrack}
                title={`${active ? 'Disable' : 'Enable'} ${bars} bar loop`}
              >
                <span>{bars === 0.5 ? '1/2' : bars} BAR</span>
                <strong>{active ? 'ON' : 'OFF'}</strong>
              </button>
            )
          })}
        </div>
      </div>

      {drag && (
        <div className="hatch pointer-events-none absolute inset-0 z-10 flex items-center justify-center border border-neon bg-panel/90">
          <span className="border border-neon bg-panel px-2 py-1 text-[7px] tracking-[0.13em] text-neon">DROP AUDIO / DECK {deck.id}</span>
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a,.m4b,.aac,.aiff,.webm"
        multiple
        className="sr-only"
        aria-label={`Upload audio to live deck ${deck.id}`}
        onChange={(event) => {
          loadFiles(event.target.files)
          event.target.value = ''
        }}
      />
    </section>
  )
}

function LiveMixer({ engine, snapshot }: { engine: AudioEngine; snapshot: StudioSnapshot }) {
  const mix = useMix(engine)
  const [clock, setClock] = useState({ bar: 1, beat: 1, bpm: snapshot.decks.A.bpm })
  useEffect(() => {
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      if (now - last > 200) {
        last = now
        const beat = engine.getBeatInfo()
        setClock({ bar: beat.bar + 1, beat: Math.floor(beat.beatInBar) + 1, bpm: beat.bpm })
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine])

  const volume = snapshot.masterVolume
  const canMix = snapshot.decks.A.hasTrack && snapshot.decks.B.hasTrack
  return (
    <section className="live-mixer flex w-[214px] shrink-0 flex-col justify-between border border-ink bg-panel-head px-2.5 py-[5px]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[6px] font-semibold tracking-[0.15em] text-neon">LIVE / MIXER</span>
        <span className={cn('live-dot', snapshot.playing && 'is-live')} />
      </div>

      <div>
        <div className="flex items-center justify-between text-[5.5px] tracking-[0.1em] text-muted">
          <span>A</span>
          <span className="text-tabular text-ink/70">{Math.round((1 - mix) * 100)} · {Math.round(mix * 100)}</span>
          <span>B</span>
        </div>
        <div className="relative mt-[2px] flex h-[28px] items-center">
          <span
            className="absolute inset-x-0 top-1/2 h-[4px] -translate-y-1/2"
            style={{ background: 'linear-gradient(to right, #1A1A1A 0%, #4A4844 38%, #A9A49E 50%, #F48FB1 72%, #E61E6E 100%)' }}
          />
          <span className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-between px-[1px]" aria-hidden="true">
            {Array.from({ length: 17 }).map((_, index) => (
              <span key={index} className={cn('w-px bg-paper/55', index % 4 === 0 ? 'h-[8px]' : 'h-[4px]')} />
            ))}
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={mix}
            onChange={(event) => engine.setMix(Number(event.target.value))}
            disabled={!canMix}
            className="native-slider is-tall relative z-10 disabled:opacity-40"
            aria-label="Live crossfader"
            title={canMix ? 'Crossfader' : 'Load both decks to enable the crossfader'}
          />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[5px] tracking-[0.08em] text-muted">CURVE</span>
          <div className="seg h-[15px]">
            {(['smooth', 'sharp'] as const).map((curve) => (
              <button
                key={curve}
                type="button"
                className={cn(snapshot.xfadeCurve === curve && 'is-on')}
                onClick={() => engine.setXfadeCurve(curve)}
                title={`${curve === 'smooth' ? 'Equal-power' : 'Fast cut'} crossfader curve`}
              >
                {curve.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="border-y border-line py-1.5">
        <div className="flex items-end justify-between">
          <div>
            <div className="text-[5px] tracking-[0.12em] text-muted">SESSION / BAR.BT</div>
            <div className="mt-[2px] flex items-baseline gap-1.5">
              <span className="font-display text-[16px] leading-none tracking-[-0.05em]">
                {String(clock.bar).padStart(2, '0')}.{clock.beat}
              </span>
              <span className="text-tabular text-[6px] text-muted">{clock.bpm.toFixed(1)} BPM</span>
            </div>
          </div>
          <span className="flex items-center gap-1 text-[5px] tracking-[0.08em] text-muted">
            <span className={cn('live-dot', snapshot.playing && 'is-live')} /> {snapshot.playing ? 'ON AIR' : 'STANDBY'}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[5px] tracking-[0.1em] text-muted">
          <span>MASTER</span>
          <span className="text-tabular text-ink/70">{Math.round(volume * 100)}</span>
        </div>
        <div className="relative flex h-[14px] items-center">
          <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
          <span className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-ink" style={{ width: `${volume * 100}%` }} />
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(event) => engine.setMasterVolume(Number(event.target.value))}
            className="native-slider relative z-10"
            aria-label="Live master volume"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-2 gap-y-[2px] text-[5px] tracking-[0.07em] text-muted">
        <span>CUE / CLICK · SET</span>
        <span>RMB · CLEAR CUE</span>
        <span>LOOP / BAR QUANT</span>
        <span>PITCH / ±12%</span>
      </div>
    </section>
  )
}

export function LiveConsole({ engine, snapshot }: { engine: AudioEngine; snapshot: StudioSnapshot }) {
  const live = snapshot.decks.A.playing || snapshot.decks.B.playing
  return (
    <footer className="live-console relative z-30 shrink-0 border-t border-line-strong bg-panel-head">
      <div className="flex h-[22px] items-center justify-between border-b border-line px-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-[7px] font-semibold tracking-[0.17em] text-neon">LIVE DECKS</span>
          <span className="hidden text-[6px] tracking-[0.1em] text-muted md:inline">2 CHANNEL / 3 BAND EQ / DEMUCS STEMS</span>
          <span className="h-[9px] w-px bg-line" />
          <span className="flex items-center gap-1.5 text-[6px] tracking-[0.1em] text-muted">
            <span className={cn('live-dot', live && 'is-live')} />
            {live ? 'PERFORMANCE ACTIVE' : 'LOAD TWO DECKS / PRESS PLAY'}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-[6px] tracking-[0.08em] text-muted">
          <span className="hidden xl:inline">SPACE = PLAY / PAUSE</span>
          <span className="hidden 2xl:inline">SHARP / SMOOTH XFADE</span>
          <span className="text-ink/60">CUE · LOOP · STEMS</span>
        </div>
      </div>
      <div className="flex h-[248px] gap-2 px-3 py-2">
        <LiveDeck engine={engine} deck={snapshot.decks.A} other={snapshot.decks.B} />
        <LiveMixer engine={engine} snapshot={snapshot} />
        <LiveDeck engine={engine} deck={snapshot.decks.B} other={snapshot.decks.A} />
      </div>
    </footer>
  )
}
