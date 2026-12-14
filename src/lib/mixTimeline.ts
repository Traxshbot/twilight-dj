import type { AudioEngine } from '../audio/engine'
import type { MixBar, MixBeat, MixTimeline, StemName } from './aiMixApi'

export const STEM_LABELS: StemName[] = ['VOCAL', 'DRUMS', 'BASS', 'LEAD']

export interface TimelinePosition {
  time: number
  playing: boolean
  bpm: number
  bar: number
  beat: number
  phase: number
  step16: number
  activeDeck: 'A' | 'B'
  transition: boolean
}

export function clampTime(timeline: MixTimeline, time: number) {
  return Math.max(0, Math.min(timeline.duration, time))
}

export function getMixTime(engine: AudioEngine, timeline: MixTimeline) {
  const audio = engine.getAudio('A')
  const t = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
  return clampTime(timeline, t)
}

export function mixPlaying(engine: AudioEngine) {
  return !engine.getAudio('A').paused
}

export function bpmAtTime(timeline: MixTimeline, time: number): number {
  const curve = timeline.bpm_curve
  if (!curve?.length) return timeline.master_bpm
  let lo = 0
  let hi = curve.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (curve[mid].time <= time) lo = mid
    else hi = mid - 1
  }
  return curve[lo]?.bpm ?? timeline.master_bpm
}

export function barAtTime(timeline: MixTimeline, time: number): MixBar | null {
  const bars = timeline.bars
  if (!bars?.length) return null
  let lo = 0
  let hi = bars.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (bars[mid].start <= time) lo = mid
    else hi = mid - 1
  }
  return bars[lo] ?? null
}

export function beatAtTime(
  timeline: MixTimeline,
  time: number,
): { beat: MixBeat; next: MixBeat | null; index: number; phase: number } | null {
  const beats = timeline.beats
  if (!beats?.length) return null
  let lo = 0
  let hi = beats.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (beats[mid].time <= time) lo = mid
    else hi = mid - 1
  }
  const beat = beats[lo]
  const next = beats[lo + 1] ?? null
  const span = next ? Math.max(0.001, next.time - beat.time) : Math.max(0.001, 240 / Math.max(1, beat.bpm))
  const phase = Math.max(0, Math.min(1, (time - beat.time) / span))
  return { beat, next, index: lo, phase }
}

export function timelinePosition(
  engine: AudioEngine,
  timeline: MixTimeline,
  withTransition = false,
): TimelinePosition {
  const time = getMixTime(engine, timeline)
  const beatInfo = beatAtTime(timeline, time)
  const beat = beatInfo?.beat
  const phase = beatInfo?.phase ?? 0
  const beatInBar = beat?.beat ?? 1
  return {
    time,
    playing: mixPlaying(engine),
    bpm: beat?.bpm ?? bpmAtTime(timeline, time),
    bar: beat?.bar ?? barAtTime(timeline, time)?.index ?? 1,
    beat: beatInBar,
    phase,
    step16: (beatInBar - 1 + phase) * 4,
    activeDeck: beat?.track_deck ?? 'A',
    transition:
      withTransition &&
      timeline.transitions.some((tr) => time >= tr.start && time <= tr.end),
  }
}

export function activeStemsAt(timeline: MixTimeline, time: number): Record<StemName, boolean> {
  const out = {} as Record<StemName, boolean>
  for (const stem of STEM_LABELS) {
    out[stem] = (timeline.stems?.[stem] ?? []).some(
      (interval) => time >= interval.start && time <= interval.end,
    )
  }
  return out
}

export function zonesInRange(timeline: MixTimeline, start: number, end: number) {
  return timeline.zones.filter((zone) => zone.end >= start && zone.start <= end)
}

export function notesInRange(
  timeline: MixTimeline,
  start: number,
  end: number,
  minPitch = 30,
  maxPitch = 90,
) {
  return timeline.notes.filter(
    (note) =>
      note.pitch >= minPitch &&
      note.pitch <= maxPitch &&
      note.start_time + note.duration >= start &&
      note.start_time <= end,
  )
}

export function mixSummary(timeline: MixTimeline) {
  const bpmValues = timeline.tracks.map((track) => track.bpm)
  const minBpm = Math.min(...bpmValues)
  const maxBpm = Math.max(...bpmValues)
  return {
    minBpm,
    maxBpm,
    bpmLabel:
      Math.abs(maxBpm - minBpm) < 0.2
        ? `${minBpm.toFixed(1)} BPM`
        : `${minBpm.toFixed(1)} → ${maxBpm.toFixed(1)} BPM`,
  }
}
