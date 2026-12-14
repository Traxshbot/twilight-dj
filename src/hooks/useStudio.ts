import { getEngine } from '../audio/engine'
import { useSyncExternalStore } from 'react'

const engine = getEngine()

export function useStudio() {
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot)
  return { engine, snapshot }
}
