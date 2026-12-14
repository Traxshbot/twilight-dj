interface IconProps {
  size?: number
  className?: string
}

const base = {
  viewBox: '0 0 16 16',
  fill: 'none',
  xmlns: 'http://www.w3.org/2000/svg',
  'aria-hidden': true,
} as const

export function PlayIcon({ size = 12, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M5 3.1 12.2 8 5 12.9V3.1Z" fill="currentColor" />
    </svg>
  )
}

export function PauseIcon({ size = 12, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <rect x="4" y="3" width="2.6" height="10" fill="currentColor" />
      <rect x="9.4" y="3" width="2.6" height="10" fill="currentColor" />
    </svg>
  )
}

export function PrevIcon({ size = 12, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <rect x="3.2" y="3.2" width="1.7" height="9.6" fill="currentColor" />
      <path d="M12.8 3.5 6.2 8l6.6 4.5v-9Z" fill="currentColor" />
    </svg>
  )
}

export function NextIcon({ size = 12, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <rect x="11.1" y="3.2" width="1.7" height="9.6" fill="currentColor" />
      <path d="M3.2 3.5 9.8 8l-6.6 4.5v-9Z" fill="currentColor" />
    </svg>
  )
}

export function UploadIcon({ size = 10, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M8 10.8V2.9M5.2 5.8 8 3l2.8 2.8" stroke="currentColor" strokeWidth="1.2" />
      <path d="M3 10v2.7h10V10" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export function ChevronIcon({ size = 10, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M3.5 6 8 10.4 12.5 6" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export function PlusIcon({ size = 9, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  )
}

export function MinusIcon({ size = 9, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M3 8h10" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  )
}

export function ArrowIcon({ size = 11, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M2.5 8h10.4M9.5 4.6 12.9 8l-3.4 3.4" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  )
}

export function ResetIcon({ size = 10, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path
        d="M3.2 6.2A5 5 0 1 1 4 11.1"
        stroke="currentColor"
        strokeWidth="1.15"
        fill="none"
      />
      <path d="M3 2.8v3.7h3.7" stroke="currentColor" strokeWidth="1.15" fill="none" />
    </svg>
  )
}

export function CloseIcon({ size = 10, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export function DownloadIcon({ size = 10, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M8 2.8v8M5.2 8l2.8 2.8L10.8 8" stroke="currentColor" strokeWidth="1.2" />
      <path d="M3 12.4h10" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export function TrashIcon({ size = 10, className }: IconProps) {
  return (
    <svg {...base} width={size} height={size} className={className}>
      <path d="M3.5 4.5h9M6 4.5V3h4v1.5M5 6.5v5.2M8 6.5v5.2M11 6.5v5.2M4.2 4.5l.6 8.1h6.4l.6-8.1" stroke="currentColor" strokeWidth="1.05" fill="none" />
    </svg>
  )
}
