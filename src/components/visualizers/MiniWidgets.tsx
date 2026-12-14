import { useRef } from 'react'
import type { AudioEngine } from '../../audio/engine'
import { useCanvas } from '../../hooks/useCanvas'
import {
  analyzeTime,
  bandEnergy,
  clamp,
  drawTinyText,
  formatDb,
  formatHz,
  PALETTE,
  smoothValue,
} from '../../lib/audioViz'
import { Panel } from '../ui/Panel'

const TITLE_ASIDE = <span className="live-dot is-live" />

export function MiniWaveform({ engine }: { engine: AudioEngine }) {
  const dataRef = useRef<Uint8Array | null>(null)
  const historyRef = useRef(new Float32Array(100))
  const peakRef = useRef(0)

  const canvasRef = useCanvas((ctx, width, height) => {
    const analyser = engine.getAnalyser()
    if (!dataRef.current || dataRef.current.length !== analyser.fftSize) {
      dataRef.current = new Uint8Array(analyser.fftSize)
    }
    analyser.getByteTimeDomainData(dataRef.current)
    const { peak, rms } = analyzeTime(dataRef.current)
    peakRef.current = smoothValue(peakRef.current, peak, 0.45, 0.06)

    const history = historyRef.current
    history.copyWithin(0, 1)
    history[history.length - 1] = Math.min(1, rms * 2.4)

    const padX = 7
    const topLabel = 12
    const gap = 8
    const curveH = (height - topLabel - gap) * 0.42
    const curveTop = topLabel
    const curveBottom = curveTop + curveH
    const scopeTop = curveBottom + gap
    const scopeBottom = height - 4
    const centerY = (scopeTop + scopeBottom) / 2

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    // Loudness grid.
    ctx.strokeStyle = 'rgba(26,26,26,0.07)'
    ctx.lineWidth = 1
    for (let i = 1; i < 4; i++) {
      const y = Math.round(curveTop + (curveH / 4) * i) + 0.5
      ctx.beginPath()
      ctx.moveTo(padX, y)
      ctx.lineTo(width - padX, y)
      ctx.stroke()
    }
    for (let x = padX; x <= width - padX; x += 18) {
      const xx = Math.round(x) + 0.5
      ctx.beginPath()
      ctx.moveTo(xx, curveTop)
      ctx.lineTo(xx, height - 4)
      ctx.strokeStyle = 'rgba(26,26,26,0.045)'
      ctx.stroke()
    }

    // Loudness curve.
    const usableW = width - padX * 2
    const points = Array.from(history).map((value, index) => ({
      x: padX + (index / (history.length - 1)) * usableW,
      y: curveBottom - clamp(value, 0, 1) * curveH * 0.92,
    }))

    ctx.beginPath()
    ctx.moveTo(points[0].x, curveBottom)
    for (const point of points) ctx.lineTo(point.x, point.y)
    ctx.lineTo(points[points.length - 1].x, curveBottom)
    ctx.closePath()
    const fill = ctx.createLinearGradient(0, curveTop, 0, curveBottom)
    fill.addColorStop(0, 'rgba(217,30,59,0.16)')
    fill.addColorStop(1, 'rgba(217,30,59,0.01)')
    ctx.fillStyle = fill
    ctx.fill()

    ctx.beginPath()
    points.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y)
      else ctx.lineTo(point.x, point.y)
    })
    ctx.strokeStyle = PALETTE.loud
    ctx.lineWidth = 1.1
    ctx.stroke()

    const lastPoint = points[points.length - 1]
    ctx.beginPath()
    ctx.arc(lastPoint.x - 1, lastPoint.y, 1.7, 0, Math.PI * 2)
    ctx.fillStyle = PALETTE.neon
    ctx.fill()

    // Scope pane.
    ctx.strokeStyle = 'rgba(26,26,26,0.13)'
    ctx.beginPath()
    ctx.moveTo(padX, centerY + 0.5)
    ctx.lineTo(width - padX, centerY + 0.5)
    ctx.stroke()

    ctx.beginPath()
    const data = dataRef.current
    const scopeGain = Math.min(6, 0.9 / Math.max(0.035, peak))
    for (let x = 0; x < width - padX * 2; x++) {
      const index = Math.floor((x / (width - padX * 2)) * data.length)
      const value = clamp((data[index] - 128) / 128, -1, 1) * scopeGain
      const y = centerY - value * ((scopeBottom - scopeTop) / 2) * 0.95
      if (x === 0) ctx.moveTo(padX, y)
      else ctx.lineTo(padX + x, y)
    }
    ctx.strokeStyle = PALETTE.ink
    ctx.lineWidth = 0.9
    ctx.stroke()

    drawTinyText(ctx, 'LOUDNESS / RMS', padX, 6, PALETTE.muted)
    drawTinyText(
      ctx,
      `${formatDb(peakRef.current)} dBFS`,
      width - padX,
      6,
      peakRef.current > 0.002 ? PALETTE.neon : PALETTE.muted,
      'right',
    )
    drawTinyText(ctx, 'OSC / L+R', padX, scopeTop + 6, PALETTE.muted, 'left')
    drawTinyText(ctx, '2048 FFT', width - padX, scopeTop + 6, PALETTE.muted, 'right')
  })

  return (
    <Panel index="05.1" title="WAVEFORM" aside={TITLE_ASIDE}>
      <canvas ref={canvasRef} className="h-full w-full" aria-label="Waveform and loudness" />
    </Panel>
  )
}

export function MiniScope({ engine }: { engine: AudioEngine }) {
  const leftRef = useRef<Uint8Array | null>(null)
  const rightRef = useRef<Uint8Array | null>(null)
  const peaksRef = useRef({ left: 0, right: 0 })

  const canvasRef = useCanvas((ctx, width, height) => {
    const stereo = engine.getStereoAnalysers()
    if (!leftRef.current || leftRef.current.length !== stereo.left.fftSize) {
      leftRef.current = new Uint8Array(stereo.left.fftSize)
      rightRef.current = new Uint8Array(stereo.right.fftSize)
    }
    stereo.left.getByteTimeDomainData(leftRef.current!)
    stereo.right.getByteTimeDomainData(rightRef.current!)
    const leftStats = analyzeTime(leftRef.current!)
    const rightStats = analyzeTime(rightRef.current!)
    peaksRef.current.left = smoothValue(peaksRef.current.left, leftStats.peak, 0.5, 0.05)
    peaksRef.current.right = smoothValue(peaksRef.current.right, rightStats.peak, 0.5, 0.05)

    const padX = 8
    const padTop = 12
    const padBottom = 12
    const centerY = padTop + (height - padTop - padBottom) / 2
    const amp = (height - padTop - padBottom) / 2

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    ctx.strokeStyle = 'rgba(26,26,26,0.08)'
    ctx.lineWidth = 1
    for (let i = 1; i < 4; i++) {
      const y = Math.round(padTop + ((height - padTop - padBottom) / 4) * i) + 0.5
      ctx.beginPath()
      ctx.moveTo(padX, y)
      ctx.lineTo(width - padX, y)
      ctx.stroke()
    }
    for (let i = 1; i < 8; i++) {
      const x = Math.round(padX + ((width - padX * 2) / 8) * i) + 0.5
      ctx.strokeStyle = 'rgba(26,26,26,0.05)'
      ctx.beginPath()
      ctx.moveTo(x, padTop)
      ctx.lineTo(x, height - padBottom)
      ctx.stroke()
    }

    ctx.strokeStyle = 'rgba(26,26,26,0.2)'
    ctx.setLineDash([2, 2])
    ctx.beginPath()
    ctx.moveTo(padX, centerY + 0.5)
    ctx.lineTo(width - padX, centerY + 0.5)
    ctx.stroke()
    ctx.setLineDash([])

    const drawTrace = (data: Uint8Array, color: string, offset: number, widthScale: number) => {
      ctx.beginPath()
      const traceW = width - padX * 2
      const scopeGain = Math.min(6, 0.9 / Math.max(0.035, Math.max(leftStats.peak, rightStats.peak)))
      for (let x = 0; x < traceW; x++) {
        const index = Math.floor((x / traceW) * data.length)
        const value = clamp((data[index] - 128) / 128, -1, 1) * scopeGain
        const y = centerY + offset - value * amp * 0.92
        if (x === 0) ctx.moveTo(padX, y)
        else ctx.lineTo(padX + x, y)
      }
      ctx.strokeStyle = color
      ctx.lineWidth = widthScale
      ctx.stroke()
    }

    drawTrace(leftRef.current!, 'rgba(83,80,75,0.78)', -1.1, 0.9)
    drawTrace(rightRef.current!, 'rgba(230,30,110,0.88)', 1.1, 1.05)

    drawTinyText(ctx, 'DUAL TRACE', padX, 5, PALETTE.muted)
    ctx.fillStyle = 'rgba(83,80,75,0.9)'
    ctx.fillRect(width - padX - 46, 3.5, 3, 3)
    drawTinyText(ctx, 'L', width - padX - 40, 5, PALETTE.muted)
    ctx.fillStyle = PALETTE.neon
    ctx.fillRect(width - padX - 21, 3.5, 3, 3)
    drawTinyText(ctx, 'R', width - padX - 15, 5, PALETTE.muted)
    drawTinyText(
      ctx,
      `${formatDb(peaksRef.current.left)} / ${formatDb(peaksRef.current.right)} dB`,
      padX,
      height - 4,
      PALETTE.muted,
    )
    drawTinyText(ctx, 'STEREO / 2×2048', width - padX, height - 4, PALETTE.muted, 'right')
  })

  return (
    <Panel index="05.2" title="SCOPE" aside={TITLE_ASIDE}>
      <canvas ref={canvasRef} className="h-full w-full" aria-label="Dual trace oscilloscope" />
    </Panel>
  )
}

const SPECTRUM_BANDS = 32

export function MiniSpectrum({ engine }: { engine: AudioEngine }) {
  const freqRef = useRef<Uint8Array | null>(null)
  const smoothRef = useRef<Float32Array>(new Float32Array(SPECTRUM_BANDS))
  const peaksRef = useRef<Float32Array>(new Float32Array(SPECTRUM_BANDS))

  const canvasRef = useCanvas((ctx, width, height) => {
    const analyser = engine.getAnalyser()
    if (!freqRef.current || freqRef.current.length !== analyser.frequencyBinCount) {
      freqRef.current = new Uint8Array(analyser.frequencyBinCount)
    }
    analyser.getByteFrequencyData(freqRef.current)
    const sampleRate = engine.getSnapshot().sampleRate
    const padX = 8
    const top = 12
    const bottom = height - 12
    const plotW = width - padX * 2
    const plotH = bottom - top
    const baseline = bottom
    const barGap = 2
    const barW = Math.max(2, (plotW - barGap * (SPECTRUM_BANDS - 1)) / SPECTRUM_BANDS)

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    ctx.strokeStyle = 'rgba(26,26,26,0.07)'
    ctx.lineWidth = 1
    for (let i = 1; i < 4; i++) {
      const y = Math.round(top + (plotH / 4) * i) + 0.5
      ctx.beginPath()
      ctx.moveTo(padX, y)
      ctx.lineTo(width - padX, y)
      ctx.stroke()
    }

    const levels: number[] = []
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      const low = 28 * Math.pow(580, i / (SPECTRUM_BANDS - 1))
      const high = 28 * Math.pow(580, (i + 1.3) / (SPECTRUM_BANDS - 1))
      const raw = bandEnergy(freqRef.current, sampleRate, low, high)
      const next = smoothValue(smoothRef.current[i], raw, 0.48, 0.14)
      smoothRef.current[i] = next
      const level = clamp(Math.pow(next, 0.72) * 1.18)
      levels.push(level)
      const targetPeak = Math.max(level, peaksRef.current[i] - 0.0045)
      peaksRef.current[i] = targetPeak
    }

    levels.forEach((level, index) => {
      const x = padX + index * (barW + barGap)
      const h = Math.max(0.8, level * plotH)
      const gradient = ctx.createLinearGradient(0, baseline - h, 0, baseline)
      gradient.addColorStop(0, level > 0.7 ? 'rgba(230,30,110,0.9)' : 'rgba(88,84,78,0.5)')
      gradient.addColorStop(1, 'rgba(26,26,26,0.92)')
      ctx.fillStyle = gradient
      ctx.fillRect(x, baseline - h, barW, h)

      const peak = peaksRef.current[index]
      const peakY = baseline - clamp(peak, 0, 1) * plotH
      ctx.fillStyle = PALETTE.neon
      ctx.fillRect(x, Math.max(top + 1, peakY), barW, 1.6)
      if (peak > 0.55) {
        ctx.fillStyle = 'rgba(244,143,177,0.8)'
        ctx.fillRect(x, Math.max(top, peakY - 2), barW, 1)
      }
    })

    // Low level tick marks.
    ctx.fillStyle = 'rgba(26,26,26,0.3)'
    for (let i = 0; i < SPECTRUM_BANDS; i++) {
      if (i % 4 !== 0) continue
      const x = padX + i * (barW + barGap)
      ctx.fillRect(x, baseline + 1, 1, 3)
    }

    drawTinyText(ctx, 'SPECTRUM / FFT', padX, 5, PALETTE.muted)
    const peakValue = Math.max(...levels)
    drawTinyText(
      ctx,
      `PK ${Math.round(peakValue * 100).toString().padStart(2, '0')} / 32 BANDS`,
      width - padX,
      5,
      PALETTE.neon,
      'right',
    )
    for (const [fraction, hz] of [
      [0, 30],
      [0.28, 170],
      [0.55, 1300],
      [0.82, 8000],
      [1, 16000],
    ] as const) {
      drawTinyText(
        ctx,
        formatHz(hz),
        padX + fraction * plotW,
        height - 5,
        PALETTE.muted,
        fraction === 0 ? 'left' : fraction === 1 ? 'right' : 'center',
      )
    }
  })

  return (
    <Panel index="05.3" title="SPECTRUM" aside={TITLE_ASIDE}>
      <canvas ref={canvasRef} className="h-full w-full" aria-label="Spectrum analyzer" />
    </Panel>
  )
}

export function MiniVector({ engine }: { engine: AudioEngine }) {
  const leftRef = useRef<Uint8Array | null>(null)
  const rightRef = useRef<Uint8Array | null>(null)
  const trailRef = useRef<Array<{ x: number; y: number }>>([])
  const corrRef = useRef(0)

  const canvasRef = useCanvas((ctx, width, height) => {
    const stereo = engine.getStereoAnalysers()
    if (!leftRef.current || leftRef.current.length !== stereo.left.fftSize) {
      leftRef.current = new Uint8Array(stereo.left.fftSize)
      rightRef.current = new Uint8Array(stereo.right.fftSize)
      trailRef.current = []
    }
    stereo.left.getByteTimeDomainData(leftRef.current!)
    stereo.right.getByteTimeDomainData(rightRef.current!)

    const cx = width / 2
    const cy = height / 2 + 1
    const radius = Math.min(width, height) * 0.43
    const scale = radius * 0.9

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    // Circular goniometer grid.
    ctx.strokeStyle = 'rgba(26,26,26,0.13)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(26,26,26,0.1)'
    for (const ratio of [0.33, 0.66]) {
      ctx.beginPath()
      ctx.arc(cx, cy, radius * ratio, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(26,26,26,0.16)'
    for (let i = 0; i < 4; i++) {
      const angle = (Math.PI / 4) * (i * 2) + Math.PI / 4
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius)
      ctx.lineTo(cx - Math.cos(angle) * radius, cy - Math.sin(angle) * radius)
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(26,26,26,0.09)'
    ctx.beginPath()
    ctx.moveTo(cx - radius, cy)
    ctx.lineTo(cx + radius, cy)
    ctx.moveTo(cx, cy - radius)
    ctx.lineTo(cx, cy + radius)
    ctx.stroke()
    ctx.textAlign = 'center'
    drawTinyText(ctx, 'L', cx - radius * 0.72, cy + radius * 0.72, PALETTE.muted, 'center')
    drawTinyText(ctx, 'R', cx + radius * 0.72, cy - radius * 0.72, PALETTE.muted, 'center')
    drawTinyText(ctx, 'M', cx, cy - radius - 4, PALETTE.muted, 'center')

    // Stereo trace points.
    const points: Array<{ x: number; y: number }> = []
    let sumL = 0
    let sumR = 0
    let sumLR = 0
    let count = 0
    const stepSize = 8
    const stereoGain = 2.4
    for (let i = 0; i < leftRef.current!.length; i += stepSize) {
      const l = clamp(((leftRef.current![i] - 128) / 128) * stereoGain, -1, 1)
      const r = clamp(((rightRef.current![i] - 128) / 128) * stereoGain, -1, 1)
      const rawL = (leftRef.current![i] - 128) / 128
      const rawR = (rightRef.current![i] - 128) / 128
      const px = cx + ((l - r) / Math.SQRT2) * scale
      const py = cy - ((l + r) / Math.SQRT2) * scale
      points.push({ x: px, y: py })
      sumL += rawL * rawL
      sumR += rawR * rawR
      sumLR += rawL * rawR
      count++
    }
    const corr = count > 0 && sumL > 0 && sumR > 0 ? sumLR / Math.sqrt(sumL * sumR) : 0
    corrRef.current = corr

    const trail = trailRef.current
    trail.push(...points.slice(0, 30))
    while (trail.length > 420) trail.shift()

    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, radius + 1, 0, Math.PI * 2)
    ctx.clip()
    trail.forEach((point, index) => {
      const age = index / trail.length
      ctx.beginPath()
      ctx.arc(point.x, point.y, 0.55 + (1 - age) * 0.7, 0, Math.PI * 2)
      ctx.fillStyle =
        age > 0.82 ? 'rgba(230,30,110,0.85)' : `rgba(90,86,80,${0.06 + (1 - age) * 0.14})`
      ctx.fill()
    })
    ctx.strokeStyle = 'rgba(230,30,110,0.32)'
    ctx.lineWidth = 0.6
    ctx.beginPath()
    points.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y)
      else ctx.lineTo(point.x, point.y)
    })
    ctx.stroke()
    ctx.restore()

    // Center reference.
    ctx.beginPath()
    ctx.arc(cx, cy, 1.4, 0, Math.PI * 2)
    ctx.fillStyle = PALETTE.ink
    ctx.fill()

    drawTinyText(ctx, 'VECTOR / STEREO', 7, 6, PALETTE.muted)
    drawTinyText(
      ctx,
      `CORR ${corr >= 0 ? '+' : ''}${corr.toFixed(2)}`,
      width - 7,
      6,
      PALETTE.ink,
      'right',
    )
    drawTinyText(
      ctx,
      corr > 0.7 ? 'MONO / CENTER' : corr < -0.1 ? 'WIDE / OUT' : 'STEREOPHONIC',
      7,
      height - 4,
      PALETTE.muted,
    )
    drawTinyText(ctx, 'M/S', width - 7, height - 4, PALETTE.muted, 'right')
  })

  return (
    <Panel index="05.4" title="VECTOR" aside={TITLE_ASIDE}>
      <canvas ref={canvasRef} className="h-full w-full" aria-label="Stereo goniometer vector scope" />
    </Panel>
  )
}
