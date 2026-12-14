import { useEffect, useState } from 'react'
import { configureTelegram, telegramQrUrl, type TelegramStatus } from '../../lib/telegramApi'
import { cn } from '../../lib/cn'
import { CloseIcon } from '../ui/Icons'

export function TelegramSettings({
  open,
  onClose,
  status,
  onStatus,
}: {
  open: boolean
  onClose: () => void
  status: TelegramStatus | null
  onStatus: (status: TelegramStatus) => void
}) {
  const [token, setToken] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setEnabled(Boolean(status?.enabled))
    setError(null)
    setNotice(null)
    setToken('')
  }, [open, status?.enabled])

  if (!open) return null

  const save = async (nextEnabled = enabled) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const next = await configureTelegram({
        token: token.trim() || undefined,
        enabled: nextEnabled,
      })
      onStatus(next)
      setEnabled(next.enabled)
      setNotice(
        next.enabled
          ? next.running
            ? 'Telegram bot online.'
            : next.error ?? 'Starting Telegram bot…'
          : 'Telegram bot stopped.',
      )
      setToken('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-[#1A1A1A]/45 p-4">
      <div className="w-[min(520px,calc(100vw-32px))] border border-line-strong bg-paper shadow-2xl">
        <header className="flex h-[38px] items-center justify-between border-b border-line-strong bg-panel-head px-3">
          <div className="flex items-center gap-2">
            <span className="text-[7px] font-semibold tracking-[0.16em] text-neon">11 / TELEGRAM</span>
            <span className="text-[9px] font-semibold tracking-[0.15em]">CROWD BOT / GUEST REQUESTS</span>
          </div>
          <button type="button" className="icon-btn !h-[22px] !w-[22px]" onClick={onClose} aria-label="Close Telegram settings">
            <CloseIcon size={9} />
          </button>
        </header>

        <div className="space-y-3 p-3">
          <div className="flex items-center justify-between border border-line bg-panel px-2 py-2">
            <div className="flex items-center gap-2">
              <span className={cn('live-dot', status?.running ? 'is-live' : '')} />
              <div>
                <div className="text-[7px] font-semibold tracking-[0.12em]">
                  TG BOT / {status?.running ? 'ONLINE' : status?.enabled ? 'STARTING' : 'OFF'}
                </div>
                <div className="text-[5.5px] tracking-[0.08em] text-muted">
                  {status?.bot_username ? `@${status.bot_username}` : status?.token_configured ? 'TOKEN SET / WAITING FOR CONNECT' : 'TOKEN NOT CONFIGURED'}
                </div>
              </div>
            </div>
            <button
              type="button"
              className={cn('chrome-btn h-[24px]', enabled && 'is-active')}
              onClick={() => {
                const next = !enabled
                setEnabled(next)
                void save(next)
              }}
              disabled={busy}
            >
              TG BOT: {enabled ? 'ON' : 'OFF'}
            </button>
          </div>

          <label className="block">
            <span className="mb-1 block text-[6px] tracking-[0.12em] text-muted">BOT TOKEN / @BOTFATHER</span>
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={status?.token_configured ? 'Token configured / replace' : '123456:ABC-DEF...'}
              className="h-[29px] w-full border border-line-strong bg-paper px-2 text-[8px] tracking-[0.03em] text-ink outline-none placeholder:text-muted/60 focus:border-neon"
              autoComplete="off"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="chrome-btn h-[28px]"
              onClick={() => void save(true)}
              disabled={busy || (!token.trim() && !status?.token_configured)}
            >
              SAVE & START
            </button>
            <button type="button" className="chrome-btn h-[28px]" onClick={() => void save(false)} disabled={busy}>
              STOP BOT
            </button>
          </div>

          {notice && <div className="border border-line bg-panel px-2 py-1.5 text-[6.5px] text-ink">{notice}</div>}
          {error && <div className="border border-loud/40 bg-loud/[0.04] px-2 py-1.5 text-[7px] leading-relaxed text-loud">{error}</div>}
          {status?.error && !error && <div className="border border-loud/40 bg-loud/[0.04] px-2 py-1.5 text-[7px] leading-relaxed text-loud">{status.error}</div>}

          {status?.bot_username && status.running && (
            <div className="flex items-center gap-3 border border-line bg-panel p-2">
              <img
                src={telegramQrUrl(status) ?? ''}
                alt={`Telegram QR for @${status.bot_username}`}
                className="h-[86px] w-[86px] border border-line-strong bg-white"
              />
              <div className="min-w-0">
                <div className="text-[7px] font-semibold tracking-[0.09em] text-ink">PARTY QR / PROJECTOR READY</div>
                <a href={status.link ?? '#'} target="_blank" rel="noreferrer" className="mt-1 block truncate text-[7px] text-neon underline">
                  {status.link}
                </a>
                <p className="mt-1 text-[6px] leading-relaxed text-muted">
                  Покажи этот QR на экране. Гости отправляют аудио, ссылки или «Артист - Название».
                </p>
              </div>
            </div>
          )}

          <div className="border-t border-line pt-2 text-[6px] leading-relaxed text-muted">
            Guests can send audio files, Spotify/YouTube links, or “Artist - Title”. Two consecutive requests per guest are allowed.
            Crowd votes: 🔥 boost / ⏭ skip after three votes. Guest requests appear in the Live Queue with a REQ badge.
          </div>
        </div>
      </div>
    </div>
  )
}
