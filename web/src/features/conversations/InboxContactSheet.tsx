import { useEffect, useMemo, useState } from 'react'
import { isManualLeadStage } from '@/shared/leadStageTone'
import { Link } from 'react-router-dom'
import { apiClient } from '@/shared/api'
import { onInboxInvalidated, onInboxPush } from '@/shared/realtime/inboxRealtime'
import { notify } from '@/shared/notify'
import { formatSaleMissingFields } from '@/features/leads/saleReadyFields'
import { ContactForm } from '../contacts/ContactForm'
import { splitPhoneForForm } from '../contacts/phoneUtils'
import { InboxAssociatePaymentDialog } from './InboxAssociatePaymentDialog'
import { isWhatsAppBsuid } from './whatsappIdentity'
import { segmentOptionsForAssignment, pruneSegmentSlugsToOptions } from '../segments/segmentOptions'
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/shared/ui/shadcn/sheet'

type AttributeDefinition = {
  id: number
  segment_slug: string | null
  slug: string
  label: string
  field_type: string
  options?: string[] | null
  sort_order: number
  required: boolean
}

type ContactDetail = {
  id: number
  name: string
  last_name: string
  phone: string | null
  whatsapp_user_id: string | null
  wa_username: string | null
  email: string | null
  dni: string | null
  segment_slugs: string[]
  attributes: Record<string, string>
}

type LeadStatusOption = {
  id: number
  slug: string
  label: string
  active: boolean
}

type FilterOptions = {
  segments: Array<{
    id: number
    slug: string
    label: string
    color_key?: string
    category?: string
  }>
  attribute_definitions: AttributeDefinition[]
}

type ApiSegment = {
  id: number
  slug: string
  label: string
  color_key?: string
  active?: boolean
  category?: string
}

export type InboxContactSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: 'edit' | 'create'
  contactId?: number | null
  conversationId?: number | null
  prefillPhone?: string
  prefillUserId?: string | null
  prefillUsername?: string | null
  prefillName?: string
  category?: string | null
  /** Campos faltantes al intentar marcar venta exitosa (RQ0017). */
  saleMissingFields?: string[]
  onSaved: () => void
}

export function InboxContactSheet({
  open,
  onOpenChange,
  mode,
  contactId = null,
  conversationId = null,
  prefillPhone = '',
  prefillUserId = null,
  prefillUsername = null,
  prefillName = '',
  category = null,
  saleMissingFields = [],
  onSaved,
}: InboxContactSheetProps) {
  const [contact, setContact] = useState<ContactDetail | null>(null)
  const [segments, setSegments] = useState<FilterOptions['segments']>([])
  const [selectedSegmentSlugs, setSelectedSegmentSlugs] = useState<string[]>([])
  const [attributeDefinitions, setAttributeDefinitions] = useState<AttributeDefinition[]>([])
  const [leadStatuses, setLeadStatuses] = useState<LeadStatusOption[]>([])
  const [leadStatusBusy, setLeadStatusBusy] = useState(false)
  const [attentionBusy, setAttentionBusy] = useState(false)
  const [localMissingFields, setLocalMissingFields] = useState<string[]>([])
  const [openLead, setOpenLead] = useState<{
    id: number
    assigned_user_label: string | null
    lead_status: { id: number; slug?: string; label: string } | null
    closed_at: string | null
  } | null>(null)
  const [closeUnpaidBusy, setCloseUnpaidBusy] = useState(false)
  const [closeUnpaidReason, setCloseUnpaidReason] = useState('credito')
  const [paymentLinkLabel, setPaymentLinkLabel] = useState<string | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)

  const phoneParts = useMemo(
    () => splitPhoneForForm(isWhatsAppBsuid(prefillPhone) ? '' : prefillPhone),
    [prefillPhone],
  )
  const contactPhoneParts = useMemo(
    () => (contact ? splitPhoneForForm(contact.phone ?? '') : null),
    [contact],
  )

  useEffect(() => {
    if (!open) return

    let cancelled = false
    setLoadFailed(false)
    setLoading(true)
    setContact(null)
    setOpenLead(null)
    setPaymentLinkLabel(null)
    setSelectedSegmentSlugs([])

    const categoryQs = category ? `category=${encodeURIComponent(category)}` : ''
    async function load() {
      if (mode === 'edit' && contactId) {
        const attentionQs = new URLSearchParams({ contact_id: String(contactId) })
        if (conversationId) attentionQs.set('conversation_id', String(conversationId))
        const [detail, opts, activeSegs, statuses, attention] = await Promise.all([
          apiClient.get<ContactDetail>(
            categoryQs ? `/api/contacts/${contactId}?${categoryQs}` : `/api/contacts/${contactId}`,
          ),
          apiClient.get<FilterOptions>(
            categoryQs ? `/api/contacts/filter-options?${categoryQs}` : '/api/contacts/filter-options',
          ),
          apiClient.get<ApiSegment[]>(
            categoryQs ? `/api/segments/active?${categoryQs}` : '/api/segments/active',
          ),
          apiClient.get<LeadStatusOption[]>('/api/leads/statuses'),
          apiClient.get<{
            id: number
            assigned_user_label: string | null
            lead_status: { id: number; slug?: string; label: string } | null
            closed_at: string | null
          } | null>(`/api/leads/attention/current?${attentionQs}`),
        ])
        if (cancelled) return
        if (!detail.ok) {
          notify.error(detail.error)
          setLoadFailed(true)
          setLoading(false)
          return
        }
        setContact(detail.data)
        if (opts.ok) {
          setAttributeDefinitions(opts.data.attribute_definitions)
        }
        const options = activeSegs.ok
          ? segmentOptionsForAssignment(activeSegs.data)
          : opts.ok
            ? opts.data.segments
            : []
        setSegments(options)
        setSelectedSegmentSlugs(
          pruneSegmentSlugsToOptions(detail.data.segment_slugs, options),
        )
        if (statuses.ok) setLeadStatuses(statuses.data)
        const attentionData = attention.ok && attention.data ? attention.data : null
        setOpenLead(attentionData)
        if (attentionData?.id) {
          const linkRes = await apiClient.get<{
            payment_link: { status: string; code: string | null } | null
          }>(`/api/leads/payments/link?waCycleId=${attentionData.id}`)
          if (!cancelled && linkRes.ok && linkRes.data?.payment_link) {
            const link = linkRes.data.payment_link
            const statusLabel =
              link.status === 'pagado'
                ? 'Pagado'
                : link.status === 'parcial'
                  ? 'Parcial'
                  : link.status === 'revertido'
                    ? 'Revertido'
                    : 'Asociado'
            setPaymentLinkLabel(
              link.code
                ? `Pago ${statusLabel} · ${link.code}`
                : `Pago ${statusLabel}`,
            )
          } else if (!cancelled) {
            setPaymentLinkLabel(null)
          }
        } else if (!cancelled) {
          setPaymentLinkLabel(null)
        }
        setLoading(false)
        return
      }

      const [opts, segs] = await Promise.all([
        apiClient.get<FilterOptions>(
          categoryQs ? `/api/contacts/filter-options?${categoryQs}` : '/api/contacts/filter-options',
        ),
        apiClient.get<ApiSegment[]>(
          categoryQs ? `/api/segments/active?${categoryQs}` : '/api/segments/active',
        ),
      ])
      if (cancelled) return
      if (!opts.ok) {
        notify.error(opts.error)
        setLoadFailed(true)
        setLoading(false)
        return
      }
      setAttributeDefinitions(opts.data.attribute_definitions)
      setSegments(
        segs.ok
          ? segmentOptionsForAssignment(segs.data)
          : opts.data.segments,
      )
      setSelectedSegmentSlugs([])
      setLoading(false)
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [open, mode, contactId, conversationId, category])

  async function onSubmit(values: {
    name: string
    last_name: string
    phone: string
    phone_prefix: string
    phone_local: string
    whatsapp_user_id?: string | null
    email: string
    dni: string
    segments: string[]
    attributes: Record<string, string>
  }) {
    setSaving(true)
    if (mode === 'create') {
      const result = await apiClient.post<{ id: number }>('/api/contacts', {
        name: values.name,
        last_name: values.last_name,
        phone_prefix: values.phone_prefix,
        phone_local: values.phone_local,
        whatsapp_user_id: values.whatsapp_user_id,
        email: values.email || null,
        dni: values.dni || null,
        segments: values.segments,
        attributes: values.attributes,
        category: category || undefined,
      })
      setSaving(false)
      if (!result.ok) {
        notify.error(result.error)
        return
      }
      notify.success('Contacto guardado.')
      onOpenChange(false)
      onSaved()
      return
    }

    if (!contactId) {
      setSaving(false)
      return
    }
    const result = await apiClient.patch<ContactDetail>(`/api/contacts/${contactId}`, {
      name: values.name,
      last_name: values.last_name,
      phone_prefix: values.phone_prefix,
      phone_local: values.phone_local,
      whatsapp_user_id: values.whatsapp_user_id,
      email: values.email || null,
      dni: values.dni || null,
      segments: values.segments,
      attributes: values.attributes,
      category: category || undefined,
    })
    setSaving(false)
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    notify.success('Contacto actualizado.')
    // onSaved antes de cerrar: el padre puede reintentar venta exitosa con el pending.
    onSaved()
    onOpenChange(false)
  }

  useEffect(() => {
    if (!open) {
      setLocalMissingFields([])
      return
    }
    setLocalMissingFields(saleMissingFields)
  }, [open, saleMissingFields])

  // Estado y asesor del ciclo en vivo (cambios desde WA, ONE o Prospectia), sin tocar el formulario.
  useEffect(() => {
    if (!open || mode !== 'edit' || !contactId) return
    let timer: number | undefined
    let cancelled = false
    const refresh = () => {
      timer ??= window.setTimeout(async () => {
        timer = undefined
        const qs = new URLSearchParams({ contact_id: String(contactId) })
        if (conversationId) qs.set('conversation_id', String(conversationId))
        const result = await apiClient.get<{
          id: number
          assigned_user_label: string | null
          lead_status: { id: number; slug?: string; label: string } | null
          closed_at: string | null
        } | null>(`/api/leads/attention/current?${qs}`)
        if (!cancelled && result.ok) setOpenLead(result.data ?? null)
      }, 300)
    }
    const offPush = onInboxPush((push) => {
      if (push.conversation_id === conversationId) refresh()
    })
    const offInvalidated = onInboxInvalidated(refresh)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      offPush()
      offInvalidated()
    }
  }, [open, mode, contactId, conversationId])

  async function onLeadStatusChange(statusId: number) {
    if (!contactId || !contact) return
    setLeadStatusBusy(true)
    const result = await apiClient.patch<{
      lead_status_id: number | null
      lead_status: { id: number; slug: string; label: string } | null
    }>(`/api/leads/contacts/${contactId}/status`, {
      status_id: statusId,
      ...(openLead?.id ? { lead_id: openLead.id } : {}),
      ...(category ? { category } : {}),
      ...(conversationId ? { conversation_id: conversationId } : {}),
    })
    setLeadStatusBusy(false)
    if (!result.ok) {
      if (result.code === 'missing_fields') {
        setLocalMissingFields(result.missing_fields ?? [])
        notify.error(
          result.error ||
            'Completa los datos del contacto antes de marcar venta exitosa',
        )
        return
      }
      notify.error(result.error)
      return
    }
    setLocalMissingFields([])
    setOpenLead((prev) =>
      prev
        ? {
            ...prev,
            lead_status: result.data.lead_status
              ? {
                  id: result.data.lead_status.id,
                  label: result.data.lead_status.label,
                }
              : prev.lead_status,
          }
        : prev,
    )
    notify.success('Estado actualizado')
    onSaved()
  }

  async function onStartAttention() {
    if (!contactId) return
    setAttentionBusy(true)
    const result = await apiClient.post<{
      id: number
      assigned_user_id: number | null
      lead_status_id: number | null
    }>('/api/leads/attention/start', {
      contact_id: contactId,
      conversation_id: conversationId,
    })
    setAttentionBusy(false)
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    setOpenLead({
      id: result.data.id,
      assigned_user_label: null,
      lead_status: result.data.lead_status_id
        ? {
            id: result.data.lead_status_id,
            label:
              leadStatuses.find((s) => s.id === result.data.lead_status_id)
                ?.label || 'Por contactar',
          }
        : { id: 0, label: 'Por contactar' },
      closed_at: null,
    })
    notify.success('Ciclo iniciado')
    onSaved()
  }

  const formKey =
    mode === 'edit'
      ? `edit-${contact?.id ?? contactId ?? 'pending'}-${selectedSegmentSlugs.join(',')}-${segments.map((s) => s.slug).join(',')}`
      : `create-${prefillPhone}-${prefillUserId ?? ''}-${String(prefillName ?? '').trim()}`

  const ready =
    !loading &&
    !loadFailed &&
    (mode === 'create' || contact != null)

  const statusOptions =
    mode === 'edit' && openLead
      ? leadStatuses
          .filter((s) => s.id === openLead.lead_status?.id || (s.active && isManualLeadStage(s.slug)))
          .map((s) => ({ id: s.id, label: s.label }))
      : []

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[min(100%,32rem)]">
        <SheetHeader>
          <SheetTitle>
            {mode === 'create' ? 'Añadir contacto' : 'Editar contacto'}
          </SheetTitle>
          <SheetDescription>
            {mode === 'create'
              ? 'Guarda este usuario de WhatsApp como contacto sin salir del chat.'
              : 'Actualiza los datos del contacto. El chat permanece abierto.'}
          </SheetDescription>
        </SheetHeader>

        <SheetBody>
          {loadFailed ? (
            <p className="text-sm text-muted">No se pudo cargar</p>
          ) : loading || !ready ? (
            <p className="text-sm text-muted">Cargando formulario…</p>
          ) : (
            <>
              {mode === 'edit' && localMissingFields.length > 0 ? (
                <p className="mb-3 text-sm text-bad">
                  Para marcar venta exitosa completa:{' '}
                  {formatSaleMissingFields(localMissingFields)}.
                </p>
              ) : null}
              {mode === 'edit' ? (
                <div className="mb-4 space-y-2 rounded-lg border border-line bg-bg p-3">
                  <p className="text-sm font-medium">Atención actual</p>
                  {openLead ? (
                    <p className="muted text-sm">
                      Estado: {openLead.lead_status?.label || '—'}
                      <br />
                      Asesor: {openLead.assigned_user_label || 'Sin asignar'}
                      {paymentLinkLabel ? (
                        <>
                          <br />
                          {paymentLinkLabel}
                        </>
                      ) : null}
                    </p>
                  ) : (
                    <p className="muted text-sm">
                      Sin ciclo iniciado. Puedes chatear y, si corresponde, iniciar uno nuevo.
                    </p>
                  )}
                  {!openLead ? (
                    <button
                      type="button"
                      disabled={attentionBusy}
                      onClick={() => void onStartAttention()}
                      className="rounded-lg border border-line bg-surface-strong px-3 py-1.5 text-sm disabled:opacity-60"
                    >
                      {attentionBusy ? 'Iniciando…' : 'Iniciar ciclo'}
                    </button>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setPaymentOpen(true)}
                        className="rounded-lg border border-line bg-surface-strong px-3 py-1.5 text-sm"
                      >
                        Asociar pago
                      </button>
                      {!openLead.closed_at &&
                      (openLead.lead_status?.slug === 'promesa_de_compra' ||
                        openLead.lead_status?.slug === 'pago_reportado') ? (
                        <>
                          <select
                            className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
                            value={closeUnpaidReason}
                            disabled={closeUnpaidBusy}
                            onChange={(e) => setCloseUnpaidReason(e.target.value)}
                            aria-label="Motivo cierre sin pago"
                          >
                            <option value="credito">Crédito</option>
                            <option value="fuera_treasury">Pago por otro medio</option>
                            <option value="otro">Otro</option>
                          </select>
                          <button
                            type="button"
                            disabled={closeUnpaidBusy}
                            className="rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-60"
                            onClick={() => {
                              void (async () => {
                                setCloseUnpaidBusy(true)
                                const res = await apiClient.post(
                                  '/api/leads/attention/close-without-payment',
                                  {
                                    cycle_id: openLead.id,
                                    reason: closeUnpaidReason,
                                  },
                                )
                                setCloseUnpaidBusy(false)
                                if (!res.ok) {
                                  notify.error(res.error)
                                  return
                                }
                                notify.success('Ciclo cerrado sin pago')
                                setOpenLead(null)
                                onSaved()
                              })()
                            }}
                          >
                            {closeUnpaidBusy ? 'Cerrando…' : 'Cerrar sin pago'}
                          </button>
                        </>
                      ) : null}
                      {openLead.closed_at ? (
                        <p className="muted w-full text-sm">
                          Ciclo cerrado
                          {paymentLinkLabel ? ` · ${paymentLinkLabel}` : ''}.
                          Puedes asociar o actualizar el pago.
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
              <p className="mb-2 text-sm font-medium">Perfil del contacto</p>
              <ContactForm
                key={formKey}
                formId="inbox-contact-sheet-form"
                hideSubmit
                mode={mode}
                segments={segments}
                attributeDefinitions={attributeDefinitions}
                initial={
                  mode === 'edit' && contact && contactPhoneParts
                    ? {
                        name: contact.name,
                        last_name: contact.last_name,
                        phone: contact.phone ?? '',
                        phone_prefix: contactPhoneParts.prefix,
                        phone_local: contactPhoneParts.local,
                        whatsapp_user_id: contact.whatsapp_user_id,
                        wa_username: contact.wa_username,
                        email: contact.email ?? '',
                        dni: contact.dni ?? contact.attributes.dni ?? '',
                        segments: selectedSegmentSlugs,
                        attributes: contact.attributes,
                      }
                    : {
                        name: String(prefillName ?? '').trim(),
                        last_name: '',
                        phone: '',
                        phone_prefix: phoneParts.prefix,
                        phone_local: phoneParts.local,
                        whatsapp_user_id: prefillUserId || (isWhatsAppBsuid(prefillPhone) ? prefillPhone : null),
                        wa_username: prefillUsername,
                        email: '',
                        dni: '',
                        segments: [],
                        attributes: {},
                      }
                }
                saving={saving}
                onSubmit={onSubmit}
                leadStatusOptions={
                  mode === 'edit' && openLead ? statusOptions : undefined
                }
                leadStatusId={openLead?.lead_status?.id ?? null}
                leadStatusBusy={leadStatusBusy}
                onLeadStatusChange={
                  mode === 'edit' && openLead
                    ? (statusId) => void onLeadStatusChange(statusId)
                    : undefined
                }
              />
            </>
          )}
        </SheetBody>

        <SheetFooter className="justify-between gap-3">
          {mode === 'edit' && contactId ? (
            <Link
              to={`/contacts/${contactId}`}
              className="mr-auto text-sm text-accent hover:underline"
              onClick={() => onOpenChange(false)}
            >
              Abrir perfil completo
            </Link>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <SheetClose disabled={saving}>Cerrar</SheetClose>
            {!loadFailed && ready ? (
              <button
                type="submit"
                form="inbox-contact-sheet-form"
                disabled={saving}
                className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-60"
              >
                {saving
                  ? 'Guardando…'
                  : mode === 'create'
                    ? 'Guardar'
                    : 'Guardar cambios'}
              </button>
            ) : null}
          </div>
        </SheetFooter>
      </SheetContent>
      {openLead && contactId ? (
        <InboxAssociatePaymentDialog
          open={paymentOpen}
          onOpenChange={setPaymentOpen}
          cycleId={openLead.id}
          contactId={contactId}
          contactLabel={
            contact
              ? [contact.name, contact.last_name].filter(Boolean).join(' ')
              : undefined
          }
          onAssociated={() => {
            // Mantener el ciclo (incl. históricos cerrados) y refrescar el vínculo.
            void apiClient
              .get<{
                payment_link: { status: string; code: string | null } | null
              }>(`/api/leads/payments/link?waCycleId=${openLead.id}`)
              .then((linkRes) => {
                if (!linkRes.ok || !linkRes.data?.payment_link) {
                  setPaymentLinkLabel(null)
                  return
                }
                const link = linkRes.data.payment_link
                const statusLabel =
                  link.status === 'pagado'
                    ? 'Pagado'
                    : link.status === 'parcial'
                      ? 'Parcial'
                      : link.status === 'revertido'
                        ? 'Revertido'
                        : 'Asociado'
                setPaymentLinkLabel(
                  link.code
                    ? `Pago ${statusLabel} · ${link.code}`
                    : `Pago ${statusLabel}`,
                )
              })
            onSaved()
          }}
        />
      ) : null}
    </Sheet>
  )
}
