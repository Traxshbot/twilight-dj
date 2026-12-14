import type { PartyDjSnapshot } from '../../lib/partyDj'
import { partyTime } from '../../lib/partyApi'
import { cn } from '../../lib/cn'

const ACTION_TONE: Record<string, string> = {
  tease: 'text-blush',
  buildup: 'text-neon',
  mashup: 'text-neon',
  blend: 'text-blush',
  echo: 'text-blush',
  cut: 'text-neon',
  drop: 'text-white',
  complete: 'text-neon',
  waiting: 'text-muted',
}

export function PartyBar({
  hud,
  onForce,
  onOpenConsole,
  onStop,
}: {
  hud: PartyDjSnapshot
  onForce: () => void
  onOpenConsole: () => void
  onStop: () => void
}) {
  const progress = hud.duration > 0 ? Math.min(1, hud.currentTime / hud.duration) : 0
  const accent =
    hud.phase === 'drop'
      ? 'border-neon bg-neon text-white'
      : hud.phase === 'buildup'
        ? 'border-neon bg-panel text-neon'
        : 'border-line-strong bg-panel text-ink'
  return (
    <section className="party-bar flex h-[46px] shrink-0 items-stretch border-t border-line-strong bg-panel-head">
      <div className="flex w-[210px] shrink-0 items-center gap-2 border-r border-line px-3">
        <span className={cn('live-dot', hud.active && 'is-live')} />
        <div className="min-w-0">
          <div className="text-[5.5px] tracking-[0.16em] text-muted">TWILIGHT DJ / PARTY</div>
          <div className={cn('mt-[2px] truncate text-[8px] font-semibold tracking-[0.1em]', ACTION_TONE[hud.phase] ?? 'text-ink')}>
            {hud.action}
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-3 border-r border-line px-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 text-[5.5px] tracking-[0.08em] text-muted">
            <span className="truncate">
              NOW / {hud.currentTitle || '—'} <span className="text-ink/40">· DECK {hud.currentDeck}</span>
              {hud.currentRequestedBy && (
                <span className="ml-1 inline-block border border-neon bg-neon/10 px-1 py-[1px] text-[5px] tracking-[0.06em] text-neon">
                  REQ {hud.currentRequestedBy}
                </span>
              )}
              {hud.crowdLocked && (
                <span className="ml-1 inline-block border border-ink px-1 py-[1px] text-[5px] tracking-[0.06em] text-ink">
                  CROWD LOCK
                </span>
              )}
            </span>
            <span className="shrink-0 text-tabular text-ink/60">
              {partyTime(hud.currentTime)} / {partyTime(hud.duration)}
            </span>
          </div>
          <div className="relative mt-[3px] h-[4px] border border-line bg-paper">
            <div className="h-full bg-neon" style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="mt-[2px] flex items-center justify-between gap-2 text-[5.5px] tracking-[0.07em] text-muted">
            <span className="truncate text-blush">
              NEXT / {hud.nextTitle || '—'}
              {hud.nextRequestedBy ? ` · REQ ${hud.nextRequestedBy}` : ''}
              {hud.nextReady ? ' · ARMED' : hud.nextTitle ? ' · PREPARING' : ''}
            </span>
            <span className="shrink-0">
              {hud.pendingCount > 0 ? `${hud.pendingCount} PENDING / ` : ''}
              {hud.detail}
            </span>
          </div>
        </div>
        <div className="hidden w-[112px] shrink-0 text-right md:block">
          <div className="text-tabular text-[11px] font-semibold leading-none">{hud.bpm.toFixed(1)}</div>
          <div className="mt-[2px] truncate text-[5px] tracking-[0.08em] text-neon">
            {hud.styleId ? `EAR ${String(hud.styleId).padStart(2, '0')} / ${hud.taste}%` : 'EAR / LISTENING'}
          </div>
          <div className="mt-[1px] truncate text-[4.5px] tracking-[0.08em] text-muted">{hud.styleLabel}</div>
        </div>
      </div>

      <div className="flex w-[230px] shrink-0 items-center gap-1.5 px-2">
        <button
          type="button"
          className={cn('flex h-[28px] flex-1 items-center justify-center border px-2 text-[6.5px] font-semibold tracking-[0.09em]', accent)}
          onClick={onForce}
          disabled={!hud.active || !hud.nextTitle}
          title="Force the next drop / transition"
        >
          NEXT DROP / MIX NOW
        </button>
        <button type="button" className="chrome-btn h-[28px] !px-2 !text-[6px]" onClick={onOpenConsole}>
          QUEUE
        </button>
        <button type="button" className="chrome-btn h-[28px] !px-2 !text-[6px]" onClick={onStop} title="Stop party queue">
          STOP
        </button>
      </div>
    </section>
  )
}
