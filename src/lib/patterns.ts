import type { DeckId } from '../audio/engine'

export const MIDI_LOW = 36
export const MIDI_HIGH = 84
export const ROLL_BARS = 8
export const STEPS_PER_BAR = 8
export const ROLL_STEPS = ROLL_BARS * STEPS_PER_BAR

export type NoteRole = 'pad' | 'bass' | 'stab' | 'arp' | 'edit'

export interface RollNote {
  id: string
  step: number
  len: number
  midi: number
  deck: DeckId
  velocity: number
  role: NoteRole
}

export interface TransitionMarker {
  step: number
  target: 0 | 1
  code: string
  label: string
}

export const TRANSITIONS: TransitionMarker[] = [
  { step: 28, target: 1, code: 'X1', label: 'A→B' },
  { step: 60, target: 0, code: 'X2', label: 'B→A' },
]

const A_CHORDS = [
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [48, 52, 55, 59],
  [55, 59, 62, 64],
]
const A_ROOTS = [45, 41, 36, 43]
const B_CHORDS = [
  [50, 53, 57, 60],
  [46, 50, 53, 57],
  [53, 57, 60, 64],
  [48, 52, 55, 59],
]
const B_ROOTS = [50, 46, 53, 48]

function id(deck: DeckId, bar: number, step: number, midi: number, role: NoteRole) {
  return `${deck}-${bar}-${step}-${midi}-${role}`
}

function buildRollNotes(): RollNote[] {
  const notes: RollNote[] = []

  for (let bar = 0; bar < ROLL_BARS; bar++) {
    const barStep = bar * STEPS_PER_BAR
    const chordA = A_CHORDS[bar % 4]
    const chordB = B_CHORDS[bar % 4]

    // Deck A — sustained chords, offbeat bass and sparse melodic stabs.
    for (const midi of chordA) {
      notes.push({
        id: id('A', bar, 0, midi, 'pad'),
        step: barStep,
        len: 4,
        midi,
        deck: 'A',
        velocity: 0.62 + ((midi + bar) % 3) * 0.1,
        role: 'pad',
      })
    }
    notes.push({
      id: id('A', bar, 4, chordA[0] + 12, 'stab'),
      step: barStep + 4,
      len: 2,
      midi: chordA[0] + 12,
      deck: 'A',
      velocity: 0.68,
      role: 'stab',
    })
    notes.push({
      id: id('A', bar, 6, chordA[2], 'stab'),
      step: barStep + 6,
      len: 1,
      midi: chordA[2],
      deck: 'A',
      velocity: 0.74,
      role: 'stab',
    })
    notes.push({
      id: id('A', bar, 2, A_ROOTS[bar % 4], 'bass'),
      step: barStep + 2,
      len: 3,
      midi: A_ROOTS[bar % 4],
      deck: 'A',
      velocity: 0.98,
      role: 'bass',
    })
    notes.push({
      id: id('A', bar, 7, A_ROOTS[bar % 4] + 12, 'bass'),
      step: barStep + 7,
      len: 1,
      midi: A_ROOTS[bar % 4] + 12,
      deck: 'A',
      velocity: 0.82,
      role: 'bass',
    })
    for (const [offset, index] of [
      [0, 1],
      [3, 3],
      [5, 2],
    ] as const) {
      const midi = Math.min(MIDI_HIGH, chordA[index] + 12)
      notes.push({
        id: id('A', bar, offset, midi, 'arp'),
        step: barStep + offset,
        len: 1,
        midi,
        deck: 'A',
        velocity: 0.55 + ((bar + offset) % 3) * 0.12,
        role: 'arp',
      })
    }

    // Deck B — faster arpeggio, syncopated stabs and rolling low end.
    for (let offset = 0; offset < STEPS_PER_BAR; offset += 2) {
      const midi = Math.min(MIDI_HIGH, chordB[(offset / 2 + bar) % 4] + 24)
      notes.push({
        id: id('B', bar, offset, midi, 'arp'),
        step: barStep + offset,
        len: 1,
        midi,
        deck: 'B',
        velocity: offset % 4 === 0 ? 0.86 : 0.58,
        role: 'arp',
      })
    }
    for (const [offset, index] of [
      [3, 0],
      [5, 2],
      [7, 1],
    ] as const) {
      notes.push({
        id: id('B', bar, offset, chordB[index], 'stab'),
        step: barStep + offset,
        len: 1,
        midi: chordB[index],
        deck: 'B',
        velocity: 0.7,
        role: 'stab',
      })
    }
    for (const offset of [0, 4]) {
      notes.push({
        id: id('B', bar, offset, B_ROOTS[bar % 4], 'bass'),
        step: barStep + offset,
        len: 2,
        midi: B_ROOTS[bar % 4],
        deck: 'B',
        velocity: 0.94,
        role: 'bass',
      })
    }
    notes.push({
      id: id('B', bar, 6, B_ROOTS[bar % 4] + 7, 'bass'),
      step: barStep + 6,
      len: 1,
      midi: B_ROOTS[bar % 4] + 7,
      deck: 'B',
      velocity: 0.8,
      role: 'bass',
    })
  }

  return notes
}

export const BASE_NOTES = buildRollNotes()

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function midiName(midi: number) {
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`
}

export function isBlackKey(midi: number) {
  return [1, 3, 6, 8, 10].includes(midi % 12)
}

export function getActiveMidiAtStep(notes: RollNote[], step: number, deck: DeckId) {
  const wrapped = ((step % ROLL_STEPS) + ROLL_STEPS) % ROLL_STEPS
  return notes
    .filter((note) => note.deck === deck)
    .filter((note) => {
      const start = note.step
      const end = start + Math.max(1, note.len)
      return wrapped >= start && wrapped < end
    })
    .map((note) => note.midi)
}

export const LANES = ['L—01', 'L—02', 'L—03', 'L—04']
