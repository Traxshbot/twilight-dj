import { useEffect, useRef, useState } from 'react'
import type { AudioEngine, DeckId, DeckSnapshot, StudioSnapshot } from '../../audio/engine'
import { filterFrequency } from '../../audio/engine'
import { useMix } from '../../hooks/useMix'
import { cn } from '../../lib/cn'
import { addFilesToDeck } from '../../lib/trackLoader'
import {
  ChevronIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  UploadIcon,
} from '../ui/Icons'

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function MasterClock({ engine }: { engine: AudioEngine }) {
  const [clock, setClock] = useState({ bar: 0, beat: 1, time: 0 })

  useEffect(() => {
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      if (now - last > 90) {
        last = now
        const beat = engine.getBeatInfo()
        const info = engine.getTrackInfo(beat.activeDeck)
        setClock({
          bar: beat.bar + 1,
          beat: Math.floor(beat.beatInBar) + 1,
          time: info.current,
        })
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine])

  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-1.5">
        <span className="font-display text-[16px] leading-none tracking-[-0.04em] xl:text-[18px]">
          {String(clock.bar).padStart(2, '0')}.{clock.beat}
        </span>
        <span className="text-[6px] tracking-[0.1em] text-muted">BAR.BT</span>
      </div>
      <div className="mt-[4px] text-tabular text-[7px] tracking-[0.08em] text-muted">
        {formatTime(clock.time)} / SESSION
      </div>
    </div>
  )
}

function LevelBars({ engine, id }: { engine: AudioEngine; id: DeckId }) {
  const refs = useRef<Array<HTMLSpanElement | null>>([])

  useEffect(() => {
    let raf = 0
    const tick = () => {
      const level = Math.min(1, engine.getLevel(id) * 5.4)
      const lit = Math.round(level * 9)
      refs.current.forEach((bar, index) => {
        if (!bar) return
        const active = index < lit
        bar.style.opacity = active ? (index > 6 ? '0.95' : '0.8') : '0.14'
        bar.style.transform = active ? 'scaleY(1)' : 'scaleY(0.35)'
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, id])

  return (
    <div className="flex h-[15px] w-[34px] shrink-0 items-end gap-[2.5px]" aria-hidden="true">
      {Array.from({ length: 9 }).map((_, index) => (
        <span
          key={index}
          ref={(node) => {
            refs.current[index] = node
          }}
          className={cn(
            'w-[2px] origin-bottom transition-opacity duration-100',
            index > 5 ? 'bg-neon' : id === 'B' ? 'bg-blush' : 'bg-ink',
          )}
          style={{ height: `${4 + index * 1.25}px` }}
        />
      ))}
    </div>
  )
}

function TrackProgress({
  engine,
  id,
  trackKey,
}: {
  engine: AudioEngine
  id: DeckId
  trackKey: string
}) {
  const [state, setState] = useState({ current: 0, duration: 0 })

  useEffect(() => {
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      if (now - last > 110) {
        last = now
        const info = engine.getTrackInfo(id)
        setState({ current: info.current, duration: info.duration })
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, id, trackKey])

  const progress =
    state.duration > 0 ? Math.min(1, Math.max(0, state.current / state.duration)) : 0

  const seek = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    void engine.seek(id, (event.clientX - rect.left) / rect.width)
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className="w-[26px] shrink-0 text-tabular text-[6.5px] text-ink/80">
        {formatTime(state.current)}
      </span>
      <div
        className="group relative h-[14px] min-w-[40px] flex-1 cursor-crosshair"
        onPointerDown={seek}
        role="slider"
        aria-label={`Seek deck ${id}`}
        aria-valuenow={Math.round(progress * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        tabIndex={0}
      >
        <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong/80" />
        <span
          className="absolute inset-x-0 top-1/2 h-[7px] -translate-y-1/2 opacity-40"
          style={{
            backgroundImage:
              'repeating-linear-gradient(to right, transparent 0 15px, rgba(26,26,26,0.18) 15px 16px)',
          }}
        />
        <span
          className={cn(
            'absolute top-1/2 h-[2px] -translate-y-1/2',
            id === 'A' ? 'bg-ink' : 'bg-neon',
          )}
          style={{ width: `${progress * 100}%` }}
        />
        <span
          className="absolute top-1/2 h-[9px] w-[2px] -translate-y-1/2 bg-neon"
          style={{ left: `calc(${progress * 100}% - 1px)` }}
        />
      </div>
      <span className="w-[26px] shrink-0 text-right text-tabular text-[6.5px] text-muted">
        {formatTime(state.duration)}
      </span>
    </div>
  )
}

function FilterControl({
  engine,
  id,
  initial,
}: {
  engine: AudioEngine
  id: DeckId
  initial: number
}) {
  const [value, setValue] = useState(initial)
  const percent = (value + 1) * 50
  const active = Math.abs(value) >= 0.02

  return (
    <div className="w-[108px] shrink-0 xl:w-[146px]">
      <div className="flex items-center justify-between text-[6px] uppercase tracking-[0.1em]">
        <span className="text-muted">FILTER</span>
        <span className={cn('tabular tracking-[0.02em]', active ? 'text-neon' : 'text-muted')}>
          {filterFrequency(value)}
        </span>
      </div>
      <div className="relative flex h-[16px] items-center">
        <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
        <span
          className={cn('absolute top-1/2 h-[2px] -translate-y-1/2', active ? 'bg-neon' : 'bg-ink')}
          style={{
            left: `${Math.min(50, percent)}%`,
            width: `${Math.abs(50 - percent)}%`,
          }}
        />
        <span className="absolute left-1/2 top-1/2 h-[6px] w-px -translate-y-1/2 bg-line-strong" />
        <input
          type="range"
          min={-1}
          max={1}
          step={0.01}
          value={value}
          onDoubleClick={() => {
            setValue(0)
            engine.setFilter(id, 0)
          }}
          onChange={(event) => {
            const next = Number(event.target.value)
            setValue(next)
            engine.setFilter(id, next)
          }}
          className={cn('native-slider relative z-10', active && 'is-accent')}
          aria-label={`Deck ${id} filter`}
        />
      </div>
    </div>
  )
}

function DeckUnit({
  engine,
  deck,
  snapshot,
}: {
  engine: AudioEngine
  deck: DeckSnapshot
  snapshot: StudioSnapshot
}) {
  const [drag, setDrag] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)

  const addFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    void addFilesToDeck(engine, deck.id, Array.from(files))
  }

  const playLabel = deck.playing ? `Pause deck ${deck.id}` : `Play deck ${deck.id}`

  return (
    <div
      className={cn(
        'relative flex min-w-0 flex-1 flex-col justify-between gap-1 px-2 py-1.5 xl:px-3',
        deck.id === 'A' && 'border-r border-line',
      )}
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
        addFiles(event.dataTransfer.files)
      }}
    >
      {drag && (
        <div className="hatch pointer-events-none absolute inset-0 z-30 flex items-center justify-center border border-neon bg-panel/90">
          <div className="border border-neon bg-panel px-3 py-1 text-[8px] font-semibold tracking-[0.16em] text-neon">
            DROP AUDIO / DECK {deck.id}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              'flex h-[17px] w-[17px] shrink-0 items-center justify-center text-[9px] font-semibold',
              deck.id === 'A' ? 'bg-ink text-paper' : 'bg-neon text-white',
            )}
          >
            {deck.id}
          </span>
          <span className="text-[8px] font-semibold tracking-[0.15em]">DECK {deck.id}</span>
          <span className="h-[9px] w-px bg-line" />
          <span className="micro truncate text-muted">
            {deck.isGenerated
              ? 'RENDER'
              : deck.isDemo
                ? 'DEMO SIGNAL'
                : deck.hasTrack
                  ? 'LOCAL AUDIO'
                  : 'NO SIGNAL'}
          </span>
          {deck.hasTrack && (
            <span className="micro hidden text-muted 2xl:inline">
              TRK {String(deck.index + 1).padStart(2, '0')}/{String(deck.count).padStart(2, '0')}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="micro hidden text-muted xl:inline">
            {deck.bpm.toFixed(1)} BPM / {deck.key}
          </span>
          <button
            type="button"
            className="chrome-btn"
            onClick={() => inputRef.current?.click()}
            title={`Load audio files into deck ${deck.id}`}
          >
            <UploadIcon size={9} />
            LOAD
          </button>
        </div>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <div className="flex shrink-0 items-center gap-[3px]">
          <button
            type="button"
            className="icon-btn"
            onClick={() => void engine.nextTrack(deck.id, -1)}
            disabled={deck.count < 2}
            aria-label={`Previous track on deck ${deck.id}`}
            title="Previous track"
          >
            <PrevIcon size={9} />
          </button>
          <button
            type="button"
            className={cn('icon-btn is-play', deck.playing && 'is-on')}
            onClick={() => void engine.toggleDeck(deck.id)}
            disabled={!deck.hasTrack}
            aria-label={playLabel}
            title={playLabel}
          >
            {deck.playing ? <PauseIcon size={11} /> : <PlayIcon size={11} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void engine.nextTrack(deck.id, 1)}
            disabled={deck.count < 2}
            aria-label={`Next track on deck ${deck.id}`}
            title="Next track"
          >
            <NextIcon size={9} />
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[10px] font-semibold leading-tight tracking-[0.01em]">
            {deck.title}
          </div>
          <div className="mt-[1px] flex items-center gap-1.5 truncate text-[6.5px] tracking-[0.08em] text-muted">
            <span className="truncate">{deck.artist}</span>
            {deck.count > 1 && (
              <span className="shrink-0 text-ink/40">
                +{String(deck.count - 1).padStart(2, '0')} IN QUEUE
              </span>
            )}
          </div>
        </div>
        <LevelBars engine={engine} id={deck.id} />
      </div>

      <div className="flex items-center gap-3">
        <TrackProgress engine={engine} id={deck.id} trackKey={`${deck.index}-${deck.title}`} />
        <FilterControl engine={engine} id={deck.id} initial={deck.filter} />
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a,.m4b,.aac"
        multiple
        aria-label={`Upload audio files to deck ${deck.id}`}
        className="sr-only"
        onChange={(event) => {
          addFiles(event.target.files)
          event.target.value = ''
        }}
      />

      {snapshot.demoStatus === 'loading' && !deck.hasTrack && (
        <span className="pointer-events-none absolute inset-x-3 bottom-1 text-[6px] tracking-[0.12em] text-neon">
          RENDERING DEMO SIGNAL…
        </span>
      )}
    </div>
  )
}

function MiniFader({
  value,
  onChange,
  ariaLabel,
}: {
  value: number
  onChange: (value: number) => void
  ariaLabel: string
}) {
  return (
    <div className="relative flex h-[16px] items-center">
      <span className="absolute inset-x-0 top-1/2 h-px bg-line-strong" />
      <span
        className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-ink"
        style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }}
      />
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="native-slider relative z-10"
        aria-label={ariaLabel}
      />
    </div>
  )
}

function MasterUnit({ engine, snapshot }: { engine: AudioEngine; snapshot: StudioSnapshot }) {
  const [volume, setVolume] = useState(snapshot.masterVolume)

  return (
    <div className="flex w-[124px] shrink-0 flex-col justify-between border-r border-line pr-2 xl:w-[142px] xl:pr-3">
      <div className="flex items-center justify-between">
        <span className="micro text-muted">MASTER OUT</span>
        <span className="flex items-center gap-1 text-[6px] tracking-[0.12em] text-muted">
          <span className={cn('live-dot', snapshot.playing && 'is-live')} />
          {snapshot.playing ? 'LIVE' : 'IDLE'}
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void engine.toggleMaster()}
          className={cn(
            'relative flex h-9 w-9 shrink-0 items-center justify-center border transition-colors',
            snapshot.playing
              ? 'border-neon bg-neon text-white hover:bg-neon/90'
              : 'border-ink bg-ink text-paper hover:bg-ink/90',
          )}
          aria-label={snapshot.playing ? 'Pause session' : 'Start session'}
          title="Play / pause session [Space]"
        >
          {snapshot.playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
          <span className="absolute -right-px -top-px h-1.5 w-1.5 bg-blush" />
        </button>
        <MasterClock engine={engine} />
      </div>
      <div>
        <div className="flex items-center justify-between text-[6px] tracking-[0.1em] text-muted">
          <span>VOLUME</span>
          <span className="text-tabular text-ink/70">{Math.round(volume * 100)}</span>
        </div>
        <MiniFader
          value={volume}
          onChange={(next) => {
            setVolume(next)
            engine.setMasterVolume(next)
          }}
          ariaLabel="Master volume"
        />
      </div>
    </div>
  )
}

function Mixer({ engine, snapshot }: { engine: AudioEngine; snapshot: StudioSnapshot }) {
  const mix = useMix(engine)
  const percent = mix * 100
  const canMix = snapshot.decks.A.hasTrack && snapshot.decks.B.hasTrack

  return (
    <div className="flex w-[232px] shrink-0 flex-col justify-between border-r border-line px-2 xl:w-[272px] xl:px-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="micro text-muted">CROSSFADER</span>
          <span className="text-tabular text-[7px] text-ink/60">
            {Math.round(percent).toString().padStart(2, '0')}·{Math.round(100 - percent).toString().padStart(2, '0')}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={cn('chrome-btn h-[18px]', snapshot.auto && 'is-active')}
            onClick={() => void engine.setAuto(!snapshot.auto)}
            disabled={!canMix}
            title={canMix ? 'Automatic crossfade' : 'Load both decks to enable auto-mix'}
          >
            AUTO
          </button>
          <div className="seg h-[18px]">
            {[4, 8, 16].map((seconds) => (
              <button
                key={seconds}
                type="button"
                className={cn(snapshot.autoSpan === seconds && 'is-on')}
                onClick={() => engine.setAutoSpan(seconds)}
                title={`${seconds} second crossfade`}
              >
                {seconds}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div>
        <div className="mb-[2px] flex items-center justify-between text-[7px] font-semibold tracking-[0.1em]">
          <span>A</span>
          <span className="micro font-normal text-muted">
            {snapshot.auto ? `AUTO / ${snapshot.autoSpan}s` : 'MANUAL XFADE'}
          </span>
          <span className={cn(percent > 50 ? 'text-neon' : 'text-ink')}>B</span>
        </div>
        <div className="relative flex h-[26px] items-center">
          <span
            className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2"
            style={{
              background:
                'linear-gradient(to right, #1A1A1A 0%, #4A4844 38%, #A9A49E 50%, #F48FB1 72%, #E61E6E 100%)',
            }}
          />
          <span
            className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-between px-[1px]"
            aria-hidden="true"
          >
            {Array.from({ length: 17 }).map((_, index) => (
              <span
                key={index}
                className={cn('w-px bg-paper/50', index % 4 === 0 ? 'h-[8px]' : 'h-[4px]')}
              />
            ))}
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={mix}
            disabled={!canMix}
            onPointerDown={() => {
              if (snapshot.auto) void engine.setAuto(false)
            }}
            onChange={(event) => engine.setMix(Number(event.target.value))}
            className="native-slider is-tall relative z-10 disabled:opacity-40"
            aria-label="Crossfader"
          />
        </div>
      </div>

      <div className="flex items-center justify-between text-[6px] tracking-[0.1em] text-muted">
        <span>{snapshot.auto ? 'AUTO MIX ARMED' : canMix ? 'A / B MANUAL' : 'SINGLE DECK / RENDER'}</span>
        <span className="flex items-center gap-1.5">
          <span className={cn('live-dot', snapshot.auto && 'is-live')} />
          {snapshot.auto ? `${snapshot.autoSpan}s FADE` : canMix ? 'LOCKED' : 'B OFFLINE'}
        </span>
      </div>
    </div>
  )
}

export function ControlDeck({ engine, snapshot }: { engine: AudioEngine; snapshot: StudioSnapshot }) {
  const [collapsed, setCollapsed] = useState(false)
  const mix = useMix(engine)

  const status =
    snapshot.demoStatus === 'loading'
      ? 'RENDERING DEMO SIGNAL'
      : snapshot.playing
        ? 'SESSION LIVE / AUDIO ANALYSIS ACTIVE'
        : 'SIGNAL READY / PRESS PLAY OR LOAD AUDIO'

  return (
    <footer className="relative z-30 shrink-0 border-t border-line-strong bg-panel-head">
      <div className="flex h-[22px] items-center justify-between border-b border-line px-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="text-[7px] font-semibold tracking-[0.17em] text-neon">INPUT / MIX</span>
          <span className="text-[7px] tracking-[0.14em] text-ink/70">CONTROL DECK</span>
          <span className="hidden text-[6.5px] tracking-[0.1em] text-muted md:inline">
            2 CHANNEL / 4 BAND / WEB AUDIO
          </span>
          <span className="h-[9px] w-px bg-line" />
          <span className="flex min-w-0 items-center gap-1.5 text-[6.5px] tracking-[0.1em] text-muted">
            <span
              className={cn(
                'live-dot',
                (snapshot.playing || snapshot.demoStatus === 'loading') && 'is-live',
              )}
            />
            <span className="truncate">{status}</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-[6.5px] tracking-[0.1em] text-muted">
          <span className="hidden xl:inline">SPACE = PLAY / PAUSE</span>
          <span className="hidden 2xl:inline">DROP AUDIO ON DECK</span>
          <span className="hidden xl:inline">
            MIX A/B {Math.round((1 - mix) * 100)}·{Math.round(mix * 100)}
          </span>
          <button
            type="button"
            className="chrome-btn is-ghost h-[16px] border-0 px-1 text-[6.5px] text-ink"
            onClick={() => setCollapsed((value) => !value)}
            aria-expanded={!collapsed}
          >
            {collapsed ? 'SHOW DECK' : 'HIDE DECK'}
            <ChevronIcon className={cn('transition-transform', collapsed && 'rotate-180')} size={9} />
          </button>
        </div>
      </div>

      <div
        className={cn(
          'overflow-hidden px-3 transition-all duration-200',
          collapsed ? 'h-0 py-0 opacity-0' : 'h-[90px] py-2 opacity-100',
        )}
      >
        <div className="flex h-full items-stretch">
          <MasterUnit engine={engine} snapshot={snapshot} />
          <DeckUnit engine={engine} deck={snapshot.decks.A} snapshot={snapshot} />
          <Mixer engine={engine} snapshot={snapshot} />
          <DeckUnit engine={engine} deck={snapshot.decks.B} snapshot={snapshot} />
        </div>
      </div>
    </footer>
  )
}
