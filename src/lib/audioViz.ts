export function bandEnergy(
  freq: Uint8Array,
  sampleRate: number,
  lowHz: number,
  highHz: number,
) {
  const nyquist = sampleRate / 2
  const binCount = freq.length
  const start = Math.max(0, Math.floor((lowHz / nyquist) * binCount))
  const end = Math.min(binCount - 1, Math.ceil((highHz / nyquist) * binCount))
  let sum = 0
  let count = 0
  for (let i = start; i <= end; i++) {
    sum += freq[i]
    count++
  }
  if (count === 0) return 0
  return sum / count / 255
}

export function analyzeTime(data: Uint8Array) {
  let peak = 0
  let sum = 0
  for (let i = 0; i < data.length; i++) {
    const value = (data[i] - 128) / 128
    const abs = Math.abs(value)
    if (abs > peak) peak = abs
    sum += value * value
  }
  return {
    peak,
    rms: Math.sqrt(sum / data.length),
  }
}

export function formatDb(value: number) {
  if (value <= 0.00001) return '−∞'
  const db = 20 * Math.log10(value)
  return `${db > 0 ? '+' : ''}${db.toFixed(1)}`
}

export function formatHz(value: number) {
  if (value >= 1000) {
    const k = value / 1000
    return `${k >= 10 ? k.toFixed(0) : k.toFixed(1)}k`
  }
  return `${Math.round(value)}`
}

export function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value))
}

export function smoothValue(previous: number, next: number, attack = 0.35, decay = 0.12) {
  return previous + (next - previous) * (next > previous ? attack : decay)
}

export function drawTinyText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color = '#77736D',
  align: CanvasTextAlign = 'left',
) {
  ctx.save()
  ctx.fillStyle = color
  ctx.font = '6px "JetBrains Mono", monospace'
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x, y)
  ctx.restore()
}

export function drawCross(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size = 3,
  color = '#9B9791',
) {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x - size, y)
  ctx.lineTo(x + size, y)
  ctx.moveTo(x, y - size)
  ctx.lineTo(x, y + size)
  ctx.stroke()
  ctx.restore()
}

export const PALETTE = {
  paper: '#EFEFEF',
  panel: '#F4F3F0',
  panelHead: '#EAE8E4',
  panelDeep: '#E3E1DD',
  ink: '#1A1A1A',
  muted: '#77736D',
  line: '#CCCCCC',
  lineStrong: '#999999',
  neon: '#E61E6E',
  blush: '#F48FB1',
  loud: '#D91E3B',
  dark: '#171716',
}
