export type StemName = 'VOCAL' | 'DRUMS' | 'BASS' | 'LEAD'
export type MixDeck = 'A' | 'B'

export interface MixSegment {
  start: number
  end: number
  label: string
  energy: number
}

export interface MixTrack {
  index: number
  id: string
  filename: string
  title: string
  artist?: string
  album?: string
  cover_url?: string | null
  deck: MixDeck
  duration: number
  bpm: number
  key: string
  camelot: string
  key_confidence: number
  mean_energy: number
  segments: MixSegment[]
  drop_times: number[]
  entry_source: number
  end_source: number
  mix_start: number
  mix_end: number
  entrance_seconds: number
  ramp_seconds: number
  bars: number
  outgoing_bars: number
  outgoing_tail_seconds: number
  bpm_segments: [number, number, number][]
  stem_mode: 'demucs' | 'full_mix_fallback'
  stem_device: string
}

export interface MixTransition {
  index: number
  from_track: number
  to_track: number
  from_id: string
  to_id: string
  from_deck: MixDeck
  to_deck: MixDeck
  style: string
  actions: string[]
  bars: number
  start: number
  end: number
  duration: number
  swap_time: number
  from_bpm: number
  to_bpm: number
  stretch_ratio: number
  tempo_return_end: number
}

export interface MixZone {
  type: 'deck_a' | 'deck_b' | 'transition'
  deck: string
  start: number
  end: number
  track?: number
  track_id?: string
  from_track?: number
  to_track?: number
  style?: string
}

export interface MixNote {
  pitch: number
  start_time: number
  duration: number
  velocity: number
  track_deck: MixDeck
  track_index: number
  stem: 'lead' | 'bass'
}

export interface StemInterval {
  start: number
  end: number
  track_deck: MixDeck
  track_index: number
}

export interface MixBpmPoint {
  time: number
  bpm: number
}

export interface MixBeat {
  time: number
  bar: number
  beat: number
  bpm: number
  track_deck: MixDeck
}

export interface MixBar {
  index: number
  start: number
  bpm: number
  track_deck: MixDeck
}

export interface MixCapabilities {
  python?: string
  sample_rate?: number
  torch?: boolean
  demucs?: boolean
  demucs_model?: string
  basic_pitch?: boolean
  basic_pitch_backend?: string | null
  onnxruntime?: boolean
  pedalboard?: boolean
  librosa?: boolean
  pyrubberband?: boolean
  rubberband_cli?: boolean
  ffmpeg?: boolean
  lameenc?: boolean
  device?: string
  gpu?: boolean
  max_upload_mb?: number
  max_tracks?: number
  transition_bars?: number
  tempo_return_bars?: number
  demucs_enabled?: boolean
  transcription_enabled?: boolean
  demucs_actual?: boolean
  elapsed_seconds?: number
  [key: string]: unknown
}

export interface MixTimeline {
  version: number
  mix_id: string
  title: string
  created_at: string
  duration: number
  sample_rate: number
  master_bpm: number
  track_count: number
  transition_count?: number
  note_count?: number
  cover_url?: string | null
  tracks: MixTrack[]
  transitions: MixTransition[]
  zones: MixZone[]
  bpm_curve: MixBpmPoint[]
  bpm_per_second: number[]
  beats: MixBeat[]
  bars: MixBar[]
  notes: MixNote[]
  stems: Record<StemName, StemInterval[]>
  capabilities: MixCapabilities
  warnings: string[]
  audio_url: string
  mp3_url: string
  timeline_url: string
  cue_url?: string
  archive_url?: string
}

export interface MixLog {
  time: string
  level: 'info' | 'success' | 'error' | 'trace' | string
  message: string
}

export interface MixStage {
  id: string
  label: string
}

export interface MixResult {
  mix_id: string
  title: string
  duration: number
  track_count: number
  master_bpm: number
  note_count: number
  transition_count: number
  audio_url: string
  mp3_url: string | null
  timeline_url: string
  cue_url?: string | null
  archive_url?: string
  archived?: boolean
  warnings: string[]
  capabilities: MixCapabilities
}

export interface MixStatus {
  mix_id: string
  title: string
  status: 'queued' | 'running' | 'done' | 'error'
  stage: string
  stage_label: string
  progress: number
  message: string
  error: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  updated_at: string
  input_names: string[]
  logs: MixLog[]
  result: MixResult | null
  stages: MixStage[]
  status_url?: string
  events_url?: string
  timeline_url?: string
  audio_url?: string
  mp3_url?: string
}

export interface BackendConfig {
  stages: MixStage[]
  allowed_extensions: string[]
  max_upload_mb: number
  max_tracks: number
  transition_bars: number
  tempo_return_bars: number
  sample_rate: number
  capabilities: MixCapabilities
  cors_origins: string[]
}

export interface InspectResult {
  filename: string
  title: string
  artist: string
  album: string
  duration: number | null
  cover_file: string | null
  cover_url: string | null
  tag_format: string | null
}

export type LiveStemKey = 'vocals' | 'drums' | 'bass' | 'other'

export interface LiveStemSet {
  title: string
  artist: string
  duration: number
  bpm: number
  key: string
  camelot: string
  sample_rate: number
  device: string
  fallback: boolean
  stem_id: string
  stems: Partial<Record<LiveStemKey, string>>
  cover_url: string | null
}

export interface ArchiveTrack {
  title: string
  artist?: string
  deck?: MixDeck
  bpm?: number
  camelot?: string
  mix_start?: number
}

export interface ArchiveItem {
  id: string
  title: string
  created_at: string
  archived_at?: string
  duration: number
  track_count: number
  note_count: number
  transition_count?: number
  master_bpm: number
  cover_url?: string | null
  tracks: ArchiveTrack[]
  files?: Record<string, string>
  bytes?: number
  has_wav: boolean
  has_mp3: boolean
  has_cue?: boolean
  has_timeline?: boolean
  audio_url: string | null
  mp3_url: string | null
  timeline_url: string | null
  cue_url: string | null
  status_url?: string
}

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

export function apiUrl(path: string) {
  if (/^https?:\/\//.test(path)) return path
  return `${API_BASE}${path}`
}

async function errorFrom(response: Response): Promise<string> {
  try {
    const payload = await response.json()
    if (typeof payload?.detail === 'string') return payload.detail
    if (Array.isArray(payload?.detail)) {
      return payload.detail.map((d: { msg?: string }) => d.msg ?? 'Invalid input').join(' / ')
    }
    return JSON.stringify(payload)
  } catch {
    return `${response.status} ${response.statusText}`
  }
}

export async function fetchBackendConfig(): Promise<BackendConfig> {
  const response = await fetch(apiUrl('/api/config'))
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as BackendConfig
}

export async function fetchHealth(): Promise<{
  status: string
  capabilities: MixCapabilities
  active_jobs?: MixStatus[]
}> {
  const response = await fetch(apiUrl('/api/health'))
  if (!response.ok) throw new Error(await errorFrom(response))
  return await response.json()
}

export async function createAiMix(files: File[], title?: string): Promise<MixStatus> {
  const form = new FormData()
  for (const file of files) form.append('files', file, file.name)
  if (title?.trim()) form.append('title', title.trim())
  const response = await fetch(apiUrl('/api/mix'), { method: 'POST', body: form })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as MixStatus
}

export async function fetchMixStatus(mixId: string): Promise<MixStatus> {
  const response = await fetch(apiUrl(`/api/mix/${mixId}/status`))
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as MixStatus
}

export async function fetchMixTimeline(mixId: string): Promise<MixTimeline> {
  const response = await fetch(apiUrl(`/api/mix/${mixId}/timeline`))
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as MixTimeline
}

export async function fetchMixAudio(url: string): Promise<Blob> {
  const response = await fetch(apiUrl(url))
  if (!response.ok) throw new Error(await errorFrom(response))
  return await response.blob()
}

export async function inspectAudioFile(file: File): Promise<InspectResult> {
  const form = new FormData()
  form.append('file', file, file.name)
  const response = await fetch(apiUrl('/api/inspect'), { method: 'POST', body: form })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as InspectResult
}

export async function prepareLiveStems(file: File): Promise<LiveStemSet> {
  const form = new FormData()
  form.append('file', file, file.name)
  form.append('filename', file.name)
  const response = await fetch(apiUrl('/api/live/stems'), { method: 'POST', body: form })
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as LiveStemSet
}

export async function fetchArchive(): Promise<{
  items: ArchiveItem[]
  count: number
  directory?: string
}> {
  const response = await fetch(apiUrl('/api/archive'))
  if (!response.ok) throw new Error(await errorFrom(response))
  return await response.json()
}

export async function fetchArchiveTimeline(id: string): Promise<MixTimeline> {
  const response = await fetch(apiUrl(`/api/archive/${id}/timeline`))
  if (!response.ok) throw new Error(await errorFrom(response))
  return (await response.json()) as MixTimeline
}

export async function fetchArchiveAudio(id: string, format: 'wav' | 'mp3' = 'wav'): Promise<Blob> {
  const response = await fetch(apiUrl(`/api/archive/${id}/audio?format=${format}`))
  if (!response.ok) throw new Error(await errorFrom(response))
  return await response.blob()
}

export async function deleteArchiveItem(id: string): Promise<void> {
  const response = await fetch(apiUrl(`/api/archive/${id}`), { method: 'DELETE' })
  if (!response.ok) throw new Error(await errorFrom(response))
}

export function formatMixTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}
