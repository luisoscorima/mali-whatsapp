export type InboxDatePreset = '7d' | '30d'
export type InboxDateRange = 'default' | 'all' | 'custom' | InboxDatePreset

export const INBOX_DATE_PRESETS: Record<InboxDatePreset, string> = {
  '7d': 'Últimos 7 días',
  '30d': 'Últimos 30 días',
}

const OPTIONS: Array<{ value: InboxDateRange; label: string }> = [
  { value: 'default', label: 'Últimos 15 días' },
  { value: '7d', label: INBOX_DATE_PRESETS['7d'] },
  { value: '30d', label: INBOX_DATE_PRESETS['30d'] },
  { value: 'all', label: 'Todo el historial' },
  { value: 'custom', label: 'Personalizado' },
]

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
  return (
    <div className="space-y-2">
      <select
        className="inbox-filter-control w-full text-sm"
        aria-label="Rango de fechas del último mensaje"
        value={range}
        onChange={(event) => {
          const next = event.target.value as InboxDateRange
          if (next === 'custom') onChange('custom', from, to)
          else onChange(next)
        }}
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.value === 'default' && searching
              ? 'Últimos 30 días (búsqueda)'
              : option.label}
          </option>
        ))}
      </select>
      {range === 'custom' ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="muted flex items-center gap-1">
            Desde
            <input
              type="date"
              value={from}
              onChange={(event) => onChange('custom', event.target.value, to)}
              className="rounded border border-line bg-surface px-1 py-0.5 text-ink"
              aria-label="Fecha desde último mensaje"
            />
          </label>
          <label className="muted flex items-center gap-1">
            Hasta
            <input
              type="date"
              value={to}
              onChange={(event) => onChange('custom', from, event.target.value)}
              className="rounded border border-line bg-surface px-1 py-0.5 text-ink"
              aria-label="Fecha hasta último mensaje"
            />
          </label>
        </div>
      ) : null}
    </div>
  )
}
