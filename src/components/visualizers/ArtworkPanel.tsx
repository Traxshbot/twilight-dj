import { useEffect, useRef, useState } from 'react'
import type { AudioEngine, DeckId, StudioSnapshot } from '../../audio/engine'
import { useMix } from '../../hooks/useMix'
import { apiUrl, type MixTimeline } from '../../lib/aiMixApi'
import { bandEnergy, clamp, PALETTE } from '../../lib/audioViz'
import { cn } from '../../lib/cn'
import { Panel } from '../ui/Panel'
import { CoverArt } from './CoverArt'
import { GenerativeCover } from './GenerativeCover'

function formatLength(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60)
    .toString()
    .padStart(2, '0')}`
}

export function ArtworkPanel({
  engine,
  snapshot,
  timeline,
  requestedBy = '',
}: {
  engine: AudioEngine
  snapshot: StudioSnapshot
  timeline?: MixTimeline | null
  requestedBy?: string
}) {
  const mix = useMix(engine)
  const followDeck: DeckId = mix >= 0.5 ? 'B' : 'A'
  const [selected, setSelected] = useState<DeckId | null>(null)
  const [timelineTime, setTimelineTime] = useState(0)
  const deckId = selected ?? followDeck
  const deck = snapshot.decks[deckId]
  const aiTrack =
    timeline && !selected
      ? timeline.tracks.find(
          (track, index) =>
            timelineTime >= track.mix_start &&
            (timelineTime < track.mix_end ||
              (index === timeline.tracks.length - 1 && timelineTime <= timeline.duration)),
        ) ?? timeline.tracks[timeline.tracks.length - 1]
      : null
  const displayTitle = aiTrack?.title ?? deck.title
  const displayArtist = aiTrack?.artist ?? deck.artist
  const displayBpm = aiTrack?.bpm ?? deck.bpm
  const displayKey = aiTrack?.camelot ?? deck.key
  const displayDuration = aiTrack?.duration ?? deck.duration
  const displayCover = aiTrack ? (aiTrack.cover_url ?? null) : deck.coverUrl
  const coverSeed = `${displayTitle}|${displayArtist}`

  useEffect(() => {
    if (!timeline) {
      setTimelineTime(0)
      return
    }
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      if (now - last > 420) {
        last = now
        setTimelineTime(engine.getDeckTime('A'))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, timeline])

  const coverRef = useRef<HTMLDivElement>(null)
  const auraRef = useRef<HTMLDivElement>(null)
  const bassFillRef = useRef<HTMLDivElement>(null)
  const bassTextRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (selected && !snapshot.decks[selected].hasTrack) setSelected(null)
  }, [selected, snapshot.decks])

  useEffect(() => {
    const analyser = engine.getAnalyser()
    const data = new Uint8Array(analyser.frequencyBinCount)
    let raf = 0
    let smooth = 0
    const sampleRate = engine.getSnapshot().sampleRate
    const tick = () => {
      analyser.getByteFrequencyData(data)
      const raw = bandEnergy(data, sampleRate, 28, 110)
      smooth += (raw - smooth) * 0.22
      const pulse = clamp(smooth * 1.6)
      if (coverRef.current) {
        coverRef.current.style.transform = `scale(${1 + pulse * 0.045})`
      }
      if (auraRef.current) {
        auraRef.current.style.opacity = `${pulse * 0.55}`
        auraRef.current.style.transform = `scale(${1 + pulse * 0.07})`
      }
      if (bassFillRef.current) {
        bassFillRef.current.style.width = `${Math.min(100, pulse * 128)}%`
      }
      if (bassTextRef.current) {
        bassTextRef.current.textContent = `${Math.round(pulse * 100)
          .toString()
          .padStart(2, '0')}%`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine])

  return (
    <Panel
      index="03"
      title="ARTWORK"
      bodyClassName="artwork-body"
      aside={
        <>
          <button
            type="button"
            className={cn('deck-chip !h-[16px]', deckId === 'A' && 'is-active')}
            onClick={() => setSelected((current) => (current === 'A' ? null : 'A'))}
            title="Preview deck A artwork"
          >
            A
          </button>
          <button
            type="button"
            className={cn('deck-chip is-b !h-[16px]', deckId === 'B' && 'is-active')}
            onClick={() => setSelected((current) => (current === 'B' ? null : 'B'))}
            disabled={!snapshot.decks.B.hasTrack}
            title={snapshot.decks.B.hasTrack ? 'Preview deck B artwork' : 'Deck B is offline'}
          >
            B
          </button>
          <span className={cn('live-dot', deck.playing && 'is-live')} />
        </>
      }
    >
      <div className="flex h-full min-h-0 items-center gap-2.5 p-2 xl:p-2.5">
        <div className="artwork-cover relative aspect-square shrink-0 self-center border border-line-strong bg-paper">
          <span className="absolute -left-px -top-px z-10 h-2 w-2 border-l border-t border-neon" />
          <span className="absolute -right-px -top-px z-10 h-2 w-2 border-r border-t border-neon" />
          <span className="absolute -bottom-px -left-px z-10 h-2 w-2 border-b border-l border-neon" />
          <span className="absolute -bottom-px -right-px z-10 h-2 w-2 border-b border-r border-neon" />
          <div className="absolute inset-[6px] overflow-hidden">
            <div
              ref={coverRef}
              className="h-full w-full will-change-transform"
              style={{ transformOrigin: '50% 50%' }}
            >
              {displayCover ? (
                <img
                  src={apiUrl(displayCover)}
                  alt={`Cover art for ${displayTitle}`}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              ) : deck.isDemo && !aiTrack ? (
                <CoverArt variant={deck.variant} code={deck.code} />
              ) : (
                <GenerativeCover seed={coverSeed} label={aiTrack ? 'TWILIGHT / SOURCE' : 'TWILIGHT DJ'} />
              )}
            </div>
            <div className="pointer-events-none absolute inset-0 border border-white/10" />
          </div>
          <div
            ref={auraRef}
            className="pointer-events-none absolute inset-0 border-[3px] opacity-0 transition-none"
            style={{ borderColor: PALETTE.neon, transformOrigin: '50% 50%' }}
          />
          <div className="absolute bottom-1 left-1 z-10 flex items-center gap-1 bg-paper/85 px-1 py-[2px] text-[5px] tracking-[0.12em] text-ink">
            <span className={cn('live-dot !h-[3px] !w-[3px]', deck.playing && 'is-live')} />
            {aiTrack ? 'RENDER SOURCE' : `${deckId} - ARTWORK`}
            {displayCover ? ' / ID3' : ' / PROC'}
          </div>
        </div>

        <div className="flex h-full min-w-0 flex-1 flex-col justify-between py-0.5">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-1 text-[6px] tracking-[0.12em] text-muted">
              <span className="truncate">
                {aiTrack
                  ? `RENDER SOURCE / ${String(aiTrack.index + 1).padStart(2, '0')}`
                  : deck.isGenerated
                    ? 'TWILIGHT RENDER'
                    : deck.isDemo
                      ? 'GENERATIVE DEMO'
                      : 'LOCAL AUDIO'}
              </span>
              <span className="shrink-0">
                {aiTrack
                  ? `${String(aiTrack.index + 1).padStart(2, '0')} / ${String(timeline?.track_count ?? 1).padStart(2, '0')}`
                  : `${String(deck.index + 1).padStart(2, '0')} / ${String(Math.max(1, deck.count)).padStart(2, '0')}`}
              </span>
            </div>
            <h3 className="mt-1 line-clamp-2 break-words font-display text-[11px] font-bold uppercase leading-[1.08] tracking-[-0.03em] xl:text-[13px]">
              {displayTitle}
            </h3>
            <p className="mt-[3px] truncate text-[6px] tracking-[0.13em] text-muted">{displayArtist}</p>
            {requestedBy && (
              <span className="mt-1 inline-block border border-neon bg-neon/10 px-1 py-[2px] text-[5.5px] font-semibold tracking-[0.08em] text-neon">
                REQ BY {requestedBy}
              </span>
            )}
          </div>

          <div className="mt-1 min-w-0">
            <div className="border-y border-line py-[3px]">
              {[
                { label: 'BPM', value: displayBpm.toFixed(1) },
                { label: 'KEY', value: displayKey },
                { label: 'LEN', value: formatLength(displayDuration) },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-1 text-[6px] leading-[1.5]"
                >
                  <span className="tracking-[0.12em] text-muted">{item.label}</span>
                  <span className="truncate text-tabular font-medium text-ink">{item.value}</span>
                </div>
              ))}
            </div>
            <div className="mt-1">
              <div className="flex items-center justify-between text-[5.5px] tracking-[0.08em] text-muted">
                <span>SUB / 30—110 HZ</span>
                <span ref={bassTextRef} className="text-tabular text-neon">
                  00%
                </span>
              </div>
              <div className="mt-1 h-[3px] border border-line bg-paper">
                <div ref={bassFillRef} className="h-full w-0 bg-neon" />
              </div>
              <div className="mt-1 flex items-center justify-between gap-1 text-[5.5px] tracking-[0.08em] text-muted">
                <span className="flex min-w-0 items-center gap-1 truncate">
                  <span className={cn('live-dot !h-[3px] !w-[3px]', deck.playing && 'is-live')} />
                  DECK {deckId} / {deck.playing ? 'PLAYING' : 'PAUSED'}
                </span>
                <span className="hidden shrink-0 xl:inline">
                  {selected && selected !== followDeck ? 'MANUAL' : 'FOLLOW'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Panel>
  )
}
