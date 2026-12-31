import { ExternalLink, ImagePlus, MessageSquare, ReceiptText, Save, Trash2, UserRound, Wallet } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { apiClient } from '@/shared/api'
import { readInboxDraft, writeInboxDraft } from '@/shared/api/inboxDraftStorage'
import { notify } from '@/shared/notify'
import { PaymentSection } from './PaymentSection'
import { InboxPurchaseFields, type Purchase, type PurchaseOptions, type SoldItem } from './InboxPurchaseFields'
import { ZoomableProof } from './ChatImageLightbox'
import { paymentCodeField, validRuc } from './payment-checks'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { RadioCard } from '@/shared/ui/RadioCard'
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

type EditablePayment = { id: string; amount: number; code: string; method: string | null; paid_on?: string | null; note: string | null;
  receipt_type?: string | null; invoice_ruc?: string | null; invoice_name?: string | null
  item: SoldItem | null; items?: SoldItem[]
  /** Todos sus vouchers, el primero incluido, y cuánto de ellos es de otros alumnos. */
  vouchers?: { id: string; code: string | null; amount: number; method: string | null; paid_on: string | null }[]; others_amount?: number
  /** Pago de varios alumnos: se corrige completo en MALI ONE. */
  family?: { total: number; students: { name: string }[] } | null }
/** Voucher adicional del mismo pago. `id`: uno ya enviado; conserva su imagen si no se sube otra. */
type ExtraVoucher = { key: string; id?: string; code: string; amount: string; method: string; paidOn: string; proof: string }
const MAX_EXTRA_VOUCHERS = 4
/** ONE recibe hasta 25 MB por envío y la imagen crece un tercio al enviarse. */
const MAX_IMAGES_LENGTH = 24 * 1024 * 1024
const cents = (value: string | number) => Math.round(Number(value) * 100)
const base64Of = (dataUrl: string) => dataUrl ? dataUrl.slice(dataUrl.indexOf(',') + 1) : undefined
/** Lee la imagen elegida como data URL; avisa si no sirve. */
function pickImage(event: ChangeEvent<HTMLInputElement>, onPick: (dataUrl: string) => void) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    notify.error('Sube una imagen JPG, PNG o WebP. Si tienes un PDF, toma una captura del voucher.')
    return
  }
  if (file.size > 8 * 1024 * 1024) {
    notify.error('La imagen supera 8 MB.')
    return onPick('')
  }
  const reader = new FileReader()
  reader.onload = () => onPick(String(reader.result))
  reader.readAsDataURL(file)
}
type PaymentOptions = PurchaseOptions & {
  observed: EditablePayment[]
  /** Los que Caja aún no revisa: también se pueden corregir. */
  pending?: EditablePayment[]
  /** Ya hay una compra con boleta en este ciclo. */
  billed?: boolean
  members: { id: string; name: string }[]
  contactId: string
  /** El cliente tiene otra ficha en ONE con un ciclo abierto: coordinación lo resuelve antes de otro reporte. */
  duplicate_notice?: string | null
}

type PaymentCycle = {
  category: string
  interest_course?: string
  interest_sede?: string
  closed_at?: string
  payment_review_pending?: boolean
  ficha_url: string | null
  payment_data: { participantId: string; participant: string | null; missing: string[]
    /** Datos actuales en ONE para prellenar; celular y correo pueden ser del contacto. */
    values?: Record<string, string | null>
    /** Ficha del cliente en ONE: titular de la boleta si sale a su nombre. */
    contact?: { name: string | null; lastName: string | null; documentId: string | null } }
}
/** Factura, o boleta a nombre del alumno o del cliente del chat (padre, madre o apoderado). */
type Receipt = 'alumno' | 'cliente' | 'factura'
/** Mismas listas que MALI ONE (`packages/shared/src/educacion-leads.ts`). */
const DOCUMENT_TYPES = { dni: 'DNI', ce: 'Carné de extranjería', pasaporte: 'Pasaporte' }
const GENDERS = { femenino: 'Femenino', masculino: 'Masculino', otro: 'Otro' }
const LIMA_DISTRICTS = [
  'Ancón',
  'Ate',
  'Barranco',
  'Breña',
  'Carabayllo',
  'Chaclacayo',
  'Chorrillos',
  'Cieneguilla',
  'Comas',
  'El Agustino',
  'Independencia',
  'Jesús María',
  'La Molina',
  'La Victoria',
  'Lima',
  'Lince',
  'Los Olivos',
  'Lurigancho',
  'Lurín',
  'Magdalena del Mar',
  'Miraflores',
  'Pachacámac',
  'Pucusana',
  'Pueblo Libre',
  'Puente Piedra',
  'Punta Hermosa',
  'Punta Negra',
  'Rímac',
  'San Bartolo',
  'San Borja',
  'San Isidro',
  'San Juan de Lurigancho',
  'San Juan de Miraflores',
  'San Luis',
  'San Martín de Porres',
  'San Miguel',
  'Santa Anita',
  'Santa María del Mar',
  'Santa Rosa',
  'Santiago de Surco',
  'Surquillo',
  'Villa El Salvador',
  'Villa María del Triunfo',
]
const PERU_DEPARTMENTS = [
  'Amazonas',
  'Áncash',
  'Apurímac',
  'Arequipa',
  'Ayacucho',
  'Cajamarca',
  'Callao',
  'Cusco',
  'Huancavelica',
  'Huánuco',
  'Ica',
  'Junín',
  'La Libertad',
  'Lambayeque',
  'Lima',
  'Loreto',
  'Madre de Dios',
  'Moquegua',
  'Pasco',
  'Piura',
  'Puno',
  'San Martín',
  'Tacna',
  'Tumbes',
  'Ucayali',
]
const DOCUMENT_PATTERN = /^[a-zA-Z0-9]{8,12}$/
const selectFields: Record<string, Record<string, string>> = { documentType: DOCUMENT_TYPES, gender: GENDERS }
const choicesOf = (values: Record<string, string>) =>
  Object.entries(values).map(([id, label]) => <option key={id} value={id}>{label}</option>)

const paymentFields = [
  ['nombre', 'name', 'Nombres'], ['apellido', 'lastName', 'Apellidos'],
  ['tipo de documento', 'documentType', 'Tipo de documento'], ['género', 'gender', 'Género'],
  ['documento', 'documentId', 'Documento'], ['celular', 'phone', 'Celular'], ['correo', 'email', 'Correo'],
  ['fecha de nacimiento', 'birthDate', 'Fecha de nacimiento'],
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
  proofMessageId?: number
  referenceText?: string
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
/** Buscar la operación en Tesorería (Niubiz, MP, BCP…): oculto hasta que se use; mientras tanto se elige el medio de pago a mano. */
const SHOW_TREASURY_SEARCH = false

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

/** Borrador del reporte en la sesión del navegador (sin la imagen); se borra al cerrar sesión. */
type PaymentDraft = {
  correction: string; provider: string; code: string; hits: PaymentHit[]; selectedCode: string | null
  amount: string; withoutMethod: string; note: string; items: SoldItem[] | null
  receipt?: Receipt; ruc?: string; razon?: string; paidOn?: string
  extras?: ExtraVoucher[]; firstAmount?: string; intent?: Intent
}
/** Qué paga este voucher, si el ciclo ya tiene otro pago. Vacío: el asesor todavía no responde. */
type Intent = '' | 'corregir' | 'voucher' | 'saldo' | 'nueva'
const forSeveral = (report?: EditablePayment) => (report?.family?.students.length ?? 0) > 1
/** Los números que ya están en una boleta, dichos en una línea. Si no se puede comprobar, ninguno. */
const usedNumbers = async (cycleId: number, codes: string[]) => (await Promise.all([...new Set(codes.map(value => value.trim()))].filter(value => value.length >= 4)
  .map(async value => {
    const result = await apiClient.post<{ used?: { text: string } | null }>(
      '/api/leads/payments/options', { waCycleId: cycleId, operation: value }).catch(() => null)
    const used = result?.ok ? result.data.used : null
    return used ? [`El N° ${value} ya está en ${used.text}`] : []
  }))).flat()
const draftKey = (cycleId: number) => `pago:${cycleId}`
function readPaymentDraft(cycleId: number): PaymentDraft | null {
  try { return JSON.parse(readInboxDraft(draftKey(cycleId)) || 'null') as PaymentDraft | null } catch { return null }
}

/** Datos del alumno escritos y sin guardar, para no perderlos si se cierra la ventana. `_new`: es un participante nuevo. */
const studentKey = (cycleId: number) => `alumno:${cycleId}`
function readStudentDraft(cycleId: number): Record<string, string> {
  try { return JSON.parse(readInboxDraft(studentKey(cycleId)) || '{}') as Record<string, string> } catch { return {} }
}

const editableOf = (options?: PaymentOptions) => [...options?.observed ?? [], ...options?.pending ?? []]

/** Modal asesor: reportar el pago del ciclo. Queda en Pago reportado; la Venta exitosa la cierra Caja en ONE. */
export function InboxAssociatePaymentDialog({
  open,
  onOpenChange,
  cycleId,
  onAssociated,
  contactId,
  contactLabel,
  proofUrl, proofMessageId, referenceText,
}: InboxAssociatePaymentDialogProps) {
  const [cycle, setCycle] = useState<PaymentCycle | null>(null)
  const [editing, setEditing] = useState(false)
  const [problem, setProblem] = useState('')
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const data = cycle?.payment_data
  const [options, setOptions] = useState<PaymentOptions>()
  const [creating, setCreating] = useState(false)
  const [correction, setCorrection] = useState('')
  const [intent, setIntent] = useState<Intent>('')
  function selectReport(id: string, values: PaymentOptions, next: Intent = id ? 'corregir' : '') {
    setIntent(next)
    const report = editableOf(values).find(r => r.id === id)
    setCorrection(id)
    setCode(report?.code ?? '')
    setAmount(report ? String(report.amount) : '')
    setWithoutMethod(report?.method ?? '')
    setPaidOn(report?.paid_on ?? '')
    const [first, ...others] = report?.vouchers ?? []
    // Otro voucher de la misma compra: se suma a los que ya envió.
    const added = next === 'voucher' ? [{ key: crypto.randomUUID(), code: '', amount: '', method: report?.method ?? '', paidOn: '', proof: '' }] : []
    setExtras([...others.map(row => ({ key: row.id, id: row.id, code: row.code ?? '', amount: String(row.amount), method: row.method ?? '', paidOn: row.paid_on ?? '', proof: '' })), ...added])
    setFirstAmount(first && others.length + added.length ? String(first.amount) : '')
    // Al corregir se conserva el comprobante que se reportó.
    const invoice = report?.receipt_type === 'factura'
    setReceipt(invoice ? 'factura' : report?.invoice_name ? 'cliente' : 'alumno')
    setRuc(invoice ? report.invoice_ruc ?? '' : '')
    setRazon(invoice ? report.invoice_name ?? '' : '')
    setHolder({ name: '', lastName: '', documentId: '' })
    setNote('')
    setHits([])
    setSelectedCode(null)
  }
  const [purchase, setPurchase] = useState<Purchase>(null)
  /** Qué compra del borrador (vuelve a elegirse al montar InboxPurchaseFields) y si se recuperó uno. */
  const [draftItems, setDraftItems] = useState<SoldItem[] | null>(null)
  const [restored, setRestored] = useState(false)
  /** El asesor ya dijo que el pago es de un solo alumno; el de varios se reporta en ONE. */
  const [single, setSingle] = useState(false)
  const [resetKey, setResetKey] = useState(0)
  /** Apagado mientras carga: así no se guarda encima del borrador lo que había antes. */
  const autosave = useRef(false)
  const { confirm, confirmDialog } = useConfirmDialog()
  /** Devuelve el id del participante elegido o creado; existing = se usó una ficha que ya tenía ese documento. */
  async function changeParticipant(input: { person?: object; [key: string]: unknown }): Promise<{ id: string; existing: boolean } | null> {
    setBusy(true)
    try {
      const result = await apiClient.post<{ participant_id: string }>('/api/leads/payments/options', { waCycleId: cycleId, ...input })
      if (!result.ok && result.code === 'document_exists') {
        const ok = await confirm({
          title: 'Ese documento ya tiene ficha', description: result.error,
          confirmLabel: 'Usar esa ficha', cancelLabel: 'Corregir documento',
        })
        const chosen = ok ? await changeParticipant({ person: { ...input.person, use_existing: true } }) : null
        return chosen && { ...chosen, existing: true }
      }
      if (!result.ok) { notify.error(result.error); return null }
      setCreating(false)
      setRefresh(value => value + 1)
      return { id: result.data.participant_id, existing: false }
    } finally { setBusy(false) }
  }

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setProblem('')
    autosave.current = false
    void apiClient.get<{ cycle: PaymentCycle | null }>(`/api/leads/one/cycle?waCycleId=${cycleId}`).then(async result => {
      if (!active) return
      if (!result.ok) { setProblem(result.error); return }
      const current = result.data.cycle
      const response = await apiClient.post<PaymentOptions>('/api/leads/payments/options', { waCycleId: cycleId })
      if (!active) return
      if (!response.ok) { setProblem(response.error); return }
      const values = response.data
      setOptions(values)
      selectReport(values.observed[0]?.id ?? '', values)
      setDraftItems(null)
      // Borrador de esta sesión: vuelve si su pago observado sigue (o era otro pago).
      const draft = readPaymentDraft(cycleId)
      if (draft && (!draft.correction || editableOf(values).some(r => r.id === draft.correction))) {
        setCorrection(draft.correction); setIntent(draft.intent === 'saldo' && !values.billed ? '' : draft.intent ?? (draft.correction ? 'corregir' : '')); setProvider(draft.provider); setCode(draft.code); setHits(draft.hits)
        setSelectedCode(draft.selectedCode); setAmount(draft.amount); setWithoutMethod(draft.withoutMethod)
        setReceipt(draft.receipt ?? 'alumno'); setRuc(draft.ruc ?? ''); setRazon(draft.razon ?? '')
        setNote(draft.note); setPaidOn(draft.paidOn ?? ''); setExtras(draft.extras ?? []); setFirstAmount(draft.firstAmount ?? ''); setDraftItems(draft.items); setRestored(true)
      }
      autosave.current = true
      setCycle(current)
      const unsaved = Boolean(readStudentDraft(cycleId)._new)
      setCreating(unsaved)
      setEditing(unsaved || Boolean(result.data.cycle?.payment_data?.missing.length))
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
  /** Día del pago según el voucher; empieza vacío para que nadie envíe uno sin mirarlo. */
  const [paidOn, setPaidOn] = useState('')
  const [note, setNote] = useState('')
  /** Código ya terminado de escribir y la boleta de SIGE que lo usa, si hay. */
  const [checked, setChecked] = useState<{ code: string; used: string[] }>({ code: '', used: [] })
  const [receipt, setReceipt] = useState<Receipt>('alumno')
  const [ruc, setRuc] = useState('')
  const [razon, setRazon] = useState('')
  /** Lo que le falta en ONE al cliente para emitir la boleta a su nombre. */
  const [holder, setHolder] = useState({ name: '', lastName: '', documentId: '' })
  /** Comprobante subido a mano (data URL) cuando no viene de una imagen del chat. */
  const [upload, setUpload] = useState('')
  /** Los demás vouchers del pago y, si hay, el importe del primero. */
  const [extras, setExtras] = useState<ExtraVoucher[]>([])
  const [firstAmount, setFirstAmount] = useState('')
  /** Otro voucher de la misma compra: el pago crece con él. */
  const changeExtras = (rows: ExtraVoucher[]) => {
    setExtras(rows)
    const before = intent === 'voucher' && editableOf(options).find(r => r.id === correction)
    if (before) setAmount(String((cents(before.amount) + rows.reduce((sum, row) => sum + (row.id ? 0 : cents(row.amount)), 0)) / 100))
  }
  const setExtra = (key: string, change: Partial<ExtraVoucher>) => changeExtras(extras.map(row => row.key === key ? { ...row, ...change } : row))
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) {
      autosave.current = false
      setRestored(false)
      setSingle(false)
      setDraftItems(null)
      setCreating(false)
      setCycle(null)
      setEditing(false)
      setLoading(true)
      setCode('')
      setAmount('')
      setWithoutMethod('')
      setPaidOn('')
      setNote('')
      setUpload('')
      setExtras([])
      setFirstAmount('')
      setHits([])
      setSelectedCode(null)
      setProvider('all')
      setBusy(false)
    }
  }, [open])

  useEffect(() => {
    if (!open || !autosave.current) return
    // Mientras Qué compra se vuelve a armar (horarios cargando), se conserva lo del borrador.
    const items = purchase?.items ?? draftItems
    const filled = code.trim() || amount.trim() || note.trim() || ruc || razon.trim() || items?.length
    writeInboxDraft(draftKey(cycleId), filled ? JSON.stringify({
      correction, intent, provider, code, hits, selectedCode, amount, withoutMethod, note, items, receipt, ruc, razon, paidOn,
      extras: extras.map(row => ({ ...row, proof: '' })), firstAmount,
    } satisfies PaymentDraft) : '')
  }, [open, cycleId, correction, intent, provider, code, hits, selectedCode, amount, withoutMethod, note, purchase, draftItems, receipt, ruc, razon, paidOn, extras, firstAmount])
  useEffect(() => { if (purchase) setDraftItems(null) }, [purchase])

  // Los avisos del código esperan a que termine de escribirlo.
  const codesKey = [code, ...extras.map(row => row.code)].join('|')
  useEffect(() => {
    const value = code.trim()
    setChecked({ code: '', used: [] })
    if (!open || !withoutMethod) return
    let active = true
    const timer = setTimeout(() => {
      if (value.length >= 4) setChecked({ code: value, used: [] })
      void usedNumbers(cycleId, codesKey.split('|')).then(used => { if (active && used.length) setChecked(current => ({ ...current, used })) })
    }, 600)
    return () => { active = false; clearTimeout(timer) }
  }, [open, cycleId, code, codesKey, withoutMethod])

  function discardDraft() {
    writeInboxDraft(draftKey(cycleId), '')
    if (options) selectReport(options.observed[0]?.id ?? '', options)
    setDraftItems(null)
    setRestored(false)
    setResetKey(value => value + 1)
  }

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
    const { phone, email, birthDate, place, ...person } = Object.fromEntries(new FormData(form)) as Record<string, string>
    // Un distrito de Lima implica el departamento; «dep:» es alguien de fuera de Lima Metropolitana.
    const extra = {
      birthDate, ...(place?.startsWith('dep:') ? { department: place.slice(4) } : { district: place }),
    }
    let participantId = data.participantId
    if (creating) {
      const created = await changeParticipant({ person: {
        name: person.name, last_name: person.lastName, document_type: person.documentType,
        document_id: person.documentId, gender: person.gender,
      } })
      // Una ficha que ya existía puede tener otros datos pendientes: el formulario se recarga con ella.
      if (!created) return
      // Ya es el participante: si lo demás no se guarda, su formulario se abre con lo escrito.
      writeInboxDraft(studentKey(cycleId), created.existing ? '' : JSON.stringify({ ...extra, phone, email, place }))
      if (created.existing) return
      participantId = created.id
    }
    setBusy(true)
    setProblem('')
    try {
      const result = await apiClient.post('/api/leads/payments/complete', {
        ...(creating ? {} : person), ...extra, phone, email, waCycleId: cycleId, participantId,
      })
      if (!result.ok) { setProblem(result.error); return }
      writeInboxDraft(studentKey(cycleId), '')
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
      const used = await usedNumbers(cycleId, [transactionCode, ...extras.map(row => row.code)])
      if (used.length && !await confirm({
        title: '¿Estás seguro de continuar?', description: `${used.join(' ')} Continúa solo si el número es correcto.`, confirmLabel: 'Aceptar', cancelLabel: 'Cancelar',
      })) return
      const res = await apiClient.post<{ payment?: { own_cycle?: boolean } }>('/api/leads/payments/associate', {
        waCycleId: cycleId,
        participantId: data?.participantId,
        waContactId: contactId,
        amountAgreed,
        transactionCode: transactionCode || undefined,
        correctedFromId: correction || undefined,
        newPurchase: intent === 'nueva' || undefined,
        proofMessageId,
        proofImage: proofMessageId ? undefined : base64Of(upload),
        ...(extras.length || (observed?.vouchers?.length ?? 0) > 1 ? { vouchers: extras.map(row => ({
          id: row.id, code: row.code.trim(), amount: Number(row.amount), method: row.method, paid_on: row.paidOn, proof_image: base64Of(row.proof),
        })) } : {}),
        ...purchase?.body,
        receiptType: receipt === 'factura' ? 'factura' : 'boleta',
        ...(toClient ? {
          receiptToContact: true, holderName: holder.name.trim() || undefined, holderLastName: holder.lastName.trim() || undefined,
          holderDocumentId: holder.documentId.trim() || undefined,
        } : {}),
        ...(receipt === 'factura' ? { invoiceRuc: ruc, invoiceName: razon.trim() } : {}),
        ...(withoutMethod
          ? { withoutTreasuryMethod: withoutMethod, paidOn, note: note.trim() || undefined }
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
      notify.success(res.data?.payment?.own_cycle
        ? 'Este pago es de otro curso: quedó en su propio ciclo, en MALI ONE. Caja lo validará.'
        : 'Pago reportado. Caja lo validará para cerrar la venta.')
      autosave.current = false
      writeInboxDraft(draftKey(cycleId), '')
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
  const duplicateNotice = correction ? null : options?.duplicate_notice
  // Si el alumno es el mismo cliente, no se pregunta a nombre de quién sale la boleta.
  const hasOtherStudent = Boolean(data && options && data.participantId !== options.contactId)
  const toClient = receipt === 'cliente' && hasOtherStudent
  const holderMissing = {
    name: !data?.contact?.name?.trim(), lastName: !data?.contact?.lastName?.trim(),
    documentId: !DOCUMENT_PATTERN.test(data?.contact?.documentId?.trim() ?? ''),
  }
  const receiptReady = receipt === 'factura' ? validRuc(ruc) && Boolean(razon.trim())
    : !toClient || ((!holderMissing.name || Boolean(holder.name.trim())) && (!holderMissing.lastName || Boolean(holder.lastName.trim()))
      && (!holderMissing.documentId || DOCUMENT_PATTERN.test(holder.documentId.trim())))
  // Con la operación de Tesorería la fecha sale de ella.
  const manual = Boolean(withoutMethod) || !SHOW_TREASURY_SEARCH
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date())
  const futureDate = paidOn > today
  // Los vouchers deben sumar el pago; al corregir la parte de un alumno, también cuenta lo de los demás.
  const observed = editableOf(options).find(r => r.id === correction)
  const deposit = (cents(amount) + cents(observed?.others_amount ?? 0)) / 100
  const paidSum = [firstAmount, ...extras.map(row => row.amount)].reduce((sum, value) => sum + cents(value), 0) / 100
  const vouchersMissing = extras.length ? [!(cents(firstAmount) > 0) && 'el importe del voucher 1', ...extras.flatMap((row, index) => [
    !(cents(row.amount) > 0) && 'el importe', !row.method && 'el medio', row.code.trim().length < 4 && 'el N° de operación',
    (!row.paidOn || row.paidOn > today) && 'la fecha', !row.proof && !row.id && 'la imagen',
  ].filter(Boolean).map(text => `${text} del voucher ${index + 2}`))].filter(Boolean) : []
  const vouchersDiffer = extras.length > 0 && !vouchersMissing.length && cents(deposit) !== cents(paidSum)
  const heavy = [upload, ...extras.map(row => row.proof)].reduce((size, image) => size + image.length, 0) > MAX_IMAGES_LENGTH
  /** Con otro pago en el ciclo hay que decir qué paga este voucher; uno de varios alumnos se corrige en ONE. */
  const asks = Boolean(options && (editableOf(options).length || options.billed))
  const several = forSeveral(observed)
  const canSubmit = (!asks || Boolean(intent)) && !several && receiptReady && !vouchersMissing.length && !vouchersDiffer && !heavy && (!manual || (Boolean(paidOn) && !futureDate)) && !duplicateNotice && Boolean(purchase && !purchase.pending && !creating && (!proofUrl || proofMessageId)) &&
    Number(amount) > 0 &&
    (SHOW_TREASURY_SEARCH || Boolean(withoutMethod)) &&
    (Boolean(selectedCode) || code.trim().length >= 4)

  const codeField = paymentCodeField(withoutMethod, checked.code)
  /** Lo que falta, para no dejar el botón bloqueado sin decir por qué. */
  const missing = [
    asks && !intent && 'decir qué paga este voucher', several && 'corregirlo en MALI ONE: es de varios alumnos',
    (!purchase || purchase.pending) && 'completar qué compra', !(Number(amount) > 0) && 'el importe',
    !receiptReady && (receipt === 'factura' ? 'un RUC válido y la razón social' : 'los datos del cliente para la boleta'),
    !SHOW_TREASURY_SEARCH && !withoutMethod && 'el medio de pago',
    !selectedCode && code.trim().length < 4 && `el ${codeField.label} (4 caracteres o más)`,
    manual && (!paidOn ? 'la fecha del pago' : futureDate && 'corregir la fecha del pago'),
    ...vouchersMissing, vouchersDiffer && 'que los vouchers sumen lo mismo que el pago', heavy && 'imágenes más livianas (juntas pasan de 18 MB)',
  ].filter(Boolean).join(', ')
  const preview = proofUrl || upload
  const reference = (referenceText || preview) && (
    <aside className="grid min-w-0 gap-3 md:sticky md:top-0 md:max-h-[60vh] md:overflow-y-auto">
      {referenceText && <div className="rounded-xl rounded-tl-none border border-line bg-accent-soft p-3">
        <p className="mb-1 text-xs font-medium text-accent">Mensaje de {contactLabel || 'cliente'}</p>
        <p className="select-text whitespace-pre-wrap break-words text-sm">{referenceText}</p>
      </div>}
      {preview && <ZoomableProof src={preview} alt="Comprobante del pago" className="max-h-[56vh] w-full" />}
    </aside>
  )
  const dialogWidth = reference ? 'w-[min(96vw,960px)]' : 'w-[min(96vw,480px)]'
  const layout = reference ? 'grid items-start gap-4 md:grid-cols-2' : ''
  const inCaja = options?.pending?.some(r => r.id === correction)
  const participant = data?.participant ?? contactLabel ?? 'El contacto'
  const clientName = [data?.contact?.name, data?.contact?.lastName].filter(Boolean).join(' ') || contactLabel || 'El cliente'
  const choice = (name: string, label: string, hint: string, active: boolean, onPick: () => void) =>
    <RadioCard name={name} disabled={busy} checked={active} onChange={onPick}>
      <span className="block font-medium">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}
    </RadioCard>
  const field = 'w-full rounded-lg border bg-transparent px-3 py-2 text-sm'
  const crmUrl = import.meta.env.VITE_MALI_ONE_CRM_URL?.trim()
  const oneUrl = crmUrl && /^https?:\/\//i.test(crmUrl) ? crmUrl : null
  const family = <PaymentSection Icon={UserRound} title="Alumno">
    {duplicateNotice && <p role="alert" className="rounded-lg border border-red-500 p-2">{duplicateNotice}</p>}
    <label className="block">Alumno de este pago *
      <select className={field} disabled={busy || Boolean(cycle?.closed_at || cycle?.payment_review_pending)}
        value={creating ? 'new' : data?.participantId} onChange={event => {
          const id = event.target.value
          // Un participante nuevo se llena en el mismo formulario de datos, vacío.
          writeInboxDraft(studentKey(cycleId), '')
          setCreating(id === 'new')
          if (id === 'new') setEditing(true)
          else void changeParticipant(id === options?.contactId ? { same_as_contact: true } : { person_id: id })
        }}>
        {options?.members.map(m => <option key={m.id} value={m.id}>{m.name} {m.id === options.contactId && '(mismo contacto)'}</option>)}
        <option value="new">Cambiar por un alumno nuevo (hijo, familiar u otra persona)</option>
      </select>
    </label>
    {!(cycle?.closed_at || cycle?.payment_review_pending) && <p className="text-xs text-muted">
      Si eliges otro, reemplaza al actual. ¿Pagan dos o más?{' '}
      {cycle?.ficha_url ?? oneUrl ? <a href={cycle?.ficha_url ?? oneUrl ?? ''} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline">Repórtalo en MALI ONE</a> : 'Repórtalo en MALI ONE'}.
    </p>}
    {(cycle?.closed_at || cycle?.payment_review_pending) && <p role="status" className="text-xs text-muted">
      {cycle.closed_at ? 'Este ciclo está cerrado' : 'Este ciclo tiene un pago en revisión de Caja'}: no se cambia su participante.
      Para otro alumno o curso, usa «Reportar pago» en la ficha de MALI ONE.{' '}
      {oneUrl && <a href={oneUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline">Abrir MALI ONE</a>}
    </p>}
    {confirmDialog}
  </PaymentSection>
  const values = data?.values ?? {}
  const unsaved = readStudentDraft(cycleId)
  const typed = Boolean(unsaved._new) === creating ? unsaved : {}
  // Los campos que faltan se marcan en rojo (:invalid); los que ONE ya tiene se ven sin editar.
  const dataInputs = data && paymentFields.map(([name, key, label]) => {
    const contactField = key === 'phone' || key === 'email'
    const open = data.missing.includes(name) || (creating && !contactField)
    const props = {
      name: open ? key : undefined, required: open, defaultValue: open ? typed[key] ?? '' : values[key] ?? '',
      className: `${field} invalid:border-red-500 read-only:opacity-60 disabled:opacity-60`,
    }
    return <label key={key} className="block text-sm">
      {label}{contactField ? ' del contacto' : ''}{open && ' *'}
      {selectFields[key]
        ? <select {...props} disabled={busy || !open}>
          <option value="" disabled>Elige…</option>
          {choicesOf(selectFields[key])}
        </select>
        : <input {...props} readOnly={!open} disabled={busy}
          type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : key === 'birthDate' && open ? 'date' : 'text'}
          pattern={!open ? undefined : key === 'documentId' ? '[a-zA-Z0-9]{8,12}' : key === 'email' ? '.+@.+[.][^.]{2,}' : undefined}
          title={key === 'email' && open ? 'Escribe el correo completo, con su final, por ejemplo «.com»' : undefined}
          maxLength={key === 'documentId' ? 12 : key === 'phone' ? 20 : 150} />}
    </label>
  })
  const placeOpen = Boolean(data && (data.missing.includes('distrito') || creating))
  // Un participante nuevo suele vivir donde el actual: se propone y se puede cambiar.
  const sharedPlace = !creating ? '' : LIMA_DISTRICTS.includes(values.district ?? '') ? values.district ?? ''
    : !values.district && PERU_DEPARTMENTS.includes(values.department ?? '') ? `dep:${values.department}` : ''
  const dataFields = data && <>
    {dataInputs}
    <label className="block text-sm">
      Distrito{placeOpen && ' *'}
      {placeOpen
        ? <select name="place" required defaultValue={typed.place ?? sharedPlace} disabled={busy} className={`${field} invalid:border-red-500`}>
          <option value="" disabled>Elige…</option>
          <optgroup label="Lima Metropolitana">
            {LIMA_DISTRICTS.map(name => <option key={name}>{name}</option>)}
          </optgroup>
          <optgroup label="Fuera de Lima Metropolitana (departamento)">
            {PERU_DEPARTMENTS.map(name => <option key={name} value={`dep:${name}`}>{name}</option>)}
          </optgroup>
        </select>
        : <input readOnly value={values.district || values.department || ''} className={`${field} opacity-60`} />}
    </label>
  </>

  // Al corregir o seguir un borrador ya se eligió antes.
  if (!loading && !problem && !single && !correction && !restored && !creating) {
    const card = 'block w-full rounded-lg border border-line p-3 text-left text-sm transition-colors hover:border-accent hover:bg-accent-soft focus-visible:ring-2 focus-visible:ring-accent'
    const ficha = cycle?.ficha_url ?? oneUrl
    const many = <>
      <span className="flex items-center gap-1 font-medium">Dos o más alumnos {ficha && <ExternalLink size={14} aria-hidden="true" />}</span>
      <span className="block text-xs text-muted">Se reporta en MALI ONE, en Pagos → Reportar pago, con «+ Agregar otro alumno».</span>
    </>
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="w-[min(96vw,480px)]">
          <DialogHeader>
            <DialogTitle>¿Cuántos alumnos cubre este pago?</DialogTitle>
            <DialogDescription>Contacto · {contactLabel || 'Sin nombre'} · Ciclo #{cycleId}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2">
            <button type="button" className={card} onClick={() => setSingle(true)}>
              <span className="block font-medium">Un solo alumno</span>
              <span className="block text-xs text-muted">Se reporta aquí, aunque haya pagado con varios vouchers.</span>
            </button>
            {ficha ? <a href={ficha} target="_blank" rel="noopener noreferrer" className={card} onClick={() => onOpenChange(false)}>{many}</a>
              : <div className="rounded-lg border border-line p-3 text-sm">{many}</div>}
          </DialogBody>
          <DialogFooter><DialogClose>Cancelar</DialogClose></DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  if (loading || editing || problem) return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={dialogWidth}>
        <DialogHeader>
          <DialogTitle>{loading ? 'Consultando ONE…' : 'Datos para reportar el pago'}</DialogTitle>
          <DialogDescription>Contacto · {contactLabel || 'Sin nombre'} · Ciclo #{cycleId}</DialogDescription>
        </DialogHeader>
        <DialogBody className={layout}>
          {reference}
          <div className="space-y-3">
          {problem && <p role="alert" className="text-sm">{problem}</p>}
          {!loading && editing && data && <>
            {family}
            <p className="text-xs text-muted">Completa lo marcado en rojo: Caja lo necesita para emitir el comprobante.</p>
            <form id="complete-one-payment" key={creating ? 'new' : data.participantId}
              className="grid gap-3 sm:grid-cols-2"
              onChange={event => writeInboxDraft(studentKey(cycleId), JSON.stringify({
                ...Object.fromEntries(new FormData(event.currentTarget)), _new: creating ? '1' : '',
              }))}
              onSubmit={event => {
                event.preventDefault()
                void complete(event.currentTarget)
              }}>
              {dataFields}
            </form>
          </>}
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogClose disabled={busy}>Cancelar</DialogClose>
          {!loading && (editing
            ? (<button type="submit" form="complete-one-payment" disabled={busy}
                  className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-1.5 text-sm text-white"><Save size={16} />{busy ? 'Guardando…' : 'Guardar y volver al pago'}</button>)
            : <button type="button" onClick={() => setRefresh(value => value + 1)}>Reintentar</button>)}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={dialogWidth}>
        <DialogHeader>
          <DialogTitle>Reportar pago</DialogTitle>
          <DialogDescription>
            {contactLabel ? `${contactLabel} · ` : ''}Ciclo #{cycleId}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className={layout}>
          {reference}
          <div className="space-y-3">
          {family}
          {restored && <p role="status" className="text-xs text-muted">
            Se recuperó lo que llenaste en esta sesión (la imagen no se guarda).{' '}
            <button type="button" className="font-medium text-accent underline" disabled={busy} onClick={discardDraft}>Descartar borrador</button>
          </p>}
          {options && asks && <PaymentSection Icon={Wallet} title="¿Qué paga este voucher? *">
            <div className="grid gap-2">
              {([
                ...editableOf(options).filter(r => !forSeveral(r)).map(r => [`voucher:${r.id}`, `Parte de la compra de S/ ${r.amount}`, `Aún sin boleta · ${r.code}`]),
                ...(options.billed ? [['saldo:', 'El saldo de una compra con boleta', '']] : []),
                ['nueva:', 'Una compra nueva', 'Aunque sea el mismo curso'],
                ...options.observed.map(r => [`corregir:${r.id}`, `Corregir lo observado · S/ ${r.amount}`, `${r.code} · ${r.note ?? ''}`]),
                ...(options.pending ?? []).map(r => [`corregir:${r.id}`, `Corregir el que está en Caja · S/ ${r.amount}`, r.code]),
              ]).map(([value, label, hint]) => <Fragment key={value}>{choice('intent', label, hint, `${intent}:${correction}` === value, () => {
                const [next, id = ''] = value.split(':')
                setDraftItems(null); selectReport(id, options, next as Intent)
              })}</Fragment>)}
            </div>
          </PaymentSection>}
          {several && <p role="status" className="rounded-lg border border-line p-3 text-sm">Este pago es de {observed!.family!.students.length} alumnos: se corrige completo en MALI ONE, en Pagos.{' '}
            {(cycle?.ficha_url ?? oneUrl) && <a className="font-medium text-accent underline" href={(cycle?.ficha_url ?? oneUrl)!} target="_blank" rel="noopener noreferrer">Abrir la ficha</a>}</p>}
          {inCaja && <p role="status" className="text-xs text-muted">Caja aún no lo revisa: lo que envíes reemplaza al reporte anterior. Para descartarlo, abre la ficha en MALI ONE.</p>}
          {observed && !inCaja && <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm">
            <p className="text-xs text-muted">Caja observó este pago</p>
            <p className="font-medium break-words whitespace-pre-line">{observed.note}</p>
          </div>}
          {options && cycle && <InboxPurchaseFields key={`${correction}:${resetKey}`} cycleId={cycleId} category={cycle.category} options={options}
            interestCourse={cycle.interest_course} interestSede={cycle.interest_sede} disabled={busy}
            student={{ name: cycle.payment_data.participant ?? cycle.payment_data.values?.name ?? null, birthDate: cycle.payment_data.values?.birthDate }} onChange={setPurchase}
            reported={draftItems ?? observed?.items ?? (observed?.item ? [observed.item] : [])}
            kept={observed?.items ?? (observed?.item ? [observed.item] : [])} confirm={confirm} />}
          <PaymentSection Icon={Wallet} title="Pago">
          {proofUrl ? (
            <p className="text-sm">Comprobante adjunto · toca la imagen para ampliarla</p>
          ) : (
            <div className="flex items-center gap-2">
            <label className="grid flex-1 cursor-pointer justify-items-center gap-1 rounded-lg border-2 border-dashed border-accent/50 bg-accent-soft p-3 text-sm focus-within:ring-2 focus-within:ring-accent">
              <span className="flex items-center gap-2 font-medium text-accent"><ImagePlus size={18} />{upload ? 'Cambiar imagen' : 'Subir comprobante'}</span>
              <span className="text-xs text-muted">JPG, PNG o WebP · hasta 8 MB</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={busy}
                onChange={(e) => pickImage(e, setUpload)}
              />
            </label>
            {upload && <button type="button" disabled={busy} aria-label="Quitar comprobante" className="rounded-md border border-line p-2 text-red-600" onClick={() => setUpload('')}><Trash2 size={16} /></button>}
            </div>
          )}
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Importe de este pago (S/) *</span>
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
          {SHOW_TREASURY_SEARCH && <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={Boolean(withoutMethod)}
              disabled={busy}
              onChange={(e) => {
                setSelectedCode(null)
                setWithoutMethod(e.target.checked ? 'efectivo' : '')
              }}
            />
            No encuentro la operación en Tesorería
          </label>}
          {manual ? (
            <>
              {extras.length > 0 && <label className="block space-y-1 text-sm">
                <span className="font-medium">Importe del voucher 1 (S/) *</span>
                <input type="number" min="0.01" step="0.01" className={field} value={firstAmount} disabled={busy}
                  onChange={(e) => setFirstAmount(e.target.value)} />
              </label>}
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Medio de pago *</span>
                <select
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2"
                  value={withoutMethod}
                  disabled={busy}
                  onChange={(e) => setWithoutMethod(e.target.value)}
                >
                  <option value="" disabled>Elige…</option>
                  {PAYMENT_METHODS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{codeField.label} *</span>
                <input
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2"
                  value={code}
                  disabled={busy}
                  required
                  maxLength={120}
                  onChange={(e) => setCode(e.target.value)}
                />
                {codeField.hint && <span className="block text-xs text-muted">{codeField.hint}</span>}
              </label>
              {codeField.warning && <p role="status" className="text-sm text-amber-600">{codeField.warning}</p>}
              {checked.used.length > 0 && <div role="alert" className="space-y-1 rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-sm">
                {checked.used.map(text => <p key={text} className="font-semibold text-amber-600">{text}</p>)}
                <p>Revisa el número. Si es correcto, puedes enviarlo: explícalo en «Nota para Caja».</p>
              </div>}
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Fecha del pago *</span>
                <input
                  type="date"
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2"
                  value={paidOn}
                  max={today}
                  disabled={busy}
                  required
                  onChange={(e) => setPaidOn(e.target.value)}
                />
                {futureDate ? <span role="alert" className="block text-bad">La fecha del pago no puede ser futura.</span>
                  : !paidOn && <span className="block text-xs text-muted">La fecha es la que sale en el voucher, no la de hoy.</span>}
              </label>
              {extras.map((row, index) => {
                const extraField = paymentCodeField(row.method, row.code)
                return <fieldset key={row.key} className="space-y-2 rounded-lg border border-line p-3 text-sm" disabled={busy}>
                  <legend className="px-1 font-medium">Voucher {index + 2}</legend>
                  <label className="block">Importe (S/) *
                    <input type="number" min="0.01" step="0.01" className={field} value={row.amount} onChange={(e) => setExtra(row.key, { amount: e.target.value })} />
                  </label>
                  <label className="block">Medio de pago *
                    <select className={field} value={row.method} onChange={(e) => setExtra(row.key, { method: e.target.value })}>
                      <option value="" disabled>Elige…</option>
                      {PAYMENT_METHODS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                    </select>
                  </label>
                  <label className="block">{extraField.label} *
                    <input className={field} value={row.code} maxLength={120} onChange={(e) => setExtra(row.key, { code: e.target.value })} />
                  </label>
                  {extraField.warning && <p role="status" className="text-amber-600">{extraField.warning}</p>}
                  <label className="block">Fecha del pago *
                    <input type="date" className={field} value={row.paidOn} max={today} onChange={(e) => setExtra(row.key, { paidOn: e.target.value })} />
                  </label>
                  <label className="grid cursor-pointer justify-items-center gap-1 rounded-lg border-2 border-dashed border-accent/50 bg-accent-soft p-3 focus-within:ring-2 focus-within:ring-accent">
                    <span className="flex items-center gap-2 font-medium text-accent"><ImagePlus size={18} />{row.proof || row.id ? 'Cambiar imagen' : 'Subir imagen'}</span>
                    <span className="text-xs text-muted">{row.id && !row.proof ? 'Caja ya tiene la que enviaste.' : 'JPG, PNG o WebP · hasta 8 MB'}</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => pickImage(e, proof => setExtras(rows => rows.map(other => other.key === row.key ? { ...other, proof } : other)))} />
                  </label>
                  {row.proof && <ZoomableProof src={row.proof} alt={`Voucher ${index + 2}`} className="max-h-40" />}
                  <button type="button" className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-red-600"
                    onClick={() => changeExtras(extras.filter(other => other.key !== row.key))}><Trash2 size={16} /> Quitar voucher {index + 2}</button>
                </fieldset>
              })}
              {extras.length < MAX_EXTRA_VOUCHERS && <div className="space-y-1">
                <button type="button" disabled={busy} className="rounded-lg border border-line bg-surface-strong px-3 py-1.5 text-sm disabled:opacity-60"
                  onClick={() => setExtras([...extras, { key: crypto.randomUUID(), code: '', amount: '', method: withoutMethod, paidOn: '', proof: '' }])}>
                  + Agregar otro voucher
                </button>
                {!extras.length && <p className="text-xs text-muted">Solo si pagó en partes o con dos medios.</p>}
              </div>}
              {extras.length > 0 && <p aria-live="polite" className={`text-sm font-medium ${vouchersDiffer ? 'text-bad' : ''}`}>
                Los vouchers suman S/ {paidSum.toFixed(2)} · {observed?.others_amount ? 'los alumnos pagan' : 'el pago es de'} S/ {deposit.toFixed(2)}{vouchersDiffer ? '. Deben ser iguales.' : ''}
              </p>}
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
            <span className="font-medium">Código / pedido / CIP *</span>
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
          </PaymentSection>
          <PaymentSection Icon={ReceiptText} title="Boleta o factura">
          <fieldset className="space-y-2 text-sm">
            <legend className="sr-only">Comprobante de Caja *</legend>
            <div className="grid grid-cols-2 gap-2">
              {choice('receipt', 'Boleta', '', receipt !== 'factura', () => { if (receipt === 'factura') setReceipt('alumno') })}
              {choice('receipt', 'Factura', '', receipt === 'factura', () => setReceipt('factura'))}
            </div>
          </fieldset>
          {receipt !== 'factura' && hasOtherStudent && <fieldset className="space-y-2 text-sm">
            <legend className="font-medium">¿A nombre de quién? *</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {choice('receipt-holder', participant, 'Alumno', !toClient, () => setReceipt('alumno'))}
              {choice('receipt-holder', clientName, 'Cliente', toClient, () => setReceipt('cliente'))}
            </div>
          </fieldset>}
          {toClient && <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
            <p>A nombre de <strong>{clientName}</strong>
              {!holderMissing.documentId && ` · ${data?.contact?.documentId}`}</p>
            {([['name', 'Nombres'], ['lastName', 'Apellidos'], ['documentId', 'Documento']] as const).filter(([key]) => holderMissing[key])
              .map(([key, label]) => <label key={key} className="block">{label} del cliente *
                <input className={`${field} invalid:border-red-500`} required disabled={busy} value={holder[key]}
                  pattern={key === 'documentId' ? '[a-zA-Z0-9]{8,12}' : undefined} maxLength={key === 'documentId' ? 12 : 150}
                  onChange={event => setHolder(current => ({ ...current, [key]: event.target.value }))} />
              </label>)}
            <p className="text-xs text-muted">Si un dato está mal, corrígelo en la ficha del cliente en MALI ONE.</p>
          </div>}
          {receipt === 'factura' && <div className="space-y-2 text-sm">
            <label className="block">RUC *
              <input className={`${field} invalid:border-red-500`} required inputMode="numeric" maxLength={11} pattern="(10|15|17|20)[0-9]{9}"
                value={ruc} disabled={busy} onChange={event => setRuc(event.target.value.replace(/\D/g, ''))} />
              {ruc.length === 11 && !validRuc(ruc) && <span role="alert" className="text-bad">Ese RUC no es válido. Compáralo con el que dio el cliente.</span>}
            </label>
            <label className="block">Razón social *
              <input className={`${field} invalid:border-red-500`} required maxLength={200} value={razon} disabled={busy}
                onChange={event => setRazon(event.target.value)} />
            </label>
          </div>}
          </PaymentSection>
          {manual && <PaymentSection Icon={MessageSquare} title="Nota para Caja" hint="Opcional">
              <label className="block">
                <span className="sr-only">Nota para Caja</span>
                <input
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2"
                  value={note}
                  disabled={busy}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
          </PaymentSection>}
          </div>
        </DialogBody>
        <DialogFooter>
          <div className="text-sm">
            <p>{participant} · {purchase?.label || 'Elige curso o programa'} · S/ {amount}</p>
            {missing ? <p role="status" className="text-xs text-muted">Falta: {missing}.</p>
              : !preview && !correction && <p role="status" className="text-xs text-amber-600">Va sin la imagen del voucher: Caja la compara antes de boletear.</p>}
          </div>
          <DialogClose disabled={busy}>Cancelar</DialogClose>
          <button
            type="button"
            disabled={busy || selectedBlocked || !canSubmit}
            className="rounded-lg bg-accent px-3 py-1.5 text-sm text-white disabled:opacity-60"
            onClick={() => void associate()}
          >
            {busy ? 'Reportando…' : correction ? 'Reenviar a Caja' : 'Reportar pago'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
