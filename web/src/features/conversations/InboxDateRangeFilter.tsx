import { useState } from 'react'
import { Button } from '@/shared/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/shadcn/popover'
import { InboxDateRangeCalendar, inboxDateRangeLabel } from './InboxDateRangeCalendar'

export type InboxDatePreset = '7d' | '30d'
export type InboxDateRange = 'default' | 'all' | 'custom' | InboxDatePreset

export const INBOX_DATE_PRESETS: Record<InboxDatePreset, string> = {
  '7d': 'Últimos 7 días',
  '30d': 'Últimos 30 días',
}

const OPTIONS: InboxDateRange[] = ['default', '7d', '30d', 'all', 'custom']

export function InboxDateRangeFilter({
  range,
  from,
  to,
  searching = false,
  onChange,
}: {
  range: InboxDateRange
  from: string
  to: string
  searching?: boolean
  onChange: (range: InboxDateRange, from?: string, to?: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [editingCustom, setEditingCustom] = useState(false)
  const labels: Record<InboxDateRange, string> = {
    ...INBOX_DATE_PRESETS,
    default: searching ? 'Últimos 30 días (búsqueda)' : 'Últimos 15 días',
    all: 'Todo el historial',
    custom: 'Personalizado',
  }
  const label = range === 'custom'
    ? inboxDateRangeLabel(from, to) || 'Elegir fechas'
    : labels[range]

  function apply(next: InboxDateRange, nextFrom?: string, nextTo?: string) {
    onChange(next, nextFrom, nextTo)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={(next) => {
      if (next) setEditingCustom(range === 'custom')
      setOpen(next)
    }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Rango de fechas del último mensaje, ${label}`}
          className="inbox-filter-control flex w-full items-center justify-between gap-2 text-left"
        >
          {label}
          <span aria-hidden="true" className="text-muted">▾</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        aria-label="Rango de fechas del último mensaje"
        className="max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] space-y-3 overflow-y-auto"
      >
        <div role="group" aria-label="Opciones de rango" className="flex flex-wrap gap-1.5">
          {OPTIONS.map((option) => {
            const selected = option === (editingCustom ? 'custom' : range)
            return (
              <Button
                key={option}
                variant={selected ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={selected}
                onClick={() => option === 'custom' ? setEditingCustom(true) : apply(option)}
              >
                {labels[option]}
              </Button>
            )
          })}
        </div>
        {open && editingCustom ? (
          <InboxDateRangeCalendar from={from} to={to} onApply={(start, end) => apply('custom', start, end)} />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
