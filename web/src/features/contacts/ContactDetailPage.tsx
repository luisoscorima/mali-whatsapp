import { useEffect, useState } from 'react'
import { isManualLeadStage } from '@/shared/leadStageTone'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { WaBackLink } from '@/shared/ui/shell/WaBackLink'
import { apiClient } from '../../shared/api'
import { notify } from '@/shared/notify'
import { ContactForm } from './ContactForm'
import { splitPhoneForForm } from './phoneUtils'
import { segmentOptionsForAssignment, pruneSegmentSlugsToOptions } from '../segments/segmentOptions'

import { formatContactName } from './contactName'
import { useOpenContactChat } from './openContactChat'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { formatDateTime } from '../../shared/format'
import {
  channelLabel,
  type ContactOriginSummary,
  originPrimaryFields,
  originSecondaryFields,
} from '../leads/originDisplay'

type ContactDetail = {
  id: number
  name: string
  last_name: string
  phone: string | null
  whatsapp_user_id: string | null
  wa_username: string | null
  active: boolean
  email: string | null
  dni: string | null
  segment_slugs: string[]
  lead_status_id: number | null
  lead_status: { id: number; slug: string; label: string } | null
  attributes: Record<string, string>
  attribute_definitions: Array<{
    id: number
    segment_slug: string | null
    slug: string
    label: string
    field_type: string
    options?: string[] | null
    sort_order: number
    required: boolean
  }>
  opt_in_email: boolean
  origins: ContactOriginSummary[]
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
  attribute_definitions: ContactDetail['attribute_definitions']
}

type ApiSegment = {
  id: number
  slug: string
  label: string
  color_key?: string
  active: boolean
  category?: string
}

export function ContactDetailPage() {
  const { id } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [contact, setContact] = useState<ContactDetail | null>(null)
  const [segments, setSegments] = useState<FilterOptions['segments']>([])
  const [selectedSegmentSlugs, setSelectedSegmentSlugs] = useState<string[]>([])
  const [allAttributeDefs, setAllAttributeDefs] = useState<
    ContactDetail['attribute_definitions']
  >([])
  const [leadStatuses, setLeadStatuses] = useState<LeadStatusOption[]>([])
  const [leadStatusBusy, setLeadStatusBusy] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const { openContactChat, linePickerDialog, busy: chatBusy } = useOpenContactChat()

  useEffect(() => {
    if (!id) return
    Promise.all([
      apiClient.get<ContactDetail>(`/api/contacts/${id}`),
      apiClient.get<FilterOptions>('/api/contacts/filter-options'),
      apiClient.get<ApiSegment[]>('/api/segments/active'),
      apiClient.get<LeadStatusOption[]>('/api/leads/statuses'),
    ]).then(([detail, opts, activeSegs, statuses]) => {
      if (!detail.ok) {
        notify.error(detail.error)
        setLoadFailed(true)
        return
      }
      setContact(detail.data)
      if (opts.ok) {
        setAllAttributeDefs(opts.data.attribute_definitions)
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
    })
  }, [id])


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
    if (!id) return
    setSaving(true)
    const result = await apiClient.patch<ContactDetail>(`/api/contacts/${id}`, {
      name: values.name,
      last_name: values.last_name,
      phone_prefix: values.phone_prefix,
      phone_local: values.phone_local,
      whatsapp_user_id: values.whatsapp_user_id,
      email: values.email || null,
      dni: values.dni || null,
      segments: values.segments,
      attributes: values.attributes,
    })
    setSaving(false)
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    notify.success('Contacto actualizado.')
    setContact(result.data)
    if (result.data.id !== Number(id)) {
      navigate(`/contacts/${result.data.id}${location.search}`, { replace: true })
    }
  }

  async function onDelete() {
    if (!id) return
    if (
      !(await confirm({
        title: 'Eliminar contacto',
        description: '¿Eliminar este contacto?',
        confirmLabel: 'Eliminar',
        tone: 'danger',
      }))
    ) {
      return
    }
    const result = await apiClient.delete(`/api/contacts/${id}`)
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    navigate(`/contacts${location.search}`)
  }

  async function onReactivate() {
    if (!id) return
    if (
      !(await confirm({
        title: 'Reactivar contacto',
        description: '¿Reactivar este contacto?',
        confirmLabel: 'Reactivar',
      }))
    ) {
      return
    }
    const result = await apiClient.post<ContactDetail>(
      `/api/contacts/${id}/reactivate`,
      {},
    )
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    setContact(result.data)
    notify.success('Contacto reactivado.')
  }

  async function onOpenChat() {
    const contactId = Number(id)
    if (!contactId) return
    await openContactChat(contactId)
  }

  async function onLeadStatusChange(statusId: number) {
    if (!id || !contact) return
    setLeadStatusBusy(true)
    const result = await apiClient.patch<{
      lead_status_id: number | null
      lead_status: ContactDetail['lead_status']
    }>(`/api/leads/contacts/${id}/status`, {
      status_id: statusId,
      category:
        new URLSearchParams(location.search).get('category') || undefined,
    })
    setLeadStatusBusy(false)
    if (!result.ok) {
      notify.error(result.error)
      return
    }
    setContact((prev) =>
      prev
        ? {
            ...prev,
            lead_status_id: result.data.lead_status_id,
            lead_status: result.data.lead_status,
          }
        : prev,
    )
    notify.success('Estado actualizado')
  }

  if (loadFailed) {
    return <p className="text-muted">No se pudo cargar</p>
  }

  if (!contact) {
    return <p className="text-muted">Cargando contacto…</p>
  }

  const phoneParts = splitPhoneForForm(contact.phone ?? '')
  const listHref = `/contacts${location.search}`
  const statusOptions = leadStatuses
    .filter((s) => s.id === contact.lead_status_id || (s.active && isManualLeadStage(s.slug)))
    .map((s) => ({ id: s.id, label: s.label }))

  return (
    <div className="space-y-4">
      {confirmDialog}
      <div className="contact-detail-heading">
        <WaBackLink to={listHref} label="Volver a contactos" />
        <div className="min-w-0">
          <h1 className="contact-detail-title">
            {formatContactName(contact.name, contact.last_name, contact.wa_username ? `@${contact.wa_username.replace(/^@/, '')}` : 'Usuario de WhatsApp')}
          </h1>
          <p className="contact-detail-phone">{contact.phone ?? (contact.wa_username ? `@${contact.wa_username.replace(/^@/, '')} · Número privado` : 'Número privado')}</p>
        </div>
      </div>

      {!contact.active ? (
        <p className="text-sm text-bad">
          Este contacto está inactivo.
        </p>
      ) : null}

      <div className="rounded-xl border border-line bg-surface-strong p-4">
        <ContactForm
          key={contact.id}
          mode="edit"
          segments={segments}
          attributeDefinitions={allAttributeDefs}
          initial={{
            name: contact.name,
            last_name: contact.last_name,
            phone: contact.phone ?? '',
            phone_prefix: phoneParts.prefix,
            phone_local: phoneParts.local,
            whatsapp_user_id: contact.whatsapp_user_id,
            wa_username: contact.wa_username,
            email: contact.email ?? '',
            dni: contact.dni ?? contact.attributes.dni ?? '',
            segments: selectedSegmentSlugs,
            attributes: contact.attributes,
          }}
          saving={saving}
          onSubmit={onSubmit}
          leadStatusOptions={statusOptions}
          leadStatusId={contact.lead_status_id}
          leadStatusBusy={leadStatusBusy}
          onLeadStatusChange={(statusId) => void onLeadStatusChange(statusId)}
          actions={
            <>
              <button
                type="button"
                disabled={chatBusy || !contact.active}
                onClick={() => void onOpenChat()}
                className="rounded-lg border border-line bg-bg px-4 py-2 text-sm disabled:opacity-60"
              >
                {chatBusy ? 'Abriendo…' : 'Ir al chat'}
              </button>
              {!contact.active ? (
                <button
                  type="button"
                  onClick={() => void onReactivate()}
                  className="rounded-lg border border-line bg-bg px-4 py-2 text-sm"
                >
                  Reactivar contacto
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void onDelete()}
                className="rounded-lg border border-bad px-4 py-2 text-sm text-bad"
              >
                Eliminar contacto
              </button>
            </>
          }
        />
      </div>

      <p className="text-sm">
        <span className="text-muted">Opt-in marketing:</span>{' '}
        {contact.opt_in_email ? 'Sí' : 'No'}
      </p>

      {contact.origins.length > 0 ? (
        <section className="rounded-xl border border-line bg-surface-strong p-4">
          <h2 className="mb-3 font-medium">Orígenes de captación</h2>
          <ul className="space-y-3">
            {contact.origins.map((origin) => {
              const primary = originPrimaryFields(origin)
              const secondary = originSecondaryFields(origin)
              return (
                <li
                  key={origin.id}
                  className="rounded-lg border border-line bg-bg px-3 py-3 text-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">
                      {channelLabel(origin.channel)}
                    </span>
                    <span className="text-xs text-muted">
                      {formatDateTime(origin.last_seen_at)}
                    </span>
                  </div>
                  {primary.curso ? (
                    <p className="mt-2">
                      <span className="text-muted">Curso:</span> {primary.curso}
                      {primary.cursoUrl ? (
                        <>
                          {' '}
                          <a
                            href={primary.cursoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-accent hover:underline"
                          >
                            Ver ficha
                          </a>
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  {primary.fuente ? (
                    <p className="mt-1">
                      <span className="text-muted">Fuente:</span> {primary.fuente}
                    </p>
                  ) : null}
                  {primary.programa ? (
                    <p className="mt-1">
                      <span className="text-muted">Programa:</span>{' '}
                      {primary.programa}
                    </p>
                  ) : null}
                  {primary.sede ? (
                    <p className="mt-1">
                      <span className="text-muted">Sede:</span> {primary.sede}
                    </p>
                  ) : null}
                  {(secondary.source || secondary.leadId) && (
                    <details className="mt-2 text-xs text-muted">
                      <summary className="cursor-pointer">Más detalle</summary>
                      <ul className="mt-1 space-y-0.5 pl-1">
                        {secondary.source ? (
                          <li>Source: {secondary.source}</li>
                        ) : null}
                        {secondary.leadId ? (
                          <li>Lead ID: {secondary.leadId}</li>
                        ) : null}
                      </ul>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      {linePickerDialog}
    </div>
  )
}
