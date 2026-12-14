import { renderDemoTrack, type DemoVariant } from './demoTracks'

export type DeckId = 'A' | 'B'
export type DemoStatus = 'loading' | 'ready' | 'error'
export type XfadeCurve = 'smooth' | 'sharp'
export type EqBand = 'low' | 'mid' | 'high'
export type StemKey = 'vocals' | 'drums' | 'bass' | 'other'
export type StemStatus = 'idle' | 'loading' | 'ready' | 'error'

export const LIVE_STEMS: StemKey[] = ['vocals', 'drums', 'bass', 'other']
export const STEM_DISPLAY: Record<StemKey, string> = {
  vocals: 'VOCAL',
  drums: 'DRUMS',
  bass: 'BASS',
  other: 'OTHER',
}
export const EQ_BANDS: EqBand[] = ['low', 'mid', 'high']

export interface TrackEntry {
  id: string
  title: string
  artist: string
  url: string
  bpm: number
  key: string
  duration: number
  isDemo: boolean
  isGenerated?: boolean
  isParty?: boolean
  partyIndex?: number
  partyId?: string
  variant: DemoVariant
  code: string
  file?: File
  coverUrl?: string | null
  album?: string
  tagFormat?: string | null
  stemUrls?: Partial<Record<StemKey, string>>
  stemBpm?: number
  stemKey?: string
}

export interface LoopState {
  start: number
  end: number
  bars: number
}

export interface DeckSnapshot {
  id: DeckId
  hasTrack: boolean
  isDemo: boolean
  isGenerated: boolean
  isParty: boolean
  title: string
  artist: string
  bpm: number
  nativeBpm: number
  pitch: number
  sync: boolean
  key: string
  duration: number
  playing: boolean
  filter: number
  volume: number
  count: number
  index: number
  variant: DemoVariant
  code: string
  coverUrl: string | null
  eq: Record<EqBand, number>
  kills: Record<EqBand, boolean>
  stemStatus: StemStatus
  stemAvailable: StemKey[]
  stemMutes: Record<StemKey, boolean>
  stemMessage: string
  cues: Array<number | null>
  loop: LoopState | null
  echo: number
}

export interface StudioSnapshot {
  decks: Record<DeckId, DeckSnapshot>
  auto: boolean
  autoSpan: number
  masterVolume: number
  demoStatus: DemoStatus
  contextState: AudioContextState | 'unavailable'
  sampleRate: number
  playing: boolean
  xfadeCurve: XfadeCurve
}

export interface BeatInfo {
  playing: boolean
  bpm: number
  beats: number
  bar: number
  beatInBar: number
  phase: number
  step8: number
  step16: number
  stepFraction: number
  activeDeck: DeckId
}

export interface PartyTrackMeta {
  partyId: string
  partyIndex: number
  title: string
  artist: string
  url: string
  bpm: number
  key: string
  duration: number
  coverUrl?: string | null
  startAt?: number
  autoplay?: boolean
}

export interface OverlayOptions {
  offset?: number
  duration?: number
  gain?: number
  when?: number
  highpass?: number
  lowpass?: number
  echo?: number
  detune?: number
  fadeIn?: number
  fadeOut?: number
}

export interface OverlayHandle {
  stop: (fadeSeconds?: number) => void
  endsAt: number
}

interface InternalDeck {
  id: DeckId
  audio: HTMLAudioElement
  source: MediaElementAudioSourceNode
  mainGain: GainNode
  lowpass: BiquadFilterNode
  highpass: BiquadFilterNode
  eqLow: BiquadFilterNode
  eqMid: BiquadFilterNode
  eqHigh: BiquadFilterNode
  gain: GainNode
  xfade: GainNode
  analyser: AnalyserNode
  tracks: TrackEntry[]
  index: number
  filter: number
  volume: number
  levelBuffer: Uint8Array
  pitch: number
  sync: boolean
  eq: Record<EqBand, number>
  kills: Record<EqBand, boolean>
  cues: Array<number | null>
  loop: LoopState | null
  stemAudio: Partial<Record<StemKey, HTMLAudioElement>>
  stemSources: Partial<Record<StemKey, MediaElementAudioSourceNode>>
  stemGains: Partial<Record<StemKey, GainNode>>
  stemStatus: StemStatus
  stemMessage: string
  stemMutes: Record<StemKey, boolean>
  demoSuppressed: boolean
  echoSend: GainNode
  echo: number
}

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.floor(Math.random() * 99999)}`

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function filterFrequency(value: number): string {
  if (Math.abs(value) < 0.02) return 'OPEN'
  if (value < 0) {
    const hz = 20000 * Math.pow(0.01, -value)
    return `LP ${hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : `${Math.round(hz)}`}`
  }
  const hz = 20 * Math.pow(200, value)
  return `HP ${hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : `${Math.round(hz)}`}`
}

function parseFile(file: File): TrackEntry {
  const clean = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
  const dash = clean.split(/\s+-\s+/)
  const artist = dash.length > 1 ? dash[0] : 'LOCAL FILE'
  const title = dash.length > 1 ? dash.slice(1).join(' - ') : clean
  return {
    id: uid(),
    title: title || file.name,
    artist,
    url: URL.createObjectURL(file),
    bpm: 124,
    key: '—',
    duration: 0,
    isDemo: false,
    isGenerated: false,
    variant: 'A',
    code: 'LOCAL',
    file,
    coverUrl: null,
  }
}

const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|m4b|aac|flac|webm|aiff?)$/i

function isAudioFile(file: File) {
  return file.type.startsWith('audio/') || AUDIO_EXT.test(file.name)
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

function emptyMutes(): Record<StemKey, boolean> {
  return { vocals: false, drums: false, bass: false, other: false }
}

function emptyEq(): Record<EqBand, number> {
  return { low: 0, mid: 0, high: 0 }
}

function emptyKills(): Record<EqBand, boolean> {
  return { low: false, mid: false, high: false }
}

function waitForMetadata(audio: HTMLAudioElement) {
  if (audio.readyState >= 1) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      audio.removeEventListener('loadedmetadata', finish)
      audio.removeEventListener('error', finish)
      window.clearTimeout(timer)
      resolve()
    }
    const timer = window.setTimeout(finish, 16000)
    audio.addEventListener('loadedmetadata', finish, { once: true })
    audio.addEventListener('error', finish, { once: true })
  })
}

export class AudioEngine {
  private ctx: AudioContext
  private master: GainNode
  private masterAnalyser: AnalyserNode
  private splitter: ChannelSplitterNode
  private analyserL: AnalyserNode
  private analyserR: AnalyserNode
  private masterLevelBuffer = new Uint8Array(1024)
  private decks: Record<DeckId, InternalDeck>
  private mixValue = 0
  private mixListeners = new Set<() => void>()
  private listeners = new Set<() => void>()
  private snapshot: StudioSnapshot
  private demoStatus: DemoStatus = 'loading'
  private autoEnabled = false
  private autoDuration = 8
  private autoTimer: ReturnType<typeof setTimeout> | null = null
  private mixRaf = 0
  private masterVolumeValue = 0.82
  private playRequested = false
  private xfadeCurve: XfadeCurve = 'smooth'
  private echoDelay: DelayNode
  private echoFeedback: GainNode
  private echoWet: GainNode
  private overlayBuffers = new Map<string, AudioBuffer>()
  private overlays = new Set<{ source: AudioBufferSourceNode; gain: GainNode; endsAt: number }>()

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' })
    this.master = this.ctx.createGain()
    this.master.gain.value = this.masterVolumeValue

    this.masterAnalyser = this.ctx.createAnalyser()
    this.masterAnalyser.fftSize = 2048
    this.masterAnalyser.smoothingTimeConstant = 0.78

    this.splitter = this.ctx.createChannelSplitter(2)
    this.analyserL = this.ctx.createAnalyser()
    this.analyserR = this.ctx.createAnalyser()
    this.analyserL.fftSize = 2048
    this.analyserR.fftSize = 2048
    this.analyserL.smoothingTimeConstant = 0.55
    this.analyserR.smoothingTimeConstant = 0.55

    this.master.connect(this.masterAnalyser)
    this.masterAnalyser.connect(this.ctx.destination)
    this.master.connect(this.splitter)
    this.splitter.connect(this.analyserL, 0)
    this.splitter.connect(this.analyserR, 1)

    this.echoDelay = this.ctx.createDelay(2.0)
    this.echoDelay.delayTime.value = 0.32
    this.echoFeedback = this.ctx.createGain()
    this.echoFeedback.gain.value = 0.36
    this.echoWet = this.ctx.createGain()
    this.echoWet.gain.value = 0.62
    this.echoDelay.connect(this.echoFeedback)
    this.echoFeedback.connect(this.echoDelay)
    this.echoDelay.connect(this.echoWet)
    this.echoWet.connect(this.master)

    this.decks = {
      A: this.createDeck('A'),
      B: this.createDeck('B'),
    }

    this.applyMix(0)
    this.snapshot = this.buildSnapshot()
    window.setInterval(() => this.watchLoops(), 35)
    window.setInterval(() => this.watchStemDrift(), 520)
    void this.prepareDemos()
  }

  private createDeck(id: DeckId): InternalDeck {
    const audio = new Audio()
    audio.loop = true
    audio.preload = 'auto'
    if ('preservesPitch' in audio) audio.preservesPitch = false
    const source = this.ctx.createMediaElementSource(audio)

    const mainGain = this.ctx.createGain()
    mainGain.gain.value = 1

    const lowpass = this.ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 20000
    lowpass.Q.value = 0.7
    const highpass = this.ctx.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.value = 20
    highpass.Q.value = 0.7

    const eqLow = this.ctx.createBiquadFilter()
    eqLow.type = 'lowshelf'
    eqLow.frequency.value = 220
    eqLow.gain.value = 0
    const eqMid = this.ctx.createBiquadFilter()
    eqMid.type = 'peaking'
    eqMid.frequency.value = 1100
    eqMid.Q.value = 0.72
    eqMid.gain.value = 0
    const eqHigh = this.ctx.createBiquadFilter()
    eqHigh.type = 'highshelf'
    eqHigh.frequency.value = 4200
    eqHigh.gain.value = 0

    const gain = this.ctx.createGain()
    gain.gain.value = 1
    const xfade = this.ctx.createGain()
    xfade.gain.value = 0.5

    const analyser = this.ctx.createAnalyser()
    analyser.fftSize = 2048
    analyser.smoothingTimeConstant = 0.68

    source.connect(mainGain)
    mainGain.connect(lowpass)
    lowpass.connect(highpass)
    highpass.connect(eqLow)
    eqLow.connect(eqMid)
    eqMid.connect(eqHigh)
    eqHigh.connect(gain)
    gain.connect(xfade)
    gain.connect(analyser)
    xfade.connect(this.master)

    const echoSend = this.ctx.createGain()
    echoSend.gain.value = 0
    gain.connect(echoSend)
    echoSend.connect(this.echoDelay)

    const deck: InternalDeck = {
      id,
      audio,
      source,
      mainGain,
      lowpass,
      highpass,
      eqLow,
      eqMid,
      eqHigh,
      gain,
      xfade,
      analyser,
      tracks: [],
      index: -1,
      filter: 0,
      volume: 1,
      levelBuffer: new Uint8Array(analyser.fftSize),
      pitch: 0,
      sync: false,
      eq: emptyEq(),
      kills: emptyKills(),
      cues: [null, null, null, null],
      loop: null,
      stemAudio: {},
      stemSources: {},
      stemGains: {},
      stemStatus: 'idle',
      stemMessage: '',
      stemMutes: emptyMutes(),
      demoSuppressed: false,
      echoSend,
      echo: 0,
    }

    audio.addEventListener('play', () => this.emit())
    audio.addEventListener('pause', () => this.emit())
    audio.addEventListener('ended', () => this.emit())
    audio.addEventListener('loadedmetadata', () => this.emit())
    audio.addEventListener('error', () => this.emit())

    return deck
  }

  private async prepareDemos() {
    try {
      const aPromise = renderDemoTrack('A')
      const bPromise = renderDemoTrack('B')
      const a = await aPromise
      this.installDemo(a)
      const b = await bPromise
      this.installDemo(b)
      this.demoStatus = 'ready'
      this.emit()
    } catch (error) {
      console.error('Demo render failed', error)
      this.demoStatus = 'error'
      this.emit()
    }
  }

  private installDemo = (demo: Awaited<ReturnType<typeof renderDemoTrack>>) => {
    const deck = this.decks[demo.variant]
    if (deck.tracks.length > 0 || deck.demoSuppressed) return
    const entry: TrackEntry = {
      id: `demo-${demo.variant}`,
      title: demo.title,
      artist: demo.artist,
      url: demo.url,
      bpm: demo.bpm,
      key: demo.key,
      duration: demo.duration,
      isDemo: true,
      isGenerated: false,
      variant: demo.variant,
      code: demo.code,
    }
    deck.tracks.push(entry)
    deck.index = 0
    deck.audio.loop = true
    deck.audio.src = entry.url
    deck.audio.load()
    if ((this.autoEnabled || this.playRequested) && this.ctx.state === 'running') {
      void deck.audio.play().catch(() => undefined)
    }
    this.emit()
  }

  private rate(deck: InternalDeck) {
    return 1 + deck.pitch
  }

  private effectiveBpm(deck: InternalDeck) {
    const track = deck.tracks[deck.index]
    return Math.max(1, (track?.bpm ?? 124) * this.rate(deck))
  }

  private buildSnapshot(): StudioSnapshot {
    const makeDeck = (deck: InternalDeck): DeckSnapshot => {
      const track = deck.tracks[deck.index]
      const clock = this.clockElement(deck)
      const duration =
        Number.isFinite(clock.duration) && clock.duration > 0.01
          ? clock.duration
          : (track?.duration ?? 0)
      const available = track?.stemUrls
        ? (LIVE_STEMS.filter((key) => Boolean(track.stemUrls?.[key])) as StemKey[])
        : []
      return {
        id: deck.id,
        hasTrack: Boolean(track),
        isDemo: track?.isDemo ?? false,
        isGenerated: Boolean(track?.isGenerated),
        isParty: Boolean(track?.isParty),
        title:
          track?.title ??
          (this.demoStatus === 'loading' ? 'Rendering demo signal…' : 'No audio loaded'),
        artist: track?.artist ?? 'TWILIGHT DJ',
        bpm: this.effectiveBpm(deck),
        nativeBpm: track?.bpm ?? 124,
        pitch: deck.pitch,
        sync: deck.sync,
        key: track?.key ?? '—',
        duration,
        playing: !clock.paused,
        filter: deck.filter,
        volume: deck.volume ?? 1,
        count: deck.tracks.length,
        index: deck.index,
        variant: track?.variant ?? deck.id,
        code: track?.code ?? (deck.id === 'A' ? 'A—00' : 'B—00'),
        coverUrl: track?.coverUrl ?? null,
        eq: { ...deck.eq },
        kills: { ...deck.kills },
        stemStatus: deck.stemStatus,
        stemAvailable: available,
        stemMutes: { ...deck.stemMutes },
        stemMessage: deck.stemMessage,
        cues: [...deck.cues],
        loop: deck.loop ? { ...deck.loop } : null,
        echo: deck.echo,
      }
    }

    const a = makeDeck(this.decks.A)
    const b = makeDeck(this.decks.B)
    return {
      decks: { A: a, B: b },
      auto: this.autoEnabled,
      autoSpan: this.autoDuration,
      masterVolume: this.masterVolumeValue,
      demoStatus: this.demoStatus,
      contextState: this.ctx.state,
      sampleRate: this.ctx.sampleRate,
      playing: a.playing || b.playing,
      xfadeCurve: this.xfadeCurve,
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeMix = (listener: () => void) => {
    this.mixListeners.add(listener)
    return () => this.mixListeners.delete(listener)
  }

  getSnapshot = (): StudioSnapshot => this.snapshot

  getMix = () => this.mixValue

  getXfadeCurve = () => this.xfadeCurve

  getAnalyser = () => this.masterAnalyser

  getStereoAnalysers = () => ({ left: this.analyserL, right: this.analyserR })

  getDeckAnalyser = (id: DeckId) => this.decks[id].analyser

  getAudio = (id: DeckId) => this.clockElement(this.decks[id])

  getTracks = (id: DeckId) => this.decks[id].tracks

  getTrackFile = (id: DeckId) => {
    const deck = this.decks[id]
    return deck.tracks[deck.index]?.file ?? null
  }

  getDeckTime = (id: DeckId) => this.clockElement(this.decks[id]).currentTime

  isDeckPlaying = (id: DeckId) => !this.clockElement(this.decks[id]).paused

  private emit() {
    this.snapshot = this.buildSnapshot()
    for (const listener of this.listeners) listener()
    for (const listener of this.mixListeners) listener()
  }

  private notifyMix() {
    for (const listener of this.mixListeners) listener()
  }

  private applyMix(value: number) {
    this.mixValue = clamp(value, 0, 1)
    const now = this.ctx.currentTime
    let aGain: number
    let bGain: number
    if (this.xfadeCurve === 'sharp') {
      const edge = 0.18
      const t = clamp((this.mixValue - (0.5 - edge / 2)) / edge, 0, 1)
      const s = t * t * (3 - 2 * t)
      aGain = 1 - s
      bGain = s
    } else {
      aGain = Math.cos(this.mixValue * Math.PI * 0.5)
      bGain = Math.sin(this.mixValue * Math.PI * 0.5)
    }
    this.decks.A.xfade.gain.setTargetAtTime(aGain, now, 0.012)
    this.decks.B.xfade.gain.setTargetAtTime(bGain, now, 0.012)
    this.notifyMix()
  }

  async unlock() {
    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume()
      } catch {
        // user gesture still required
      }
    }
    this.emit()
  }

  setMix(value: number) {
    this.stopMixAnimation()
    this.applyMix(value)
    if (this.autoEnabled) {
      this.autoEnabled = false
      if (this.autoTimer) {
        clearTimeout(this.autoTimer)
        this.autoTimer = null
      }
      this.emit()
    }
  }

  setXfadeCurve(curve: XfadeCurve) {
    this.xfadeCurve = curve
    this.applyMix(this.mixValue)
    this.emit()
  }

  fadeTo(target: 0 | 1, durationMs = 6000, fromAuto = false) {
    this.stopMixAnimation()
    void this.ensureBothPlaying()
    const from = this.mixValue
    const started = performance.now()
    const duration = Math.max(150, durationMs)
    const tick = () => {
      const p = Math.min(1, (performance.now() - started) / duration)
      const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2
      this.applyMix(from + (target - from) * eased)
      if (p < 1) {
        this.mixRaf = requestAnimationFrame(tick)
      } else if (fromAuto && this.autoEnabled) {
        this.autoTimer = setTimeout(() => this.beginAutoFade(), 12000)
      } else {
        this.emit()
      }
    }
    this.mixRaf = requestAnimationFrame(tick)
  }

  private stopMixAnimation() {
    if (this.mixRaf) {
      cancelAnimationFrame(this.mixRaf)
      this.mixRaf = 0
    }
  }

  async setAuto(enabled: boolean) {
    if (enabled && (this.decks.A.tracks.length === 0 || this.decks.B.tracks.length === 0)) {
      this.autoEnabled = false
      this.emit()
      return
    }
    this.autoEnabled = enabled
    if (this.autoTimer) {
      clearTimeout(this.autoTimer)
      this.autoTimer = null
    }
    if (enabled) {
      await this.ensureBothPlaying()
      this.autoTimer = setTimeout(() => this.beginAutoFade(), 1200)
    } else {
      this.stopMixAnimation()
    }
    this.emit()
  }

  private beginAutoFade() {
    if (!this.autoEnabled) return
    const target: 0 | 1 = this.mixValue > 0.5 ? 0 : 1
    this.fadeTo(target, this.autoDuration * 1000, true)
  }

  setAutoSpan(seconds: number) {
    this.autoDuration = seconds
    this.emit()
  }

  private clockElement(deck: InternalDeck): HTMLAudioElement {
    if (deck.stemStatus === 'ready') {
      const stem =
        deck.stemAudio.vocals ??
        deck.stemAudio.drums ??
        deck.stemAudio.bass ??
        deck.stemAudio.other
      if (stem) return stem
    }
    return deck.audio
  }

  private deckElements(deck: InternalDeck): HTMLAudioElement[] {
    if (deck.stemStatus === 'ready') {
      const elements = LIVE_STEMS.map((key) => deck.stemAudio[key]).filter(
        (element): element is HTMLAudioElement => Boolean(element),
      )
      if (elements.length > 0) return elements
    }
    return [deck.audio]
  }

  private async playDeckElements(deck: InternalDeck) {
    const results = await Promise.allSettled(this.deckElements(deck).map((audio) => audio.play()))
    return results.some((result) => result.status === 'fulfilled')
  }

  private pauseDeckElements(deck: InternalDeck) {
    for (const audio of this.deckElements(deck)) audio.pause()
    // Also stop a main source that is muted while stems are active.
    if (deck.stemStatus === 'ready') deck.audio.pause()
  }

  private async ensureBothPlaying() {
    await this.unlock()
    for (const deck of [this.decks.A, this.decks.B]) {
      const clock = this.clockElement(deck)
      if (deck.tracks.length > 0 && clock.src && clock.paused) {
        try {
          await this.playDeckElements(deck)
        } catch {
          // ignore; likely blocked before a gesture
        }
      }
    }
    this.emit()
  }

  async toggleDeck(id: DeckId) {
    await this.unlock()
    const deck = this.decks[id]
    const clock = this.clockElement(deck)
    if (!clock.src) return
    if (clock.paused) {
      await this.playDeckElements(deck)
    } else {
      this.pauseDeckElements(deck)
    }
    this.emit()
  }

  async toggleMaster() {
    await this.unlock()
    const anyPlaying = this.isDeckPlaying('A') || this.isDeckPlaying('B')
    if (anyPlaying) {
      this.playRequested = false
      this.pauseDeckElements(this.decks.A)
      this.pauseDeckElements(this.decks.B)
      this.autoEnabled = false
      if (this.autoTimer) {
        clearTimeout(this.autoTimer)
        this.autoTimer = null
      }
      this.stopMixAnimation()
    } else {
      this.playRequested = true
      await this.ensureBothPlaying()
    }
    this.emit()
  }

  async startSession() {
    this.playRequested = true
    await this.ensureBothPlaying()
  }

  private clearStemNodes(deck: InternalDeck) {
    for (const key of LIVE_STEMS) {
      const audio = deck.stemAudio[key]
      if (audio) {
        try {
          audio.pause()
          audio.removeAttribute('src')
          audio.load()
        } catch {
          // ignore
        }
      }
      try {
        deck.stemSources[key]?.disconnect()
      } catch {
        // ignore
      }
      try {
        deck.stemGains[key]?.disconnect()
      } catch {
        // ignore
      }
    }
    deck.stemAudio = {}
    deck.stemSources = {}
    deck.stemGains = {}
    deck.stemStatus = 'idle'
    deck.stemMessage = ''
    deck.stemMutes = emptyMutes()
    deck.mainGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02)
  }

  private resetPerformance(deck: InternalDeck, clearPitch = false) {
    deck.cues = [null, null, null, null]
    deck.loop = null
    deck.sync = false
    deck.echo = 0
    deck.echoSend.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02)
    if (clearPitch) deck.pitch = 0
    deck.stemStatus = 'idle'
    deck.stemMessage = ''
    deck.stemMutes = emptyMutes()
  }

  async nextTrack(id: DeckId, direction: 1 | -1) {
    const deck = this.decks[id]
    if (deck.tracks.length === 0) return
    const wasPlaying = this.isDeckPlaying(id)
    this.clearStemNodes(deck)
    deck.index = (deck.index + direction + deck.tracks.length) % deck.tracks.length
    const track = deck.tracks[deck.index]
    this.resetPerformance(deck)
    deck.audio.loop = !track.isGenerated
    deck.audio.src = track.url
    deck.audio.currentTime = 0
    deck.audio.load()
    deck.audio.playbackRate = this.rate(deck)
    if (wasPlaying) {
      try {
        await deck.audio.play()
      } catch {
        // ignore
      }
    }
    this.emit()
  }

  async addFiles(id: DeckId, files: File[]): Promise<TrackEntry[]> {
    const valid = files.filter(isAudioFile)
    if (valid.length === 0) return []
    const deck = this.decks[id]
    const wasPlaying = this.isDeckPlaying(id)
    const onlyDemo = deck.tracks.length > 0 && deck.tracks.every((track) => track.isDemo)
    const onlyGenerated = deck.tracks.length > 0 && deck.tracks.every((track) => track.isGenerated)
    if (onlyDemo || onlyGenerated) deck.tracks = []
    deck.demoSuppressed = true
    this.clearStemNodes(deck)
    const entries = valid.map((file) => {
      const entry = parseFile(file)
      return { ...entry, variant: id }
    })
    deck.tracks.push(...entries)
    deck.index = deck.tracks.length - entries.length
    const track = deck.tracks[deck.index]
    this.resetPerformance(deck)
    deck.audio.loop = !track.isGenerated
    deck.audio.src = track.url
    deck.audio.currentTime = 0
    deck.audio.load()
    deck.audio.playbackRate = this.rate(deck)
    if (wasPlaying) {
      try {
        await deck.audio.play()
      } catch {
        // ignore
      }
    }
    this.emit()
    return entries
  }

  updateTrackMetadata(
    id: DeckId,
    trackId: string,
    patch: Partial<
      Pick<TrackEntry, 'title' | 'artist' | 'album' | 'coverUrl' | 'bpm' | 'key' | 'duration'>
    >,
  ) {
    const deck = this.decks[id]
    const track = deck.tracks.find((entry) => entry.id === trackId)
    if (!track) return
    Object.assign(track, patch)
    this.emit()
  }

  async seek(id: DeckId, fraction: number) {
    const deck = this.decks[id]
    const clock = this.clockElement(deck)
    const duration = clock.duration
    if (!Number.isFinite(duration) || duration <= 0) return
    const target = clamp(fraction, 0, 0.998) * duration
    for (const audio of this.deckElements(deck)) {
      try {
        audio.currentTime = target
      } catch {
        // metadata may still be loading
      }
    }
    this.emit()
  }

  async seekTo(id: DeckId, seconds: number) {
    const deck = this.decks[id]
    for (const audio of this.deckElements(deck)) {
      try {
        audio.currentTime = Math.max(0, seconds)
      } catch {
        // ignore
      }
    }
    this.emit()
  }

  async loadPartyTrack(id: DeckId, meta: PartyTrackMeta) {
    await this.unlock()
    const deck = this.decks[id]
    const wasPlaying = this.isDeckPlaying(id)
    this.clearStemNodes(deck)
    deck.audio.pause()
    deck.demoSuppressed = true
    deck.tracks = []
    deck.index = 0
    this.resetPerformance(deck, true)
    const entry: TrackEntry = {
      id: `party-${meta.partyId}-${meta.partyIndex}`,
      title: meta.title,
      artist: meta.artist,
      url: meta.url,
      bpm: meta.bpm > 0 ? meta.bpm : 124,
      key: meta.key || '—',
      duration: meta.duration || 0,
      isDemo: false,
      isGenerated: false,
      isParty: true,
      partyIndex: meta.partyIndex,
      partyId: meta.partyId,
      variant: id,
      code: `P${String(meta.partyIndex + 1).padStart(2, '0')}`,
      coverUrl: meta.coverUrl ?? null,
    }
    deck.tracks = [entry]
    deck.audio.loop = false
    deck.audio.src = meta.url
    deck.audio.playbackRate = 1
    deck.audio.load()
    this.emit()
    await waitForMetadata(deck.audio)
    if (meta.startAt && meta.startAt > 0) {
      try {
        deck.audio.currentTime = Math.min(meta.startAt, Math.max(0, deck.audio.duration - 0.2))
      } catch {
        // ignore
      }
    }
    if (meta.autoplay || wasPlaying) {
      await this.playDeck(id)
    }
    this.emit()
  }

  async playDeck(id: DeckId) {
    await this.unlock()
    const deck = this.decks[id]
    if (deck.tracks.length === 0) return
    await this.playDeckElements(deck)
    this.emit()
  }

  pauseDeck(id: DeckId) {
    this.pauseDeckElements(this.decks[id])
    this.emit()
  }

  vinylBrake(id: DeckId, durationMs = 360) {
    const deck = this.decks[id]
    const started = performance.now()
    const duration = Math.max(80, durationMs)
    const step = () => {
      const progress = Math.min(1, (performance.now() - started) / duration)
      const rate = Math.max(0.04, 1 - progress * 0.96)
      deck.audio.playbackRate = rate
      for (const audio of Object.values(deck.stemAudio)) {
        if (audio) audio.playbackRate = rate
      }
      if (progress < 1) {
        requestAnimationFrame(step)
        return
      }
      this.pauseDeckElements(deck)
      deck.audio.playbackRate = this.rate(deck)
      for (const audio of Object.values(deck.stemAudio)) {
        if (audio) audio.playbackRate = this.rate(deck)
      }
      this.emit()
    }
    requestAnimationFrame(step)
  }

  setDeckEcho(id: DeckId, amount: number) {
    const deck = this.decks[id]
    deck.echo = clamp(amount, 0, 1)
    deck.echoSend.gain.setTargetAtTime(deck.echo * 0.8, this.ctx.currentTime, 0.025)
    this.emit()
  }

  setEchoDelay(bpm: number, division = 0.75) {
    const seconds = clamp((60 / Math.max(60, bpm)) * division, 0.08, 1.8)
    this.echoDelay.delayTime.setTargetAtTime(seconds, this.ctx.currentTime, 0.08)
  }

  private async loadAudioBuffer(url: string): Promise<AudioBuffer> {
    const cached = this.overlayBuffers.get(url)
    if (cached) return cached
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Overlay fetch failed: ${response.status}`)
    const raw = await response.arrayBuffer()
    const buffer = await this.ctx.decodeAudioData(raw.slice(0))
    this.overlayBuffers.set(url, buffer)
    return buffer
  }

  async playOverlay(url: string, options: OverlayOptions = {}): Promise<OverlayHandle> {
    await this.unlock()
    const buffer = await this.loadAudioBuffer(url)
    const now = this.ctx.currentTime + Math.max(0, options.when ?? 0)
    const offset = clamp(options.offset ?? 0, 0, Math.max(0, buffer.duration - 0.01))
    const available = Math.max(0.02, buffer.duration - offset)
    const duration = clamp(options.duration ?? available, 0.02, available)
    const gainValue = clamp(options.gain ?? 0.8, 0, 1.5)
    const fadeIn = clamp(options.fadeIn ?? 0.03, 0.005, Math.min(1, duration / 2))
    const fadeOut = clamp(options.fadeOut ?? 0.15, 0.01, Math.min(1, duration / 2))

    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    if (options.detune) {
      source.detune.value = clamp(options.detune, -2400, 2400)
    }
    const highpass = this.ctx.createBiquadFilter()
    highpass.type = 'highpass'
    highpass.frequency.value = clamp(options.highpass ?? 20, 20, 18000)
    const lowpass = this.ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = clamp(options.lowpass ?? 20000, 40, 20000)
    const gain = this.ctx.createGain()
    source.connect(highpass)
    highpass.connect(lowpass)
    lowpass.connect(gain)
    gain.connect(this.master)
    const echo = clamp(options.echo ?? 0, 0, 1)
    if (echo > 0) {
      const send = this.ctx.createGain()
      send.gain.value = echo * 0.8
      gain.connect(send)
      send.connect(this.echoDelay)
    }

    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(gainValue, now + fadeIn)
    gain.gain.setValueAtTime(gainValue, now + Math.max(fadeIn, duration - fadeOut))
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    source.start(now, offset, duration + 0.03)
    source.stop(now + duration + 0.06)
    const endsAt = now + duration
    const handle = {
      endsAt,
      stop: (fadeSeconds = 0.08) => {
        try {
          const t = this.ctx.currentTime
          gain.gain.cancelScheduledValues(t)
          gain.gain.setTargetAtTime(0.0001, t, Math.max(0.01, fadeSeconds / 3))
          source.stop(t + Math.max(0.03, fadeSeconds))
        } catch {
          // already stopped
        }
      },
    }
    const tracked = { source, gain, endsAt }
    this.overlays.add(tracked)
    source.onended = () => {
      this.overlays.delete(tracked)
    }
    return handle
  }

  stopOverlays(fadeSeconds = 0.1) {
    for (const overlay of this.overlays) {
      try {
        const t = this.ctx.currentTime
        overlay.gain.gain.cancelScheduledValues(t)
        overlay.gain.gain.setTargetAtTime(0.0001, t, Math.max(0.01, fadeSeconds / 3))
        overlay.source.stop(t + Math.max(0.03, fadeSeconds))
      } catch {
        // ignore
      }
    }
    this.overlays.clear()
  }

  async loadGeneratedMix(
    url: string,
    meta: {
      timelineId: string
      title: string
      bpm: number
      duration: number
      key?: string
      artist?: string
      coverUrl?: string | null
    },
  ) {
    await this.unlock()
    this.stopMixAnimation()
    this.autoEnabled = false
    if (this.autoTimer) {
      clearTimeout(this.autoTimer)
      this.autoTimer = null
    }
    const deckA = this.decks.A
    const deckB = this.decks.B
    deckA.demoSuppressed = true
    deckB.demoSuppressed = true
    this.clearStemNodes(deckA)
    this.clearStemNodes(deckB)
    deckA.audio.pause()
    deckB.audio.pause()
    deckB.tracks = []
    deckB.index = -1
    deckB.audio.removeAttribute('src')
    this.resetPerformance(deckB)

    const entry: TrackEntry = {
      id: `twilight-render-${meta.timelineId}`,
      title: meta.title,
      artist: meta.artist ?? 'TWILIGHT ENGINE',
      url,
      bpm: meta.bpm,
      key: meta.key ?? 'RENDER',
      duration: meta.duration,
      isDemo: false,
      isGenerated: true,
      variant: 'A',
      code: 'RENDER',
      coverUrl: meta.coverUrl ?? null,
    }
    deckA.tracks = [entry]
    deckA.index = 0
    this.resetPerformance(deckA, true)
    deckA.audio.loop = false
    deckA.audio.src = url
    deckA.audio.currentTime = 0
    deckA.audio.playbackRate = 1
    deckA.audio.load()
    this.playRequested = true
    this.applyMix(0)
    this.emit()
    try {
      await deckA.audio.play()
    } catch {
      // Autoplay may still require a gesture; the user can use the transport.
    }
    this.emit()
  }

  setFilter(id: DeckId, value: number) {
    const deck = this.decks[id]
    deck.filter = value
    const now = this.ctx.currentTime
    if (value < -0.02) {
      const hz = 20000 * Math.pow(0.01, -value)
      deck.lowpass.frequency.setTargetAtTime(hz, now, 0.03)
      deck.highpass.frequency.setTargetAtTime(20, now, 0.03)
    } else if (value > 0.02) {
      const hz = 20 * Math.pow(200, value)
      deck.highpass.frequency.setTargetAtTime(hz, now, 0.03)
      deck.lowpass.frequency.setTargetAtTime(20000, now, 0.03)
    } else {
      deck.lowpass.frequency.setTargetAtTime(20000, now, 0.03)
      deck.highpass.frequency.setTargetAtTime(20, now, 0.03)
    }
    this.emit()
  }

  setEq(id: DeckId, band: EqBand, value: number) {
    const deck = this.decks[id]
    deck.eq[band] = clamp(value, -24, 6)
    this.applyEq(deck)
    this.emit()
  }

  toggleEqKill(id: DeckId, band: EqBand) {
    const deck = this.decks[id]
    deck.kills[band] = !deck.kills[band]
    this.applyEq(deck)
    this.emit()
  }

  setEqKill(id: DeckId, band: EqBand, enabled: boolean) {
    const deck = this.decks[id]
    deck.kills[band] = enabled
    this.applyEq(deck)
    this.emit()
  }

  private applyEq(deck: InternalDeck) {
    const now = this.ctx.currentTime
    deck.eqLow.gain.setTargetAtTime(deck.kills.low ? -40 : deck.eq.low, now, 0.018)
    deck.eqMid.gain.setTargetAtTime(deck.kills.mid ? -40 : deck.eq.mid, now, 0.018)
    deck.eqHigh.gain.setTargetAtTime(deck.kills.high ? -40 : deck.eq.high, now, 0.018)
  }

  setPitch(id: DeckId, pitch: number) {
    const deck = this.decks[id]
    deck.pitch = clamp(pitch, -0.12, 0.12)
    deck.sync = false
    const rate = this.rate(deck)
    for (const audio of [deck.audio, ...Object.values(deck.stemAudio)]) {
      if (!audio) continue
      if ('preservesPitch' in audio) audio.preservesPitch = false
      audio.playbackRate = rate
    }
    if (deck.loop) this.recomputeLoop(deck)
    this.emit()
  }

  syncDeck(id: DeckId) {
    const deck = this.decks[id]
    const other = this.decks[id === 'A' ? 'B' : 'A']
    const track = deck.tracks[deck.index]
    if (!track || !other.tracks[other.index]) return false
    const target = this.effectiveBpm(other)
    const native = track.bpm
    if (!Number.isFinite(target) || !Number.isFinite(native) || native <= 0) return false
    const pitch = clamp(target / native - 1, -0.12, 0.12)
    deck.pitch = pitch
    deck.sync = Math.abs(pitch - (target / native - 1)) < 0.0001
    const rate = this.rate(deck)
    for (const audio of [deck.audio, ...Object.values(deck.stemAudio)]) {
      if (!audio) continue
      audio.playbackRate = rate
    }
    if (deck.loop) this.recomputeLoop(deck)
    this.emit()
    return true
  }

  setCue(id: DeckId, index: number) {
    const deck = this.decks[id]
    if (index < 0 || index > 3) return
    deck.cues[index] = this.clockElement(deck).currentTime
    this.emit()
  }

  triggerCue(id: DeckId, index: number) {
    const deck = this.decks[id]
    const cue = deck.cues[index]
    if (cue == null) return
    for (const audio of this.deckElements(deck)) {
      try {
        audio.currentTime = cue
      } catch {
        // ignore
      }
    }
    this.emit()
  }

  clearCue(id: DeckId, index: number) {
    const deck = this.decks[id]
    if (index < 0 || index > 3) return
    deck.cues[index] = null
    this.emit()
  }

  toggleLoop(id: DeckId, bars: number) {
    const deck = this.decks[id]
    if (deck.loop?.bars === bars) {
      deck.loop = null
      this.emit()
      return
    }
    this.recomputeLoop(deck, bars)
    this.emit()
  }

  clearLoop(id: DeckId) {
    this.decks[id].loop = null
    this.emit()
  }

  private recomputeLoop(deck: InternalDeck, bars = deck.loop?.bars ?? 4) {
    const clock = this.clockElement(deck)
    const duration = clock.duration
    if (!Number.isFinite(duration) || duration <= 1) return
    const bpm = this.effectiveBpm(deck)
    const spb = 60 / Math.max(1, bpm)
    const length = Math.max(0.2, bars * 4 * spb)
    let start = Math.ceil((clock.currentTime + 0.03) / spb) * spb
    if (length >= duration) {
      start = 0
    } else if (start + length > duration - 0.04) {
      start = Math.max(0, duration - 0.04 - length)
    }
    deck.loop = { start, end: Math.min(duration - 0.02, start + length), bars }
  }

  private watchLoops() {
    for (const deck of [this.decks.A, this.decks.B]) {
      if (!deck.loop) continue
      const clock = this.clockElement(deck)
      if (clock.paused) continue
      if (clock.currentTime >= deck.loop.end - 0.025) {
        for (const audio of this.deckElements(deck)) {
          try {
            audio.currentTime = deck.loop.start
          } catch {
            // ignore
          }
        }
      }
    }
  }

  private watchStemDrift() {
    for (const deck of [this.decks.A, this.decks.B]) {
      if (deck.stemStatus !== 'ready') continue
      const clock = this.clockElement(deck)
      if (clock.paused) continue
      for (const key of LIVE_STEMS) {
        const audio = deck.stemAudio[key]
        if (!audio || audio === clock || audio.paused) continue
        if (Math.abs(audio.currentTime - clock.currentTime) > 0.09) {
          try {
            audio.currentTime = clock.currentTime
          } catch {
            // ignore
          }
        }
      }
    }
  }

  markStemLoading(id: DeckId, message = 'Separating stems / Demucs') {
    const deck = this.decks[id]
    deck.stemStatus = 'loading'
    deck.stemMessage = message
    this.emit()
  }

  markStemError(id: DeckId, message: string) {
    const deck = this.decks[id]
    deck.stemStatus = 'error'
    deck.stemMessage = message
    this.emit()
  }

  async attachStems(
    id: DeckId,
    urls: Partial<Record<StemKey, string>>,
    meta?: { bpm?: number; key?: string; duration?: number },
  ) {
    const deck = this.decks[id]
    const track = deck.tracks[deck.index]
    if (!track) return
    const keys = LIVE_STEMS.filter((key) => Boolean(urls[key]))
    if (keys.length === 0) {
      deck.stemStatus = 'error'
      deck.stemMessage = 'No stems returned by the backend'
      this.emit()
      return
    }
    this.clearStemNodes(deck)
    deck.stemStatus = 'loading'
    deck.stemMessage = 'Loading stem channels'
    this.emit()
    if (meta?.bpm && meta.bpm > 0) track.bpm = meta.bpm
    if (meta?.key) track.key = meta.key
    if (meta?.duration && meta.duration > 0) track.duration = meta.duration
    track.stemUrls = urls
    track.stemBpm = meta?.bpm
    track.stemKey = meta?.key
    deck.sync = false
    if (deck.loop) this.recomputeLoop(deck)

    const clock = deck.audio
    const at = clock.currentTime
    const wasPlaying = !clock.paused
    clock.pause()
    const rate = this.rate(deck)
    for (const key of keys) {
      const url = urls[key]
      if (!url) continue
      const audio = new Audio(url)
      audio.preload = 'auto'
      audio.loop = clock.loop
      if ('preservesPitch' in audio) audio.preservesPitch = false
      audio.playbackRate = rate
      const source = this.ctx.createMediaElementSource(audio)
      const gain = this.ctx.createGain()
      gain.gain.value = deck.stemMutes[key] ? 0 : 1
      source.connect(gain)
      gain.connect(deck.lowpass)
      deck.stemAudio[key] = audio
      deck.stemSources[key] = source
      deck.stemGains[key] = gain
      audio.addEventListener('error', () => {
        deck.stemStatus = 'error'
        deck.stemMessage = `Stem channel failed: ${STEM_DISPLAY[key]}`
        this.emit()
      })
    }
    await Promise.all(Object.values(deck.stemAudio).map((audio) => waitForMetadata(audio!)))
    for (const audio of Object.values(deck.stemAudio)) {
      if (!audio) continue
      try {
        audio.currentTime = Number.isFinite(at) ? at : 0
      } catch {
        // ignore
      }
    }
    deck.mainGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02)
    deck.stemStatus = 'ready'
    deck.stemMessage = `${keys.length} stem channels / ${STEM_DISPLAY.vocals} sync`
    if (wasPlaying) {
      await Promise.allSettled(Object.values(deck.stemAudio).map((audio) => audio!.play()))
    }
    this.emit()
  }

  setStemMute(id: DeckId, key: StemKey, muted: boolean) {
    const deck = this.decks[id]
    deck.stemMutes[key] = muted
    const gain = deck.stemGains[key]
    if (gain) gain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.012)
    this.emit()
  }

  setMasterVolume(value: number) {
    this.masterVolumeValue = clamp(value, 0, 1)
    this.master.gain.setTargetAtTime(this.masterVolumeValue, this.ctx.currentTime, 0.03)
    this.emit()
  }

  getTrackInfo(id: DeckId) {
    const deck = this.decks[id]
    const track = deck.tracks[deck.index]
    const clock = this.clockElement(deck)
    return {
      current: clock.currentTime,
      duration:
        Number.isFinite(clock.duration) && clock.duration > 0
          ? clock.duration
          : (track?.duration ?? 0),
      title: track?.title ?? '',
      track,
    }
  }

  getFormattedTime(id: DeckId) {
    const info = this.getTrackInfo(id)
    return `${formatTime(info.current)} / ${formatTime(info.duration)}`
  }

  getBeatInfo(): BeatInfo {
    const primary = this.mixValue >= 0.5 ? this.decks.B : this.decks.A
    const other = primary.id === 'A' ? this.decks.B : this.decks.A
    const primaryPlaying = !this.clockElement(primary).paused
    const otherPlaying = !this.clockElement(other).paused
    const source =
      primary.tracks.length > 0 && (primaryPlaying || !otherPlaying) ? primary : other
    const bpm = this.effectiveBpm(source)
    const beatsRaw = (this.clockElement(source).currentTime * bpm) / 60
    const beats = ((beatsRaw % 32) + 32) % 32
    const beatInBar = beats % 4
    return {
      playing: !this.clockElement(source).paused,
      bpm,
      beats,
      bar: Math.floor(beats / 4) % 8,
      beatInBar,
      phase: beatInBar % 1,
      step8: (beats * 2) % 64,
      step16: (beats * 4) % 16,
      stepFraction: (beats * 4) % 1,
      activeDeck: this.mixValue >= 0.5 ? 'B' : 'A',
    }
  }

  getLevel(id?: DeckId) {
    const analyser = id ? this.decks[id].analyser : this.masterAnalyser
    const buffer = id ? this.decks[id].levelBuffer : this.masterLevelBuffer
    analyser.getByteTimeDomainData(buffer)
    let sum = 0
    for (let i = 0; i < buffer.length; i++) {
      const v = (buffer[i] - 128) / 128
      sum += v * v
    }
    return Math.sqrt(sum / buffer.length)
  }

  previewNote(midi: number, velocity = 0.16) {
    void this.unlock()
    const now = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12)
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 3200
    const gain = this.ctx.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(velocity, now + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45)
    osc.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    osc.start(now)
    osc.stop(now + 0.5)
  }
}

let engine: AudioEngine | null = null

export function getEngine() {
  if (!engine) engine = new AudioEngine()
  return engine
}
