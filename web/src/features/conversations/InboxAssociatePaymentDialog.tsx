import { useEffect, useState } from 'react'
import { apiClient } from '@/shared/api'
import { notify } from '@/shared/notify'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui/shadcn/dialog'

type PaymentCycle = {
  ficha_url: string | null
  payment_data: { participantId: string; participant: string | null; missing: string[] }
}
const paymentFields = [
  ['nombre', 'name', 'Nombres'], ['apellido', 'lastName', 'Apellidos'],
  ['documento', 'documentId', 'Documento'], ['celular', 'phone', 'Celular'], ['correo', 'email', 'Correo'],
] as const

type SettlementKind =
  | 'positive'
  | 'authorized'
  | 'in_progress'
  | 'negative'
  | 'unknown'

type PaymentHit = {
  provider: string
  providerPaymentId: string
  transactionCode: string
  amount: number
  currency: string
  status: string
  settlementKind?: SettlementKind
  customerName: string | null
  customerEmail: string | null
  transactedAt: string | null
}

function settlementKindOf(hit: PaymentHit): SettlementKind {
  if (hit.settlementKind) return hit.settlementKind
  const key = hit.status
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (['liquidada', 'pagado', 'paid', 'approved', 'success', 'successful', 'completed'].includes(key)) {
    return 'positive'
  }
  if (['autorizada', 'authorized', 'processing'].includes(key)) {
    return 'authorized'
  }
  if (['por_pagar', 'pending', 'in_process', 'mediation'].includes(key)) {
    return 'in_progress'
  }
  if (
    [
      'anulada',
      'denegada',
      'expirado',
      'expired',
      'rejected',
      'cancelled',
      'canceled',
      'refunded',
      'failed',
      'denied',
    ].includes(key)
  ) {
    return 'negative'
  }
  return 'unknown'
}

type InboxAssociatePaymentDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  cycleId: number
  contactId: number
  contactLabel?: string
  /** URL de la imagen del chat a guardar como comprobante en Caja. */
  proofUrl?: string
  onAssociated?: () => void
}

const PROVIDERS = [
  { id: 'all', label: 'Todas las fuentes' },
  { id: 'niubiz', label: 'Niubiz' },
  { id: 'paycash', label: 'PagoEfectivo' },
  { id: 'mercadopago', label: 'Mercado Pago' },
] as const

/** Medio de pago sin operación en Treasury (Caja valida en ONE). Todos exigen N° de operación. */
const PAYMENT_METHODS = [
  { id: 'efectivo', label: 'Efectivo' },
  { id: 'tarjeta', label: 'Tarjeta' },
  { id: 'enlace_niubiz', label: 'Enlace Niubiz' },
  { id: 'transferencia_ibk', label: 'Transferencia IBK' },
  { id: 'transferencia_bcp_ah', label: 'Transferencia BCP AH' },
  { id: 'transferencia_bcp_cte', label: 'Transferencia BCP CTE' },
  { id: 'dscto_planilla', label: 'Dscto Planilla' },
  { id: 'beca', label: 'Beca' },
  { id: 'yape', label: 'Yape' },
  { id: 'plin', label: 'Plin' },
  { id: 'plataforma_pago_efectivo', label: 'Plataforma Pago Efectivo' },
  { id: 'mercado_pago', label: 'Mercado Pago' },
] as const

function providerLabel(id: string) {
  return PROVIDERS.find((p) => p.id === id)?.label ?? id
}

function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('es-PE', {
      style: 'currency',
      currency: currency || 'PEN',
    }).format(amount)
  } catch {
    return `${amount} ${currency}`
  }
}

/** Misma lógica visual que TreasuryStatusBadge en MALI ONE. */
function treasuryStatusClass(status: string): string {
  const key = status
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  if (key === 'liquidada' || key === 'pagado') {
    return 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
  }
  if (key === 'autorizada') {
    return 'border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-300'
  }
  if (key === 'por pagar') {
    return 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300'
  }
  if (key === 'anulada' || key === 'denegada' || key === 'expirado') {
    return 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300'
  }
  return 'border-line bg-surface-strong text-muted'
}

function TreasuryStatusChip({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs font-medium ${treasuryStatusClass(status)}`}
    >
      {status}
    </span>
  )
}

/** Modal asesor: reportar el pago del ciclo. Queda en Pago reportado; la Venta exitosa la cierra Caja en ONE. */
export function InboxAssociatePaymentDialog({
  open,
  onOpenChange,
  cycleId,
  onAssociated,
  contactId,
  contactLabel,
  proofUrl,
}: InboxAssociatePaymentDialogProps) {
  const [cycle, setCycle] = useState<PaymentCycle | null>(null)
  const [editing, setEditing] = useState(false)
  const [problem, setProblem] = useState('')
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const data = cycle?.payment_data
  const familyUrl = cycle?.ficha_url ? cycle.ficha_url + '&seccion=familia' : null

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setProblem('')
    void apiClient.get<{ cycle: PaymentCycle | null }>(`/api/leads/one/cycle?waCycleId=${cycleId}`).then(result => {
      if (!active) return
      if (!result.ok) { setProblem(result.error); return }
      setCycle(result.data.cycle)
      setEditing(Boolean(result.data.cycle?.payment_data?.missing.length))
    }).catch(() => {
      if (active) setProblem('No se pudo consultar la ficha de ONE.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open, cycleId, refresh])

  const [provider, setProvider] = useState<string>('all')
  const [code, setCode] = useState('')
  const [hits, setHits] = useState<PaymentHit[]>([])
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [withoutMethod, setWithoutMethod] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) {
      setCycle(null)
      setEditing(false)
      setLoading(true)
      setCode('')
      setAmount('')
      setWithoutMethod('')
      setNote('')
      setHits([])
      setSelectedCode(null)
      setProvider('all')
      setBusy(false)
    }
  }, [open])

  async function lookup() {
    const q = code.trim()
    if (q.length < 4) {
      notify.error('Escribe al menos 4 caracteres del código')
      return
    }
    setBusy(true)
    setSelectedCode(null)
    try {
      const qs = new URLSearchParams({ code: q })
      if (provider !== 'all') qs.set('provider', provider)
      const res = await apiClient.get<{ hits?: PaymentHit[] }>(
        `/api/leads/payments/lookup?${qs}`,
      )
      if (!res.ok) {
        notify.error(res.error || 'No se pudo buscar el pago')
        setHits([])
        return
      }
      const list = Array.isArray(res.data?.hits) ? res.data.hits : []
      setHits(list)
      if (!list.length) {
        notify.error('Sin coincidencias. Si no aparece, marca «No encuentro la operación».')
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Error al buscar')
      setHits([])
    } finally {
      setBusy(false)
    }
  }

  async function complete(form: HTMLFormElement) {
    if (!data || busy) return
    const fields = Object.fromEntries(new FormData(form))
    setBusy(true)
    setProblem('')
    try {
      const result = await apiClient.post('/api/leads/payments/complete', {
        ...fields, waCycleId: cycleId, participantId: data.participantId,
      })
      if (!result.ok) { setProblem(result.error); return }
      setRefresh(value => value + 1)
    } catch {
      setProblem('No se pudieron guardar los datos en ONE.')
    } finally {
      setBusy(false)
    }
  }

  async function associate() {
    const transactionCode = selectedCode || code.trim()
    const amountAgreed = Number(amount)
    if (!(amountAgreed > 0)) {
      notify.error('Indica el importe acordado')
      return
    }
    if (transactionCode.length < 4) {
      notify.error(
        withoutMethod
          ? 'Indica el N° de operación'
          : 'Elige una coincidencia o escribe el código',
      )
      return
    }
    setBusy(true)
    try {
      const res = await apiClient.post('/api/leads/payments/associate', {
        waCycleId: cycleId,
        participantId: data?.participantId,
        waContactId: contactId,
        amountAgreed,
        transactionCode: transactionCode || undefined,
        ...(proofUrl ? { proofUrl } : {}),
        ...(withoutMethod
          ? { withoutTreasuryMethod: withoutMethod, note: note.trim() || undefined }
          : {}),
      })
      if (!res.ok) {
        if (res.code === 'missing_fields' || res.missing_fields?.length || /faltan datos|participante cambió/i.test(res.error)) {
          if (/participante cambió/i.test(res.error)) notify.error(res.error)
          setRefresh(value => value + 1)
          return
        }
        notify.error(res.error || 'No se pudo reportar el pago')
        return
      }
      notify.success('Pago reportado. Caja lo validará para cerrar la venta.')
      onOpenChange(false)
      onAssociated?.()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'No se pudo reportar el pago')
    } finally {
      setBusy(false)
    }
  }

  const selectedHit = hits.find((h) => h.transactionCode === selectedCode)
  const selectedKind = selectedHit ? settlementKindOf(selectedHit) : null
  const selectedBlocked = !withoutMethod && selectedKind === 'negative'
  const canSubmit =
    Number(amount) > 0 &&
    (Boolean(selectedCode) || code.trim().length >= 4)

  const participant = data?.participant ?? contactLabel ?? 'El contacto'
  /** Beneficiario distinto del contacto: datos de identidad se completan en ONE. */
  const otherParticipant = Boolean(data?.participant)
  const family = <div className="space-y-1 text-sm">
    <p className="text-muted">Participante actual · {participant}{!data?.participant && ' (el mismo contacto)'}.
      {otherParticipant
        ? ' Si faltan datos o quieres cambiarlo, hazlo en Familia de ONE.'
        : ' Aquí editas sus datos; si el alumno es otra persona, elígelo en ONE.'}</p>
    <div className="flex flex-wrap items-center gap-3">
      {familyUrl && <a className="text-accent underline" href={familyUrl} target="_blank" rel="noreferrer">
        {otherParticipant ? 'Abrir Familia en ONE' : 'Elegir otro participante en Familia (ONE)'}
      </a>}
      <button type="button" className="underline" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Actualizar ficha</button>
    </div>
  </div>

  if (loading || editing || problem) return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(96vw,480px)]">
        <DialogHeader>
          <DialogTitle>{loading ? 'Consultando ONE…' : 'Datos para reportar el pago'}</DialogTitle>
          <DialogDescription>Contacto · {contactLabel || 'Sin nombre'} · Ciclo #{cycleId}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {problem && <p role="alert" className="text-sm">{problem}</p>}
          {!loading && editing && data && <>
            {family}
            {otherParticipant
              ? <p className="text-sm">Faltan: {data.missing.join(', ')}. Complétalos en Familia de ONE y pulsa Actualizar ficha.</p>
              : <form id="complete-one-payment" className="space-y-3" onSubmit={event => {
                  event.preventDefault()
                  void complete(event.currentTarget)
                }}>
                  {paymentFields.filter(([field]) => data.missing.includes(field)).map(([, key, label]) =>
                    <label key={key} className="block text-sm">
                      {label} del {key === 'phone' || key === 'email' ? 'contacto' : 'participante'}
                      <input className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2" name={key} required
                        type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'}
                        pattern={key === 'documentId' ? '[a-zA-Z0-9]{8,12}' : undefined}
                        maxLength={key === 'documentId' ? 12 : key === 'phone' ? 20 : 150} disabled={busy} />
                    </label>)}
                </form>}
          </>}
        </DialogBody>
        <DialogFooter>
          <DialogClose disabled={busy}>Cancelar</DialogClose>
          {!loading && (editing
            ? (otherParticipant
              ? (familyUrl
                ? <a className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white" href={familyUrl} target="_blank" rel="noreferrer">Abrir Familia</a>
                : null)
              : <button type="submit" form="complete-one-payment" disabled={busy}
                  className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white">{busy ? 'Guardando…' : 'Guardar y volver al pago'}</button>)
            : <button type="button" onClick={() => setRefresh(value => value + 1)}>Reintentar</button>)}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(96vw,480px)]">
        <DialogHeader>
          <DialogTitle>Reportar pago</DialogTitle>
          <DialogDescription>
            Reporta el pago sin salir del chat
            {contactLabel ? ` · ${contactLabel}` : ''}. Ciclo #{cycleId}. Caja
            lo valida en MALI ONE.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {family}
          {proofUrl ? (
            <p className="text-sm">
              Comprobante adjunto ·{' '}
              <a className="text-accent underline" href={proofUrl} target="_blank" rel="noreferrer">
                ver imagen
              </a>
            </p>
          ) : null}
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Importe acordado (S/)</span>
            <input
              type="number"
              min="0.01"
              step="0.01"
              required
              className="w-full rounded-lg border border-line bg-bg px-3 py-2"
              value={amount}
              disabled={busy}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={Boolean(withoutMethod)}
              disabled={busy}
              onChange={(e) => {
                setSelectedCode(null)
                setWithoutMethod(e.target.checked ? 'efectivo' : '')
              }}
            />
            No encuentro la operación en Treasury
          </label>
          {withoutMethod ? (
            <>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Medio de pago</span>
                <select
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2"
                  value={withoutMethod}
                  disabled={busy}
                  onChange={(e) => setWithoutMethod(e.target.value)}
                >
                  {PAYMENT_METHODS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">N° de operación</span>
                <input
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2"
                  value={code}
                  disabled={busy}
                  required
                  maxLength={120}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Nota para Caja</span>
                <input
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2"
                  value={note}
                  disabled={busy}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </>
          ) : (
          <>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Fuente</span>
            <select
              className="w-full rounded-lg border border-line bg-bg px-3 py-2"
              value={provider}
              disabled={busy}
              onChange={(e) => setProvider(e.target.value)}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Código / pedido / CIP</span>
            <input
              className="w-full rounded-lg border border-line bg-bg px-3 py-2"
              value={code}
              disabled={busy}
              placeholder="Primeros dígitos o código completo"
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void lookup()
                }
              }}
            />
          </label>
          <button
            type="button"
            disabled={busy || code.trim().length < 4}
            className="rounded-lg border border-line bg-surface-strong px-3 py-1.5 text-sm disabled:opacity-60"
            onClick={() => void lookup()}
          >
            {busy ? 'Buscando…' : 'Buscar'}
          </button>
          {hits.length > 0 ? (
            <ul className="max-h-56 space-y-2 overflow-y-auto">
              {hits.map((hit) => {
                const active = selectedCode === hit.transactionCode
                const kind = settlementKindOf(hit)
                const blocked = kind === 'negative'
                return (
                  <li key={`${hit.provider}-${hit.providerPaymentId}`}>
                    <button
                      type="button"
                      disabled={busy || blocked}
                      onClick={() => {
                        if (blocked) return
                        setSelectedCode(hit.transactionCode)
                        setCode(hit.transactionCode)
                      }}
                      className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${
                        blocked
                          ? 'cursor-not-allowed border-line bg-bg opacity-60'
                          : active
                            ? 'border-accent bg-accent/10'
                            : 'border-line bg-bg hover:bg-surface-strong'
                      }`}
                    >
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        <span>
                          {providerLabel(hit.provider)} · {hit.transactionCode}
                        </span>
                        <TreasuryStatusChip status={hit.status} />
                      </span>
                      <span className="muted mt-0.5 block">
                        {formatMoney(hit.amount, hit.currency)}
                        {hit.customerName ? ` · ${hit.customerName}` : ''}
                        {hit.customerEmail ? ` · ${hit.customerEmail}` : ''}
                        {blocked ? ' · No asociable (denegado/anulado)' : ''}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : null}
          </>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogClose disabled={busy}>Cancelar</DialogClose>
          <button
            type="button"
            disabled={busy || selectedBlocked || !canSubmit}
            className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-60"
            onClick={() => void associate()}
          >
            {busy ? 'Reportando…' : 'Reportar pago'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
