import { useRef } from 'react'
import type { AudioEngine } from '../../audio/engine'
import { useCanvas } from '../../hooks/useCanvas'
import { analyzeTime, drawTinyText, formatDb, PALETTE, smoothValue } from '../../lib/audioViz'

export function VerticalWaveform({ engine }: { engine: AudioEngine }) {
  const bufferRef = useRef<Uint8Array | null>(null)
  const peakRef = useRef(0)
  const rmsRef = useRef(0)

  const canvasRef = useCanvas((ctx, width, height) => {
    const analyser = engine.getAnalyser()
    if (!bufferRef.current || bufferRef.current.length !== analyser.fftSize) {
      bufferRef.current = new Uint8Array(analyser.fftSize)
    }
    const buffer = bufferRef.current
    analyser.getByteTimeDomainData(buffer)
    const { peak, rms } = analyzeTime(buffer)
    peakRef.current = smoothValue(peakRef.current, peak, 0.5, 0.08)
    rmsRef.current = smoothValue(rmsRef.current, rms, 0.4, 0.08)

    const padTop = 22
    const padBottom = 20
    const padX = 10
    const usableH = height - padTop - padBottom
    const cx = width / 2
    const centerGap = 13
    const halfW = width / 2 - padX - centerGap
    const drawPeak = peakRef.current

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    // Vertical construction grid.
    ctx.strokeStyle = 'rgba(26,26,26,0.07)'
    ctx.lineWidth = 1
    for (let y = padTop; y <= height - padBottom; y += 18) {
      ctx.beginPath()
      ctx.moveTo(padX, Math.round(y) + 0.5)
      ctx.lineTo(width - padX, Math.round(y) + 0.5)
      ctx.stroke()
    }
    for (let i = 1; i < 4; i++) {
      const x = padX + ((width - padX * 2) / 4) * i
      ctx.strokeStyle = 'rgba(26,26,26,0.055)'
      ctx.beginPath()
      ctx.moveTo(x + 0.5, padTop)
      ctx.lineTo(x + 0.5, height - padBottom)
      ctx.stroke()
    }

    // Tick ruler at the top.
    ctx.strokeStyle = PALETTE.lineStrong
    ctx.beginPath()
    ctx.moveTo(padX, padTop - 6)
    ctx.lineTo(width - padX, padTop - 6)
    ctx.stroke()
    for (let x = padX; x <= width - padX; x += 6) {
      const major = (x - padX) % 30 === 0
      ctx.beginPath()
      ctx.moveTo(x + 0.5, padTop - 6)
      ctx.lineTo(x + 0.5, padTop - 6 - (major ? 4 : 2))
      ctx.strokeStyle = major ? PALETTE.lineStrong : PALETTE.line
      ctx.stroke()
    }

    drawTinyText(ctx, 'MIRROR / CH-1+2', padX, 9, PALETTE.muted)
    drawTinyText(ctx, `PEAK ${formatDb(drawPeak)} dB`, width - padX, 9, PALETTE.neon, 'right')

    // Center amplitude ruler.
    ctx.fillStyle = '#ECE9E5'
    ctx.fillRect(cx - centerGap, padTop, centerGap * 2, usableH)
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(cx - centerGap + 0.5, padTop)
    ctx.lineTo(cx - centerGap + 0.5, height - padBottom)
    ctx.moveTo(cx + centerGap + 0.5, padTop)
    ctx.lineTo(cx + centerGap + 0.5, height - padBottom)
    ctx.stroke()

    ctx.strokeStyle = PALETTE.ink
    ctx.beginPath()
    ctx.moveTo(cx + 0.5, padTop)
    ctx.lineTo(cx + 0.5, height - padBottom)
    ctx.stroke()

    for (let y = padTop; y <= height - padBottom; y += 10) {
      const major = (y - padTop) % 40 === 0
      ctx.strokeStyle = major ? PALETTE.ink : PALETTE.lineStrong
      ctx.beginPath()
      ctx.moveTo(cx - (major ? 5 : 3), y + 0.5)
      ctx.lineTo(cx + (major ? 5 : 3), y + 0.5)
      ctx.stroke()
    }

    ctx.save()
    ctx.translate(cx - 8, padTop + usableH / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillStyle = 'rgba(26,26,26,0.45)'
    ctx.font = '5.5px "JetBrains Mono", monospace'
    ctx.textAlign = 'center'
    ctx.fillText('SIGNAL / AMPLITUDE', 0, 0)
    ctx.restore()

    // Mirrored waveform body — two independent wings around the center ruler.
    const sampleCount = Math.max(24, Math.floor(usableH / 1.35))
    const points: Array<{ x: number; y: number }> = []
    const autoGain = Math.min(4.5, 0.84 / Math.max(0.045, peakRef.current))
    for (let i = 0; i <= sampleCount; i++) {
      const y = padTop + (i / sampleCount) * usableH
      const index = Math.min(buffer.length - 1, Math.floor((i / sampleCount) * buffer.length))
      const sample = (buffer[index] - 128) / 128
      const amplitude = Math.min(1, Math.abs(sample) * autoGain)
      points.push({ x: amplitude * halfW, y })
    }

    const wingFill = ctx.createLinearGradient(0, 0, width, 0)
    wingFill.addColorStop(0, 'rgba(26,26,26,0.94)')
    wingFill.addColorStop(0.46, 'rgba(30,29,28,0.84)')
    wingFill.addColorStop(0.54, 'rgba(30,29,28,0.84)')
    wingFill.addColorStop(1, 'rgba(26,26,26,0.94)')

    const drawWing = (direction: -1 | 1, color: string) => {
      ctx.beginPath()
      ctx.moveTo(cx + direction * centerGap, padTop)
      for (const point of points) {
        ctx.lineTo(cx + direction * (centerGap + point.x), point.y)
      }
      ctx.lineTo(cx + direction * centerGap, padTop + usableH)
      ctx.closePath()
      ctx.fillStyle = wingFill
      ctx.fill()
      ctx.beginPath()
      points.forEach((point, index) => {
        const x = cx + direction * (centerGap + point.x)
        if (index === 0) ctx.moveTo(x, point.y)
        else ctx.lineTo(x, point.y)
      })
      ctx.strokeStyle = color
      ctx.lineWidth = 0.8
      ctx.stroke()
    }

    drawWing(-1, 'rgba(244,143,177,0.55)')
    drawWing(1, 'rgba(230,30,110,0.55)')

    // Peak hold markers.
    if (drawPeak > 0.005) {
      for (const direction of [-1, 1]) {
        const x = cx + direction * (centerGap + Math.min(1, drawPeak * 1.55) * halfW)
        ctx.fillStyle = direction === -1 ? PALETTE.blush : PALETTE.neon
        ctx.fillRect(x - (direction === 1 ? 0 : 2), padTop, 2, 4)
        ctx.fillRect(x - (direction === 1 ? 0 : 2), height - padBottom - 4, 2, 4)
      }
    }

    // Baseline and labels.
    ctx.strokeStyle = PALETTE.line
    ctx.beginPath()
    ctx.moveTo(padX, height - padBottom + 0.5)
    ctx.lineTo(width - padX, height - padBottom + 0.5)
    ctx.stroke()

    drawTinyText(ctx, `L · RMS ${formatDb(rmsRef.current)}`, padX, height - 9, PALETTE.ink)
    drawTinyText(ctx, '0', cx, height - 9, PALETTE.ink, 'center')
    drawTinyText(
      ctx,
      drawPeak < 0.002 ? 'R · SIGNAL IDLE' : 'R · LIVE SIGNAL',
      width - padX,
      height - 9,
      PALETTE.ink,
      'right',
    )
  })

  return <canvas ref={canvasRef} className="h-full w-full" aria-label="Vertical mirrored waveform" />
}
