export type DemoVariant = 'A' | 'B'

export interface DemoTrack {
  variant: DemoVariant
  url: string
  blob: Blob
  title: string
  artist: string
  bpm: number
  key: string
  duration: number
  code: string
}

const SAMPLE_RATE = 44100
const midiToFreq = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12)

function makeNoise(ctx: BaseAudioContext, seconds = 2): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.ceil(SAMPLE_RATE * seconds), SAMPLE_RATE)
  const data = buffer.getChannelData(0)
  let seed = 0x2f6e2b1
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 16807) % 2147483647
    data[i] = (seed / 2147483647) * 2 - 1
  }
  return buffer
}

interface VoiceCtx {
  ctx: OfflineAudioContext
  noise: AudioBuffer
  kickBus: GainNode
  drumBus: GainNode
  musicBus: GainNode
  leadSend: AudioNode
}

function kick(v: VoiceCtx, t: number, gain = 0.95) {
  const { ctx } = v
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(164, t)
  osc.frequency.exponentialRampToValueAtTime(43, t + 0.13)
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.linearRampToValueAtTime(gain, t + 0.006)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.4)
  osc.connect(amp)
  amp.connect(v.kickBus)
  osc.start(t)
  osc.stop(t + 0.45)

  const click = ctx.createBufferSource()
  click.buffer = v.noise
  const hp = ctx.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = 2600
  const cg = ctx.createGain()
  cg.gain.setValueAtTime(0.12, t)
  cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.02)
  click.connect(hp)
  hp.connect(cg)
  cg.connect(v.drumBus)
  click.start(t, 0.1, 0.04)
}

function clap(v: VoiceCtx, t: number, gain = 0.2) {
  const { ctx } = v
  const src = ctx.createBufferSource()
  src.buffer = v.noise
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = 1650
  bp.Q.value = 1.1
  const hp = ctx.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = 700
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.linearRampToValueAtTime(gain, t + 0.004)
  amp.gain.exponentialRampToValueAtTime(0.04, t + 0.045)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.22)
  src.connect(bp)
  bp.connect(hp)
  hp.connect(amp)
  const pan = ctx.createStereoPanner()
  pan.pan.value = Math.sin(t * 3.1) * 0.22
  amp.connect(pan)
  pan.connect(v.drumBus)
  src.start(t, 0.4, 0.3)
}

function hat(v: VoiceCtx, t: number, open = false, gain = 0.08) {
  const { ctx } = v
  const src = ctx.createBufferSource()
  src.buffer = v.noise
  const hp = ctx.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = open ? 6200 : 7800
  const bp = ctx.createBiquadFilter()
  bp.type = 'peaking'
  bp.frequency.value = 10500
  bp.gain.value = 3
  const amp = ctx.createGain()
  const decay = open ? 0.22 : 0.035
  amp.gain.setValueAtTime(gain, t)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + decay)
  src.connect(hp)
  hp.connect(bp)
  bp.connect(amp)
  const pan = ctx.createStereoPanner()
  pan.pan.value = Math.sin(t * 9.7 + 0.6) * 0.42
  amp.connect(pan)
  pan.connect(v.drumBus)
  src.start(t, Math.random() * 0.6, decay + 0.03)
}

function bass(
  v: VoiceCtx,
  t: number,
  midi: number,
  duration: number,
  variant: DemoVariant,
  gain = 0.22,
) {
  const { ctx } = v
  const freq = midiToFreq(midi)
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.linearRampToValueAtTime(gain, t + 0.008)
  amp.gain.setValueAtTime(gain, t + duration * 0.7)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  amp.connect(v.musicBus)

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.Q.value = variant === 'B' ? 7 : 1.3
  filter.frequency.setValueAtTime(variant === 'B' ? 1600 : 620, t)
  filter.frequency.exponentialRampToValueAtTime(variant === 'B' ? 240 : 260, t + duration)
  filter.connect(amp)

  const osc = ctx.createOscillator()
  osc.type = variant === 'B' ? 'sawtooth' : 'triangle'
  osc.frequency.value = freq
  osc.connect(filter)
  osc.start(t)
  osc.stop(t + duration + 0.02)

  const sub = ctx.createOscillator()
  sub.type = 'sine'
  sub.frequency.value = freq / 2
  const subGain = ctx.createGain()
  subGain.gain.value = variant === 'B' ? 0.24 : 0.42
  sub.connect(subGain)
  subGain.connect(amp)
  sub.start(t)
  sub.stop(t + duration + 0.02)
}

function padChord(
  v: VoiceCtx,
  t: number,
  midis: number[],
  duration: number,
  gain = 0.045,
  cutoff = 1100,
) {
  const { ctx } = v
  const filt = ctx.createBiquadFilter()
  filt.type = 'lowpass'
  filt.frequency.setValueAtTime(cutoff, t)
  filt.frequency.linearRampToValueAtTime(cutoff * 1.25, t + duration * 0.55)
  filt.frequency.linearRampToValueAtTime(cutoff * 0.7, t + duration)
  filt.Q.value = 0.7
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.linearRampToValueAtTime(gain, t + duration * 0.22)
  amp.gain.setValueAtTime(gain, t + duration * 0.66)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  filt.connect(amp)
  const pan = ctx.createStereoPanner()
  pan.pan.value = ((midis[0] % 7) - 3) / 8
  amp.connect(pan)
  pan.connect(v.musicBus)

  for (const midi of midis) {
    for (const detune of [-7, 6]) {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.value = midiToFreq(midi)
      osc.detune.value = detune
      osc.connect(filt)
      osc.start(t)
      osc.stop(t + duration + 0.05)
    }
  }
}

function stab(
  v: VoiceCtx,
  t: number,
  midis: number[],
  duration: number,
  gain = 0.06,
  bright = 1600,
) {
  const { ctx } = v
  const filt = ctx.createBiquadFilter()
  filt.type = 'lowpass'
  filt.Q.value = 2.4
  filt.frequency.setValueAtTime(bright, t)
  filt.frequency.exponentialRampToValueAtTime(700, t + duration)
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.linearRampToValueAtTime(gain, t + 0.008)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  filt.connect(amp)
  const pan = ctx.createStereoPanner()
  pan.pan.value = ((midis[0] % 7) - 3) / 6
  amp.connect(pan)
  pan.connect(v.musicBus)
  for (const midi of midis) {
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = midiToFreq(midi)
    osc.connect(filt)
    osc.start(t)
    osc.stop(t + duration + 0.02)
  }
}

function pluck(v: VoiceCtx, t: number, midi: number, duration: number, gain = 0.06) {
  const { ctx } = v
  const osc = ctx.createOscillator()
  osc.type = 'triangle'
  osc.frequency.value = midiToFreq(midi)
  const osc2 = ctx.createOscillator()
  osc2.type = 'square'
  osc2.frequency.value = midiToFreq(midi) * 2
  osc2.detune.value = 4
  const osc2Gain = ctx.createGain()
  osc2Gain.gain.value = 0.18

  const filt = ctx.createBiquadFilter()
  filt.type = 'lowpass'
  filt.Q.value = 2.2
  filt.frequency.setValueAtTime(4800, t)
  filt.frequency.exponentialRampToValueAtTime(900, t + duration * 0.9)

  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.linearRampToValueAtTime(gain, t + 0.006)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)

  osc.connect(filt)
  osc2.connect(osc2Gain)
  osc2Gain.connect(filt)
  filt.connect(amp)
  const pan = ctx.createStereoPanner()
  pan.pan.value = Math.max(-0.6, Math.min(0.6, ((midi % 12) - 6) / 10))
  amp.connect(pan)
  pan.connect(v.musicBus)
  amp.connect(v.leadSend)
  osc.start(t)
  osc2.start(t)
  osc.stop(t + duration + 0.02)
  osc2.stop(t + duration + 0.02)
}

function riser(v: VoiceCtx, t: number, duration: number, gain = 0.1) {
  const { ctx } = v
  const src = ctx.createBufferSource()
  src.buffer = v.noise
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.Q.value = 2.2
  bp.frequency.setValueAtTime(300, t)
  bp.frequency.exponentialRampToValueAtTime(7000, t + duration)
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.linearRampToValueAtTime(gain, t + duration * 0.8)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  src.connect(bp)
  bp.connect(amp)
  amp.connect(v.drumBus)
  src.start(t, 0.15, duration + 0.05)
}

function audioBufferToWav(buffer: AudioBuffer): Blob {
  const channels = Math.min(2, buffer.numberOfChannels)
  const length = buffer.length * channels * 2 + 44
  const out = new ArrayBuffer(length)
  const view = new DataView(out)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }

  write(0, 'RIFF')
  view.setUint32(4, length - 8, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, buffer.sampleRate, true)
  view.setUint32(28, buffer.sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, length - 44, true)

  const data: Float32Array[] = []
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c))

  let offset = 44
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, data[c][i]))
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
      offset += 2
    }
  }
  return new Blob([out], { type: 'audio/wav' })
}

interface DemoConfig {
  bpm: number
  bars: number
  title: string
  artist: string
  key: string
  code: string
  chords: number[][]
  roots: number[]
  stabs: number[]
  leadSteps: number[]
}

const CONFIG: Record<DemoVariant, DemoConfig> = {
  A: {
    bpm: 124,
    bars: 8,
    title: 'Twilight Circuit',
    artist: 'TWILIGHT ENSEMBLE',
    key: 'A MIN',
    code: 'A—01',
    chords: [
      [57, 60, 64, 67],
      [53, 57, 60, 64],
      [48, 52, 55, 59],
      [55, 59, 62, 64],
    ],
    roots: [45, 41, 36, 43],
    stabs: [0, 7, 12],
    leadSteps: [0, 3, 6, 10, 13],
  },
  B: {
    bpm: 128,
    bars: 8,
    title: 'Neon Afterglow',
    artist: 'TWILIGHT ENSEMBLE',
    key: 'D MIN',
    code: 'B—02',
    chords: [
      [50, 53, 57, 60],
      [46, 50, 53, 57],
      [53, 57, 60, 64],
      [48, 52, 55, 59],
    ],
    roots: [38, 34, 41, 36],
    stabs: [3, 7, 11, 15],
    leadSteps: [0, 2, 5, 6, 8, 10, 13, 14],
  },
}

export async function renderDemoTrack(variant: DemoVariant): Promise<DemoTrack> {
  const cfg = CONFIG[variant]
  const secPerBeat = 60 / cfg.bpm
  const sixteenth = secPerBeat / 4
  const duration = cfg.bars * 4 * secPerBeat
  const ctx = new OfflineAudioContext(2, Math.ceil(SAMPLE_RATE * (duration + 0.35)), SAMPLE_RATE)

  const compressor = ctx.createDynamicsCompressor()
  compressor.threshold.value = -16
  compressor.knee.value = 16
  compressor.ratio.value = 3
  compressor.attack.value = 0.005
  compressor.release.value = 0.18
  compressor.connect(ctx.destination)

  const master = ctx.createGain()
  master.gain.value = 0.82
  master.connect(compressor)

  const kickBus = ctx.createGain()
  kickBus.gain.value = 0.9
  kickBus.connect(master)
  const drumBus = ctx.createGain()
  drumBus.gain.value = variant === 'A' ? 0.7 : 0.78
  drumBus.connect(master)

  const pump = ctx.createGain()
  pump.gain.setValueAtTime(1, 0)
  pump.connect(master)
  const musicBus = ctx.createGain()
  musicBus.gain.value = variant === 'A' ? 0.9 : 0.82
  musicBus.connect(pump)

  const delay = ctx.createDelay(1.5)
  delay.delayTime.value = secPerBeat * 0.75
  const feedback = ctx.createGain()
  feedback.gain.value = 0.32
  const delayFilter = ctx.createBiquadFilter()
  delayFilter.type = 'lowpass'
  delayFilter.frequency.value = 2800
  const wet = ctx.createGain()
  wet.gain.value = variant === 'A' ? 0.2 : 0.14
  delay.connect(delayFilter)
  delayFilter.connect(feedback)
  feedback.connect(delay)
  delayFilter.connect(wet)
  wet.connect(master)

  const voices: VoiceCtx = {
    ctx,
    noise: makeNoise(ctx),
    kickBus,
    drumBus,
    musicBus,
    leadSend: delay,
  }

  // Sidechain pump on every beat, applied to bass / pad / stabs.
  for (let beat = 0; beat < cfg.bars * 4; beat++) {
    const t = beat * secPerBeat
    pump.gain.setValueAtTime(variant === 'A' ? 0.48 : 0.4, t)
    pump.gain.linearRampToValueAtTime(1, t + secPerBeat * 0.62)
  }

  for (let bar = 0; bar < cfg.bars; bar++) {
    const barStart = bar * 4 * secPerBeat
    const chord = cfg.chords[bar % cfg.chords.length]
    const root = cfg.roots[bar % cfg.roots.length]

    for (let beat = 0; beat < 4; beat++) {
      const t = barStart + beat * secPerBeat
      kick(voices, t, variant === 'A' ? 0.95 : 0.92)
      if (beat === 1 || beat === 3) clap(voices, t, variant === 'A' ? 0.16 : 0.2)
      hat(voices, t + secPerBeat * 0.5, true, variant === 'A' ? 0.055 : 0.075)
      hat(voices, t + secPerBeat * 0.25, false, 0.045)
      hat(voices, t + secPerBeat * 0.75, false, 0.038)
    }

    if (variant === 'A') {
      padChord(voices, barStart, chord.map((n) => n + 12), secPerBeat * 4, 0.034, 900)

      for (const step of [2, 6, 10, 14]) {
        const midi = step % 8 === 6 ? root + 12 : root
        bass(voices, barStart + step * sixteenth, midi, sixteenth * 1.7, variant, 0.24)
      }

      for (const step of cfg.stabs) {
        stab(
          voices,
          barStart + step * sixteenth,
          chord.slice(1).map((n) => n + 12),
          sixteenth * 1.6,
          0.045,
          1500,
        )
      }

      cfg.leadSteps.forEach((step, index) => {
        const note = chord[(index + bar) % chord.length] + 24
        pluck(voices, barStart + step * sixteenth, note, sixteenth * 2.4, 0.028)
      })
    } else {
      padChord(voices, barStart, chord.map((n) => n + 12), secPerBeat * 2, 0.024, 1400)

      const rolling = [0, 0, 12, 0, 0, 12, 0, 7, 0, 0, 12, 0, 0, 7, 12, 7]
      rolling.forEach((interval, step) => {
        const accent = step % 4 === 0 ? 0.24 : 0.17
        bass(voices, barStart + step * sixteenth, root + interval, sixteenth * 0.92, variant, accent)
      })

      for (const step of cfg.stabs) {
        stab(
          voices,
          barStart + step * sixteenth,
          chord.map((n) => n + 12),
          sixteenth * 2.2,
          0.04,
          2400,
        )
      }

      cfg.leadSteps.forEach((step, index) => {
        if (bar % 4 === 3 && index > 5) return
        const note = chord[(index + 1) % chord.length] + 24 + (index % 3 === 0 ? 12 : 0)
        pluck(voices, barStart + step * sixteenth, note, sixteenth * 1.4, 0.024)
      })

      for (let step = 0; step < 16; step++) {
        if (step % 4 === 2) continue
        hat(voices, barStart + step * sixteenth, false, step % 2 === 0 ? 0.026 : 0.018)
      }

      if (bar === 6) riser(voices, barStart, secPerBeat * 8, 0.065)
    }
  }

  const rendered = await ctx.startRendering()
  const blob = audioBufferToWav(rendered)
  return {
    variant,
    url: URL.createObjectURL(blob),
    blob,
    title: cfg.title,
    artist: cfg.artist,
    bpm: cfg.bpm,
    key: cfg.key,
    duration: rendered.duration,
    code: cfg.code,
  }
}
