import { useEffect, useRef, useState } from 'react'
import type { AudioEngine, DeckId } from '../audio/engine'

export interface LiveNote {
  pitch: number
  start_time: number
  duration: number
  velocity: number
  deck: DeckId
}

/**
 * Lightweight realtime pitch detector for the party queue.
 * Basic Pitch is intentionally not used here: the FFT peak gives the piano
 * roll and the 3D highway an immediate, CPU-cheap stream of note events.
 */
export function useRealtimeNotes(
  engine: AudioEngine,
  enabled: boolean,
  activeDeck: DeckId,
) {
  const [notes, setNotes] = useState<LiveNote[]>([])
  const notesRef = useRef<LiveNote[]>([])
  const lastPitchRef = useRef(-1)
  const lastAtRef = useRef(0)
  const trackKeyRef = useRef('')

  useEffect(() => {
    if (!enabled) {
      notesRef.current = []
      setNotes([])
      return
    }
    const analyser = engine.getAnalyser()
    const data = new Uint8Array(analyser.frequencyBinCount)
    const sampleRate = engine.getSnapshot().sampleRate
    const binHz = sampleRate / analyser.fftSize
    let timer = 0
    let lastPublish = 0

    const tick = () => {
      const deck = engine.getSnapshot().decks[activeDeck]
      const trackKey = `${activeDeck}-${deck.index}-${deck.title}`
      if (trackKey !== trackKeyRef.current) {
        trackKeyRef.current = trackKey
        notesRef.current = []
        lastPitchRef.current = -1
      }
      analyser.getByteFrequencyData(data)
      let bestBin = -1
      let bestValue = 0
      const low = Math.max(1, Math.floor(80 / binHz))
      const high = Math.min(data.length - 1, Math.ceil(1600 / binHz))
      for (let i = low; i <= high; i++) {
        if (data[i] > bestValue) {
          bestValue = data[i]
          bestBin = i
        }
      }
      const now = engine.getDeckTime(activeDeck)
      if (bestBin > 0 && bestValue > 58 && now > 0) {
        const freq = bestBin * binHz
        const midi = Math.round(69 + 12 * Math.log2(freq / 440))
        const enoughTime = now - lastAtRef.current > 0.13
        const different = midi !== lastPitchRef.current
        if (midi >= 24 && midi <= 96 && (enoughTime || different)) {
          lastPitchRef.current = midi
          lastAtRef.current = now
          notesRef.current = [
            ...notesRef.current.slice(-90),
            {
              pitch: midi,
              start_time: now,
              duration: 0.22,
              velocity: Math.min(1, bestValue / 190),
              deck: activeDeck,
            },
          ]
        }
      }
      const cutoff = now - 24
      if (notesRef.current.length && notesRef.current[0].start_time < cutoff) {
        notesRef.current = notesRef.current.filter((note) => note.start_time >= cutoff)
      }
      if (performance.now() - lastPublish > 190) {
        lastPublish = performance.now()
        setNotes([...notesRef.current])
      }
      timer = requestAnimationFrame(tick)
    }
    timer = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(timer)
  }, [engine, enabled, activeDeck])

  return notes
}
