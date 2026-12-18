import { useMemo, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/shadcn/popover'
import { useTheme } from '@/shared/theme/useTheme'
import { segmentFilterPillStyle } from './segmentColors'
import {
  SEGMENT_NONE,
  type SegmentFilterOption,
} from './SegmentFilterChips'

export type { SegmentFilterOption }

type SegmentFilterSelectProps = {
  segments: SegmentFilterOption[]
  selectedSlugs: string[]
  onToggle: (slug: string) => void
  onClearAll: () => void
  /** Si se pasa, cada fila muestra Incluir / Excluir en la misma lista. */
  excludedSlugs?: string[]
  onToggleExclude?: (slug: string) => void
  onClearExclude?: () => void
  showNoneOption?: boolean
  /** filter = lista/inbox; form = crear/editar contacto */
  variant?: 'filter' | 'form'
  /** Trigger más estrecho para compartir fila con el buscador */
  compact?: boolean
  disabled?: boolean
  className?: string
  emptyLabel?: string
  ariaLabel?: string
  /** Qué se filtra (botón y buscador); por defecto «Segmentos». Asesores y estados reutilizan esta lista. */
  noun?: string
}

function triggerLabel(
  segments: SegmentFilterOption[],
  selectedSlugs: string[],
  variant: 'filter' | 'form',
  compact: boolean,
  excludeCount: number,
  noun: string,
): string {
  if (selectedSlugs.length === 0) {
    if (excludeCount > 0) {
      const excl = excludeCount === 1 ? '1 excl.' : `${excludeCount} excl.`
      if (variant === 'form') return excl
      return compact ? excl : `${noun}: ${excl}`
    }
    if (variant === 'form') return `Elegir ${noun.toLowerCase()}…`
    return compact ? noun : `${noun}: Todos`
  }
  const noneActive = selectedSlugs.includes(SEGMENT_NONE)
  const active = segments.filter((s) => selectedSlugs.includes(s.slug))
  const parts = [
    ...active.map((s) => s.group ? s.group + ' · ' + s.label : s.label),
    ...(noneActive ? ['Sin segmento'] : []),
  ]
  const prefix = variant === 'form' || compact ? '' : `${noun}: `
  const base = parts.length <= 2 ? `${prefix}${parts.join(', ')}` : `${prefix}${parts.length} seleccionados`
  if (excludeCount <= 0) return base
  return `${base} · ${excludeCount} excl.`
}

export function SegmentFilterSelect({
  segments,
  selectedSlugs,
  onToggle,
  onClearAll,
  excludedSlugs,
  onToggleExclude,
  onClearExclude,
  showNoneOption = true,
  variant = 'filter',
  compact = false,
  disabled = false,
  className = '',
  emptyLabel,
  ariaLabel,
  noun = 'Segmentos',
}: SegmentFilterSelectProps) {
  const { theme } = useTheme()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const dual = Boolean(onToggleExclude)
  const excludeCount = excludedSlugs?.length ?? 0
  const hasSelection = selectedSlugs.length > 0 || excludeCount > 0
  const label = !hasSelection && emptyLabel
    ? emptyLabel
    : triggerLabel(segments, selectedSlugs, variant, compact, excludeCount, noun)
  const noneActive = selectedSlugs.includes(SEGMENT_NONE)
  const clearLabel = variant === 'form' ? 'Ninguno' : 'Todos'
  const effectiveShowNone = variant === 'form' ? false : showNoneOption

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return segments
    return segments.filter(
      (s) =>
        s.label.toLowerCase().includes(q) || s.slug.toLowerCase().includes(q) || Boolean(s.group?.toLowerCase().includes(q)),
    )
  }, [segments, query])

  const ordered = [...filtered].sort((a, b) => {
    const rank = (group?: string) => {
      if (!group) return 2
      if (group === 'General') return 0
      return 1
    }
    return (
      rank(a.group) - rank(b.group) ||
      (a.group ?? '').localeCompare(b.group ?? '', 'es') ||
      a.label.localeCompare(b.label, 'es')
    )
  })
  const showNoneInList =
    effectiveShowNone &&
    (!query.trim() ||
      'sin segmento'.includes(query.trim().toLowerCase()) ||
      'none'.includes(query.trim().toLowerCase()))

  function clearAll() {
    onClearAll()
    onClearExclude?.()
    if (variant === 'filter') setOpen(false)
  }

  return (
    <div className={className.trim() || undefined}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (disabled) return
          setOpen(next)
          if (!next) setQuery('')
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            className={`inbox-filter-control flex items-center justify-between gap-2 text-left disabled:opacity-60 ${
              compact ? 'w-auto max-w-[7.5rem] shrink-0' : 'w-full'
            } ${hasSelection ? 'inbox-filter-control--active' : ''}`}
            aria-label={
              ariaLabel ?? (variant === 'form' ? 'Seleccionar segmentos' : 'Filtrar por segmento')
            }
            title={
              !emptyLabel && variant === 'filter' && hasSelection
                ? `Unión: resultados en cualquiera de los ${noun.toLowerCase()} seleccionados`
                : label
            }
          >
            <span className="min-w-0 truncate">
              {label}
            </span>
            <span className="shrink-0 text-muted" aria-hidden>
              ▾
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className={`${dual ? 'w-80' : 'w-72'} p-2`}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Buscar en ${noun.toLowerCase()}…`}
            className="inbox-search-input mb-2"
            autoFocus
          />
          <div className="mb-1 flex gap-1">
            <button
              type="button"
              className={`rounded-md px-2 py-1 text-xs ${
                !hasSelection
                  ? 'bg-accent-soft font-semibold text-accent'
                  : 'hover:bg-surface'
              }`}
              onClick={clearAll}
            >
              {clearLabel}
            </button>
          </div>
          <ul className="max-h-56 overflow-y-auto text-sm" aria-label={noun}>
            {dual ? (
              // Encabezado dentro de la lista: mismo ancho que las filas aunque aparezca la barra de scroll.
              <li aria-hidden className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 bg-surface-strong px-2 pb-1 text-xs font-medium text-muted">
                <span />
                <span className="min-w-11 text-center">Incluir</span>
                <span className="min-w-11 text-center">Excluir</span>
              </li>
            ) : null}
            {showNoneInList ? (
              <li>
                {dual ? (
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface">
                    <span
                      className="min-w-0 rounded px-1.5 py-0.5 text-xs"
                      style={segmentFilterPillStyle('slate', theme, noneActive)}
                    >
                      Sin segmento
                    </span>
                    <label className="flex min-h-9 min-w-11 cursor-pointer items-center justify-center">
                      <span className="sr-only">Incluir sin segmento</span>
                      <input
                        type="checkbox"
                        checked={noneActive}
                        onChange={() => onToggle(SEGMENT_NONE)}
                      />
                    </label>
                    <span className="min-w-11" aria-hidden />
                  </div>
                ) : (
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface">
                    <input
                      type="checkbox"
                      checked={noneActive}
                      onChange={() => onToggle(SEGMENT_NONE)}
                    />
                    <span
                      className="rounded px-1.5 py-0.5 text-xs"
                      style={segmentFilterPillStyle('slate', theme, noneActive)}
                    >
                      Sin segmento
                    </span>
                  </label>
                )}
              </li>
            ) : null}
            {ordered.map((seg, index) => {
              const included = selectedSlugs.includes(seg.slug)
              const excluded = Boolean(excludedSlugs?.includes(seg.slug))
              const groupHeader = seg.group && (index === 0 || ordered[index - 1].group !== seg.group)
                ? <div className="mt-3 mb-1 border-t border-line px-2 pt-2 text-xs font-bold text-muted">{seg.group}</div>
                : null
              if (dual) {
                return (
                  <li key={seg.slug}>
                    {groupHeader}
                    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface">
                      <span
                        className="min-w-0 rounded px-1.5 py-0.5 text-xs"
                        style={segmentFilterPillStyle(
                          seg.color_key ?? 'slate',
                          theme,
                          included || excluded,
                        )}
                      >
                        {seg.label}
                      </span>
                      <label className="flex min-h-9 min-w-11 cursor-pointer items-center justify-center">
                        <span className="sr-only">Incluir {seg.label}</span>
                        <input
                          type="checkbox"
                          checked={included}
                          onChange={() => onToggle(seg.slug)}
                        />
                      </label>
                      <label className="flex min-h-9 min-w-11 cursor-pointer items-center justify-center">
                        <span className="sr-only">Excluir {seg.label}</span>
                        <input
                          type="checkbox"
                          checked={excluded}
                          onChange={() => onToggleExclude?.(seg.slug)}
                        />
                      </label>
                    </div>
                  </li>
                )
              }
              return (
                <li key={seg.slug}>
                  {groupHeader}
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface">
                    <input
                      type="checkbox"
                      checked={included}
                      onChange={() => onToggle(seg.slug)}
                    />
                    <span
                      className="rounded px-1.5 py-0.5 text-xs"
                      style={segmentFilterPillStyle(
                        seg.color_key ?? 'slate',
                        theme,
                        included,
                      )}
                    >
                      {seg.label}
                    </span>
                  </label>
                </li>
              )
            })}
            {filtered.length === 0 && !showNoneInList ? (
              <li className="px-2 py-2 text-xs text-muted">Sin coincidencias</li>
            ) : null}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  )
}
