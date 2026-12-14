import { useRef } from 'react'
import type { AudioEngine } from '../../audio/engine'
import { useCanvas } from '../../hooks/useCanvas'
import {
  bandEnergy,
  clamp,
  drawTinyText,
  formatHz,
  PALETTE,
  smoothValue,
} from '../../lib/audioViz'
import type { VisualMode } from '../../lib/visualModes'

const COLS = 26
const ROWS = 11

function drawMatrixLidar(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  energies: number[],
  maxEnergy: number,
) {
  ctx.fillStyle = '#0C0C0B'
  ctx.fillRect(0, 0, width, height)
  const padLeft = 16
  const padRight = 12
  const padTop = 24
  const padBottom = 18
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom
  const cx = padLeft + plotW / 2
  const cy = padTop + plotH * 0.54
  const radius = Math.min(plotW * 0.42, plotH * 0.46)
  const sweep = (time * 0.72) % (Math.PI * 2)

  ctx.strokeStyle = 'rgba(244,143,177,0.11)'
  ctx.lineWidth = 1
  for (let i = 1; i <= 4; i++) {
    ctx.beginPath()
    ctx.arc(cx, cy, (radius / 4) * i, 0, Math.PI * 2)
    ctx.stroke()
  }
  for (let i = 0; i < 12; i++) {
    const angle = (Math.PI / 6) * i
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(angle) * radius * 0.12, cy + Math.sin(angle) * radius * 0.12)
    ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius)
    ctx.stroke()
  }

  ctx.strokeStyle = 'rgba(230,30,110,0.72)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(cx, cy)
  ctx.lineTo(cx + Math.cos(sweep) * radius, cy + Math.sin(sweep) * radius)
  ctx.stroke()

  energies.forEach((energy, index) => {
    const angle = (Math.PI * 2 * index) / energies.length - Math.PI / 2
    const normalized = maxEnergy > 0 ? energy / maxEnergy : 0
    const distance = radius * (0.18 + normalized * 0.88)
    const x = cx + Math.cos(angle) * distance
    const y = cy + Math.sin(angle) * distance
    let delta = Math.abs(((angle - sweep + Math.PI * 3) % (Math.PI * 2)) - Math.PI)
    delta = Math.min(delta, 0.55)
    const flare = Math.max(0, 1 - delta / 0.55)
    ctx.globalAlpha = clamp(0.28 + normalized * 0.8 + flare * 0.25, 0.15, 1)
    ctx.fillStyle = flare > 0.5 ? '#FFFFFF' : index % 5 === 0 ? PALETTE.blush : PALETTE.neon
    ctx.beginPath()
    ctx.arc(x, y, 1.2 + normalized * 2.2 + flare * 0.8, 0, Math.PI * 2)
    ctx.fill()
    if (index % 4 === 0) {
      ctx.globalAlpha = 0.35
      ctx.strokeStyle = PALETTE.blush
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(angle) * radius * 0.05, cy + Math.sin(angle) * radius * 0.05)
      ctx.lineTo(x, y)
      ctx.stroke()
    }
  })
  ctx.globalAlpha = 1

  ctx.strokeStyle = 'rgba(244,143,177,0.18)'
  ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW, plotH)
  drawTinyText(ctx, 'LIDAR / POLAR SPECTRUM', padLeft + 4, 10, '#8A857C')
  drawTinyText(ctx, `SWEEP ${Math.round((sweep / (Math.PI * 2)) * 360).toString().padStart(3, '0')}°`, width - padRight, 10, PALETTE.blush, 'right')
  drawTinyText(ctx, 'RANGE / 26 BANDS', padLeft + 4, height - 8, '#6F6A61')
  drawTinyText(ctx, `${Math.round(maxEnergy * 100)}% PEAK`, width - padRight, height - 8, '#6F6A61', 'right')
}

function drawMatrixCrt(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  energies: number[],
  maxEnergy: number,
) {
  ctx.fillStyle = '#0A0A09'
  ctx.fillRect(0, 0, width, height)
  const padLeft = 18
  const padRight = 12
  const padTop = 24
  const padBottom = 18
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom
  const cellW = plotW / COLS
  const peak = maxEnergy
  const jitter = Math.sin(time * 73) * (peak > 0.45 ? 2 : 0)

  ctx.strokeStyle = 'rgba(120,255,180,0.07)'
  for (let row = 0; row <= 8; row++) {
    const y = padTop + (plotH / 8) * row
    ctx.beginPath()
    ctx.moveTo(padLeft, y + 0.5)
    ctx.lineTo(width - padRight, y + 0.5)
    ctx.stroke()
  }

  energies.forEach((energy, index) => {
    const h = (0.06 + Math.pow(energy, 0.55) * 1.05) * plotH
    const x = padLeft + (index + 0.5) * cellW
    const w = cellW * 0.52
    const y = padTop + plotH - Math.min(plotH, h)
    ctx.globalAlpha = 0.75
    ctx.fillStyle = '#FF2D6F'
    ctx.fillRect(x - w / 2 - 1.4 + jitter, y, w, Math.min(plotH, h))
    ctx.globalAlpha = 0.48
    ctx.fillStyle = '#25E0B0'
    ctx.fillRect(x - w / 2 + 1.4 - jitter, y, w, Math.min(plotH, h))
    ctx.globalAlpha = 0.72
    ctx.fillStyle = '#F4F3F0'
    ctx.fillRect(x - w / 2, y, w * 0.55, Math.min(plotH, h))
  })
  ctx.globalAlpha = 1

  ctx.fillStyle = 'rgba(0,0,0,0.26)'
  for (let y = padTop; y < padTop + plotH; y += 3) ctx.fillRect(padLeft, y, plotW, 1)
  ctx.strokeStyle = 'rgba(244,143,177,0.3)'
  ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW, plotH)
  drawTinyText(ctx, 'CRT / FFT BURST', padLeft + 4, 10, '#7FBF9E')
  drawTinyText(ctx, `RGB SHIFT / ${Math.round(peak * 100)}%`, width - padRight, 10, '#FF2D6F', 'right')
  drawTinyText(ctx, 'SCAN / 60 Hz', padLeft + 4, height - 8, '#6F6A61')
  drawTinyText(ctx, 'CHROMA LOCK', width - padRight, height - 8, '#6F6A61', 'right')
}

function drawMatrixMinimal(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  energies: number[],
  maxEnergy: number,
) {
  ctx.fillStyle = PALETTE.panel
  ctx.fillRect(0, 0, width, height)
  const padLeft = width * 0.1
  const padRight = width * 0.1
  const plotW = width - padLeft - padRight
  const mid = height * 0.52
  const cell = plotW / COLS

  ctx.strokeStyle = 'rgba(26,26,26,0.14)'
  ctx.beginPath()
  ctx.moveTo(padLeft, mid + 0.5)
  ctx.lineTo(width - padRight, mid + 0.5)
  ctx.stroke()

  energies.forEach((energy, index) => {
    const normalized = maxEnergy > 0 ? energy / maxEnergy : 0
    const x = padLeft + (index + 0.5) * cell
    const size = 1.3 + normalized * 3.2
    ctx.fillStyle = index % 4 === 0 ? PALETTE.neon : 'rgba(26,26,26,0.42)'
    ctx.beginPath()
    ctx.arc(x, mid - normalized * 26, size, 0, Math.PI * 2)
    ctx.fill()
    if (index % 4 === 0) {
      ctx.strokeStyle = 'rgba(230,30,110,0.35)'
      ctx.beginPath()
      ctx.moveTo(x + 0.5, mid - normalized * 26)
      ctx.lineTo(x + 0.5, mid)
      ctx.stroke()
    }
  })

  drawTinyText(ctx, 'MINIMAL / 26 BANDS', padLeft, height * 0.16, PALETTE.muted)
  drawTinyText(ctx, `${Math.round(maxEnergy * 100)}%`, width - padRight, height * 0.16, PALETTE.ink, 'right')
  drawTinyText(ctx, 'SPECTRAL FIELD / REDUCED', padLeft, height * 0.84, PALETTE.muted)
  drawTinyText(ctx, 'NO GRID / SIGNAL', width - padRight, height * 0.84, PALETTE.muted, 'right')
}

export function DotMatrix({ engine, mode }: { engine: AudioEngine; mode: VisualMode }) {
  const freqRef = useRef<Uint8Array | null>(null)
  const smoothRef = useRef<Float32Array>(new Float32Array(COLS))
  const hoverRef = useRef(-1)
  const energiesRef = useRef<number[]>(new Array(COLS).fill(0))

  const canvasRef = useCanvas((ctx, width, height, time) => {
    const analyser = engine.getAnalyser()
    if (!freqRef.current || freqRef.current.length !== analyser.frequencyBinCount) {
      freqRef.current = new Uint8Array(analyser.frequencyBinCount)
    }
    analyser.getByteFrequencyData(freqRef.current)
    const sampleRate = engine.getSnapshot().sampleRate

    const padLeft = 18
    const padRight = 12
    const padTop = 27
    const padBottom = 19
    const plotW = width - padLeft - padRight
    const plotH = height - padTop - padBottom
    const cellW = plotW / COLS
    const cellH = plotH / ROWS
    const dotBase = Math.max(1.6, Math.min(cellW, cellH) * 0.19)

    const energies: number[] = []
    for (let col = 0; col < COLS; col++) {
      const low = 30 * Math.pow(500, col / (COLS - 1))
      const high = 30 * Math.pow(500, (col + 1.2) / (COLS - 1))
      const raw = bandEnergy(freqRef.current!, sampleRate, low, high)
      const previous = smoothRef.current[col]
      const next = smoothValue(previous, raw, 0.42, 0.085)
      smoothRef.current[col] = next
      energies.push(next)
    }
    const maxEnergy = Math.max(0.1, ...energies)
    energiesRef.current = energies

    if (mode === 2) {
      drawMatrixLidar(ctx, width, height, time, energies, maxEnergy)
      return
    }
    if (mode === 3) {
      drawMatrixCrt(ctx, width, height, time, energies, maxEnergy)
      return
    }
    if (mode === 4) {
      drawMatrixMinimal(ctx, width, height, energies, maxEnergy)
      return
    }

    // Ground.
    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    const groundGradient = ctx.createLinearGradient(0, padTop, 0, height)
    groundGradient.addColorStop(0, 'rgba(230,30,110,0)')
    groundGradient.addColorStop(1, 'rgba(230,30,110,0.035)')
    ctx.fillStyle = groundGradient
    ctx.fillRect(padLeft, padTop, plotW, plotH)

    // Technical grid.
    ctx.lineWidth = 1
    for (let row = 0; row <= ROWS; row++) {
      const y = Math.round(padTop + row * cellH) + 0.5
      ctx.strokeStyle = row % ROWS === 0 ? PALETTE.line : 'rgba(26,26,26,0.055)'
      ctx.beginPath()
      ctx.moveTo(padLeft, y)
      ctx.lineTo(width - padRight, y)
      ctx.stroke()
    }
    for (let col = 0; col <= COLS; col++) {
      if (col % 4 !== 0 && col !== COLS) continue
      const x = Math.round(padLeft + col * cellW) + 0.5
      ctx.strokeStyle = 'rgba(26,26,26,0.075)'
      ctx.beginPath()
      ctx.moveTo(x, padTop)
      ctx.lineTo(x, height - padBottom)
      ctx.stroke()
    }

    // Top frequency ruler.
    ctx.strokeStyle = PALETTE.lineStrong
    ctx.beginPath()
    ctx.moveTo(padLeft, padTop - 9)
    ctx.lineTo(width - padRight, padTop - 9)
    ctx.stroke()
    for (let col = 0; col < COLS; col++) {
      const x = padLeft + (col + 0.5) * cellW
      const major = col % 4 === 0
      ctx.strokeStyle = major ? PALETTE.ink : PALETTE.lineStrong
      ctx.beginPath()
      ctx.moveTo(x + 0.5, padTop - 9)
      ctx.lineTo(x + 0.5, padTop - 9 - (major ? 4 : 2))
      ctx.stroke()
      if (major) {
        const hz = 30 * Math.pow(500, col / (COLS - 1))
        drawTinyText(ctx, formatHz(hz), x, 8, PALETTE.muted, 'center')
      }
    }

    drawTinyText(ctx, 'FREQ / HZ', padLeft, 8, PALETTE.ink)

    // Resting dot field.
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const x = padLeft + (col + 0.5) * cellW
        const y = padTop + plotH - (row + 0.5) * cellH
        ctx.beginPath()
        ctx.arc(x, y, 0.85, 0, Math.PI * 2)
        ctx.fillStyle =
          (col + row) % 7 === 0 ? 'rgba(230,30,110,0.22)' : 'rgba(26,26,26,0.16)'
        ctx.fill()
      }
    }

    // Reactive columns.
    for (let col = 0; col < COLS; col++) {
      const energy = energies[col]
      const normalized = energy / maxEnergy
      const heightFraction = clamp(
        (0.14 + 0.96 * Math.pow(energy, 0.48)) * (0.58 + 0.46 * normalized),
      )
      const activeRows = Math.round(heightFraction * ROWS)
      const x = padLeft + (col + 0.5) * cellW
      const isHover = hoverRef.current === col

      for (let row = 0; row < activeRows; row++) {
        const y = padTop + plotH - (row + 0.5) * cellH
        const rowT = row / Math.max(1, ROWS - 1)
        const sizeBoost = 0.85 + energy * 0.9 + (col % 3) * 0.08
        const radius = dotBase * sizeBoost
        const solid = rowT < 0.36
        const withCenter = rowT > 0.72 || (row + col) % 5 === 0
        const accent = rowT > 0.62 ? PALETTE.blush : PALETTE.neon

        if (solid) {
          if (row === 0) {
            ctx.beginPath()
            ctx.arc(x, y, radius * 2.1, 0, Math.PI * 2)
            ctx.fillStyle = 'rgba(230,30,110,0.08)'
            ctx.fill()
          }
          ctx.beginPath()
          ctx.arc(x, y, radius * 1.05, 0, Math.PI * 2)
          ctx.fillStyle =
            row === 0
              ? PALETTE.neon
              : `rgba(230,30,110,${0.7 + rowT * 0.45})`
          ctx.fill()
        } else {
          ctx.beginPath()
          ctx.arc(x, y, radius, 0, Math.PI * 2)
          ctx.strokeStyle =
            rowT > 0.7 ? `rgba(244,143,177,${0.85})` : `rgba(230,30,110,${0.72})`
          ctx.lineWidth = 1
          ctx.stroke()
          if (withCenter) {
            ctx.beginPath()
            ctx.arc(x, y, Math.max(0.7, radius * 0.3), 0, Math.PI * 2)
            ctx.fillStyle = accent
            ctx.fill()
          }
        }

        if (isHover) {
          ctx.beginPath()
          ctx.arc(x, y, radius + 2.4, 0, Math.PI * 2)
          ctx.strokeStyle = 'rgba(26,26,26,0.25)'
          ctx.lineWidth = 0.7
          ctx.stroke()
        }
      }
    }

    // Hover focus column.
    if (hoverRef.current >= 0) {
      const x = padLeft + hoverRef.current * cellW
      ctx.fillStyle = 'rgba(230,30,110,0.045)'
      ctx.fillRect(x, padTop, cellW, plotH)
      ctx.strokeStyle = 'rgba(230,30,110,0.5)'
      ctx.setLineDash([2, 3])
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x + 0.5, padTop)
      ctx.lineTo(x + 0.5, height - padBottom)
      ctx.moveTo(x + cellW - 0.5, padTop)
      ctx.lineTo(x + cellW - 0.5, height - padBottom)
      ctx.stroke()
      ctx.setLineDash([])
    }

    // Foot line + readouts.
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(padLeft, height - padBottom + 0.5)
    ctx.lineTo(width - padRight, height - padBottom + 0.5)
    ctx.stroke()

    const hoverCol = hoverRef.current
    if (hoverCol >= 0) {
      const hz = 30 * Math.pow(500, hoverCol / (COLS - 1))
      const percent = Math.round(energies[hoverCol] * 100)
      drawTinyText(
        ctx,
        `BAND ${String(hoverCol + 1).padStart(2, '0')} / ${formatHz(hz)} HZ / ${percent}%`,
        padLeft,
        height - 9,
        PALETTE.neon,
      )
    } else {
      drawTinyText(ctx, 'DOT MATRIX / REALTIME FFT', padLeft, height - 9, PALETTE.ink)
    }
    drawTinyText(
      ctx,
      energies.every((value) => value < 0.008) ? 'SIGNAL STANDBY' : 'SOLID / HOLLOW / CORE',
      width - padRight,
      height - 9,
      energies.every((value) => value < 0.008) ? PALETTE.muted : PALETTE.muted,
      'right',
    )

    if (energies.every((value) => value < 0.006)) {
      const centerX = padLeft + plotW / 2
      const centerY = padTop + plotH / 2
      ctx.fillStyle = 'rgba(244,243,240,0.74)'
      ctx.fillRect(centerX - 61, centerY - 9, 122, 18)
      ctx.strokeStyle = PALETTE.line
      ctx.strokeRect(centerX - 61.5, centerY - 9.5, 122, 19)
      drawTinyText(ctx, 'AWAITING SIGNAL', centerX, centerY, PALETTE.muted, 'center')
    }
  })

  return (
    <div className="h-full w-full">
      <canvas
        ref={canvasRef}
        className="h-full w-full cursor-crosshair"
        aria-label="Dot matrix frequency visualizer"
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const x = event.clientX - rect.left
          const plotLeft = 18
          const plotWidth = rect.width - 30
          const column = Math.floor(((x - plotLeft) / plotWidth) * COLS)
          hoverRef.current = column >= 0 && column < COLS ? column : -1
        }}
        onPointerLeave={() => {
          hoverRef.current = -1
        }}
      />
    </div>
  )
}
