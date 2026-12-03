import { useCategoryScope, withCategoryQuery, categoryLabel } from '@/shared/area/useCategoryScope'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiClient } from '../../shared/api'
import { notify } from '@/shared/notify'
import { formatContactName } from '../contacts/contactName'
import { isWhatsAppBsuid } from '../conversations/whatsappIdentity'
import { SegmentFilterSelect } from '../segments/SegmentFilterSelect'
import {
  CampaignTemplateFields,
  emptyTemplateFormState,
  type AttributeOption,
  type CampaignTemplateFormState,
} from './CampaignTemplateFields'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { SearchableSelect } from '@/shared/ui/SearchableSelect'
import { useUnsavedChangesGuard } from '@/shared/hooks/useUnsavedChangesGuard'

type SegmentDefinition = {
  id: number
  slug: string
  label: string
  color_key: string
  active: boolean
  category?: string
  group?: string
}

type TemplateListItem = {
  id: number
  name: string
  language: string
  category: string
  status: string
  active: boolean
}

type RecipientPreview = {
  id: number
  name: string
  phone: string
  service_window_open: boolean
}

type ExcludedContact = {
  id: number
  name: string
  phone: string
}

type CampaignLine = {
  id: number
  label: string
  phone: string | null
  category: string
  category_label: string
}

function fieldLabel(text: string, step?: string) {
  return (
    <div className="flex items-center gap-2">
      {step ? (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium text-white">
          {step}
        </span>
      ) : null}
      <span className="font-medium">{text}</span>
    </div>
  )
}

function itemCategory(slug: string | null | undefined): string {
  return slug || 'general'
}

function buildSendPayload(input: {
  segments: string[]
  selectedIds: number[]
  excludeSegments: string[]
  excludeContactIds: number[]
  excludeServiceWindow: boolean
  templateId: string
  whatsappLineId: string
  scheduleMode: 'now' | 'scheduled'
  scheduledAt: string
  batchSize: number
  batchDelayMs: number
  form: CampaignTemplateFormState
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    segments: input.segments,
    recipientContactIds: input.selectedIds,
    excludeSegmentSlugs: input.excludeSegments,
    excludeOpenServiceWindow: input.excludeServiceWindow,
    templateSyncId: Number(input.templateId),
    whatsappLineId: Number(input.whatsappLineId) || undefined,
    scheduleMode: input.scheduleMode,
    batchSize: input.batchSize,
    batchDelayMs: input.batchDelayMs,
    headerMediaUrl: input.form.headerMediaUrl,
  }
  if (input.excludeContactIds.length > 0) {
    body.excludeContactIds = input.excludeContactIds
  }
  if (input.scheduleMode === 'scheduled' && input.scheduledAt) {
    const t = new Date(input.scheduledAt)
    body.scheduledAt = Number.isNaN(t.getTime())
      ? input.scheduledAt
      : t.toISOString()
  }
  input.form.headerParams.forEach((v, i) => {
    body[`headerParam_${i}`] = v
    body[`headerParamSource_${i}`] = input.form.headerParamSources[i] || 'static'
  })
  input.form.bodyParams.forEach((v, i) => {
    body[`bodyParam_${i}`] = v
    body[`bodyParamSource_${i}`] = input.form.bodyParamSources[i] || 'static'
  })
  input.form.buttonParams.forEach((v, i) => {
    body[`buttonParam_${i}`] = v
    body[`buttonParamSource_${i}`] = input.form.buttonParamSources[i] || 'static'
  })
  return body
}

export function CampaignNewPage() {
  const categoryScope = useCategoryScope()
  const currentQuery = useRef(categoryScope.query)
  currentQuery.current = categoryScope.query
  const navigate = useNavigate()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [segments, setSegments] = useState<SegmentDefinition[]>([])
  const [templates, setTemplates] = useState<TemplateListItem[]>([])
  const [attrDefs, setAttrDefs] = useState<AttributeOption[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [bootstrapped, setBootstrapped] = useState(false)
  const [busy, setBusy] = useState('')

  const [includeSegments, setIncludeSegments] = useState<Set<string>>(new Set())
  const [excludeSegments, setExcludeSegments] = useState<Set<string>>(new Set())
  const [excludeContactIds, setExcludeContactIds] = useState<Set<number>>(
    new Set(),
  )
  const [excludedContacts, setExcludedContacts] = useState<ExcludedContact[]>(
    [],
  )
  const [excludeServiceWindow, setExcludeServiceWindow] = useState(false)

  const [recipients, setRecipients] = useState<RecipientPreview[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [recipientsLoaded, setRecipientsLoaded] = useState(false)
  const [recipientsStatus, setRecipientsStatus] = useState('')

  const [templateId, setTemplateId] = useState('')
  const [lines, setLines] = useState<CampaignLine[]>([])
  const [whatsappLineId, setWhatsappLineId] = useState('')
  const [templateForm, setTemplateForm] = useState<CampaignTemplateFormState>(
    emptyTemplateFormState(),
  )
  const [templateReady, setTemplateReady] = useState(false)

  const [scheduleMode, setScheduleMode] = useState<'now' | 'scheduled'>('now')
  const [scheduledAt, setScheduledAt] = useState('')
  const [batchSize, setBatchSize] = useState(40)
  const [batchDelayMs, setBatchDelayMs] = useState(1500)

  const selectedLine = useMemo(
    () => lines.find((line) => String(line.id) === whatsappLineId) ?? null,
    [lines, whatsappLineId],
  )
  const lineCategory = selectedLine?.category || ''
  // La línea ya trae categoría; no esperar al catálogo (si enabled aún es false
  // se verían ambas copias y el preview iría sin filtro).
  const audienceQuery = lineCategory
    ? `category=${encodeURIComponent(lineCategory)}`
    : categoryScope.query
  const audienceQueryRef = useRef(audienceQuery)
  audienceQueryRef.current = audienceQuery

  const visibleSegments = useMemo(() => {
    if (!whatsappLineId) return []
    if (!lineCategory) return segments
    return segments.filter(
      (segment) => itemCategory(segment.category) === lineCategory,
    )
  }, [segments, whatsappLineId, lineCategory])

  const visibleAttrDefs = useMemo(() => {
    if (!whatsappLineId) return []
    if (!lineCategory) return attrDefs
    return attrDefs.filter(
      (attr) => itemCategory(attr.category) === lineCategory,
    )
  }, [attrDefs, whatsappLineId, lineCategory])

  const dirty = useMemo(() => {
    if (includeSegments.size > 0) return true
    if (excludeSegments.size > 0) return true
    if (excludeContactIds.size > 0) return true
    if (excludeServiceWindow) return true
    if (templateId) return true
    if (recipientsLoaded) return true
    if (scheduleMode !== 'now' || scheduledAt) return true
    return false
  }, [
    includeSegments,
    excludeSegments,
    excludeContactIds,
    excludeServiceWindow,
    templateId,
    recipientsLoaded,
    scheduleMode,
    scheduledAt,
  ])

  useUnsavedChangesGuard(dirty && !busy)

  const approvedTemplates = useMemo(
    () =>
      templates.filter(
        (t) =>
          String(t.status || '').trim().toUpperCase() === 'APPROVED' &&
          t.active !== false,
      ),
    [templates],
  )

  const selectedTemplate = approvedTemplates.find(
    (t) => String(t.id) === templateId,
  )

  async function loadWizardData(lineIdForTemplates = whatsappLineId) {
    setLoadFailed(false)
    const templatesUrl = lineIdForTemplates
      ? `/api/templates?whatsappLineId=${encodeURIComponent(lineIdForTemplates)}`
      : '/api/templates'
    const [segResult, tplResult, attrResult, lineResult] = await Promise.all([
      apiClient.get<SegmentDefinition[]>(withCategoryQuery('/api/segments/active', categoryScope.query)),
      apiClient.get<TemplateListItem[]>(templatesUrl),
      apiClient.get<AttributeOption[]>(withCategoryQuery('/api/attribute-definitions', categoryScope.query)),
      apiClient.get<CampaignLine[]>(
        withCategoryQuery('/api/campaigns/lines', categoryScope.query),
      ),
    ])
    if (!segResult.ok) {
      notify.error(segResult.error)
      setLoadFailed(true)
      setBootstrapped(true)
      return
    }
    if (!tplResult.ok) {
      notify.error(tplResult.error)
      setLoadFailed(true)
      setBootstrapped(true)
      return
    }
    if (currentQuery.current !== categoryScope.query) return
    const grouped = new Map<string, SegmentDefinition>()
    for (const segment of segResult.data) {
      const category = itemCategory(segment.category)
      // Siempre distinguir por categoría: si el catálogo aún carga, enabled=false
      // y colapsar solo por slug descartaría p. ej. inicio_dic de General.
      const key = `${category}:${segment.slug}`
      const group = categoryScope.education
        ? categoryLabel(category, categoryScope.options)
        : undefined
      if (!grouped.has(key)) {
        grouped.set(key, { ...segment, group })
      }
    }
    setSegments([...grouped.values()])
    setTemplates(tplResult.data)
    if (lineResult.ok) {
      setLines(lineResult.data)
      setWhatsappLineId((current) =>
        lineResult.data.some((line) => String(line.id) === current)
          ? current
          : lineResult.data.length === 1
            ? String(lineResult.data[0].id)
            : '',
      )
    }
    if (attrResult.ok) {
      setAttrDefs(
        attrResult.data.map((a) => ({
          slug: a.slug,
          label: a.label,
          category: a.category,
        })),
      )
    }
    setBootstrapped(true)
  }

  useEffect(() => {
    invalidateRecipients()
    setIncludeSegments(new Set())
    setExcludeSegments(new Set())
    setSegments([])
    setBootstrapped(false)
    void loadWizardData()
  }, [categoryScope.query])

  useEffect(() => {
    if (!whatsappLineId) return
    void apiClient
      .get<TemplateListItem[]>(
        `/api/templates?whatsappLineId=${encodeURIComponent(whatsappLineId)}`,
      )
      .then((tplResult) => {
        if (!tplResult.ok) return
        setTemplates(tplResult.data)
        setTemplateId((current) => {
          if (tplResult.data.some((t) => String(t.id) === current)) return current
          setTemplateReady(false)
          setTemplateForm(emptyTemplateFormState())
          return ''
        })
      })
  }, [whatsappLineId])

  useEffect(() => {
    // Misma slug en otra categoría no es la misma audiencia: reiniciar al cambiar línea.
    invalidateRecipients()
    setIncludeSegments(new Set())
    setExcludeSegments(new Set())
    setExcludeContactIds(new Set())
    setExcludedContacts([])
  }, [lineCategory])

  useEffect(() => {
    if (!lineCategory) return
    const allowed = new Set(
      segments
        .filter((segment) => itemCategory(segment.category) === lineCategory)
        .map((segment) => segment.slug),
    )
    setIncludeSegments((prev) => {
      const next = new Set([...prev].filter((slug) => allowed.has(slug)))
      return next.size === prev.size ? prev : next
    })
    setExcludeSegments((prev) => {
      const next = new Set([...prev].filter((slug) => allowed.has(slug)))
      return next.size === prev.size ? prev : next
    })
  }, [segments, lineCategory])

  function invalidateRecipients() {
    setRecipientsLoaded(false)
    setRecipients([])
    setSelectedIds(new Set())
    setRecipientsStatus('')
  }

  function onLineChange(nextId: string) {
    setWhatsappLineId(nextId)
    setTemplateId('')
    setTemplateReady(false)
    setTemplateForm(emptyTemplateFormState())
    invalidateRecipients()
  }

  function toggleIncludeSegment(slug: string) {
    setIncludeSegments((prev) => {
      const next = new Set(prev)
      if (next.has(slug)) next.delete(slug)
      else next.add(slug)
      return next
    })
    setExcludeSegments((prev) => {
      if (!prev.has(slug)) return prev
      const next = new Set(prev)
      next.delete(slug)
      return next
    })
    invalidateRecipients()
  }

  function toggleExcludeSegment(slug: string) {
    setExcludeSegments((prev) => {
      const next = new Set(prev)
      if (next.has(slug)) next.delete(slug)
      else next.add(slug)
      return next
    })
    setIncludeSegments((prev) => {
      if (!prev.has(slug)) return prev
      const next = new Set(prev)
      next.delete(slug)
      return next
    })
    invalidateRecipients()
  }

  function addExcludeContact(contact: ExcludedContact) {
    if (excludeContactIds.has(contact.id)) return
    setExcludeContactIds((prev) => new Set(prev).add(contact.id))
    setExcludedContacts((prev) => [...prev, contact])
    setRecipients((prev) => prev.filter((r) => r.id !== contact.id))
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.delete(contact.id)
      return next
    })
  }

  async function handleSyncTemplates() {
    setBusy('sync')
    const result = await apiClient.post('/api/templates/sync', {})
    setBusy('')
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    await loadWizardData()
  }

  async function handleLoadRecipients() {
    const segmentList = [...includeSegments]
    if (!segmentList.length) {
      notify.error('Marca al menos un segmento.')
      return
    }
    if (!whatsappLineId) {
      notify.error('Elige la línea que envía.')
      return
    }

    const queryAtStart = audienceQuery
    setBusy('recipients')
    setRecipientsStatus('Cargando…')
    const result = await apiClient.post<{
      contacts: RecipientPreview[]
      total: number
    }>(withCategoryQuery('/api/campaigns/recipients-preview', queryAtStart), {
      segments: segmentList,
      excludeSegmentSlugs: [...excludeSegments],
      excludeContactIds: [...excludeContactIds].sort((a, b) => a - b),
      excludeOpenServiceWindow: excludeServiceWindow,
    })
    setBusy('')
    if (audienceQueryRef.current !== queryAtStart) return

    if (!result.ok) {
      setRecipientsStatus('')
      notify.error(result.error)
      return
    }

    setRecipients(result.data.contacts)
    setSelectedIds(new Set(result.data.contacts.map((c) => c.id)))
    setRecipientsLoaded(true)
    setRecipientsStatus(`${result.data.total} contactos`)
  }

  function selectAllRecipients() {
    setSelectedIds(new Set(recipients.map((r) => r.id)))
  }

  function selectNoRecipients() {
    setSelectedIds(new Set())
  }

  function toggleRecipient(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const canSend =
    Boolean(whatsappLineId) &&
    includeSegments.size > 0 &&
    recipientsLoaded &&
    selectedIds.size > 0 &&
    templateId &&
    templateReady &&
    (scheduleMode === 'now' || Boolean(scheduledAt.trim()))

  async function handleSend() {
    if (!canSend) return

    const tplLabel = selectedTemplate
      ? `${selectedTemplate.name} · ${selectedTemplate.language}`
      : 'plantilla'
    const when =
      scheduleMode === 'scheduled'
        ? `programada para ${scheduledAt}`
        : 'envío inmediato'
    const ok = await confirm({
      title: 'Confirmar campaña',
      description:
        `¿Confirmas la campaña?\n\n` +
        `${selectedIds.size} destinatarios` +
        (excludedContacts.length > 0
          ? `\n${excludedContacts.length} contacto(s) excluido(s)`
          : '') +
        `\nPlantilla: ${tplLabel}\n` +
        `${when}`,
      confirmLabel:
        scheduleMode === 'scheduled' ? 'Programar' : 'Enviar',
    })
    if (!ok || audienceQueryRef.current !== audienceQuery) return

    type SendOutcome =
      | {
          kind: 'sent'
          campaignId: number
          redirect: string
        }
      | {
          kind: 'missing_params'
          code: 'MISSING_TEMPLATE_PARAMS'
          total: number
          ready: number
          missing: number
          byField: Array<{ label: string; count: number }>
          sample: Array<{ phone: string; name: string; missing: string[] }>
        }

    const basePayload = buildSendPayload({
      segments: [...includeSegments],
      selectedIds: [...selectedIds].sort((a, b) => a - b),
      excludeSegments: [...excludeSegments],
      excludeContactIds: [...excludeContactIds].sort((a, b) => a - b),
      excludeServiceWindow,
      templateId,
      whatsappLineId,
      scheduleMode,
      scheduledAt,
      batchSize,
      batchDelayMs,
      form: templateForm,
    })

    const queryAtStart = audienceQuery
    setBusy('send')
    let result = await apiClient.post<SendOutcome>(
      withCategoryQuery('/api/campaigns/send', queryAtStart),
      basePayload,
    )

    if (
      result.ok &&
      result.data.kind === 'missing_params'
    ) {
      setBusy('')
      const report = result.data
      const fieldLines = report.byField
        .slice(0, 6)
        .map((f) => `· ${f.label}: ${f.count}`)
        .join('\n')
      const sampleLines = report.sample
        .slice(0, 5)
        .map((s) => {
          const who = formatContactName(s.name, '', isWhatsAppBsuid(s.phone) ? 'Número privado' : s.phone)
          return `· ${who} (${s.missing.join(', ')})`
        })
        .join('\n')
      const proceed = await confirm({
        title: 'Faltan datos en la plantilla',
        description:
          `${report.total} destinatarios\n` +
          `Listos: ${report.ready}\n` +
          `Sin datos: ${report.missing}\n\n` +
          (fieldLines ? `${fieldLines}\n\n` : '') +
          (sampleLines ? `Ejemplos:\n${sampleLines}\n\n` : '') +
          (report.ready > 0
            ? `¿Excluir los ${report.missing} y ${scheduleMode === 'scheduled' ? 'programar' : 'enviar'} ${report.ready}?`
            : 'No se puede enviar: ningún destinatario tiene los datos completos.'),
        confirmLabel:
          report.ready > 0
            ? scheduleMode === 'scheduled'
              ? `Excluir y programar ${report.ready}`
              : `Excluir y enviar ${report.ready}`
            : 'Entendido',
        tone: report.ready > 0 ? 'default' : 'danger',
      })
      if (!proceed || report.ready <= 0 || audienceQueryRef.current !== queryAtStart) return

      setBusy('send')
      result = await apiClient.post<SendOutcome>(withCategoryQuery('/api/campaigns/send', queryAtStart), {
        ...basePayload,
        excludeMissingParams: true,
      })
    }

    setBusy('')

    if (!result.ok) {
      notify.error(result.error)
      return
    }

    if (result.data.kind !== 'sent') {
      notify.error('No se pudo crear la campaña')
      return
    }

    navigate(`/campaigns/${result.data.campaignId}`)
  }

  const windowOpenCount = recipients.filter((r) => r.service_window_open).length

  if (loadFailed) {
    return <p className="text-muted">No se pudo cargar</p>
  }

  if (!bootstrapped) {
    return <p className="text-muted">Cargando wizard…</p>
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {confirmDialog}
      <div>
        <h1 className="text-2xl font-semibold">Nueva campaña</h1>
        <p className="text-sm text-muted">
          Elige la línea, la audiencia y la plantilla. Puedes enviar ahora o programar.
        </p>
      </div>

      <section className="space-y-3 rounded-xl border border-line bg-surface-strong p-4">
        {fieldLabel('Línea que envía', '1')}
        <label className="block text-sm">
          <span className="text-muted">Número</span>
          <select
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2"
            value={whatsappLineId}
            onChange={(event) => onLineChange(event.target.value)}
          >
            <option value="">Elige el número</option>
            {lines.map((line) => (
              <option key={line.id} value={line.id}>
                {line.category_label} · {line.label}
                {line.phone ? ` · ${line.phone}` : ''}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="space-y-4 rounded-xl border border-line bg-surface-strong p-4">
        {fieldLabel('Destinatarios', '2')}
        {!whatsappLineId ? (
          <p className="text-sm text-muted">Elige la línea que envía.</p>
        ) : visibleSegments.length === 0 ? (
          <p className="text-sm text-muted">
            Añade segmentos en{' '}
            <Link to="/segments" className="text-accent">
              Segmentos
            </Link>
            {categoryScope.enabled && lineCategory
              ? ` para ${categoryLabel(lineCategory, categoryScope.options)}`
              : ''}
            .
          </p>
        ) : (
          <>
            <p className="text-xs text-muted">
              Incluir: contactos en <strong>cualquiera</strong> de los segmentos
              (unión). Excluir: se restan de la audiencia
              {categoryScope.enabled && lineCategory
                ? ` · ${categoryLabel(lineCategory, categoryScope.options)}`
                : ''}
              .
            </p>
            <SegmentFilterSelect
              variant="form"
              segments={visibleSegments}
              selectedSlugs={[...includeSegments]}
              onToggle={toggleIncludeSegment}
              onClearAll={() => {
                setIncludeSegments(new Set())
                invalidateRecipients()
              }}
              excludedSlugs={[...excludeSegments]}
              onToggleExclude={toggleExcludeSegment}
              onClearExclude={() => {
                setExcludeSegments(new Set())
                invalidateRecipients()
              }}
            />

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={excludeServiceWindow}
                onChange={(e) => {
                  setExcludeServiceWindow(e.target.checked)
                  invalidateRecipients()
                }}
                className="mt-1"
              />
              <span>
                Excluir contactos con ventana de 24 h activa
                <span className="mt-1 block text-xs text-muted">
                  Si ya escribieron en las últimas 24 h, puedes responderles con
                  mensaje libre sin plantilla.
                </span>
              </span>
            </label>

            <div className="space-y-3 border-t border-line pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="rounded-lg bg-accent px-4 py-2 text-sm text-white hover:opacity-90 disabled:opacity-50"
                  disabled={busy !== '' || includeSegments.size === 0}
                  onClick={() => handleLoadRecipients()}
                >
                  {busy === 'recipients' ? 'Cargando…' : 'Mostrar destinatarios'}
                </button>
                {recipientsStatus ? (
                  <span className="text-sm text-muted">{recipientsStatus}</span>
                ) : null}
              </div>

              {recipientsLoaded && recipients.length > 0 ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-muted">
                      {selectedIds.size} / {recipients.length} seleccionados
                      {windowOpenCount > 0 && !excludeServiceWindow
                        ? ` · ${windowOpenCount} con ventana 24 h activa`
                        : ''}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="rounded-lg border border-line px-2 py-1 text-xs hover:bg-surface"
                        onClick={() => selectAllRecipients()}
                      >
                        Marcar todos
                      </button>
                      <button
                        type="button"
                        className="rounded-lg border border-line px-2 py-1 text-xs hover:bg-surface"
                        onClick={() => selectNoRecipients()}
                      >
                        Ninguno
                      </button>
                    </div>
                  </div>
                  <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
                    {recipients.map((row) => (
                      <li key={row.id} className="flex items-start gap-3 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(row.id)}
                          onChange={() => toggleRecipient(row.id)}
                          className="mt-1"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {formatContactName(row.name, '') || '—'}
                          </p>
                          <p className="font-mono text-xs text-muted">
                            {isWhatsAppBsuid(row.phone) ? 'Número privado' : row.phone}
                            {row.service_window_open ? (
                              <span className="ml-2 text-accent">
                                ventana 24 h
                              </span>
                            ) : null}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="shrink-0 text-xs text-bad hover:underline"
                          onClick={() =>
                            addExcludeContact({
                              id: row.id,
                              name: row.name,
                              phone: row.phone,
                            })
                          }
                        >
                          Excluir
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : recipientsLoaded ? (
                <p className="text-sm text-muted">
                  No hay destinatarios con los filtros actuales.
                </p>
              ) : null}
            </div>
          </>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-line bg-surface-strong p-4">
        {fieldLabel('Plantilla (Meta)', '3')}
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[240px] flex-1 text-sm">
            <span className="text-muted">Seleccionar plantilla</span>
            <SearchableSelect
              className="mt-1"
              value={templateId}
              onChange={(next) => {
                setTemplateId(next)
                setTemplateReady(false)
                setTemplateForm(emptyTemplateFormState())
              }}
              disabled={!whatsappLineId || approvedTemplates.length === 0}
              placeholder="— Elige una plantilla —"
              searchPlaceholder="Buscar plantilla…"
              clearOption={{ label: '— Elige una plantilla —' }}
              aria-label="Seleccionar plantilla"
              options={approvedTemplates.map((t) => ({
                value: String(t.id),
                label: `${t.name} · ${t.language}`,
                group: (t.category || '—').toUpperCase(),
                keywords: t.name,
              }))}
            />
          </label>
          <button
            type="button"
            className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-surface"
            disabled={busy === 'sync' || !whatsappLineId}
            onClick={() => handleSyncTemplates()}
          >
            {busy === 'sync' ? 'Sincronizando…' : '↻ Sincronizar'}
          </button>
        </div>

        <CampaignTemplateFields
          templateId={templateId}
          attrDefs={visibleAttrDefs}
          form={templateForm}
          onFormChange={setTemplateForm}
          onReadyChange={setTemplateReady}
        />
      </section>

      <section className="space-y-3 rounded-xl border border-line bg-surface-strong p-4">
        {fieldLabel('Envío y programación', '4')}
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="scheduleMode"
              checked={scheduleMode === 'now'}
              onChange={() => setScheduleMode('now')}
            />
            Enviar ahora
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="scheduleMode"
              checked={scheduleMode === 'scheduled'}
              onChange={() => setScheduleMode('scheduled')}
            />
            Programar
          </label>
        </div>
        {scheduleMode === 'scheduled' ? (
          <label className="block text-sm">
            <span className="text-muted">Fecha y hora</span>
            <input
              type="datetime-local"
              className="mt-1 rounded-lg border border-line bg-surface px-3 py-2"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              required
            />
          </label>
        ) : null}
        <div className="flex flex-wrap gap-4 text-sm">
          <label>
            <span className="text-muted">Tamaño de lote</span>
            <input
              type="number"
              min={1}
              max={100}
              className="mt-1 block w-24 rounded-lg border border-line bg-surface px-2 py-1"
              value={batchSize}
              onChange={(e) => setBatchSize(Number(e.target.value))}
            />
          </label>
          <label>
            <span className="text-muted">Pausa entre lotes (ms)</span>
            <input
              type="number"
              min={0}
              max={60000}
              className="mt-1 block w-28 rounded-lg border border-line bg-surface px-2 py-1"
              value={batchDelayMs}
              onChange={(e) => setBatchDelayMs(Number(e.target.value))}
            />
          </label>
        </div>
      </section>

      <p className="text-sm text-muted">
        Resumen:{' '}
        {whatsappLineId
          ? `${selectedLine?.category_label || 'línea'} · `
          : 'sin línea · '}
        {includeSegments.size} segmento(s) ·{' '}
        {excludedContacts.length > 0
          ? `${excludedContacts.length} excluido(s) · `
          : ''}
        {recipientsLoaded ? `${selectedIds.size} destinatarios` : 'sin lista'} ·{' '}
        {templateId ? selectedTemplate?.name || 'plantilla' : 'sin plantilla'} ·{' '}
        {scheduleMode === 'scheduled' ? 'programada' : 'envío inmediato'}.
      </p>

      <button
        type="button"
        className="rounded-lg bg-accent px-4 py-2 text-sm text-white hover:opacity-90 disabled:opacity-50"
        disabled={!canSend || busy !== ''}
        onClick={() => void handleSend()}
      >
        {busy === 'send'
          ? scheduleMode === 'scheduled'
            ? 'Programando…'
            : 'Enviando…'
          : scheduleMode === 'scheduled'
            ? 'Programar campaña'
            : 'Enviar campaña'}
      </button>
    </div>
  )
}
