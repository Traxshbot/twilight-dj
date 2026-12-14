import { useRef, useState, type PointerEvent } from 'react'
import type { AudioEngine, DeckId } from '../../audio/engine'
import { useCanvas } from '../../hooks/useCanvas'
import {
  BASE_NOTES,
  MIDI_HIGH,
  MIDI_LOW,
  ROLL_STEPS,
  STEPS_PER_BAR,
  TRANSITIONS,
  isBlackKey,
  midiName,
  type RollNote,
} from '../../lib/patterns'
import { clamp, drawTinyText, PALETTE } from '../../lib/audioViz'
import {
  barAtTime,
  bpmAtTime,
  getMixTime,
  timelinePosition,
  zonesInRange,
} from '../../lib/mixTimeline'
import type { MixNote, MixTimeline } from '../../lib/aiMixApi'
import type { LiveNote } from '../../hooks/useRealtimeNotes'
import { Panel } from '../ui/Panel'
import { LegendDot } from '../ui/Panel'
import { ResetIcon } from '../ui/Icons'

interface AiGeometry {
  left: number
  top: number
  right: number
  bottom: number
  rowH: number
  windowStart: number
  windowEnd: number
  playX: number
}

interface Geometry {
  left: number
  top: number
  right: number
  bottom: number
  colW: number
  rowH: number
}

interface HitMarker {
  x: number
  target: 0 | 1
  tag: { x: number; y: number; w: number; h: number }
}

const PAD_LEFT = 32
const PAD_RIGHT = 8
const PAD_TOP = 24
const PAD_BOTTOM = 13

function formatClock(_timeline: MixTimeline, time: number) {
  if (!Number.isFinite(time) || time < 0) return '0:00'
  const minutes = Math.floor(time / 60)
  const seconds = Math.floor(time % 60)
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

function drawLivePitch(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  notes: LiveNote[],
  current: number,
) {
  if (!notes.length) return
  const left = PAD_LEFT
  const top = PAD_TOP
  const right = width - PAD_RIGHT
  const bottom = height - PAD_BOTTOM
  const gridW = right - left
  const gridH = bottom - top
  const windowSeconds = 6
  const range = Math.max(1, MIDI_HIGH - MIDI_LOW)
  for (const note of notes) {
    const age = current - note.start_time
    if (age < -0.1 || age > windowSeconds) continue
    const x = right - (Math.max(0, age) / windowSeconds) * gridW
    const y = top + ((MIDI_HIGH - note.pitch) / range) * gridH
    const w = Math.max(2, (note.duration / windowSeconds) * gridW)
    const alpha = clamp(1 - age / windowSeconds) * (0.35 + note.velocity * 0.65)
    ctx.globalAlpha = alpha
    ctx.fillStyle = note.deck === 'B' ? PALETTE.neon : PALETTE.blush
    ctx.fillRect(x - w, y - 1.2, w, 2.8)
    if (age < 0.22) {
      ctx.globalAlpha = 0.8
      ctx.fillStyle = PALETTE.neon
      ctx.fillRect(right - 2, y - 2, 2, 4)
    }
  }
  ctx.globalAlpha = 1
  ctx.fillStyle = 'rgba(26,26,26,0.62)'
  const label = `LIVE FFT PITCH / ${notes.length} EVENTS`
  ctx.font = '600 6px "JetBrains Mono", monospace'
  const textW = ctx.measureText(label).width + 8
  ctx.fillRect(left + 4, top + 4, textW, 12)
  ctx.fillStyle = PALETTE.paper
  ctx.fillText(label, left + 8, top + 12)
}

function drawPartyRoll(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  notes: LiveNote[],
  current: number,
  bpm: number,
  bar: number,
) {
  const left = PAD_LEFT
  const top = PAD_TOP
  const right = width - PAD_RIGHT
  const bottom = height - PAD_BOTTOM
  const gridW = right - left
  const gridH = bottom - top
  const rowH = gridH / (MIDI_HIGH - MIDI_LOW + 1)
  const windowSeconds = 8

  ctx.fillStyle = PALETTE.panel
  ctx.fillRect(0, 0, width, height)
  for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
    const y = top + (MIDI_HIGH - midi) * rowH
    if (isBlackKey(midi)) {
      ctx.fillStyle = 'rgba(26,26,26,0.045)'
      ctx.fillRect(left, y, gridW, rowH)
    }
    ctx.strokeStyle = midi % 12 === 0 ? 'rgba(26,26,26,0.18)' : 'rgba(26,26,26,0.045)'
    ctx.beginPath()
    ctx.moveTo(left, Math.round(y) + 0.5)
    ctx.lineTo(right, Math.round(y) + 0.5)
    ctx.stroke()
    if (midi % 12 === 0 && rowH * 12 > 14) {
      drawTinyText(ctx, midiName(midi), 5, y + rowH / 2, PALETTE.ink)
    }
  }
  const beat = 60 / Math.max(40, bpm)
  for (let x = right, i = 0; x > left; x -= (beat / windowSeconds) * gridW, i++) {
    ctx.strokeStyle = i % 4 === 0 ? 'rgba(26,26,26,0.24)' : 'rgba(26,26,26,0.08)'
    ctx.beginPath()
    ctx.moveTo(Math.round(x) + 0.5, top)
    ctx.lineTo(Math.round(x) + 0.5, bottom)
    ctx.stroke()
  }
  drawLivePitch(ctx, width, height, notes, current)
  drawTinyText(
    ctx,
    `PARTY / LIVE FFT PITCH · ${notes.length} EVENTS · ${bpm.toFixed(1)} BPM`,
    left,
    height - 5,
    PALETTE.ink,
  )
  drawTinyText(ctx, `BAR ${String(bar + 1).padStart(2, '0')} · DECK LIVE`, right, height - 5, PALETTE.muted, 'right')
}

export function PianoRoll({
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
  const notesRef = useRef<RollNote[]>(BASE_NOTES.map((note) => ({ ...note })))
  const geomRef = useRef<Geometry | null>(null)
  const aiGeomRef = useRef<AiGeometry | null>(null)
  const markersRef = useRef<HitMarker[]>([])
  const pointerRef = useRef<{ x: number; y: number; inside: boolean }>({
    x: -1,
    y: -1,
    inside: false,
  })
  const hoverMarkerRef = useRef<number>(-1)
  const [edits, setEdits] = useState(0)

  const resetPattern = () => {
    notesRef.current = BASE_NOTES.map((note) => ({ ...note }))
    setEdits(0)
  }

  function findTimelineNoteAt(
    x: number,
    y: number,
    geometry: AiGeometry,
    tl: MixTimeline,
  ): MixNote | null {
    if (x < geometry.left || x > geometry.right || y < geometry.top || y > geometry.bottom) {
      return null
    }
    const time = geometry.windowStart + ((x - geometry.left) / (geometry.right - geometry.left)) * (geometry.windowEnd - geometry.windowStart)
    const row = Math.floor((y - geometry.top) / geometry.rowH)
    const pitch = MIDI_HIGH - row
    let best: MixNote | null = null
    let bestDistance = Number.POSITIVE_INFINITY
    for (const note of tl.notes) {
      if (note.pitch !== pitch) continue
      if (time < note.start_time - 0.01 || time > note.start_time + note.duration + 0.01) continue
      const distance = Math.abs(note.start_time - time)
      if (distance < bestDistance) {
        bestDistance = distance
        best = note
      }
    }
    return best
  }

  function drawAiRoll(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    tl: MixTimeline,
  ) {
    const left = PAD_LEFT
    const top = PAD_TOP
    const right = width - PAD_RIGHT
    const bottom = height - PAD_BOTTOM
    const gridW = right - left
    const gridH = bottom - top
    const rowH = gridH / (MIDI_HIGH - MIDI_LOW + 1)
    const time = getMixTime(engine, tl)
    const currentBpm = bpmAtTime(tl, time)
    const visibleBars = 8
    const windowSec = (240 / Math.max(1, currentBpm)) * visibleBars
    const windowStart = Math.max(0, time - windowSec * 0.27)
    const windowEnd = windowStart + windowSec
    const playX = clamp(
      left + ((time - windowStart) / Math.max(1e-6, windowSec)) * gridW,
      left,
      right,
    )
    const geometry: AiGeometry = {
      left,
      top,
      right,
      bottom,
      rowH,
      windowStart,
      windowEnd,
      playX,
    }
    aiGeomRef.current = geometry
    markersRef.current = []
    const xForTime = (t: number) =>
      left + ((t - windowStart) / Math.max(1e-6, windowSec)) * gridW
    const pos = timelinePosition(engine, tl, true)
    const currentBar = barAtTime(tl, time)
    const notesInView: MixNote[] = []

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    // Row register stripes.
    for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
      const row = MIDI_HIGH - midi
      const y = top + row * rowH
      if (isBlackKey(midi)) {
        ctx.fillStyle = 'rgba(26,26,26,0.048)'
        ctx.fillRect(left, y, gridW, rowH)
      } else if (midi % 12 === 0) {
        ctx.fillStyle = 'rgba(230,30,110,0.025)'
        ctx.fillRect(left, y, gridW, rowH)
      }
      ctx.strokeStyle = midi % 12 === 0 ? 'rgba(26,26,26,0.13)' : 'rgba(26,26,26,0.045)'
      ctx.beginPath()
      ctx.moveTo(left, Math.round(y) + 0.5)
      ctx.lineTo(right, Math.round(y) + 0.5)
      ctx.stroke()
    }

    // Crossfade / deck zones.
    for (const zone of zonesInRange(tl, windowStart, windowEnd)) {
      const x0 = Math.max(left, xForTime(zone.start))
      const x1 = Math.min(right, xForTime(zone.end))
      if (x1 <= x0) continue
      if (zone.type === 'transition') {
        ctx.save()
        ctx.beginPath()
        ctx.rect(x0, top, x1 - x0, gridH)
        ctx.clip()
        ctx.fillStyle = 'rgba(230,30,110,0.045)'
        ctx.fillRect(x0, top, x1 - x0, gridH)
        ctx.strokeStyle = 'rgba(230,30,110,0.12)'
        ctx.lineWidth = 1
        for (let x = x0 - gridH; x < x1 + gridH; x += 8) {
          ctx.beginPath()
          ctx.moveTo(x, top + gridH)
          ctx.lineTo(x + gridH, top)
          ctx.stroke()
        }
        ctx.restore()
      } else {
        ctx.fillStyle = zone.type === 'deck_b' ? 'rgba(230,30,110,0.023)' : 'rgba(26,26,26,0.018)'
        ctx.fillRect(x0, top, x1 - x0, gridH)
      }
      ctx.fillStyle =
        zone.type === 'transition'
          ? PALETTE.neon
          : zone.type === 'deck_b'
            ? PALETTE.blush
            : PALETTE.ink
      ctx.fillRect(x0, top, Math.max(1, x1 - x0), 1.5)
      const label =
        zone.type === 'transition'
          ? `XFADE ${String((zone.from_track ?? 0) + 1).padStart(2, '0')} · ${zone.style?.replaceAll('_', ' ') ?? 'MIX'}`
          : `DECK ${zone.deck}`
      if (x1 - x0 > 42) {
        const labelWidth = Math.min(x1 - x0 - 4, 90)
        ctx.fillStyle = 'rgba(244,243,240,0.88)'
        ctx.fillRect(x0 + 2, top + 6, labelWidth, 9)
        drawTinyText(
          ctx,
          label.toUpperCase(),
          x0 + 5,
          top + 10.5,
          zone.type === 'transition' ? PALETTE.neon : PALETTE.muted,
        )
      }
    }

    // Bar and beat grid from the real timeline.
    for (const bar of tl.bars) {
      if (bar.start < windowStart - 0.2 || bar.start > windowEnd + 0.2) continue
      const x = xForTime(bar.start)
      ctx.strokeStyle = 'rgba(26,26,26,0.34)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(Math.round(x) + 0.5, top)
      ctx.lineTo(Math.round(x) + 0.5, bottom)
      ctx.stroke()
      const barWidth = (240 / Math.max(1, bar.bpm) / windowSec) * gridW
      if (barWidth >= 20) {
        drawTinyText(
          ctx,
          String(bar.index).padStart(2, '0'),
          x + 4,
          8.5,
          bar.track_deck === 'B' ? PALETTE.neon : PALETTE.ink,
        )
      }
    }
    const beatStep = (1 / Math.max(1e-6, windowSec)) * gridW * (60 / Math.max(1, currentBpm))
    if (beatStep >= 4) {
      for (const beat of tl.beats) {
        if (beat.time < windowStart - 0.2 || beat.time > windowEnd + 0.2) continue
        if (beat.beat === 1) continue
        const x = xForTime(beat.time)
        ctx.strokeStyle = 'rgba(26,26,26,0.10)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(Math.round(x) + 0.5, top)
        ctx.lineTo(Math.round(x) + 0.5, bottom)
        ctx.stroke()
      }
    }

    // Label column.
    ctx.fillStyle = '#ECE9E5'
    ctx.fillRect(0, top, left, gridH)
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(left + 0.5, top)
    ctx.lineTo(left + 0.5, bottom)
    ctx.stroke()
    for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
      const y = top + (MIDI_HIGH - midi) * rowH
      if (isBlackKey(midi)) {
        ctx.fillStyle = 'rgba(26,26,26,0.16)'
        ctx.fillRect(left - 7, y, 7, Math.max(1, rowH - 0.2))
      }
      if (midi % 12 === 0 && rowH * 12 > 14) {
        const labelY = Math.min(bottom - 4, Math.max(top + 4, y + rowH / 2))
        ctx.fillStyle = PALETTE.ink
        ctx.font = '600 6px "JetBrains Mono", monospace'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(midiName(midi), 5, labelY)
        ctx.fillStyle = PALETTE.neon
        ctx.fillRect(2, labelY - 0.5, 1.5, 1)
      }
    }

    // Top ruler.
    ctx.fillStyle = PALETTE.panelHead
    ctx.fillRect(0, 0, width, top)
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(0, top + 0.5)
    ctx.lineTo(width, top + 0.5)
    ctx.stroke()
    drawTinyText(ctx, 'TWILIGHT / PITCH', 5, 8.5, PALETTE.neon)
    drawTinyText(
      ctx,
      `BAR ${String(pos.bar).padStart(2, '0')} · ${pos.bpm.toFixed(1)} BPM · ${tl.notes.length} MIDI`,
      right,
      8.5,
      PALETTE.ink,
      'right',
    )
    // Bar ruler labels sit below the panel readout so they aren't covered by
    // the ruler fill above.
    for (const bar of tl.bars) {
      if (bar.start < windowStart - 0.2 || bar.start > windowEnd + 0.2) continue
      const x = xForTime(bar.start)
      const barWidth = (240 / Math.max(1, bar.bpm) / windowSec) * gridW
      if (barWidth >= 20) {
        drawTinyText(
          ctx,
          String(bar.index).padStart(2, '0'),
          clamp(x + 4, left + 2, right - 12),
          17,
          bar.track_deck === 'B' ? PALETTE.neon : PALETTE.ink,
        )
        ctx.strokeStyle = 'rgba(26,26,26,0.3)'
        ctx.beginPath()
        ctx.moveTo(x + 0.5, 19)
        ctx.lineTo(x + 0.5, top)
        ctx.stroke()
      }
    }

    // Real transcribed notes.
    for (const note of tl.notes) {
      if (note.pitch < MIDI_LOW || note.pitch > MIDI_HIGH) continue
      if (note.start_time + note.duration < windowStart || note.start_time > windowEnd) continue
      notesInView.push(note)
      const xRaw = xForTime(note.start_time)
      const x0 = Math.max(left, xRaw)
      const x1 = Math.min(right, xForTime(note.start_time + note.duration))
      if (x1 <= left || x0 >= right) continue
      const y = top + (MIDI_HIGH - note.pitch) * rowH + 0.5
      const noteH = Math.max(2, rowH - 1)
      const isActive = time >= note.start_time && time <= note.start_time + note.duration
      if (note.track_deck === 'A') {
        ctx.fillStyle =
          note.stem === 'bass' ? (isActive ? '#000000' : '#161615') : isActive ? '#2C2A28' : 'rgba(26,26,26,0.74)'
      } else {
        ctx.fillStyle =
          note.stem === 'bass' ? (isActive ? PALETTE.neon : 'rgba(230,30,110,0.92)') : isActive ? PALETTE.blush : 'rgba(230,30,110,0.72)'
      }
      ctx.fillRect(x0, y, Math.max(1.5, x1 - x0), noteH)
      if (noteH >= 4) {
        ctx.fillStyle = 'rgba(255,255,255,0.26)'
        ctx.fillRect(x0, y, Math.max(1, x1 - x0), 0.7)
      }
      if (isActive) {
        ctx.strokeStyle = note.track_deck === 'B' ? '#FFFFFF' : PALETTE.neon
        ctx.lineWidth = 0.8
        ctx.strokeRect(x0 + 0.5, y - 0.5, Math.max(1, x1 - x0), noteH)
      }
    }

    // Playhead.
    const glow = ctx.createLinearGradient(playX - 16, 0, playX, 0)
    glow.addColorStop(0, 'rgba(230,30,110,0)')
    glow.addColorStop(1, 'rgba(230,30,110,0.10)')
    ctx.fillStyle = glow
    ctx.fillRect(playX - 16, top, 16, gridH)
    ctx.strokeStyle = PALETTE.ink
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(playX + 0.5, top)
    ctx.lineTo(playX + 0.5, bottom)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(playX - 3.5, top)
    ctx.lineTo(playX + 3.5, top)
    ctx.lineTo(playX, top + 5)
    ctx.closePath()
    ctx.fillStyle = PALETTE.neon
    ctx.fill()

    // Hover reading + note under the cursor.
    if (pointerRef.current.inside) {
      const px = pointerRef.current.x
      const py = pointerRef.current.y
      if (px >= left && px <= right && py >= top && py <= bottom) {
        const hoverTime = windowStart + ((px - left) / gridW) * windowSec
        const row = clamp(Math.floor((py - top) / rowH), 0, MIDI_HIGH - MIDI_LOW)
        const midi = MIDI_HIGH - row
        ctx.strokeStyle = 'rgba(230,30,110,0.65)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(px + 0.5, top)
        ctx.lineTo(px + 0.5, bottom)
        ctx.moveTo(left, py + 0.5)
        ctx.lineTo(right, py + 0.5)
        ctx.stroke()
        ctx.fillStyle = 'rgba(230,30,110,0.08)'
        ctx.fillRect(Math.max(left, px - 1), top + row * rowH, 2, rowH)
        drawTinyText(
          ctx,
          `${midiName(midi)} · ${formatClock(tl, hoverTime)} · ${bpmAtTime(tl, hoverTime).toFixed(1)} BPM`,
          left + 3,
          bottom + 7,
          PALETTE.neon,
        )
      }
    }

    // Footer.
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(0, bottom + 0.5)
    ctx.lineTo(width, bottom + 0.5)
    ctx.stroke()
    if (!pointerRef.current.inside) {
      drawTinyText(
        ctx,
        `RENDER TIMELINE / SCROLLING 8 BAR WINDOW / ${notesInView.length} NOTES IN VIEW`,
        6,
        bottom + 7,
        PALETTE.muted,
      )
    }
    drawTinyText(
      ctx,
      `BAR ${String(pos.bar).padStart(2, '0')}.${pos.beat} · ${pos.bpm.toFixed(1)} BPM · ${pos.transition ? 'XFADE ZONE' : `DECK ${pos.activeDeck}`}`,
      width - 6,
      bottom + 7,
      pos.transition ? PALETTE.neon : PALETTE.muted,
      'right',
    )
    if (currentBar?.track_deck === 'B') {
      ctx.fillStyle = PALETTE.neon
      ctx.fillRect(width - 1, 0, 1, height)
    }
  }

  const canvasRef = useCanvas((ctx, width, height) => {
    if (timeline) {
      drawAiRoll(ctx, width, height, timeline)
      return
    }
    if (party) {
      const liveInfo = engine.getBeatInfo()
      drawPartyRoll(
        ctx,
        width,
        height,
        liveNotes ?? [],
        engine.getDeckTime(liveInfo.activeDeck),
        liveInfo.bpm,
        liveInfo.bar,
      )
      return
    }
    const left = PAD_LEFT
    const top = PAD_TOP
    const right = width - PAD_RIGHT
    const bottom = height - PAD_BOTTOM
    const gridW = right - left
    const gridH = bottom - top
    const rowH = gridH / (MIDI_HIGH - MIDI_LOW + 1)
    const colW = gridW / ROLL_STEPS
    geomRef.current = { left, top, right, bottom, colW, rowH }
    const mix = engine.getMix()
    const info = engine.getBeatInfo()
    const activeDeck: DeckId = mix >= 0.5 ? 'B' : 'A'
    const alphaA = 0.32 + (1 - mix) * 0.68
    const alphaB = 0.32 + mix * 0.68

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    // Register shading, black-key rows and horizontal rules.
    for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
      const row = MIDI_HIGH - midi
      const y = top + row * rowH
      if (isBlackKey(midi)) {
        ctx.fillStyle = 'rgba(26,26,26,0.048)'
        ctx.fillRect(left, y, gridW, rowH)
      } else if (midi % 12 === 0) {
        ctx.fillStyle = 'rgba(230,30,110,0.028)'
        ctx.fillRect(left, y, gridW, rowH)
      }
      if (Math.abs(midi % 12) === 0) {
        ctx.strokeStyle = 'rgba(26,26,26,0.13)'
      } else {
        ctx.strokeStyle = 'rgba(26,26,26,0.045)'
      }
      ctx.beginPath()
      ctx.moveTo(left, Math.round(y) + 0.5)
      ctx.lineTo(right, Math.round(y) + 0.5)
      ctx.stroke()
    }

    // Bar / beat / 8th grid.
    for (let step = 0; step <= ROLL_STEPS; step++) {
      const x = left + step * colW
      if (step % STEPS_PER_BAR === 0) {
        ctx.strokeStyle = 'rgba(26,26,26,0.38)'
        ctx.lineWidth = 1
      } else if (step % 2 === 0) {
        ctx.strokeStyle = 'rgba(26,26,26,0.16)'
        ctx.lineWidth = 1
      } else {
        ctx.strokeStyle = 'rgba(26,26,26,0.055)'
        ctx.lineWidth = 1
      }
      ctx.beginPath()
      ctx.moveTo(Math.round(x) + 0.5, top)
      ctx.lineTo(Math.round(x) + 0.5, bottom)
      ctx.stroke()
    }

    // Alternating bar wash.
    for (let bar = 0; bar < 8; bar += 2) {
      const x = left + bar * STEPS_PER_BAR * colW
      ctx.fillStyle = 'rgba(26,26,26,0.018)'
      ctx.fillRect(x, top, colW * STEPS_PER_BAR, gridH)
    }

    // Label column.
    ctx.fillStyle = '#ECE9E5'
    ctx.fillRect(0, top, left, gridH)
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(left + 0.5, top)
    ctx.lineTo(left + 0.5, bottom)
    ctx.stroke()
    for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
      const y = top + (MIDI_HIGH - midi) * rowH
      const black = isBlackKey(midi)
      if (black) {
        ctx.fillStyle = 'rgba(26,26,26,0.16)'
        ctx.fillRect(left - 7, y, 7, Math.max(1, rowH - 0.2))
      }
      if (midi % 12 === 0 && rowH * 12 > 14) {
        const labelY = Math.min(bottom - 4, Math.max(top + 4, y + rowH / 2))
        ctx.fillStyle = PALETTE.ink
        ctx.font = '600 6px "JetBrains Mono", monospace'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(midiName(midi), 5, labelY)
        ctx.fillStyle = PALETTE.neon
        ctx.fillRect(2, labelY - 0.5, 1.5, 1)
      }
    }

    // Top ruler.
    ctx.fillStyle = PALETTE.panelHead
    ctx.fillRect(0, 0, width, top)
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(0, top + 0.5)
    ctx.lineTo(width, top + 0.5)
    ctx.stroke()
    drawTinyText(ctx, 'NOTE', 5, 8.5, PALETTE.muted)
    for (let bar = 0; bar < 8; bar++) {
      const x = left + bar * STEPS_PER_BAR * colW
      if (bar % 2 === 1) {
        ctx.fillStyle = 'rgba(26,26,26,0.025)'
        ctx.fillRect(x, 0, STEPS_PER_BAR * colW, top)
      }
      drawTinyText(
        ctx,
        String(bar + 1).padStart(2, '0'),
        x + (STEPS_PER_BAR * colW) / 2,
        8.5,
        PALETTE.ink,
        'center',
      )
      ctx.strokeStyle = PALETTE.lineStrong
      ctx.beginPath()
      ctx.moveTo(Math.round(x) + 0.5, 13)
      ctx.lineTo(Math.round(x) + 0.5, top)
      ctx.stroke()
    }

    // Transition markers.
    markersRef.current = []
    TRANSITIONS.forEach((marker, index) => {
      const markerStep = marker.step
      const x = left + markerStep * colW
      const bandW = Math.max(14, colW * 1.2)
      ctx.fillStyle = 'rgba(230,30,110,0.045)'
      ctx.fillRect(x - bandW / 2, top, bandW, gridH)
      ctx.strokeStyle = 'rgba(230,30,110,0.5)'
      ctx.setLineDash([3, 4])
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x + 0.5, top)
      ctx.lineTo(x + 0.5, bottom)
      ctx.stroke()
      ctx.setLineDash([])

      // Connect node.
      ctx.beginPath()
      ctx.arc(x, top + 8, 3, 0, Math.PI * 2)
      ctx.fillStyle = PALETTE.neon
      ctx.fill()
      ctx.strokeStyle = PALETTE.panel
      ctx.lineWidth = 1
      ctx.stroke()

      const tagWidth = 68
      const tagHeight = 12
      const tagX = clamp(x - tagWidth / 2, left, right - tagWidth)
      const tagY = 11
      ctx.fillStyle = PALETTE.ink
      ctx.fillRect(tagX, tagY, tagWidth, tagHeight)
      ctx.fillStyle = PALETTE.neon
      ctx.fillRect(tagX, tagY, 3, tagHeight)
      drawTinyText(
        ctx,
        `XFADE 0${index + 1} ${marker.label}`,
        tagX + 8,
        tagY + tagHeight / 2 + 0.5,
        PALETTE.paper,
      )
      ctx.beginPath()
      ctx.moveTo(x - 3, tagY + tagHeight)
      ctx.lineTo(x + 3, tagY + tagHeight)
      ctx.lineTo(x, tagY + tagHeight + 4)
      ctx.closePath()
      ctx.fillStyle = PALETTE.ink
      ctx.fill()

      markersRef.current.push({
        x,
        target: marker.target,
        tag: { x: tagX, y: tagY, w: tagWidth, h: tagHeight },
      })
    })

    // Notes.
    const currentStep = Math.floor(info.step8) % ROLL_STEPS
    const noteHeight = Math.max(2, rowH - 1)
    for (const note of notesRef.current) {
      const x = left + note.step * colW + 0.5
      const y = top + (MIDI_HIGH - note.midi) * rowH + 0.5
      const noteWidth = Math.max(2, note.len * colW - 1)
      const alpha = note.deck === 'A' ? alphaA : alphaB
      ctx.globalAlpha = alpha
      if (note.deck === 'A') {
        ctx.fillStyle =
          note.role === 'bass'
            ? '#151514'
            : note.role === 'pad'
              ? 'rgba(26,26,26,0.72)'
              : note.role === 'edit'
                ? PALETTE.blush
                : 'rgba(74,72,68,0.9)'
      } else {
        ctx.fillStyle =
          note.role === 'bass'
            ? PALETTE.neon
            : note.role === 'arp'
              ? PALETTE.blush
              : note.role === 'edit'
                ? '#FFFFFF'
                : 'rgba(230,30,110,0.88)'
      }
      ctx.fillRect(x, y, noteWidth, noteHeight)
      if (noteHeight >= 4) {
        ctx.fillStyle = 'rgba(255,255,255,0.28)'
        ctx.fillRect(x, y, noteWidth, 0.8)
      }
      if (note.role === 'bass' && note.deck === 'A') {
        ctx.fillStyle = PALETTE.neon
        ctx.fillRect(x, y, 1.6, noteHeight)
      }
      const noteEnd = note.step + Math.max(1, note.len)
      const coversHead = currentStep >= note.step && currentStep < noteEnd
      if (coversHead && info.playing) {
        ctx.globalAlpha = 1
        ctx.fillStyle = note.deck === 'A' ? PALETTE.neon : '#FFFFFF'
        ctx.fillRect(x, y + noteHeight / 2 - 0.5, Math.min(2.5, noteWidth), 1)
      }
      ctx.globalAlpha = 1
    }

    // Hover cell.
    const geometry = geomRef.current
    if (pointerRef.current.inside && geometry && hoverMarkerRef.current < 0) {
      const px = pointerRef.current.x
      const py = pointerRef.current.y
      if (px >= left && px <= right && py >= top && py <= bottom) {
        const step = clamp(Math.floor((px - left) / colW), 0, ROLL_STEPS - 1)
        const row = clamp(Math.floor((py - top) / rowH), 0, MIDI_HIGH - MIDI_LOW)
        const midi = MIDI_HIGH - row
        const cellX = left + step * colW
        const cellY = top + row * rowH
        ctx.fillStyle = 'rgba(230,30,110,0.10)'
        ctx.fillRect(cellX, cellY, colW - 1, Math.max(1.5, rowH - 1))
        ctx.strokeStyle = 'rgba(230,30,110,0.7)'
        ctx.lineWidth = 1
        ctx.strokeRect(cellX + 0.5, cellY + 0.5, colW - 2, Math.max(1, rowH - 2))
        drawTinyText(
          ctx,
          `${midiName(midi)} / BAR ${String(Math.floor(step / STEPS_PER_BAR) + 1).padStart(2, '0')}.${(step % STEPS_PER_BAR) + 1}`,
          left + 2,
          bottom + 6,
          PALETTE.neon,
        )
      }
    }

    // Playhead.
    const playX = left + ((info.step8 / ROLL_STEPS) % 1) * gridW
    const glow = ctx.createLinearGradient(playX - 14, 0, playX, 0)
    glow.addColorStop(0, 'rgba(230,30,110,0)')
    glow.addColorStop(1, 'rgba(230,30,110,0.12)')
    ctx.fillStyle = glow
    ctx.fillRect(playX - 14, top, 14, gridH)
    ctx.strokeStyle = PALETTE.ink
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(playX + 0.5, top)
    ctx.lineTo(playX + 0.5, bottom)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(playX - 3.5, top)
    ctx.lineTo(playX + 3.5, top)
    ctx.lineTo(playX, top + 5)
    ctx.closePath()
    ctx.fillStyle = PALETTE.ink
    ctx.fill()

    // Footer readout.
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(0, bottom + 0.5)
    ctx.lineTo(width, bottom + 0.5)
    ctx.stroke()
    if (hoverMarkerRef.current < 0) {
      drawTinyText(
        ctx,
        `GRID 1/8 · ${ROLL_STEPS} STEPS · ${notesRef.current.length} NOTES`,
        6,
        bottom + 7,
        PALETTE.muted,
      )
    }
    drawTinyText(
      ctx,
      `BAR ${String(Math.floor(info.beats / 4) % 8 + 1).padStart(2, '0')}.${Math.floor(info.beatInBar) + 1} · ${info.bpm.toFixed(1)} BPM · ${activeDeck} ACTIVE`,
      width - 6,
      bottom + 7,
      PALETTE.muted,
      'right',
    )

    // Marker count label over ruler.
    if (edits > 0) {
      drawTinyText(ctx, `EDIT Δ${edits}`, right, 8.5, PALETTE.neon, 'right')
    }

    if (liveNotes && liveNotes.length) {
      drawLivePitch(
        ctx,
        width,
        height,
        liveNotes,
        engine.getDeckTime(engine.getBeatInfo().activeDeck),
      )
    }
  })

  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    pointerRef.current = { x, y, inside: true }
    if (party) {
      event.currentTarget.style.cursor = 'default'
      return
    }
    if (timeline && aiGeomRef.current) {
      const note = findTimelineNoteAt(x, y, aiGeomRef.current, timeline)
      hoverMarkerRef.current = -1
      event.currentTarget.style.cursor = note ? 'pointer' : 'crosshair'
      return
    }
    const geometry = geomRef.current
    if (!geometry) return
    if (y >= geometry.top && y <= geometry.bottom) {
      const marker = markersRef.current.findIndex(
        (item) =>
          Math.abs(x - item.x) < Math.max(8, (geometry.colW || 10) * 0.7) &&
          y >= geometry.top - 3,
      )
      hoverMarkerRef.current = marker
    } else {
      const marker = markersRef.current.findIndex(
        (item) =>
          x >= item.tag.x &&
          x <= item.tag.x + item.tag.w &&
          y >= item.tag.y &&
          y <= item.tag.y + item.tag.h,
      )
      hoverMarkerRef.current = marker
    }
    event.currentTarget.style.cursor = hoverMarkerRef.current >= 0 ? 'pointer' : 'crosshair'
  }

  function handlePointerLeave() {
    pointerRef.current = { x: -1, y: -1, inside: false }
    hoverMarkerRef.current = -1
  }

  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (party) return
    if (timeline) {
      const geometry = aiGeomRef.current
      if (!geometry) return
      const note = findTimelineNoteAt(x, y, geometry, timeline)
      if (note) engine.previewNote(note.pitch, 0.12)
      return
    }
    const marker =
      markersRef.current.find(
        (item) =>
          (x >= item.tag.x - 2 &&
            x <= item.tag.x + item.tag.w + 2 &&
            y >= item.tag.y - 2 &&
            y <= item.tag.y + item.tag.h + 4) ||
          (Math.abs(x - item.x) <= 6 && y >= PAD_TOP - 4 && y <= rect.height),
      ) ?? null
    if (marker) {
      engine.fadeTo(marker.target, 6500)
      return
    }
    const geometry = geomRef.current
    if (!geometry) return
    if (x < geometry.left || x > geometry.right || y < geometry.top || y > geometry.bottom) {
      return
    }
    const step = clamp(Math.floor((x - geometry.left) / geometry.colW), 0, ROLL_STEPS - 1)
    const row = clamp(
      Math.floor((y - geometry.top) / geometry.rowH),
      0,
      MIDI_HIGH - MIDI_LOW,
    )
    const midi = MIDI_HIGH - row
    const existing = notesRef.current.findIndex(
      (note) => note.step === step && note.midi === midi,
    )
    if (existing >= 0) {
      notesRef.current.splice(existing, 1)
    } else {
      const activeDeck: DeckId = engine.getMix() >= 0.5 ? 'B' : 'A'
      notesRef.current.push({
        id: `edit-${step}-${midi}-${Date.now()}`,
        step,
        len: 1,
        midi,
        deck: activeDeck,
        velocity: 0.8,
        role: 'edit',
      })
      engine.previewNote(midi, 0.12)
    }
    setEdits((value) => value + 1)
  }

  return (
    <Panel
      index="04"
      title="PIANO ROLL"
      sub={
        timeline
          ? '/ RENDER · REAL MIDI / C2—C6'
          : party
            ? '/ PARTY · LIVE FFT PITCH / C2—C6'
            : '/ A · B TRANSITION / C2—C6 / 8 BAR'
      }
      className="piano-panel"
      aside={
        timeline ? (
          <>
            <span className="flex items-center gap-1">
              <LegendDot tone="ink" />A
            </span>
            <span className="flex items-center gap-1">
              <LegendDot tone="neon" />B
            </span>
            <span className="border border-neon px-1 py-[1px] text-[6px] font-semibold tracking-[0.1em] text-neon">
              RENDER
            </span>
          </>
        ) : party ? (
          <>
            <span className="flex items-center gap-1 text-neon">
              <span className="live-dot is-live" /> LIVE
            </span>
            <span className="text-[6px] tracking-[0.08em] text-muted">
              {liveNotes?.length ?? 0} PITCH EVENTS
            </span>
          </>
        ) : (
          <>
            <span className="hidden items-center gap-1 xl:flex">
              <LegendDot tone="ink" />A
            </span>
            <span className="hidden items-center gap-1 xl:flex">
              <LegendDot tone="neon" />B
            </span>
            <span className="hidden text-[6px] text-muted 2xl:inline">GRID 1/8</span>
            {edits > 0 && <span className="text-[6px] text-neon">Δ{edits}</span>}
            <button
              type="button"
              className="chrome-btn"
              onClick={resetPattern}
              title="Reset piano roll pattern"
            >
              <ResetIcon size={9} />
              RESET
            </button>
          </>
        )
      }
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full cursor-crosshair"
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
        aria-label={
          timeline
            ? 'Render piano roll with transcribed MIDI'
            : party
              ? 'Party DJ piano roll with realtime FFT pitch notes'
              : 'Interactive piano roll with deck A and B patterns'
        }
      />
    </Panel>
  )
}
