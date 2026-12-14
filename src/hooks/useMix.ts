import { useSyncExternalStore } from 'react'
import type { AudioEngine } from '../audio/engine'

export function useMix(engine: AudioEngine) {
  return useSyncExternalStore(engine.subscribeMix, engine.getMix, engine.getMix)
}
