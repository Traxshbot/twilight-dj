import { useEffect, useRef, useState } from 'react'
import type { AudioEngine } from '../../audio/engine'
import { useCanvas } from '../../hooks/useCanvas'
import { bandEnergy, drawTinyText, PALETTE } from '../../lib/audioViz'
import { activeStemsAt, getMixTime, timelinePosition } from '../../lib/mixTimeline'
import type { MixTimeline, StemName } from '../../lib/aiMixApi'
import { cn } from '../../lib/cn'
import { Panel } from '../ui/Panel'

const STEMS = [
  { id: 'VOCAL', color: PALETTE.neon, band: [320, 3200] as const },
  { id: 'DRUMS', color: PALETTE.ink, band: [65, 160] as const },
  { id: 'BASS', color: '#C2185B', band: [38, 140] as const },
  { id: 'LEAD', color: PALETTE.blush, band: [1500, 9000] as const },
]

const INITIAL_STEPS = [true, false, true, false, true, true, false, true, true, false, true, false, true, true, false, true]

function StemMonitor({
  engine,
  active,
  onToggle,
  locked = false,
}: {
  engine: AudioEngine
  active: boolean[]
  onToggle: (index: number) => void
  locked?: boolean
}) {
  const fillRefs = useRef<Array<HTMLSpanElement | null>>([])
  const dotRefs = useRef<Array<HTMLSpanElement | null>>([])

  useEffect(() => {
    const analyser = engine.getAnalyser()
    const data = new Uint8Array(analyser.frequencyBinCount)
    let raf = 0
    const tick = () => {
      analyser.getByteFrequencyData(data)
      const sampleRate = engine.getSnapshot().sampleRate
      STEMS.forEach((stem, index) => {
        const level = active[index] ? bandEnergy(data, sampleRate, stem.band[0], stem.band[1]) : 0
        const fill = fillRefs.current[index]
        if (fill) fill.style.width = `${Math.min(100, level * 270)}%`
        const dot = dotRefs.current[index]
        if (dot) {
          dot.style.opacity = active[index] ? String(0.35 + Math.min(0.65, level * 2.4)) : '0.15'
        }
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [engine, active])

  return (
    <div className="grid grid-cols-2 gap-x-2 gap-y-[2px]">
      {STEMS.map((stem, index) => (
        <button
          key={stem.id}
          type="button"
          onClick={() => onToggle(index)}
          disabled={locked}
          aria-pressed={active[index]}
          className="group text-left disabled:cursor-default"
          title={locked ? `${stem.id} activity is driven by the render timeline` : `${active[index] ? 'Hide' : 'Show'} ${stem.id} activity`}
          aria-label={locked ? `${stem.id} activity from the render timeline` : `${active[index] ? 'Hide' : 'Show'} ${stem.id} activity`}
        >
          <span className="flex items-center gap-1">
            <span
              ref={(node) => {
                dotRefs.current[index] = node
              }}
              className="h-[4px] w-[4px] shrink-0 transition-opacity"
              style={{ background: stem.color }}
            />
            <span
              className={cn(
                'text-[6px] font-medium tracking-[0.09em] transition-colors',
                active[index] ? 'text-ink' : 'text-muted/60',
              )}
            >
              {stem.id}
            </span>
          </span>
          <span className="mt-[2px] block h-[2px] w-full bg-line/70">
            <span
              ref={(node) => {
                fillRefs.current[index] = node
              }}
              className="block h-full w-0 transition-[width] duration-75"
              style={{ background: stem.color }}
            />
          </span>
        </button>
      ))}
    </div>
  )
}

export function RadialSequencer({
  engine,
  timeline,
}: {
  engine: AudioEngine
  timeline?: MixTimeline | null
}) {
  const [pattern, setPattern] = useState<boolean[]>(INITIAL_STEPS)
  const [stems, setStems] = useState([true, true, true, true])
  const [timelineStems, setTimelineStems] = useState([true, true, true, true])
  const [readout, setReadout] = useState({ bpm: 124, step: 0, beat: 1, bar: 1 })
  const pointerRef = useRef({ x: -1, y: -1 })

  const shownStems = timeline ? timelineStems : stems

  useEffect(() => {
    if (!timeline) return
    const tick = () => {
      const active = activeStemsAt(timeline, getMixTime(engine, timeline))
      const next = STEMS.map((stem) => active[stem.id as StemName])
      setTimelineStems((current) =>
        current.length === next.length && current.every((value, index) => value === next[index])
          ? current
          : next,
      )
    }
    tick()
    const timer = window.setInterval(tick, 300)
    return () => window.clearInterval(timer)
  }, [engine, timeline])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (timeline) {
        const pos = timelinePosition(engine, timeline)
        setReadout({
          bpm: pos.bpm,
          step: Math.floor(pos.step16) + 1,
          beat: pos.beat,
          bar: pos.bar,
        })
      } else {
        const info = engine.getBeatInfo()
        setReadout({
          bpm: info.bpm,
          step: Math.floor(info.step16) + 1,
          beat: Math.floor(info.beatInBar) + 1,
          bar: info.bar + 1,
        })
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [engine, timeline])

  const canvasRef = useCanvas((ctx, width, height) => {
    const demoInfo = engine.getBeatInfo()
    const position = timeline ? timelinePosition(engine, timeline) : null
    const info = position
      ? {
          bpm: position.bpm,
          step16: position.step16,
          beatInBar: position.beat - 1 + position.phase,
          bar: position.bar - 1,
          playing: position.playing,
        }
      : {
          bpm: demoInfo.bpm,
          step16: demoInfo.step16,
          beatInBar: demoInfo.beatInBar,
          bar: demoInfo.bar,
          playing: demoInfo.playing,
        }
    const cx = width / 2
    const cy = height / 2
    const R = Math.max(8, Math.min(width, height) / 2 - 12)
    const arcRadius = R * 0.84
    const stepCount = 16
    const currentFloat = info.step16
    const arrowAngle = -Math.PI / 2 + (currentFloat / stepCount) * Math.PI * 2
    const currentStep = Math.floor(currentFloat) % stepCount

    ctx.fillStyle = PALETTE.panel
    ctx.fillRect(0, 0, width, height)

    // Circular construction grid.
    ctx.strokeStyle = 'rgba(26,26,26,0.1)'
    ctx.lineWidth = 1
    for (const ratio of [1, 0.84, 0.62, 0.34]) {
      ctx.beginPath()
      ctx.arc(cx, cy, R * ratio, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(26,26,26,0.07)'
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI / 4) * i - Math.PI / 2
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(angle) * R * 0.3, cy + Math.sin(angle) * R * 0.3)
      ctx.lineTo(cx + Math.cos(angle) * R, cy + Math.sin(angle) * R)
      ctx.stroke()
    }

    // Beat quadrants.
    ctx.strokeStyle = 'rgba(26,26,26,0.26)'
    for (let i = 0; i < 4; i++) {
      const angle = (Math.PI / 2) * i - Math.PI / 2
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(angle) * R * 0.62, cy + Math.sin(angle) * R * 0.62)
      ctx.lineTo(cx + Math.cos(angle) * R, cy + Math.sin(angle) * R)
      ctx.stroke()
    }
    for (let beat = 0; beat < 4; beat++) {
      const angle = (Math.PI / 2) * beat - Math.PI / 2 + Math.PI / 4
      const activeBeat = Math.floor(info.beatInBar) === beat
      drawTinyText(
        ctx,
        String(beat + 1),
        cx + Math.cos(angle) * R * 0.73,
        cy + Math.sin(angle) * R * 0.73,
        activeBeat ? PALETTE.neon : PALETTE.muted,
        'center',
      )
    }

    // Step arcs.
    const stepAngle = (Math.PI * 2) / stepCount
    pattern.forEach((active, index) => {
      const centerAngle = -Math.PI / 2 + stepAngle * index
      const start = centerAngle - stepAngle * 0.28
      const end = centerAngle + stepAngle * 0.28
      ctx.beginPath()
      ctx.arc(cx, cy, arcRadius, start, end)
      ctx.strokeStyle = active
        ? index === currentStep
          ? PALETTE.ink
          : PALETTE.neon
        : 'rgba(26,26,26,0.2)'
      ctx.lineWidth = active ? (index % 4 === 0 ? 4.5 : 2.6) : 1
      ctx.stroke()

      const dotX = cx + Math.cos(centerAngle) * (arcRadius + 9)
      const dotY = cy + Math.sin(centerAngle) * (arcRadius + 9)
      ctx.beginPath()
      ctx.arc(dotX, dotY, index % 4 === 0 ? 1.7 : 1, 0, Math.PI * 2)
      ctx.fillStyle = index === currentStep ? PALETTE.ink : 'rgba(26,26,26,0.22)'
      ctx.fill()
    })

    // Active quadrant wash.
    const beatIndex = Math.floor(info.beatInBar)
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.arc(cx, cy, R * 0.98, -Math.PI / 2 + beatIndex * (Math.PI / 2), -Math.PI / 2 + (beatIndex + 1) * (Math.PI / 2))
    ctx.closePath()
    ctx.fillStyle = 'rgba(230,30,110,0.035)'
    ctx.fill()

    // Hand / playhead arrow.
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(arrowAngle) * R * 0.2, cy + Math.sin(arrowAngle) * R * 0.2)
    ctx.lineTo(cx + Math.cos(arrowAngle) * (R * 0.95), cy + Math.sin(arrowAngle) * (R * 0.95))
    ctx.strokeStyle = PALETTE.ink
    ctx.lineWidth = 1
    ctx.stroke()
    const tipX = cx + Math.cos(arrowAngle) * (R * 0.95)
    const tipY = cy + Math.sin(arrowAngle) * (R * 0.95)
    ctx.beginPath()
    ctx.moveTo(
      cx + Math.cos(arrowAngle + 0.16) * (R * 0.86),
      cy + Math.sin(arrowAngle + 0.16) * (R * 0.86),
    )
    ctx.lineTo(tipX, tipY)
    ctx.lineTo(
      cx + Math.cos(arrowAngle - 0.16) * (R * 0.86),
      cy + Math.sin(arrowAngle - 0.16) * (R * 0.86),
    )
    ctx.closePath()
    ctx.fillStyle = PALETTE.neon
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, cy, 2.4, 0, Math.PI * 2)
    ctx.fillStyle = PALETTE.ink
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, cy, 6.2, 0, Math.PI * 2)
    ctx.strokeStyle = PALETTE.lineStrong
    ctx.lineWidth = 0.8
    ctx.stroke()

    drawTinyText(ctx, 'SEQ 01 / 16', 6, height - 7, PALETTE.muted)
    drawTinyText(
      ctx,
      `BAR ${String(info.bar + 1).padStart(2, '0')} / BEAT ${beatIndex + 1} / STEP ${String(currentStep + 1).padStart(2, '0')}`,
      width - 6,
      height - 7,
      PALETTE.muted,
      'right',
    )
    drawTinyText(
      ctx,
      info.playing ? 'RUN' : 'HOLD',
      width - 6,
      7,
      info.playing ? PALETTE.neon : PALETTE.muted,
      'right',
    )
    drawTinyText(ctx, 'RADIAL / 4-4', 6, 7, PALETTE.muted)

    if (pointerRef.current.x >= 0) {
      const dx = pointerRef.current.x - cx
      const dy = pointerRef.current.y - cy
      const distance = Math.sqrt(dx * dx + dy * dy)
      if (distance >= R * 0.65 && distance <= R * 1.1) {
        ctx.beginPath()
        ctx.arc(
          cx,
          cy,
          arcRadius,
          Math.atan2(dy, dx) - 0.13,
          Math.atan2(dy, dx) + 0.13,
        )
        ctx.strokeStyle = 'rgba(26,26,26,0.35)'
        ctx.lineWidth = 1.5
        ctx.stroke()
      }
    }
  })

  const toggleStem = (index: number) => {
    setStems((current) => current.map((value, i) => (i === index ? !value : value)))
  }

  return (
    <Panel
      index="07"
      title="RADIAL SEQ"
      sub={timeline ? '/ RENDER · REAL BAR' : '/ 16 STEPS'}
      aside={
        <>
          {timeline ? (
            <span className="border border-neon px-1 py-[1px] text-[6px] font-semibold tracking-[0.1em] text-neon">
              RENDER
            </span>
          ) : (
            <span className="hidden 2xl:inline">1 — 2 — 3 — 4</span>
          )}
          <span className={cn('live-dot', readout.step > 0 && 'is-live')} />
        </>
      }
    >
      <div className="flex h-full min-h-0">
        <div className="relative min-w-0 flex-1">
          <canvas
            ref={canvasRef}
            className="h-full w-full cursor-crosshair"
            aria-label={timeline ? 'Render radial bar and stem activity sequencer' : 'Radial 16 step sequencer'}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              pointerRef.current = {
                x: event.clientX - rect.left,
                y: event.clientY - rect.top,
              }
            }}
            onPointerLeave={() => {
              pointerRef.current = { x: -1, y: -1 }
            }}
            onPointerDown={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              const x = event.clientX - rect.left
              const y = event.clientY - rect.top
              const cx = rect.width / 2
              const cy = rect.height / 2
              const dx = x - cx
              const dy = y - cy
              const distance = Math.sqrt(dx * dx + dy * dy)
              const R = Math.min(rect.width, rect.height) / 2 - 12
              if (distance < R * 0.62 || distance > R * 1.16) return
              const angle = (Math.atan2(dy, dx) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2)
              const step = Math.floor((angle / (Math.PI * 2)) * 16) % 16
              setPattern((current) => current.map((value, index) => (index === step ? !value : value)))
              engine.previewNote(52 + (step % 8), 0.06)
            }}
          />
        </div>
        <div className="flex w-[152px] shrink-0 flex-col justify-between border-l border-line px-2 py-1.5">
          <div className="flex items-end justify-between">
            <div>
              <div className="text-[6px] tracking-[0.13em] text-muted">TEMPO</div>
              <div className="mt-[1px] flex items-baseline gap-1">
                <span className="font-display text-[16px] leading-none tracking-[-0.04em]">
                  {timeline ? readout.bpm.toFixed(1) : readout.bpm.toFixed(0)}
                </span>
                <span className="text-[5.5px] tracking-[0.1em] text-muted">BPM</span>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[6px] tracking-[0.13em] text-muted">POSITION</div>
              <div className="mt-[1px] text-tabular text-[8px] font-medium">
                {timeline
                  ? `BAR ${String(readout.bar).padStart(2, '0')} · ${String(readout.beat).padStart(2, '0')}`
                  : `${String(readout.beat).padStart(2, '0')} · ${String(readout.step).padStart(2, '0')}`}
              </div>
            </div>
          </div>
          <div>
            <div className="mb-[2px] flex items-center justify-between">
              <span className="text-[6px] tracking-[0.13em] text-muted">
                STEMS {timeline ? '/ AUTO' : ''}
              </span>
              <span className="text-[5.5px] tracking-[0.1em] text-neon">
                {shownStems.filter(Boolean).length}/4 ACTIVE
              </span>
            </div>
            <StemMonitor
              engine={engine}
              active={shownStems}
              onToggle={toggleStem}
              locked={Boolean(timeline)}
            />
          </div>
        </div>
      </div>
    </Panel>
  )
}
