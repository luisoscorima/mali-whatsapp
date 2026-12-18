import { useEffect, useState } from 'react'
import { apiClient } from '@/shared/api'
import { notify } from '@/shared/notify'
import { isManualLeadStage, leadStageDot } from '@/shared/leadStageTone'

export type LeadStatusOption = {
  id: number
  slug: string
  label: string
  active: boolean
}

type InboxLeadStatusPickerProps = {
  currentStatusId: number | null
  busy?: boolean
  /** Educación sin ciclo abierto: mostrar iniciar en lugar de estados. */
  needsStartAttention?: boolean
  /** Promesa de compra / Pago reportado, o venta cerrada sin payment_link: reportar pago. */
  needsAssociatePayment?: boolean
  /** Si el ciclo está cerrado, etiqueta del último estado (p. ej. Venta exitosa). */
  closedStatusLabel?: string | null
  onStartAttention?: () => void | boolean | Promise<void | boolean>
  onAssociatePayment?: () => void
  /** Ciclo abierto: además de reportar el pago se puede cambiar el estado. */
  cycleOpen?: boolean
  onSelect: (statusId: number) => void | boolean | Promise<void | boolean>
}

export function InboxLeadStatusPicker({
  currentStatusId,
  busy = false,
  needsStartAttention = false,
  needsAssociatePayment = false,
  closedStatusLabel = null,
  onStartAttention,
  onAssociatePayment,
  cycleOpen = false,
  onSelect,
}: InboxLeadStatusPickerProps) {
  const associateOnly = needsAssociatePayment && !cycleOpen
  const [options, setOptions] = useState<LeadStatusOption[]>([])
  const [loading, setLoading] = useState(
    !needsStartAttention && !associateOnly,
  )

  useEffect(() => {
    if (needsStartAttention || associateOnly) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    void apiClient
      .get<LeadStatusOption[]>('/api/leads/statuses')
      .then((r) => {
        if (cancelled) return
        setLoading(false)
        if (!r.ok) {
          notify.error(r.error)
          return
        }
        setOptions(r.data)
      })
    return () => {
      cancelled = true
    }
  }, [needsStartAttention, associateOnly])

  if (needsStartAttention) {
    const closed = Boolean(closedStatusLabel)
    return (
      <div className="inbox-oneclick-picker space-y-2 p-3">
        <p className="muted text-sm">
          {closed
            ? `Ciclo cerrado (${closedStatusLabel}). Inicia uno nuevo solo si corresponde otra venta.`
            : 'Aún no hay ciclo iniciado en esta categoría. Inícialo para poder cambiar el estado.'}
        </p>
        <button
          type="button"
          disabled={busy || !onStartAttention}
          className="w-full rounded-lg border border-line bg-surface-strong px-3 py-2 text-sm font-medium disabled:opacity-60"
          onClick={() => {
            if (!onStartAttention) return
            void Promise.resolve(onStartAttention())
          }}
        >
          {busy ? 'Iniciando…' : closed ? 'Iniciar nuevo ciclo' : 'Iniciar ciclo'}
        </button>
      </div>
    )
  }

  if (loading) {
    return <p className="text-sm text-muted p-2">Cargando estados…</p>
  }

  const visible = options.filter(
    (s) => s.id === currentStatusId || (s.active && isManualLeadStage(s.slug)),
  )

  return (
    <div className="inbox-oneclick-picker">
      {needsAssociatePayment ? (
        <div
          className={`space-y-2 p-3${cycleOpen ? ' border-b border-line' : ''}`}
        >
          <p className="muted text-sm">
            {cycleOpen
              ? 'Reporta el pago: el ciclo queda en Pago reportado y Caja lo valida en MALI ONE para cerrar la venta.'
              : 'Venta cerrada sin pago vinculado. Reporta el cobro para registrar el vínculo.'}
          </p>
          <button
            type="button"
            disabled={busy || !onAssociatePayment}
            className="w-full rounded-lg border border-line bg-surface-strong px-3 py-2 text-sm font-medium disabled:opacity-60"
            onClick={() => onAssociatePayment?.()}
          >
            Reportar pago
          </button>
        </div>
      ) : null}
      {/* Históricos ya cerrados: solo asociar; no cambiar estado del ciclo cerrado. */}
      {associateOnly ? null : (
        <div
          className="inbox-oneclick-picker__list"
          role="listbox"
          aria-label="Estado del lead"
        >
          {visible.length === 0 ? (
            <p className="text-sm text-muted p-2">No hay estados configurados</p>
          ) : (
            visible.map((status) => (
              <button
                key={status.id}
                type="button"
                role="option"
                aria-selected={currentStatusId === status.id}
                // La etapa actual automática (Por contactar, Contactado…) se ve, pero no se elige.
                disabled={busy || !isManualLeadStage(status.slug)}
                className={`inbox-oneclick-picker__option${currentStatusId === status.id ? ' is-active' : ''}`}
                onClick={() => void onSelect(status.id)}
              >
                <span className={`mr-2 inline-block size-2 rounded-full ${leadStageDot(status.slug)}`} aria-hidden />
                {status.label}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
