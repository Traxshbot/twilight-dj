import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { AudioEngine, DeckId } from '../../audio/engine'
import { useCanvas } from '../../hooks/useCanvas'
import { clamp, drawTinyText, PALETTE } from '../../lib/audioViz'
import { BASE_NOTES, getActiveMidiAtStep, type RollNote } from '../../lib/patterns'
import { bpmAtTime, getMixTime, timelinePosition } from '../../lib/mixTimeline'
import type { MixTimeline } from '../../lib/aiMixApi'
import type { LiveNote } from '../../hooks/useRealtimeNotes'
import { Panel } from '../ui/Panel'

interface ChartNote {
  step: number
  midi: number
  lane: number
  deck: DeckId
}

function buildChart(deck: DeckId): ChartNote[] {
  const byStep = new Map<number, RollNote[]>()
  for (const note of BASE_NOTES) {
    if (note.deck !== deck || note.role === 'pad') continue
    const list = byStep.get(note.step) ?? []
    list.push(note)
    byStep.set(note.step, list)
  }
  const chart: ChartNote[] = []
  for (const [step, notes] of byStep) {
    const used = new Set<number>()
    const sorted = [...notes].sort((a) => (a.role === 'bass' ? -1 : 1))
    for (const note of sorted) {
      const lane = note.midi % 4
      if (used.has(lane)) continue
      used.add(lane)
      chart.push({ step, midi: note.midi, lane, deck })
      if (used.size >= 2) break
    }
  }
  const scale = deck === 'A' ? [57, 60, 64, 67, 69, 72] : [50, 53, 57, 60, 62, 65]
  const stepsPresent = new Set(chart.map((note) => note.step))
  for (let step = 0; step < 64; step += 2) {
    if (stepsPresent.has(step)) continue
    const midi = Math.min(84, scale[(step / 2 + chart.length) % scale.length] + 12)
    chart.push({ step, midi, lane: (step * 3) % 4, deck })
  }
  return chart.sort((a, b) => a.step - b.step)
}

const CHARTS: Record<DeckId, ChartNote[]> = {
  A: buildChart('A'),
  B: buildChart('B'),
}

const WHITE_KEYS = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84]
const BLACK_KEYS = [
  { midi: 61, after: 0 },
  { midi: 63, after: 1 },
  { midi: 66, after: 3 },
  { midi: 68, after: 4 },
  { midi: 70, after: 5 },
  { midi: 73, after: 7 },
  { midi: 75, after: 8 },
  { midi: 78, after: 10 },
  { midi: 80, after: 11 },
  { midi: 82, after: 12 },
]
const NOTE_LABELS = ['C4', '', '', '', '', '', '', 'C5', '', '', '', '', '', '', 'C6']
const HORIZON_STEPS = 12

interface KeyRect {
  midi: number
  x: number
  y: number
  w: number
  h: number
  black: boolean
}

interface VisualNote {
  midi: number
  lane: number
  deck: DeckId
  p: number
  late: number
}

export function RhythmLane({
  engine,
  timeline,
  liveNotes,
  party = false,
}: {
  engine: AudioEngine
  timeline?: MixTimeline | null
  liveNotes?: LiveNote[]
  party?: boolean
}) {
  const pressedRef = useRef(new Map<number, number>())
  const keysRef = useRef<KeyRect[]>([])
  const pointerRef = useRef({ x: -1, y: -1 })
  const [bpm, setBpm] = useState(() => engine.getBeatInfo().bpm)

  useEffect(() => {
    if (timeline) {
      const tick = () => {
        const t = getMixTime(engine, timeline)
        setBpm(bpmAtTime(timeline, t))
      }
      tick()
      const timer = window.setInterval(tick, 500)
      return () => window.clearInterval(timer)
    }
    const timer = window.setInterval(() => setBpm(engine.getBeatInfo().bpm), 500)
    return () => window.clearInterval(timer)
  }, [engine, timeline])

  const canvasRef = useCanvas((ctx, width, height, time) => {
    const demoInfo = engine.getBeatInfo()
    const tl = timeline
    const mixTime = tl ? getMixTime(engine, tl) : 0
    const position = tl ? timelinePosition(engine, tl, true) : null
    const activeDeck: DeckId = position?.activeDeck ?? demoInfo.activeDeck
    const info = position
      ? {
          playing: position.playing,
          bpm: position.bpm,
          bar: position.bar - 1,
          beatInBar: position.beat - 1 + position.phase,
        }
      : {
          playing: demoInfo.playing,
          bpm: demoInfo.bpm,
          bar: demoInfo.bar,
          beatInBar: demoInfo.beatInBar,
        }
    const chart = CHARTS[activeDeck]
    const currentStep = demoInfo.step8
    const live = liveNotes ?? []
    const liveNow = engine.getDeckTime(activeDeck)

    const margin = 14
    const horizonY = Math.max(34, height * 0.29)
    const keyTop = height - Math.max(34, height * 0.255)
    const keyH = height - keyTop - 4
    const hitY = keyTop - 8
    const cx = width / 2
    const roadHalfTop = width * 0.028
    const roadHalfBottom = Math.min(width * 0.44, width / 2 - margin)
    const roadHalf = (p: number) => roadHalfTop + (roadHalfBottom - roadHalfTop) * p

    ctx.fillStyle = '#151514'
    ctx.fillRect(0, 0, width, height)

    const vignette = ctx.createRadialGradient(cx, hitY, 10, cx, hitY, width * 0.7)
    vignette.addColorStop(0, 'rgba(230,30,110,0.08)')
    vignette.addColorStop(0.45, 'rgba(20,20,19,0)')
    vignette.addColorStop(1, 'rgba(0,0,0,0.35)')
    ctx.fillStyle = vignette
    ctx.fillRect(0, 0, width, height)

    // Faint dot grid backdrop.
    ctx.fillStyle = 'rgba(239,239,239,0.06)'
    for (let x = 0; x < width; x += 18) {
      for (let y = 0; y < horizonY; y += 18) {
        ctx.fillRect(x, y, 0.8, 0.8)
      }
    }

    // Road surface.
    ctx.beginPath()
    ctx.moveTo(cx - roadHalfTop, horizonY)
    ctx.lineTo(cx + roadHalfTop, horizonY)
    ctx.lineTo(cx + roadHalfBottom, hitY)
    ctx.lineTo(cx - roadHalfBottom, hitY)
    ctx.closePath()
    const road = ctx.createLinearGradient(0, horizonY, 0, hitY)
    road.addColorStop(0, 'rgba(230,30,110,0.10)')
    road.addColorStop(0.45, 'rgba(28,27,25,0.7)')
    road.addColorStop(1, 'rgba(18,18,17,0.95)')
    ctx.fillStyle = road
    ctx.fill()

    // Horizon glow.
    const horizonGlow = ctx.createLinearGradient(0, horizonY - 8, 0, horizonY + 18)
    horizonGlow.addColorStop(0, 'rgba(230,30,110,0)')
    horizonGlow.addColorStop(0.5, 'rgba(230,30,110,0.4)')
    horizonGlow.addColorStop(1, 'rgba(230,30,110,0)')
    ctx.fillStyle = horizonGlow
    ctx.fillRect(cx - width * 0.34, horizonY - 8, width * 0.68, 26)

    // Horizontal perspective rungs.
    const rungs = 13
    for (let i = 0; i <= rungs; i++) {
      const t = i / rungs
      const p = Math.pow(t, 1.85)
      const y = horizonY + (hitY - horizonY) * p
      const half = roadHalf(p)
      ctx.beginPath()
      ctx.moveTo(cx - half, y)
      ctx.lineTo(cx + half, y)
      ctx.strokeStyle =
        i === 0
          ? 'rgba(244,143,177,0.6)'
          : i % 4 === 0
            ? 'rgba(230,30,110,0.28)'
            : 'rgba(239,239,239,0.11)'
      ctx.lineWidth = i === 0 ? 1 : 0.8
      ctx.stroke()
    }

    // Lane dividers.
    for (let lane = 0; lane <= 4; lane++) {
      const offset = lane - 2
      const topX = cx + (offset / 2) * roadHalfTop
      const bottomX = cx + (offset / 2) * roadHalfBottom
      ctx.beginPath()
      ctx.moveTo(topX, horizonY)
      ctx.lineTo(bottomX, hitY)
      ctx.strokeStyle =
        lane === 0 || lane === 4 ? 'rgba(244,143,177,0.36)' : 'rgba(239,239,239,0.14)'
      ctx.lineWidth = lane === 0 || lane === 4 ? 1.1 : 0.7
      ctx.stroke()
    }

    // Lane labels near the horizon.
    const labelHalf = roadHalf(0.34)
    const labelY = horizonY + (hitY - horizonY) * 0.15
    for (let lane = 0; lane < 4; lane++) {
      drawTinyText(
        ctx,
        `0${lane + 1}`,
        cx + (lane - 1.5) * (labelHalf / 2),
        labelY,
        'rgba(239,239,239,0.38)',
        'center',
      )
    }

    // Header labels.
    drawTinyText(ctx, 'RHYTHM HIGHWAY / 4 LANE', 10, 10, 'rgba(239,239,239,0.55)')
    drawTinyText(
      ctx,
      'NOTE MAP / ' +
        (tl
          ? 'RENDER MIDI · A+B'
          : live.length
            ? 'PARTY · LIVE FFT'
            : activeDeck === 'A'
              ? 'DECK A'
              : 'DECK B'),
      10,
      19,
      activeDeck === 'B' ? PALETTE.blush : 'rgba(239,239,239,0.38)',
    )
    ctx.save()
    ctx.fillStyle = PALETTE.paper
    ctx.font = '700 18px "Space Mono", monospace'
    ctx.textAlign = 'right'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(info.bpm.toFixed(1), width - 10, 22)
    drawTinyText(ctx, 'BPM / CURRENT GRID', width - 10, 30, 'rgba(239,239,239,0.42)', 'right')
    ctx.restore()

    // Notes flying toward the hit line.
    let visible: VisualNote[] = []
    if (tl) {
      const horizon = 4.5
      for (const note of tl.notes) {
        if (note.pitch < 28 || note.pitch > 96) continue
        const dt = note.start_time - mixTime
        if (dt > horizon) continue
        if (dt < -0.18) continue
        let lane = note.pitch % 4
        if (lane < 0) lane += 4
        const p = dt >= 0 ? clamp(1 - dt / horizon) : 1
        const late = dt < 0 ? Math.min(0.55, (-dt / 0.18) * 0.55) : 0
        visible.push({
          midi: note.pitch,
          lane,
          deck: note.track_deck,
          p,
          late,
        })
      }
      visible.sort((a, b) => b.p - a.p)
      if (visible.length > 42) visible = visible.slice(0, 42)
    } else if (!live.length && !party) {
      for (const event of chart) {
        let dt = (event.step - currentStep + 64) % 64
        let late = 0
        if (dt > 63.45) {
          late = 64 - dt
          if (late > 0.55) continue
          dt = 0
        } else if (dt > HORIZON_STEPS) {
          continue
        }
        const p = clamp(1 - dt / HORIZON_STEPS)
        visible.push({ midi: event.midi, lane: event.lane, deck: event.deck, p, late })
      }
    }
    if (!tl && live.length) {
      for (const note of live) {
        const age = liveNow - note.start_time
        if (age < -0.1 || age > 2.4) continue
        const p = clamp(1 - Math.max(0, age) / 2.4)
        let lane = note.pitch % 4
        if (lane < 0) lane += 4
        visible.push({ midi: note.pitch, lane, deck: note.deck, p, late: 0 })
      }
    }
    visible.sort((a, b) => a.p - b.p)

    visible.forEach(({ lane, deck, p, late }) => {
      const pPow = Math.pow(p, 1.7)
      const y = horizonY + (hitY - horizonY) * pPow - late * 2
      const half = roadHalf(pPow)
      const laneW = (half * 2) / 4
      const x = cx + (lane - 1.5) * laneW
      const gemW = (7 + p * 21) * (width / 520)
      const gemH = gemW * 0.56
      const alpha = clamp(0.2 + p * 1.1, 0, 1) * (late > 0 ? 1 - late / 0.55 : 1)
      if (alpha <= 0.02) return
      ctx.globalAlpha = alpha

      // Motion streak.
      if (p > 0.25) {
        const trail = ctx.createLinearGradient(x, y - gemH * 3.2, x, y)
        trail.addColorStop(0, 'rgba(230,30,110,0)')
        trail.addColorStop(1, deck === 'B' ? 'rgba(230,30,110,0.3)' : 'rgba(244,143,177,0.24)')
        ctx.fillStyle = trail
        ctx.fillRect(x - gemW * 0.12, y - gemH * 3.2, gemW * 0.24, gemH * 3.2)
      }

      ctx.save()
      const color = deck === 'B' ? PALETTE.neon : '#EFEDE9'
      if (p > 0.9) {
        ctx.beginPath()
        ctx.moveTo(x, y - gemH * 0.95)
        ctx.lineTo(x + gemW * 0.72, y)
        ctx.lineTo(x, y + gemH * 0.95)
        ctx.lineTo(x - gemW * 0.72, y)
        ctx.closePath()
        ctx.fillStyle = deck === 'B' ? 'rgba(230,30,110,0.12)' : 'rgba(244,143,177,0.1)'
        ctx.fill()
      }
      ctx.beginPath()
      ctx.moveTo(x, y - gemH / 2)
      ctx.lineTo(x + gemW / 2, y)
      ctx.lineTo(x, y + gemH / 2)
      ctx.lineTo(x - gemW / 2, y)
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
      ctx.strokeStyle = deck === 'B' ? PALETTE.blush : PALETTE.neon
      ctx.lineWidth = 0.9
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x - gemW * 0.18, y)
      ctx.lineTo(x + gemW * 0.18, y)
      ctx.strokeStyle = '#151514'
      ctx.globalAlpha = alpha * 0.5
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.restore()
      ctx.globalAlpha = 1

      if (late > 0) {
        ctx.beginPath()
        ctx.arc(x, hitY, 6 + late * 60, 0, Math.PI * 2)
        ctx.strokeStyle = `rgba(230,30,110,${(1 - late / 0.55) * 0.5})`
        ctx.lineWidth = 1
        ctx.stroke()
      }
    })

    // Hit line and its pulse.
    const beatPulse = 1 - (info.beatInBar % 1)
    const glow = ctx.createLinearGradient(0, hitY - 16, 0, hitY + 6)
    glow.addColorStop(0, 'rgba(230,30,110,0)')
    glow.addColorStop(0.7, `rgba(230,30,110,${0.12 + beatPulse * 0.16})`)
    glow.addColorStop(1, 'rgba(230,30,110,0)')
    ctx.fillStyle = glow
    ctx.fillRect(cx - roadHalfBottom, hitY - 16, roadHalfBottom * 2, 22)
    ctx.beginPath()
    ctx.moveTo(cx - roadHalfBottom, hitY + 0.5)
    ctx.lineTo(cx + roadHalfBottom, hitY + 0.5)
    ctx.strokeStyle = PALETTE.neon
    ctx.lineWidth = 1.2
    ctx.stroke()
    for (let lane = 0; lane < 4; lane++) {
      const laneW = (roadHalfBottom * 2) / 4
      const x = cx + (lane - 1.5) * laneW
      ctx.fillStyle = 'rgba(230,30,110,0.7)'
      ctx.fillRect(x - 2.5, hitY - 2.5, 5, 5)
    }

    // Keyboard.
    keysRef.current = []
    const kbLeft = margin
    const kbWidth = width - margin * 2
    const whiteW = kbWidth / WHITE_KEYS.length
    const activeMidi = new Set<number>()
    if (tl) {
      for (const note of tl.notes) {
        if (note.pitch < 48 || note.pitch > 84) continue
        if (note.start_time <= mixTime && note.start_time + note.duration >= mixTime) {
          activeMidi.add(note.pitch)
        }
      }
    } else if (live.length) {
      for (const note of live) {
        if (liveNow - note.start_time >= 0 && liveNow - note.start_time < 0.38) {
          activeMidi.add(note.pitch)
        }
      }
    } else if (!party) {
      for (const midi of getActiveMidiAtStep(BASE_NOTES, Math.floor(demoInfo.step8), activeDeck)) {
        activeMidi.add(midi)
      }
    }
    for (const note of visible) {
      if (note.p > 0.965 || note.late > 0) activeMidi.add(note.midi)
    }
    const now = time * 1000

    WHITE_KEYS.forEach((midi, index) => {
      const x = kbLeft + index * whiteW
      const isActive = activeMidi.has(midi)
      const pressedAt = pressedRef.current.get(midi) ?? -999
      const pressed = now - pressedAt < 260
      ctx.fillStyle = pressed ? PALETTE.neon : isActive ? PALETTE.blush : '#E9E6E0'
      ctx.fillRect(x, keyTop, whiteW - 1, keyH)
      ctx.strokeStyle = '#151514'
      ctx.lineWidth = 1
      ctx.strokeRect(x + 0.5, keyTop + 0.5, whiteW - 1, keyH)
      if (isActive || pressed) {
        ctx.fillStyle = 'rgba(26,26,26,0.55)'
        ctx.fillRect(x + 2, keyTop + 2, whiteW - 5, 2)
      }
      if (NOTE_LABELS[index]) {
        ctx.fillStyle = isActive || pressed ? 'rgba(26,26,26,0.8)' : 'rgba(26,26,26,0.46)'
        ctx.font = '5.5px "JetBrains Mono", monospace'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'alphabetic'
        ctx.fillText(NOTE_LABELS[index], x + 3, keyTop + keyH - 3)
      }
      keysRef.current.push({
        midi,
        x,
        y: keyTop,
        w: whiteW - 1,
        h: keyH,
        black: false,
      })
    })

    const blackW = whiteW * 0.58
    const blackH = keyH * 0.62
    BLACK_KEYS.forEach(({ midi, after }) => {
      const x = kbLeft + (after + 1) * whiteW - blackW / 2
      const isActive = activeMidi.has(midi)
      const pressedAt = pressedRef.current.get(midi) ?? -999
      const pressed = now - pressedAt < 260
      ctx.fillStyle = pressed ? PALETTE.neon : isActive ? PALETTE.neon : '#161615'
      ctx.fillRect(x, keyTop, blackW, blackH)
      ctx.strokeStyle = pressed || isActive ? PALETTE.blush : 'rgba(239,239,239,0.22)'
      ctx.lineWidth = 0.8
      ctx.strokeRect(x + 0.5, keyTop + 0.5, blackW - 1, blackH - 1)
      if (isActive || pressed) {
        ctx.fillStyle = 'rgba(239,239,239,0.35)'
        ctx.fillRect(x + 2, keyTop + 2, blackW - 4, 1.5)
      }
      keysRef.current.push({
        midi,
        x,
        y: keyTop,
        w: blackW,
        h: blackH,
        black: true,
      })
    })

    drawTinyText(ctx, 'PLAY / CLICK KEYS', 10, keyTop - 5, 'rgba(239,239,239,0.4)')
    drawTinyText(ctx, 'C4 — C6', width - 10, keyTop - 5, 'rgba(239,239,239,0.4)', 'right')
    drawTinyText(
      ctx,
      `${activeDeck} · ${info.playing ? 'LIVE' : 'HOLD'} · BAR ${String(info.bar + 1).padStart(2, '0')}`,
      width - 10,
      height - 3,
      'rgba(239,239,239,0.3)',
      'right',
    )
    drawTinyText(
      ctx,
      tl
        ? 'RENDER TIMELINE / MIDI NOTES'
        : live.length
          ? 'PARTY DJ / REALTIME FFT NOTES'
          : 'RHYTHM ENGINE / WEB AUDIO',
      10,
      height - 3,
      'rgba(239,239,239,0.3)',
    )
  })

  const hitTest = (x: number, y: number) => {
    const blacks = keysRef.current.filter((key) => key.black)
    for (const key of blacks) {
      if (x >= key.x && x <= key.x + key.w && y >= key.y && y <= key.y + key.h) {
        return key
      }
    }
    for (const key of keysRef.current) {
      if (!key.black && x >= key.x && x <= key.x + key.w && y >= key.y && y <= key.y + key.h) {
        return key
      }
    }
    return null
  }

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const key = hitTest(x, y)
    if (!key) return
    pressedRef.current.set(key.midi, performance.now())
    engine.previewNote(key.midi, 0.2)
  }

  return (
    <Panel
      index="08"
      title="RHYTHM LANE"
      sub={timeline ? '/ RENDER · MIDI HIGHWAY' : party ? '/ PARTY · LIVE FFT' : '/ 3D HIGHWAY'}
      aside={
        <>
          <span className="hidden 2xl:inline">C4 — C6</span>
          {timeline && (
            <span className="border border-neon px-1 py-[1px] text-[6px] font-semibold tracking-[0.1em] text-neon">
              RENDER
            </span>
          )}
          <span className="text-[7px] text-ink">{bpm.toFixed(1)} BPM</span>
          <span className="live-dot is-live" />
        </>
      }
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full cursor-default"
        aria-label={
          timeline
            ? 'Render 3D rhythm highway with transcribed MIDI'
            : party
              ? 'Party DJ 3D rhythm highway with realtime FFT notes'
              : '3D rhythm lane with flying notes and playable keyboard'
        }
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const x = event.clientX - rect.left
          const y = event.clientY - rect.top
          pointerRef.current = { x, y }
          const key = hitTest(x, y)
          event.currentTarget.style.cursor = key ? 'pointer' : 'default'
        }}
        onPointerLeave={() => {
          pointerRef.current = { x: -1, y: -1 }
        }}
        onPointerDown={handlePointerDown}
      />
    </Panel>
  )
}
