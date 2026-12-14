type DesktopApi = {
  open_visualizer?: () => unknown
  close_window?: () => unknown
  toggle_fullscreen?: () => unknown
  is_desktop?: () => unknown
}

type DesktopWindow = Window & {
  pywebview?: {
    api?: DesktopApi
  }
}

function desktopApi(): DesktopApi | null {
  if (typeof window === 'undefined') return null
  return (window as DesktopWindow).pywebview?.api ?? null
}

export function hasDesktopBridge() {
  return Boolean(desktopApi())
}

export function openProjectorWindow() {
  const api = desktopApi()
  if (api?.open_visualizer) {
    void Promise.resolve(api.open_visualizer()).catch(() => undefined)
    return
  }
  const popup = window.open(
    '/visualizer?projector=1',
    'twilight-projector',
    'popup=yes,width=1280,height=720',
  )
  popup?.focus()
}

export function isProjectorWindow() {
  if (typeof window === 'undefined') return false
  return window.name === 'twilight-projector' || new URLSearchParams(window.location.search).has('projector')
}

export function closeProjectorWindow(): boolean {
  if (!isProjectorWindow()) return false
  const api = desktopApi()
  if (api?.close_window) {
    void Promise.resolve(api.close_window()).catch(() => undefined)
    return true
  }
  window.close()
  return true
}
