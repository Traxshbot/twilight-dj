import { VISUAL_MODES, type VisualMode } from '../../lib/visualModes'
import { cn } from '../../lib/cn'

export function VisualModePicker({
  value,
  onChange,
  compact = false,
}: {
  value: VisualMode
  onChange: (mode: VisualMode) => void
  compact?: boolean
}) {
  return (
    <div className="flex items-center gap-1">
      {!compact && <span className="text-[6px] tracking-[0.12em] text-muted">MODE</span>}
      <div className="seg h-[16px]">
        {VISUAL_MODES.map((mode) => (
          <button
            key={mode.id}
            type="button"
            className={cn('!h-[16px] !min-w-[22px] !px-1 !text-[6px]', value === mode.id && 'is-on')}
            onClick={() => onChange(mode.id)}
            title={`MODE 0${mode.id}: ${mode.label} — ${mode.hint}`}
            aria-label={`MODE 0${mode.id}: ${mode.label}`}
            aria-pressed={value === mode.id}
          >
            0{mode.id}
          </button>
        ))}
      </div>
    </div>
  )
}
