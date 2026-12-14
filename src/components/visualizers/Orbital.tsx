import { useRef } from 'react'
import type { AudioEngine } from '../../audio/engine'
import { useCanvas } from '../../hooks/useCanvas'
import {
  analyzeTime,
  bandEnergy,
  clamp,
  drawTinyText,
  formatDb,
  PALETTE,
  smoothValue,
} from '../../lib/audioViz'
import { Panel } from '../ui/Panel'
import { visualModeDef, type VisualMode } from '../../lib/visualModes'
import { VisualModePicker } from './VisualModePicker'

interface OrbitDef {
  scale: number
  squash: number
  rotation: number
  speed: number
  color: string
  dash?: number[]
  width: number
}

const ORBITS: OrbitDef[] = [
  { scale: 0.92, squash: 0.34, rotation: 0.28, speed: 0.035, color: PALETTE.neon, width: 0.8 },
  { scale: 1.24, squash: 0.27, rotation: -0.42, speed: -0.026, color: PALETTE.blush, width: 0.7 },
  {
    scale: 1.57,
    squash: 0.39,
    rotation: 0.94,
    speed: 0.019,
    color: '#C2185B',
    width: 0.8,
    dash: [3, 4],
  },
  {
    scale: 1.95,
    squash: 0.24,
    rotation: -0.74,
    speed: -0.013,
    color: 'rgba(230,30,110,0.8)',
    width: 0.65,
  },
  {
    scale: 2.3,
    squash: 0.46,
    rotation: 0.16,
    speed: 0.009,
    color: 'rgba(244,143,177,0.7)',
    width: 0.65,
    dash: [1, 5],
  },
]

function drawLidar(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  freq: Uint8Array,
  bass: number,
  high: number,
  bpm: number,
) {
  ctx.fillStyle = '#0C0C0B'
  ctx.fillRect(0, 0, width, height)
  const cx = width / 2
  const cy = height * 0.5
  const unit = Math.min(width * 0.43, height * 0.4)
  const frameLeft = 18
  const frameRight = width - 18
  const frameTop = 26
  const frameBottom = height - 20

  ctx.strokeStyle = 'rgba(244,143,177,0.09)'
  ctx.lineWidth = 1
  for (let i = 1; i <= 5; i++) {
    ctx.beginPath()
    ctx.ellipse(cx, cy + unit * 0.18, unit * (0.35 + i * 0.24), unit * (0.12 + i * 0.075), 0, 0, Math.PI * 2)
    ctx.stroke()
  }
  for (let i = 0; i < 24; i++) {
    const angle = (Math.PI / 12) * i
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(angle) * unit * 0.2, cy + unit * 0.18 + Math.sin(angle) * unit * 0.07)
    ctx.lineTo(cx + Math.cos(angle) * unit * 1.42, cy + unit * 0.18 + Math.sin(angle) * unit * 0.46)
    ctx.strokeStyle = 'rgba(244,143,177,0.055)'
    ctx.stroke()
  }

  const sweep = (time * 0.6) % (Math.PI * 2)
  const count = 640
  const rotateY = time * 0.2
  const tilt = -0.36
  const cosY = Math.cos(rotateY)
  const sinY = Math.sin(rotateY)
  const cosX = Math.cos(tilt)
  const sinX = Math.sin(tilt)
  const focal = unit * 2.7
  for (let i = 0; i < count; i++) {
    const golden = i * 2.3999632297
    const yNorm = 1 - (2 * (i + 0.5)) / count
    const ring = Math.sqrt(Math.max(0, 1 - yNorm * yNorm))
    const band = Math.floor(((i * 0.61803398875) % 1) * freq.length * 0.72)
    const energy = freq[band] / 255
    const radius = unit * (0.66 + energy * 0.72 + bass * 0.16)
    const x0 = Math.cos(golden + time * 0.11) * ring * radius
    const y0 = yNorm * radius * 0.62
    const z0 = Math.sin(golden + time * 0.11) * ring * radius
    let x = x0 * cosY - z0 * sinY
    let z = x0 * sinY + z0 * cosY
    const y1 = y0 * cosX - z * sinX
    z = y0 * sinX + z * cosX
    const perspective = focal / (focal + z + unit * 1.1)
    const px = cx + x * perspective
    const py = cy + y1 * perspective + unit * 0.1
    if (px < frameLeft || px > frameRight || py < frameTop || py > frameBottom) continue
    const angle = Math.atan2(y1, x)
    let delta = Math.abs(((angle - sweep + Math.PI * 3) % (Math.PI * 2)) - Math.PI)
    delta = Math.min(delta, 0.7)
    const flare = Math.max(0, 1 - delta / 0.7)
    const depth = clamp(0.32 + perspective * 0.8, 0.2, 1.25)
    const size = 0.55 + energy * 1.5 + flare * 1.1
    ctx.globalAlpha = clamp(depth * (0.32 + energy * 0.85 + flare * 0.5), 0.12, 1)
    ctx.fillStyle = flare > 0.55 ? '#FFFFFF' : energy > 0.58 ? PALETTE.blush : PALETTE.neon
    ctx.beginPath()
    ctx.arc(px, py, size, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1

  ctx.strokeStyle = 'rgba(230,30,110,0.65)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(cx, cy + unit * 0.18)
  ctx.lineTo(cx + Math.cos(sweep) * unit * 1.5, cy + unit * 0.18 + Math.sin(sweep) * unit * 0.52)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(244,143,177,0.18)'
  ctx.beginPath()
  ctx.arc(cx, cy + unit * 0.18, unit * 0.63 + high * unit * 0.2, 0, Math.PI * 2)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(244,143,177,0.16)'
  ctx.strokeRect(frameLeft + 0.5, frameTop + 0.5, frameRight - frameLeft, frameBottom - frameTop)
  drawTinyText(ctx, 'LIDAR / CYBER GRID — 3D SPECTRAL CLOUD', frameLeft + 5, 11, '#8A857C')
  drawTinyText(ctx, `${bpm.toFixed(1)} BPM / ${count} PTS`, frameRight - 5, 11, PALETTE.blush, 'right')
  drawTinyText(ctx, `AZ ${Math.round((time * 11) % 360).toString().padStart(3, '0')}° / SUB ${Math.round(bass * 100)}%`, frameLeft + 5, frameBottom + 10, '#6F6A61')
  drawTinyText(ctx, `RANGE ${(unit / 10).toFixed(1)}m / LOCK`, frameRight - 5, frameBottom + 10, '#6F6A61', 'right')
}

function drawCrt(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  timeData: Uint8Array,
  bass: number,
  high: number,
  bpm: number,
) {
  ctx.fillStyle = '#0A0A09'
  ctx.fillRect(0, 0, width, height)
  const left = 26
  const right = width - 26
  const top = 34
  const bottom = height - 28
  const mid = (top + bottom) * 0.5
  const kick = clamp(bass * 2.4)
  const jitter = Math.sin(time * 77) * kick * 5

  ctx.strokeStyle = 'rgba(120,255,180,0.055)'
  for (let y = top; y <= bottom; y += 4) {
    ctx.beginPath()
    ctx.moveTo(left, y + 0.5)
    ctx.lineTo(right, y + 0.5)
    ctx.stroke()
  }
  ctx.strokeStyle = 'rgba(120,255,180,0.12)'
  for (let x = left; x <= right; x += 48) {
    ctx.beginPath()
    ctx.moveTo(x + 0.5, top)
    ctx.lineTo(x + 0.5, bottom)
    ctx.stroke()
  }

  const drawTrace = (color: string, offset: number, lineWidth: number, alpha: number) => {
    ctx.strokeStyle = color
    ctx.lineWidth = lineWidth
    ctx.globalAlpha = alpha
    ctx.beginPath()
    const step = Math.max(1, Math.floor(timeData.length / (right - left)))
    for (let i = 0, x = left; x <= right; i += step, x += 1.1) {
      const value = (timeData[i] - 128) / 128
      const y = mid + value * (bottom - top) * 0.38 + offset + jitter
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  drawTrace('#FF2D6F', -1.8, 1.1, 0.7)
  drawTrace('#25E0B0', 1.8, 0.9, 0.55)
  drawTrace('#F4F3F0', 0, 0.65, 0.42)

  // Glitch blocks synced to the kick.
  if (kick > 0.18) {
    for (let i = 0; i < 7; i++) {
      const y = top + ((i * 97 + Math.floor(time * 13)) % (bottom - top))
      const x = left + ((i * 173 + Math.floor(time * 31)) % (right - left - 30))
      const w = 18 + ((i * 31) % 70)
      ctx.globalAlpha = 0.07 + kick * 0.2
      ctx.fillStyle = i % 2 ? '#25E0B0' : '#FF2D6F'
      ctx.fillRect(x, y, w, 1.5)
    }
  }
  ctx.globalAlpha = 1

  // Scanlines + vignette.
  ctx.fillStyle = 'rgba(0,0,0,0.24)'
  for (let y = top; y < bottom; y += 3) ctx.fillRect(left, y, right - left, 1)
  const vignette = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(width, height) * 0.1,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.68,
  )
  vignette.addColorStop(0, 'rgba(0,0,0,0)')
  vignette.addColorStop(1, 'rgba(0,0,0,0.62)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, width, height)

  ctx.strokeStyle = 'rgba(244,143,177,0.35)'
  ctx.lineWidth = 1
  ctx.strokeRect(left + 0.5, top + 0.5, right - left, bottom - top)
  drawTinyText(ctx, 'CRT / RGB SHIFT — KICK TRIGGERED', left + 5, 12, '#7FBF9E')
  drawTinyText(ctx, `CHROMA ${Math.round(kick * 100).toString().padStart(2, '0')}% / ${bpm.toFixed(1)} BPM`, right - 5, 12, '#FF2D6F', 'right')
  drawTinyText(ctx, `SYNC ${(time * 100).toFixed(1)} / HF ${Math.round(high * 100)}%`, left + 5, bottom + 11, '#6F6A61')
  drawTinyText(ctx, 'NTSC / 60 Hz / TRACE LOCK', right - 5, bottom + 11, '#6F6A61', 'right')
}

function drawMinimal(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  timeData: Uint8Array,
  bass: number,
  bpm: number,
) {
  ctx.fillStyle = PALETTE.panel
  ctx.fillRect(0, 0, width, height)
  const left = width * 0.1
  const right = width * 0.9
  const mid = height * 0.5
  const amp = Math.min(height * 0.22, 90) * (0.55 + bass * 0.85)

  ctx.strokeStyle = 'rgba(26,26,26,0.08)'
  ctx.lineWidth = 1
  for (let i = 0; i < 9; i++) {
    const x = left + ((right - left) / 8) * i
    ctx.beginPath()
    ctx.moveTo(x + 0.5, height * 0.16)
    ctx.lineTo(x + 0.5, height * 0.84)
    ctx.stroke()
  }
  ctx.strokeStyle = 'rgba(26,26,26,0.2)'
  ctx.beginPath()
  ctx.moveTo(left, mid + 0.5)
  ctx.lineTo(right, mid + 0.5)
  ctx.stroke()

  ctx.beginPath()
  const step = Math.max(1, Math.floor(timeData.length / (right - left)))
  let first = true
  for (let i = 0, x = left; x <= right; i += step, x += 1.2) {
    const value = (timeData[i] - 128) / 128
    const y = mid + value * amp
    if (first) {
      ctx.moveTo(x, y)
      first = false
    } else {
      ctx.lineTo(x, y)
    }
  }
  ctx.strokeStyle = PALETTE.neon
  ctx.lineWidth = 1.1
  ctx.stroke()

  ctx.beginPath()
  first = true
  for (let i = 0, x = left; x <= right; i += step * 3, x += 3.6) {
    const value = (timeData[i] - 128) / 128
    const y = mid + value * amp
    const px = Math.round(x / 8) * 8
    if (first) {
      ctx.moveTo(px, y)
      first = false
    } else {
      ctx.lineTo(px, y)
    }
  }
  ctx.strokeStyle = 'rgba(26,26,26,0.28)'
  ctx.lineWidth = 0.8
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(left + 5, mid, 2, 0, Math.PI * 2)
  ctx.fillStyle = PALETTE.neon
  ctx.fill()

  drawTinyText(ctx, 'MINIMAL / SIGNAL FIELD', left, height * 0.14, PALETTE.muted)
  drawTinyText(ctx, `${bpm.toFixed(1)} BPM`, right, height * 0.14, PALETTE.ink, 'right')
  drawTinyText(ctx, `AMP ${Math.round(amp).toString().padStart(3, '0')}`, left, height * 0.88, PALETTE.muted)
  drawTinyText(ctx, `T ${time.toFixed(1)} SEC`, right, height * 0.88, PALETTE.muted, 'right')
}

export function Orbital({
  engine,
  mode,
  onModeChange,
  zen = false,
}: {
  engine: AudioEngine
  mode: VisualMode
  onModeChange: (mode: VisualMode) => void
  zen?: boolean
}) {
  const freqRef = useRef<Uint8Array | null>(null)
  const timeRef = useRef<Uint8Array | null>(null)
  const bassRef = useRef(0)
  const highRef = useRef(0)

  const canvasRef = useCanvas((ctx, width, height, time) => {
    const analyser = engine.getAnalyser()
    if (!freqRef.current || freqRef.current.length !== analyser.frequencyBinCount) {
      freqRef.current = new Uint8Array(analyser.frequencyBinCount)
      timeRef.current = new Uint8Array(analyser.fftSize)
    }
    analyser.getByteFrequencyData(freqRef.current!)
    analyser.getByteTimeDomainData(timeRef.current!)
    const sampleRate = engine.getSnapshot().sampleRate
    const bass = bandEnergy(freqRef.current!, sampleRate, 30, 120)
    const highs = bandEnergy(freqRef.current!, sampleRate, 4200, 13000)
    bassRef.current = smoothValue(bassRef.current, bass, 0.28, 0.06)
    highRef.current = smoothValue(highRef.current, highs, 0.25, 0.05)
    const level = analyzeTime(timeRef.current!).rms
    const pulse = bassRef.current
    const beat = engine.getBeatInfo()

    if (mode === 2) {
      drawLidar(ctx, width, height, time, freqRef.current!, pulse, highRef.current, beat.bpm)
      return
    }
    if (mode === 3) {
      drawCrt(ctx, width, height, time, timeRef.current!, pulse, highRef.current, beat.bpm)
      return
    }
    if (mode === 4) {
      drawMinimal(ctx, width, height, time, timeRef.current!, pulse, beat.bpm)
      return
    }

    const cx = width / 2
    const cy = height * 0.495
    const unit = Math.min(width * 0.49, height * 0.48)
    const coreR = Math.max(20, Math.min(width, height) * 0.105) + pulse * 9

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    // Faint radial plotting grid.
    ctx.strokeStyle = 'rgba(26,26,26,0.07)'
    ctx.lineWidth = 1
    for (let i = 1; i <= 4; i++) {
      ctx.beginPath()
      ctx.arc(cx, cy, (unit / 4.4) * i, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(26,26,26,0.045)'
    for (let i = 0; i < 24; i++) {
      const angle = (Math.PI / 12) * i
      const inner = (unit / 4.4) * 0.55
      const outer = unit / 4.4
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner)
      ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer)
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(26,26,26,0.08)'
    ctx.setLineDash([2, 5])
    ctx.beginPath()
    ctx.moveTo(cx - unit, cy)
    ctx.lineTo(cx + unit, cy)
    ctx.moveTo(cx, cy - unit * 0.78)
    ctx.lineTo(cx, cy + unit * 0.78)
    ctx.stroke()
    ctx.setLineDash([])

    // Frame ticks.
    const frameLeft = 18
    const frameRight = width - 18
    const frameTop = 28
    const frameBottom = height - 22
    ctx.strokeStyle = 'rgba(26,26,26,0.14)'
    for (let x = frameLeft; x <= frameRight; x += 24) {
      const major = (x - frameLeft) % 96 === 0
      ctx.beginPath()
      ctx.moveTo(x + 0.5, frameTop)
      ctx.lineTo(x + 0.5, frameTop - (major ? 4 : 2))
      ctx.moveTo(x + 0.5, frameBottom)
      ctx.lineTo(x + 0.5, frameBottom + (major ? 4 : 2))
      ctx.stroke()
    }
    for (let y = frameTop; y <= frameBottom; y += 24) {
      const major = (y - frameTop) % 96 === 0
      ctx.beginPath()
      ctx.moveTo(frameLeft, y + 0.5)
      ctx.lineTo(frameLeft - (major ? 4 : 2), y + 0.5)
      ctx.moveTo(frameRight, y + 0.5)
      ctx.lineTo(frameRight + (major ? 4 : 2), y + 0.5)
      ctx.stroke()
    }

    drawTinyText(ctx, 'ORBITAL FIELD / GENERATIVE MODEL', frameLeft, 10, PALETTE.muted)
    drawTinyText(
      ctx,
      `GRAVITY ${(0.5 + pulse * 0.8).toFixed(2)}`,
      frameRight,
      10,
      PALETTE.ink,
      'right',
    )

    // Sub pulse rings.
    const beatPulse = (beat.phase + 0.1) % 1
    ctx.beginPath()
    ctx.arc(cx, cy, coreR + 14 + beatPulse * (unit * 0.8), 0, Math.PI * 2)
    ctx.strokeStyle = `rgba(230,30,110,${(1 - beatPulse) * pulse * 0.42})`
    ctx.lineWidth = 1
    ctx.stroke()

    // Orbits behind the sphere.
    const base = unit * 0.44
    ORBITS.forEach((orbit, index) => {
      const rotation = orbit.rotation + time * orbit.speed
      const rx = base * orbit.scale * (1 + pulse * 0.035 * Math.sin(time * 0.9 + index))
      const ry = rx * orbit.squash
      const wobble = pulse * (2.5 + index * 1.4)
      ctx.beginPath()
      for (let step = 0; step <= 170; step++) {
        const angle = (step / 170) * Math.PI * 2
        const localX = (rx + Math.sin(angle * 3 + time * 0.7 + index) * wobble) * Math.cos(angle)
        const localY =
          (ry + Math.sin(angle * 4 - time * 0.6 + index) * wobble * 0.7) * Math.sin(angle)
        const x = cx + localX * Math.cos(rotation) - localY * Math.sin(rotation)
        const y = cy + localX * Math.sin(rotation) + localY * Math.cos(rotation)
        if (step === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
      ctx.strokeStyle = orbit.color
      ctx.globalAlpha = 0.72
      ctx.lineWidth = orbit.width
      if (orbit.dash) ctx.setLineDash(orbit.dash)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1

      // Orbiting probes.
      const probes = index === 0 ? 2 : 1
      for (let probe = 0; probe < probes; probe++) {
        const angle = time * (0.22 + index * 0.055) * (probe ? -1 : 1) + index * 1.3 + probe * Math.PI
        const localX = rx * Math.cos(angle)
        const localY = ry * Math.sin(angle)
        const x = cx + localX * Math.cos(rotation) - localY * Math.sin(rotation)
        const y = cy + localX * Math.sin(rotation) + localY * Math.cos(rotation)
        const size = 1.8 + highRef.current * 3.2 + (probe === 0 ? 0.8 : 0)
        ctx.beginPath()
        ctx.arc(x, y, size + 3, 0, Math.PI * 2)
        ctx.strokeStyle = orbit.color
        ctx.globalAlpha = 0.35
        ctx.lineWidth = 0.7
        ctx.stroke()
        ctx.globalAlpha = 1
        ctx.beginPath()
        ctx.arc(x, y, size, 0, Math.PI * 2)
        ctx.fillStyle = index % 2 === 0 ? PALETTE.neon : PALETTE.blush
        ctx.fill()
        if (index < 3) {
          drawTinyText(ctx, `0${index + 1}`, x + 7, y - 3, PALETTE.muted)
        }
      }
    })

    // The black sphere.
    const sphereGradient = ctx.createRadialGradient(
      cx - coreR * 0.32,
      cy - coreR * 0.4,
      coreR * 0.1,
      cx,
      cy,
      coreR * 1.15,
    )
    sphereGradient.addColorStop(0, '#4C4A47')
    sphereGradient.addColorStop(0.25, '#2A2927')
    sphereGradient.addColorStop(0.62, '#131312')
    sphereGradient.addColorStop(1, '#050505')
    ctx.beginPath()
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2)
    ctx.fillStyle = sphereGradient
    ctx.fill()
    ctx.strokeStyle = 'rgba(26,26,26,0.9)'
    ctx.lineWidth = 0.8
    ctx.stroke()

    // Rim light and highlight.
    ctx.beginPath()
    ctx.arc(cx, cy, coreR - 1, Math.PI * 0.16, Math.PI * 0.84)
    ctx.strokeStyle = `rgba(230,30,110,${0.4 + pulse * 0.5})`
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.beginPath()
    ctx.ellipse(
      cx - coreR * 0.32,
      cy - coreR * 0.38,
      coreR * 0.2,
      coreR * 0.11,
      -0.6,
      0,
      Math.PI * 2,
    )
    ctx.fillStyle = 'rgba(255,255,255,0.2)'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx + coreR * 0.14, cy + coreR * 0.34, 1.6, 0, Math.PI * 2)
    ctx.fillStyle = PALETTE.blush
    ctx.fill()

    // Foreground orbit arcs for depth.
    ORBITS.forEach((orbit, index) => {
      const rotation = orbit.rotation + time * orbit.speed
      const rx = base * orbit.scale * (1 + pulse * 0.035 * Math.sin(time * 0.9 + index))
      const ry = rx * orbit.squash
      ctx.beginPath()
      for (let step = 0; step <= 70; step++) {
        const angle = Math.PI + (step / 70) * Math.PI
        const localX = rx * Math.cos(angle)
        const localY = ry * Math.sin(angle)
        const x = cx + localX * Math.cos(rotation) - localY * Math.sin(rotation)
        const y = cy + localX * Math.sin(rotation) + localY * Math.cos(rotation)
        if (step === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.strokeStyle = orbit.color
      ctx.globalAlpha = 0.9
      ctx.lineWidth = orbit.width + 0.15
      ctx.stroke()
      ctx.globalAlpha = 1
    })

    // Concentric reaction arc around the core.
    ctx.beginPath()
    ctx.arc(cx, cy, coreR + 7 + pulse * 4, -Math.PI * 0.35, Math.PI * 0.45)
    ctx.strokeStyle = 'rgba(26,26,26,0.35)'
    ctx.lineWidth = 0.7
    ctx.setLineDash([1, 3])
    ctx.stroke()
    ctx.setLineDash([])

    // Corner labels.
    drawTinyText(
      ctx,
      `BODIES ${String(ORBITS.length).padStart(2, '0')} / SUB ${Math.round(pulse * 100)}%`,
      frameLeft,
      frameBottom + 10,
      PALETTE.muted,
    )
    drawTinyText(
      ctx,
      `${formatDb(level)} dB · ${beat.bpm.toFixed(1)} BPM`,
      frameRight,
      frameBottom + 10,
      PALETTE.muted,
      'right',
    )
    drawTinyText(
      ctx,
      `AZ ${String(Math.round((time * 2.2) % 360)).padStart(3, '0')} / EL ${String(
        Math.round(clamp(bassRef.current, 0, 1) * 90),
      ).padStart(2, '0')}`,
      frameRight,
      frameTop - 8,
      PALETTE.muted,
      'right',
    )
  })

  return (
    <Panel
      index="06"
      title={visualModeDef(mode).label}
      sub={`/ MODE 0${mode}`}
      aside={
        <>
          <span className="hidden 2xl:inline">{visualModeDef(mode).hint}</span>
          <VisualModePicker value={mode} onChange={onModeChange} compact />
          <span className="live-dot is-live" />
        </>
      }
      className={zen ? 'zen-panel' : undefined}
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full"
        aria-label="Generative orbital visualizer reacting to bass"
      />
    </Panel>
  )
}
