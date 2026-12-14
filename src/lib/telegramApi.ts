export interface TelegramStatus {
  enabled: boolean
  running: boolean
  token_configured: boolean
  bot_username: string | null
  link: string | null
  qr_url: string | null
  error: string | null
  started_at: string | null
}

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

function url(path: string) {
  if (/^https?:\/\//.test(path)) return path
  return `${API_BASE}${path}`
}

async function detail(response: Response) {
  try {
    const payload = await response.json()
    if (typeof payload?.detail === 'string') return payload.detail
    return JSON.stringify(payload)
  } catch {
    return `${response.status} ${response.statusText}`
  }
}

export async function fetchTelegramStatus(): Promise<TelegramStatus> {
  const response = await fetch(url('/api/telegram/status'))
  if (!response.ok) throw new Error(await detail(response))
  return (await response.json()) as TelegramStatus
}

export async function configureTelegram(input: {
  token?: string
  enabled?: boolean
}): Promise<TelegramStatus> {
  const form = new FormData()
  if (input.token !== undefined && input.token.trim()) form.append('token', input.token.trim())
  if (input.enabled !== undefined) form.append('enabled', String(input.enabled))
  const response = await fetch(url('/api/telegram/config'), { method: 'POST', body: form })
  if (!response.ok) throw new Error(await detail(response))
  return (await response.json()) as TelegramStatus
}

export function telegramQrUrl(status: TelegramStatus | null, cacheBust = '') {
  if (!status?.bot_username) return null
  return url(`/api/telegram/qr${cacheBust ? `?v=${encodeURIComponent(cacheBust)}` : ''}`)
}
