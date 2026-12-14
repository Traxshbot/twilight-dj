export type PartyStemKey = 'vocals' | 'drums' | 'bass' | 'other'

export interface PartySegment {
  start: number
  end: number
  duration: number
  stems: Partial<Record<PartyStemKey, string>>
}

export interface PartyTrack {
  index: number
  title: string
  artist: string
  album: string
  cover_url?: string | null
  source: 'local' | 'spotify' | string
  spotify_url?: string | null
  duration: number
  bpm: number
  key: string
  camelot: string
  key_confidence: number
  bar_duration: number
  drop_time: number
  entry_time: number
  outro_start: number
  mean_energy: number
  audio_ready: boolean
  prepared: boolean
  status: 'queued' | 'downloading' | 'analyzing' | 'preparing' | 'ready' | 'error' | string
  progress: number
  message: string
  error?: string | null
  audio_url: string | null
  segments: Record<string, PartySegment>
  stem_urls?: Partial<Record<PartyStemKey, string>>
  uid?: string
  request_id?: string | null
  requested_by?: string | null
  telegram_username?: string | null
  request_status?: 'approved' | 'pending' | 'rejected' | 'skipped' | string
  boost_votes?: number
  skip_votes?: number
  sections?: Array<{ label: string; start: number; end: number; energy: number; bar_start: number; bar_end: number }>
  drop_bar?: number
  total_bars?: number
  outro_bar?: number
  vocal_band_energy?: number
}

export interface PartyLog {
  time: string
  level: string
  message: string
}

export interface PartySuggestion {
  type?: string
  style?: string
  from_index?: number
  to_index?: number
  next_title?: string
  next_artist?: string
  next_drop?: number
  next_entry?: number
  next_outro?: number
  next_bar?: number
  segment_ready?: boolean
  vocal_ready?: boolean
  label?: string
  actions?: string[]
}

export interface PartyTransition {
  style_id: number
  style_name: string
  style_label: string
  style_scores: Record<string, number>
  taste: number
  mashup_score: number
  ear_mode: boolean
  mood: string
  manual_style: number
  force_mashup: boolean
  reason_code: string
  reason: string
  decision: string
  ear_label: string
  bpm_a: number
  bpm_b: number
  bpm_diff: number
  bpm_ratio: number
  half_time: boolean
  harmonic_fit: number
  camelot_a: string
  camelot_b: string
  pitch_shift: number
  pitch_shift_cents: number
  vocal_clash: boolean
  vocal_ready: boolean
  segment_ready: boolean
  energy_delta: number
  history_penalty: number
  transition_bars: number
  lead_bars: number
  tease_bars: number
  mashup_bars: number
  handoff_bars: number
  bass_swap_bar: number
  echo_bars: number
  build_bars: number
  hard_cut: boolean
  double_drop: boolean
  drop_in_bars: number
  drop_bar: number
  outro_bar: number
  bar_duration: number
  next_bar_duration: number
  next_entry: number
  next_drop: number
  next_outro: number
  structure_a: string[]
  structure_b: string[]
  actions: string[]
}

export interface PartyEar {
  mode: boolean
  mood: 'smooth' | 'club' | 'mashup' | string
  manual_style: number
  force_mashup: boolean
  history: number[]
  last_transition: PartyTransition | null
}

export interface PartySession {
  id: string
  title: string
  source: string
  status: 'preparing' | 'live' | 'ready' | 'error' | string
  error?: string | null
  created_at: string
  updated_at: string
  current_index: number
  next_index: number | null
  track_count: number
  ready_count: number
  audio_ready_count: number
  can_start: boolean
  tracks: PartyTrack[]
  pending_requests: PartyTrack[]
  crowd_locked: boolean
  current_track: PartyTrack | null
  next_track: PartyTrack | null
  suggestion: PartySuggestion | null
  transition: PartyTransition | null
  ear: PartyEar
  logs: PartyLog[]
}

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

export function partyUrl(path: string) {
  if (/^https?:\/\//.test(path)) return path
  return `${API_BASE}${path}`
}

async function errorFrom(response: Response): Promise<string> {
  try {
    const payload = await response.json()
    if (typeof payload?.detail === 'string') return payload.detail
    if (Array.isArray(payload?.detail)) {
      return payload.detail.map((item: { msg?: string }) => item.msg ?? 'Invalid input').join(' / ')
    }
    return JSON.stringify(payload)
  } catch {
    return `${response.status} ${response.statusText}`
  }
}

export async function createPartySession(files: File[], title?: string): Promise<PartySession> {
  const form = new FormData()
  for (const file of files) form.append('files', file, file.name)
  if (title?.trim()) form.append('title', title.trim())
  const response = await fetch(partyUrl('/api/party/session'), { method: 'POST', body: form })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function createSpotifyParty(url: string, title?: string): Promise<PartySession> {
  const form = new FormData()
  form.append('url', url)
  if (title?.trim()) form.append('title', title.trim())
  const response = await fetch(partyUrl('/api/party/spotify'), { method: 'POST', body: form })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function fetchPartySession(id: string): Promise<PartySession> {
  const response = await fetch(partyUrl(`/api/party/${id}`))
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function advancePartySession(id: string, target?: number, uid?: string): Promise<PartySession> {
  const params = new URLSearchParams()
  if (target != null) params.set('target', String(target))
  if (uid) params.set('uid', uid)
  const suffix = params.size ? `?${params.toString()}` : ''
  const response = await fetch(partyUrl(`/api/party/${id}/advance${suffix}`), { method: 'POST' })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function setPartyModeration(id: string, enabled: boolean): Promise<PartySession> {
  const response = await fetch(partyUrl(`/api/party/${id}/moderation?enabled=${enabled ? 'true' : 'false'}`), {
    method: 'POST',
  })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function setPartyEar(
  id: string,
  input: { mode?: boolean; mood?: string; style?: number; forceMashup?: boolean },
): Promise<PartySession> {
  const params = new URLSearchParams()
  if (input.mode !== undefined) params.set('mode', String(input.mode))
  if (input.mood) params.set('mood', input.mood)
  if (input.style !== undefined) params.set('style', String(input.style))
  if (input.forceMashup !== undefined) params.set('force_mashup', String(input.forceMashup))
  const response = await fetch(partyUrl(`/api/party/${id}/ear?${params.toString()}`), { method: 'POST' })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function approvePartyRequest(id: string, requestId: string): Promise<PartySession> {
  const response = await fetch(partyUrl(`/api/party/${id}/requests/${requestId}/approve`), {
    method: 'POST',
  })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function rejectPartyRequest(id: string, requestId: string): Promise<PartySession> {
  const response = await fetch(partyUrl(`/api/party/${id}/requests/${requestId}/reject`), {
    method: 'POST',
  })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as PartySession
}

export async function deletePartySession(id: string): Promise<void> {
  const response = await fetch(partyUrl(`/api/party/${id}`), { method: 'DELETE' })
  if (!response.ok) throw new Error(await errorFrom(response))
}

export function partyTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}
