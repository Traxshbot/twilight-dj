import type { AudioEngine, BeatInfo, DeckId, StudioSnapshot } from '../audio/engine'
import type { PartyTransition } from './partyApi'

export const SYNC_CHANNEL = 'twilight_dj_sync'
export const SYNC_STORAGE_KEY = 'twilight_dj_sync_frame'

export interface SyncHud {
  currentTitle: string
  currentArtist: string
  nextTitle: string
  nextArtist: string
  action: string
  detail: string
  currentRequestedBy: string
  currentDeck: DeckId
  bpm: number
}

export interface SyncFrame {
  v: 1
  ts: number
  frequencyData: number[]
  timeDomainData: number[]
  bassEnergy: number
  bpm: number
  currentBar: number
  beatProgress: number
  activeDeck: DeckId
  trackTitle: string
  artist: string
  coverUrl: string | null
  djAction: string
  qrUrl: string | null
  trackTime: number
  duration: number
  nextTitle: string
  nextArtist: string
  requestedBy: string
  earLabel: string
  earScore: number
  styleId: number
  styleName: string
  transitionReason: string
}

const BANDS = 128
const TIME_SAMPLES = 128

function clamp(value: number, low = 0, high = 1) {
  return Math.max(low, Math.min(high, value))
}

function resample(source: ArrayLike<number>, length: number): number[] {
  if (!source.length) return Array.from({ length }, () => 0)
  if (source.length === length) return Array.from(source)
  return Array.from({ length }, (_, index) => {
    const position = (index / Math.max(1, length - 1)) * (source.length - 1)
    const left = Math.floor(position)
    const right = Math.min(source.length - 1, left + 1)
    const mix = position - left
    return Math.round(source[left] * (1 - mix) + source[right] * mix)
  })
}

function spectrumBands(data: Uint8Array, count: number): number[] {
  if (!data.length) return Array.from({ length: count }, () => 0)
  const result: number[] = []
  for (let band = 0; band < count; band += 1) {
    const start = Math.pow(band / count, 1.12)
    const end = Math.pow((band + 1) / count, 1.12)
    const from = Math.floor(start * data.length)
    const to = Math.max(from + 1, Math.min(data.length, Math.floor(end * data.length)))
    let total = 0
    for (let index = from; index < to; index += 1) total += data[index]
    result.push(Math.round(total / (to - from)))
  }
  return result
}

export function buildSyncFrame(
  engine: AudioEngine,
  hud: SyncHud | null,
  transition: PartyTransition | null,
  qrUrl: string | null,
): SyncFrame {
  const analyser = engine.getAnalyser()
  const frequency = new Uint8Array(analyser.frequencyBinCount)
  analyser.getByteFrequencyData(frequency)
  const timeDomain = new Uint8Array(analyser.fftSize)
  analyser.getByteTimeDomainData(timeDomain)
  const snapshot = engine.getSnapshot()
  const beat = engine.getBeatInfo()
  const activeDeck = beat.activeDeck
  const deck = snapshot.decks[activeDeck]
  const sampleRate = snapshot.sampleRate || 48000
  const binHz = sampleRate / Math.max(1, analyser.fftSize)
  const bassLimit = Math.max(1, Math.floor(250 / binHz))
  let bass = 0
  for (let index = 0; index < Math.min(frequency.length, bassLimit); index += 1) bass += frequency[index]
  const bars = Math.max(0, beat.beats)
  const quarter = ((bars % 4) + 4) % 4
  const title = hud?.currentTitle || deck.title || ''
  const artist = hud?.currentArtist || deck.artist || ''
  return {
    v: 1,
    ts: Date.now(),
    frequencyData: spectrumBands(frequency, BANDS),
    timeDomainData: resample(timeDomain, TIME_SAMPLES),
    bassEnergy: clamp(bass / Math.max(1, Math.min(frequency.length, bassLimit)) / 255),
    bpm: beat.bpm || snapshot.decks[activeDeck].bpm || 124,
    currentBar: Math.floor(bars / 4),
    beatProgress: quarter / 4,
    activeDeck,
    trackTitle: title,
    artist,
    coverUrl: deck.coverUrl ?? null,
    djAction: hud?.action || 'PARTY DJ',
    qrUrl,
    trackTime: engine.getTrackInfo(activeDeck).current || 0,
    duration: engine.getTrackInfo(activeDeck).duration || deck.duration || 0,
    nextTitle: hud?.nextTitle || '',
    nextArtist: hud?.nextArtist || '',
    requestedBy: hud?.currentRequestedBy || '',
    earLabel: transition?.ear_label || 'AI EAR: LISTENING',
    earScore: transition?.taste ?? 0,
    styleId: transition?.style_id ?? 0,
    styleName: transition?.style_name || 'AUTO EAR',
    transitionReason: transition?.reason || 'WAITING FOR THE NEXT TRACK',
  }
}

class RemoteAnalyser {
  readonly frequencyBinCount = BANDS
  readonly fftSize = TIME_SAMPLES * 2
  readonly smoothingTimeConstant = 0.7
  private owner: RemoteVisualEngine
  private shifted: boolean

  constructor(owner: RemoteVisualEngine, shifted = false) {
    this.owner = owner
    this.shifted = shifted
  }

  getByteFrequencyData(target: Uint8Array) {
    const values = this.owner.currentFrame?.frequencyData ?? []
    for (let index = 0; index < target.length; index += 1) {
      const sourceIndex = Math.min(values.length - 1, Math.floor((index / Math.max(1, target.length - 1)) * Math.max(0, values.length - 1)))
      target[index] = values.length ? values[Math.max(0, sourceIndex)] : 0
    }
  }

  getByteTimeDomainData(target: Uint8Array) {
    const values = this.owner.currentFrame?.timeDomainData ?? []
    for (let index = 0; index < target.length; index += 1) {
      const sourceIndex = Math.min(values.length - 1, Math.floor((index / Math.max(1, target.length - 1)) * Math.max(0, values.length - 1)))
      const value = values.length ? values[Math.max(0, sourceIndex)] : 128
      target[index] = this.shifted ? 128 + (value - 128) * 0.86 : value
    }
  }
}

export class RemoteVisualEngine {
  currentFrame: SyncFrame | null = null
  private base: StudioSnapshot
  private left: RemoteAnalyser
  private right: RemoteAnalyser
  private snapshot: StudioSnapshot

  constructor(base: StudioSnapshot) {
    this.base = base
    this.left = new RemoteAnalyser(this)
    this.right = new RemoteAnalyser(this, true)
    this.snapshot = this.buildSnapshot()
  }

  update(frame: SyncFrame) {
    this.currentFrame = frame
    this.snapshot = this.buildSnapshot()
  }

  subscribe = (_listener: () => void) => () => undefined

  subscribeMix = (_listener: () => void) => () => undefined

  private buildSnapshot(): StudioSnapshot {
    const frame = this.currentFrame
    const active = frame?.activeDeck ?? 'A'
    const title = frame?.trackTitle || 'REMOTE PROJECTOR'
    const artist = frame?.artist || 'TWILIGHT DJ / SYNC'
    const bpm = frame?.bpm || 124
    const duration = frame?.duration || 0
    const make = (id: DeckId) => {
      const isActive = id === active
      return {
        ...this.base.decks[id],
        hasTrack: true,
        isDemo: false,
        isGenerated: false,
        isParty: true,
        title: isActive ? title : frame?.nextTitle || 'NEXT DROP',
        artist: isActive ? artist : frame?.nextArtist || 'TWILIGHT DJ',
        bpm,
        nativeBpm: bpm,
        duration,
        playing: isActive,
        coverUrl: isActive ? frame?.coverUrl ?? null : null,
        stemStatus: 'idle' as const,
      }
    }
    return {
      ...this.base,
      decks: { A: make('A'), B: make('B') },
      playing: Boolean(frame),
      demoStatus: 'ready',
      contextState: 'running',
      sampleRate: this.base.sampleRate || 48000,
    }
  }

  getAnalyser = () => {
    return this.left as unknown as AnalyserNode
  }

  getStereoAnalysers = () => {
    return {
      left: this.left as unknown as AnalyserNode,
      right: this.right as unknown as AnalyserNode,
    }
  }

  getSnapshot = () => this.snapshot

  getMix = () => (this.currentFrame?.activeDeck === 'B' ? 1 : 0)

  getDeckTime = (id: DeckId) => {
    return id === (this.currentFrame?.activeDeck ?? 'A') ? this.currentFrame?.trackTime ?? 0 : 0
  }

  getTrackInfo = (id: DeckId) => {
    const frame = this.currentFrame
    const active = id === (frame?.activeDeck ?? 'A')
    return {
      current: active ? frame?.trackTime ?? 0 : 0,
      duration: active ? frame?.duration ?? 0 : 0,
      title: active ? frame?.trackTitle ?? '' : frame?.nextTitle ?? '',
      track: undefined,
    }
  }

  getBeatInfo = (): BeatInfo => {
    const frame = this.currentFrame
    const currentBar = frame?.currentBar ?? 0
    const beatProgress = frame?.beatProgress ?? 0
    const beats = currentBar * 4 + beatProgress * 4
    return {
      playing: Boolean(frame),
      bpm: frame?.bpm || 124,
      beats,
      bar: currentBar % 8,
      beatInBar: beatProgress * 4,
      phase: (beatProgress * 4) % 1,
      step8: (beats * 2) % 64,
      step16: (beats * 4) % 16,
      stepFraction: (beats * 4) % 1,
      activeDeck: frame?.activeDeck ?? 'A',
    }
  }

  previewNote = () => {
    // Projector is a remote render target; note previews are intentionally silent.
  }

  fadeTo = () => {
    // Remote render target only.
  }
}
