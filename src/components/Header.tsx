import { useEffect, useState } from 'react'
import type { StudioSnapshot } from '../audio/engine'
import type { MixTimeline } from '../lib/aiMixApi'
import type { TelegramStatus } from '../lib/telegramApi'
import { cn } from '../lib/cn'
import { PauseIcon, PlayIcon } from './ui/Icons'
import { PartyQr } from './telegram/PartyQr'

interface HeaderProps {
  snapshot: StudioSnapshot
  onTogglePlay: () => void
  onOpenParty: () => void
  partyActive?: boolean
  aiTimeline?: MixTimeline | null
  mode?: 'party' | 'live'
  onModeChange?: (mode: 'party' | 'live') => void
  onOpenArchive?: () => void
  onToggleZen?: () => void
  onOpenProjector?: () => void
  archiveCount?: number
  telegramStatus?: TelegramStatus | null
  onOpenTelegram?: () => void
}

function Metric({
  label,
  value,
  accent,
}: {
  label: string
  value: string
  accent?: boolean
}) {
  return (
    <div className="flex min-w-[100px] flex-col justify-center border-l border-line px-3.5">
      <span className="text-[6.5px] tracking-[0.18em] text-muted">{label}</span>
      <span
        className={cn(
          'mt-[3px] whitespace-nowrap text-[8px] font-medium tracking-[0.06em]',
          accent ? 'text-neon' : 'text-ink',
        )}
      >
        {value}
      </span>
    </div>
  )
}

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export function Header({
  snapshot,
  onTogglePlay,
  onOpenParty,
  partyActive = false,
  aiTimeline = null,
  mode = 'party',
  onModeChange,
  onOpenArchive,
  onToggleZen,
  onOpenProjector,
  archiveCount = 0,
  telegramStatus = null,
  onOpenTelegram,
}: HeaderProps) {
  const now = useClock()
  const time = now.toLocaleTimeString('en-GB', { hour12: false })
  const date = now
    .toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
    .replace(/\//g, '.')
  const live = snapshot.playing
  const preparing = snapshot.demoStatus === 'loading'
  const aiTrackCount = aiTimeline?.track_count ?? 0
  const aiBpmMin = aiTimeline?.tracks.length
    ? Math.min(...aiTimeline.tracks.map((track) => track.bpm))
    : 0
  const aiBpmMax = aiTimeline?.tracks.length
    ? Math.max(...aiTimeline.tracks.map((track) => track.bpm))
    : 0

  return (
    <header className="relative z-20 flex h-[56px] shrink-0 items-stretch border-b border-line-strong bg-paper/95">
      <div className="flex items-center gap-3 border-r border-line px-4">
        <div className="relative flex h-8 w-8 items-center justify-center border border-ink bg-ink text-paper">
          <svg viewBox="0 0 28 28" className="h-5 w-5" aria-hidden="true">
            <path
              d="M16.6 3.2a9.3 9.3 0 1 0 8.2 13.4 8.1 8.1 0 0 1-8.2-13.4Z"
              fill="none"
              stroke="#F48FB1"
              strokeWidth="1.3"
            />
            <path
              d="M4 18.2h3l1.6-5.2 2.4 10.2 2.5-12.4 2 9.4 1.4-2.4H21"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.1"
            />
            <rect x="23" y="4" width="3" height="3" fill="#E61E6E" />
          </svg>
          <span className="absolute -right-px -top-px h-1 w-1 bg-neon" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="flex items-baseline gap-1.5">
              <h1 className="whitespace-nowrap font-display text-[15px] font-bold leading-none tracking-[0.02em]">
                TWILIGHT <span className="text-neon">DJ</span>
              </h1>
              <span className="text-[6.5px] tracking-[0.1em] text-muted">V.03</span>
            </div>
            <div className="seg mode-switch h-[19px]" role="tablist" aria-label="Twilight DJ mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'party'}
                className={cn('inline-flex items-center gap-1 !px-2 !text-[6.5px]', mode === 'party' && 'is-on')}
                onClick={() => {
                  onModeChange?.('party')
                  onOpenParty()
                }}
                title="Twilight DJ live party queue"
              >
                <svg viewBox="0 0 12 12" className="h-[8px] w-[8px]" aria-hidden="true">
                  <path d="M2 2.5 9.5 6 2 9.5V2.5Z" fill="currentColor" />
                  <path d="M10.2 2.2v7.6" stroke="currentColor" strokeWidth="0.8" />
                </svg>
                PARTY DJ
                {partyActive && <span className="ml-0.5 inline-block h-[3px] w-[3px] bg-white/80" aria-hidden="true" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'live'}
                className={cn('inline-flex items-center gap-1 !px-2 !text-[6.5px]', mode === 'live' && 'is-on')}
                onClick={() => onModeChange?.('live')}
                title="LIVE DECKS performance console"
              >
                <svg viewBox="0 0 12 12" className="h-[8px] w-[8px]" aria-hidden="true">
                  <path d="M1.5 3.5h9M1.5 6h9M1.5 8.5h9" stroke="currentColor" strokeWidth="1" />
                  <rect x="3" y="2.3" width="1.4" height="2.4" fill="currentColor" />
                  <rect x="7.7" y="4.8" width="1.4" height="2.4" fill="currentColor" />
                </svg>
                LIVE DECKS
              </button>
            </div>
          </div>
          <p className="mt-1 text-[6.5px] tracking-[0.19em] text-muted">
            REALTIME PARTY INTELLIGENCE / GENERATIVE VISUAL SYSTEM
          </p>
        </div>
      </div>

      <div className="hidden items-stretch xl:flex">
        <Metric
          label="SESSION"
          value={aiTimeline ? `RENDER — ${aiTrackCount} TRACK MIX` : partyActive ? 'PARTY — LIVE QUEUE' : '001 — TWILIGHT'}
        />
        <Metric
          label={aiTimeline ? 'RENDER / TEMPO' : 'TEMPO / A · B'}
          value={
            aiTimeline
              ? Math.abs(aiBpmMax - aiBpmMin) < 0.2
                ? `${aiBpmMin.toFixed(1)} BPM`
                : `${aiBpmMin.toFixed(1)} → ${aiBpmMax.toFixed(1)} BPM`
              : `${snapshot.decks.A.bpm.toFixed(1)} / ${snapshot.decks.B.bpm.toFixed(1)}`
          }
          accent={snapshot.playing}
        />
      </div>

      <div className="hidden items-stretch xl:flex">
        <Metric label="SAMPLE RATE" value={`${(snapshot.sampleRate / 1000).toFixed(1)} kHz / 32 BIT`} />
        <Metric
          label="OUTPUT"
          value={live ? 'MASTER / ACTIVE' : 'MASTER / MUTED'}
          accent={live}
        />
      </div>

      <div className="ml-auto flex items-stretch">
        {onOpenTelegram && (
          <button
            type="button"
            onClick={onOpenTelegram}
            className="flex items-center gap-1.5 border-l border-line px-2.5 text-[6.5px] font-medium tracking-[0.12em] text-ink transition-colors hover:bg-panel-head"
            aria-label="Open Telegram crowd bot settings"
            title="Telegram Party Crowd Bot"
          >
            <span className={cn('live-dot', telegramStatus?.running && 'is-live')} />
            TG BOT
            <span className="hidden text-[5.5px] text-muted xl:inline">
              {telegramStatus?.bot_username ? `@${telegramStatus.bot_username}` : telegramStatus?.enabled ? 'START' : 'OFF'}
            </span>
          </button>
        )}
        <span className="hidden flex-col justify-center border-l border-line px-2 text-[5px] leading-[1.25] tracking-[0.08em] text-muted md:flex">
          <span>PARTY</span>
          <span>QR</span>
        </span>
        <PartyQr status={telegramStatus} size={27} compact className="m-1 hidden md:flex" />
        {onOpenArchive && (
          <button
            type="button"
            onClick={onOpenArchive}
            className="hidden items-center gap-1.5 border-l border-line px-2.5 text-[6.5px] font-medium tracking-[0.12em] text-ink transition-colors hover:bg-panel-head md:flex"
            aria-label="Open mix archive"
            title="Open the export archive"
          >
            <svg viewBox="0 0 12 12" className="h-[9px] w-[9px]" aria-hidden="true">
              <path d="M1.4 3.5h9.2v7H1.4zM1 1.6h10v2H1zM4.2 5.5h3.6" stroke="currentColor" strokeWidth="0.9" fill="none" />
            </svg>
            ARCHIVE
            {archiveCount > 0 && <span className="text-tabular text-neon">{String(archiveCount).padStart(2, '0')}</span>}
          </button>
        )}
        {onOpenProjector && (
          <button
            type="button"
            onClick={onOpenProjector}
            className="hidden items-center gap-1.5 border-l border-line px-2.5 text-[6.5px] font-medium tracking-[0.12em] text-ink transition-colors hover:bg-panel-head lg:flex"
            aria-label="Open projector window"
            title="Open second-screen / projector window"
          >
            <svg viewBox="0 0 12 12" className="h-[9px] w-[9px]" aria-hidden="true">
              <rect x="1.2" y="2" width="9.6" height="6.4" stroke="currentColor" strokeWidth="0.9" fill="none" />
              <path d="M4.8 4.1 8 5.7 4.8 7.3z" fill="currentColor" />
              <path d="M4 10.6h4M6 8.4v2.2" stroke="currentColor" strokeWidth="0.9" />
            </svg>
            PROJ
          </button>
        )}
        {onToggleZen && (
          <button
            type="button"
            onClick={onToggleZen}
            className="flex items-center gap-1.5 border-l border-line px-2.5 text-[6.5px] font-medium tracking-[0.12em] text-ink transition-colors hover:bg-panel-head"
            aria-label="Enter ZEN fullscreen visualizer"
            title="ZEN / fullscreen visualizer"
          >
            <svg viewBox="0 0 12 12" className="h-[9px] w-[9px]" aria-hidden="true">
              <path d="M1.4 4.4V1.4h3M7.6 1.4h3v3M10.6 7.6v3h-3M4.4 10.6h-3v-3" stroke="currentColor" strokeWidth="1" fill="none" />
            </svg>
            ZEN
          </button>
        )}
        <button
          type="button"
          onClick={onTogglePlay}
          className="group flex items-center gap-2 border-l border-line px-3 text-left transition-colors hover:bg-panel-head"
          aria-label={live ? 'Pause session' : 'Play session'}
          title={live ? 'Pause the session' : 'Start the session'}
        >
          <span
            className={cn(
              'flex h-6 w-6 shrink-0 items-center justify-center border transition-colors',
              live
                ? 'border-ink bg-ink text-paper'
                : 'border-neon bg-neon text-white group-hover:bg-neon/90',
            )}
          >
            {live ? <PauseIcon size={9} /> : <PlayIcon size={9} />}
          </span>
          <span className="hidden flex-col xl:flex">
            <span className="text-[6px] tracking-[0.14em] text-muted">MASTER</span>
            <span className="mt-[2px] text-[8px] font-semibold tracking-[0.09em] text-ink">
              {live ? 'PAUSE' : preparing ? 'START / QUEUE' : 'PLAY DEMO'}
            </span>
          </span>
        </button>
        <div className="hidden items-center gap-2 border-l border-line px-4 xl:flex">
          <span className={cn('live-dot', (live || preparing) && 'is-live')} />
          <div>
            <p className="text-[6.5px] tracking-[0.16em] text-muted">ENGINE STATUS</p>
            <p className="mt-[3px] text-[8px] font-semibold tracking-[0.1em]">
              {preparing
                ? 'PREPARING'
                : snapshot.contextState === 'running'
                  ? live
                    ? 'ON AIR'
                    : 'READY'
                  : 'STANDBY'}
            </p>
          </div>
        </div>
        <div className="hidden flex-col justify-center border-l border-line px-4 text-right sm:flex">
          <span className="text-tabular text-[10px] font-medium tracking-[0.08em]">{time}</span>
          <span className="mt-[2px] text-[6.5px] tracking-[0.14em] text-muted">{date} / LOCAL</span>
        </div>
        <div className="hidden w-[54px] items-center justify-center border-l border-line xl:flex">
          <div className="grid grid-cols-2 gap-[3px]">
            <span className="h-[5px] w-[5px] bg-ink" />
            <span className="h-[5px] w-[5px] bg-line-strong" />
            <span className="h-[5px] w-[5px] bg-line-strong" />
            <span className="h-[5px] w-[5px] bg-neon" />
          </div>
        </div>
        <div className="flex w-6 items-center justify-center border-l border-line-strong bg-ink">
          <span className="h-8 w-px bg-paper/20" />
        </div>
      </div>
    </header>
  )
}
