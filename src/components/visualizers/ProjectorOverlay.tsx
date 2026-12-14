import type { SyncFrame } from '../../lib/projectorSync'
import { cn } from '../../lib/cn'

export function ProjectorOverlay({
  frame,
  stale,
}: {
  frame: SyncFrame | null
  stale: boolean
}) {
  const earLabel = frame?.earLabel || 'AI EAR: WAITING FOR MAIN CONSOLE'
  const now = frame ? `${frame.trackTitle || 'NO TRACK'}${frame.artist ? ` — ${frame.artist}` : ''}` : 'REMOTE VISUALIZER / NO SIGNAL'
  const meta = frame
    ? `${frame.bpm.toFixed(1)} BPM · BAR ${String((frame.currentBar % 8) + 1).padStart(2, '0')} · DECK ${frame.activeDeck} · ${frame.djAction}`
    : 'SCAN THE PARTY QR TO REQUEST A TRACK'
  return (
    <div className="projector-overlay pointer-events-none fixed inset-x-0 bottom-[72px] z-[90] flex items-end gap-2 px-3">
      <div className="min-w-0 flex-1 border border-line-strong bg-paper/95 px-2.5 py-2 shadow-xl backdrop-blur-sm">
        <div className="flex items-center gap-2 text-[5.5px] tracking-[0.12em]">
          <span className={cn('live-dot', frame ? 'is-live' : '')} />
          <span className={cn('font-semibold', stale ? 'text-loud' : 'text-neon')}>
            {stale ? 'SYNC LOST / REPLAYING LAST FRAME' : frame?.earLabel ? 'AI EAR / REMOTE SYNC' : 'AI EAR / LISTENING'}
          </span>
          {frame && (
            <>
              <span className="text-muted">TASTE</span>
              <span className="text-ink">{frame.earScore}%</span>
              <span className="text-muted">STYLE</span>
              <span className="text-blush">{String(frame.styleId).padStart(2, '0')} / {frame.styleName}</span>
            </>
          )}
        </div>
        <div className="mt-1 overflow-hidden border-y border-line py-1 text-[7px] tracking-[0.09em] text-ink">
          <div className="projector-marquee">
            <span className="mx-4 text-neon">NOW</span> {now}
            {frame?.requestedBy ? <span className="ml-3 text-neon">REQ {frame.requestedBy}</span> : null}
            <span className="mx-4 text-muted">//</span> {meta}
            <span className="mx-4 text-muted">//</span> {earLabel}
          </div>
        </div>
        <div className="mt-1 truncate text-[5.5px] tracking-[0.07em] text-muted">
          {earLabel}
          {frame ? ` · ${frame.transitionReason}` : ''}
        </div>
      </div>

      {frame?.qrUrl ? (
        <a
          href={frame.qrUrl}
          target="_blank"
          rel="noreferrer"
          className="pointer-events-auto flex shrink-0 flex-col items-center gap-1 border border-line-strong bg-paper p-1.5 shadow-xl"
          title="Telegram party request QR"
        >
          <img src={frame.qrUrl} alt="Telegram party request QR" className="h-[72px] w-[72px] bg-white" />
          <span className="text-[4.5px] font-semibold tracking-[0.1em] text-ink">PARTY QR / REQUEST</span>
        </a>
      ) : (
        <div className="shrink-0 border border-line-strong bg-paper px-2 py-2 text-[5px] tracking-[0.08em] text-muted">
          TG BOT
          <br />
          OFFLINE
        </div>
      )}
    </div>
  )
}
