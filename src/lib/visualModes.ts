export type VisualMode = 1 | 2 | 3 | 4

export interface VisualModeDef {
  id: VisualMode
  label: string
  short: string
  hint: string
}

export const VISUAL_MODES: VisualModeDef[] = [
  { id: 1, label: 'ORBITAL', short: 'ORB', hint: 'ROTATING BODIES / SUB GRAVITY' },
  { id: 2, label: 'CYBER GRID / LIDAR', short: 'LDR', hint: '3D SPECTRAL POINT CLOUD' },
  { id: 3, label: 'CRT GLITCH', short: 'CRT', hint: 'RGB SHIFT / KICK SCANLINES' },
  { id: 4, label: 'MINIMAL WAVE', short: 'MIN', hint: 'REDUCED SIGNAL FIELD' },
]

export function visualModeDef(mode: VisualMode): VisualModeDef {
  return VISUAL_MODES.find((item) => item.id === mode) ?? VISUAL_MODES[0]
}
