import type { AudioEngine, DeckId, OverlayHandle } from '../audio/engine'
import { advancePartySession, fetchPartySession, partyUrl, type PartySession, type PartyTrack, type PartyTransition } from './partyApi'

export type PartyPhase =
  | 'idle'
  | 'waiting'
  | 'playing'
  | 'tease'
  | 'buildup'
  | 'mashup'
  | 'blend'
  | 'echo'
  | 'cut'
  | 'drop'
  | 'complete'
  | 'ended'

export interface PartyDjSnapshot {
  active: boolean
  sessionId: string | null
  phase: PartyPhase
  action: string
  detail: string
  currentIndex: number
  currentTitle: string
  currentArtist: string
  nextTitle: string
  nextArtist: string
  currentDeck: DeckId
  nextDeck: DeckId
  currentTime: number
  duration: number
  remaining: number
  bpm: number
  nextReady: boolean
  queueReady: number
  queueTotal: number
  sessionStatus: string
  currentRequestedBy: string
  nextRequestedBy: string
  pendingCount: number
  crowdLocked: boolean
  styleId: number
  styleLabel: string
  earLabel: string
  taste: number
  transitionReason: string
  transitionBars: number
}

const PARTY_TRACK_ID = (sessionId: string, index: number) => `party-${sessionId}-${index}`

function trackUid(track: PartyTrack | null | undefined): string | null {
  if (!track) return null
  // uid is stable across queue inserts/boosts; the fallback covers old payloads.
  return track.uid ?? track.request_id ?? `${track.title}\u0000${track.artist}\u0000${track.duration}`
}

function emptySnapshot(): PartyDjSnapshot {
  return {
    active: false,
    sessionId: null,
    phase: 'idle',
    action: 'PARTY DJ STANDBY',
    detail: 'Load a queue to start',
    currentIndex: 0,
    currentTitle: '',
    currentArtist: '',
    nextTitle: '',
    nextArtist: '',
    currentDeck: 'A',
    nextDeck: 'B',
    currentTime: 0,
    duration: 0,
    remaining: 0,
    bpm: 124,
    nextReady: false,
    queueReady: 0,
    queueTotal: 0,
    sessionStatus: 'idle',
    currentRequestedBy: '',
    nextRequestedBy: '',
    pendingCount: 0,
    crowdLocked: false,
    styleId: 0,
    styleLabel: 'AUTO EAR',
    earLabel: 'AI EAR: LISTENING / WAITING FOR NEXT TRACK',
    taste: 0,
    transitionReason: 'Load a queue to start',
    transitionBars: 0,
  }
}

export const EMPTY_PARTY_SNAPSHOT: PartyDjSnapshot = emptySnapshot()

export class PartyDj {
  private engine: AudioEngine
  private session: PartySession | null = null
  private started = false
  private starting = false
  private transitioning = false
  private activeDeck: DeckId = 'A'
  private nextDeck: DeckId = 'B'
  private currentIndex = 0
  private loadedNextUid: string | null = null
  private loadingNext = false
  private transitionArmed = false
  private phase: PartyPhase = 'idle'
  private action = 'PARTY DJ STANDBY'
  private detail = 'Load a queue to start'
  private monitor = 0
  private timers = new Set<number>()
  private overlay: OverlayHandle | null = null
  private snapshot = emptySnapshot()
  private listeners = new Set<(snapshot: PartyDjSnapshot) => void>()

  constructor(engine: AudioEngine) {
    this.engine = engine
  }

  subscribe = (listener: (snapshot: PartyDjSnapshot) => void) => {
    this.listeners.add(listener)
    listener(this.snapshot)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  private publish(patch: Partial<PartyDjSnapshot> = {}) {
    const session = this.session
    const current = session?.tracks[this.currentIndex]
    const next = session?.tracks[this.currentIndex + 1]
    let currentTime = 0
    let duration = current?.duration ?? 0
    try {
      const info = this.engine.getTrackInfo(this.activeDeck)
      currentTime = info.current
      duration = info.duration || duration
    } catch {
      // engine still loading
    }
    const bpm = this.engine.getSnapshot().decks[this.activeDeck].bpm || current?.bpm || 124
    const transition = session?.transition ?? null
    this.snapshot = {
      ...this.snapshot,
      active: this.started || this.starting,
      sessionId: session?.id ?? null,
      phase: this.phase,
      action: this.action,
      detail: this.detail,
      currentIndex: this.currentIndex,
      currentTitle: current?.title ?? '',
      currentArtist: current?.artist ?? '',
      nextTitle: next?.title ?? '',
      nextArtist: next?.artist ?? '',
      currentDeck: this.activeDeck,
      nextDeck: this.nextDeck,
      currentTime,
      duration,
      remaining: Math.max(0, duration - currentTime),
      bpm,
      nextReady: Boolean(next?.audio_url && this.loadedNextUid === trackUid(next)),
      queueReady: session?.ready_count ?? 0,
      queueTotal: session?.track_count ?? 0,
      sessionStatus: session?.status ?? 'idle',
      currentRequestedBy: current?.requested_by ?? '',
      nextRequestedBy: next?.requested_by ?? '',
      pendingCount: session?.pending_requests?.length ?? 0,
      crowdLocked: Boolean(session?.crowd_locked),
      styleId: transition?.style_id ?? 0,
      styleLabel: transition?.style_label ?? 'AUTO EAR',
      earLabel: transition?.ear_label ?? this.snapshot.earLabel,
      taste: transition?.taste ?? 0,
      transitionReason: transition?.reason ?? '',
      transitionBars: transition?.transition_bars ?? 0,
      ...patch,
    }
    for (const listener of this.listeners) listener(this.snapshot)
  }

  async updateSession(session: PartySession) {
    if (this.session?.id && this.session.id !== session.id && this.started) {
      this.stop()
    }
    this.session = session
    if (!this.started && !this.starting && session.current_track?.audio_url) {
      await this.start(session)
      return
    }
    if (!this.started) {
      this.phase = 'waiting'
      this.action = 'WAITING FOR FIRST DOWNLOAD'
      this.detail = session.current_track?.message ?? 'Preparing party queue'
      this.publish()
      return
    }
    const current = session.tracks[this.currentIndex]
    if (current) {
      this.engine.updateTrackMetadata(this.activeDeck, PARTY_TRACK_ID(session.id, current.index), {
        title: current.title,
        artist: current.artist,
        bpm: current.bpm,
        key: current.camelot !== '—' ? current.camelot : current.key,
        duration: current.duration,
        coverUrl: current.cover_url ?? null,
      })
      this.engine.setEchoDelay(current.bpm)
    }
    const next = session.tracks[this.currentIndex + 1]
    if (next) {
      this.engine.updateTrackMetadata(this.nextDeck, PARTY_TRACK_ID(session.id, next.index), {
        title: next.title,
        artist: next.artist,
        bpm: next.bpm,
        key: next.camelot !== '—' ? next.camelot : next.key,
        duration: next.duration,
        coverUrl: next.cover_url ?? null,
      })
    }
    this.publish()
    if (!this.transitioning) await this.preloadNext()
  }

  async start(session: PartySession) {
    if (this.starting) return
    const track = session.current_track
    if (!track?.audio_url) return
    this.starting = true
    try {
      this.session = session
      this.currentIndex = session.current_index
      this.activeDeck = 'A'
      this.nextDeck = 'B'
      this.loadedNextUid = null
      this.engine.stopOverlays()
      this.engine.setMix(0)
      this.engine.setEqKill('A', 'low', false)
      this.engine.setEqKill('A', 'mid', false)
      this.engine.setEqKill('A', 'high', false)
      this.engine.setFilter('A', 0)
      this.engine.setDeckEcho('A', 0)
      await this.engine.loadPartyTrack('A', {
        partyId: session.id,
        partyIndex: track.index,
        title: track.title,
        artist: track.artist,
        url: partyUrl(track.audio_url),
        bpm: track.bpm,
        key: track.camelot !== '—' ? track.camelot : track.key,
        duration: track.duration,
        coverUrl: track.cover_url,
        autoplay: true,
      })
      this.started = true
      this.phase = 'playing'
      this.action = 'LIVE QUEUE / FIRST TRACK'
      this.detail = track.title
      this.engine.setEchoDelay(track.bpm)
      this.startMonitor()
      this.publish()
      await this.preloadNext()
    } finally {
      this.starting = false
    }
  }

  private startMonitor() {
    if (this.monitor) window.clearInterval(this.monitor)
    // 80 ms keeps the bar-boundary scheduler honest without flooding React.
    this.monitor = window.setInterval(() => this.tick(), 80)
  }

  private tick() {
    if (!this.started || !this.session || this.transitioning) return
    const info = this.engine.getTrackInfo(this.activeDeck)
    const duration = info.duration
    const remaining = Math.max(0, duration - info.current)
    const current = this.session.tracks[this.currentIndex]
    const next = this.session.tracks[this.currentIndex + 1]
    const plan = this.session.transition
    if (!current || !next) {
      if (this.phase !== 'ended') {
        this.phase = 'ended'
        this.action = 'END OF QUEUE'
        this.detail = 'Party queue complete'
      }
      this.publish()
      return
    }
    if (!next.audio_url || this.loadedNextUid === null || this.loadedNextUid !== trackUid(next)) {
      this.transitionArmed = false
      this.action = 'PREPARING NEXT TRACK'
      this.detail = next.status === 'preparing' ? 'Segment stems in background' : next.message
      this.publish()
      return
    }
    const bar = this.currentBarSeconds()
    const requestedLead = (plan?.lead_bars ?? 12) * bar
    const lead = Math.min(Math.max(4 * bar, requestedLead), Math.max(6 * bar, duration * 0.6))
    this.action = plan ? `AI EAR / ${plan.style_label}` : 'QUEUE ARMED'
    this.detail = plan
      ? remaining <= lead
        ? plan.decision
        : `NEXT DROP IN ${Math.ceil((remaining - lead) / bar)} BARS / ${plan.reason}`
      : remaining <= lead
        ? 'Transition window reached'
        : `Next drop in ${Math.ceil(remaining - lead)}s`
    if (remaining > lead || duration <= 3) {
      if (this.transitionArmed) this.transitionArmed = false
      this.publish()
      return
    }
    this.publish()
    if (this.transitionArmed) return
    this.transitionArmed = true
    this.action = 'TRANSITION ARMED / BAR SYNC'
    this.detail = plan?.decision ?? 'LOCKED TO THE NEXT BAR'
    this.publish()
    const beat = this.engine.getBeatInfo()
    const beatInBar = ((beat.beats % 4) + 4) % 4
    const secondsToBar = Math.max(0.05, (4 - beatInBar) * (60 / Math.max(60, beat.bpm)))
    this.schedule(Math.min(secondsToBar, Math.max(0.08, remaining - 0.08)) * 1000, () => {
      this.transitionArmed = false
      if (!this.transitioning) void this.beginTransition(false)
    })
  }

  async forceTransition() {
    if (!this.session) return
    this.clearTimers()
    this.transitionArmed = false
    if (this.transitioning) {
      if (this.phase === 'tease' || this.phase === 'buildup') {
        void this.dropSwap()
      } else if (this.phase === 'mashup') {
        void this.handoffMashup(2, this.currentBarSeconds())
      } else if (this.phase === 'drop') {
        await this.finishTransition()
      } else {
        this.engine.setMix(this.nextDeck === 'B' ? 1 : 0)
        await this.finishTransition()
      }
      return
    }
    const next = this.session.tracks[this.currentIndex + 1]
    if (next?.audio_url && this.loadedNextUid !== null && this.loadedNextUid === trackUid(next)) {
      await this.beginTransition(true)
    } else {
      this.action = 'NEXT DROP / WAITING'
      this.detail = 'Next track audio or drop segment is still preparing'
      this.publish()
    }
  }

  private async preloadNext() {
    if (!this.session || this.loadingNext || this.transitioning) return
    const next = this.session.tracks[this.currentIndex + 1]
    if (!next?.audio_url) return
    if (this.loadedNextUid !== null && this.loadedNextUid === trackUid(next)) {
      this.publish()
      return
    }
    this.loadingNext = true
    try {
      this.engine.stopOverlays()
      this.engine.setEqKill(this.nextDeck, 'low', false)
      this.engine.setEqKill(this.nextDeck, 'mid', false)
      this.engine.setEqKill(this.nextDeck, 'high', false)
      this.engine.setFilter(this.nextDeck, 0)
      this.engine.setDeckEcho(this.nextDeck, 0)
      await this.engine.loadPartyTrack(this.nextDeck, {
        partyId: this.session.id,
        partyIndex: next.index,
        title: next.title,
        artist: next.artist,
        url: partyUrl(next.audio_url),
        bpm: next.bpm,
        key: next.camelot !== '—' ? next.camelot : next.key,
        duration: next.duration,
        coverUrl: next.cover_url,
        startAt: Math.max(0, next.entry_time),
        autoplay: false,
      })
      this.loadedNextUid = trackUid(next)
      this.publish()
    } catch (error) {
      this.detail = error instanceof Error ? error.message : String(error)
      this.action = 'NEXT PRELOAD ERROR'
      this.publish()
    } finally {
      this.loadingNext = false
    }
  }

  private schedule(ms: number, callback: () => void) {
    const id = window.setTimeout(() => {
      this.timers.delete(id)
      callback()
    }, Math.max(40, ms))
    this.timers.add(id)
    return id
  }

  private clearTimers() {
    for (const id of this.timers) window.clearTimeout(id)
    this.timers.clear()
  }

  private currentBarSeconds() {
    const current = this.session?.tracks[this.currentIndex]
    return Math.max(0.3, 240 / Math.max(60, current?.bpm || 124))
  }

  private availableBars() {
    const info = this.engine.getTrackInfo(this.activeDeck)
    return Math.max(1, (info.duration - info.current) / this.currentBarSeconds())
  }

  private async beginTransition(quick: boolean) {
    if (!this.session || this.transitioning || this.loadedNextUid == null) return
    const next = this.session.tracks[this.currentIndex + 1]
    if (!next || this.loadedNextUid !== trackUid(next)) return
    this.transitionArmed = false
    this.transitioning = true
    this.engine.stopOverlays(0.05)
    this.engine.setEchoDelay(next.bpm)
    const plan = this.session.transition
    const style = plan?.style_id ?? 3
    if (style === 1) {
      await this.beginHarmonicMashup(quick, plan)
    } else if (style === 2) {
      await this.beginEqBlend(quick, plan)
    } else if (style === 4) {
      await this.beginEchoWash(quick, plan)
    } else if (style === 5) {
      await this.beginHardCut(quick, plan)
    } else {
      await this.beginBuildDrop(quick, plan)
    }
  }

  private async beginHarmonicMashup(quick: boolean, plan: PartyTransition | null) {
    const next = this.session?.tracks[this.currentIndex + 1]
    if (!next) return
    const bar = this.currentBarSeconds()
    const nextBar = Math.max(0.3, 240 / Math.max(60, next.bpm || 124))
    const available = this.availableBars()
    const mashupBars = Math.max(2, Math.min(quick ? 4 : plan?.mashup_bars ?? 16, Math.max(2, available - 2)))
    const handoffBars = Math.max(2, Math.min(plan?.handoff_bars ?? 4, 8))
    const vocalUrl =
      next.segments.drop?.stems.vocals ||
      next.stem_urls?.vocals
    if (!vocalUrl) {
      await this.beginBuildDrop(quick, plan)
      return
    }
    this.phase = 'mashup'
    this.action = 'HARMONIC MASHUP / VOCAL LOCK'
    this.detail = `${plan?.decision ?? 'PITCH-LOCKED VOCAL'} / ${mashupBars} BARS`
    this.publish()
    this.engine.seekTo(this.nextDeck, Math.max(0, next.drop_time))
    try {
      this.overlay = await this.engine.playOverlay(partyUrl(vocalUrl), {
        offset: 0,
        duration: mashupBars * bar,
        gain: 0.52,
        highpass: 180,
        lowpass: 7600,
        echo: 0.18,
        detune: plan?.pitch_shift_cents ?? 0,
        fadeIn: 0.12,
        fadeOut: 0.5,
      })
    } catch {
      this.overlay = null
    }
    if (!this.overlay) {
      await this.beginBuildDrop(quick, plan)
      return
    }
    this.schedule(mashupBars * bar * 1000, () => {
      void this.handoffMashup(handoffBars, nextBar)
    })
  }

  private async handoffMashup(handoffBars: number, nextBar: number) {
    if (!this.transitioning || !this.session) return
    this.phase = 'drop'
    this.action = 'MASHUP HANDOFF / ORIGINAL DRUMS IN'
    this.detail = 'VOCAL LAYER → FULL DECK B / BASS + DRUMS'
    this.publish()
    try {
      this.overlay?.stop(0.15)
    } catch {
      // ignore
    }
    this.overlay = null
    this.engine.stopOverlays(0.2)
    const next = this.session.tracks[this.currentIndex + 1]
    if (!next) return
    this.engine.seekTo(this.nextDeck, Math.max(0, next.drop_time))
    await this.engine.playDeck(this.nextDeck)
    this.engine.setEqKill(this.activeDeck, 'low', true)
    this.engine.fadeTo(this.nextDeck === 'B' ? 1 : 0, handoffBars * nextBar * 1000)
    this.schedule(handoffBars * nextBar * 1000, () => {
      void this.finishTransition()
    })
  }

  private async beginEqBlend(quick: boolean, plan: PartyTransition | null) {
    const next = this.session?.tracks[this.currentIndex + 1]
    if (!next) return
    const bar = this.currentBarSeconds()
    const available = this.availableBars()
    const blendBars = Math.max(4, Math.min(quick ? 4 : plan?.transition_bars ?? 16, Math.max(4, available)))
    const swapBar = Math.min(blendBars - 1, Math.max(2, plan?.bass_swap_bar ?? 9))
    this.phase = 'blend'
    this.action = 'LONG EQ BLEND / BASS SWAP'
    this.detail = `DECK B LOW CUT / BASS SWAP BAR ${String(swapBar).padStart(2, '0')} / ${blendBars} BARS`
    this.publish()
    this.engine.seekTo(this.nextDeck, Math.max(0, next.entry_time))
    this.engine.setEqKill(this.nextDeck, 'low', true)
    this.engine.setFilter(this.nextDeck, 0)
    await this.engine.playDeck(this.nextDeck)
    this.engine.fadeTo(this.nextDeck === 'B' ? 1 : 0, blendBars * bar * 1000)
    this.schedule(swapBar * bar * 1000, () => {
      this.engine.setEqKill(this.nextDeck, 'low', false)
      this.engine.setEqKill(this.activeDeck, 'low', true)
      this.action = 'BASS SWAP / LOW END HANDOVER'
      this.detail = 'CLEAN BASS SWAP ON THE BAR LINE'
      this.publish()
    })
    this.schedule(blendBars * bar * 1000, () => {
      void this.finishTransition()
    })
  }

  private async beginBuildDrop(quick: boolean, plan: PartyTransition | null) {
    const next = this.session?.tracks[this.currentIndex + 1]
    if (!next) return
    const bar = this.currentBarSeconds()
    const nextBar = Math.max(0.3, 240 / Math.max(60, next.bpm || 124))
    const available = this.availableBars()
    const buildBars = Math.max(2, Math.min(quick ? 2 : plan?.build_bars ?? 4, Math.max(2, available - 1)))
    const teaseBars = Math.max(1, Math.min(quick ? 1 : plan?.tease_bars ?? 2, 4))
    const targetMix = this.nextDeck === 'B' ? 1 : 0
    this.phase = 'tease'
    this.action = 'TENSION BUILD / BAR-SYNCED'
    this.detail = `EIGHT-BAR ARM / ${buildBars}-BAR PROGRESSIVE LOOP`
    this.publish()
    this.engine.setEchoDelay(next.bpm)
    const nextStart = Math.max(0, next.drop_time - buildBars * nextBar)
    this.engine.seekTo(this.nextDeck, nextStart)
    await this.engine.playDeck(this.nextDeck)
    this.schedule(teaseBars * bar * 1000, () => {
      void this.startBuildUp(buildBars, targetMix)
    })
  }

  private async beginEchoWash(quick: boolean, plan: PartyTransition | null) {
    const next = this.session?.tracks[this.currentIndex + 1]
    if (!next) return
    const bar = this.currentBarSeconds()
    const available = this.availableBars()
    const echoBars = Math.max(4, Math.min(quick ? 4 : plan?.echo_bars ?? 8, Math.max(4, available)))
    this.phase = 'echo'
    this.action = 'DUB ECHO / FILTER WASH'
    this.detail = `3/16 DELAY / LOW-PASS CLOSE / ${echoBars} BARS`
    this.publish()
    this.engine.seekTo(this.nextDeck, Math.max(0, next.entry_time))
    await this.engine.playDeck(this.nextDeck)
    this.engine.setFilter(this.activeDeck, -0.62)
    this.engine.setDeckEcho(this.activeDeck, 0.72)
    this.engine.fadeTo(this.nextDeck === 'B' ? 1 : 0, echoBars * bar * 1000)
    this.schedule(echoBars * bar * 1000, () => {
      void this.finishTransition()
    })
  }

  private async beginHardCut(quick: boolean, plan: PartyTransition | null) {
    const next = this.session?.tracks[this.currentIndex + 1]
    if (!next) return
    const bar = this.currentBarSeconds()
    const available = this.availableBars()
    const hardCut = Boolean(plan?.hard_cut) || quick
    if (hardCut) {
      this.phase = 'cut'
      this.action = 'VINYL CUT / INSTANT DROP'
      this.detail = 'BRAKE / CUT / DECK B DROP'
      this.publish()
      this.engine.vinylBrake(this.activeDeck, quick ? 180 : 360)
      this.engine.seekTo(this.nextDeck, Math.max(0, next.drop_time))
      await this.engine.playDeck(this.nextDeck)
      this.engine.setMix(this.nextDeck === 'B' ? 1 : 0)
      this.schedule(bar * 1000, () => {
        void this.finishTransition()
      })
      return
    }
    const doubleBars = Math.max(4, Math.min(plan?.transition_bars ?? 8, Math.max(4, available)))
    this.phase = 'cut'
    this.action = 'DOUBLE DROP / HARD CUT'
    this.detail = `BOTH DROPS TOGETHER / ${doubleBars} BARS`
    this.publish()
    this.engine.seekTo(this.nextDeck, Math.max(0, next.drop_time))
    await this.engine.playDeck(this.nextDeck)
    this.engine.fadeTo(this.nextDeck === 'B' ? 1 : 0, doubleBars * bar * 1000)
    this.schedule(doubleBars * bar * 1000, () => {
      void this.finishTransition()
    })
  }

  private async startBuildUp(buildBars: number, targetMix: number) {
    if (!this.transitioning || !this.session) return
    this.phase = 'buildup'
    this.action = 'BUILD-UP LOOP'
    this.detail = '1 → 1/2 → 1/4 BAR / HPF RISE / ECHO OUT'
    this.publish()
    const bar = this.currentBarSeconds()
    const deck = this.activeDeck
    this.engine.clearLoop(deck)
    this.engine.toggleLoop(deck, 1)
    this.engine.setFilter(deck, 0.32)
    this.engine.setDeckEcho(deck, 0.22)
    const totalMs = buildBars * bar * 1000
    this.schedule(totalMs * 0.33, () => {
      this.engine.clearLoop(deck)
      this.engine.toggleLoop(deck, 0.5)
      this.engine.setFilter(deck, 0.46)
      this.engine.setDeckEcho(deck, 0.38)
      this.detail = 'BUILD-UP LOOP / 1/2 BAR / HPF 2'
      this.publish()
    })
    this.schedule(totalMs * 0.68, () => {
      this.engine.clearLoop(deck)
      this.engine.toggleLoop(deck, 0.25)
      this.engine.setFilter(deck, 0.62)
      this.engine.setDeckEcho(deck, 0.55)
      this.detail = 'BUILD-UP LOOP / 1/4 BAR / ECHO OUT'
      this.publish()
    })
    this.schedule(totalMs, () => {
      void this.dropSwap(targetMix)
    })
  }

  private async dropSwap(precomputedTarget?: number) {
    if (!this.transitioning) return
    const targetMix = precomputedTarget ?? (this.nextDeck === 'B' ? 1 : 0)
    const deck = this.activeDeck
    this.phase = 'drop'
    this.action = 'DROP SWAP'
    this.detail = 'BASS KILL / NEW DROP IN'
    this.publish()
    try {
      this.overlay?.stop(0.08)
    } catch {
      // ignore
    }
    this.overlay = null
    this.engine.stopOverlays(0.1)
    if (!this.engine.getSnapshot().decks[deck].kills.low) {
      this.engine.setEqKill(deck, 'low', true)
    }
    this.engine.clearLoop(deck)
    this.engine.setFilter(deck, 0.5)
    this.engine.setDeckEcho(deck, 0.38)
    this.engine.fadeTo(targetMix as 0 | 1, 1200)
    const bar = this.currentBarSeconds()
    this.schedule(bar * 1000 * 2, () => {
      void this.finishTransition()
    })
  }

  private async finishTransition() {
    if (!this.transitioning) return
    this.clearTimers()
    this.transitionArmed = false
    const loadedUid = this.loadedNextUid
    let latest = this.session
    if (this.session) {
      try {
        latest = await fetchPartySession(this.session.id)
        this.session = latest
      } catch {
        // Keep the last polled queue if the refresh fails.
      }
    }
    const oldDeck = this.activeDeck
    const newDeck = this.nextDeck
    const targetMix = newDeck === 'B' ? 1 : 0
    this.engine.pauseDeck(oldDeck)
    this.engine.stopOverlays(0.12)
    this.engine.clearLoop(oldDeck)
    this.engine.setFilter(oldDeck, 0)
    this.engine.setDeckEcho(oldDeck, 0)
    this.engine.setEqKill(oldDeck, 'low', false)
    this.engine.setEqKill(oldDeck, 'mid', false)
    this.engine.setEqKill(oldDeck, 'high', false)
    this.engine.setMix(targetMix)
    this.activeDeck = newDeck
    this.nextDeck = oldDeck
    let targetIndex = this.currentIndex + 1
    if (latest && latest.tracks.length) {
      const match = loadedUid ? latest.tracks.findIndex((track) => trackUid(track) === loadedUid) : -1
      if (match >= 0) targetIndex = latest.tracks[match].index
      targetIndex = Math.max(0, Math.min(targetIndex, latest.tracks.length - 1))
    }
    this.currentIndex = targetIndex
    this.loadedNextUid = null
    this.transitioning = false
    this.phase = 'complete'
    this.action = 'MIX COMPLETE / QUEUE ADVANCED'
    this.detail = this.session?.tracks[this.currentIndex]?.title ?? ''
    this.publish()
    if (this.session) {
      try {
        const updated = await advancePartySession(this.session.id, this.currentIndex, loadedUid ?? undefined)
        this.session = updated
        this.currentIndex = updated.current_index
      } catch {
        // The frontend queue can continue even if the status update dropped.
      }
    }
    this.phase = 'playing'
    this.engine.setEchoDelay(this.session?.tracks[this.currentIndex]?.bpm ?? 124)
    this.publish()
    if (this.session) await this.preloadNext()
  }

  stop() {
    this.clearTimers()
    if (this.monitor) {
      window.clearInterval(this.monitor)
      this.monitor = 0
    }
    this.engine.stopOverlays(0.05)
    this.engine.pauseDeck('A')
    this.engine.pauseDeck('B')
    this.engine.clearLoop('A')
    this.engine.clearLoop('B')
    this.engine.setFilter('A', 0)
    this.engine.setFilter('B', 0)
    this.engine.setDeckEcho('A', 0)
    this.engine.setDeckEcho('B', 0)
    this.engine.setEqKill('A', 'low', false)
    this.engine.setEqKill('B', 'low', false)
    this.engine.setEqKill('A', 'mid', false)
    this.engine.setEqKill('B', 'mid', false)
    this.engine.setEqKill('A', 'high', false)
    this.engine.setEqKill('B', 'high', false)
    this.engine.setMix(0)
    this.started = false
    this.starting = false
    this.transitioning = false
    this.transitionArmed = false
    this.session = null
    this.loadedNextUid = null
    this.phase = 'idle'
    this.action = 'PARTY DJ STANDBY'
    this.detail = 'Load a queue to start'
    this.snapshot = emptySnapshot()
    for (const listener of this.listeners) listener(this.snapshot)
  }
}
