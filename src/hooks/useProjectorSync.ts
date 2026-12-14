import { useEffect, useRef, useState } from 'react'
import type { AudioEngine } from '../audio/engine'
import type { PartyTransition } from '../lib/partyApi'
import {
  buildSyncFrame,
  SYNC_CHANNEL,
  SYNC_STORAGE_KEY,
  type RemoteVisualEngine,
  type SyncFrame,
  type SyncHud,
} from '../lib/projectorSync'

function parseFrame(raw: unknown): SyncFrame | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<SyncFrame>
  if (!Array.isArray(value.frequencyData) || !Array.isArray(value.timeDomainData)) return null
  return value as SyncFrame
}

export function useProjectorBroadcaster(
  engine: AudioEngine,
  hud: SyncHud,
  transition: PartyTransition | null,
  qrUrl: string | null,
  enabled: boolean,
) {
  const hudRef = useRef(hud)
  const transitionRef = useRef(transition)
  const qrRef = useRef(qrUrl)
  hudRef.current = hud
  transitionRef.current = transition
  qrRef.current = qrUrl

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return
    let channel: BroadcastChannel | null = null
    try {
      channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(SYNC_CHANNEL) : null
    } catch {
      channel = null
    }
    let lastStorage = 0
    const send = () => {
      const frame = buildSyncFrame(engine, hudRef.current, transitionRef.current, qrRef.current)
      try {
        channel?.postMessage(frame)
      } catch {
        // The fallback below still carries the frame.
      }
      const now = Date.now()
      if (!channel || now - lastStorage > 100) {
        lastStorage = now
        try {
          window.localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(frame))
        } catch {
          // Private storage can be unavailable.
        }
      }
    }
    send()
    const timer = window.setInterval(send, 33)
    return () => {
      window.clearInterval(timer)
      channel?.close()
    }
  }, [engine, enabled])
}

export function useProjectorReceiver(remote: RemoteVisualEngine | null, enabled: boolean) {
  const [frame, setFrame] = useState<SyncFrame | null>(null)
  const lastUiRef = useRef(0)

  useEffect(() => {
    if (!enabled || !remote || typeof window === 'undefined') return
    let channel: BroadcastChannel | null = null
    const accept = (raw: unknown) => {
      const next = parseFrame(raw)
      if (!next) return
      remote.update(next)
      const now = Date.now()
      if (now - lastUiRef.current > 90) {
        lastUiRef.current = now
        setFrame(next)
      }
    }
    try {
      channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(SYNC_CHANNEL) : null
      if (channel) channel.onmessage = (event) => accept(event.data)
    } catch {
      channel = null
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === SYNC_STORAGE_KEY && event.newValue) {
        try {
          accept(JSON.parse(event.newValue))
        } catch {
          // ignore malformed fallback payload
        }
      }
    }
    window.addEventListener('storage', onStorage)
    try {
      const cached = window.localStorage.getItem(SYNC_STORAGE_KEY)
      if (cached) accept(JSON.parse(cached))
    } catch {
      // ignore
    }
    // When BroadcastChannel is unavailable, storage events are the fallback.
    const timer = channel
      ? 0
      : window.setInterval(() => {
          try {
            const cached = window.localStorage.getItem(SYNC_STORAGE_KEY)
            if (cached) {
              accept(JSON.parse(cached))
            }
          } catch {
            // ignore
          }
        }, 100)
    return () => {
      if (timer) window.clearInterval(timer)
      window.removeEventListener('storage', onStorage)
      channel?.close()
    }
  }, [remote, enabled])

  return frame
}
