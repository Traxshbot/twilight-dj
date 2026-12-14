import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

interface PanelProps {
  index: string
  title: string
  sub?: string
  aside?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}

export function Panel({ index, title, sub, aside, children, className, bodyClassName }: PanelProps) {
  return (
    <section className={cn('panel', className)}>
      <header className="panel-head">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="panel-index">{index}</span>
          <h2 className="panel-title">{title}</h2>
          <span className="panel-sub">{sub}</span>
        </div>
        {aside && <div className="panel-side">{aside}</div>}
      </header>
      <div className={cn('panel-body', bodyClassName)}>{children}</div>
    </section>
  )
}

export function LegendDot({ tone = 'ink' }: { tone?: 'ink' | 'neon' | 'blush' | 'muted' }) {
  const color =
    tone === 'neon'
      ? 'bg-neon'
      : tone === 'blush'
        ? 'bg-blush'
        : tone === 'muted'
          ? 'bg-line-strong'
          : 'bg-ink'
  return <span className={cn('inline-block h-[5px] w-[5px] shrink-0', color)} />
}
