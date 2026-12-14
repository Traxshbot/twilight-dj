import { useEffect, useMemo, useRef, useState } from 'react'
import { AiMixConsole } from './components/ai/AiMixConsole'
import { ArchiveDrawer } from './components/archive/ArchiveDrawer'
import { ControlDeck } from './components/control/ControlDeck'
import { Header } from './components/Header'
import { LiveConsole } from './components/live/LiveConsole'
import { PartyBar } from './components/party/PartyBar'
import { PartyConsole } from './components/party/PartyConsole'
import { PartyQr } from './components/telegram/PartyQr'
import { TelegramSettings } from './components/telegram/TelegramSettings'
import { ArtworkPanel } from './components/visualizers/ArtworkPanel'
import { DotMatrix } from './components/visualizers/DotMatrix'
import { ProjectorOverlay } from './components/visualizers/ProjectorOverlay'
import {
  MiniScope,
  MiniSpectrum,
  MiniVector,
  MiniWaveform,
} from './components/visualizers/MiniWidgets'
import { Orbital } from './components/visualizers/Orbital'
import { PianoRoll } from './components/visualizers/PianoRoll'
import { RadialSequencer } from './components/visualizers/RadialSequencer'
import { RhythmLane } from './components/visualizers/RhythmLane'
import { VerticalWaveform } from './components/visualizers/VerticalWaveform'
import { VisualModePicker } from './components/visualizers/VisualModePicker'
import { Panel } from './components/ui/Panel'
import { useRealtimeNotes } from './hooks/useRealtimeNotes'
import { useProjectorBroadcaster, useProjectorReceiver } from './hooks/useProjectorSync'
import { useStudio } from './hooks/useStudio'
import { fetchArchive, type MixTimeline } from './lib/aiMixApi'
import { createPartySession, createSpotifyParty, deletePartySession, fetchPartySession, setPartyModeration, setPartyEar, approvePartyRequest, rejectPartyRequest, type PartySession } from './lib/partyApi'
import { closeProjectorWindow, isProjectorWindow, openProjectorWindow } from './lib/desktopBridge'
import { RemoteVisualEngine } from './lib/projectorSync'
import { fetchTelegramStatus, type TelegramStatus } from './lib/telegramApi'
import { EMPTY_PARTY_SNAPSHOT, PartyDj, type PartyDjSnapshot } from './lib/partyDj'
import { cn } from './lib/cn'
import type { VisualMode } from './lib/visualModes'
import { visualModeDef } from './lib/visualModes'

type StudioMode = 'party' | 'live'

export default function App() {
  const { engine, snapshot } = useStudio()
  const [aiOpen, setAiOpen] = useState(false)
  const [partyOpen, setPartyOpen] = useState(false)
  const [aiTimeline, setAiTimeline] = useState<MixTimeline | null>(null)
  const [partySession, setPartySession] = useState<PartySession | null>(null)
  const [partyHud, setPartyHud] = useState<PartyDjSnapshot>(EMPTY_PARTY_SNAPSHOT)
  const [partyBusy, setPartyBusy] = useState(false)
  const [partyError, setPartyError] = useState<string | null>(null)
  const partyDjRef = useRef<PartyDj | null>(null)
  const [mode, setMode] = useState<StudioMode>('party')
  const [visualMode, setVisualMode] = useState<VisualMode>(1)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiveCount, setArchiveCount] = useState(0)
  const [telegramOpen, setTelegramOpen] = useState(false)
  const [telegramStatus, setTelegramStatus] = useState<TelegramStatus | null>(null)
  const [zen, setZen] = useState(
    () => typeof window !== 'undefined' && window.location.pathname.replace(/\/$/, '') === '/visualizer',
  )
  const zenRef = useRef(false)
  zenRef.current = zen
  const aiAudioUrlRef = useRef<string | null>(null)
  const projectorMode = useMemo(() => isProjectorWindow(), [])
  const remoteEngine = useMemo(
    () => (projectorMode ? new RemoteVisualEngine(engine.getSnapshot()) : null),
    [projectorMode, engine],
  )
  const projectorFrame = useProjectorReceiver(remoteEngine, projectorMode)
  const visualEngine = (remoteEngine ?? engine) as unknown as typeof engine
  const visualSnapshot = remoteEngine ? remoteEngine.getSnapshot() : snapshot
  const visualLive = projectorMode ? Boolean(projectorFrame) : Boolean(partyHud.active) && !aiTimeline
  const partyNotes = useRealtimeNotes(
    visualEngine,
    visualLive,
    projectorFrame?.activeDeck ?? partyHud.currentDeck,
  )
  const telegramQrUrl =
    telegramStatus?.running && telegramStatus.bot_username
      ? `${window.location.origin}/api/telegram/qr`
      : null
  useProjectorBroadcaster(
    engine,
    partyHud,
    partySession?.transition ?? null,
    telegramQrUrl,
    !projectorMode,
  )

  useEffect(() => {
    const dj = new PartyDj(engine)
    partyDjRef.current = dj
    const unsubscribe = dj.subscribe(setPartyHud)
    return () => {
      unsubscribe()
      dj.stop()
      if (partyDjRef.current === dj) partyDjRef.current = null
    }
  }, [engine])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'button' || target?.isContentEditable) {
        return
      }
      if (event.code === 'Space') {
        event.preventDefault()
        void engine.toggleMaster()
      }
      if (event.key === '[') {
        engine.setMix(Math.max(0, engine.getMix() - 0.04))
      }
      if (event.key === ']') {
        engine.setMix(Math.min(1, engine.getMix() + 0.04))
      }
      if (event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (zenRef.current) exitZen()
        else enterZen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [engine])

  useEffect(() => {
    if (aiTimeline && (!snapshot.decks.A.isGenerated || snapshot.decks.B.hasTrack)) {
      setAiTimeline(null)
    }
  }, [snapshot.decks.A.isGenerated, snapshot.decks.B.hasTrack, aiTimeline])

  useEffect(() => {
    return () => {
      if (aiAudioUrlRef.current) URL.revokeObjectURL(aiAudioUrlRef.current)
      aiAudioUrlRef.current = null
    }
  }, [])

  useEffect(() => {
    let alive = true
    const load = () => {
      fetchTelegramStatus()
        .then((status) => {
          if (alive) setTelegramStatus(status)
        })
        .catch(() => {
          // Telegram is optional; the header stays in offline state.
        })
    }
    load()
    const timer = window.setInterval(load, 6000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    let alive = true
    fetchArchive()
      .then((payload) => {
        if (alive) setArchiveCount(payload.count)
      })
      .catch(() => {
        // The archive is optional until the backend is online.
      })
    return () => {
      alive = false
    }
  }, [aiTimeline, archiveOpen, aiOpen])

  useEffect(() => {
    if (!zen) return
    const onFullscreen = () => {
      if (!document.fullscreenElement) exitZen()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') exitZen()
    }
    document.addEventListener('fullscreenchange', onFullscreen)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen)
      window.removeEventListener('keydown', onKey)
    }
  }, [zen])

  useEffect(() => {
    const onPop = () => {
      const projector = window.location.pathname.replace(/\/$/, '') === '/visualizer'
      setZen(projector)
      if (!projector && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined)
      }
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const partyId = partySession?.id
  useEffect(() => {
    if (!partyId) return
    let alive = true
    let timer = 0
    let busy = false
    const tick = async () => {
      if (busy) {
        if (alive) timer = window.setTimeout(tick, 900)
        return
      }
      busy = true
      try {
        const next = await fetchPartySession(partyId)
        if (alive) {
          setPartySession(next)
          await partyDjRef.current?.updateSession(next)
        }
      } catch (error) {
        if (alive) {
          setPartyError(error instanceof Error ? error.message : String(error))
        }
      } finally {
        busy = false
        if (alive) timer = window.setTimeout(tick, 1100)
      }
    }
    timer = window.setTimeout(tick, 350)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [partyId])

  async function handleStartLocal(files: File[], title: string) {
    setPartyBusy(true)
    setPartyError(null)
    if (partySession) {
      partyDjRef.current?.stop()
      void deletePartySession(partySession.id).catch(() => undefined)
      setPartySession(null)
    }
    try {
      const session = await createPartySession(files, title)
      setPartySession(session)
      setAiTimeline(null)
      setAiOpen(false)
      setArchiveOpen(false)
      setMode('party')
      setPartyOpen(true)
      await partyDjRef.current?.updateSession(session)
    } catch (error) {
      setPartyError(error instanceof Error ? error.message : String(error))
    } finally {
      setPartyBusy(false)
    }
  }

  async function handleStartSpotify(url: string, title: string) {
    setPartyBusy(true)
    setPartyError(null)
    if (partySession) {
      partyDjRef.current?.stop()
      void deletePartySession(partySession.id).catch(() => undefined)
      setPartySession(null)
    }
    try {
      const session = await createSpotifyParty(url, title)
      setPartySession(session)
      setAiTimeline(null)
      setAiOpen(false)
      setArchiveOpen(false)
      setMode('party')
      setPartyOpen(true)
      await partyDjRef.current?.updateSession(session)
    } catch (error) {
      setPartyError(error instanceof Error ? error.message : String(error))
    } finally {
      setPartyBusy(false)
    }
  }

  function handleStopParty() {
    partyDjRef.current?.stop()
    if (partySession) void deletePartySession(partySession.id).catch(() => undefined)
    setPartySession(null)
    setPartyError(null)
    setPartyHud(EMPTY_PARTY_SNAPSHOT)
  }

  async function handleModeration(enabled: boolean) {
    if (!partySession) return
    try {
      const updated = await setPartyModeration(partySession.id, enabled)
      setPartySession(updated)
      await partyDjRef.current?.updateSession(updated)
    } catch (error) {
      setPartyError(error instanceof Error ? error.message : String(error))
    }
  }

  async function handleApproveRequest(requestId: string) {
    if (!partySession) return
    try {
      const updated = await approvePartyRequest(partySession.id, requestId)
      setPartySession(updated)
      await partyDjRef.current?.updateSession(updated)
    } catch (error) {
      setPartyError(error instanceof Error ? error.message : String(error))
    }
  }

  async function handleRejectRequest(requestId: string) {
    if (!partySession) return
    try {
      const updated = await rejectPartyRequest(partySession.id, requestId)
      setPartySession(updated)
      await partyDjRef.current?.updateSession(updated)
    } catch (error) {
      setPartyError(error instanceof Error ? error.message : String(error))
    }
  }

  async function handleEarChange(input: { mode?: boolean; mood?: string; style?: number }) {
    if (!partySession) return
    try {
      const updated = await setPartyEar(partySession.id, input)
      setPartySession(updated)
      await partyDjRef.current?.updateSession(updated)
    } catch (error) {
      setPartyError(error instanceof Error ? error.message : String(error))
    }
  }

  async function handleForceMashup() {
    if (!partySession || partySession.next_index == null) return
    try {
      const updated = await setPartyEar(partySession.id, {
        mode: true,
        style: 0,
        forceMashup: true,
      })
      setPartySession(updated)
      await partyDjRef.current?.updateSession(updated)
      await partyDjRef.current?.forceTransition()
    } catch (error) {
      setPartyError(error instanceof Error ? error.message : String(error))
    }
  }

  async function handleLoadAiMix(timeline: MixTimeline, audio: Blob) {
    const url = URL.createObjectURL(audio)
    if (aiAudioUrlRef.current) URL.revokeObjectURL(aiAudioUrlRef.current)
    aiAudioUrlRef.current = url
    partyDjRef.current?.stop()
    setPartySession(null)
    await engine.loadGeneratedMix(url, {
      timelineId: timeline.mix_id,
      title: timeline.title,
      bpm: timeline.master_bpm,
      duration: timeline.duration,
      key: timeline.tracks[0]?.camelot ? `RENDER / ${timeline.tracks[0].camelot}` : 'TWILIGHT RENDER',
      artist: 'TWILIGHT ENGINE',
      coverUrl: timeline.cover_url ?? timeline.tracks[0]?.cover_url ?? null,
    })
    setAiTimeline(timeline)
    setMode('party')
    setAiOpen(false)
    setArchiveOpen(false)
  }

  function enterZen() {
    setAiOpen(false)
    setPartyOpen(false)
    setArchiveOpen(false)
    setTelegramOpen(false)
    setZen(true)
    if (window.location.pathname.replace(/\/$/, '') !== '/visualizer') {
      window.history.pushState(null, '', '/visualizer')
    }
    const request = document.documentElement.requestFullscreen?.()
    if (request) void request.catch(() => undefined)
  }

  function exitZen() {
    if (isProjectorWindow() && closeProjectorWindow()) return
    setZen(false)
    if (window.location.pathname.replace(/\/$/, '') === '/visualizer') {
      window.history.pushState(null, '', '/')
    }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
  }

  function changeMode(next: StudioMode) {
    setMode(next)
    if (next === 'live') {
      partyDjRef.current?.stop()
      if (partySession) void deletePartySession(partySession.id).catch(() => undefined)
      setPartySession(null)
      setPartyHud(EMPTY_PARTY_SNAPSHOT)
      setPartyOpen(false)
      setAiOpen(false)
      setArchiveOpen(false)
    } else {
      setAiOpen(false)
    }
  }

  return (
    <div className={cn('app-shell relative flex h-screen w-full flex-col', zen ? 'is-zen min-h-0' : 'min-h-[900px]')}>
      {!zen && (
        <Header
          snapshot={snapshot}
          onTogglePlay={() => void engine.toggleMaster()}
          onOpenParty={() => {
            setPartyOpen(true)
            setAiOpen(false)
            setArchiveOpen(false)
          }}
          partyActive={Boolean(partySession)}
          aiTimeline={aiTimeline}
          mode={mode}
          onModeChange={changeMode}
          onOpenArchive={() => {
            setArchiveOpen(true)
            setAiOpen(false)
            setPartyOpen(false)
          }}
          onToggleZen={enterZen}
          onOpenProjector={openProjectorWindow}
          archiveCount={archiveCount}
          telegramStatus={telegramStatus}
          onOpenTelegram={() => {
            setTelegramOpen(true)
            setAiOpen(false)
            setPartyOpen(false)
            setArchiveOpen(false)
          }}
        />
      )}

      <main
        className={cn(
          'studio-main',
          mode === 'live' && !zen && 'is-live',
          mode === 'party' && partySession && !zen && 'has-party-bar',
          zen && 'is-zen',
        )}
      >
        <section className="top-grid">
          <Panel
            index="01"
            title="WAVEFORM"
            sub="/ SYMMETRIC"
            aside={
              <>
                <span className="hidden 2xl:inline">CH 1+2 / MIRROR</span>
                <span className={`live-dot ${visualSnapshot.playing ? 'is-live' : ''}`} />
              </>
            }
          >
            <VerticalWaveform engine={visualEngine} />
          </Panel>

          <Panel
            index="02"
            title="DOT MATRIX"
            sub={visualMode === 1 ? '/ SPECTRAL FIELD' : `/ ${visualModeDef(visualMode).label}`}
            aside={
              <>
                <span className="hidden 2xl:inline">26 BANDS × 11</span>
                <VisualModePicker value={visualMode} onChange={setVisualMode} compact />
                <span className={`live-dot ${visualSnapshot.playing ? 'is-live' : ''}`} />
              </>
            }
          >
            <DotMatrix engine={visualEngine} mode={visualMode} />
          </Panel>

          <ArtworkPanel
            engine={visualEngine}
            snapshot={visualSnapshot}
            timeline={aiTimeline}
            requestedBy={projectorFrame?.requestedBy || partyHud.currentRequestedBy}
          />
        </section>

        <PianoRoll
          engine={visualEngine}
          timeline={aiTimeline}
          liveNotes={visualLive ? partyNotes : undefined}
          party={visualLive}
        />

        <section className="bottom-grid">
          <div className="mini-grid">
            <MiniWaveform engine={visualEngine} />
            <MiniScope engine={visualEngine} />
            <MiniSpectrum engine={visualEngine} />
            <MiniVector engine={visualEngine} />
          </div>
          <Orbital
            engine={visualEngine}
            mode={visualMode}
            onModeChange={setVisualMode}
            zen={zen}
          />
          <div className="right-stack">
            <RadialSequencer engine={visualEngine} timeline={aiTimeline} />
            <RhythmLane
              engine={visualEngine}
              timeline={aiTimeline}
              liveNotes={visualLive ? partyNotes : undefined}
              party={visualLive}
            />
          </div>
        </section>
      </main>

      {!zen && mode === 'party' && partySession && (
        <PartyBar
          hud={partyHud}
          onForce={() => void partyDjRef.current?.forceTransition()}
          onOpenConsole={() => setPartyOpen(true)}
          onStop={handleStopParty}
        />
      )}

      {!zen && mode === 'live' && <LiveConsole engine={engine} snapshot={snapshot} />}
      {!zen && mode === 'party' && <ControlDeck engine={engine} snapshot={snapshot} />}

      {zen && (
        <>
          <div className="zen-badge">
            <span className="live-dot is-live" />
            <span className="font-semibold tracking-[0.16em]">ZEN / FULLSCREEN VISUALIZER</span>
            <span className="text-muted">MODE 0{visualMode}</span>
            <VisualModePicker value={visualMode} onChange={setVisualMode} compact />
            <PartyQr status={telegramStatus} size={30} compact />
          </div>
          <button type="button" className="zen-exit" onClick={exitZen} aria-label="Exit ZEN fullscreen">
            <svg viewBox="0 0 12 12" className="h-[9px] w-[9px]" aria-hidden="true">
              <path d="M4.4 1.4v3h-3M7.6 10.6v-3h3M1.4 7.6h3v3M10.6 4.4h-3v-3" stroke="currentColor" strokeWidth="1" fill="none" />
            </svg>
            EXIT ZEN
          </button>
        </>
      )}

      {!zen && (
        <PartyConsole
          open={partyOpen}
          onClose={() => setPartyOpen(false)}
          onCreateLocal={handleStartLocal}
          onCreateSpotify={handleStartSpotify}
          session={partySession}
          busy={partyBusy}
          error={partyError}
          hud={partyHud}
          onForce={() => void partyDjRef.current?.forceTransition()}
          onStop={handleStopParty}
          onOpenRender={() => {
            setPartyOpen(false)
            setAiOpen(true)
          }}
          onModeration={handleModeration}
          onApproveRequest={handleApproveRequest}
          onRejectRequest={handleRejectRequest}
          onEarChange={handleEarChange}
          onForceMashup={handleForceMashup}
        />
      )}

      {!zen && (
        <AiMixConsole
          open={aiOpen}
          onClose={() => setAiOpen(false)}
          onLoadMix={handleLoadAiMix}
          activeTimeline={aiTimeline}
        />
      )}

      {projectorMode && (
        <ProjectorOverlay frame={projectorFrame} stale={!projectorFrame} />
      )}

      {!zen && (
        <ArchiveDrawer
          open={archiveOpen}
          onClose={() => setArchiveOpen(false)}
          onLoadMix={handleLoadAiMix}
          activeTimeline={aiTimeline}
        />
      )}

      {!zen && (
        <TelegramSettings
          open={telegramOpen}
          onClose={() => setTelegramOpen(false)}
          status={telegramStatus}
          onStatus={setTelegramStatus}
        />
      )}
    </div>
  )
}
