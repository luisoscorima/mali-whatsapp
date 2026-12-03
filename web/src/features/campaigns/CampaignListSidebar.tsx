import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiClient, type ApiResponse } from '@/shared/api'
import { formatDateTime } from '@/shared/format'
import { useIntervalWhenVisible } from '@/shared/hooks/useIntervalWhenVisible'
import { WaSidebar } from '@/shared/ui/shell/WaSidebar'
import { MonthFilterChips } from '@/shared/ui/MonthFilterChips'
import { InboxListPager } from '@/shared/ui/InboxListPager'
import { campaignStatusClass } from './campaignStatus'
import {
  categoryLabel,
  categoryLine,
  mixesCategories,
  useCategoryScope,
  withCategoryQuery,
} from '@/shared/area/useCategoryScope'
import { SegmentFilterSelect } from '../segments/SegmentFilterSelect'

const LIST_POLL_MS = 15000

const SEND_MODE_FILTERS = [
  { key: '', label: 'Todas' },
  { key: 'direct', label: 'Directo' },
  { key: 'mass', label: 'Masivo' },
] as const

export type CampaignListItem = {
  id: number
  segment_display: string
  segments?: string[]
  template_name: string
  status: string
  total_recipients: number
  created_at: string
  scheduled_at: string | null
  first_send_at: string | null
  sent_percent: number | null
  sent_ratio: string
  send_mode: string
  categories?: string[]
  line?: string
}

type SegmentOption = {
  slug: string
  label: string
  color_key: string
  category: string | null
}

type CampaignHistoryPage = {
  items: CampaignListItem[]
  total: number
  page: number
  pageSize: number
}

type HistoryLine = { id: number; label: string }

type CampaignListSidebarProps = {
  selectedId?: number | null
  onRefresh?: () => void
}

export function CampaignListSidebar({ selectedId, onRefresh }: CampaignListSidebarProps) {
  const scope = useCategoryScope()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [history, setHistory] = useState<{
    query: string
    data: CampaignHistoryPage
  } | null>(null)
  const [failedRequest, setFailedRequest] = useState<string | null>(null)
  const [options, setOptions] = useState<{
    category: string
    segments: SegmentOption[]
    lines: HistoryLine[]
  } | null>(null)
  const request = useRef<AbortController | null>(null)
  const listQuery = location.search
  const month = searchParams.get('month') ?? ''
  const sendMode = searchParams.get('mode') ?? ''
  const lineId = searchParams.get('lineId') ?? ''
  const selectedSegments = searchParams.getAll('segment')
  const requestedPage = Number(searchParams.get('page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const categoryKey = `${scope.areaCanonical}:${scope.query}`
  const categorySelection = `${scope.areaCanonical}:${scope.revision}`
  const previousCategory = useRef(categorySelection)
  const filterQuery = useMemo(() => {
    const query = new URLSearchParams(scope.query)
    for (const key of ['month', 'mode', 'lineId', 'segment']) {
      for (const value of searchParams.getAll(key)) query.append(key, value)
    }
    return query.toString()
  }, [searchParams, scope.query])
  const historyKey = `${scope.areaCanonical}?${filterQuery}`
  const requestKey = `${historyKey}&page=${page}`
  const historyInScope = history?.query === historyKey ? history.data : null
  const totalPages = historyInScope
    ? Math.max(1, Math.ceil(historyInScope.total / historyInScope.pageSize))
    : 1
  const items = historyInScope?.page === page ? historyInScope.items : null
  const failed = failedRequest === requestKey
  const scopeOptions = options?.category === categoryKey ? options : null
  const lines = scopeOptions?.lines ?? []

  const refresh = useCallback(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const query = new URLSearchParams(filterQuery)
    query.set('page', String(page))

    function receive(result: ApiResponse<CampaignHistoryPage>) {
      if (controller.signal.aborted) return
      if (result.ok) {
        setHistory({ query: historyKey, data: result.data })
        setFailedRequest(null)
      } else {
        setFailedRequest(requestKey)
      }
    }

    void apiClient.get<CampaignHistoryPage>(`/api/campaigns/history?${query}`, {
      signal: controller.signal,
    }).then(receive).catch(() => receive({ ok: false, error: 'No se pudieron cargar las campañas' }))
    onRefresh?.()
  }, [filterQuery, historyKey, onRefresh, page, requestKey])

  useEffect(() => {
    refresh()
    return () => request.current?.abort()
  }, [refresh])

  useEffect(() => {
    if (previousCategory.current === categorySelection) return
    previousCategory.current = categorySelection
    if (page === 1) return
    setSearchParams((params) => {
      const next = new URLSearchParams(params)
      next.delete('page')
      return next
    }, { replace: true })
  }, [categorySelection, page, setSearchParams])

  useEffect(() => {
    if (!historyInScope || page <= totalPages) return
    setSearchParams((params) => {
      const next = new URLSearchParams(params)
      if (totalPages > 1) next.set('page', String(totalPages))
      else next.delete('page')
      return next
    }, { replace: true })
  }, [historyInScope, page, setSearchParams, totalPages])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void Promise.allSettled([
      apiClient.get<SegmentOption[]>(withCategoryQuery('/api/segments', scope.query), { signal }),
      apiClient.get<HistoryLine[]>(withCategoryQuery('/api/campaigns/history/lines', scope.query), { signal }),
    ]).then(([segments, lines]) => {
      if (signal.aborted) return
      setOptions({
        category: categoryKey,
        segments: segments.status === 'fulfilled' && segments.value.ok ? segments.value.data : [],
        lines: lines.status === 'fulfilled' && lines.value.ok ? lines.value.data : [],
      })
    })
    return () => controller.abort()
  }, [categoryKey, scope.query, scope.revision])

  useIntervalWhenVisible(refresh, LIST_POLL_MS)

  function setFilter(key: string, ...values: string[]) {
    setSearchParams((params) => {
      const next = new URLSearchParams(params)
      next.delete('page')
      next.delete(key)
      values.filter(Boolean).forEach((value) => next.append(key, value))
      return next
    })
  }

  function toggleSegment(slug: string) {
    const next = selectedSegments.includes(slug)
      ? selectedSegments.filter((item) => item !== slug)
      : [...selectedSegments, slug]
    setFilter('segment', ...next)
  }

  function setPage(nextPage: number) {
    setSearchParams((params) => {
      const next = new URLSearchParams(params)
      if (nextPage > 1) next.set('page', String(nextPage))
      else next.delete('page')
      return next
    })
  }

  const segments = new Map<string, SegmentOption & { group?: string }>()
  for (const segment of scopeOptions?.segments ?? []) {
    const first = segments.get(segment.slug)
    const group = scope.education ? categoryLabel(segment.category, scope.options) : undefined
    if (!first) segments.set(segment.slug, { ...segment, group })
    else if (first.group !== group) segments.set(segment.slug, { ...first, group: undefined })
  }
  for (const slug of selectedSegments) {
    if (!segments.has(slug)) segments.set(slug, { slug, label: slug, color_key: 'slate', category: null })
  }

  return (
    <WaSidebar
      title={historyInScope ? `Campañas (${historyInScope.total})` : 'Campañas'}
      actions={
        <Link to="/campaigns/new" className="small-btn primary" aria-label="Crear campaña">
          +
        </Link>
      }
      filters={
        <div className="space-y-2">
          <div
            className="inbox-chat-filter-pills inbox-chat-filter-pills--row contact-filter-pills segment-filter-chips"
            aria-label="Filtrar por tipo de envío"
          >
            {SEND_MODE_FILTERS.map((opt) => (
              <button
                key={opt.key || 'all-mode'}
                type="button"
                className={`inbox-chat-pill contact-filter-pill text-[11px] ${
                  sendMode === opt.key ? 'is-active' : ''
                }`}
                aria-pressed={sendMode === opt.key}
                onClick={() => setFilter('mode', opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <MonthFilterChips
            selectedMonthKey={month}
            onChange={(key) => setFilter('month', key)}
          />
          <div className="flex flex-wrap items-center gap-2">
            {segments.size > 0 ? (
              <SegmentFilterSelect
                compact
                showNoneOption={false}
                segments={[...segments.values()]}
                selectedSlugs={selectedSegments}
                onToggle={toggleSegment}
                onClearAll={() => setFilter('segment')}
              />
            ) : null}
            {lines.length > 0 || lineId ? (
              <select
                className="inbox-filter-control min-w-0 flex-1"
                aria-label="Filtrar por línea de WhatsApp"
                value={lineId}
                onChange={(event) => setFilter('lineId', event.target.value)}
              >
                <option value="">Todas las líneas</option>
                {lineId && !lines.some((line) => String(line.id) === lineId) && (
                  <option value={lineId}>Línea #{lineId}</option>
                )}
                {lines.map((line) => (
                  <option key={line.id} value={line.id}>{line.label}</option>
                ))}
              </select>
            ) : null}
          </div>
        </div>
      }
      footer={totalPages > 1 ? (
        <InboxListPager
          page={page}
          totalPages={totalPages}
          ariaLabel="Páginas de campañas"
          onPageChange={setPage}
        />
      ) : null}
    >
      {!items && failed ? (
        <div className="inbox-empty-list" role="status">
          <p>No se pudieron cargar las campañas.</p>
          <button type="button" className="small-btn mt-2" onClick={() => {
            setFailedRequest(null)
            refresh()
          }}>Reintentar</button>
        </div>
      ) : !items ? (
        <p className="inbox-empty-list" role="status">Cargando…</p>
      ) : items.length === 0 ? (
        <p className="inbox-empty-list" role="status">No hay campañas en este filtro.</p>
      ) : (
        <ul className="inbox-chat-list">
          {items.map((c) => {
            const sendWhen = c.first_send_at ?? c.scheduled_at ?? c.created_at
            const active = selectedId === c.id
            return (
              <li key={c.id} className={`inbox-chat-item ${active ? 'is-active' : ''}`}>
                <Link to={`/campaigns/${c.id}${listQuery}`} className="inbox-chat-link">
                  <span className="inbox-chat-link-main">
                    {mixesCategories(scope) ? (
                      <span className="inbox-chat-line">
                        <span>{categoryLine(c.categories?.length ? c.categories : ['general'])}</span>
                      </span>
                    ) : null}
                    <span className="inbox-chat-row-top">
                      <span className="inbox-chat-title-line">
                        <span className="inbox-chat-title">
                          #{c.id} · {c.template_name || '—'}
                        </span>
                      </span>
                      <span className="flex shrink-0 gap-1">
                        {c.send_mode === 'direct' ? (
                          <span className="rounded bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300">
                            Directo
                          </span>
                        ) : null}
                        <span
                          className={`rounded px-1.5 text-[10px] ${campaignStatusClass(c.status)}`}
                        >
                          {c.status}
                        </span>
                      </span>
                    </span>
                    <span className="inbox-chat-preview">{c.segment_display || '—'}</span>
                    {c.line ? <span className="inbox-chat-preview">{c.line}</span> : null}
                    <span className="inbox-chat-preview">
                      {c.sent_ratio}
                      {` · ${formatDateTime(sendWhen).split(',')[0]}`}
                    </span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </WaSidebar>
  )
}
