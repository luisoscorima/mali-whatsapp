import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/shared/ui/shadcn/button'

const todayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' })
const monthFormatter = new Intl.DateTimeFormat('es-PE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dateFormatter = new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeZone: 'UTC' })
const dayFormatter = new Intl.DateTimeFormat('es-PE', { dateStyle: 'full', timeZone: 'UTC' })
const weekdays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const firstDate = '0001-01-01'
const lastDate = '9999-12-31'

type Bounds = { from: string; to: string }
type SelectionMode = 'between' | 'from' | 'to'

function utcDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`)
}

function isCalendarDate(value: string): boolean {
  const date = utcDate(value)
  return value >= firstDate && value <= lastDate &&
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function shiftDate(value: string, days: number, months = 0): string {
  const date = utcDate(value)
  if (months) {
    const day = date.getUTCDate()
    date.setUTCMonth(date.getUTCMonth() + months + 1, 0)
    date.setUTCDate(Math.min(day, date.getUTCDate()))
  }
  date.setUTCDate(date.getUTCDate() + days)
  if (date < utcDate(firstDate)) return firstDate
  if (date > utcDate(lastDate)) return lastDate
  return date.toISOString().slice(0, 10)
}

export function inboxDateRangeLabel(from: string, to: string): string {
  const start = isCalendarDate(from) ? dateFormatter.format(utcDate(from)) : ''
  const end = isCalendarDate(to) ? dateFormatter.format(utcDate(to)) : ''
  if (start && end) return from === to ? start : `${start} – ${end}`
  if (start) return `Desde ${start}`
  if (end) return `Hasta ${end}`
  return ''
}

export function InboxDateRangeCalendar({ from, to, onApply }: Bounds & { onApply: (from: string, to: string) => void }) {
  const monthId = useId()
  const activeDayRef = useRef<HTMLButtonElement>(null)
  const moveFocus = useRef(false)
  const today = todayFormatter.format(new Date())
  const [bounds, setBounds] = useState<Bounds>(() => ({
    from: isCalendarDate(from) ? from : '',
    to: isCalendarDate(to) ? to : '',
  }))
  const [mode, setMode] = useState<SelectionMode>(() => {
    if (bounds.from && !bounds.to) return 'from'
    if (bounds.to && !bounds.from) return 'to'
    return 'between'
  })
  const [activeDate, setActiveDate] = useState(() => bounds.from || bounds.to || today)
  const month = activeDate.slice(0, 7)
  const monthStart = utcDate(`${month}-01`)
  const offset = (monthStart.getUTCDay() + 6) % 7
  const monthEnd = new Date(monthStart)
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0)
  const lastDay = monthEnd.getUTCDate()
  const weekCount = Math.ceil((offset + lastDay) / 7)
  const canApply = mode === 'between'
    ? Boolean(bounds.from && bounds.to && bounds.from <= bounds.to)
    : Boolean(bounds[mode])
  const choosingEnd = mode === 'between' && bounds.from && !bounds.to

  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    activeDayRef.current?.focus()
  }, [activeDate])

  function changeMode(next: SelectionMode) {
    setMode(next)
    if (next === 'from') setBounds({ from: bounds.from || bounds.to, to: '' })
    if (next === 'to') setBounds({ from: '', to: bounds.to || bounds.from })
    if (next === 'between') setBounds({ from: bounds.from || bounds.to, to: '' })
  }

  function chooseDay(value: string) {
    setActiveDate(value)
    if (mode === 'from') setBounds({ from: value, to: '' })
    else if (mode === 'to') setBounds({ from: '', to: value })
    else if (!choosingEnd) setBounds({ from: value, to: '' })
    else if (value < bounds.from) setBounds({ from: value, to: bounds.from })
    else setBounds({ from: bounds.from, to: value })
  }

  function moveDay(event: KeyboardEvent<HTMLButtonElement>, value: string) {
    const weekday = (utcDate(value).getUTCDay() + 6) % 7
    let next: string
    switch (event.key) {
      case 'ArrowLeft': next = shiftDate(value, -1); break
      case 'ArrowRight': next = shiftDate(value, 1); break
      case 'ArrowUp': next = shiftDate(value, -7); break
      case 'ArrowDown': next = shiftDate(value, 7); break
      case 'Home': next = shiftDate(value, -weekday); break
      case 'End': next = shiftDate(value, 6 - weekday); break
      case 'PageUp': next = shiftDate(value, 0, event.shiftKey ? -12 : -1); break
      case 'PageDown': next = shiftDate(value, 0, event.shiftKey ? 12 : 1); break
      default: return
    }
    event.preventDefault()
    if (next === activeDate) return
    moveFocus.current = true
    setActiveDate(next)
  }

  return (
    <div className="space-y-2">
      <select
        className="inbox-filter-control w-full"
        aria-label="Límites del rango personalizado"
        value={mode}
        onChange={(event) => changeMode(event.target.value as SelectionMode)}
      >
        <option value="between">Entre dos fechas</option>
        <option value="from">Desde una fecha</option>
        <option value="to">Hasta una fecha</option>
      </select>
      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" size="icon-sm" aria-label="Mes anterior" disabled={month === '0001-01'}
          onClick={() => setActiveDate(shiftDate(activeDate, 0, -1))}>
          <span aria-hidden="true">‹</span>
        </Button>
        <span id={monthId} aria-live="polite" className="text-sm font-medium capitalize">
          {monthFormatter.format(monthStart)}
        </span>
        <Button variant="outline" size="icon-sm" aria-label="Mes siguiente" disabled={month === '9999-12'}
          onClick={() => setActiveDate(shiftDate(activeDate, 0, 1))}>
          <span aria-hidden="true">›</span>
        </Button>
      </div>
      <table role="grid" aria-labelledby={monthId} aria-multiselectable={mode === 'between'} className="w-full table-fixed text-center text-sm">
        <thead>
          <tr>
            {weekdays.map((day) => (
              <th key={day} scope="col" abbr={day} className="pb-1 text-xs font-medium text-muted">{day.slice(0, 2)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: weekCount }, (_, week) => (
            <tr key={week}>
              {weekdays.map((weekday, index) => {
                const day = week * 7 + index + 1 - offset
                if (day < 1 || day > lastDay) return <td key={weekday} />
                const value = `${month}-${String(day).padStart(2, '0')}`
                const endpoint = value === bounds.from || value === bounds.to
                const inRange = value > bounds.from && value < bounds.to && Boolean(bounds.from)
                const active = value === activeDate
                return (
                  <td key={weekday} role="gridcell" aria-selected={endpoint || inRange} className={inRange ? 'bg-accent-soft' : undefined}>
                    <button
                      ref={active ? activeDayRef : undefined}
                      type="button"
                      aria-label={dayFormatter.format(utcDate(value))}
                      aria-current={value === today ? 'date' : undefined}
                      tabIndex={active ? 0 : -1}
                      onFocus={() => setActiveDate(value)}
                      onClick={() => chooseDay(value)}
                      onKeyDown={(event) => moveDay(event, value)}
                      className={cn(
                        'h-8 w-full rounded-md hover:bg-accent-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                        endpoint && 'bg-accent-soft font-semibold text-accent-ink ring-1 ring-inset ring-accent',
                        value === today && 'underline underline-offset-2',
                      )}
                    >
                      {day}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p role="status" className="text-sm">
        {canApply ? inboxDateRangeLabel(bounds.from, bounds.to) : choosingEnd ? 'Elige la fecha final.' : 'Elige una fecha.'}
      </p>
      <Button size="sm" disabled={!canApply} onClick={() => onApply(bounds.from, bounds.to)}>Aplicar</Button>
    </div>
  )
}
