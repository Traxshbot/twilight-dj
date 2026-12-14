import { telegramQrUrl, type TelegramStatus } from '../../lib/telegramApi'
import { cn } from '../../lib/cn'

export function PartyQr({
  status,
  size = 40,
  compact = false,
  className,
}: {
  status: TelegramStatus | null
  size?: number
  compact?: boolean
  className?: string
}) {
  if (!status?.bot_username || !status.running) {
    return (
      <div
        className={cn('flex flex-col items-center justify-center border border-line bg-panel text-muted', className)}
        style={{ width: size, height: size }}
        title="Telegram bot is offline"
      >
        <span className="text-[8px] font-bold tracking-[0.08em]">TG</span>
        {!compact && <span className="text-[4px] tracking-[0.05em]">OFFLINE</span>}
      </div>
    )
  }
  return (
    <a
      href={status.link ?? '#'}
      target="_blank"
      rel="noreferrer"
      className={cn('group flex flex-col items-center justify-center border border-line-strong bg-paper p-[2px]', className)}
      title={`PARTY QR / @${status.bot_username}`}
      aria-label={`PARTY QR — open @${status.bot_username} in Telegram`}
    >
      <img
        src={telegramQrUrl(status) ?? ''}
        alt={`Telegram QR for @${status.bot_username}`}
        style={{ width: size, height: size }}
        className="block bg-white"
      />
      {!compact && (
        <span className="max-w-full truncate px-1 text-[4.5px] font-semibold tracking-[0.09em] text-ink group-hover:text-neon">
          PARTY QR · @{status.bot_username}
        </span>
      )}
    </a>
  )
}
